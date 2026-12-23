import { randomUUID } from "node:crypto";
import { createAssignmentTree, publishedCourse } from "./learning-api.mjs";
import { hasPermission } from "./portal-permissions.mjs";
import { formatCompanyMinute, parseCompanyMinute } from "./company-calendar.mjs";
import { publishPortalNotification } from "./notification-api.mjs";

const base = "/api/learning/manage/automation";
const events = ["hire", "transfer", "recurring"];
const dayMs = 86_400_000;
const companyDate = value => formatCompanyMinute(value).slice(0, 10);
const shift = (date, days) => new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
const fail = (status, message) => Object.assign(new Error(message), { status });
const clean = value => typeof value === "string" ? value.trim() : "";
const audience = `e.employment_status='active' AND (? IS NULL OR ?=trim(e.position_title) COLLATE NOCASE)
  AND (? IS NULL OR ? IN (WITH RECURSIVE parents(id,parent_id) AS (
    SELECT id,parent_id FROM org_units WHERE id=e.org_unit_id AND active=1
    UNION SELECT u.id,u.parent_id FROM org_units u JOIN parents p ON u.id=p.parent_id WHERE u.active=1
  ) SELECT id FROM parents))`;
const scopeArgs = (position, org) => [position, position, org, org];

function transaction(db, operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function currentRule(db, id) {
  return db.prepare(`SELECT r.next_run_on,v.* FROM learning_automation_rules r JOIN learning_automation_versions v
    ON v.rule_id=r.id AND v.version=r.current_version WHERE r.id=?`).get(id);
}

function ruleValues(db, input, current, today, preview = false) {
  const title = clean(input?.title);
  const trigger = clean(input?.triggerType);
  const courseId = clean(input?.courseId);
  const position = clean(input?.positionTitle) || null;
  const org = clean(input?.orgUnitId) || null;
  const due = input?.dueDays;
  const enabled = input?.enabled;
  if (!title || title.length > 120 || !events.includes(trigger) || !Number.isInteger(due) || due < 1 || due > 365 || typeof enabled !== "boolean" || (position?.length ?? 0) > 180) {
    throw fail(400, "Укажите название, событие и срок от 1 до 365 дней.");
  }
  if (!publishedCourse(db, courseId) && (enabled || current?.course_id !== courseId)) throw fail(409, "Выберите опубликованный курс или маршрут.");
  if (org && !db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1").get(org) && (enabled || current?.org_unit_id !== org)) {
    throw fail(409, "Выберите действующее подразделение.");
  }
  let first = null;
  let interval = null;
  if (trigger === "recurring") {
    first = clean(input.firstRunOn);
    interval = input.intervalDays;
    if (!parseCompanyMinute(`${first}T00:00`) || !Number.isInteger(interval) || interval < 1 || interval > 365) {
      throw fail(400, "Укажите дату первого запуска и интервал от 1 до 365 дней.");
    }
    if (!preview && first < today && first !== current?.first_run_on) throw fail(400, "Для новой серии выберите сегодня или будущую дату.");
  }
  return { title, trigger, courseId, position, org, due, enabled, first, interval };
}

function saveRule(db, auth, id, input, now) {
  return transaction(db, () => {
    const current = id ? currentRule(db, id) : null;
    if (id && !current) throw fail(404, "Правило не найдено.");
    if (current && input?.expectedVersion !== current.version) throw fail(409, "Правило уже изменилось. Обновите список.");
    const values = ruleValues(db, input, current, companyDate(now));
    const ruleId = id || randomUUID();
    const version = (current?.version || 0) + 1;
    const { title, trigger, courseId, position, org, due, enabled, first, interval } = values;
    const sameSeries = current?.first_run_on === first && current?.interval_days === interval;
    const next = sameSeries ? current.next_run_on : first;
    if (!current) db.prepare("INSERT INTO learning_automation_rules VALUES(?,?,?,?)").run(ruleId, version, next, now);
    db.prepare(`INSERT INTO learning_automation_versions
      (rule_id,version,title,trigger_type,course_id,org_unit_id,position_title,due_days,first_run_on,interval_days,enabled,created_at,created_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(ruleId, version, title, trigger, courseId, org, position, due, first, interval, Number(enabled), now, auth.employee.id);
    if (current) db.prepare("UPDATE learning_automation_rules SET current_version=?,next_run_on=?,updated_at=? WHERE id=?").run(version, next, now, id);
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
      VALUES(?,?,?,'learning.automation.rule_saved','learning_automation_rule',?,?,?)`)
      .run(randomUUID(), auth.employee.id, auth.employee.employeeNumber, ruleId, JSON.stringify({ version, ...values }), now);
    return { id: ruleId, version };
  });
}

export async function handleLearningAutomation({ db, auth, req, res, url, json, readJson }) {
  if (!auth) throw fail(401, "Войдите в портал.");
  if (!hasPermission(auth?.employee, "learning.automation", { global: true })) throw fail(403, "Требуются права менеджера обучения или администратора.");
  const path = url.pathname;
  const now = new Date().toISOString();
  if (path === base && req.method === "GET") {
    const rules = db.prepare(`SELECT v.*,r.next_run_on,c.title AS course_title,u.name AS org_name
      FROM learning_automation_rules r JOIN learning_automation_versions v ON v.rule_id=r.id AND v.version=r.current_version
      JOIN courses course ON course.id=v.course_id JOIN course_versions c ON c.course_id=course.id AND c.version=course.current_version
      LEFT JOIN org_units u ON u.id=v.org_unit_id ORDER BY r.updated_at DESC,r.id`).all();
    const courses = db.prepare(`SELECT c.id,cv.title,c.course_type FROM courses c JOIN course_versions cv
      ON cv.course_id=c.id AND cv.version=(SELECT max(version) FROM course_versions WHERE course_id=c.id AND published_at IS NOT NULL)
      WHERE c.status<>'archived' ORDER BY cv.title`).all();
    const units = db.prepare(`SELECT u.id,u.name,p.name AS parent_name FROM org_units u LEFT JOIN org_units p ON p.id=u.parent_id
      WHERE u.active=1 ORDER BY u.name,p.name`).all();
    const positions = db.prepare("SELECT DISTINCT trim(position_title) AS name FROM employees WHERE employment_status='active' AND trim(position_title)<>'' ORDER BY name").all();
    return json(res, 200, { rules, courses, units, positions, today: companyDate(now) });
  }
  if (path === `${base}/history` && req.method === "GET") {
    const rows = db.prepare(`SELECT j.id,j.event_key,j.created_at,j.finished_at,j.state,j.detail,j.assignment_id,
      j.employee_id,e.employee_number,e.full_name,v.title,v.version,v.trigger_type,cv.title AS course_title
      FROM learning_automation_jobs j JOIN learning_automation_versions v ON v.rule_id=j.rule_id AND v.version=j.rule_version
      JOIN employees e ON e.id=j.employee_id LEFT JOIN learning_assignments a ON a.id=j.assignment_id
      LEFT JOIN course_versions cv ON cv.course_id=a.course_id AND cv.version=a.course_version ORDER BY j.created_at DESC,j.id DESC LIMIT 100`).all();
    return json(res, 200, { items: rows });
  }
  if (path === `${base}/preview` && req.method === "POST") {
    const values = ruleValues(db, await readJson(req, 8 * 1024), null, companyDate(now), true);
    const args = scopeArgs(values.position, values.org);
    const count = db.prepare(`SELECT COUNT(*) AS total FROM employees e WHERE ${audience}`).get(...args).total;
    const examples = db.prepare(`SELECT e.id AS employee_id,e.full_name,e.employee_number FROM employees e
      WHERE ${audience} ORDER BY e.full_name,e.id LIMIT 8`).all(...args);
    return json(res, 200, { count, examples });
  }
  const item = path.match(/^\/api\/learning\/manage\/automation\/([a-f0-9-]{36})$/);
  if (path === base && req.method === "POST" || item && req.method === "PUT") {
    const saved = saveRule(db, auth, item?.[1], await readJson(req, 8 * 1024), now);
    return json(res, item ? 200 : 201, saved);
  }
  throw fail(404, "Действие не найдено.");
}

function enqueueRecurring(db, today, now) {
  if (!db.prepare("SELECT 1 FROM learning_automation_rules WHERE next_run_on<=? LIMIT 1").get(today)) return;
  transaction(db, () => {
    const rules = db.prepare(`SELECT v.rule_id,v.version,v.interval_days,r.next_run_on FROM learning_automation_rules r
      JOIN learning_automation_versions v ON v.rule_id=r.id AND v.version=r.current_version WHERE v.enabled=1 AND r.next_run_on<=?`).all(today);
    const insert = db.prepare(`INSERT INTO learning_automation_jobs(id,rule_id,rule_version,employee_id,event_key,created_at)
      SELECT lower(hex(randomblob(16))),rule_id,version,employee_id,?,? FROM learning_automation_matches WHERE rule_id=?
      ON CONFLICT(rule_id,employee_id,event_key) DO NOTHING`);
    for (const rule of rules) {
      const days = Math.floor((Date.parse(today) - Date.parse(rule.next_run_on)) / dayMs);
      const mostRecent = shift(rule.next_run_on, Math.floor(days / rule.interval_days) * rule.interval_days);
      insert.run(`recurring:${mostRecent}`, now, rule.rule_id);
      db.prepare("UPDATE learning_automation_rules SET next_run_on=? WHERE id=?").run(shift(mostRecent, rule.interval_days), rule.rule_id);
    }
  });
}

function processJob(db, id, today, now) {
  transaction(db, () => {
    const job = db.prepare(`SELECT j.*,v.course_id,v.trigger_type,v.org_unit_id,v.position_title,v.due_days
      FROM learning_automation_jobs j JOIN learning_automation_versions v ON v.rule_id=j.rule_id AND v.version=j.rule_version
      WHERE j.id=? AND j.state='pending'`).get(id);
    if (!job) return;
    const finish = (state, detail, assignment = null) => db.prepare(`UPDATE learning_automation_jobs
      SET state=?,detail=?,assignment_id=?,finished_at=? WHERE id=?`).run(state, detail, assignment, now, id);
    if (!db.prepare(`SELECT 1 FROM employees e WHERE e.id=? AND ${audience}`).get(job.employee_id, ...scopeArgs(job.position_title, job.org_unit_id))) {
      finish("skipped", "Сотрудник больше не входит в аудиторию правила.");
      return;
    }
    if (db.prepare(`SELECT 1 FROM learning_assignments WHERE employee_id=? AND course_id=? AND parent_assignment_id IS NULL
      AND status IN ('assigned','in_progress','overdue')`).get(job.employee_id, job.course_id)) {
      finish("skipped", "По этому курсу уже есть незавершённое назначение.");
      return;
    }
    const course = publishedCourse(db, job.course_id);
    if (!course) { finish("error", "Курс или маршрут недоступен для назначения."); return; }
    const due = parseCompanyMinute(`${shift(today, job.due_days)}T23:59`);
    db.exec("SAVEPOINT assign_automation");
    let assignment;
    try {
      assignment = createAssignmentTree(db, job.employee_id, course.id, course.version, job.trigger_type, due, null, null, `automation:${id}`);
    } catch (error) {
      db.exec("ROLLBACK TO assign_automation; RELEASE assign_automation");
      if (!error.status || error.status >= 500) throw error;
      finish("error", error.message);
      return;
    }
    db.exec("RELEASE assign_automation");
    finish("assigned", null, assignment);
  });
}

function sendReminders(db, today, now) {
  const cutoff = parseCompanyMinute(`${shift(today, 2)}T23:59`);
  const dueRows = () => db.prepare(`SELECT j.id,j.assignment_id,a.employee_id,a.due_at,cv.title FROM learning_automation_jobs j
    JOIN learning_assignments a ON a.id=j.assignment_id JOIN employees e ON e.id=a.employee_id
    JOIN course_versions cv ON cv.course_id=a.course_id AND cv.version=a.course_version
    WHERE j.state='assigned' AND e.employment_status='active' AND a.status IN ('assigned','in_progress','overdue')
    AND ((a.due_at<=? AND j.overdue_sent_at IS NULL) OR (a.due_at>? AND a.due_at<=? AND j.reminder_sent_at IS NULL))
    LIMIT 150`).all(now, now, cutoff);
  if (!dueRows().length) return;
  transaction(db, () => {
    for (const row of dueRows()) {
      const overdue = row.due_at <= now;
      publishPortalNotification(db, { employeeId: row.employee_id, category: "learning", source: `automation:${row.id}:${overdue ? "overdue" : "due"}`,
        title: overdue ? "Срок обучения истёк" : "Скоро срок обучения", body: row.title, view: "learning", learningAssignmentId:row.assignment_id, now });
      db.prepare(`UPDATE learning_automation_jobs SET ${overdue ? "overdue_sent_at" : "reminder_sent_at"}=? WHERE id=?`).run(now, row.id);
    }
  });
}

export function runLearningAutomation(db, { now = new Date().toISOString(), onError = () => {} } = {}) {
  const today = companyDate(now);
  enqueueRecurring(db, today, now);
  const queued = db.prepare("SELECT id FROM learning_automation_jobs WHERE state='pending' ORDER BY created_at,rowid LIMIT 150").all();
  for (const { id } of queued) {
    try { processJob(db, id, today, now); }
    catch (error) { onError(id, error); }
  }
  sendReminders(db, today, now);
}
