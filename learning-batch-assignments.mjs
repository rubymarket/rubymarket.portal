import { createHash, randomUUID } from "node:crypto";
import { canStartLearning, createAssignmentTree, publishedCourse } from "./learning-api.mjs";
import { formatCompanyMinute, parseCompanyMinute } from "./company-calendar.mjs";

import { hasPermission, permissionScope } from "./portal-permissions.mjs";

const base = "/api/learning/assignment-batches";
const maxEmployees = 2000;
const idPattern = /^[A-Za-z0-9_-]{1,140}$/;
const batchPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const failure = (status, message) => Object.assign(new Error(message), { status });
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const positionKey = value => String(value || "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("ru");
const collator = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });

function branches(units, startingIds) {
  const active = new Set(units.map(unit => unit.id));
  const children = new Map();
  for (const unit of units) {
    if (!children.has(unit.parent_id)) children.set(unit.parent_id, []);
    children.get(unit.parent_id).push(unit.id);
  }
  const pending = startingIds.filter(id => active.has(id));
  const seen = new Set(pending);
  while (pending.length) {
    for (const child of children.get(pending.pop()) || []) {
      if (seen.has(child)) continue;
      seen.add(child);
      pending.push(child);
    }
  }
  return seen;
}

function assignmentAudience(db, actor) {
  const units = db.prepare("SELECT id,parent_id,name FROM org_units WHERE active=1 ORDER BY id").all();
  const grants = permissionScope(actor.employee.roles, "learning.assign");
  const scope = grants.global ? null : branches(units, grants.orgUnits);
  const availableUnits = scope ? units.filter(unit => scope.has(unit.id)) : units;
  const names = new Map(availableUnits.map(unit => [unit.id, unit.name]));
  const employees = db.prepare(`SELECT id,employee_number AS number,full_name AS name,position_title AS position,org_unit_id AS orgUnit
    FROM employees WHERE employment_status='active' ORDER BY id`).all().filter(row => !scope || scope.has(row.orgUnit));
  return { units: availableUnits, names, employees };
}

function assignmentBatchConfig(body) {
  const { courseId, unitId, position, dueDate, employeeQuery = "" } = body ?? {};
  const includeCompleted = body?.includeCompleted === true;
  if (typeof courseId !== "string" || !idPattern.test(courseId) ||
      (unitId !== null && (typeof unitId !== "string" || !idPattern.test(unitId))) ||
      typeof position !== "string" || position.length > 180 || typeof dueDate !== "string" || dueDate.length > 10 ||
      typeof employeeQuery !== "string" || employeeQuery.length > 160) {
    throw failure(400, "Выберите обучение и аудиторию, затем проверьте срок.");
  }
  return { courseId, unitId, position: positionKey(position), dueDate, includeCompleted,
    employeeQuery: positionKey(employeeQuery), routeOnly: body?.routeOnly === true };
}

function createBatchPlan(db, auth, config, now) {
  const course = publishedCourse(db, config.courseId);
  if (!course) throw failure(409, "Выбранное обучение больше не опубликовано.");
  if (config.routeOnly && course.course_type !== "route") {
    throw failure(400, "Выберите опубликованный учебный маршрут.");
  }
  const audience = assignmentAudience(db, auth);
  if (config.unitId && !audience.names.has(config.unitId)) {
    throw failure(403, "Подразделение находится вне области вашей роли или больше не действует.");
  }
  const branch = config.unitId ? branches(audience.units, [config.unitId]) : null;
  const searchWords = config.employeeQuery?.split(" ").filter(Boolean) ?? [];
  const candidates = audience.employees.filter(employee => {
    if ((branch && !branch.has(employee.orgUnit)) || (config.position && config.position !== positionKey(employee.position))) return false;
    if (!searchWords.length) return true;
    const name = positionKey(employee.name).replaceAll("ё", "е");
    return searchWords.every(word => name.includes(word.replaceAll("ё", "е")));
  });
  if (candidates.length > maxEmployees) throw failure(409, "Выберите более узкое подразделение или должность. В одном списке до 2000 сотрудников.");
  let dueAt = null;
  if (config.dueDate) {
    const minute = parseCompanyMinute(`${config.dueDate}T23:59`);
    if (!minute || config.dueDate < formatCompanyMinute(now).slice(0, 10)) {
      throw failure(400, "Выберите сегодняшнюю или будущую дату окончания.");
    }
    dueAt = new Date(Date.parse(minute) + 59_999).toISOString();
  }
  const recent = new Map(db.prepare(`SELECT employee_id,
    max(status IN ('assigned','in_progress','overdue')) AS has_open,
    max(status='completed' AND course_version=?) AS has_completed
    FROM learning_assignments WHERE course_id=? AND parent_assignment_id IS NULL AND status<>'cancelled' GROUP BY employee_id`)
    .all(course.version, course.id).map(row => [row.employee_id, row]));
  const rows = candidates.map(employee => {
    const previous = recent.get(employee.id);
    const reason = previous?.has_open ? "open"
      : previous?.has_completed && !config.includeCompleted ? "completed"
        : canStartLearning(db, employee.id, course.id, course.version) ? null : "unavailable";
    return { ...employee, department: audience.names.get(employee.orgUnit) ?? null, reason };
  });
  return {
    course: { id: course.id, title: course.title, version: course.version },
    dueAt, criteria: { ...config, department: audience.names.get(config.unitId) ?? null },
    rows, fingerprint: digest({ course: [course.id, course.version, course.title], dueAt, rows }),
  };
}

function batchTransaction(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function previewAssignmentBatch(db, actor, config) {
  return batchTransaction(db, () => {
    const time = new Date();
    const plan = createBatchPlan(db, actor, config, time);
    const id = randomUUID();
    const expiresAt = new Date(+time + 20 * 60_000).toISOString();
    db.prepare(`INSERT INTO learning_assignment_batch_previews(id,actor_employee_id,session_hash,config_json,audience_digest,expires_at)
      VALUES(?,?,?,?,?,?) ON CONFLICT(actor_employee_id) DO UPDATE SET id=excluded.id,session_hash=excluded.session_hash,
      config_json=excluded.config_json,audience_digest=excluded.audience_digest,expires_at=excluded.expires_at`)
      .run(id, actor.employee.id, actor.session.tokenHash, JSON.stringify(config), plan.fingerprint, expiresAt);
    const rows = plan.rows.map(({ orgUnit, ...employee }) => employee)
      .sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.number, b.number));
    return { id, expiresAt, course: plan.course, dueAt: plan.dueAt, rows };
  });
}

function issueAssignmentBatch(db, actor, body) {
  const { id, employeeIds } = body ?? {};
  if (typeof id !== "string" || !batchPattern.test(id) || !Array.isArray(employeeIds) || !employeeIds.length ||
      employeeIds.length > maxEmployees || !employeeIds.every(employee => typeof employee === "string" && idPattern.test(employee))) {
    throw failure(400, "Проверьте список и выберите сотрудников для назначения.");
  }
  const selection = [...new Set(employeeIds)].sort();
  if (selection.length !== employeeIds.length) throw failure(400, "В списке повторяются сотрудники.");
  const selectionDigest = digest(selection);
  return batchTransaction(db, () => {
    const existing = db.prepare(`SELECT selection_digest,assigned_count,course_version,due_at FROM learning_assignment_batches
      WHERE id=? AND actor_employee_id=?`).get(id, actor.employee.id);
    if (existing) {
      if (selectionDigest !== existing.selection_digest) throw failure(409, "Этот список уже использован для другого набора сотрудников.");
      return { id, assigned: existing.assigned_count, courseVersion: existing.course_version, dueAt: existing.due_at, replay: true };
    }
    const now = new Date().toISOString();
    const preview = db.prepare(`SELECT config_json,audience_digest FROM learning_assignment_batch_previews
      WHERE id=? AND actor_employee_id=? AND session_hash=? AND expires_at>?`).get(id, actor.employee.id, actor.session.tokenHash, now);
    if (!preview) throw failure(409, "Предварительный список устарел. Сформируйте его заново.");
    const plan = createBatchPlan(db, actor, JSON.parse(preview.config_json), now);
    if (plan.fingerprint !== preview.audience_digest) {
      throw failure(409, "Состав группы, доступ к обучению или версия изменились. Сформируйте список заново.");
    }
    const allowed = new Set(plan.rows.filter(row => !row.reason).map(row => row.id));
    if (selection.some(employee => !allowed.has(employee))) throw failure(409, "Выбран сотрудник, которому сейчас нельзя назначить это обучение.");
    db.prepare(`INSERT INTO learning_assignment_batches(id,actor_employee_id,course_id,course_version,course_title,criteria_json,
      selection_digest,assigned_count,due_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .run(id, actor.employee.id, plan.course.id, plan.course.version, plan.course.title, JSON.stringify(plan.criteria), selectionDigest,
        selection.length, plan.dueAt, now);
    for (const employeeId of selection) {
      createAssignmentTree(db, employeeId, plan.course.id, plan.course.version, "manual", plan.dueAt, actor.employee.id, null, `batch:${id}`);
    }
    db.prepare("DELETE FROM learning_assignment_batch_previews WHERE id=?").run(id);
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
      VALUES(?,?,?,'learning.assignment.batch_created','assignment_batch',?,?,?)`)
      .run(randomUUID(), actor.employee.id, actor.employee.employeeNumber, id, JSON.stringify({
        courseId: plan.course.id, courseVersion: plan.course.version, assigned: selection.length, criteria: plan.criteria, dueAt: plan.dueAt,
      }), now);
    return { id, assigned: selection.length, courseVersion: plan.course.version, dueAt: plan.dueAt, replay: false };
  });
}

export async function handleAssignmentBatches({ db, req, res, url, json, readJson, recheck }) {
  const access = () => {
    const actor = recheck();
    if (!actor) throw failure(401, "Войдите в портал.");
    if (!hasPermission(actor.employee, "learning.assign")) {
      throw failure(403, "Недостаточно прав для назначения обучения.");
    }
    return actor;
  };
  const actor = access();
  if (url.pathname === base && req.method === "GET") {
    const audience = assignmentAudience(db, actor);
    const courses = db.prepare(`SELECT c.id,c.course_type AS type,v.title,v.version FROM courses c JOIN course_versions v
      ON v.course_id=c.id AND v.version=(SELECT MAX(version) FROM course_versions WHERE course_id=c.id AND published_at IS NOT NULL)
      WHERE c.status<>'archived' AND (?=0 OR c.course_type='route')`)
      .all(Number(url.searchParams.get("type") === "route")).sort((a, b) => collator.compare(a.title, b.title));
    const units = audience.units.map(unit => ({ id: unit.id, name: unit.name, parent: audience.names.get(unit.parent_id) ?? null }))
      .sort((a, b) => collator.compare(a.name, b.name));
    const uniquePositions = new Map(audience.employees.map(employee => [positionKey(employee.position), employee.position?.trim() || ""]));
    const positions = [...uniquePositions.values()].filter(Boolean).sort(collator.compare);
    const history = db.prepare(`SELECT id,course_title,course_version,assigned_count,due_at,created_at
      FROM learning_assignment_batches WHERE actor_employee_id=? ORDER BY created_at DESC,id DESC LIMIT 20`).all(actor.employee.id);
    return json(res, 200, { courses, units, positions, history, today: formatCompanyMinute(Date.now()).slice(0, 10) });
  }
  const detailId = url.pathname.slice(base.length + 1);
  if (req.method === "GET" && batchPattern.test(detailId)) {
    const batch = db.prepare(`SELECT course_title,course_version,assigned_count,due_at,created_at
      FROM learning_assignment_batches WHERE id=? AND actor_employee_id=?`).get(detailId, actor.employee.id);
    if (!batch) throw failure(404, "Пакет назначений не найден.");
    const affected = new Map(db.prepare(`SELECT employee_id,status FROM learning_assignments
      WHERE source_event_id=? AND parent_assignment_id IS NULL`).all(`batch:${detailId}`).map(row => [row.employee_id, row.status]));
    const audience = assignmentAudience(db, actor);
    const members = audience.employees.filter(employee => affected.has(employee.id)).map(({ id, name, number, orgUnit }) =>
      ({ id, name, number, department: audience.names.get(orgUnit) ?? null, status: affected.get(id) }))
      .sort((a, b) => collator.compare(a.name, b.name));
    return json(res, 200, { batch, members });
  }
  if (url.pathname === `${base}/preview` && req.method === "POST") {
    const config = assignmentBatchConfig(await readJson(req, 8192));
    return json(res, 200, previewAssignmentBatch(db, access(), config));
  }
  if (url.pathname === `${base}/confirm` && req.method === "POST") {
    const body = await readJson(req, 384 * 1024);
    const result = issueAssignmentBatch(db, access(), body);
    return json(res, result.replay ? 200 : 201, result);
  }
  return json(res, 404, { error: "Действие не найдено." });
}
