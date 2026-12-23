import { createHash } from "node:crypto";

export const draftFailure = (status,message) => Object.assign(new Error(message),{status});

export function courseDraftSnapshot(db, id) {
  const course = db.prepare(`SELECT c.id,c.code,c.course_type AS type,c.status,c.current_version AS version,v.title,
    COALESCE(v.description,'') AS description,v.published_at AS publishedAt
    FROM courses c JOIN course_versions v ON v.course_id=c.id AND v.version=c.current_version WHERE c.id=?`).get(id);
  if (!course) throw draftFailure(404,"Курс не найден.");
  const versions = db.prepare(`SELECT version,title,published_at AS publishedAt FROM course_versions
    WHERE course_id=? ORDER BY version DESC`).all(id);
  const files = db.prepare(`SELECT m.id,m.name,m.media_type AS mediaType,m.size_bytes AS size,m.scan_status AS scanStatus,sp.standard AS scormStandard,
    COALESCE(json_array_length(sp.adaptive_json,'$.warnings'),0) AS scormWarnings
    FROM course_materials m LEFT JOIN scorm_packages sp ON sp.material_id=m.id
    WHERE m.course_id=? AND m.course_version=? ORDER BY m.created_at,m.id`).all(id,course.version);
  const tests = db.prepare(`SELECT t.assessment_id AS id,t.assessment_version AS version,t.required,a.status,v.title,
    v.published_at AS publishedAt FROM course_assessments t JOIN assessments a ON a.id=t.assessment_id
    JOIN assessment_versions v ON v.assessment_id=t.assessment_id AND v.version=t.assessment_version
    WHERE t.course_id=? AND t.course_version=? ORDER BY t.ordinal,t.assessment_id`).all(id,course.version)
    .map(test=>({...test,required:Boolean(test.required)}));
  const revision = createHash("sha256").update(JSON.stringify({course,files,tests})).digest("hex");
  return {course,versions,files,tests,revision};
}

export function requireDraftRevision(db, id, revision, {editing=true} = {}) {
  const snapshot = courseDraftSnapshot(db,id);
  if (snapshot.course.type !== "standalone") throw draftFailure(409,"Учебный маршрут редактируется в разделе «Учебные маршруты».");
  if (snapshot.revision !== revision) throw draftFailure(409,"Курс уже изменён. Обновите данные редактора.");
  if (editing && (snapshot.course.status !== "draft" || snapshot.course.publishedAt)) {
    throw draftFailure(409,"Для изменений откройте черновик курса.");
  }
  return snapshot;
}

export function selectableCourseTests(db) {
  return db.prepare(`SELECT a.id,v.version,v.title FROM assessments a JOIN assessment_versions v ON v.assessment_id=a.id
    AND v.version=(SELECT MAX(version) FROM assessment_versions WHERE assessment_id=a.id AND published_at IS NOT NULL)
    WHERE a.status='published' ORDER BY v.title,a.id`).all();
}

export function replaceDraftTests(db, snapshot, input) {
  if (!Array.isArray(input) || input.length > 100) throw draftFailure(400,"В одной версии курса можно связать до 100 тестов.");
  const current = new Map(snapshot.tests.map(test=>[test.id,test.version]));
  const chosen = new Set();
  const published = db.prepare(`SELECT 1 FROM assessments a JOIN assessment_versions v ON v.assessment_id=a.id
    WHERE a.id=? AND a.status='published' AND v.version=? AND v.published_at IS NOT NULL`);
  for (const test of input) {
    if (typeof test?.id !== "string" || !Number.isSafeInteger(test.version) || test.version < 1 ||
        typeof test.required !== "boolean" || chosen.has(test.id)) {
      throw draftFailure(400,"Проверьте список тестов и их версии.");
    }
    if (current.get(test.id) !== test.version && !published.get(test.id,test.version)) {
      throw draftFailure(409,"Выбранная версия теста больше недоступна.");
    }
    chosen.add(test.id);
  }
  const {id,version} = snapshot.course;
  db.prepare("DELETE FROM course_assessments WHERE course_id=? AND course_version=?").run(id,version);
  const add = db.prepare(`INSERT INTO course_assessments(course_id,course_version,assessment_id,assessment_version,ordinal,required)
    VALUES(?,?,?,?,?,?)`);
  input.forEach((test,index)=>add.run(id,version,test.id,test.version,index+1,Number(test.required)));
}
