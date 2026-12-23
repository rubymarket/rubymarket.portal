import { randomUUID } from "node:crypto";
import { parseCompanyMinute } from "./company-calendar.mjs";
import { learningWeek } from "./learning-weekly-metrics.mjs";
import { hasPermission } from "./portal-permissions.mjs";

const fail = (status,message) => Object.assign(new Error(message),{status});
const base = "/api/learning/manage/weekly/launches";

export function enqueueCellLaunch(db, cellId, draft, actorId, now) {
  if (!draft.novelty && !draft.launch_requested) return;
  const nextWeek = learningWeek(learningWeek(now).until);
  db.prepare(`INSERT INTO learning_weekly_launches
    (id,cell_id,cell_version,target_week,org_unit_id,created_by,created_at)
    VALUES(?,?,?,?,?,?,?)`).run(randomUUID(),cellId,draft.version,nextWeek.localStart,draft.org_unit_id,actorId,now);
}

export async function handleWeeklyLaunches({db,req,res,url,json,readJson,recheck,actor,now}) {
  if (!hasPermission(actor.employee,"learning.automation",{global:true})) throw fail(403,"Нужно право управления автоматизацией обучения.");
  if (url.pathname === base && req.method==="GET") {
    const entries = db.prepare(`SELECT q.id,q.cell_id AS cellId,q.cell_version AS version,q.target_week AS targetWeek,
      q.org_unit_id AS orgUnitId,q.state,q.blocked_reason AS blockedReason,q.launched_week AS launchedWeek,q.launched_count AS launchedCount,
      c.title,c.importance
      FROM learning_weekly_launches q JOIN learning_cell_versions c ON c.cell_id=q.cell_id AND c.version=q.cell_version
      ORDER BY q.state<>'queued',q.target_week,q.created_at,q.id`).all();
    const units = db.prepare("SELECT id,name FROM org_units WHERE active=1 ORDER BY name,id").all();
    return json(res,200,{entries,units,earliestWeek:learningWeek(now).localStart});
  }
  const match = /^\/api\/learning\/manage\/weekly\/launches\/([0-9a-f-]{36})$/.exec(url.pathname);
  if (!match || req.method!=="PUT") throw fail(404,"Действие недоступно.");
  const input = await readJson(req,8*1024);
  const current = recheck();
  if (current?.employee.id !== actor.employee.id || !hasPermission(current.employee,"learning.automation",{global:true})) {
    throw fail(403,"Доступ к очереди изменился.");
  }
  const id = match[1];
  const cancelled = input?.cancel === true;
  const { targetWeek,orgUnitId } = input ?? {};
  if (!cancelled) {
    const anchor = parseCompanyMinute(`${targetWeek}T12:00`);
    if (!anchor || learningWeek(anchor).localStart!==targetWeek || targetWeek<learningWeek(now).localStart) {
      throw fail(400,"Выберите понедельник текущей или будущей недели.");
    }
    if (orgUnitId !== null && (typeof orgUnitId!=="string" || !db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1").get(orgUnitId))) {
      throw fail(400,"Выберите действующее подразделение.");
    }
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const changed = cancelled
      ? db.prepare("UPDATE learning_weekly_launches SET state='cancelled',blocked_reason=NULL WHERE id=? AND state='queued'").run(id)
      : db.prepare(`UPDATE learning_weekly_launches SET target_week=?,org_unit_id=?,blocked_reason=NULL WHERE id=? AND state='queued'`)
        .run(targetWeek,orgUnitId,id);
    if (!changed.changes) throw fail(409,"Запуск уже обработан или отсутствует.");
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
      VALUES(?,?,?,?,'learning_weekly_launch',?,?,?)`).run(randomUUID(),current.employee.id,current.employee.employeeNumber,
      cancelled ? "learning.weekly.launch_cancelled" : "learning.weekly.launch_scheduled",id,
      JSON.stringify(cancelled ? {state:"cancelled"} : {targetWeek,orgUnitId}),now);
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  return json(res,200,{id});
}
