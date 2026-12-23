import { createHash, randomUUID } from "node:crypto";
import { formatCompanyMinute, parseCompanyMinute } from "./company-calendar.mjs";
import { validMaterialHeader } from "./material-validation.mjs";
import { payrollEnabled, publishPortalNotification } from "./notification-api.mjs";
import { detectDelimiter, parseCsv } from "./staff-csv.mjs";
import { gatewayEmployeeField, gatewayEmployeeIdentity } from "./gateway-employee-id.mjs";
import { automaticMalwareScan, scanUpload } from "./malware-scan.mjs";

const profile = "/api/portal/profile/services";
const manage = "/api/portal/manage/employee-services";
const importHeaders = {
  leave: ["available_days"],
  assets: ["inventory_number", "asset_name"],
};
const portalIdColumn = "portal_id";
const legacyNumberColumn = "employee_number";
const optionalAssetHeaders = ["model", "assigned_on"];
export const payrollFileLimit = 5 * 1024 * 1024;
const previews = new Map();
const previewTtlMs = 20 * 60_000;
const fail = (status, message) => Object.assign(new Error(message), { status });
const today = () => formatCompanyMinute(Date.now()).slice(0, 10);
const validDay = value => typeof value === "string" && Boolean(parseCompanyMinute(`${value}T00:00`));
const payrollPeriod = /^\d{4}-(0[1-9]|1[0-2])$/;

function transact(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function audit(db, actor, action, type, id, details, at, source = "manual") {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(randomUUID(), actor?.id || null, actor?.employeeNumber || `gateway:${source}`, action, type, id, JSON.stringify(details), at);
}

function currentImport(db, kind) {
  return db.prepare("SELECT id FROM employee_service_imports WHERE kind=? ORDER BY rowid DESC LIMIT 1").get(kind)?.id || null;
}

export function daysFromCsv(value, line) {
  if (!/^[+-]?\d{1,4}(?:[.,]\d{1,2})?$/.test(value)) throw fail(400, `Строка ${line}: укажите количество дней с точностью до двух знаков.`);
  return Math.round(Number(value.replace(",", ".")) * 100);
}

function checkDataset(kind, asOf) {
  if (!Object.hasOwn(importHeaders, kind) || !validDay(asOf) || asOf > today()) throw fail(400, "Проверьте тип данных и дату выгрузки. Дата должна быть не позднее сегодняшнего дня.");
}

function checkRowCount(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 10000) throw fail(400, "В выгрузке должно быть от 1 до 10 000 строк данных.");
}

function parseImport(input) {
  const kind = input?.kind;
  const asOf = input?.asOf;
  checkDataset(kind, asOf);
  if (typeof input?.csv !== "string") throw fail(400, "Выберите файл CSV.");
  const source = input.csv.replace(/^\uFEFF/, "");
  let parsed;
  try { parsed = parseCsv(source, detectDelimiter(source.split(/\r?\n/, 1)[0])); }
  catch { throw fail(400, "Проверьте кавычки в файле CSV."); }
  const [header, ...rows] = parsed;
  checkRowCount(rows);
  const columns = header.map(value => value.trim().toLowerCase());
  const identifiers = [portalIdColumn, legacyNumberColumn].filter(column => columns.includes(column));
  if (identifiers.length !== 1) throw fail(400, "Укажите один столбец идентификации сотрудника. Для нового файла используйте portal_id.");
  const [identityColumn] = identifiers;
  const required = importHeaders[kind];
  if (new Set(columns).size !== columns.length || required.some(column => !columns.includes(column))) {
    throw fail(400, `Проверьте названия столбцов: ${required.join(", ")}.`);
  }
  const entries = rows.map((row, index) => {
    const line = index + 2;
    const value = key => String(row[columns.indexOf(key)] || "").trim();
    if (row.length !== columns.length) throw fail(400, `Строка ${line}: проверьте количество полей.`);
    return { employeeKey: value(identityColumn), availableDays: value("available_days"), rawInventory: value("inventory_number"),
      name: value("asset_name"), model: value(optionalAssetHeaders[0]), assignedOn: value(optionalAssetHeaders[1]), line };
  });
  return groupImport(kind, asOf, entries, identityColumn);
}

export function parseGatewayServiceRows(kind, asOf, rows) {
  checkDataset(kind, asOf);
  checkRowCount(rows);
  const identities = rows.map(row => gatewayEmployeeIdentity(row, 80));
  const field = gatewayEmployeeField(identities);
  const entries = rows.map((row, index) => {
    const line = index + 1;
    const text = field => {
      const value = row?.[field];
      if (value == null) return "";
      if (typeof value !== "string") throw fail(400, `Строка ${line}: поле ${field} должно быть строкой.`);
      return value.trim();
    };
    return { employeeKey: identities[index][field], availableDays: typeof row?.availableDays === "number" ? String(row.availableDays) : text("availableDays"),
      rawInventory: text("inventoryNumber"), name: text("assetName"), model: text("model"), assignedOn: text("assignedOn"), line };
  });
  return groupImport(kind, asOf, entries, field === "portalId" ? portalIdColumn : legacyNumberColumn);
}

function groupImport(kind, asOf, rows, identityColumn) {
  const assets = new Set();
  const groups = new Map();
  const keyLimit = identityColumn === portalIdColumn ? 180 : 80;
  for (const { employeeKey, availableDays, rawInventory, name, model, assignedOn, line } of rows) {
    if (!employeeKey || employeeKey.length > keyLimit) throw fail(400, `Строка ${line}: проверьте идентификатор сотрудника.`);
    const existing = groups.get(employeeKey);
    if (kind === "leave") {
      if (existing) throw fail(400, `Строка ${line}: идентификатор сотрудника повторяется.`);
      groups.set(employeeKey, { employeeKey, line, days: daysFromCsv(availableDays, line) });
      continue;
    }
    const inventory = rawInventory.toLocaleUpperCase("ru-RU");
    const empty = !inventory && !name && !model && !assignedOn;
    if (empty && existing || existing?.empty) throw fail(400, `Строка ${line}: пустую строку оборудования указывают один раз и без других активов сотрудника.`);
    if (!empty && (!inventory || !name || inventory.length > 100 || name.length > 180 || model.length > 180 || (assignedOn && (!validDay(assignedOn) || assignedOn > asOf)))) {
      throw fail(400, `Строка ${line}: проверьте инвентарный номер, название актива и дату закрепления.`);
    }
    if (inventory && assets.has(inventory)) throw fail(400, `Строка ${line}: инвентарный номер повторяется.`);
    if (inventory) assets.add(inventory);
    if (!existing) groups.set(employeeKey, { employeeKey, line, items: [], empty });
    if (!empty) groups.get(employeeKey).items.push({ inventory, name, model: model || null, assignedOn: assignedOn || null });
  }
  return { kind, asOf, identityColumn, rowCount: rows.length, groups: [...groups.values()] };
}

function resolveImport(db, batch) {
  const column = batch.identityColumn === portalIdColumn ? "id" : "employee_number";
  const lookup = db.prepare(`SELECT id,full_name FROM employees WHERE ${column}=? AND employment_status='active'`);
  const previous = db.prepare(`SELECT as_of FROM ${batch.kind === "assets" ? "employee_asset_snapshots" : "employee_leave_balances"} WHERE employee_id=?`);
  const previousAsset = db.prepare("SELECT employee_id,as_of FROM employee_assets WHERE inventory_number=?");
  const touched = new Set();
  const resolved = batch.groups.map(entry => {
    const employee = lookup.get(entry.employeeKey);
    if (!employee) throw fail(409, `Строка ${entry.line}: действующий сотрудник с таким идентификатором не найден.`);
    if ((previous.get(employee.id)?.as_of || "") > batch.asOf) throw fail(409, `Строка ${entry.line}: в портале уже есть более свежая выгрузка.`);
    touched.add(employee.id);
    for (const asset of entry.items || []) {
      const old = previousAsset.get(asset.inventory);
      if (old && (old.as_of > batch.asOf || (old.employee_id && (previous.get(old.employee_id)?.as_of || "") > batch.asOf))) {
        throw fail(409, `Строка ${entry.line}: в портале есть более свежие данные по оборудованию.`);
      }
      if (old?.employee_id) touched.add(old.employee_id);
    }
    return { ...entry, employeeId: employee.id, name: employee.full_name };
  });
  return { resolved, touched };
}

function applyServiceImport(db, batch, actor, token) {
  const now = new Date().toISOString();
  return transact(db, () => {
    if (currentImport(db, batch.kind) !== batch.base) throw fail(409, "С момента предпросмотра применили другой файл. Проверьте выгрузку заново.");
    return commitEmployeeServiceImport(db, batch, { actor, id: token, now });
  });
}

// Called in the same transaction as the manual confirmation or the gateway receipt.
export function commitEmployeeServiceImport(db, batch, { actor = null, source = "manual", id = randomUUID(), now }) {
  const { resolved, touched } = resolveImport(db, batch);
  if (batch.employeeIds && resolved.some((row, index) => row.employeeId !== batch.employeeIds[index])) throw fail(409, "Кадровый реестр изменился. Проверьте файл заново.");
  db.prepare(`INSERT INTO employee_service_imports(id,kind,as_of,row_count,employee_count,actor_id,applied_at,source)
    VALUES(?,?,?,?,?,?,?,?)`).run(id, batch.kind, batch.asOf, batch.rowCount, touched.size, actor?.id || null, now, source);
  if (batch.kind === "leave") {
    const update = db.prepare(`INSERT INTO employee_leave_balances VALUES(?,?,?,?) ON CONFLICT(employee_id) DO UPDATE
      SET days_hundredths=excluded.days_hundredths,as_of=excluded.as_of,import_id=excluded.import_id`);
    for (const row of resolved) update.run(row.employeeId, row.days, batch.asOf, id);
  } else {
    const detach = db.prepare("UPDATE employee_assets SET employee_id=NULL,as_of=?,import_id=? WHERE employee_id=?");
    const asset = db.prepare(`INSERT INTO employee_assets VALUES(?,?,?,?,?,?,?) ON CONFLICT(inventory_number) DO UPDATE SET
      employee_id=excluded.employee_id,asset_name=excluded.asset_name,model=excluded.model,assigned_on=excluded.assigned_on,as_of=excluded.as_of,import_id=excluded.import_id`);
    const snapshot = db.prepare(`INSERT INTO employee_asset_snapshots VALUES(?,?,?) ON CONFLICT(employee_id) DO UPDATE
      SET as_of=excluded.as_of,import_id=excluded.import_id`);
    for (const row of resolved) detach.run(batch.asOf, id, row.employeeId);
    for (const row of resolved) for (const item of row.items) asset.run(item.inventory, row.employeeId, item.name, item.model, item.assignedOn, batch.asOf, id);
    for (const employeeId of touched) snapshot.run(employeeId, batch.asOf, id);
  }
  audit(db, actor, `employee_services.${batch.kind}.imported`, "employee_service_import", id,
    { asOf: batch.asOf, rows: batch.rowCount, employees: touched.size, source }, now, source);
  return { importId: id, employees: touched.size, rows: batch.rowCount };
}

export function staffServiceSummary(db, id) {
  const leave = db.prepare("SELECT days_hundredths AS days,as_of AS asOf FROM employee_leave_balances WHERE employee_id=?").get(id);
  const assets = db.prepare("SELECT as_of AS asOf FROM employee_asset_snapshots WHERE employee_id=?").get(id);
  return {
    leave: leave ? { days: leave.days / 100, asOf: leave.asOf } : null,
    assets: assets ? { asOf: assets.asOf, count: db.prepare("SELECT count(*) AS count FROM employee_assets WHERE employee_id=?").get(id).count } : null,
  };
}

function staffServices(db, id, secure) {
  const summary = staffServiceSummary(db, id);
  const assets = db.prepare(`SELECT inventory_number AS inventoryNumber,asset_name AS name,model,assigned_on AS assignedOn
    FROM employee_assets WHERE employee_id=? ORDER BY asset_name,inventory_number`).all(id);
  const payslips = secure ? db.prepare(`SELECT id,period,uploaded_at AS uploadedAt,size_bytes AS size FROM employee_payslips
    WHERE employee_id=? AND revoked_at IS NULL ORDER BY period DESC`).all(id) : [];
  return { ...summary, assets: summary.assets ? { ...summary.assets, items: assets } : null, payroll: { available: secure, documents: payslips } };
}

function revokePayslip(db, document, actor, at, reason) {
  db.prepare("UPDATE employee_payslips SET revoked_at=?,revoked_by=? WHERE id=?").run(at, actor.id, document.id);
  db.prepare("DELETE FROM employee_payslip_files WHERE id=?").run(document.id);
  audit(db, actor, "payslip.revoked", "employee_payslip", document.id, { period: document.period, employeeId: document.employee_id, reason }, at);
}

function payslipEmployeeNumber(req) {
  let number;
  try { number = decodeURIComponent(String(req.headers["x-ruby-employee-number"] || "")); }
  catch { throw fail(400, "Проверьте табельный номер."); }
  if (number.length > 80) throw fail(400, "Проверьте табельный номер.");
  return number;
}

async function uploadPayslip(db, req, readBytes, confirmActor) {
  if (req.headers["content-type"] !== "application/pdf") throw fail(415, "Загрузите расчётный лист в формате PDF.");
  if (!automaticMalwareScan && req.headers["x-ruby-scan-confirmed"] !== "true") throw fail(400, "Подтвердите проверку PDF корпоративным антивирусом.");
  const employeeNumber = payslipEmployeeNumber(req);
  const period = String(req.headers["x-ruby-period"] || "");
  const expected = String(req.headers["x-ruby-previous-document"] || "");
  if (!employeeNumber || !payrollPeriod.test(period) || period.slice(0, 4) < "1900" || period > today().slice(0, 7)) {
    throw fail(400, "Выберите действующего сотрудника и расчётный месяц не позднее текущего.");
  }
  if (Number(req.headers["content-length"]) > payrollFileLimit) throw fail(413, "PDF должен быть не больше 5 МБ.");
  const bytes = await readBytes(req, payrollFileLimit);
  if (!validMaterialHeader("pdf", bytes) || !bytes.subarray(-1024).includes(Buffer.from("%%EOF"))) throw fail(415, "Файл не похож на корректный PDF.");
  const scanned = await scanUpload(bytes);
  const actor = confirmActor();
  const checksum = createHash("sha256").update(bytes).digest("hex");
  const at = new Date().toISOString();
  return transact(db, () => {
    const employee = db.prepare("SELECT id FROM employees WHERE employee_number=? AND employment_status='active'").get(employeeNumber);
    if (!employee) throw fail(404, "Действующий сотрудник не найден.");
    const old = db.prepare(`SELECT id,employee_id,period,sha256 FROM employee_payslips WHERE employee_id=? AND period=? AND revoked_at IS NULL`).get(employee.id, period);
    if (old?.sha256 === checksum) return { id: old.id, replay: true };
    if ((old?.id || "") !== expected) throw fail(409, "Обновите список листов за этот месяц и выберите «Заменить PDF» рядом с действующим документом.");
    if (old) revokePayslip(db, old, actor, at, "replacement");
    const id = randomUUID();
    db.prepare(`INSERT INTO employee_payslips(id,employee_id,period,sha256,size_bytes,uploaded_by,uploaded_at)
      VALUES(?,?,?,?,?,?,?)`).run(id, employee.id, period, checksum, bytes.length, actor.id, at);
    db.prepare("INSERT INTO employee_payslip_files VALUES(?,?)").run(id, bytes);
    audit(db, actor, "payslip.uploaded", "employee_payslip", id, { period, employeeId: employee.id, size: bytes.length, scanConfirmed: true,
      scanner: scanned ? "clamav" : "manual" }, at);
    publishPortalNotification(db, { employeeId: employee.id, category: "payroll", source: id,
      title: old ? "Расчётный лист обновлён" : "Доступен расчётный лист", body: `Расчётный период: ${period.slice(5)}.${period.slice(0, 4)}`, view: "profile", now: at });
    return { id, replay: false };
  });
}

export async function handleEmployeeServices({ db, auth, req, res, url, json, readJson, readBytes, secure, recheck }) {
  if (!auth) throw fail(401, "Войдите в портал.");
  const path = url.pathname;
  const method = req.method;
  const actor = auth.employee;
  if (path === profile && method === "GET") return json(res, 200, staffServices(db, actor.id, secure && payrollEnabled));
  if (!payrollEnabled && (path.startsWith(`${profile}/payslips`) || path.startsWith(`${manage}/payslips`))) {
    throw fail(404, "Расчётные листы недоступны.");
  }
  const download = path.match(/^\/api\/portal\/profile\/services\/payslips\/([a-f0-9-]{36})$/);
  if (download && method === "GET") {
    if (!secure) throw fail(403, "Для расчётных листов откройте портал по HTTPS.");
    const doc = db.prepare(`SELECT p.period,f.content FROM employee_payslips p JOIN employee_payslip_files f ON f.id=p.id
      WHERE p.id=? AND p.employee_id=? AND p.revoked_at IS NULL`).get(download[1], actor.id);
    if (!doc) throw fail(404, "Расчётный лист не найден.");
    audit(db, actor, "payslip.downloaded", "employee_payslip", download[1], { period: doc.period }, new Date().toISOString());
    res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="payslip-${doc.period}.pdf"`,
      "Content-Length": doc.content.length, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
    res.end(doc.content);
    return;
  }
  if (!actor.roles.some(role => role.code === "portal_admin")) throw fail(403, "Требуются права администратора портала.");
  const confirmActor = () => {
    const current = recheck()?.employee;
    if (current?.id !== actor.id || !current.roles.some(role => role.code === "portal_admin")) throw fail(403, "Сеанс администратора больше недействителен.");
    return current;
  };
  if (path === `${manage}/imports` && method === "GET") {
    const history = db.prepare(`SELECT i.kind,i.as_of,i.row_count,i.employee_count,i.applied_at,i.source,e.full_name AS actor FROM employee_service_imports i
      LEFT JOIN employees e ON e.id=i.actor_id ORDER BY i.rowid DESC LIMIT 20`).all();
    return json(res, 200, { today: today(), history });
  }
  if (path === `${manage}/imports/preview` && method === "POST") {
    const batch = parseImport(await readJson(req, 2 * 1024 * 1024));
    confirmActor();
    const { resolved, touched } = resolveImport(db, batch);
    const token = randomUUID();
    const now = Date.now();
    for (const [key, preview] of previews) if (preview.until < now || (preview.actor === actor.id && preview.kind === batch.kind)) previews.delete(key);
    previews.set(token, { ...batch, actor: actor.id, until: now + previewTtlMs, base: currentImport(db, batch.kind), employeeIds: resolved.map(row => row.employeeId) });
    return json(res, 200, { token, employees: touched.size, rows: batch.rowCount, asOf: batch.asOf,
      sample: resolved.slice(0, 8).map(row => ({ name: row.name, employeeId: row.employeeId,
        ...(batch.identityColumn === legacyNumberColumn ? { number: row.employeeKey } : {}), value: batch.kind === "leave" ? row.days / 100 : row.items.length })) });
  }
  if (path === `${manage}/imports/apply` && method === "POST") {
    const { token } = await readJson(req, 4096) || {};
    confirmActor();
    const batch = previews.get(token);
    if (!batch || batch.actor !== actor.id || batch.until < Date.now()) throw fail(410, "Предпросмотр недоступен. Проверьте файл заново.");
    const result = applyServiceImport(db, batch, actor, token);
    previews.delete(token);
    return json(res, 200, result);
  }
  if (path.startsWith(`${manage}/payslips`) && !secure) throw fail(403, "Загрузка и выдача расчётных листов доступны по HTTPS.");
  if (path === `${manage}/payslips` && method === "GET") {
    const employees = db.prepare("SELECT employee_number AS number,full_name AS name FROM employees WHERE employment_status='active' ORDER BY full_name,employee_number").all();
    const number = payslipEmployeeNumber(req);
    const documents = number ? db.prepare(`SELECT p.id,p.period,p.uploaded_at AS uploadedAt,p.revoked_at AS revokedAt,p.size_bytes AS size FROM employee_payslips p
      JOIN employees e ON e.id=p.employee_id WHERE e.employee_number=? ORDER BY p.period DESC,p.uploaded_at DESC LIMIT 100`).all(number) : [];
    return json(res, 200, { employees, documents, maxPeriod: today().slice(0, 7), automaticMalwareScan });
  }
  if (path === `${manage}/payslips` && method === "POST") {
    const doc = await uploadPayslip(db, req, readBytes, confirmActor);
    return json(res, doc.replay ? 200 : 201, doc);
  }
  const revoke = path.match(/^\/api\/portal\/manage\/employee-services\/payslips\/([a-f0-9-]{36})\/revoke$/);
  if (revoke && method === "POST") {
    const body = await readJson(req, 4096);
    confirmActor();
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (!reason || reason.length > 300) throw fail(400, "Укажите причину отзыва до 300 символов.");
    transact(db, () => {
      const doc = db.prepare("SELECT id,period,employee_id FROM employee_payslips WHERE id=? AND revoked_at IS NULL").get(revoke[1]);
      if (!doc) throw fail(404, "Действующий расчётный лист не найден.");
      revokePayslip(db, doc, actor, new Date().toISOString(), reason);
    });
    return json(res, 200, { revoked: true });
  }
  throw fail(404, "Раздел кадровых сервисов не найден.");
}
