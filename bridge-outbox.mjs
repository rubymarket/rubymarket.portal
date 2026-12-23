import { createHash, createHmac, randomUUID } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { detectDelimiter, parseCsv } from "./staff-csv.mjs";
import { parseGatewayRoster } from "./employee-roster.mjs";
import { parseGatewayServiceRows } from "./employee-services.mjs";
import { gatewayCodePattern, gatewayFileLimit, gatewayInboxPath, gatewayMessageIdPattern } from "./integration-inbox.mjs";
import { normalizeSalesMetricRows } from "./learning-recommendations.mjs";
import { normalizeGatewaySignal } from "./motivation-api.mjs";
import { formatCompanyMinute, parseCompanyMinute } from "./company-calendar.mjs";
import { parseTurnoverCsv } from "./turnover-kpi.mjs";

const columns = {
  roster: {portalId:"portal_id",employeeNumber:"employee_number",personId:"person_id",fullName:"full_name",email:"email",phone:"phone",
    positionTitle:"position_title",orgUnitCode:"org_unit_code",hireDate:"hire_date",birthDate:"birth_date",
    availableDays:"available_days",leaveAsOf:"leave_as_of"},
  leave: {portalId:"portal_id",employeeNumber:"employee_number",availableDays:"available_days"},
  assets: {portalId:"portal_id",employeeNumber:"employee_number",inventoryNumber:"inventory_number",assetName:"asset_name",model:"model",assignedOn:"assigned_on"},
  "sales.metrics": {portalId:"portal_id",employeeNumber:"employee_number",value:"value"},
  "motivation.signal": {messageId:"event_id",portalId:"portal_id",employeeNumber:"employee_number",code:"code",value:"value"},
};
const required = { roster:["fullName"], leave:["availableDays"],
  assets:["inventoryNumber","assetName"],"sales.metrics":["value"],"motivation.signal":["messageId","code"] };
const checksum = bytes => createHash("sha256").update(bytes).digest("hex");
const requestTimeout = 15_000;
const leasePeriod = 60_000;

function readBridgeRows(dataset, csv, expectedCount, rowLines) {
  if (!Object.hasOwn(columns,dataset)) throw new Error("Выберите выгрузку roster, leave, assets, sales.metrics или motivation.signal.");
  const text = csv.replace(/^\uFEFF/,"");
  const [head,...entries] = parseCsv(text,detectDelimiter(text.trimStart().split(/\r?\n/,1)[0]),Infinity,rowLines);
  if (!head) throw new Error("В выгрузке отсутствует строка заголовков.");
  const header = head.map(label=>label.trim().toLowerCase());
  const fields = columns[dataset];
  if (new Set(header).size !== header.length || header.some(label=>!Object.values(fields).includes(label)) ||
      required[dataset].some(field=>!header.includes(fields[field]))) {
    throw new Error(`Проверьте заголовки CSV. Обязательные столбцы: ${required[dataset].map(field=>fields[field]).join(", ")}.`);
  }
  if (dataset !== "roster" && header.includes("portal_id") === header.includes("employee_number")) {
    throw new Error("Укажите один столбец идентификатора сотрудника. Для новой выгрузки используйте portal_id.");
  }
  if (!Number.isSafeInteger(expectedCount) || expectedCount < 1 || entries.length !== expectedCount) {
    throw new Error(`В файле ${entries.length} строк. Число строк должно совпадать с контрольным количеством выгрузки.`);
  }
  const indexes = Object.entries(fields).map(([field,label])=>[field,header.indexOf(label)]).filter(([,index])=>index>=0);
  return entries.map((row,index)=>{
    if (row.length !== header.length) throw new Error(`Строка ${rowLines?.[index+1] ?? index+2}: количество полей отличается от заголовка.`);
    return Object.fromEntries(indexes.map(([field,position])=>[field,row[position].trim()]));
  });
}

const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const sortEmployees = (a, b) => compare(a.employeeNumber || a.portalId || a.personId || a.fullName,
  b.employeeNumber || b.portalId || b.personId || b.fullName);
const canonicalOrder = (a,b)=>sortEmployees(a,b)||compare(a.inventoryNumber || "",b.inventoryNumber || "")||
  compare(a.fullName || "",b.fullName || "")||compare(a.personId || "",b.personId || "")||compare(a.portalId || "",b.portalId || "");

// Roster validation messages number JSON rows from one. The CSV may include a header, blank lines and multiline fields.
function rosterErrorRows(message) {
  const match = typeof message === "string" && /^(?:Строка (\d+)|Строки (\d+) и (\d+)):/u.exec(message);
  return match ? match.slice(1).filter(Boolean).map(Number) : [];
}

function sourceRowError(error, lines) {
  const rows = rosterErrorRows(error.message);
  if (!rows.length || rows.some(row=>!lines[row-1])) return error;
  const prefix = `${rows.length===1 ? "Строка CSV" : "Строки CSV"} ${rows.map(row=>lines[row-1]).join(" и ")}`;
  return Object.assign(new Error(prefix+error.message.slice(error.message.indexOf(":"))),{status:error.status});
}

function bridgePacket(message, effectiveAt, recordCount, messageId = `${message.dataset}-${checksum(JSON.stringify(message))}`) {
  const bytes = Buffer.from(JSON.stringify({messageId,...message}),"utf8");
  if (bytes.length > gatewayFileLimit) throw new Error("Пакет превышает лимит 2 МБ. Уменьшите объём необязательных полей.");
  return {messageId,dataset:message.dataset,effectiveAt,recordCount,bytes,digest:checksum(bytes)};
}

function readCsvMetric(value, index, optional = false) {
  if (optional && !value) return null;
  if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(value || "")) throw new Error(`Строка ${index+2}: укажите число без разделителей тысяч.`);
  return Number(value.replace(",","."));
}

export function prepareBridgeMessage(dataset, csv, effectiveAt, expectedCount, now = new Date().toISOString(), code) {
  if (dataset === "turnover.kpi") {
    const rows = parseTurnoverCsv(csv,formatCompanyMinute(now).slice(0,10));
    if (rows.length !== expectedCount) throw new Error("Число строк отличается от контрольного количества выгрузки.");
    rows.sort((a,b)=>compare(a.unitId,b.unitId) || compare(a.period,b.period));
    const asOf = rows.reduce((latest,row)=>row.asOf>latest ? row.asOf : latest,"");
    return bridgePacket({dataset,recordCount:rows.length,rows},asOf,rows.length);
  }
  const rowLines = dataset === "roster" ? [] : undefined;
  const rows = readBridgeRows(dataset,csv,expectedCount,rowLines);
  if (dataset === "sales.metrics") {
    if (!gatewayCodePattern.test(code || "")) throw new Error("Укажите код показателя продаж из настроек шлюза.");
    const observations = normalizeSalesMetricRows(rows.map((row,index)=>({
      ...row,value:readCsvMetric(row.value,index),
    })),effectiveAt,now);
    observations.sort(sortEmployees);
    return bridgePacket({dataset,measuredOn:effectiveAt,code,rows:observations},effectiveAt,observations.length);
  }
  if (dataset === "motivation.signal") throw new Error("Используйте подготовку набора событий мотивации.");
  if (dataset === "roster") {
    for (const [index,row] of rows.entries()) {
      for (const date of ["hireDate","birthDate"]) {
        const parsed = Date.parse(`${row[date]}T00:00:00Z`);
        if (row[date] && (!/^\d{4}-\d{2}-\d{2}$/.test(row[date]) || !Number.isFinite(parsed) ||
            new Date(parsed).toISOString().slice(0,10) !== row[date])) {
          throw new Error(`Строка CSV ${rowLines[index+1]}: укажите корректную дату в формате YYYY-MM-DD.`);
        }
      }
    }
  }
  const message = dataset === "roster" ? {dataset,mode:"full_snapshot",recordCount:rows.length,snapshotAt:effectiveAt,rows}
    : {dataset,asOf:effectiveAt,rows};
  if (dataset === "roster") {
    let parsed;
    try { parsed = parseGatewayRoster(message,now); }
    catch(error) { throw sourceRowError(error,rowLines.slice(1)); }
    message.snapshotAt = parsed.snapshotAt;
    for (const [index,row] of rows.entries()) {
      const {leaveDays,leaveAsOf} = parsed.employees[index];
      if (leaveDays==null) {
        delete row.availableDays;
        delete row.leaveAsOf;
      } else {
        row.availableDays = leaveDays / 100;
        row.leaveAsOf = leaveAsOf;
      }
    }
  } else {
    const batch = parseGatewayServiceRows(dataset,effectiveAt,rows);
    if (dataset === "leave") {
      const days = new Map(batch.groups.map(entry=>[entry.employeeKey,entry.days/100]));
      for (const row of rows) row.availableDays = days.get(row.portalId || row.employeeNumber);
    }
  }
  if (rowLines) {
    const ordered = rows.map((row,index)=>({row,line:rowLines[index+1]})).sort((a,b)=>canonicalOrder(a.row,b.row));
    message.rows = ordered.map(item=>item.row);
    return {...bridgePacket(message,message.snapshotAt,rows.length),csvLines:ordered.map(item=>item.line)};
  }
  rows.sort(canonicalOrder);
  return bridgePacket(message,message.asOf,rows.length);
}

export function prepareBridgeMessages(dataset,csv,effectiveAt,expectedCount,{code,now=new Date().toISOString()}={}) {
  if (dataset!=="motivation.signal") return [prepareBridgeMessage(dataset,csv,effectiveAt,expectedCount,now,code)];
  const rows=readBridgeRows(dataset,csv,expectedCount);
  if (rows.length>1000 || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveAt || "") ||
      !parseCompanyMinute(`${effectiveAt}T00:00`) || effectiveAt>formatCompanyMinute(now).slice(0,10)) {
    throw new Error("Укажите дату выгрузки по Алматы и от 1 до 1000 событий.");
  }
  const seen=new Set();
  const messages=rows.map(({messageId,portalId,employeeNumber,code,value},index)=>{
    if (!gatewayMessageIdPattern.test(messageId) || seen.has(messageId)) {
      throw new Error(`Строка ${index+2}: нужен уникальный идентификатор события источника.`);
    }
    seen.add(messageId);
    const signal=normalizeGatewaySignal({portalId,employeeNumber,code,value:readCsvMetric(value,index,true)});
    return bridgePacket({dataset,...signal},effectiveAt,1,messageId);
  });
  return messages.sort((a,b)=>compare(a.messageId,b.messageId));
}

export function bridgeTarget(origin, source) {
  let url;
  try { url = new URL(origin); }
  catch { throw new Error("Задайте адрес портала в RUBYMARKET_BRIDGE_ORIGIN."); }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Адрес портала должен быть корневым HTTPS-адресом без учётных данных.");
  }
  if (!/^[a-z0-9][a-z0-9._-]{0,47}$/.test(source || "") || source === "manual") {
    throw new Error("Задайте идентификатор шлюза в RUBYMARKET_BRIDGE_SOURCE.");
  }
  return {origin:url.origin,source};
}

function outboxTransaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function checkTarget(saved,target) {
  if (saved.origin !== target.origin || saved.source !== target.source) throw new Error("Очередь принадлежит другому адресу или источнику.");
}

export function openBridgeOutbox(filename, target) {
  if (!filename) throw new Error("Задайте путь к SQLite-очереди в RUBYMARKET_BRIDGE_QUEUE.");
  const path = resolve(filename);
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  if (!existsSync(path)) {
    try { closeSync(openSync(path,"wx",0o600)); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  const disk = lstatSync(path);
  if (!disk.isFile() || process.platform !== "win32" && (disk.mode & 0o077)) {
    throw new Error("Очередь должна быть обычным файлом с доступом только у её владельца.");
  }
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;");
    outboxTransaction(db,()=>{
      const marker = db.prepare("PRAGMA application_id").get().application_id;
      if (marker !== 1380794961) {
        if (marker !== 0 || db.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get()) {
          throw new Error("Указанный SQLite-файл не является очередью RubyMarket.");
        }
        db.exec(`PRAGMA application_id=1380794961;
          CREATE TABLE target (singleton INTEGER PRIMARY KEY CHECK(singleton=1),origin TEXT NOT NULL,source TEXT NOT NULL);
          CREATE TABLE outbox (
            message_id TEXT PRIMARY KEY,dataset TEXT NOT NULL,effective_at TEXT NOT NULL,
            record_count INTEGER NOT NULL,digest TEXT NOT NULL,payload BLOB,
            state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','accepted','rejected')),
            attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL DEFAULT 0,lease TEXT,lease_until INTEGER,
            created_at INTEGER NOT NULL,last_http_status INTEGER,accepted_at INTEGER,
            CHECK ((payload IS NULL) = (state='accepted'))
          );`);
      }
      db.prepare("INSERT INTO target VALUES(1,?,?) ON CONFLICT(singleton) DO NOTHING").run(target.origin,target.source);
      checkTarget(db.prepare("SELECT origin,source FROM target WHERE singleton=1").get(),target);
      db.exec(`CREATE TABLE IF NOT EXISTS roster_csv_diagnostics (
        message_id TEXT PRIMARY KEY, csv_lines TEXT NOT NULL, error_rows TEXT
      );`);
    });
    return db;
  } catch (error) { db.close(); throw error; }
}

export function enqueueBridgeMessages(db,messages,now=Date.now()) {
  return outboxTransaction(db,()=>{
    const insert=db.prepare(`INSERT INTO outbox(message_id,dataset,effective_at,record_count,digest,payload,created_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(message_id) DO NOTHING`);
    const find=db.prepare("SELECT state,digest FROM outbox WHERE message_id=?");
    const saveLines = db.prepare("INSERT INTO roster_csv_diagnostics(message_id,csv_lines) VALUES(?,?) ON CONFLICT(message_id) DO NOTHING");
    return messages.map(({messageId,dataset,effectiveAt,recordCount,bytes,digest,csvLines})=>{
      const added=insert.run(messageId,dataset,effectiveAt,recordCount,digest,bytes,now);
      const existing=find.get(messageId);
      if (existing.digest!==digest) throw new Error(`Идентификатор ${messageId} уже связан с другим содержимым.`);
      if (csvLines && existing.state!=="accepted") saveLines.run(messageId,JSON.stringify(csvLines));
      return {messageId,dataset,recordCount,state:existing.state,queued:Boolean(added.changes)};
    });
  });
}

export function enqueueBridgeMessage(db,message,now=Date.now()) {
  return enqueueBridgeMessages(db,[message],now)[0];
}

export function bridgeStatus(db) {
  return db.prepare(`SELECT message_id AS messageId,dataset,effective_at AS effectiveAt,record_count AS recordCount,
    state,attempts,next_at AS nextAt,last_http_status AS lastHttpStatus,accepted_at AS acceptedAt,error_rows
    FROM outbox LEFT JOIN roster_csv_diagnostics USING(message_id)
    ORDER BY created_at DESC,message_id LIMIT 100`).all().map(({error_rows,...row})=>
    error_rows ? {...row,csvErrorLines:JSON.parse(error_rows)} : row);
}

export function retryBridgeMessage(db, messageId) {
  return Boolean(db.prepare("UPDATE outbox SET state='pending',next_at=0 WHERE message_id=? AND state='rejected'").run(messageId).changes);
}

function nextBridgeMessage(db, now) {
  return outboxTransaction(db,()=>{
    if (db.prepare("SELECT 1 FROM outbox WHERE state='sending' AND lease_until>? LIMIT 1").get(now)) return null;
    const row = db.prepare(`SELECT * FROM outbox WHERE (state='pending' AND next_at<=? OR state='sending' AND lease_until<=?)
      AND (dataset='roster' OR NOT EXISTS(
        SELECT 1 FROM outbox roster WHERE roster.dataset='roster' AND roster.state='pending' AND roster.last_http_status=425
      ))
      ORDER BY CASE WHEN dataset='roster' THEN 0 ELSE 1 END,effective_at,created_at,message_id LIMIT 1`).get(now,now);
    if (!row) return null;
    const lease = randomUUID();
    db.prepare("UPDATE outbox SET state='sending',attempts=attempts+1,lease=?,lease_until=? WHERE message_id=?")
      .run(lease,now+leasePeriod,row.message_id);
    return {...row,lease,attempts:row.attempts+1};
  });
}

async function readGatewayReceipt(response) {
  if ((response.headers.get("content-type") || "").split(";")[0] !== "application/json") {
    await response.body?.cancel();
    return null;
  }
  const parts = [];
  let length = 0;
  for await (const bytes of response.body || []) {
    length += bytes.length;
    if (length > 8192) return null;
    parts.push(bytes);
  }
  try { return JSON.parse(Buffer.concat(parts).toString("utf8")); }
  catch { return null; }
}

async function sendBridgeMessage(row, target, key, fetcher, clock) {
  const bytes = Buffer.from(row.payload);
  if (checksum(bytes) !== row.digest) return {state:"rejected",status:null};
  const time = String(Math.floor(clock()/1000));
  const signature = createHmac("sha256",key).update(`v1\n${target.source}\n${time}\n`,"utf8").update(bytes).digest("hex");
  let status = null;
  try {
    const response = await fetcher(new URL(gatewayInboxPath,target.origin),{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(requestTimeout),
      headers:{"Content-Type":"application/json","X-Ruby-Gateway-Id":target.source,"X-Ruby-Gateway-Time":time,
        "X-Ruby-Gateway-Signature":signature},
      body:bytes,
    });
    status = response.status;
    const rejected = status >= 400 && status < 500 && ![408,425,429].includes(status);
    if (status === 201 || status === 200 || status === 425 || rejected && row.dataset==="roster") {
      const receipt = await readGatewayReceipt(response).catch(()=>null);
      const sameMessage = receipt?.messageId === row.message_id && receipt.source === target.source && receipt.dataset === row.dataset;
      if (status===425) {
        return {state:"pending",status:sameMessage && row.dataset==="roster" && receipt.status==="rejected" &&
          Number.isSafeInteger(receipt.returnCount) && receipt.returnCount>0 ? 425 : null};
      }
      if (rejected) return {state:"rejected",status,errorRows:sameMessage && receipt.status==="rejected" ? rosterErrorRows(receipt.error) : []};
      if (sameMessage && receipt.status === "accepted" && (status !== 200 || receipt.replay === true)) return {state:"accepted",status};
      return {state:"pending",status};
    }
    await response.body?.cancel();
    return {state:rejected ? "rejected" : "pending",status};
  } catch { return {state:"pending",status}; }
}

export async function flushBridgeOutbox(db, target, keyHex, { fetcher = fetch, clock = Date.now } = {}) {
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex || "")) throw new Error("Задайте ключ из 64 шестнадцатеричных символов в RUBYMARKET_BRIDGE_KEY.");
  checkTarget(db.prepare("SELECT origin,source FROM target WHERE singleton=1").get(),target);
  const key = Buffer.from(keyHex,"hex");
  const results = [];
  while (results.length < 20) {
    const row = nextBridgeMessage(db,clock());
    if (!row) break;
    const {errorRows,...result} = await sendBridgeMessage(row,target,key,fetcher,clock);
    const delay = Math.min(900_000,15_000*2**Math.min(row.attempts-1,6));
    const now = clock();
    const csvErrorLines = outboxTransaction(db,()=>{
      const saved = db.prepare(`UPDATE outbox SET state=?,last_http_status=CASE WHEN last_http_status=425 AND ?='pending' THEN 425 ELSE ? END,
      accepted_at=?,next_at=?,lease=NULL,lease_until=NULL,
      payload=CASE WHEN ?='accepted' THEN NULL ELSE payload END WHERE message_id=? AND lease=?`).run(
      result.state,result.state,result.status,result.state === "accepted" ? now : null,result.state === "pending" ? now+delay : 0,
      result.state,row.message_id,row.lease);
      if (!saved.changes) return null;
      if (row.dataset!=="roster") return [];
      if (result.state==="accepted") {
        db.prepare("DELETE FROM roster_csv_diagnostics WHERE message_id=?").run(row.message_id);
        return [];
      }
      const mapping = db.prepare("SELECT csv_lines FROM roster_csv_diagnostics WHERE message_id=?").get(row.message_id);
      const lines = mapping && JSON.parse(mapping.csv_lines);
      const matched = (errorRows ?? []).map(index=>lines?.[index-1]).filter(Number.isSafeInteger);
      db.prepare("UPDATE roster_csv_diagnostics SET error_rows=? WHERE message_id=?")
        .run(matched.length ? JSON.stringify(matched) : null,row.message_id);
      return matched;
    });
    if (csvErrorLines) results.push({messageId:row.message_id,dataset:row.dataset,...result,attempts:row.attempts,
      ...(csvErrorLines.length && {csvErrorLines})});
    if (result.state === "pending" || [401,403].includes(result.status)) break;
  }
  return results;
}
