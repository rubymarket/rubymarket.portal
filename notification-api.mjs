import { createHash } from "node:crypto";
import { hasPermission } from "./portal-permissions.mjs";
import { companyTimeZone } from "./company-calendar.mjs";
import { pendingReviews } from "./library-review-access.mjs";

const prefix = "/api/portal/notifications";
const topics = { learning: true, library_review:true, tasks: true, competition: true, auction: true, reward: true, campaign: true, point_transfer: true, peer_thanks: true, achievement: true, learning_report: true, learning_overdue: true, birthday_personal: true, birthday_team: true, birthday_greeting: true, birthday_animation: true, holiday: true, birthday_share: true, payroll: true };
const categories = Object.keys(topics);
const reviewDate = new Intl.DateTimeFormat("ru-RU",{dateStyle:"short",timeZone:companyTimeZone});
const reviewKey = (itemId,version) => JSON.stringify([itemId,version]);
export const payrollEnabled = process.env.PORTAL_PAYROLL_ENABLED === "true";
const pageSize = 30;
const notificationId = /^[0-9a-f]{64}$/;
const fail = (status, message) => Object.assign(new Error(message), { status });
const freshBirthdayGreeting = `employee_id=:id AND channel='portal' AND status IN ('sent','read') AND category='birthday_greeting'
  AND delivered_at BETWEEN :since AND :now AND json_extract(payload_json,'$.birthdayCelebratedAt') IS NULL
  AND NOT EXISTS (SELECT 1 FROM notification_preferences WHERE employee_id=:id AND channel='portal'
    AND category='birthday_animation' AND enabled=0)`;

function unreadNotifications(db, id) {
  return db.prepare(`SELECT count(*) AS unread FROM notifications WHERE employee_id=? AND channel='portal' AND status='sent'
    AND (? OR category <> 'payroll')`).get(id, Number(payrollEnabled)).unread;
}

function recentGreeting(id) {
  const now = Date.now();
  return { id, now:new Date(now).toISOString(), since:new Date(now-86_400_000).toISOString() };
}

export function notificationOptions(db, employeeId) {
  const options = { ...topics };
  for (const { category, enabled } of db.prepare("SELECT category,enabled FROM notification_preferences WHERE employee_id=? AND channel='portal'").all(employeeId)) {
    if (Object.hasOwn(options, category)) options[category] = Boolean(enabled);
  }
  if (!payrollEnabled) delete options.payroll;
  return options;
}

export function visibleCalendarBirthdays(db, day, recipient) {
  return db.prepare(`SELECT e.full_name FROM calendar_birthdays b JOIN employees e ON e.id=b.employee_id
    LEFT JOIN notification_preferences p ON p.employee_id=e.id AND p.category='birthday_share' AND p.channel='portal'
    WHERE COALESCE(p.enabled,1)=1 AND b.day=? AND b.shared=1 AND b.employee_id<>? AND e.employment_status='active' ORDER BY e.full_name,e.id`)
    .all(day, recipient).map(row => row.full_name);
}

export function publishPortalNotification(db, { employeeId, category, source, title, body, view, now, calendarDay, campaignId,
  taskAssignmentId, learningAssignmentId, reportRunId, weeklyPackageId, libraryItemId, libraryItemVersion }) {
  const key = createHash("sha256").update(JSON.stringify([employeeId, category, source])).digest("hex");
  db.prepare(`INSERT INTO notifications(id,employee_id,category,channel,title,body,payload_json,scheduled_at,delivered_at,status)
    SELECT ?,?,?,'portal',?,?,?,?,?,'sent' WHERE NOT EXISTS (
      SELECT 1 FROM notification_preferences WHERE employee_id=? AND category=? AND channel='portal' AND enabled=0
    ) ON CONFLICT(id) DO NOTHING`)
    .run(key, employeeId, category, title, body, JSON.stringify({ view, calendarDay, campaignId, taskAssignmentId, learningAssignmentId,
      reportRunId, weeklyPackageId, libraryItemId, libraryItemVersion }),
      now, now, employeeId, category);
}

export async function handleNotifications({ db, auth, req, res, url, json, readJson, recheck }) {
  if (!auth) throw fail(401, "Войдите в портал.");
  const id = auth.employee.id;
  const canReadReports = hasPermission(auth.employee,"reports.read");
  const path = url.pathname;
  if (path === `${prefix}/summary` && req.method === "GET") {
    const birthdayPending = Boolean(db.prepare(`SELECT 1 FROM notifications WHERE ${freshBirthdayGreeting} LIMIT 1`).get(recentGreeting(id)));
    return json(res, 200, { unread:unreadNotifications(db,id), birthdayPending });
  }
  if (path === `${prefix}/birthday-celebration` && req.method === "POST") {
    const claimed = db.prepare(`UPDATE notifications SET payload_json=json_set(payload_json,'$.birthdayCelebratedAt',:now)
      WHERE ${freshBirthdayGreeting}`).run(recentGreeting(id));
    return json(res, 200, { celebrate:claimed.changes > 0 });
  }
  if (path === prefix && req.method === "GET") {
    const offset = Number(url.searchParams.get("offset") || 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw fail(400, "Некорректная страница.");
    const rows = db.prepare(`SELECT id,category,title,body,payload_json,delivered_at,read_at FROM notifications
      WHERE employee_id=? AND channel='portal' AND status IN ('sent','read') AND (? OR category <> 'payroll')
      ORDER BY delivered_at DESC,id DESC LIMIT ? OFFSET ?`).all(id, Number(payrollEnabled), pageSize + 1, offset);
    const unread = unreadNotifications(db,id);
    const preferences = notificationOptions(db, id);
    if (!canReadReports) delete preferences.learning_overdue;
    const page = rows.slice(0,pageSize);
    const reviews = page.some(row=>row.category==="library_review")
      ? new Map(pendingReviews(db,id).map(row=>[reviewKey(row.item_id,row.item_version),row])) : null;
    return json(res, 200, { unread, preferences, next: rows.length > pageSize ? offset + pageSize : null,
      items: page.map(({ payload_json, ...item }) => {
        const { view, calendarDay, campaignId, taskAssignmentId, learningAssignmentId, reportRunId,
          weeklyPackageId, libraryItemId, libraryItemVersion } = JSON.parse(payload_json);
        if (item.category === "library_review") {
          const review = reviews.get(reviewKey(libraryItemId,libraryItemVersion));
          if (!review) return {...item,body:"Ознакомление завершено или материал больше недоступен."};
          const due = review.due_at ? ` Срок по Алматы — ${reviewDate.format(new Date(review.due_at))}.` : "";
          return {...item,view:"library",libraryItemId,libraryItemVersion,body:`«${review.title}», версия ${review.item_version}.${due}`};
        }
        if (item.category === "campaign") return { ...item, view, campaignId };
        if (item.category === "tasks" && taskAssignmentId) return { ...item, view, taskAssignmentId };
        if (item.category === "learning" && learningAssignmentId) return { ...item, view, learningAssignmentId };
        if (item.category === "learning" && weeklyPackageId) return { ...item, view, weeklyPackageId };
        if (item.category === "learning_report" && canReadReports && reportRunId) return { ...item, view, reportRunId };
        if (item.category !== "birthday_team" || !calendarDay) return { ...item, view };
        const names = visibleCalendarBirthdays(db, calendarDay, id);
        return { ...item, view, body: names.length ? `${names.slice(0, 8).join(", ")}${names.length > 8 ? ` и ещё ${names.length - 8}` : ""}` : "Имена в этой публикации больше недоступны." };
      }) });
  }
  if (path === `${prefix}/preferences` && req.method === "PUT") {
    const body = await readJson(req, 2048);
    const fields = categories.filter(category => (payrollEnabled || category !== "payroll") &&
      (canReadReports || category !== "learning_overdue") && Object.hasOwn(body || {}, category));
    if (!fields.length || !fields.every(category => typeof body[category] === "boolean")) throw fail(400, "Укажите параметры уведомлений.");
    db.exec("BEGIN IMMEDIATE");
    try {
      const now = new Date().toISOString();
      const update = db.prepare(`INSERT INTO notification_preferences(employee_id,category,channel,enabled,updated_at)
        VALUES(?,?,'portal',?,?) ON CONFLICT(employee_id,category,channel) DO UPDATE SET enabled=excluded.enabled,updated_at=excluded.updated_at`);
      for (const category of fields) update.run(id, category, Number(body[category]), now);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    return json(res, 200, { saved: true });
  }
  if (path === `${prefix}/read` && req.method === "POST") {
    const { ids } = await readJson(req, 4096) || {};
    if (recheck()?.employee.id !== id) throw fail(401, "Войдите в портал.");
    if (!Array.isArray(ids) || !ids.length || ids.length > pageSize ||
        !ids.every(value => typeof value === "string" && notificationId.test(value))) {
      throw fail(400, "Укажите уведомления, которые были просмотрены.");
    }
    const now = new Date().toISOString();
    db.prepare(`UPDATE notifications SET status='read',read_at=? WHERE employee_id=? AND channel='portal'
      AND status='sent' AND (? OR category <> 'payroll') AND id IN (SELECT value FROM json_each(?))`)
      .run(now,id,Number(payrollEnabled),JSON.stringify(ids));
    return json(res,200,{unread:unreadNotifications(db,id)});
  }
  const read = path.match(/^\/api\/portal\/notifications\/(all|[0-9a-f]{64})\/read$/);
  if (read && req.method === "POST") {
    const now = new Date().toISOString();
    if (read[1] !== "all" && !db.prepare("SELECT 1 FROM notifications WHERE id=? AND employee_id=? AND channel='portal' AND status IN ('sent','read')").get(read[1], id)) {
      throw fail(404, "Уведомление не найдено.");
    }
    db.prepare(`UPDATE notifications SET status='read',read_at=? WHERE employee_id=? AND channel='portal' AND status='sent'
      AND (?='all' OR id=?)`).run(now, id, read[1], read[1]);
    return json(res, 200, { read: true });
  }
  throw fail(404, "Действие не найдено.");
}
