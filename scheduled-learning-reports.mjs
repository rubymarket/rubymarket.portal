import { randomUUID } from "node:crypto";
import { formatCompanyMinute, parseCompanyMinute } from "./company-calendar.mjs";
import { learningReportFilters, learningReportScope, reportOptions, reportUnitAccess, saveLearningReportSnapshot, serveLearningReportSnapshot } from "./learning-reports.mjs";
import { publishPortalNotification } from "./notification-api.mjs";

const base = "/api/learning/report-schedules";
const identifier = /^[A-Za-z0-9_-]{1,140}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const filterKeys = ["kind","org","course","status","employee","position"];
const invalid = (status, message) => Object.assign(new Error(message), { status });
const frequencies = ["weekly","monthly"];
const dateOnly = value => new Date(Date.parse(value.slice(0, 10) + "T00:00:00Z"));
const isoDay = date => date.toISOString().slice(0, 10);
const localStamp = (day, time) => parseCompanyMinute(`${isoDay(day)}T${time}`);

function shiftBoundary(date, frequency, direction) {
  const result = new Date(date);
  if (frequency === "weekly") result.setUTCDate(result.getUTCDate() + 7 * direction);
  else result.setUTCMonth(result.getUTCMonth() + direction, 1);
  return result;
}

function slotAtOrBefore(now, frequency, time) {
  let day = dateOnly(formatCompanyMinute(now));
  if (frequency === "weekly") day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  else day.setUTCDate(1);
  if (localStamp(day, time) > now) day = shiftBoundary(day, frequency, -1);
  return day;
}

function nextSlot(now, frequency, time) {
  return localStamp(shiftBoundary(slotAtOrBefore(now, frequency, time), frequency, 1), time);
}

function periodForSlot(slot, frequency) {
  const last = new Date(slot);
  last.setUTCDate(last.getUTCDate() - 1);
  return { from: isoDay(shiftBoundary(slot, frequency, -1)), to: isoDay(last) };
}

function together(db, action) {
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

function asReportUrl(filters, period = null) {
  const url = new URL("http://localhost/api/learning/reports");
  for (const key of filterKeys) if (filters[key]) url.searchParams.set(key, filters[key]);
  if (period) for (const [key,value] of Object.entries(period)) url.searchParams.set(key, value);
  return url;
}

function readSchedule(db, input, scope) {
  const { name, frequency, localTime, enabled, filters } = input ?? {};
  if (typeof name !== "string" || !name.trim() || name.length > 120 || !frequencies.includes(frequency) ||
      typeof localTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(localTime) || typeof enabled !== "boolean" ||
      !filters || filterKeys.some(key => filters[key] != null && typeof filters[key] !== "string")) {
    throw invalid(400, "Проверьте название, периодичность, время и фильтры.");
  }
  const values = Object.fromEntries(filterKeys.map(key => [key, filters[key]?.trim() || ""]));
  const validated = learningReportFilters(asReportUrl(values),{scheduled:true});
  if ([values.org, values.course].some(value => value && !identifier.test(value))) throw invalid(400, "Проверьте подразделение и курс.");
  if (enabled) {
    const options = reportOptions(db, scope);
    if (!reportUnitAccess(db, scope, values.org) || values.course && !options.courses.some(row => row.id === values.course)) {
      throw invalid(403, "Выберите подразделение и курс из доступных для отчёта.");
    }
  }
  return { name: name.trim(), frequency, localTime, enabled, filters: { ...values, kind: validated.kind } };
}

function audit(db, actorId, action, id, now, detail) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,'learning_report_schedule',?,?,?)`).run(randomUUID(), actorId, action, id, JSON.stringify(detail), now);
}

function scheduleDto(row) {
  const { filters_json, enabled, ...rest } = row;
  const { employeeLookup, ...filters } = JSON.parse(filters_json);
  return { ...rest, filters, enabled: Boolean(enabled) };
}

function saveSchedule(db, owner, id, scope, input) {
  return together(db, () => {
    const current = id ? db.prepare("SELECT * FROM learning_report_schedules WHERE employee_id=? AND id=?").get(owner, id) : null;
    if (id && !current) throw invalid(404, "Расписание не найдено.");
    if (current && current.revision !== input?.revision) throw invalid(409, "Расписание изменилось. Обновите раздел.");
    const values = readSchedule(db, input, scope);
    const previous = current ? JSON.parse(current.filters_json) : null;
    // Keep matching the old filter until the owner changes it.
    const legacyEmployeeFilter = previous?.employee && previous.employeeLookup !== "portal" && previous.employee === values.filters.employee;
    const persistedFilters = { ...values.filters, employeeLookup:legacyEmployeeFilter ? "legacy" : "portal" };
    const key = current?.id ?? randomUUID();
    const now = new Date().toISOString();
    const revision = (current?.revision ?? 0) + 1;
    const next = values.enabled ? nextSlot(now, values.frequency, values.localTime) : null;
    db.prepare(`INSERT INTO learning_report_schedules(id,employee_id,name,filters_json,frequency,local_time,enabled,revision,next_run_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,filters_json=excluded.filters_json,frequency=excluded.frequency,
      local_time=excluded.local_time,enabled=excluded.enabled,revision=excluded.revision,next_run_at=excluded.next_run_at,retry_at=NULL,paused_reason=NULL,updated_at=excluded.updated_at`)
      .run(key, owner, values.name, JSON.stringify(persistedFilters), values.frequency, values.localTime, Number(values.enabled), revision, next, now, now);
    audit(db, owner, "learning.report_schedule.saved", key, now, { ...values, revision, nextRunAt: next });
    return scheduleDto(db.prepare("SELECT * FROM learning_report_schedules WHERE id=?").get(key));
  });
}

function effectiveScheduleScope(db, schedule, now, getEmployee) {
  const account = db.prepare(`SELECT a.id FROM accounts a JOIN employees e ON e.id=a.employee_id
    WHERE e.id=? AND e.employment_status='active' AND a.status='active'`).get(schedule.employee_id);
  return account ? learningReportScope(getEmployee(schedule.employee_id, account.id, now)?.roles ?? []) : null;
}

export function runScheduledLearningReports(db, { now = new Date().toISOString(), getEmployee, onError } = {}) {
  const due = db.prepare(`SELECT id FROM learning_report_schedules WHERE enabled=1 AND next_run_at<=? AND (retry_at IS NULL OR retry_at<=?)
    ORDER BY next_run_at,id LIMIT 8`).all(now, now);
  let created = 0;
  for (const { id } of due) {
    try {
      const initial = db.prepare("SELECT * FROM learning_report_schedules WHERE id=?").get(id);
      const scope = effectiveScheduleScope(db, initial, now, getEmployee);
      created += together(db, () => {
        const schedule = db.prepare("SELECT * FROM learning_report_schedules WHERE id=? AND enabled=1 AND next_run_at<=?").get(id, now);
        if (!schedule || schedule.revision !== initial.revision) return 0;
        const filters = JSON.parse(schedule.filters_json);
        const selectedUnitAllowed = scope && reportUnitAccess(db, scope, filters.org);
        if (!scope || !selectedUnitAllowed) {
          db.prepare(`UPDATE learning_report_schedules SET enabled=0,next_run_at=NULL,retry_at=NULL,paused_reason=?,revision=revision+1,updated_at=? WHERE id=?`)
            .run(scope ? "org" : "role", now, id);
          audit(db, null, "learning.report_schedule.paused", id, now, { reason: scope ? "org" : "role" });
          return 0;
        }
        const slot = slotAtOrBefore(now, schedule.frequency, schedule.local_time);
        const period = periodForSlot(slot, schedule.frequency);
        const runId = randomUUID();
        const result = db.prepare(`INSERT INTO learning_report_schedule_runs(id,schedule_id,revision,name,kind,period_from,period_to,created_at)
          VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(schedule_id,period_from,period_to) DO NOTHING`)
          .run(runId, id, schedule.revision, schedule.name, filters.kind, period.from, period.to, now);
        if (result.changes) {
          saveLearningReportSnapshot(db, runId, learningReportFilters(asReportUrl(filters, period)), scope, now,
            {legacyEmployeeFilter:filters.employeeLookup !== "portal"});
          publishPortalNotification(db, { employeeId: schedule.employee_id, category: "learning_report", source: runId,
            title: "Готов отчёт по обучению", body: `${schedule.name} · ${period.from} — ${period.to}`, view: "scheduled-reports", reportRunId:runId, now });
        }
        db.prepare("UPDATE learning_report_schedules SET next_run_at=?,retry_at=NULL WHERE id=?").run(nextSlot(now, schedule.frequency, schedule.local_time), id);
        return result.changes ? 1 : 0;
      });
    } catch (error) {
      const retryAt = new Date(Date.parse(now) + 5 * 60_000).toISOString();
      db.prepare("UPDATE learning_report_schedules SET retry_at=? WHERE id=? AND enabled=1").run(retryAt, id);
      if (onError) onError(id, error); else throw error;
    }
  }
  return created;
}

export async function handleScheduledReports({ db, req, res, url, json, readJson, openReader, recheck }) {
  const access = () => {
    const auth = recheck();
    if (!auth) throw invalid(401, "Войдите в портал.");
    const scope = learningReportScope(auth.employee.roles);
    if (!scope) throw invalid(403, "Отчёты доступны руководителям и менеджерам обучения.");
    return { owner: auth.employee.id, scope };
  };
  const { owner, scope } = access();
  if (url.pathname === base && req.method === "GET") {
    const schedules = db.prepare("SELECT * FROM learning_report_schedules WHERE employee_id=? ORDER BY name,id").all(owner).map(scheduleDto);
    const before = url.searchParams.get("before");
    const cursor = before && uuid.test(before) ? db.prepare(`SELECT r.created_at,r.id FROM learning_report_schedule_runs r
      JOIN learning_report_schedules s ON s.id=r.schedule_id WHERE s.employee_id=? AND r.id=?`).get(owner, before) : null;
    if (before && !cursor) throw invalid(400, "Некорректная страница истории.");
    const history = db.prepare(`SELECT r.* FROM learning_report_schedule_runs r JOIN learning_report_schedules s ON s.id=r.schedule_id
      WHERE s.employee_id=? AND (? IS NULL OR (r.created_at,r.id)<(?,?)) ORDER BY r.created_at DESC,r.id DESC LIMIT 21`)
      .all(owner, cursor?.id ?? null, cursor?.created_at ?? null, cursor?.id ?? null);
    return json(res, 200, { ...reportOptions(db, scope), schedules, history: history.slice(0,20), next: history.length > 20 ? history[19].id : null });
  }
  const key = url.pathname.slice(base.length + 1);
  if (req.method === "GET" && key.startsWith("runs/") && uuid.test(key.slice(5))) {
    const run = db.prepare(`SELECT r.* FROM learning_report_schedule_runs r JOIN learning_report_schedules s ON s.id=r.schedule_id
      WHERE r.id=? AND s.employee_id=?`).get(key.slice(5), owner);
    if (!run) throw invalid(404, "Выпуск отчёта не найден.");
    return await serveLearningReportSnapshot({ db, res, url, json, openReader, scope, run });
  }
  if (url.pathname === base && req.method === "POST" || uuid.test(key) && req.method === "PUT") {
    const body = await readJson(req, 8192);
    const actor = access();
    return json(res, key ? 200 : 201, { schedule: saveSchedule(db, actor.owner, key || null, actor.scope, body) });
  }
  throw invalid(404, "Действие не найдено.");
}
