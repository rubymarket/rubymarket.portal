import { randomUUID } from "node:crypto";
import { availableAchievements, eventAchievements, grantAchievement, resolveRuleAchievement } from "./digital-achievements.mjs";
import { parseCompanyMinute } from "./company-calendar.mjs";
import { campaignForMotivationRule } from "./motivation-campaign-scope.mjs";
import { gatewayEmployeeIdentity } from "./gateway-employee-id.mjs";

import { hasPermission } from "./portal-permissions.mjs";

const courseCompletion = "learning.course.completed";
const testPass = "learning.test.passed";
const staffEventTypes = ["manual", "integration.signal"];
export const competitionPlacement = "motivation.competition.placement";
export const taskAcceptance = "learning.task.accepted";
const eventTypes = [courseCompletion, testPass, competitionPlacement, taskAcceptance, ...staffEventTypes];
const codePattern = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const identifierPattern = /^[A-Za-z0-9_-]{1,140}$/;
const monthFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty", year: "numeric", month: "2-digit" });
const fail = (status, message) => Object.assign(new Error(message), { status });
const nowIso = () => new Date().toISOString();

export function motivationEnabled(db) {
  return db.prepare("SELECT setting_value FROM portal_settings WHERE setting_key='motivation.enabled'").get()?.setting_value !== "false";
}

function withTransaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function auditMotivation(db, actor, action, object, id, detail, now = nowIso()) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(randomUUID(), actor.id, actor.employeeNumber, action, object, id, JSON.stringify(detail), now);
}

function ruleDto(row) {
  return {
    version: row.version, name: row.name, eventType: row.trigger_type, points: row.points_delta,
    conditions: JSON.parse(row.trigger_config_json), limits: JSON.parse(row.limits_json),
    effectiveFrom: row.effective_from, effectiveTo: row.effective_to,
    ...(row.achievement_id ? { achievementId: row.achievement_id, achievementVersion: row.achievement_version } : {}),
  };
}

const versionedRuleSelect = `SELECT v.*,d.achievement_id,d.achievement_version FROM motivation_rule_versions v
  LEFT JOIN motivation_rule_achievements d ON d.rule_id=v.rule_id AND d.rule_version=v.version`;

function integer(value, min, max, message) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw fail(400, message);
  return value;
}

function optionalId(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !identifierPattern.test(value)) throw fail(400, "Выберите корректный курс или тест.");
  return value;
}

function eventCode(value) {
  if (typeof value !== "string" || !codePattern.test(value)) throw fail(400, "Код события должен содержать до 64 латинских букв, цифр, точек, дефисов или подчёркиваний.");
  return value;
}

function optionalMetric(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1_000_000_000) throw fail(400, "Укажите корректное числовое значение.");
  return value;
}

function readRule(db, body) {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 160 || !eventTypes.includes(body?.eventType)) throw fail(400, "Введите название и выберите событие.");
  const eventType = body.eventType;
  const achievementId = optionalId(body.achievementId);
  const achievementVersion = body.achievementVersion ?? null;
  if (achievementVersion !== null && (!Number.isSafeInteger(achievementVersion) || achievementVersion < 1)) throw fail(400, "Проверьте версию цифровой награды.");
  const achievement = achievementId ? resolveRuleAchievement(db, achievementId, achievementVersion) : null;
  if (achievementId && !achievement) throw fail(409, "Цифровая награда недоступна. Выберите активную карточку.");
  const points = integer(body.points, achievement ? 0 : 1, 100_000, "Укажите от 1 до 100 000 баллов или выберите цифровую награду.");
  const limits = {
    perEmployee: integer(body.limits?.perEmployee ?? 0, 0, 100_000, "Проверьте общий лимит начислений на сотрудника."),
    perMonth: integer(body.limits?.perMonth ?? 0, 0, 100_000, "Проверьте ежемесячный лимит начислений на сотрудника."),
  };
  const fields = body.conditions || {};
  let conditions;
  if (eventType === courseCompletion || eventType === testPass) {
    const courseId = optionalId(fields.courseId);
    if (courseId && !db.prepare("SELECT 1 FROM courses WHERE id=? AND status='published'").get(courseId)) {
      throw fail(400, "Выбранный курс недоступен для новых правил.");
    }
    conditions = { courseId };
    if (eventType === testPass) {
      const assessmentId = optionalId(fields.assessmentId);
      if (assessmentId && !db.prepare("SELECT 1 FROM assessments WHERE id=? AND status='published'").get(assessmentId)) {
        throw fail(400, "Выбранный тест недоступен для новых правил.");
      }
      Object.assign(conditions, { assessmentId, minScore: integer(fields.minScore ?? 0, 0, 100, "Порог теста должен быть от 0 до 100 %."),
        firstAttempt: fields.firstAttempt === true });
    }
  } else if (eventType === competitionPlacement) {
    const competitionId = optionalId(fields.competitionId);
    if (competitionId && !db.prepare("SELECT 1 FROM motivation_competitions WHERE id=?").get(competitionId)) {
      throw fail(400, "Выбранное соревнование не найдено.");
    }
    conditions = { competitionId, maxPlace: integer(fields.maxPlace ?? 1, 1, 1000, "Укажите максимальное призовое место от 1 до 1000.") };
  } else if (eventType === taskAcceptance) {
    const taskId = optionalId(fields.taskId);
    if (taskId && !db.prepare("SELECT 1 FROM practical_tasks WHERE id=? AND status<>'archived'").get(taskId)) {
      throw fail(400, "Выбранное задание недоступно для новых механик.");
    }
    conditions = { taskId };
  } else {
    conditions = { code: eventCode(fields.code), minValue: optionalMetric(fields.minValue) };
  }
  const campaignId = optionalId(fields.campaignId);
  if (campaignId) {
    const campaign = campaignForMotivationRule(db,campaignId);
    if (!campaign?.published_at) throw fail(400,"Выберите опубликованную акцию.");
    conditions.campaignId = campaignId;
  }
  return { name, eventType, points, conditions, limits,
    ...(achievement ? { achievementId: achievement.id, achievementVersion: achievement.version } : {}) };
}

function matchRule(db, ruleId, rule, context, employeeId, date, campaign) {
  const filter = rule.conditions;
  if (filter.courseId && filter.courseId !== context.courseId) return "other_course";
  if (filter.assessmentId && filter.assessmentId !== context.assessmentId) return "other_test";
  if (filter.minScore && context.score < filter.minScore) return "score";
  if (filter.firstAttempt && !context.firstAttempt) return "first_attempt";
  if (filter.competitionId && filter.competitionId !== context.competitionId) return "other_competition";
  if (filter.maxPlace && context.place > filter.maxPlace) return "outside_places";
  if (filter.taskId && filter.taskId !== context.taskId) return "other_task";
  if (filter.code && filter.code !== context.code) return "code";
  if (filter.minValue != null && (context.value == null || context.value < filter.minValue)) return "metric";
  if (filter.campaignId) {
    if (!campaign || campaign.status !== "published" || date < campaign.published_at ||
        date < campaign.starts_at || date >= campaign.ends_at) return "campaign_period";
    if (!employeeId) return "campaign_employee_required";
    if (!campaign.eligible) return "campaign_audience";
  }
  if (ruleId && employeeId && (rule.limits.perEmployee || rule.limits.perMonth)) {
    const month=monthFormat.format(new Date(date));
    const usage = db.prepare(`SELECT count(*) AS total,count(*) FILTER (WHERE calendar_month=:month) AS monthly FROM (
      SELECT event_id,calendar_month FROM motivation_event_awards WHERE rule_id=:ruleId AND employee_id=:employeeId
      UNION SELECT event_id,calendar_month FROM employee_achievements WHERE rule_id=:ruleId AND employee_id=:employeeId
    )`).get({ month, ruleId, employeeId });
    if (rule.limits.perEmployee && usage.total >= rule.limits.perEmployee) return "total_limit";
    if (rule.limits.perMonth && usage.monthly >= rule.limits.perMonth) return "month_limit";
  }
  return "match";
}

function activeRules(db, type, date) {
  return db.prepare(`${versionedRuleSelect} JOIN motivation_rules r ON r.id=v.rule_id AND v.version=r.current_version
    WHERE r.status='active' AND v.trigger_type=? AND v.effective_from<=? AND v.effective_to IS NULL ORDER BY r.created_at,r.id`).all(type, date);
}

function eventResult(db, event, replay) {
  const awards = db.prepare(`SELECT a.rule_id AS ruleId,a.rule_version AS version,l.delta AS points,l.description AS description
    FROM motivation_event_awards a JOIN points_ledger l ON l.id=a.ledger_id WHERE a.event_id=? ORDER BY l.rowid`).all(event.id);
  return { id: event.id, replay, moduleEnabled: Boolean(event.module_enabled), awards,
    achievements: eventAchievements(db, event.id), points: awards.reduce((sum, row) => sum + row.points, 0) };
}

// The caller records the business action and awards in a single transaction.
export function recordMotivationEvent(db, { eventType, employeeId, sourceKey, context, recordedBy = null, date = nowIso() }) {
  const payload = JSON.stringify(context);
  const previous = db.prepare("SELECT id,context_json,module_enabled FROM motivation_events WHERE event_type=? AND employee_id=? AND source_key=?")
    .get(eventType, employeeId, sourceKey);
  if (previous) {
    if (previous.context_json !== payload) throw fail(409, "Событие с таким идентификатором уже сохранено с другими данными.");
    return eventResult(db, previous, true);
  }
  const enabled = motivationEnabled(db);
  const eventId = randomUUID();
  const month = monthFormat.format(new Date(date));
  db.prepare(`INSERT INTO motivation_events(id,event_type,employee_id,source_key,context_json,recorded_at,calendar_month,module_enabled,recorded_by)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(eventId, eventType, employeeId, sourceKey, payload, date, month, Number(enabled), recordedBy);
  for (const row of enabled ? activeRules(db, eventType, date) : []) {
    const rule = ruleDto(row);
    const campaign = rule.conditions.campaignId ? campaignForMotivationRule(db,rule.conditions.campaignId,employeeId) : null;
    if (matchRule(db, row.rule_id, rule, context, employeeId, date, campaign) !== "match") continue;
    const achievement = rule.achievementId ? resolveRuleAchievement(db, rule.achievementId, rule.achievementVersion, employeeId) : null;
    if (achievement) grantAchievement(db, achievement, {
      eventId, employeeId, ruleId: row.rule_id, ruleVersion: row.version, month, date,
    });
    if (!rule.points) continue;
    const wallet = db.prepare(`INSERT INTO point_wallets(employee_id,balance,updated_at) VALUES(?,?,?)
      ON CONFLICT(employee_id) DO UPDATE SET balance=balance+excluded.balance,updated_at=excluded.updated_at RETURNING balance`).get(employeeId, rule.points, date);
    const ledgerId = randomUUID();
    const description=campaign ? `${rule.name} · ${campaign.title}` : rule.name;
    db.prepare(`INSERT INTO points_ledger(id,employee_id,delta,balance_after,event_type,source_event_id,rule_id,rule_version,rule_snapshot_json,description,occurred_at,created_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(ledgerId, employeeId, rule.points, wallet.balance, "motivation.rule.award", `${eventId}:${row.rule_id}`,
      row.rule_id, row.version, JSON.stringify(rule), description, date, recordedBy);
    db.prepare(`INSERT INTO motivation_event_awards(event_id,rule_id,rule_version,employee_id,calendar_month,ledger_id)
      VALUES(?,?,?,?,?,?)`).run(eventId, row.rule_id, row.version, employeeId, month, ledgerId);
  }
  return eventResult(db, { id: eventId, module_enabled: enabled }, false);
}

function findRule(db, id) {
  const rule = db.prepare("SELECT * FROM motivation_rules WHERE id=?").get(id);
  if (!rule) throw fail(404, "Механика не найдена.");
  return rule;
}

function ruleDraft(db, id) {
  const row = db.prepare("SELECT revision,configuration_json FROM motivation_rule_drafts WHERE rule_id=?").get(id);
  return row ? { revision: row.revision, configuration: JSON.parse(row.configuration_json) } : null;
}

function currentRule(db, rule) {
  const current = db.prepare(`${versionedRuleSelect} WHERE v.rule_id=? AND v.version=?`).get(rule.id, rule.current_version);
  return { id: rule.id, status: rule.status, version: rule.current_version, published: current ? ruleDto(current) : null, draft: ruleDraft(db, rule.id) };
}

function saveDraft(db, employee, rule, body) {
  const configuration = readRule(db, body.configuration);
  if (rule.status === "archived") throw fail(409, "Механика находится в архиве.");
  const existing = ruleDraft(db, rule.id);
  if (rule.current_version !== (body.baseVersion ?? 0) || (existing?.revision ?? null) !== (body.draftRevision ?? null)) {
    throw fail(409, "Механика изменилась. Обновите список и откройте её снова.");
  }
  const revision = randomUUID();
  const now = nowIso();
  db.prepare(`INSERT INTO motivation_rule_drafts(rule_id,revision,configuration_json,updated_at) VALUES(?,?,?,?)
    ON CONFLICT(rule_id) DO UPDATE SET revision=excluded.revision,configuration_json=excluded.configuration_json,updated_at=excluded.updated_at`)
    .run(rule.id, revision, JSON.stringify(configuration), now);
  auditMotivation(db, employee, "motivation.rule.draft_saved", "motivation_rule", rule.id, { revision, configuration }, now);
  return currentRule(db, rule);
}

function publishRule(db, employee, rule, revision) {
  const draft = ruleDraft(db, rule.id);
  if (rule.status === "archived" || !draft || draft.revision !== revision) throw fail(409, "Черновик изменился или недоступен. Обновите страницу.");
  const config = readRule(db, draft.configuration);
  const version = rule.current_version + 1;
  const now = nowIso();
  if (config.conditions.campaignId) {
    const campaign = campaignForMotivationRule(db,config.conditions.campaignId);
    if (campaign.status !== "published" || campaign.ends_at <= now) {
      throw fail(409,"Акция завершилась или перенесена в архив. Выберите действующую или запланированную акцию.");
    }
  }
  db.prepare("UPDATE motivation_rule_versions SET effective_to=? WHERE rule_id=? AND version=? AND effective_to IS NULL").run(now, rule.id, rule.current_version);
  db.prepare(`INSERT INTO motivation_rule_versions(rule_id,version,name,trigger_type,trigger_config_json,points_delta,limits_json,effective_from,created_by,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(rule.id, version, config.name, config.eventType, JSON.stringify(config.conditions), config.points,
    JSON.stringify(config.limits), now, employee.id, now);
  if (config.achievementId) db.prepare(`INSERT INTO motivation_rule_achievements(rule_id,rule_version,achievement_id,achievement_version)
    VALUES(?,?,?,?)`).run(rule.id, version, config.achievementId, config.achievementVersion);
  const status = rule.status === "paused" ? "paused" : "active";
  db.prepare("UPDATE motivation_rules SET status=?,current_version=? WHERE id=?").run(status, version, rule.id);
  db.prepare("DELETE FROM motivation_rule_drafts WHERE rule_id=?").run(rule.id);
  auditMotivation(db, employee, "motivation.rule.published", "motivation_rule", rule.id, { version, status }, now);
  return currentRule(db, findRule(db, rule.id));
}

function setRuleState(db, employee, rule, action, body) {
  const transition = { pause: { active: "paused" }, resume: { paused: "active" }, archive: { active: "archived", paused: "archived", draft: "archived" } };
  const status = transition[action][rule.status];
  if (!status || body.status !== rule.status || body.version !== rule.current_version) throw fail(409, "Состояние механики изменилось. Обновите страницу.");
  const now = nowIso();
  db.prepare("UPDATE motivation_rules SET status=? WHERE id=?").run(status, rule.id);
  if (status === "archived") db.prepare("UPDATE motivation_rule_versions SET effective_to=? WHERE rule_id=? AND version=? AND effective_to IS NULL").run(now, rule.id, rule.current_version);
  auditMotivation(db, employee, `motivation.rule.${action}`, "motivation_rule", rule.id, { before: rule.status, status }, now);
  return currentRule(db, findRule(db, rule.id));
}

function eventEmployeeNumber(number) {
  if (typeof number !== "string" || !number.trim() || number.length > 100) throw fail(400, "Укажите табельный номер сотрудника.");
  return number.trim();
}

function activeEmployee(db, { employeeId, employeeNumber }) {
  const byId = employeeId != null && employeeId !== "";
  if (byId && (typeof employeeId !== "string" || !employeeId.trim() || employeeId.length > 180 || employeeNumber)) {
    throw fail(400, "Проверьте ID сотрудника в портале.");
  }
  const key = byId ? employeeId.trim() : eventEmployeeNumber(employeeNumber);
  const employee = db.prepare(`SELECT id,full_name FROM employees WHERE ${byId ? "id" : "employee_number"}=? AND employment_status='active'`).get(key);
  if (!employee) throw fail(404, "Действующий сотрудник с таким идентификатором не найден.");
  return employee;
}

function simulationContext(rule, sample = {}) {
  if (rule.eventType === courseCompletion) return { courseId: optionalId(sample.courseId) };
  if (rule.eventType === testPass) return { courseId: optionalId(sample.courseId), assessmentId: optionalId(sample.assessmentId),
    score: integer(sample.score ?? 100, 0, 100, "Результат теста должен быть от 0 до 100 %."), firstAttempt: sample.firstAttempt === true };
  if (rule.eventType === competitionPlacement) return { competitionId: optionalId(sample.competitionId),
    place: integer(sample.place ?? 1, 1, 1000, "Укажите место от 1 до 1000.") };
  if (rule.eventType === taskAcceptance) return { taskId: optionalId(sample.taskId) };
  return { code: eventCode(sample.code || rule.conditions.code), value: optionalMetric(sample.value) };
}

function recordStaffEvent(db, actor, body) {
  if (!staffEventTypes.includes(body?.eventType)) throw fail(400, "Выберите ручное событие или сигнал из внешней системы.");
  const employee = activeEmployee(db, body);
  const code = eventCode(body.code);
  const reference = typeof body.reference === "string" ? body.reference.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,139}$/.test(reference) || !reason || reason.length > 500) {
    throw fail(400, "Укажите уникальный номер операции и основание до 500 символов.");
  }
  const context = { code, value: optionalMetric(body.value), reference, reason };
  const result = recordMotivationEvent(db, { eventType: body.eventType, employeeId: employee.id,
    sourceKey: `${code}:${reference}`, context, recordedBy: actor.id });
  if (!result.replay) auditMotivation(db, actor, "motivation.event.recorded", "motivation_event", result.id,
    { eventType: body.eventType, employeeId: employee.id, reference, code, points: result.points });
  return result;
}

export function recordGatewaySignal(db, { source, messageId, portalId, employeeNumber, code, value, date }) {
  const signal = normalizeGatewaySignal({portalId,employeeNumber,code,value});
  const employee = activeEmployee(db, { employeeId:signal.portalId, employeeNumber:signal.employeeNumber });
  const context = { code: signal.code, value: signal.value, reference: messageId, source };
  const result = recordMotivationEvent(db, { eventType: "integration.signal", employeeId: employee.id,
    sourceKey: `gateway:${source}:${messageId}`, context, date });
  return { eventId: result.id, credited: result.points, awards: result.awards.length };
}

export function normalizeGatewaySignal({portalId,employeeNumber,code,value}) {
  return {...gatewayEmployeeIdentity({portalId,employeeNumber}),code:eventCode(code),value:optionalMetric(value)};
}

export async function handleMotivationRules({ db, auth, req, res, url, json, readJson }) {
  if (!hasPermission(auth?.employee, "motivation.rules", { global: true })) throw fail(403, "Конструктор доступен администратору портала.");
  const actor = auth.employee;
  const base = "/api/admin/motivation";
  const pathname = url.pathname;
  if (req.method === "GET" && pathname === `${base}/rules`) {
    const rules = db.prepare("SELECT * FROM motivation_rules ORDER BY created_at DESC,id").all().map(row => currentRule(db, row));
    const courses = db.prepare(`SELECT c.id,v.title FROM courses c JOIN course_versions v ON v.course_id=c.id
      WHERE c.status='published' AND v.version=(SELECT MAX(x.version) FROM course_versions x WHERE x.course_id=c.id AND x.published_at IS NOT NULL)
      ORDER BY v.title,v.course_id`).all();
    const tests = db.prepare(`SELECT a.id,v.title FROM assessments a JOIN assessment_versions v ON v.assessment_id=a.id AND v.version=a.current_version
      WHERE a.status='published' ORDER BY v.title,a.id`).all();
    const competitions = db.prepare("SELECT id,title FROM motivation_competitions WHERE status IN ('draft','published') ORDER BY title,id").all();
    const tasks = db.prepare("SELECT id,title FROM practical_tasks WHERE status<>'archived' ORDER BY title,id").all();
    const campaigns = db.prepare(`SELECT id,title,status,starts_at AS startsAt,ends_at AS endsAt FROM motivation_campaigns
      WHERE published_at IS NOT NULL ORDER BY starts_at DESC,title,id`).all();
    return json(res, 200, { rules, courses, tests, competitions, tasks, campaigns, achievements: availableAchievements(db) });
  }
  if (req.method === "GET" && pathname === `${base}/events`) {
    const before = url.searchParams.get("before");
    if (before && !/^[0-9a-f-]{36}$/.test(before)) throw fail(400, "Некорректная позиция журнала.");
    const cursor = before ? db.prepare("SELECT recorded_at,id FROM motivation_events WHERE id=?").get(before) : null;
    if (before && !cursor) throw fail(400, "Некорректная позиция журнала.");
    const rows = db.prepare(`SELECT m.id,m.event_type,m.recorded_at,m.module_enabled,m.source_key,m.context_json,m.employee_id,e.full_name,e.employee_number,
      (SELECT COALESCE(sum(l.delta),0) FROM motivation_event_awards a JOIN points_ledger l ON l.id=a.ledger_id WHERE a.event_id=m.id) AS points
      FROM motivation_events m JOIN employees e ON e.id=m.employee_id
      WHERE (? IS NULL OR (m.recorded_at,m.id)<(?,?)) ORDER BY m.recorded_at DESC,m.id DESC LIMIT 51`)
      .all(cursor?.id || null, cursor?.recorded_at || null, cursor?.id || null);
    const events = rows.slice(0, 50).map(row => {
      const { awards, achievements } = eventResult(db, row, false);
      return { ...row, context: JSON.parse(row.context_json), context_json: undefined, awards, achievements };
    });
    return json(res, 200, { events, next: rows.length > 50 ? rows[49].id : null });
  }
  const match = pathname.match(/^\/api\/admin\/motivation\/rules\/([0-9a-f-]{36})(?:\/(publish|pause|resume|archive|history))?$/);
  if (req.method === "GET" && match?.[2] === "history") {
    findRule(db, match[1]);
    const versions = db.prepare(`${versionedRuleSelect} WHERE v.rule_id=? ORDER BY v.version DESC`).all(match[1]).map(ruleDto);
    const changes = db.prepare(`SELECT a.action,a.actor_login,a.occurred_at,e.id AS actorId,e.full_name AS actorName
      FROM audit_log a LEFT JOIN employees e ON e.id=a.actor_employee_id
      WHERE a.object_type='motivation_rule' AND a.object_id=? ORDER BY a.occurred_at DESC,a.rowid DESC LIMIT 100`).all(match[1]);
    return json(res, 200, { versions, changes });
  }
  if (req.method === "POST" && pathname === `${base}/rules/preview`) {
    const body = await readJson(req, 16 * 1024);
    const rule = readRule(db, body?.configuration);
    const context = simulationContext(rule, body.sample || {});
    const target = body.sample?.employeeId || body.sample?.employeeNumber ? activeEmployee(db, body.sample) : null;
    if (body.ruleId) findRule(db, body.ruleId);
    const date = body.sample?.occurredLocal ? parseCompanyMinute(body.sample.occurredLocal) : nowIso();
    if (!date) throw fail(400,"Проверьте дату и время примера по Алматы.");
    const campaign = rule.conditions.campaignId ? campaignForMotivationRule(db,rule.conditions.campaignId,target?.id) : null;
    const code = matchRule(db, body.ruleId, rule, context, target?.id, date, campaign);
    const enabled = motivationEnabled(db);
    const achievement = enabled && code === "match" && rule.achievementId
      ? resolveRuleAchievement(db, rule.achievementId, rule.achievementVersion, target?.id) : null;
    return json(res, 200, { code, points: enabled && code === "match" ? rule.points : 0, moduleEnabled: enabled, checkedLimits: Boolean(target),
      achievement, alreadyEarned: Boolean(enabled && code === "match" && target && rule.achievementId && !achievement) });
  }
  if (req.method === "POST" && pathname === `${base}/events`) {
    const body = await readJson(req, 8 * 1024);
    const outcome = withTransaction(db, () => recordStaffEvent(db, actor, body));
    return json(res, outcome.replay ? 200 : 201, outcome);
  }
  if (req.method === "POST" && pathname === `${base}/rules`) {
    const body = await readJson(req, 16 * 1024);
    const state = withTransaction(db, () => {
      const id = randomUUID();
      db.prepare("INSERT INTO motivation_rules(id,status,current_version,created_by,created_at) VALUES(?,'draft',0,?,?)").run(id, actor.id, nowIso());
      return saveDraft(db, actor, findRule(db, id), body || {});
    });
    return json(res, 201, { rule: state });
  }
  if (match && (req.method === "PUT" && !match[2] || req.method === "POST" && match[2] && match[2] !== "history")) {
    const body = await readJson(req, 16 * 1024) || {};
    const outcome = withTransaction(db, () => {
      const rule = findRule(db, match[1]);
      if (req.method === "PUT") return saveDraft(db, actor, rule, body);
      if (match[2] === "publish") return publishRule(db, actor, rule, body.draftRevision);
      return setRuleState(db, actor, rule, match[2], body);
    });
    return json(res, 200, { rule: outcome });
  }
  throw fail(404, "Действие не найдено.");
}
