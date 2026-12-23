import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { safeMaterialName, validMaterialHeader } from "./material-validation.mjs";
import { automaticMalwareScan, scanUpload } from "./malware-scan.mjs";
import { canOpenLibraryCellMaterial, handleLibraryCellCatalog, libraryCellsPath, libraryLayoutPath, libraryViewPath, serveLibraryCellCover } from "./library-cell-catalog.mjs";
import { accessibleLibraryReview, installLibraryReviewFunctions, libraryReviewAudience, libraryReviewVisible, pendingReviews } from "./library-review-access.mjs";
import { companyDateRange } from "./company-calendar.mjs";
import { publishPortalNotification } from "./notification-api.mjs";
import { cellStudyFormat, materialDimensions, renderMaterialPage } from "./learning-cell-formats.mjs";
import { inspectScormPackage, validatePresentationArchive } from "./scorm-package.mjs";
import { handleCellMaterialStudy, materialStudyCycle, recordCellMaterialSource } from "./learning-cell-material-study.mjs";
import { reportVideoPlayback, resolveVideoAsset, serveVideoPlaylist, videoFileVersion, videoFirstFrame } from "./learning-video-hls.mjs";
import { validCellStudyAssignment } from "./learning-goal-evidence.mjs";

import { hasPermission } from "./portal-permissions.mjs";

const maxFileBytes = 250 * 1024 * 1024;
const nowIso = () => new Date().toISOString();
const error = (status, message) => Object.assign(new Error(message), { status });
const manager = auth => hasPermission(auth?.employee, "library.manage", { global: true });
const textField = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";

function transaction(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (failure) {
    db.exec("ROLLBACK");
    throw failure;
  }
}

function logChange(db, auth, id, action, details) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,?,'library_item',?,?,?)`).run(randomUUID(), auth.employee.id, auth.employee.employeeNumber,
      `library.${action}`, id, JSON.stringify(details), nowIso());
}

const audienceTree = `WITH RECURSIVE branch(id) AS (
  SELECT id FROM org_units WHERE id=? AND active=1
  UNION SELECT u.id FROM org_units u JOIN branch b ON u.parent_id=b.id WHERE u.active=1
)`;

export function libraryAllowed(db, item, employeeId) {
  if (!item || item.visibility === "private") return false;
  if (item.visibility === "company") return true;
  return Boolean(db.prepare(`${audienceTree} SELECT 1 FROM employees e JOIN branch b ON e.org_unit_id=b.id
    WHERE e.id=? AND e.employment_status='active'`).get(item.org_unit_id, employeeId));
}

export function weeklyReviewMaterials(db, employeeId, reviewId) {
  return db.prepare(`SELECT q.position,i.id,i.visibility,i.org_unit_id,v.version,v.title
    FROM learning_weekly_packages p JOIN learning_weekly_reviews r ON r.package_id=p.id
    JOIN learning_weekly_review_questions q ON q.package_id=r.package_id AND q.correct=0
    JOIN learning_cell_goal_questions link USING (cell_id,cell_version,goal_id,question_id,question_version)
    JOIN learning_cell_materials pin ON pin.cell_id=q.cell_id AND pin.cell_version=q.cell_version AND (pin.item_id=link.material_id OR EXISTS (
      SELECT 1 FROM learning_cell_goal_materials gm WHERE gm.cell_id=q.cell_id AND gm.cell_version=q.cell_version
        AND gm.goal_id=q.goal_id AND gm.item_id=pin.item_id
    ))
    JOIN library_items i ON i.id=pin.item_id AND i.status='published'
    JOIN library_versions v ON v.item_id=pin.item_id AND v.version=pin.item_version AND v.status='published'
    WHERE p.id=? AND p.employee_id=? AND r.submitted_at IS NOT NULL AND r.excluded_at IS NULL
    ORDER BY pin.required,pin.position DESC`).all(reviewId,employeeId)
    .filter(item => libraryAllowed(db,item,employeeId));
}

export function audienceEmployees(db, item) {
  if (item.visibility === "company") return db.prepare("SELECT id FROM employees WHERE employment_status='active'").all();
  if (item.visibility === "org") return db.prepare(`${audienceTree} SELECT e.id FROM employees e JOIN branch b ON e.org_unit_id=b.id
    WHERE e.employment_status='active'`).all(item.org_unit_id);
  return [];
}

function findItem(db, id) {
  const item = db.prepare("SELECT * FROM library_items WHERE id=?").get(id);
  if (!item) throw error(404, "Ячейка библиотеки не найдена.");
  return item;
}

function itemDto(item) {
  return { id: item.id, title: item.title, description: item.description, category: item.category,
    tags: JSON.parse(item.tags_json), status: item.status, visibility: item.visibility, orgUnitId: item.org_unit_id,
    version: item.current_version, publishedAt: item.published_at || null, kind: item.kind || null };
}

function describeVersion(row) {
  return { version: row.version, id: row.id, title: row.title, changeNote: row.change_note,
    kind: row.kind, fileName: row.file_name, bytes: row.size_bytes, mediaType: row.media_type,
    status: row.status, scanStatus: row.scan_status, imported: Boolean(row.legacy_material_id),
    author: row.author_name || null, createdAt: row.created_at, publishedAt: row.published_at };
}

function metadata(db, body) {
  const title = textField(body?.title, 160);
  const visibility = body?.visibility;
  const orgUnitId = visibility === "org" ? textField(body.orgUnitId, 150) : null;
  if (!title || !["company", "org", "private"].includes(visibility)) throw error(400, "Укажите название и видимость материала.");
  if (visibility === "org" && !db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1").get(orgUnitId)) {
    throw error(400, "Для ограниченного доступа выберите активное подразделение.");
  }
  const tags = [...new Set((Array.isArray(body.tags) ? body.tags : []).slice(0, 12).map(tag => textField(tag, 40)).filter(Boolean))];
  return { title, visibility, orgUnitId, tags, description: textField(body.description, 3000), category: textField(body.category, 80) };
}

function validatedUrl(value) {
  let url;
  try { url = new URL(textField(value, 2048)); } catch { throw error(400, "Введите полную HTTPS-ссылку."); }
  if (url.protocol !== "https:" || url.username || url.password) throw error(400, "Разрешены только HTTPS-ссылки без логина и пароля.");
  return url.href;
}

function libraryTextMatch(item, query) {
  return !query || `${item.title} ${item.description} ${item.category} ${item.tags.join(" ")}`.toLocaleLowerCase("ru").includes(query);
}

export function libraryDashboard(db, employeeId, limit = 3) {
  const recent = [];
  for (const item of db.prepare(`SELECT i.*,v.published_at,v.kind FROM library_items i
    JOIN library_versions v ON v.item_id=i.id AND v.version=i.current_version
    WHERE i.status='published' AND i.workspace_only=0 AND v.status='published' ORDER BY v.published_at DESC,i.id`).iterate()) {
    if (!libraryAllowed(db, item, employeeId)) continue;
    recent.push(itemDto(item));
    if (recent.length === limit) break;
  }
  return { recent, pendingCount: pendingReviews(db, employeeId).length };
}

function publicCatalog(db, auth, url) {
  const employee = auth.employee.id;
  const q = textField(url.searchParams.get("q"), 150).toLocaleLowerCase("ru");
  const category = textField(url.searchParams.get("category"), 80);
  const tag = textField(url.searchParams.get("tag"), 40);
  const offset = Math.min(100000, Math.max(0, Number.parseInt(url.searchParams.get("offset"), 10) || 0));
  const visible = db.prepare(`SELECT i.*,v.published_at,v.kind FROM library_items i
    JOIN library_versions v ON v.item_id=i.id AND v.version=i.current_version
    WHERE i.status='published' AND i.workspace_only=0 AND v.status='published' ORDER BY v.published_at DESC,i.id`).all()
    .filter(item => libraryAllowed(db, item, employee)).map(itemDto);
  const filtered = visible.filter(item => (!category || item.category === category) && (!tag || item.tags.includes(tag)) &&
    libraryTextMatch(item,q));
  const requirements = pendingReviews(db, employee);
  return { items: filtered.slice(offset, offset + 24), total: filtered.length, offset, requirements,
    categories: [...new Set(visible.map(item => item.category).filter(Boolean))].sort(),
    tags: [...new Set(visible.flatMap(item => item.tags))].sort() };
}

function addVersion(db, auth, itemId, details) {
  return transaction(db, () => {
    const item = findItem(db, itemId);
    if (item.status === "archived") throw error(409, "Ячейка находится в архиве.");
    const version = db.prepare("SELECT COALESCE(MAX(version),0)+1 AS n FROM library_versions WHERE item_id=?").get(itemId).n;
    const id = `libver-${randomUUID()}`;
    const scanStatus = details.kind === "link" || details.scanned ? "clean" : "pending";
    db.prepare(`INSERT INTO library_versions(id,item_id,version,title,change_note,kind,storage_key,file_name,media_type,size_bytes,sha256,
      external_url,scan_status,author_employee_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, itemId, version, item.title, details.note, details.kind, details.storageKey || null, details.fileName || null,
      details.mediaType || null, details.size || null, details.sha256 || null, details.externalUrl || null,
      scanStatus, auth.employee.id, nowIso());
    if (details.compactProfile) db.prepare("INSERT INTO learning_video_jobs(version_id,compact_profile) VALUES(?,?)")
      .run(id,details.compactProfile);
    logChange(db, auth, itemId, "version_created", { version, kind: details.kind, scanStatus,
      scanner: details.scanned ? "clamav" : undefined });
    return { id, version, scanStatus };
  });
}

async function uploadVersion(db, itemId, req, url, materialsDir, confirmManager, {workspace=false} = {}) {
  if (findItem(db, itemId).status === "archived") throw error(409, "Ячейка находится в архиве.");
  const { name, extension, mediaType } = safeMaterialName(url.searchParams.get("name"),{allowAttachment:workspace});
  const compactProfile = mediaType==="video/mp4" || mediaType==="video/webm" ? url.searchParams.get("videoProfile") ?? "auto" : null;
  if (compactProfile!==null && !["auto","detail"].includes(compactProfile)) throw error(400,"Выберите профиль видео.");
  if (Number(req.headers["content-length"] || 0) > maxFileBytes) throw error(413, "Размер файла превышает 250 МБ.");
  const storageKey = `library-${randomUUID()}`;
  const file = path.join(materialsDir, storageKey);
  const staged = `${file}.upload`;
  const hasher = createHash("sha256");
  let size = 0;
  let head = Buffer.alloc(0);
  const limit = new Transform({ transform(chunk, _encoding, callback) {
    size += chunk.length;
    if (size > maxFileBytes) return callback(error(413, "Размер файла превышает 250 МБ."));
    if (head.length < 32) head = Buffer.concat([head, chunk.subarray(0, 32 - head.length)]);
    hasher.update(chunk);
    callback(null, chunk);
  } });
  try {
    await pipeline(req, limit, fs.createWriteStream(staged, { flags: "wx", mode: 0o640 }));
    if (!size || mediaType!=="application/octet-stream" && !validMaterialHeader(extension, head)) {
      throw error(415, "Файл пуст или его содержимое не соответствует расширению.");
    }
    const scanned = await scanUpload(staged);
    const auth = confirmManager();
    let storedType = mediaType;
    if (workspace && mediaType==="application/zip") {
      if (!inspectScormPackage(staged,{optional:true})) storedType = "application/octet-stream";
    } else if (workspace) validateWorkspaceArchive(mediaType,()=>staged);
    fs.renameSync(staged, file);
    return addVersion(db, auth, itemId, { kind: "file", storageKey, fileName: name, mediaType:storedType, size,
      sha256: hasher.digest("hex"), note: textField(url.searchParams.get("note"), 1000), scanned,compactProfile });
  } catch (failure) {
    for (const target of [staged, file]) try { fs.rmSync(target, { force: true }); } catch {}
    throw failure;
  }
}

export function validateWorkspaceArchive(mediaType,source) {
  const format = cellStudyFormat({media_type:mediaType});
  if (format==="scorm") inspectScormPackage(source());
  else if (format==="slides") validatePresentationArchive(source());
}

export function materialFile(db, version, materialsDir) {
  const legacy = version.legacy_material_id &&
    db.prepare("SELECT storage_key FROM course_materials WHERE id=?").get(version.legacy_material_id);
  const key = version.storage_key || legacy?.storage_key;
  return materialFileAtKey(materialsDir,key,version.size_bytes);
}

export function materialFileAtKey(materialsDir,key,size) {
  if (!key || !/^[A-Za-z0-9_-]{1,140}$/.test(key)) throw error(404, "Файл материала недоступен.");
  const file = path.join(materialsDir, key);
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size !== size) throw error(404, "Файл материала недоступен.");
  return { file, size: stat.size };
}

async function publish(db, itemId, number, body, materialsDir, confirmManager, {workspaceUpload=false} = {}) {
  const draft = automaticMalwareScan && db.prepare(`SELECT * FROM library_versions
    WHERE item_id=? AND version=? AND kind='file' AND status='draft' AND scan_status='pending'`).get(itemId,number);
  const scanned = draft && await scanUpload(materialFile(db,draft,materialsDir).file);
  const auth = confirmManager();
  return transaction(db, () => {
    const item = findItem(db, itemId);
    const version = db.prepare("SELECT * FROM library_versions WHERE item_id=? AND version=?").get(itemId, number);
    if (!version) throw error(404, "Версия материала не найдена.");
    if (item.status === "archived" || version.status !== "draft" || number <= (item.current_version || 0)) {
      throw error(409, "Эту версию уже нельзя опубликовать. Создайте новый черновик.");
    }
    if (item.visibility === "private") throw error(409, "Перед публикацией выберите аудиторию в настройках ячейки.");
    if (item.visibility === "org" && !db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1").get(item.org_unit_id)) {
      throw error(409, "Выберите активное подразделение для публикации.");
    }
    const scanNote = textField(body?.scanNote, 1000);
    if (version.kind === "file") {
      materialFile(db, version, materialsDir);
      if (["rejected", "error"].includes(version.scan_status)) throw error(409, "Файл не прошёл проверку. Загрузите новую версию.");
      if (version.scan_status !== "clean") {
        if (automaticMalwareScan && (!scanned || version.id !== draft.id)) throw error(409, "Файл ещё не прошёл автоматическую проверку.");
        if (!automaticMalwareScan && !workspaceUpload && scanNote.length < 10) throw error(400, "Укажите, где и когда проверили файл антивирусом.");
      }
    }
    const required = body?.requireReview === true;
    if (required && !item.current_version) throw error(400, "Повторное ознакомление доступно при обновлении опубликованного материала.");
    const date = nowIso();
    const dueAt = libraryReviewDeadline(body,required,date);
    db.prepare("UPDATE library_versions SET status='published',published_at=?,scan_status='clean',title=? WHERE id=?").run(date, item.title, version.id);
    db.prepare("UPDATE library_items SET status='published',current_version=?,updated_at=? WHERE id=?").run(number, date, itemId);
    const employees = required ? audienceEmployees(db, item) : [];
    assignLibraryReviews(db,itemId,number,employees,dueAt,date);
    logChange(db, auth, itemId, "version_published", { version: number, required, recipients: employees.length,dueAt,
      scanNote: automaticMalwareScan ? undefined : scanNote || undefined, scanner: scanned ? "clamav" : undefined,
      scanSkipped: workspaceUpload && version.kind==="file" && !automaticMalwareScan && !scanNote || undefined });
    return { version: number, requiredCount: employees.length };
  });
}

export function libraryReviewDeadline(body,required,date) {
  const day = body?.reviewDueDay ?? "";
  if (typeof day!=="string" || day && !required) throw error(400,"Срок можно указать для обязательного ознакомления.");
  const dueAt = day ? new Date(Date.parse(companyDateRange(null,day).until)-1).toISOString() : null;
  if (dueAt && dueAt<=date) throw error(400,"Срок ознакомления должен быть сегодня или позже по Алматы.");
  return dueAt;
}

export function assignLibraryReviews(db,itemId,version,employees,dueAt,date,cellId=null) {
  const add = db.prepare(`INSERT OR IGNORE INTO library_read_requirements(employee_id,item_id,item_version,assigned_at,due_at) VALUES(?,?,?,?,?)`);
  const source = cellId && db.prepare("INSERT OR IGNORE INTO library_cell_review_sources(employee_id,item_id,item_version,cell_id) VALUES(?,?,?,?)");
  const workspaceOnly = source && db.prepare("SELECT workspace_only FROM library_items WHERE id=?").get(itemId).workspace_only;
  const hasSource = source && db.prepare("SELECT 1 FROM library_cell_review_sources WHERE employee_id=? AND item_id=? AND item_version=? LIMIT 1");
  let assigned = 0;
  for (const {id} of employees) {
    const created = add.run(id,itemId,version,date,dueAt).changes;
    if (created) {
      notifyLibraryReview(db,id,itemId,version,date);
      assigned++;
    }
    if (source && (created || workspaceOnly || hasSource.get(id,itemId,version))) source.run(id,itemId,version,cellId);
  }
  return assigned;
}

function notifyLibraryReview(db, employeeId, itemId, version, now, reminder = false) {
  publishPortalNotification(db,{employeeId,category:"library_review",source:JSON.stringify([itemId,version,reminder]),
    title:reminder ? "Скоро срок обязательного ознакомления" : "Назначено обязательное ознакомление",body:"",
    view:"library",libraryItemId:itemId,libraryItemVersion:version,now});
}

export function runLibraryReviewReminders(db, now = nowIso()) {
  const until = new Date(Date.parse(now)+48*3_600_000).toISOString();
  const range = `due_at>:now AND due_at<=:until AND reminded_at IS NULL AND acknowledged_at IS NULL
    AND assigned_at<strftime('%Y-%m-%dT%H:%M:%fZ',due_at,'-48 hours')`;
  const args = {now,until};
  if (!db.prepare(`SELECT 1 FROM library_read_requirements WHERE ${range} LIMIT 1`).get(args)) return;
  installLibraryReviewFunctions(db);
  transaction(db,()=>{
    const rows = db.prepare(`WITH RECURSIVE due AS (
      SELECT * FROM library_read_requirements WHERE ${range}
    ), review_employees AS (
      SELECT DISTINCT e.id,e.org_unit_id,e.employment_status,e.position_title,e.position_id FROM due r
      JOIN employees e ON e.id=r.employee_id JOIN accounts a ON a.employee_id=e.id AND a.status='active'
    ), ${libraryReviewAudience("review_employees")}
    SELECT r.employee_id,r.item_id,r.item_version FROM due r JOIN review_employees e ON e.id=r.employee_id
    JOIN library_items i ON i.id=r.item_id JOIN library_versions v ON v.item_id=r.item_id AND v.version=r.item_version
    WHERE ${libraryReviewVisible} ORDER BY r.due_at,r.employee_id,r.item_id,r.item_version LIMIT 150`).all(args);
    const mark = db.prepare("UPDATE library_read_requirements SET reminded_at=? WHERE employee_id=? AND item_id=? AND item_version=?");
    for (const {employee_id,item_id,item_version} of rows) {
      notifyLibraryReview(db,employee_id,item_id,item_version,now,true);
      mark.run(now,employee_id,item_id,item_version);
    }
  });
}

function accessVersion(db, item, auth, url, explicitVersion) {
  const employeeId = auth.employee.id;
  const assignmentId = url.searchParams.get("assignmentId") || null;
  const reviewId = url.searchParams.get("reviewId");
  const cellId = url.searchParams.get("cellId");
  const step = assignmentId ? Number(url.searchParams.get("step")) : null;
  const v = explicitVersion || item.current_version;
  const requirement = explicitVersion ? accessibleLibraryReview(db,employeeId,item.id,v) : null;
  const viewerAllowed = libraryAllowed(db, item, employeeId);
  if (cellId !== null) {
    if (reviewId !== null || assignmentId || !explicitVersion || !canOpenLibraryCellMaterial(db,employeeId,cellId,item.id,v)) {
      throw error(404,"Материал недоступен в этой учебной ячейке.");
    }
  } else if (reviewId !== null) {
    if (assignmentId || !explicitVersion || !viewerAllowed || !weeklyReviewMaterials(db,employeeId,reviewId)
      .some(pin => pin.id === item.id && pin.version === explicitVersion)) {
      throw error(404, "Материал недоступен для разбора проверки.");
    }
  } else if (assignmentId) {
    const pin = db.prepare(`SELECT 1 FROM learning_assignments a JOIN library_route_steps s
      ON s.course_id=a.course_id AND s.course_version=a.course_version
      WHERE a.id=? AND a.employee_id=? AND a.status<>'cancelled' AND s.step_number=? AND s.item_id=? AND s.item_version=?`)
      .get(assignmentId, employeeId, step, item.id, v);
    if (!pin || !viewerAllowed) throw error(404, "Материал недоступен для этого назначения.");
  } else if (!manager(auth) && (!viewerAllowed || item.workspace_only && !(explicitVersion && requirement) ||
      (!(explicitVersion && requirement) && (item.status !== "published" || v !== item.current_version)))) {
    throw error(404, "Материал недоступен.");
  }
  const version = db.prepare("SELECT * FROM library_versions WHERE item_id=? AND version=? AND status='published'").get(item.id, v);
  if (!version) throw error(404, "Опубликованная версия недоступна.");
  return { version, requirement, assignmentId, step, reviewId, cellId };
}

function cellStudyContext(db,employeeId,item,context) {
  const {assignmentId,step,version,cellId} = context;
  const pin = assignmentId ? db.prepare(`SELECT p.cell_id AS id,p.cell_version AS version,v.review_months FROM learning_assignments a
    JOIN learning_route_cell_steps p USING (course_id,course_version)
    JOIN learning_cell_versions v ON v.cell_id=p.cell_id AND v.version=p.cell_version
    WHERE a.id=? AND a.employee_id=? AND p.step_number=? AND ${validCellStudyAssignment("a")}`).get(assignmentId,employeeId,step)
    : cellId && db.prepare(`SELECT c.id,v.version,v.review_months FROM learning_cells c JOIN learning_cell_versions v
      ON v.cell_id=c.id AND v.version=c.current_version WHERE c.id=? AND c.archived_at IS NULL`).get(cellId);
  if (pin?.review_months==null || version.scan_status!=="clean" || !cellStudyFormat(version)) return null;
  return {employeeId,cellId:pin.id,cellVersion:pin.version,itemId:item.id,itemVersion:version.version,assignmentId,step};
}

export function canAccessCellScormAsset(db,assignmentId) {
  const study = db.prepare(`SELECT p.*,s.route_assignment_id,s.route_step,i.status,v.status AS version_status,v.scan_status
    FROM learning_cell_scorm_assignments s JOIN learning_cell_material_study p ON p.id=s.study_id
    JOIN library_items i ON i.id=p.item_id JOIN library_versions v ON v.item_id=p.item_id AND v.version=p.item_version
    WHERE s.assignment_id=?`).get(assignmentId);
  if (!study) return !assignmentId.startsWith("cell-player-");
  if (study.cycle!==materialStudyCycle(db,study.employee_id,study.route_assignment_id) ||
      study.scan_status!=="clean" || study.version_status!=="published") return false;
  if (study.cycle===materialStudyCycle(db,study.employee_id) && study.status==="published" &&
      canOpenLibraryCellMaterial(db,study.employee_id,study.cell_id,study.item_id,study.item_version)) return true;
  if (!study.route_assignment_id) return false;
  const row = db.prepare(`SELECT i.* FROM learning_assignments a JOIN learning_route_cell_steps p USING(course_id,course_version)
    JOIN library_items i ON i.id=? WHERE a.id=? AND a.employee_id=? AND ${validCellStudyAssignment("a")}
      AND p.step_number=? AND p.cell_id=? AND p.cell_version=?`)
    .get(study.item_id,study.route_assignment_id,study.employee_id,study.route_step,study.cell_id,study.cell_version);
  return Boolean(row && libraryAllowed(db,row,study.employee_id));
}

function recordActivity(db, employee, item, version, context, eventType) {
  db.prepare(`INSERT INTO library_activity(employee_id,item_id,item_version,assignment_id,step_number,event_type,occurred_at)
    VALUES(?,?,?,?,?,?,?)`).run(employee, item.id, version, context.assignmentId, context.step, eventType, nowIso());
}

export function serveLearningFile(req, res, source, version) {
  const preview = /^(application\/pdf|image\/(png|jpeg|webp)|video\/(mp4|webm|mp2t)|audio\/(mpeg|wav)|text\/plain)$/.test(version.media_type);
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  const suffix = range && !range[1];
  const start = range ? suffix ? Math.max(0, source.size - Number(range[2])) : Number(range[1]) : 0;
  const end = range && !suffix && range[2] ? Math.min(source.size - 1, Number(range[2])) : source.size - 1;
  if (req.headers.range && (!range || (suffix && !range[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end)) {
    res.writeHead(416, { "Content-Range": `bytes */${source.size}` });
    res.end();
    return;
  }
  const fileName = encodeURIComponent(Buffer.from(version.file_name || "material", "utf8").toString("utf8")).replaceAll("'", "%27");
  res.writeHead(range ? 206 : 200, {
    "Content-Type": version.media_type || "application/octet-stream",
    "Content-Length": end - start + 1,
    "Content-Disposition": `${preview ? "inline" : "attachment"}; filename*=UTF-8''${fileName}`,
    "Accept-Ranges": "bytes",
    ...(range && { "Content-Range": `bytes ${start}-${end}/${source.size}` }),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "sandbox; default-src 'none'; media-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'",
  });
  if (req.method === "HEAD" || !source.size) { res.end(); return; }
  const file = fs.createReadStream(source.file, { start, end });
  file.on("error", failure => res.destroy(failure));
  res.on("close", () => file.destroy());
  file.pipe(res);
}

export async function handleLibraryRequest({ req, res, url, db, auth, portalMode, json, readJson, materialsDir, recheck = () => auth }) {
  if (portalMode !== "staff-preview" || !auth) throw error(401, "Войдите в портал.");
  const { pathname } = url;
  const method = req.method;
  const employee = auth.employee.id;
  if (!["GET", "HEAD"].includes(method) && req.headers.origin) {
    const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim().toLowerCase();
    if (req.headers.origin !== `${proto}://${req.headers.host}`) throw error(403, "Origin not allowed");
  }
  if (pathname === "/api/library/items" && method === "GET") return json(res, 200, publicCatalog(db, auth, url));
  if ([libraryCellsPath,libraryLayoutPath,libraryViewPath].includes(pathname)) {
    return await handleLibraryCellCatalog({db,req,res,url,json,auth,readJson,recheck});
  }
  const cover = pathname.match(/^\/api\/library\/cells\/([a-zA-Z0-9_-]{1,140})\/cover$/);
  if (cover && method==="GET") return serveLibraryCellCover(db,employee,cover[1],res);
  if (pathname === "/api/library/summary" && method === "GET") {
    return json(res, 200, { pendingCount: pendingReviews(db, employee).length });
  }
  if (pathname === "/api/library/requirements" && method === "GET") {
    return json(res, 200, { requirements: pendingReviews(db, employee) });
  }

  const previewPage = pathname.match(/^\/api\/library\/items\/([^/]+)\/versions\/(\d+)\/preview-page$/);
  if (previewPage && method==="GET") {
    if (!manager(auth)) throw error(403,"Предпросмотр доступен редактору материалов.");
    const item = findItem(db,decodeURIComponent(previewPage[1]));
    const {version} = accessVersion(db,item,auth,url,Number(previewPage[2]));
    const format = new Map([
      ["application/vnd.openxmlformats-officedocument.presentationml.presentation","slides"],
      ["application/vnd.openxmlformats-officedocument.wordprocessingml.document","document"],
      ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","spreadsheet"],
    ]).get(version.media_type);
    if (!format) throw error(404,"Просмотр страниц недоступен.");
    const file = materialFile(db,version,materialsDir).file;
    const page = url.searchParams.get("page");
    if (page===null) return json(res,200,{pages:await materialDimensions(file,format)});
    const number = Number(page);
    if (!Number.isSafeInteger(number) || number<1 || number>3000) throw error(400,"Укажите номер страницы.");
    const image = await renderMaterialPage(file,format,number);
    res.writeHead(200,{"Content-Type":"image/png","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"});
    return res.end(image);
  }

  const study = pathname.match(/^\/api\/library\/items\/([^/]+)\/versions\/(\d+)\/study(?:\/(page|poster|launch|commit|status|hls\/[a-zA-Z0-9_.-]+))?$/);
  if (study) {
    const item = findItem(db,decodeURIComponent(study[1])), itemVersion = Number(study[2]);
    let expected;
    const verify = session=>{
      if (session?.employee.id!==employee) throw error(401,"Войдите в портал.");
      const context = accessVersion(db,findItem(db,item.id),session,url,itemVersion);
      const pin = cellStudyContext(db,employee,item,context);
      const requested = url.searchParams.get("cellVersion");
      if (!pin || (requested!==null && Number(requested)!==pin.cellVersion) || (expected && expected!==pin.cellVersion)) {
        throw error(404,"Эта версия учебного материала недоступна.");
      }
      expected = pin.cellVersion;
      return pin;
    };
    verify(auth);
    const {version} = accessVersion(db,item,auth,url,itemVersion);
    if (study[3]?.startsWith("hls/")) {
      if (cellStudyFormat(version)!=="video") throw error(404,"Поток недоступен.");
      const name = study[3].slice(4);
      if (method==="POST" && name==="diagnostics") {
        const {event} = await readJson(req,512) ?? {};
        verify(recheck());
        return json(res,200,{recorded:reportVideoPlayback(employee,version.id,event)});
      }
      if (!["GET","HEAD"].includes(method)) throw error(404,"Действие недоступно.");
      materialFile(db,version,materialsDir);
      const source = resolveVideoAsset(db,materialsDir,version.id,name);
      if (name.endsWith(".m3u8")) return serveVideoPlaylist(req,res,source,url.search);
      return serveLearningFile(req,res,source,{media_type:name.endsWith(".mp4") ? "video/mp4" : "video/mp2t",file_name:name});
    }
    if (study[3]==="poster" && method==="GET" && cellStudyFormat(version)==="video") {
      const frame = await videoFirstFrame(materialFile(db,version,materialsDir).file);
      verify(recheck());
      res.writeHead(200,{"Content-Type":"image/jpeg","Content-Length":frame.length,"Cache-Control":"private, no-store",
        "X-Content-Type-Options":"nosniff"});
      return res.end(frame);
    }
    return handleCellMaterialStudy({db,req,res,url,json,readJson,recheck,verify,version,materialsDir,
      source:()=>materialFile(db,version,materialsDir).file,action:study[3]});
  }

  const open = pathname.match(/^\/api\/library\/items\/([^/]+)(?:\/versions\/(\d+))?\/(open|acknowledge)$/);
  if (open) {
    const item = findItem(db, decodeURIComponent(open[1]));
    const context = accessVersion(db, item, auth, url, Number(open[2]) || null);
    const { version } = context;
    if (open[3] === "open" && method === "GET") {
      const preview = manager(auth) && url.searchParams.get("preview")==="1";
      const pin = !preview && cellStudyFormat(version)==="confirm" && cellStudyContext(db,employee,item,context);
      if (version.kind === "link") {
        const location = validatedUrl(version.external_url);
        if (pin) recordCellMaterialSource(db,pin);
        if (!preview) recordActivity(db, employee, item, version.version, context, "opened");
        res.writeHead(303, { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
        return res.end();
      }
      const representation = videoFileVersion(db,version,url.searchParams.get("videoFile"));
      const file = materialFile(db, representation, materialsDir);
      if (pin) recordCellMaterialSource(db,pin);
      if (!preview && (!req.headers.range || req.headers.range.startsWith("bytes=0-"))) recordActivity(db, employee, item, version.version, context, "opened");
      return serveLearningFile(req, res, file, representation);
    }
    if (open[3] === "acknowledge" && method === "POST") {
      if (!context.requirement || context.assignmentId || context.reviewId !== null) throw error(404, "Требование ознакомления не найдено.");
      return json(res, 200, transaction(db, () => {
        const opened = db.prepare(`SELECT 1 FROM library_activity WHERE employee_id=? AND item_id=? AND item_version=?
          AND event_type='opened' LIMIT 1`).get(employee, item.id, version.version);
        if (!opened) throw error(409, "Сначала откройте эту версию материала.");
        const date = nowIso();
        const update = db.prepare(`UPDATE library_read_requirements SET acknowledged_at=?
          WHERE employee_id=? AND item_id=? AND item_version=? AND acknowledged_at IS NULL`).run(date, employee, item.id, version.version);
        if (update.changes) recordActivity(db, employee, item, version.version, context, "acknowledged");
        return { acknowledged: true, acknowledgedAt: context.requirement.acknowledged_at || date };
      }));
    }
  }

  if (!pathname.startsWith("/api/library/manage/")) throw error(404, "Раздел библиотеки не найден.");
  if (!manager(auth)) throw error(403, "Управление доступно менеджеру обучения и администратору.");
  if (pathname==="/api/library/manage/workspace-materials" && method==="POST") {
    const link = url.searchParams.get("kind")==="link";
    const name = link ? "" : safeMaterialName(url.searchParams.get("name"),{allowAttachment:true}).name;
    const data = link ? await readJson(req,4096) : null;
    const externalUrl = link ? validatedUrl(data?.url) : null;
    const title = textField(data?.title ?? url.searchParams.get("title") ?? name,160) || name || "Внешняя ссылка";
    const scanNote = link ? "" : textField(url.searchParams.get("scanNote"),1000);
    function confirmWorkspaceManager() {
      const current = recheck();
      if (!current || current.employee.id!==employee || !manager(current)) throw error(403,"Доступ к управлению материалами изменился.");
      return current;
    }
    confirmWorkspaceManager();
    const id = `lib-${randomUUID()}`;
    const date = nowIso();
    db.prepare(`INSERT INTO library_items(id,title,description,category,tags_json,owner_employee_id,visibility,created_at,updated_at,workspace_only)
      VALUES(?,?,'','','[]',?,'company',?,?,1)`).run(id,title,employee,date,date);
    try {
      const version = link ? addVersion(db,auth,id,{kind:"link",externalUrl,note:""})
        : await uploadVersion(db,id,req,url,materialsDir,confirmWorkspaceManager,{workspace:true});
      await publish(db,id,version.version,{scanNote},materialsDir,confirmWorkspaceManager,{workspaceUpload:true});
      const uploaded = db.prepare("SELECT kind,media_type AS mediaType,size_bytes AS sizeBytes,external_url AS externalUrl FROM library_versions WHERE id=?").get(version.id);
      return json(res,201,{id,version:version.version,title,...uploaded});
    } catch (failure) {
      // An uploaded draft is retained for audit and recovery if publication fails.
      db.prepare("DELETE FROM library_items WHERE id=? AND NOT EXISTS (SELECT 1 FROM library_versions WHERE item_id=?)").run(id,id);
      throw failure;
    }
  }
  if (pathname === "/api/library/manage/items" && method === "GET") {
    const offset = Math.min(100000, Math.max(0, Number.parseInt(url.searchParams.get("offset"), 10) || 0));
    const q = textField(url.searchParams.get("q"), 150).toLocaleLowerCase("ru");
    const items = db.prepare("SELECT * FROM library_items ORDER BY updated_at DESC,id").all().map(itemDto)
      .filter(item => !q || `${item.title} ${item.category}`.toLocaleLowerCase("ru").includes(q));
    const units = db.prepare("SELECT id,name,unit_type FROM org_units WHERE active=1 ORDER BY name,id").all();
    return json(res, 200, { items: items.slice(offset, offset + 24), total: items.length, offset, units });
  }
  if (pathname === "/api/library/manage/items" && method === "POST") {
    const data = metadata(db, await readJson(req, 16384));
    const id = `lib-${randomUUID()}`;
    const date = nowIso();
    transaction(db, () => {
      db.prepare(`INSERT INTO library_items(id,title,description,category,tags_json,owner_employee_id,visibility,org_unit_id,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id, data.title, data.description, data.category, JSON.stringify(data.tags),
        employee, data.visibility, data.orgUnitId, date, date);
      logChange(db, auth, id, "created", data);
    });
    return json(res, 201, { id });
  }
  const itemPath = pathname.match(/^\/api\/library\/manage\/items\/([^/]+)(?:\/(.*))?$/);
  if (!itemPath) throw error(404, "Раздел библиотеки не найден.");
  const id = decodeURIComponent(itemPath[1]);
  const action = itemPath[2] || "";
  const item = findItem(db, id);
  if (item.workspace_only && method!=="GET") throw error(409,"Изменяйте состав материала в обучающей ячейке.");
  function confirmManager() {
    const current = recheck();
    if (!current || current.employee.id !== employee || !manager(current)) throw error(403,"Доступ к управлению библиотекой изменился.");
    return current;
  }
  if (!action && method === "GET") {
    const owner = item.owner_employee_id && db.prepare("SELECT full_name FROM employees WHERE id=?").get(item.owner_employee_id);
    const versions = db.prepare(`SELECT v.*,e.full_name AS author_name FROM library_versions v LEFT JOIN employees e ON e.id=v.author_employee_id
      WHERE v.item_id=? ORDER BY v.version DESC`).all(id);
    const acknowledgements = db.prepare(`SELECT item_version AS version,count(*) AS required,count(acknowledged_at) AS confirmed,max(due_at) AS dueAt
      FROM library_read_requirements WHERE item_id=? GROUP BY item_version`).all(id);
    return json(res, 200, { item: { ...itemDto(item), owner: owner?.full_name || null }, versions: versions.map(describeVersion),
      acknowledgements, automaticMalwareScan });
  }
  const reviewList = action.match(/^versions\/(\d+)\/reviews$/);
  if (reviewList && method === "GET") {
    const version = Number(reviewList[1]);
    const offset = Math.min(100000, Math.max(0, Number.parseInt(url.searchParams.get("offset"), 10) || 0));
    const rows = db.prepare(`SELECT e.id AS employeeId,e.full_name AS name,e.employee_number AS number,r.assigned_at AS assignedAt,r.acknowledged_at AS acknowledgedAt
      FROM library_read_requirements r JOIN employees e ON e.id=r.employee_id
      WHERE r.item_id=? AND r.item_version=? ORDER BY e.full_name,e.id LIMIT 51 OFFSET ?`).all(id, version, offset);
    return json(res, 200, { rows: rows.slice(0, 50), offset, hasMore: rows.length > 50 });
  }
  if (!action && method === "PUT") {
    const data = metadata(db, await readJson(req, 16384));
    transaction(db, () => {
      const current = findItem(db, id);
      if (current.status === "archived") throw error(409, "Ячейка находится в архиве.");
      if (data.visibility === "private" && current.status === "published") {
        throw error(409, "Чтобы убрать опубликованную ячейку из библиотеки, архивируйте её.");
      }
      db.prepare(`UPDATE library_items SET title=?,description=?,category=?,tags_json=?,visibility=?,org_unit_id=?,updated_at=? WHERE id=?`)
        .run(data.title, data.description, data.category, JSON.stringify(data.tags), data.visibility, data.orgUnitId, nowIso(), id);
      logChange(db, auth, id, "metadata_updated", data);
    });
    return json(res, 200, { updated: true });
  }
  if (action === "archive" && method === "POST") {
    transaction(db, () => {
      const changed = db.prepare("UPDATE library_items SET status='archived',updated_at=? WHERE id=? AND status<>'archived'").run(nowIso(), id);
      if (changed.changes) logChange(db, auth, id, "archived", {});
    });
    return json(res, 200, { archived: true });
  }
  if (action === "files" && method === "POST") return json(res, 201, await uploadVersion(db, id, req, url, materialsDir, confirmManager));
  if (action === "links" && method === "POST") {
    const body = await readJson(req, 4096);
    return json(res, 201, addVersion(db, auth, id, { kind: "link", externalUrl: validatedUrl(body?.url), note: textField(body?.note, 1000) }));
  }
  const publication = action.match(/^versions\/(\d+)\/publish$/);
  if (publication && method === "POST") return json(res, 200, await publish(db, id, Number(publication[1]), await readJson(req, 4096), materialsDir, confirmManager));
  throw error(404, "Раздел библиотеки не найден.");
}
