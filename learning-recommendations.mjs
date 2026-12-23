import { randomUUID } from "node:crypto";
import { canStartLearning, createAssignmentTree, publishedCourse } from "./learning-api.mjs";
import { hasPermission } from "./portal-permissions.mjs";
import { formatCompanyMinute, parseCompanyMinute } from "./company-calendar.mjs";
import { gatewayEmployeeField, gatewayEmployeeIdentity } from "./gateway-employee-id.mjs";

const managePath = "/api/portal/manage/recommendations";
const employeePath = "/api/portal/recommendations";
const dayMs = 86_400_000;
const fail = (status, message) => Object.assign(new Error(message), { status });
const companyDay = value => formatCompanyMinute(value).slice(0, 10);
const clean = value => typeof value === "string" ? value.trim() : "";
const metricNumber = value => Number.isFinite(value) && Math.abs(value) <= 1_000_000_000_000;

export function normalizeSalesMetricRows(rows, measuredOn, now) {
  if (typeof measuredOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(measuredOn) || !parseCompanyMinute(`${measuredOn}T00:00`) ||
      measuredOn > companyDay(now) || !Array.isArray(rows) || !rows.length || rows.length > 1000) {
    throw fail(400, "Укажите дату показателя по Алматы и от 1 до 1000 строк.");
  }
  const identities = rows.map(row => gatewayEmployeeIdentity(row));
  const field = gatewayEmployeeField(identities);
  const seen = new Set();
  return rows.map((row, index)=>{
    const identity = identities[index];
    if (!metricNumber(row?.value) || seen.has(identity[field])) {
      throw fail(400, "В строках нужны уникальные идентификаторы сотрудников и числовые значения.");
    }
    seen.add(identity[field]);
    return {...identity,value:row.value};
  });
}

export function importSalesMetrics(db, { rows, code, measuredOn }, source, now) {
  const observations = normalizeSalesMetricRows(rows,measuredOn,now);
  const field = gatewayEmployeeField(observations);
  const column = field === "portalId" ? "id" : "employee_number";
  const lookup = db.prepare(`SELECT id FROM employees WHERE ${column}=? AND employment_status='active'`);
  const find = db.prepare("SELECT value FROM sales_metric_observations WHERE source=? AND code=? AND employee_id=? AND measured_on=?");
  const insert = db.prepare("INSERT INTO sales_metric_observations VALUES(?,?,?,?,?,?)");
  let added = 0;
  for (const row of observations) {
    const employee = lookup.get(row[field]);
    if (!employee) throw fail(409, "В пакете есть сотрудник, отсутствующий в активном реестре.");
    const existing = find.get(source, code, employee.id, measuredOn);
    if (existing) {
      if (existing.value !== row.value) throw fail(409, "За эту дату уже принято другое значение показателя.");
      continue;
    }
    insert.run(source, code, employee.id, measuredOn, row.value, now);
    added += 1;
  }
  return { employees: rows.length, rows: rows.length, added, unchanged: rows.length - added };
}

const currentRules = `SELECT v.* FROM learning_recommendation_rules r JOIN learning_recommendation_versions v
  ON v.rule_id=r.id AND v.version=r.current_version`;

function validateRule(db, input, sources) {
  const title = clean(input?.title);
  const courseId = clean(input?.courseId);
  const orgId = clean(input?.orgId) || null;
  const { lookbackDays, enabled } = input || {};
  if (!title || title.length > 120 || !Number.isInteger(lookbackDays) || lookbackDays < 1 || lookbackDays > 365 ||
      typeof enabled !== "boolean") throw fail(400, "Укажите название и период от 1 до 365 дней.");
  if (!courseId || !(enabled ? publishedCourse(db, courseId) : db.prepare("SELECT id FROM courses WHERE id=?").get(courseId))) {
    throw fail(409, "Выберите опубликованный курс или маршрут.");
  }
  if (orgId && !db.prepare("SELECT 1 FROM org_units WHERE id=? AND (active=1 OR ?=0)").get(orgId, Number(enabled))) {
    throw fail(409, "Выберите действующее подразделение.");
  }
  const assessmentId = clean(input.assessmentId) || null;
  const score = assessmentId ? input.scoreBelow : null;
  if (assessmentId && (!Number.isInteger(score) || score < 1 || score > 100 || !db.prepare(
    "SELECT 1 FROM assessment_versions WHERE assessment_id=? AND published_at IS NOT NULL LIMIT 1").get(assessmentId))) {
    throw fail(400, "Выберите опубликованный тест и порог от 1 до 100%.");
  }
  const salesSource = clean(input.salesSource) || null;
  const salesCode = clean(input.salesCode) || null;
  const salesBelow = salesCode ? input.salesBelow : null;
  if ((salesSource || salesCode) && (!salesSource || !salesCode || !metricNumber(salesBelow) ||
      (enabled && !sources.get(salesSource)?.salesMetricCodes.has(salesCode)))) {
    throw fail(400, "Выберите разрешённый показатель продаж и укажите числовой порог.");
  }
  if (!assessmentId && !salesCode) throw fail(400, "Добавьте условие по тесту, продажам или оба условия.");
  return { title, course_id: courseId, org_unit_id: orgId, lookback_days: lookbackDays, assessment_id: assessmentId,
    score_below: score, sales_source: salesSource, sales_code: salesCode, sales_below: salesBelow, enabled: Number(enabled) };
}

function eligible(db, rule, sources, now, employeeId = null) {
  if (rule.sales_code && !sources.get(rule.sales_source)?.salesMetricCodes.has(rule.sales_code)) return [];
  const target = publishedCourse(db, rule.course_id);
  if (!target) return [];
  const today = companyDay(now);
  const sinceDay = new Date(Date.parse(today) - (rule.lookback_days - 1) * dayMs).toISOString().slice(0, 10);
  const since = parseCompanyMinute(`${sinceDay}T00:00`);
  const candidates = db.prepare(`WITH RECURSIVE audience(id) AS (
      SELECT id FROM org_units WHERE id=:org AND active=1
      UNION SELECT u.id FROM org_units u JOIN audience a ON u.parent_id=a.id WHERE u.active=1
    ), current_evidence AS (
      SELECT e.id, e.full_name,
        (SELECT a.id FROM assessment_attempts a WHERE a.employee_id=e.id AND a.assessment_id=:test
          AND a.counted=1 AND a.status<>'voided' AND a.submitted_at BETWEEN :since AND :now
          ORDER BY a.submitted_at DESC,a.attempt_number DESC,a.id DESC LIMIT 1) AS attempt_id,
        (SELECT m.measured_on FROM sales_metric_observations m WHERE m.source=:source AND m.code=:code
          AND m.employee_id=e.id AND m.measured_on BETWEEN :sinceDay AND :today ORDER BY m.measured_on DESC LIMIT 1) AS sales_day
      FROM employees e WHERE e.employment_status='active' AND (:employee IS NULL OR e.id=:employee)
        AND (:org IS NULL OR e.org_unit_id IN (SELECT id FROM audience))
        AND NOT EXISTS (SELECT 1 FROM learning_assignments x WHERE x.employee_id=e.id AND x.course_id=:course
          AND (x.status IN ('assigned','in_progress','overdue') OR (x.course_version=:targetVersion AND x.status='completed')))
        AND NOT EXISTS (SELECT 1 FROM learning_recommendation_starts s WHERE s.employee_id=e.id
          AND s.rule_id=:ruleId AND s.rule_version=:ruleVersion)
    )
    SELECT e.id,e.full_name,e.attempt_id,e.sales_day,a.score_percent,m.value AS sales_value
    FROM current_evidence e LEFT JOIN assessment_attempts a ON a.id=e.attempt_id
    LEFT JOIN sales_metric_observations m ON m.source=:source AND m.code=:code AND m.employee_id=e.id AND m.measured_on=e.sales_day
    WHERE (:test IS NULL OR a.score_percent<:score) AND (:code IS NULL OR m.value<:sales)
    ORDER BY e.full_name,e.id`).all({
    org: rule.org_unit_id, employee: employeeId, test: rule.assessment_id, score: rule.score_below,
    now, since, today, sinceDay, source: rule.sales_source, code: rule.sales_code, sales: rule.sales_below,
    course: target.id, targetVersion: target.version, ruleId: rule.rule_id ?? null, ruleVersion: rule.version ?? null,
  });
  return candidates.filter(row => canStartLearning(db, row.id, target.id, target.version));
}

export function staffRecommendations(db, employeeId, sources, limit = Infinity) {
  const now = new Date().toISOString();
  const rules = db.prepare(`${currentRules} WHERE v.enabled=1 ORDER BY v.created_at DESC,v.rule_id`).all();
  const suggestions = new Map();
  for (const rule of rules) {
    if (suggestions.has(rule.course_id) || !eligible(db, rule, sources, now, employeeId).length) continue;
    const course = publishedCourse(db, rule.course_id);
    const { title, description } = db.prepare("SELECT title,description FROM course_versions WHERE course_id=? AND version=?")
      .get(course.id, course.version);
    suggestions.set(course.id, { id: rule.rule_id, version: rule.version, courseVersion: course.version, title, description, type: course.course_type,
      reason: rule.assessment_id && rule.sales_code ? "По обучению и продажам" : rule.assessment_id ? "По результатам обучения" : "По показателям продаж" });
    if (suggestions.size === limit) break;
  }
  return [...suggestions.values()];
}

function recommendationTransaction(db, operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function saveRecommendation(db, input, ruleId, auth, sources, now) {
  return recommendationTransaction(db, () => {
    const current = ruleId && db.prepare(`${currentRules} WHERE r.id=?`).get(ruleId);
    if (ruleId && !current) throw fail(404, "Правило рекомендаций не найдено.");
    if (current && current.version !== input?.expectedVersion) throw fail(409, "Правило уже изменилось. Обновите список.");
    const rule = validateRule(db, input, sources);
    const id = ruleId || randomUUID();
    const version = (current?.version || 0) + 1;
    if (!current) db.prepare("INSERT INTO learning_recommendation_rules VALUES(?,?)").run(id, version);
    db.prepare("INSERT INTO learning_recommendation_versions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id, version, rule.title, rule.course_id,
      rule.org_unit_id, rule.lookback_days, rule.assessment_id, rule.score_below, rule.sales_source, rule.sales_code, rule.sales_below,
      rule.enabled, now, auth.employee.id);
    if (current) db.prepare("UPDATE learning_recommendation_rules SET current_version=? WHERE id=?").run(version, id);
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
      VALUES(?,?,?,'learning.recommendation.rule_saved','learning_recommendation_rule',?,?,?)`)
      .run(randomUUID(), auth.employee.id, auth.employee.employeeNumber, id, JSON.stringify({ version, enabled: Boolean(rule.enabled) }), now);
    return { id, version };
  });
}

function startRecommendation(db, id, version, courseVersion, employeeId, sources, now) {
  return recommendationTransaction(db, () => {
    const started = db.prepare("SELECT assignment_id FROM learning_recommendation_starts WHERE rule_id=? AND rule_version=? AND employee_id=?")
      .get(id, version, employeeId);
    if (started) return { assignmentId: started.assignment_id, created: false };
    const rule = db.prepare(`${currentRules} WHERE r.id=? AND v.version=? AND v.enabled=1`).get(id, version);
    const course = rule && publishedCourse(db, rule.course_id);
    const evidence = course?.version === courseVersion && eligible(db, rule, sources, now, employeeId)[0];
    if (!evidence) throw fail(409, "Рекомендация изменилась или обучение уже назначено. Обновите список.");
    const assignmentId = createAssignmentTree(db, employeeId, course.id, course.version, "recommendation", null, null, null, `${id}:${version}`);
    db.prepare("INSERT INTO learning_recommendation_starts VALUES(?,?,?,?,?,?,?,?,?)").run(assignmentId, employeeId, id, version,
      evidence.attempt_id, evidence.score_percent, evidence.sales_day, evidence.sales_value, now);
    return { assignmentId, created: true };
  });
}

export async function handleRecommendations({ db, req, res, url, json, auth, readJson, recheck, sources }) {
  if (!auth) throw fail(401, "Войдите в портал.");
  const { pathname } = url;
  if (pathname === employeePath && req.method === "GET") {
    return json(res, 200, { recommendations: staffRecommendations(db, auth.employee.id, sources) });
  }
  const start = pathname.match(/^\/api\/portal\/recommendations\/([a-f0-9-]+)\/start$/);
  if (start && req.method === "POST") {
    const { version, courseVersion } = await readJson(req, 1024) || {};
    const current = recheck();
    if (!current) throw fail(401, "Войдите в портал.");
    if (!Number.isSafeInteger(version) || version < 1 || !Number.isSafeInteger(courseVersion) || courseVersion < 1) {
      throw fail(400, "Обновите список рекомендаций.");
    }
    const result = startRecommendation(db, start[1], version, courseVersion, current.employee.id, sources, new Date().toISOString());
    return json(res, result.created ? 201 : 200, result);
  }
  if (!hasPermission(auth?.employee, "learning.automation", { global: true })) throw fail(403, "Требуются права менеджера обучения.");
  if (pathname === managePath && req.method === "GET") {
    const rules = db.prepare(`${currentRules} ORDER BY v.created_at DESC,v.rule_id`).all();
    const courses = db.prepare(`SELECT c.id,v.title,c.status FROM courses c JOIN course_versions v ON v.course_id=c.id
      AND v.version=(SELECT MAX(version) FROM course_versions WHERE course_id=c.id AND published_at IS NOT NULL) ORDER BY v.title`).all();
    const tests = db.prepare(`SELECT a.id,v.title FROM assessments a JOIN assessment_versions v ON v.assessment_id=a.id
      AND v.version=(SELECT MAX(version) FROM assessment_versions WHERE assessment_id=a.id AND published_at IS NOT NULL) ORDER BY v.title`).all();
    const units = db.prepare("SELECT id,name,active FROM org_units ORDER BY name").all();
    const metrics = [...sources.values()].flatMap(source => [...source.salesMetricCodes].map(code => ({ source: source.id, code })));
    return json(res, 200, { rules, courses, tests, units, metrics });
  }
  const update = pathname.match(/^\/api\/portal\/manage\/recommendations\/([a-f0-9-]+)$/);
  const preview = pathname === `${managePath}/preview` && req.method === "POST";
  const create = pathname === managePath && req.method === "POST";
  if (!preview && !create && !(update && req.method === "PUT")) throw fail(404, "Действие с рекомендациями не найдено.");
  const input = await readJson(req, 8192);
  const current = recheck();
  if (!hasPermission(current?.employee, "learning.automation", { global: true })) throw fail(403, "Требуются права менеджера обучения.");
  const now = new Date().toISOString();
  if (preview) {
    const rule = validateRule(db, { ...input, enabled: true }, sources);
    const matches = eligible(db, rule, sources, now);
    return json(res, 200, { count: matches.length });
  }
  return json(res, create ? 201 : 200, saveRecommendation(db, input, update?.[1], current, sources, now));
}
