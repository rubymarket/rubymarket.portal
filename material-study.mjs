import { randomUUID } from "node:crypto";

const viewPattern = /^[a-f0-9]{32}$/;
const maxReportSeconds = 120;
const maxViewSeconds = 24 * 60 * 60;
const fail = (status,message) => Object.assign(new Error(message), {status});

function studyTransaction(db, edit) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = edit();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function activity(db, employeeId, assignmentId, materialId, type, seconds, now) {
  db.prepare(`INSERT INTO learning_activity(id,employee_id,assignment_id,material_id,activity_type,duration_seconds,occurred_at)
    VALUES(?,?,?,?,?,?,?)`).run(`activity-${randomUUID()}`,employeeId,assignmentId,materialId,type,seconds,now);
}

export function recordMaterialOpen(db, { employeeId,assignmentId,materialId,now }) {
  activity(db,employeeId,assignmentId,materialId,"open",0,now);
  db.prepare("UPDATE learning_assignments SET status='in_progress' WHERE id=? AND status='assigned'").run(assignmentId);
  db.prepare("UPDATE learning_progress SET started_at=COALESCE(started_at,?),updated_at=? WHERE assignment_id=? AND employee_id=?")
    .run(now,now,assignmentId,employeeId);
}

function ownedView(db, id, {employeeId,assignmentId,materialId}) {
  if (typeof id !== "string" || !viewPattern.test(id)) return null;
  return db.prepare(`SELECT * FROM material_study_views
    WHERE id=? AND employee_id=? AND assignment_id=? AND material_id=?`).get(id,employeeId,assignmentId,materialId);
}

export function isStudyView(db, id, context) {
  return Boolean(ownedView(db,id,context));
}

export function startMaterialStudy(db, id, context) {
  if (typeof id !== "string" || !viewPattern.test(id)) throw fail(400,"Некорректный сеанс просмотра материала.");
  return studyTransaction(db,()=>{
    if (ownedView(db,id,context)) return { id,replay:true };
    if (db.prepare("SELECT 1 FROM material_study_views WHERE id=?").get(id)) throw fail(409,"Сеанс просмотра уже используется.");
    const now = new Date().toISOString();
    db.prepare("UPDATE material_study_views SET closed_at=? WHERE employee_id=? AND closed_at IS NULL").run(now,context.employeeId);
    db.prepare(`INSERT INTO material_study_views(id,employee_id,assignment_id,material_id,opened_at,last_report_at)
      VALUES(?,?,?,?,?,?)`).run(id,context.employeeId,context.assignmentId,context.materialId,now,now);
    recordMaterialOpen(db,{...context,now});
    return { id,replay:false };
  });
}

export function reportMaterialStudy(db, id, context, body) {
  const { seconds,closed,position } = body ?? {};
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > maxViewSeconds || typeof closed !== "boolean" ||
      position!=null && (!Number.isSafeInteger(position) || position<0 || position>maxViewSeconds*1000)) {
    throw fail(400,"Некорректный интервал просмотра материала.");
  }
  return studyTransaction(db,()=>{
    const view = ownedView(db,id,context);
    if (!view) throw fail(404,"Сеанс просмотра не найден.");
    if (view.closed_at || seconds < view.reported_seconds) return { creditedSeconds:0, active:!view.closed_at };
    if (!closed && seconds === view.reported_seconds) return { creditedSeconds:0,active:true };
    const now = new Date();
    const elapsed = Math.max(0,Math.ceil((+now - Date.parse(view.last_report_at))/1000));
    const creditedSeconds = Math.min(seconds - view.reported_seconds,elapsed,maxReportSeconds);
    const stamp = now.toISOString();
    if (creditedSeconds) activity(db,context.employeeId,context.assignmentId,context.materialId,"progress",creditedSeconds,stamp);
    db.prepare("UPDATE material_study_views SET reported_seconds=?,last_report_at=?,closed_at=?,viewer_position=COALESCE(?,viewer_position) WHERE id=?")
      .run(seconds,stamp,closed ? stamp : null,position ?? null,id);
    return { creditedSeconds,active:!closed };
  });
}
