import { randomUUID } from "node:crypto";
import { cellStudyFormat, materialDimensions, renderMaterialPage } from "./learning-cell-formats.mjs";
import { inspectScormPackage, storeScormPackage } from "./scorm-package.mjs";
import { handleScormProgress } from "./scorm-runtime.mjs";
import { videoStreamInfo } from "./learning-video-hls.mjs";

const fail = (status,message) => Object.assign(new Error(message),{status});

// Repeat-specific viewing earns coverage through the completed route only.
export const sharedMaterialStudy = alias => `substr(${alias}.cycle,1,1)<>'['`;

export function materialStudyCycle(db,employeeId,assignmentId=null) {
  const cycle = db.prepare(`SELECT id FROM audit_log WHERE object_type='employee' AND object_id=?
    AND action='employee.roster_returned' AND json_extract(after_json,'$.mode')='restart'
    ORDER BY occurred_at DESC,id DESC LIMIT 1`).get(employeeId)?.id ?? "initial";
  const fresh = assignmentId && db.prepare("SELECT fresh_attempts FROM learning_assignments WHERE id=? AND employee_id=?")
    .get(assignmentId,employeeId)?.fresh_attempts;
  return fresh ? JSON.stringify([cycle,assignmentId]) : cycle;
}

export function cellMaterialProgress(db,employeeId,cellId,cellVersion,itemId,itemVersion,assignmentId=null) {
  return db.prepare(`SELECT * FROM learning_cell_material_study WHERE employee_id=? AND cell_id=? AND cell_version=?
    AND item_id=? AND item_version=? AND cycle=?`).get(employeeId,cellId,cellVersion,itemId,itemVersion,materialStudyCycle(db,employeeId,assignmentId));
}

function getStudy(db,context) {
  const {employeeId,cellId,cellVersion,itemId,itemVersion,assignmentId} = context;
  const cycle = materialStudyCycle(db,employeeId,assignmentId);
  db.prepare(`INSERT INTO learning_cell_material_study(id,employee_id,cell_id,cell_version,item_id,item_version,cycle)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(employee_id,cell_id,cell_version,item_id,item_version,cycle) DO NOTHING`)
    .run(randomUUID(),employeeId,cellId,cellVersion,itemId,itemVersion,cycle);
  return cellMaterialProgress(db,employeeId,cellId,cellVersion,itemId,itemVersion,assignmentId);
}

export function recordCellMaterialSource(db,context) {
  const study = getStudy(db,context);
  db.prepare("UPDATE learning_cell_material_study SET opened_at=COALESCE(opened_at,?) WHERE id=?")
    .run(new Date().toISOString(),study.id);
}

function markComplete(db,id,now=new Date().toISOString()) {
  db.prepare("UPDATE learning_cell_material_study SET completed_at=COALESCE(completed_at,?) WHERE id=?").run(now,id);
}

function mergeVideoRanges(ranges, segment) {
  const merged = [];
  for (const range of [...ranges,segment].sort((a,b)=>a[0]-b[0])) {
    const previous = merged.at(-1);
    if (previous && range[0]<=previous[1]) previous[1] = Math.max(previous[1],range[1]);
    else merged.push(range);
  }
  return merged;
}

function videoMilliseconds(ranges) { return ranges.reduce((sum,[start,end])=>sum+end-start,0); }

function recordVideo(db,study,dimension,input) {
  const time = Date.now();
  if (input?.action==="start") {
    const id = randomUUID();
    db.prepare(`INSERT INTO learning_cell_video_sessions(id,study_id,updated_ms) VALUES(?,?,?)
      ON CONFLICT(study_id) DO UPDATE SET id=excluded.id,updated_ms=excluded.updated_ms`).run(id,study.id,time);
    return { session:id };
  }
  const {session,start,end,rate} = input ?? {};
  if (typeof session!=="string" || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start<0 || end<=start || end>dimension+250 || end-start>35_000 || !Number.isFinite(rate) || rate<0.25 || rate>2) {
    throw fail(400,"Некорректный интервал просмотра видео.");
  }
  const watch = db.prepare("SELECT updated_ms FROM learning_cell_video_sessions WHERE id=? AND study_id=?").get(session,study.id);
  if (!watch) throw fail(409,"Видео открыто в другом окне. Откройте материал заново.");
  const ranges = JSON.parse(study.video_ranges);
  if (start>=dimension || end-start>Math.min(18_000,time-watch.updated_ms+350)*rate) {
    return { watched:videoMilliseconds(ranges),completed:Boolean(study.completed_at) };
  }
  const merged = mergeVideoRanges(ranges,[start,Math.min(end,dimension)]);
  if (merged.length>30_000) throw fail(409,"Для сохранения просмотра продолжите видео без перемотки.");
  const watched = videoMilliseconds(merged);
  db.prepare("UPDATE learning_cell_video_sessions SET updated_ms=? WHERE id=?").run(time,session);
  db.prepare("UPDATE learning_cell_material_study SET video_ranges=? WHERE id=?").run(JSON.stringify(merged),study.id);
  const completed = watched*10>=dimension*9;
  if (completed) markComplete(db,study.id);
  return { watched,completed };
}

async function dimensions(db,context,source,format) {
  const cached = db.prepare("SELECT dimension FROM learning_cell_material_dimensions WHERE item_id=? AND item_version=?")
    .get(context.itemId,context.itemVersion);
  if (cached) return cached.dimension;
  const dimension = await materialDimensions(source(),format);
  db.prepare("INSERT OR IGNORE INTO learning_cell_material_dimensions(item_id,item_version,dimension) VALUES(?,?,?)")
    .run(context.itemId,context.itemVersion,dimension);
  return dimension;
}

function scormCarrier(db,context,version,source,study) {
  const existing = db.prepare(`SELECT material_id FROM learning_cell_scorm_packages WHERE item_id=? AND item_version=?`)
    .get(context.itemId,context.itemVersion);
  if (existing) return existing.material_id;
  const legacy = version.legacy_material_id && db.prepare("SELECT material_id FROM scorm_packages WHERE material_id=?").get(version.legacy_material_id);
  const pkg = legacy ? null : inspectScormPackage(source());
  const now = new Date().toISOString(), material = legacy?.material_id ?? `cell-material-${randomUUID()}`;
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!legacy) {
      const course = `cell-player-${study.item_id}-${study.item_version}`;
      db.prepare(`INSERT INTO courses(id,course_type,status,created_at,updated_at) VALUES(?,'library','archived',?,?)`).run(course,now,now);
      db.prepare(`INSERT INTO course_versions(course_id,version,title,created_at) VALUES(?,1,?,?)`).run(course,version.title,now);
      db.prepare(`INSERT INTO course_materials(id,course_id,course_version,name,media_type,storage_key,size_bytes,checksum_sha256,scan_status,created_at)
        VALUES(?,?,1,?,?,?,?,?,'clean',?)`).run(material,course,version.title,version.media_type,version.storage_key,version.size_bytes,version.sha256,now);
      storeScormPackage(db,material,pkg);
    }
    db.prepare("INSERT INTO learning_cell_scorm_packages(item_id,item_version,material_id) VALUES(?,?,?)")
      .run(context.itemId,context.itemVersion,material);
    db.exec("COMMIT");
    return material;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function scormAssignment(db,study,context,materialId,action) {
  const find = () => db.prepare(`SELECT a.*,c.course_type FROM learning_cell_scorm_assignments s
    JOIN learning_assignments a ON a.id=s.assignment_id JOIN courses c ON c.id=a.course_id WHERE s.study_id=?`).get(study.id);
  let assignment = find();
  if (!assignment && action==="launch") {
    const id = `cell-player-${randomUUID()}`, now = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`INSERT INTO learning_assignments(id,employee_id,course_id,course_version,trigger_type,assigned_at,self_started)
        SELECT ?,?,course_id,course_version,'manual',?,1 FROM course_materials WHERE id=?`)
        .run(id,context.employeeId,now,materialId);
      db.prepare(`INSERT INTO learning_cell_scorm_assignments(study_id,assignment_id,route_assignment_id,route_step) VALUES(?,?,?,?)`)
        .run(study.id,id,context.assignmentId,context.step);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    assignment = find();
  }
  return assignment;
}

export async function handleCellMaterialStudy({db,req,res,url,json,readJson,recheck,verify,version,materialsDir,source,action}) {
  const context = verify(recheck());
  const format = cellStudyFormat(version);
  if (!format) throw fail(404,"Этот формат не поддерживает подтверждение изучения в ячейке.");
  if (action==="status" && req.method==="GET" && format==="scorm") {
    const study = cellMaterialProgress(db,context.employeeId,context.cellId,context.cellVersion,context.itemId,context.itemVersion,context.assignmentId);
    const carrier = study && db.prepare("SELECT material_id FROM learning_cell_scorm_packages WHERE item_id=? AND item_version=?")
      .get(context.itemId,context.itemVersion);
    const assignment = carrier && scormAssignment(db,study,context,carrier.material_id,action);
    if (!assignment) return json(res,200,{completed:false,percent:null,canResume:false,canStartOver:false});
    return handleScormProgress({db,req,res,json,readJson,recheck:()=>{const session=recheck();verify(session);return session;},
      assignment,materialId:carrier.material_id,action,materialsDir});
  }
  if (action==="launch" || action==="commit") {
    if (format!=="scorm" || req.method!=="POST") throw fail(404,"Интерактивный курс недоступен.");
    const study = getStudy(db,context);
    const materialId = scormCarrier(db,context,version,source,study);
    const assignment = scormAssignment(db,study,context,materialId,action);
    return handleScormProgress({db,req,res,json,readJson,assignment,materialId,action,materialsDir,recheck:()=>{
      const session = recheck();
      verify(session);
      return session;
    },recalculate:()=>{
      if (db.prepare(`SELECT 1 FROM learning_activity WHERE assignment_id=? AND material_id=? AND activity_type='complete'`)
        .get(assignment.id,materialId)) {
        const now = new Date().toISOString();
        markComplete(db,study.id,now);
        db.prepare("UPDATE learning_assignments SET status='completed',completed_at=? WHERE id=?").run(now,assignment.id);
      }
      return {};
    }});
  }
  const dimension = ["video","pdf","slides"].includes(format) ? await dimensions(db,context,source,format) : null;
  verify(recheck());
  if (action==="page" && req.method==="GET" && ["pdf","slides"].includes(format)) {
    const page = Number(url.searchParams.get("page"));
    if (!Number.isSafeInteger(page) || page<1 || page>dimension) throw fail(404,"Страница не найдена.");
    const bytes = await renderMaterialPage(source(),format,page);
    verify(recheck());
    const study = getStudy(db,context), receipt = randomUUID();
    db.prepare("DELETE FROM learning_cell_material_receipts WHERE expires_at<=? OR (study_id=? AND page=?)")
      .run(new Date().toISOString(),study.id,page);
    db.prepare("INSERT INTO learning_cell_material_receipts(id,study_id,page,expires_at) VALUES(?,?,?,?)")
      .run(receipt,study.id,page,new Date(Date.now()+10*60_000).toISOString());
    res.writeHead(200,{"Content-Type":"image/png","Content-Length":bytes.length,"Cache-Control":"private, no-store",
      "X-Content-Type-Options":"nosniff","X-Study-Receipt":receipt});
    return res.end(bytes);
  }
  if (action || !["GET","POST"].includes(req.method)) throw fail(404,"Действие недоступно.");
  if (req.method==="GET") {
    const study = cellMaterialProgress(db,context.employeeId,context.cellId,context.cellVersion,context.itemId,context.itemVersion,context.assignmentId);
    return json(res,200,{format,title:version.title,dimension,completed:Boolean(study?.completed_at),
      position:study?.viewer_position ?? null, opened:Boolean(study?.opened_at),
      ...(format==="video" && {stream:videoStreamInfo(db,materialsDir,version.id,url)}),
      inlineText:version.kind!=="link" && version.media_type==="text/plain",
      watched:videoMilliseconds(JSON.parse(study?.video_ranges ?? "[]")),pages:JSON.parse(study?.pages ?? "[]")});
  }
  const input = await readJson(req,2048);
  verify(recheck());
  const textBookmark = format==="confirm" && version.kind!=="link" && version.media_type==="text/plain";
  if (input?.action==="position" && (textBookmark || ["video","pdf","slides"].includes(format))) {
    const position = input.position;
    const limit = textBookmark ? 1_000_000 : dimension;
    if (!Number.isSafeInteger(position) || position<(textBookmark || format==="video" ? 0 : 1) || position>limit) {
      throw fail(400,"Некорректная позиция просмотра.");
    }
    const study = getStudy(db,context);
    db.prepare("UPDATE learning_cell_material_study SET viewer_position=? WHERE id=?").run(position,study.id);
    return json(res,200,{position,completed:Boolean(study.completed_at)});
  }
  const study = getStudy(db,context);
  if (format==="video") return json(res,200,recordVideo(db,study,dimension,input));
  if (format==="confirm" && input?.action==="confirm") {
    if (!study.opened_at) throw fail(409,"Сначала откройте материал.");
    markComplete(db,study.id);
    return json(res,200,{completed:true});
  }
  if (["pdf","slides"].includes(format) && typeof input?.receipt==="string") {
    const viewed = db.prepare("DELETE FROM learning_cell_material_receipts WHERE id=? AND study_id=? AND expires_at>? RETURNING page")
      .get(input.receipt,study.id,new Date().toISOString());
    if (!viewed) throw fail(409,"Откройте эту страницу ещё раз.");
    const pages = [...new Set([...JSON.parse(study.pages),viewed.page])].sort((a,b)=>a-b);
    db.prepare("UPDATE learning_cell_material_study SET pages=? WHERE id=?").run(JSON.stringify(pages),study.id);
    if (pages.length===dimension) markComplete(db,study.id);
    return json(res,200,{pages,completed:pages.length===dimension});
  }
  throw fail(400,"Не удалось подтвердить изучение материала.");
}
