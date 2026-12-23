import { randomUUID } from "node:crypto";
import { formatCompanyMinute } from "./company-calendar.mjs";
import { audienceEmployees, libraryAllowed } from "./library-api.mjs";
import { notificationOptions, publishPortalNotification, visibleCalendarBirthdays } from "./notification-api.mjs";

import { hasPermission } from "./portal-permissions.mjs";

const base = "/api/portal/manage/calendar";
const greeting = "Желаем вам здоровья, радости и новых достижений. Команда RubyMarket";
const fail = (status, message) => Object.assign(new Error(message), { status });
const companyDay = now => formatCompanyMinute(now).slice(0, 10);

function validDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function birthdayFor(value, year) {
  if (!value) return null;
  const raw = value.trim();
  const iso = /^(\d{4}-\d{2}-\d{2})(?=$|[T ])/.exec(raw);
  const local = /^(\d{1,2})([./])([0-9]{1,2})\2(\d{4})(?=$| )/.exec(raw);
  const birthday = iso?.[1] || (local && `${local[4]}-${local[3].padStart(2, "0")}-${local[1].padStart(2, "0")}`);
  if (!validDay(birthday) || birthday.slice(0, 4) >= year) return null;
  const occurrence = `${year}${birthday.slice(4)}`;
  return validDay(occurrence) ? occurrence : `${year}-02-28`;
}

function eventAudience(event) {
  return { visibility: event.org_unit_id ? "org" : "company", org_unit_id: event.org_unit_id };
}

function transact(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function deliverBirthdays(db, day, now) {
  if (db.prepare("SELECT 1 FROM calendar_birthday_runs WHERE day=?").get(day)) return;
  transact(db, () => {
    if (!db.prepare("INSERT INTO calendar_birthday_runs VALUES(?,?) ON CONFLICT(day) DO NOTHING").run(day, now).changes) return;
    const employees = db.prepare(`SELECT e.id,e.birth_date,COALESCE(p.enabled,1) AS shared,
      EXISTS(SELECT 1 FROM accounts a WHERE a.employee_id=e.id AND a.status='active') AS registered
      FROM employees e LEFT JOIN notification_preferences p ON p.employee_id=e.id AND p.category='birthday_share' AND p.channel='portal'
      WHERE e.employment_status='active'`).all();
    const insert = db.prepare("INSERT INTO calendar_birthdays(day,employee_id,shared) VALUES(?,?,?)");
    const shared = new Set();
    for (const employee of employees) {
      if (birthdayFor(employee.birth_date, day.slice(0, 4)) !== day) continue;
      insert.run(day, employee.id, employee.shared);
      if (employee.shared) shared.add(employee.id);
      if (employee.registered) publishPortalNotification(db, { employeeId: employee.id, category: "birthday_personal", source: day,
        title: "С днём рождения!", body: greeting, now });
    }
    if (!shared.size) return;
    for (const employee of employees) {
      if (!employee.registered || (shared.size === 1 && shared.has(employee.id))) continue;
      publishPortalNotification(db, { employeeId: employee.id, category: "birthday_team", source: day,
        title: "Дни рождения коллег", body: "", view: "news", now, calendarDay: day });
    }
  });
}

function holidaysDue(db, day) {
  return db.prepare(`SELECT h.* FROM calendar_holidays h WHERE h.status='published' AND h.notify=1 AND h.event_on<=?
    AND (h.event_on=? OR (h.annual=1 AND substr(h.event_on,6)=?))
    AND NOT EXISTS(SELECT 1 FROM calendar_holiday_deliveries d WHERE d.event_id=h.id AND d.event_on=?)
    ORDER BY h.created_at,h.id`).all(day, day, day.slice(5), day);
}

export function runPortalCalendar(db, now = new Date().toISOString()) {
  const minute = formatCompanyMinute(now);
  if (minute.slice(11) < "09:00") return;
  const day = minute.slice(0, 10);
  deliverBirthdays(db, day, now);
  if (!holidaysDue(db, day).length) return;
  transact(db, () => {
    const mark = db.prepare("INSERT INTO calendar_holiday_deliveries VALUES(?,?,?)");
    for (const event of holidaysDue(db, day)) {
      for (const employee of audienceEmployees(db, eventAudience(event))) {
        publishPortalNotification(db, { employeeId: employee.id, category: "holiday", source: `${event.id}:${day}`,
          title: event.title, body: event.message, view: "news", now });
      }
      mark.run(event.id, day, now);
    }
  });
}

function holidayOccurrence(event, today) {
  if (!event.annual || event.event_on >= today) return event.event_on;
  const year = Number(today.slice(0, 4));
  const candidates = [year, year + 1].map(value => `${value}${event.event_on.slice(4)}`);
  return candidates.find(date => date >= today && validDay(date));
}

export function staffCalendar(db, employeeId, { now = new Date().toISOString(), limit = 12, birthdayLimit = 1000 } = {}) {
  const today = companyDay(now);
  const end = new Date(Date.parse(today) + 60 * 86_400_000).toISOString().slice(0, 10);
  const preferences = notificationOptions(db, employeeId);
  const names = preferences.birthday_team ? visibleCalendarBirthdays(db, today, employeeId) : [];
  const personal = preferences.birthday_personal && Boolean(db.prepare("SELECT 1 FROM calendar_birthdays WHERE day=? AND employee_id=?").get(today, employeeId));
  const holidays = db.prepare(`SELECT id,title,message,event_on,annual,org_unit_id FROM calendar_holidays
    WHERE status='published' AND (annual=1 OR event_on BETWEEN ? AND ?)`).all(today, end)
    .map(event => ({ event, day: holidayOccurrence(event, today) }))
    .filter(({ event, day }) => day && day >= today && day <= end && libraryAllowed(db, eventAudience(event), employeeId))
    .sort((left, right) => left.day.localeCompare(right.day) || left.event.title.localeCompare(right.event.title, "ru"))
    .slice(0, limit).map(({ event, day }) => ({ id: event.id, title: event.title, message: event.message, day }));
  return { today, personal, greeting: personal ? greeting : null, birthdays: names.slice(0, birthdayLimit), birthdayCount: names.length, holidays };
}

function holidayFields(db, body) {
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const eventOn = body?.eventOn;
  if (!title || title.length > 140 || !message || message.length > 1800 || !validDay(eventOn) || Number(eventOn.slice(0, 4)) < 1900
      || typeof body.annual !== "boolean" || typeof body.notify !== "boolean") {
    throw fail(400, "Укажите дату, название до 140 символов и текст до 1 800 символов.");
  }
  if (body.orgUnitId != null && typeof body.orgUnitId !== "string") throw fail(400, "Подразделение недоступно.");
  const orgUnit = body.orgUnitId?.trim() || null;
  if (orgUnit && !db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1").get(orgUnit)) throw fail(400, "Подразделение недоступно.");
  return { title, message, eventOn, orgUnit, annual: Number(body.annual), notify: Number(body.notify) };
}

export async function handleCalendar({ db, auth, req, res, url, json, readJson }) {
  if (!auth) throw fail(401, "Войдите в портал.");
  const employee = auth.employee;
  const path = url.pathname;
  const now = new Date().toISOString();
  const today = companyDay(now);
  if (path === "/api/portal/calendar" && req.method === "GET") return json(res, 200, staffCalendar(db, employee.id, { now }));
  if (!hasPermission(employee, "calendar.manage", { global: true })) throw fail(403, "Требуется роль менеджера обучения.");
  if (path === base && req.method === "GET") {
    const offset = Number(url.searchParams.get("offset") || 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw fail(400, "Некорректная страница.");
    const rows = db.prepare(`SELECT h.*,u.name AS org_name FROM calendar_holidays h LEFT JOIN org_units u ON u.id=h.org_unit_id
      ORDER BY (h.status='archived'),h.event_on DESC,h.id LIMIT 31 OFFSET ?`).all(offset);
    const units = db.prepare(`SELECT u.id,u.name,p.name AS parent_name FROM org_units u LEFT JOIN org_units p ON p.id=u.parent_id
      WHERE u.active=1 ORDER BY u.name,p.name`).all();
    return json(res, 200, { events: rows.slice(0, 30), units, offset, hasMore: rows.length === 31, today });
  }
  const match = path.match(/^\/api\/portal\/manage\/calendar\/([a-f0-9-]{36})(?:\/(publish|archive))?$/);
  const create = path === base && req.method === "POST";
  const update = Boolean(match && !match[2] && req.method === "PUT");
  const stateChange = Boolean(match?.[2] && req.method === "POST");
  if (!create && !update && !stateChange) throw fail(404, "Действие календаря не найдено.");
  const id = create ? randomUUID() : match[1];
  const action = create ? "created" : update ? "updated" : match[2] === "publish" ? "published" : "archived";
  const input = await readJson(req, 16 * 1024);
  transact(db, () => {
    let result;
    if (create || update) {
      const item = holidayFields(db, input);
      const values = [item.title, item.message, item.eventOn, item.annual, item.notify, item.orgUnit];
      result = create ? db.prepare(`INSERT INTO calendar_holidays(id,title,message,event_on,annual,notify,org_unit_id,status,created_by,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,'draft',?,?,?)`).run(id, ...values, employee.id, now, now)
        : db.prepare(`UPDATE calendar_holidays SET title=?,message=?,event_on=?,annual=?,notify=?,org_unit_id=?,revision=revision+1,updated_at=?
          WHERE id=? AND status='draft' AND revision=?`).run(...values, now, id, input.revision ?? null);
    } else if (match[2] === "publish") {
      result = db.prepare(`UPDATE calendar_holidays SET status='published',revision=revision+1,updated_at=? WHERE id=? AND status='draft' AND revision=?
        AND (event_on>=? OR annual=1) AND (org_unit_id IS NULL OR EXISTS(SELECT 1 FROM org_units WHERE id=org_unit_id AND active=1))`)
        .run(now, id, input?.revision ?? null, today);
    } else {
      result = db.prepare(`UPDATE calendar_holidays SET status='archived',revision=revision+1,updated_at=? WHERE id=? AND status<>'archived' AND revision=?`)
        .run(now, id, input?.revision ?? null);
    }
    if (!result.changes) throw fail(409, "Запись изменилась, дата прошла или подразделение недоступно. Обновите календарь.");
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,occurred_at)
      VALUES(?,?,?,?,?,?,?)`).run(randomUUID(), employee.id, employee.employeeNumber, `calendar.holiday.${action}`, "calendar_holiday", id, now);
  });
  return json(res, create ? 201 : 200, { id });
}
