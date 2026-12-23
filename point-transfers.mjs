import { randomUUID } from "node:crypto";
import { formatCompanyMinute } from "./company-calendar.mjs";
import { motivationEnabled } from "./motivation-api.mjs";
import { publishPortalNotification } from "./notification-api.mjs";

const staffPath = "/api/motivation/transfers";
const adminPath = "/api/admin/motivation/transfers";
const ticketPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const pageSize = 30;
const fail = (status, message) => Object.assign(new Error(message), { status });

function transaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function pointTransferSettings(db) {
  const { enabled, max_per_transfer, max_per_day, revision } = db.prepare(
    "SELECT enabled,max_per_transfer,max_per_day,revision FROM point_transfer_settings WHERE id=1").get();
  return { enabled: Boolean(enabled), maxPerTransfer: max_per_transfer, maxPerDay: max_per_day, revision };
}

export function showPointTransfers(db, employeeId) {
  return pointTransferSettings(db).enabled || Boolean(db.prepare(
    "SELECT 1 FROM point_transfers WHERE sender_id=? OR recipient_id=? LIMIT 1").get(employeeId, employeeId));
}

function checkTransferEnabled(db, settings) {
  if (!settings.enabled || !motivationEnabled(db)) throw fail(403, "Новые переводы баллов сейчас отключены.");
}

function transferBalance(db, employeeId) {
  return db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(employeeId)?.balance || 0;
}

function dailySent(db, employeeId, day) {
  return db.prepare("SELECT COALESCE(SUM(points),0) AS points FROM point_transfers WHERE sender_id=? AND local_day=?")
    .get(employeeId, day).points;
}

function validateAmount(db, employeeId, points, settings, day) {
  if (settings.maxPerTransfer && points > settings.maxPerTransfer) {
    throw fail(409, "Сумма превышает лимит на один перевод.");
  }
  if (settings.maxPerDay && dailySent(db, employeeId, day) + points > settings.maxPerDay) {
    throw fail(409, "Сумма превышает оставшийся лимит на сегодня.");
  }
  const balance = transferBalance(db, employeeId);
  if (points > balance) throw fail(409, "Недостаточно доступных баллов. Обновите баланс.");
  return balance;
}

const colleagueDepartment = "COALESCE(u.name,json_extract(e.source_attributes_json,'$.Подразделение'),json_extract(e.source_attributes_json,'$.подразделение'))";
const transferRecipientQuery = `SELECT e.id,e.employee_number AS number,e.full_name AS name,e.position_title AS position,
  ${colleagueDepartment} AS department
  FROM employees e JOIN accounts a ON a.employee_id=e.id LEFT JOIN org_units u ON u.id=e.org_unit_id
  WHERE e.employment_status='active' AND a.status='active'`;

export function findPointTransferRecipient(db, value, byId = false) {
  return db.prepare(`${transferRecipientQuery} AND ${byId ? "e.id" : "e.employee_number"}=?`).get(value);
}

export function searchActiveColleagues(db, employeeId, input) {
  const query = (input || "").trim().slice(0, 140).toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
  if (query.length < 2) return [];
  return db.prepare(`WITH matches AS (
    SELECT e.id,e.full_name AS name,e.position_title AS position,${colleagueDepartment} AS department,
      CASE WHEN viewer.org_unit_id=u.id THEN 1 ELSE 0 END AS sameUnit,
      replace(report_fold(e.full_name),'ё','е') AS name_key
    FROM employees e JOIN employees viewer ON viewer.id=?
    LEFT JOIN org_units u ON u.id=e.org_unit_id AND u.active=1 JOIN accounts a ON a.employee_id=e.id AND a.status='active'
    WHERE e.employment_status='active' AND e.id<>viewer.id
    AND NOT EXISTS (SELECT 1 FROM json_each(?) WHERE instr(replace(report_fold(e.full_name),'ё','е'),value)=0)
  ) SELECT id,name,position,department,sameUnit,
    COUNT(*) OVER (PARTITION BY name_key,COALESCE(department,''),COALESCE(position,''))>1 AS needsId
    FROM matches ORDER BY name_key,id LIMIT 10`).all(employeeId, JSON.stringify(query.split(/\s+/u)));
}

export function pointTransfersAvailable(db) {
  return motivationEnabled(db) && pointTransferSettings(db).enabled;
}

export function quotePointTransfer(db, employeeId, points, now, expectedRevision = null) {
  const settings = pointTransferSettings(db);
  checkTransferEnabled(db, settings);
  if (!Number.isSafeInteger(points) || points <= 0) throw fail(400,"Укажите целое количество баллов больше нуля.");
  if (expectedRevision !== null && expectedRevision !== settings.revision) {
    throw fail(409,"Условия перевода изменились. Проверьте реквизиты ещё раз.");
  }
  const day = formatCompanyMinute(now).slice(0,10);
  const balance = validateAmount(db, employeeId, points, settings, day) - points;
  return { balance, day, revision: settings.revision };
}

// Both the transfer form and the recognition form call this inside their own transaction.
export function recordPointTransfer(db, { id, sender, recipient, points, now, expectedRevision, notify = true }) {
  if (sender.id === recipient.id) throw fail(400,"Перевести баллы самому себе нельзя.");
  const { balance, day, revision } = quotePointTransfer(db,sender.id,points,now,expectedRevision);
  const recipientBalance = transferBalance(db,recipient.id) + points;
  if (!Number.isSafeInteger(recipientBalance)) throw fail(409,"Баланс получателя превышает допустимый размер.");
  db.prepare("UPDATE point_wallets SET balance=?,updated_at=? WHERE employee_id=?").run(balance,now,sender.id);
  db.prepare(`INSERT INTO point_wallets(employee_id,balance,updated_at) VALUES(?,?,?)
    ON CONFLICT(employee_id) DO UPDATE SET balance=excluded.balance,updated_at=excluded.updated_at`).run(recipient.id,recipientBalance,now);
  const transfer = db.prepare(`INSERT INTO point_transfers(id,sender_id,recipient_id,sender_name,recipient_name,sender_number,
    recipient_number,points,sender_balance_after,created_at,local_day,settings_revision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    RETURNING id,points,recipient_name,created_at`).get(id,sender.id,recipient.id,sender.fullName,recipient.name,sender.employeeNumber,
    recipient.number,points,balance,now,day,revision);
  const ledger = db.prepare(`INSERT INTO points_ledger(id,employee_id,delta,balance_after,event_type,source_event_id,description,occurred_at,created_by)
    VALUES(?,?,?,?,?,?,?,?,?)`);
  ledger.run(randomUUID(),sender.id,-points,balance,"motivation.transfer.sent",`transfer:${id}:sent`,`Перевод сотруднику: ${recipient.name}`,now,sender.id);
  ledger.run(randomUUID(),recipient.id,points,recipientBalance,"motivation.transfer.received",`transfer:${id}:received`,
    `Перевод от сотрудника: ${sender.fullName}`,now,sender.id);
  if (notify) publishPortalNotification(db,{ employeeId:recipient.id,category:"point_transfer",source:id,title:"Вам перевели баллы",
    body:`${sender.fullName} · +${points.toLocaleString("ru-RU")} баллов`,view:"point-transfers",now });
  return { transfer,balance };
}

function previewTransfer(db, auth, body) {
  const recipientId = typeof body?.recipientId === "string" ? body.recipientId.trim() : "";
  const number = typeof body?.employeeNumber === "string" ? body.employeeNumber.trim() : "";
  const target = recipientId || number;
  const points = body?.points;
  if (!target || target.length > 180 || (recipientId && number) || !Number.isSafeInteger(points) || points <= 0) {
    throw fail(400, "Выберите получателя и введите целое количество баллов больше нуля.");
  }
  return transaction(db, () => {
    const settings = pointTransferSettings(db);
    checkTransferEnabled(db, settings);
    const recipient = findPointTransferRecipient(db, target, Boolean(recipientId));
    if (!recipient) throw fail(404, "Активная учётная запись получателя не найдена. Повторите поиск.");
    if (recipient.id === auth.employee.id) throw fail(400, "Перевести баллы самому себе нельзя.");
    const time = new Date();
    const balance = validateAmount(db, auth.employee.id, points, settings, formatCompanyMinute(time).slice(0, 10));
    const id = randomUUID();
    const expiresAt = new Date(+time + 5 * 60 * 1000).toISOString();
    db.prepare(`INSERT INTO point_transfer_previews(sender_id,id,session_hash,recipient_id,recipient_identity_json,points,settings_revision,expires_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(sender_id) DO UPDATE SET id=excluded.id,session_hash=excluded.session_hash,
      recipient_id=excluded.recipient_id,recipient_identity_json=excluded.recipient_identity_json,points=excluded.points,
      settings_revision=excluded.settings_revision,expires_at=excluded.expires_at`).run(
      auth.employee.id, id, auth.session.tokenHash, recipient.id, JSON.stringify(recipient), points, settings.revision, expiresAt);
    return { id, recipient: { name: recipient.name, department: recipient.department, position:recipient.position,
      ...(number && { number: recipient.number }) },
      points, balanceAfter: balance - points, expiresAt };
  });
}

function confirmTransfer(db, auth, id) {
  if (typeof id !== "string" || !ticketPattern.test(id)) throw fail(400, "Сначала проверьте реквизиты перевода.");
  return transaction(db, () => {
    const sender = auth.employee;
    const existing = db.prepare("SELECT id,points,recipient_name,created_at FROM point_transfers WHERE sender_id=? AND id=?")
      .get(sender.id, id);
    if (existing) return { transfer: existing, balance: transferBalance(db, sender.id), replay: true };

    const settings = pointTransferSettings(db);
    checkTransferEnabled(db, settings);
    const now = new Date().toISOString();
    const preview = db.prepare(`SELECT * FROM point_transfer_previews WHERE sender_id=? AND id=? AND session_hash=? AND expires_at>?`)
      .get(sender.id, id, auth.session.tokenHash, now);
    if (!preview || preview.settings_revision !== settings.revision) {
      throw fail(409, "Подтверждение устарело. Проверьте реквизиты перевода ещё раз.");
    }
    const recipient = findPointTransferRecipient(db,preview.recipient_id,true);
    if (!recipient || JSON.stringify(recipient) !== preview.recipient_identity_json) {
      throw fail(409, "Данные получателя изменились. Выберите коллегу и проверьте перевод ещё раз.");
    }
    const result = recordPointTransfer(db, { id,sender,recipient,points:preview.points,now,expectedRevision:preview.settings_revision });
    db.prepare("DELETE FROM point_transfer_previews WHERE sender_id=?").run(sender.id);
    return { ...result,replay:false };
  });
}

function transferHistory(db, url, employeeId) {
  const staff = employeeId !== null;
  const condition = staff ? "sender_id=:employee OR recipient_id=:employee" : "1=1";
  const id = url.searchParams.get("before");
  if (id && !ticketPattern.test(id)) throw fail(400, "Некорректная страница переводов.");
  const params = staff ? { employee: employeeId } : {};
  const cursor = id && db.prepare(`SELECT created_at,id FROM point_transfers WHERE id=:id AND (${condition})`).get({ ...params, id });
  if (id && !cursor) throw fail(400, "Страница переводов больше недоступна.");
  let filter = "";
  if (!staff) {
    params.search = (url.searchParams.get("q") ?? "").trim().slice(0, 140).toLocaleLowerCase("ru");
    filter = `AND (:search='' OR instr(report_fold(sender_name),:search)>0 OR instr(report_fold(recipient_name),:search)>0
      OR instr(report_fold(sender_id),:search)>0 OR instr(report_fold(recipient_id),:search)>0
      OR instr(report_fold(sender_number),:search)>0 OR instr(report_fold(recipient_number),:search)>0 OR instr(id,:search)>0)`;
  }
  const columns = staff ? `id,points,created_at,sender_id=:employee AS outgoing,
    CASE WHEN sender_id=:employee THEN recipient_name ELSE sender_name END AS colleague`
    : "id,points,created_at,sender_id,sender_name,sender_number,recipient_id,recipient_name,recipient_number";
  const rows = db.prepare(`SELECT ${columns} FROM point_transfers WHERE (${condition}) ${filter}
    ${cursor ? "AND (created_at,id)<(:createdAt,:before)" : ""} ORDER BY created_at DESC,id DESC LIMIT ${pageSize + 1}`)
    .all(cursor ? { ...params, createdAt: cursor.created_at, before: cursor.id } : params);
  const items = rows.slice(0, pageSize);
  return { items, next: rows.length > pageSize ? items.at(-1).id : null };
}

function updateTransferSettings(db, actor, body) {
  const { enabled, maxPerTransfer, maxPerDay, revision } = body ?? {};
  if (typeof enabled !== "boolean" || ![maxPerTransfer, maxPerDay, revision].every(value => Number.isSafeInteger(value) && value >= 0)) {
    throw fail(400, "Укажите целые неотрицательные лимиты. Ноль означает отсутствие лимита.");
  }
  if (maxPerTransfer && maxPerDay && maxPerTransfer > maxPerDay) throw fail(400, "Лимит одного перевода не может превышать дневной.");
  return transaction(db, () => {
    const before = pointTransferSettings(db);
    if (before.revision !== revision) throw fail(409, "Настройки изменились. Обновите страницу.");
    if (before.enabled === enabled && before.maxPerTransfer === maxPerTransfer && before.maxPerDay === maxPerDay) return before;
    const after = { enabled, maxPerTransfer, maxPerDay, revision: revision + 1 };
    db.prepare("UPDATE point_transfer_settings SET enabled=?,max_per_transfer=?,max_per_day=?,revision=? WHERE id=1")
      .run(Number(enabled), maxPerTransfer, maxPerDay, after.revision);
    db.prepare("DELETE FROM point_transfer_previews").run();
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,after_json,occurred_at)
      VALUES(?,?,?,'motivation.transfer.settings_changed','module','point_transfers',?,?,?)`)
      .run(randomUUID(), actor.id, actor.employeeNumber, JSON.stringify(before), JSON.stringify(after), new Date().toISOString());
    return after;
  });
}

export async function handlePointTransfers({ db, req, res, url, json, readJson, recheck, isAdmin }) {
  const path = url.pathname;
  const checkAccess = () => {
    const auth = recheck();
    if (!auth) throw fail(401, "Войдите в портал.");
    if (path.startsWith(adminPath) && !isAdmin(auth)) throw fail(403, "Требуются права администратора портала.");
    return auth;
  };
  const auth = checkAccess();
  if (path === `${staffPath}/colleagues` && req.method === "GET") {
    checkTransferEnabled(db, pointTransferSettings(db));
    return json(res, 200, { items: searchActiveColleagues(db, auth.employee.id, url.searchParams.get("q")) });
  }
  if (path === staffPath && req.method === "GET") {
    if (!motivationEnabled(db)) throw fail(404, "Раздел мотивации временно отключён.");
    const settings = pointTransferSettings(db);
    const day = formatCompanyMinute(Date.now()).slice(0, 10);
    return json(res, 200, { ...transferHistory(db, url, auth.employee.id), enabled: settings.enabled,
      maxPerTransfer: settings.maxPerTransfer, maxPerDay: settings.maxPerDay, balance: transferBalance(db, auth.employee.id),
      sentToday: dailySent(db, auth.employee.id, day) });
  }
  if (path === `${staffPath}/preview` && req.method === "POST") {
    const body = await readJson(req, 4096);
    return json(res, 200, previewTransfer(db, checkAccess(), body));
  }
  if (path === `${staffPath}/confirm` && req.method === "POST") {
    const body = await readJson(req, 4096);
    const result = confirmTransfer(db, checkAccess(), body?.id);
    return json(res, result.replay ? 200 : 201, result);
  }
  if (path === adminPath && req.method === "GET") {
    return json(res, 200, { settings: pointTransferSettings(db), motivationEnabled: motivationEnabled(db), ...transferHistory(db, url, null) });
  }
  if (path === `${adminPath}/settings` && req.method === "PUT") {
    const body = await readJson(req, 4096);
    return json(res, 200, { settings: updateTransferSettings(db, checkAccess().employee, body) });
  }
  return json(res, 404, { error: "Действие не найдено." });
}
