import { randomUUID } from "node:crypto";
import { birthdayFor } from "./calendar-events.mjs";
import { formatCompanyMinute } from "./company-calendar.mjs";
import { notificationOptions, publishPortalNotification } from "./notification-api.mjs";

const publicPath = "/api/portal/calendar/birthdays";
const adminPath = "/api/portal/manage/calendar/birthdays";
const settingsKey = "calendar.birthday_panel";
const defaults = { enabled: true, audience: "company", days: 14, revision: 0 };
const pageSize = 12;
const failure = (status, message) => Object.assign(new Error(message), { status });
const collator = new Intl.Collator("ru-RU");

function birthdayPanelSettings(db) {
  const row = db.prepare("SELECT setting_value FROM portal_settings WHERE setting_key=?").get(settingsKey);
  return row ? JSON.parse(row.setting_value) : defaults;
}

function commit(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function auditBirthday(db, employee, action, type, id, details, now) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(randomUUID(), employee.id, employee.employeeNumber, action, type, id, JSON.stringify(details), now);
}

function eligibleColleagues(db, employeeId, settings, recipientId = null) {
  return db.prepare(`SELECT e.id,e.full_name AS name,e.birth_date,u.name AS department,e.position_title AS position,
    e.org_unit_id=viewer.org_unit_id AND u.active=1 AS same_unit,
    e.id<>viewer.id AND a.id IS NOT NULL AND COALESCE(greeting.enabled,1)=1 AS can_greet
    FROM employees e JOIN employees viewer ON viewer.id=?
    LEFT JOIN org_units u ON u.id=e.org_unit_id
    LEFT JOIN notification_preferences p ON p.employee_id=e.id AND p.category='birthday_share' AND p.channel='portal'
    LEFT JOIN notification_preferences greeting ON greeting.employee_id=e.id AND greeting.category='birthday_greeting' AND greeting.channel='portal'
    LEFT JOIN accounts a ON a.employee_id=e.id AND a.status='active'
    WHERE (e.id=viewer.id OR COALESCE(p.enabled,1)=1) AND viewer.employment_status='active' AND e.employment_status='active'
      AND e.birth_date IS NOT NULL AND (e.id=viewer.id OR ?='company' OR (e.org_unit_id=viewer.org_unit_id AND u.active=1))
      AND (? IS NULL OR e.id=?)`).all(employeeId, settings.audience, recipientId, recipientId);
}

function nextOccurrence(birthDate, today) {
  const year = Number(today.slice(0,4));
  const thisYear = birthdayFor(birthDate, year);
  if (!thisYear) return null;
  return thisYear < today ? birthdayFor(birthDate, year + 1) : thisYear;
}

export function listStaffBirthdays(db, employeeId, { now = new Date().toISOString(), offset = 0, avatarFor = () => null, view } = {}) {
  const settings = birthdayPanelSettings(db);
  const visible = settings.enabled && notificationOptions(db, employeeId).birthday_team;
  if (!visible) return { enabled: false, items: [], total: 0, nextOffset: null };
  const today = formatCompanyMinute(now).slice(0,10);
  const end = new Date(Date.parse(today) + (settings.days - 1) * 86_400_000).toISOString().slice(0,10);
  const greeted = new Set(db.prepare(`SELECT recipient_employee_id AS id FROM birthday_greetings
    WHERE occurrence_on=? AND sender_employee_id=?`).all(today, employeeId).map(row => row.id));
  const selected = view ?? (settings.revision ? settings.audience : "unit");
  const audience = settings.audience === "company" && selected === "company" ? "company" : "unit";
  const rows = eligibleColleagues(db, employeeId, { ...settings,audience }).map(row => ({ ...row, occurrence: nextOccurrence(row.birth_date,today) }))
    .filter(row => row.occurrence && row.occurrence <= end)
    .sort((a,b) => a.occurrence.localeCompare(b.occurrence) || collator.compare(a.name,b.name) || a.id.localeCompare(b.id));
  const items = rows.slice(offset, offset + pageSize).map(row => ({
    id: row.id, name: row.name, day: Number(row.occurrence.slice(8,10)), month: Number(row.occurrence.slice(5,7)),
    department: row.same_unit ? row.department : null, position: row.same_unit ? row.position : null, today: row.occurrence === today,
    self: row.id === employeeId, canGreet: Boolean(row.can_greet),
    greeted: row.id !== employeeId && row.occurrence === today && greeted.has(row.id), avatar: avatarFor(row.id)?.symbol ?? null,
  }));
  return { enabled: true, horizonDays: settings.days, audience, companyAvailable: settings.audience === "company", items, total: rows.length,
    nextOffset: offset + pageSize < rows.length ? offset + pageSize : null };
}

function greet(db, employee, recipientId) {
  return commit(db, () => {
    const now = new Date().toISOString(), today = formatCompanyMinute(now).slice(0,10);
    const settings = birthdayPanelSettings(db);
    const recipient = settings.enabled && notificationOptions(db, employee.id).birthday_team
      ? eligibleColleagues(db, employee.id, settings, recipientId)[0] : null;
    if (!recipient?.can_greet || nextOccurrence(recipient.birth_date,today) !== today) throw failure(404, "Поздравление сейчас недоступно.");
    const result = db.prepare(`INSERT INTO birthday_greetings(occurrence_on,sender_employee_id,recipient_employee_id,created_at)
      VALUES(?,?,?,?) ON CONFLICT(occurrence_on,sender_employee_id,recipient_employee_id) DO NOTHING`)
      .run(today, employee.id, recipient.id, now);
    if (result.changes) {
      const key = `${today}:${employee.id}`;
      publishPortalNotification(db, { employeeId: recipient.id, category: "birthday_greeting", source: key,
        title: "Вас поздравили с днём рождения", body: `${employee.fullName} поздравляет вас с днём рождения!`, now });
      auditBirthday(db, employee, "birthday.greeted", "employee", recipient.id, { occurrenceOn: today }, now);
    }
    return { greeted: true };
  });
}

export async function handleBirthdayPanel({ db, req, res, url, json, readJson, recheck, avatarFor }) {
  const resolveActor = () => {
    const auth = recheck();
    if (!auth) throw failure(401, "Войдите в портал.");
    return auth.employee;
  };
  const actor = resolveActor();
  if (url.pathname === publicPath && req.method === "GET") {
    const offset = Number(url.searchParams.get("offset") || 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw failure(400, "Некорректная страница.");
    const view = url.searchParams.get("view");
    if (view !== null && !["unit","company"].includes(view)) throw failure(400,"Проверьте фильтр дней рождения.");
    return json(res,200,listStaffBirthdays(db,actor.id,{ offset, avatarFor,view }));
  }
  if (url.pathname === `${publicPath}/greet` && req.method === "POST") {
    const input = await readJson(req,4096);
    if (typeof input?.recipientId !== "string" || !/^[A-Za-z0-9_:-]{1,140}$/.test(input.recipientId)) throw failure(400,"Выберите коллегу.");
    return json(res,200,greet(db,resolveActor(),input.recipientId));
  }
  const canManage = employee => employee.roles.some(role => ["portal_admin","training_manager"].includes(role.code));
  if (url.pathname !== adminPath) throw failure(404,"Действие не найдено.");
  if (!canManage(actor)) throw failure(403,"Требуется роль менеджера обучения.");
  if (req.method === "GET") return json(res,200,birthdayPanelSettings(db));
  if (req.method === "PUT") {
    const body = await readJson(req,4096);
    const employee = resolveActor();
    if (!canManage(employee)) throw failure(403,"Требуется роль менеджера обучения.");
    const { enabled,audience,days,revision } = body ?? {};
    if (typeof enabled !== "boolean" || !["unit","company"].includes(audience) || !Number.isInteger(days) || days < 1 || days > 60) {
      throw failure(400,"Укажите аудиторию и период от 1 до 60 дней.");
    }
    const updated = commit(db, () => {
      const current = birthdayPanelSettings(db);
      if (current.revision !== revision) throw failure(409,"Настройки изменились. Обновите страницу.");
      const settings = { enabled,audience,days,revision: revision + 1 };
      const now = new Date().toISOString();
      db.prepare(`INSERT INTO portal_settings(setting_key,setting_value,updated_at) VALUES(?,?,?)
        ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at`)
        .run(settingsKey,JSON.stringify(settings),now);
      auditBirthday(db, employee, "birthday.panel.settings_changed", "module", settingsKey, { before: current, after: settings }, now);
      return settings;
    });
    return json(res,200,updated);
  }
  throw failure(405,"Действие не поддерживается.");
}
