import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { formatCompanyMinute } from "./company-calendar.mjs";
import { permissionScope } from "./portal-permissions.mjs";
import { parseCsv } from "./staff-csv.mjs";

const previewKey = randomBytes(32);
const maxBytes = 256 * 1024;
const fields = ["unit_id","period","as_of","completion_pct","run_rate_pct"];
const rowFields = new Set(["unitId","period","asOf","completionPct","runRatePct"]);
const fail = (status,message) => Object.assign(new Error(message),{status});
const unitQuery = "SELECT id,name FROM org_units WHERE id=? AND active=1";
const recordQuery = `SELECT period,as_of AS asOf,completion_pct AS completionPct,run_rate_pct AS runRatePct,
  updated_at AS updatedAt FROM turnover_kpi WHERE unit_id=?`;
const scopedUnits = `WITH RECURSIVE visible(id) AS (
  SELECT id FROM org_units WHERE active=1 AND (?=1 OR id IN (SELECT value FROM json_each(?)))
  UNION SELECT child.id FROM org_units child JOIN visible parent ON child.parent_id=parent.id WHERE child.active=1
)`;

function validDay(day) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])-\d{2}$/.test(day)) return false;
  const date = new Date(day + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().slice(0,10) === day;
}

export function parseTurnoverCsv(text, today) {
  if (typeof text !== "string" || Buffer.byteLength(text,"utf8") > maxBytes || text.includes("\uFFFD") || text.includes("\0")) {
    throw fail(400,"Загрузите CSV в UTF-8 размером до 256 КБ.");
  }
  let rows;
  try { rows = parseCsv(text.replace(/^\uFEFF/,""),";"); }
  catch { throw fail(400,"Проверьте формат CSV."); }
  const header = rows.shift();
  const width = header?.length;
  if (![4,5].includes(width) || !header.every((field,index)=>field.trim()===fields[index])) {
    throw fail(400,"CSV должен содержать только unit_id, period, as_of, completion_pct и необязательный run_rate_pct.");
  }
  const parsed = rows.map((cells,index)=>{
    const line = index + 2;
    if (cells.length !== width) throw fail(400,`Строка ${line}. Проверьте количество столбцов.`);
    const [unitId,period,asOf,completion,runRate = ""] = cells.map(cell=>cell.trim());
    const readPercent = value => {
      if (!/^\d+(?:\.\d+)?$/.test(value)) throw percentError(line);
      return Number(value);
    };
    return { unitId,period,asOf,completionPct:readPercent(completion),runRatePct:runRate ? readPercent(runRate) : null };
  });
  return validateTurnoverRows(parsed,today,2);
}

const percentError = line => fail(400,`Строка ${line}. Укажите неотрицательный процент. Десятичный разделитель — точка.`);

function validateTurnoverRows(rows, today, firstLine) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 2000) throw fail(400,"Загрузите от 1 до 2000 строк с показателями.");
  const seen = new Set();
  return rows.map((row,index)=>{
    const line = index + firstLine;
    if (!row || typeof row!=="object" || Array.isArray(row) || Object.keys(row).some(key=>!rowFields.has(key))) {
      throw fail(400,`Строка ${line}. Передайте ID подразделения, период, дату и готовые проценты.`);
    }
    const { unitId,period,asOf,completionPct,runRatePct = null } = row;
    if (typeof unitId !== "string" || !unitId || unitId!==unitId.trim()) {
      throw fail(400,`Строка ${line}. Укажите ID подразделения из оргструктуры.`);
    }
    if (typeof period !== "string" || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(period) || period > today.slice(0,7) ||
        typeof asOf !== "string" || !validDay(asOf) || asOf > today || asOf.slice(0,7) < period) {
      throw fail(400,`Строка ${line}. Проверьте период и дату актуальности.`);
    }
    if (!Number.isFinite(completionPct) || completionPct<0 || runRatePct!==null && (!Number.isFinite(runRatePct) || runRatePct<0)) {
      throw percentError(line);
    }
    const key = JSON.stringify([unitId,period]);
    if (seen.has(key)) throw fail(400,`Строка ${line}. Повторяются подразделение и период.`);
    seen.add(key);
    return {unitId,period,asOf,completionPct,runRatePct};
  });
}

function resolveSnapshot(db, rows, firstLine) {
  const findUnit = db.prepare(unitQuery), findRecord = db.prepare(recordQuery);
  const latest = new Map();
  rows.forEach((row,index)=>{
    const line = index + firstLine;
    const {unitId,period} = row;
    const unit = findUnit.get(unitId);
    if (!unit) throw fail(400,`Строка ${line}. Подразделение отсутствует или отключено.`);
    if (!latest.has(unitId) || latest.get(unitId).period < period) latest.set(unitId,{...row,unitName:unit.name,line});
  });
  return [...latest.values()].map(({line,...row})=>{
    const previous = findRecord.get(row.unitId);
    if (previous && (previous.period > row.period || (previous.period === row.period && previous.asOf > row.asOf))) {
      throw fail(409,`Строка ${line}. В портале сохранены более свежие показатели.`);
    }
    return {...row,previous};
  });
}

function saveSnapshot(db, rows, now) {
  const save = db.prepare(`INSERT INTO turnover_kpi VALUES (?,?,?,?,?,?)
    ON CONFLICT(unit_id) DO UPDATE SET period=excluded.period,as_of=excluded.as_of,completion_pct=excluded.completion_pct,
    run_rate_pct=excluded.run_rate_pct,updated_at=excluded.updated_at`);
  for (const row of rows) save.run(row.unitId,row.period,row.asOf,row.completionPct,row.runRatePct,now);
}

export function importGatewayTurnover(db, data, source, now) {
  const rows = validateTurnoverRows(data.rows,formatCompanyMinute(now).slice(0,10),1);
  if (data.recordCount !== rows.length) throw fail(400,"Число строк отличается от контрольного количества выгрузки.");
  const snapshot = resolveSnapshot(db,rows,1);
  saveSnapshot(db,snapshot,now);
  db.prepare(`INSERT INTO audit_log(id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,'dashboard.kpi.gateway_imported','dashboard','turnover',?,?)`)
    .run(randomUUID(),source,JSON.stringify({messageId:data.messageId,rows:snapshot.length}),now);
  return { rows:snapshot.length, recordCount:rows.length };
}

export function staffTurnoverKpi(db, employee, now, requestedUnit = null) {
  const unitId = requestedUnit ?? employee.orgUnitId;
  if (!unitId) return {status:"missing"};
  if (requestedUnit !== null && unitId !== employee.orgUnitId) {
    const scope = permissionScope(employee.roles,"reports.read");
    const allowed = db.prepare(`${scopedUnits} SELECT 1 FROM visible WHERE id=?`).get(Number(scope.global),JSON.stringify(scope.orgUnits),unitId);
    if (!allowed) throw fail(404,"Показатели подразделения недоступны.");
  }
  const unit = db.prepare(unitQuery).get(unitId);
  const row = unit && db.prepare(recordQuery).get(unitId);
  const local = formatCompanyMinute(now), today = local.slice(0,10);
  if (!row || row.period !== today.slice(0,7)) return {status:"missing"};
  const yesterday = new Date(Date.parse(today+"T00:00:00Z")-86_400_000).toISOString().slice(0,10);
  const expected = local.slice(11) < "08:00" ? yesterday : today;
  const {updatedAt,...values} = row;
  return {...values, unitId, status:row.asOf<expected ? "stale" : "ok"};
}

export function turnoverUnits(db, employee, now) {
  const scope = permissionScope(employee.roles,"reports.read");
  if (!scope.global && !scope.orgUnits.length) return [];
  return db.prepare(`${scopedUnits} SELECT u.id,u.name FROM visible JOIN org_units u ON u.id=visible.id
    JOIN turnover_kpi k ON k.unit_id=u.id WHERE k.period=? AND u.id<>? ORDER BY u.name,u.id`)
    .all(Number(scope.global),JSON.stringify(scope.orgUnits),formatCompanyMinute(now).slice(0,7),employee.orgUnitId ?? "");
}

export async function handleTurnoverImport({db,req,res,url,json,readJson,getAdmin}) {
  const admin = getAdmin();
  if (!admin) throw fail(403,"Требуются права администратора портала.");
  if (req.method !== "POST" || !["/api/portal/manage/kpi/preview","/api/portal/manage/kpi/import"].includes(url.pathname)) {
    throw fail(404,"Действие не найдено.");
  }
  const body = await readJson(req, maxBytes * 2);
  if (getAdmin()?.id !== admin.id) throw fail(403,"Доступ к импорту изменился.");
  const now = new Date().toISOString(), today = formatCompanyMinute(now).slice(0,10);
  const preview = rows => createHmac("sha256",previewKey).update(JSON.stringify([admin.id,rows])).digest();
  const readSnapshot = () => resolveSnapshot(db,parseTurnoverCsv(body?.csv,today),2);
  if (url.pathname.endsWith("/preview")) {
    const rows = readSnapshot();
    return json(res,200,{token:preview(rows).toString("hex"),rows:rows.map(({previous,...row})=>row)});
  }
  if (typeof body?.token !== "string" || !/^[0-9a-f]{64}$/.test(body.token)) throw fail(409,"Сначала проверьте файл.");
  db.exec("BEGIN IMMEDIATE");
  try {
    const rows = readSnapshot();
    if (!timingSafeEqual(preview(rows),Buffer.from(body.token,"hex"))) throw fail(409,"Данные изменились. Проверьте файл заново.");
    saveSnapshot(db,rows,now);
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
      VALUES(?,?,?,'dashboard.kpi.imported','dashboard','turnover',?,?)`)
      .run(randomUUID(),admin.id,admin.employeeNumber,JSON.stringify({rows:rows.length}),now);
    db.exec("COMMIT");
    return json(res,200,{saved:rows.length});
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
