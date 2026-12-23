import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { commitEmployeeServiceImport, parseGatewayServiceRows } from "./employee-services.mjs";
import { recordGatewaySignal } from "./motivation-api.mjs";
import { commitRoster, latestRosterSnapshot, latestRosterSnapshotAt, parseGatewayRoster } from "./employee-roster.mjs";
import { importSalesMetrics } from "./learning-recommendations.mjs";
import { requireReturnChoices } from "./rehire-learning.mjs";
import { importGatewayTurnover } from "./turnover-kpi.mjs";

export const gatewayInboxPath = "/api/integrations/v1/inbox";
export const gatewayAdminPath = "/api/portal/manage/integrations";
const datasets = new Set(["leave", "assets", "motivation.signal", "roster", "sales.metrics", "turnover.kpi"]);
const sourcePattern = /^[a-z0-9][a-z0-9._-]{0,47}$/;
export const gatewayMessageIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
export const gatewayCodePattern = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const gatewayFileLimit = 2 * 1024 * 1024;
const fail = (status, message) => Object.assign(new Error(message), { status });
export const gatewayReturnPath = `${gatewayAdminPath}/returns`;
const rosterSources = sources => [...sources].filter(([,source])=>source.scopes.has("roster")).map(([id])=>id);
const availableReturn = "r.snapshot_at>:latest AND r.source IN (SELECT value FROM json_each(:rosterSources))";
const inboxOrder = "i.last_attempt_at DESC,i.message_id";
const streamOutcome = `CASE WHEN r.snapshot_at IS NOT NULL AND r.snapshot_at<=:latest THEN 'superseded'
  WHEN r.decided_at IS NOT NULL THEN 'approved' WHEN r.snapshot_at IS NOT NULL THEN 'pending'
  ELSE i.state END`;

export function gatewayRosterReturnSummary(db,sources) {
  const enabled = rosterSources(sources);
  if (!enabled.length) return { pending:0,approved:0 };
  return db.prepare(`SELECT count(*) FILTER (WHERE r.decided_at IS NULL) AS pending,
    count(*) FILTER (WHERE r.decided_at IS NOT NULL) AS approved FROM gateway_roster_returns r
    WHERE ${availableReturn}`).get({latest:latestRosterSnapshotAt(db) ?? "",rosterSources:JSON.stringify(enabled)});
}

function rosterSource(sources) {
  return [...sources.values()].find(source=>source.scopes.has("roster"));
}

export function gatewayRosterFreshness(db,sources,now=new Date().toISOString()) {
  const thresholdHours = rosterSource(sources)?.rosterMaxAgeHours ?? null;
  const lastApplied = latestRosterSnapshot(db);
  const ageSeconds = lastApplied ? Math.max(0,Math.floor((Date.parse(now)-Date.parse(lastApplied.dataAt))/1000)) : null;
  return {lastApplied,ageSeconds,thresholdHours,stale:thresholdHours!=null && ageSeconds!=null && ageSeconds>=thresholdHours*3600};
}

export function loadGatewaySettings(value) {
  const sources = new Map();
  if (!value?.trim()) return { state: "not-configured", sources };
  try {
    const rows = JSON.parse(value);
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 12) throw new Error("sources");
    const keys = new Set();
    let rosterSource = false;
    for (const row of rows) {
      const { id, key, scopes, signalCodes = [], salesMetricCodes = [], rosterMaxAgeHours = null } = row || {};
      if (typeof id !== "string" || !sourcePattern.test(id) || id === "manual" || sources.has(id) || typeof key !== "string" || !/^[a-fA-F0-9]{64}$/.test(key) ||
          !Array.isArray(scopes) || !scopes.length || scopes.some(scope => !datasets.has(scope)) ||
          !Array.isArray(signalCodes) || (scopes.includes("motivation.signal") && !signalCodes.length) || signalCodes.length > 100 ||
          signalCodes.some(code => typeof code !== "string" || !gatewayCodePattern.test(code)) ||
          !Array.isArray(salesMetricCodes) || (scopes.includes("sales.metrics") !== Boolean(salesMetricCodes.length)) ||
          salesMetricCodes.length > 100 || salesMetricCodes.some(code => typeof code !== "string" || !gatewayCodePattern.test(code)) ||
          rosterMaxAgeHours!==null && (!scopes.includes("roster") || !Number.isSafeInteger(rosterMaxAgeHours) ||
            rosterMaxAgeHours<1 || rosterMaxAgeHours>744) || keys.has(key.toLowerCase())) throw new Error("source");
      keys.add(key.toLowerCase());
      if (scopes.includes("roster")) {
        if (rosterSource) throw new Error("roster source");
        rosterSource = true;
      }
      sources.set(id,{id,key:Buffer.from(key,"hex"),scopes:new Set(scopes),signalCodes:new Set(signalCodes),
        salesMetricCodes:new Set(salesMetricCodes),rosterMaxAgeHours});
    }
    return { state: "configured", sources };
  } catch { return { state: "invalid-config", sources: new Map() }; }
}

function getSignedSource(req, settings, now) {
  const sender = req.headers["x-ruby-gateway-id"];
  const timestamp = req.headers["x-ruby-gateway-time"];
  const signature = req.headers["x-ruby-gateway-signature"];
  const source = settings.sources.get(sender);
  if (!source || typeof timestamp !== "string" || !/^\d{10}$/.test(timestamp) || Math.abs(now - Number(timestamp) * 1000) > 300_000 ||
      typeof signature !== "string" || !/^[a-fA-F0-9]{64}$/.test(signature)) throw fail(401, "Подпись шлюза недействительна.");
  return { source, timestamp, signature: Buffer.from(signature, "hex") };
}

function envelope(bytes) {
  let data;
  try { data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw fail(400, "Тело пакета должно быть JSON в UTF-8."); }
  if (typeof data?.messageId !== "string" || !gatewayMessageIdPattern.test(data.messageId) || !datasets.has(data?.dataset)) {
    throw fail(400, "Проверьте идентификатор пакета и тип данных.");
  }
  return data;
}

function applyGatewayMessage(db, data, source, now, phoneFingerprint) {
  if (data.dataset === "turnover.kpi") return importGatewayTurnover(db, data, source.id, now);
  if (data.dataset === "sales.metrics") return importSalesMetrics(db, data, source.id, now);
  if (data.dataset === "motivation.signal") {
    return recordGatewaySignal(db, { source: source.id, messageId: data.messageId, portalId: data.portalId, employeeNumber: data.employeeNumber,
      code: data.code, value: data.value, date: now });
  }
  if (data.dataset === "roster") {
    const { employees, snapshotAt } = parseGatewayRoster(data, now);
    if (!source.scopes.has("leave") && employees.some(row=>row.leaveDays!=null)) {
      throw fail(403,"Для передачи остатков отпуска в кадровом реестре источнику нужен доступ к отпускам.");
    }
    const gatewayDecision = db.prepare("SELECT * FROM gateway_roster_returns WHERE source=? AND message_id=?").get(source.id,data.messageId);
    const roster = commitRoster(db,employees,{phoneFingerprint,snapshotAt,source:source.id,now,gatewayDecision,includeEmployees:false});
    return { snapshotAt, runId: roster.runId, employees: employees.length, rows: employees.length, added: roster.added,
      updated: roster.updated, unchanged: roster.unchanged, deactivated: roster.deactivated,
      reactivated:roster.reactivated,restarted:roster.restarted,leaveRows:roster.leaveRows };
  }
  const batch = parseGatewayServiceRows(data.dataset, data.asOf, data.rows);
  return commitEmployeeServiceImport(db, batch, { source: source.id, now });
}

function recordGatewayMessage(db, source, data, digest, now, phoneFingerprint) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const previous = db.prepare("SELECT * FROM integration_inbox WHERE source=? AND message_id=?").get(source.id, data.messageId);
    if (previous && previous.body_sha256 !== digest) throw fail(409, "Пакет с таким идентификатором уже зарегистрирован с другим содержимым.");
    if (previous?.state === "accepted") {
      db.prepare("UPDATE integration_inbox SET attempts=attempts+1,last_attempt_at=? WHERE source=? AND message_id=?").run(now, source.id, data.messageId);
      db.exec("COMMIT");
      return { status: 200, body: { ...JSON.parse(previous.result_json), replay: true } };
    }
    let state = "accepted";
    let status = 201;
    let result, reviews;
    db.exec("SAVEPOINT apply_gateway_message");
    try {
      result = applyGatewayMessage(db, data, source, now, phoneFingerprint);
    } catch (error) {
      db.exec("ROLLBACK TO apply_gateway_message");
      if (!Number.isInteger(error.status) || error.status < 400 || error.status >= 500) throw error;
      state = "rejected";
      status = error.status;
      result = { error: error.message };
      if (error.gatewayReviews) {
        reviews = { items:error.gatewayReviews, snapshotAt:error.snapshotAt };
        result.returnCount = reviews.items.length;
      }
    }
    db.exec("RELEASE apply_gateway_message");
    const body = { source: source.id, messageId: data.messageId, dataset: data.dataset, status: state, ...result };
    db.prepare(`INSERT INTO integration_inbox(source,message_id,dataset,body_sha256,state,http_status,result_json,received_at,last_attempt_at,accepted_at)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source,message_id) DO UPDATE SET
      state=excluded.state,http_status=excluded.http_status,result_json=excluded.result_json,attempts=attempts+1,
      last_attempt_at=excluded.last_attempt_at,accepted_at=excluded.accepted_at`)
      .run(source.id, data.messageId, data.dataset, digest, state, status, JSON.stringify(body), now, now, state === "accepted" ? now : null);
    if (reviews) {
      db.prepare(`INSERT INTO gateway_roster_returns(source,message_id,snapshot_at,reviews_json) VALUES(?,?,?,?)
        ON CONFLICT(source,message_id) DO UPDATE SET reviews_json=excluded.reviews_json,choices_json=NULL,decided_by=NULL,decided_at=NULL`)
        .run(source.id,data.messageId,reviews.snapshotAt,JSON.stringify(reviews.items));
    } else if (data.dataset === "roster") {
      db.prepare("DELETE FROM gateway_roster_returns WHERE source=? AND message_id=?").run(source.id,data.messageId);
    }
    db.exec("COMMIT");
    return { status, body: { ...body, replay: false } };
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

export async function handleGatewayInbox({ db, req, res, json, readBytes, phoneFingerprint, secure, settings }) {
  if (req.method !== "POST") throw fail(405, "Используйте POST.");
  if (!secure) throw fail(403, "Интеграционный шлюз принимает данные по HTTPS.");
  if (settings.state !== "configured") throw fail(503, "Интеграционный шлюз пока не настроен.");
  const stamp = Date.now();
  const { source, timestamp, signature } = getSignedSource(req, settings, stamp);
  const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw fail(415, "Передайте пакет с Content-Type: application/json.");
  if (Number(req.headers["content-length"]) > gatewayFileLimit) throw fail(413, "Размер пакета не должен превышать 2 МБ.");
  const bytes = await readBytes(req, gatewayFileLimit);
  const expected = createHmac("sha256", source.key).update(`v1\n${source.id}\n${timestamp}\n`, "utf8").update(bytes).digest();
  if (!timingSafeEqual(expected, signature)) throw fail(401, "Подпись шлюза недействительна.");
  const data = envelope(bytes);
  if (!source.scopes.has(data.dataset) || (data.dataset === "motivation.signal" && !source.signalCodes.has(data.code)) ||
      (data.dataset === "sales.metrics" && !source.salesMetricCodes.has(data.code))) {
    throw fail(403, "Этому источнику недоступен тип данных или код сигнала.");
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  const { status, body } = recordGatewayMessage(db, source, data, digest, new Date(stamp).toISOString(), phoneFingerprint);
  return json(res, status, body);
}

function gatewayStreamStatus(db, sources, latest) {
  const lastAttempt = db.prepare(`SELECT i.message_id AS messageId,i.last_attempt_at AS attemptedAt,
      ${streamOutcome} AS state
    FROM integration_inbox i LEFT JOIN gateway_roster_returns r USING(source,message_id)
    WHERE i.source=:source AND i.dataset=:dataset ORDER BY ${inboxOrder} LIMIT 1`);
  const lastAccepted = db.prepare(`SELECT i.message_id AS messageId,i.accepted_at AS appliedAt
    FROM integration_inbox i WHERE i.source=? AND i.dataset=? AND i.state='accepted'
    ORDER BY i.accepted_at DESC,${inboxOrder} LIMIT 1`);
  const lastRejected = db.prepare(`SELECT i.message_id AS messageId,i.last_attempt_at AS attemptedAt,i.http_status AS httpStatus
    FROM integration_inbox i LEFT JOIN gateway_roster_returns r USING(source,message_id)
    WHERE i.source=? AND i.dataset=? AND i.state='rejected' AND r.message_id IS NULL
    ORDER BY ${inboxOrder} LIMIT 1`);
  return sources.flatMap(({id:source,datasets}) => datasets.map(dataset => ({ source,dataset,
    lastAttempt:lastAttempt.get({source,dataset,latest}) ?? null,
    lastAccepted:lastAccepted.get(source,dataset) ?? null,
    lastRejected:lastRejected.get(source,dataset) ?? null,
  })));
}

export async function handleGatewayAdmin({ db, req, res, url, json, auth, settings, readJson, recheck }) {
  if (!auth?.employee.roles.some(role => role.code === "portal_admin")) throw fail(403, "Требуются права администратора портала.");
  if (url.pathname===gatewayReturnPath) {
    return handleRosterReturnDecision({db,req,res,url,json,settings,readJson,recheck});
  }
  if (url.pathname !== gatewayAdminPath || req.method !== "GET") throw fail(404, "Раздел шлюза не найден.");
  const dataset = url.searchParams.get("dataset") || null;
  const state = url.searchParams.get("state") || null;
  const source = url.searchParams.get("source")?.trim() || null;
  const messageId = url.searchParams.get("messageId")?.trim() || null;
  const offset = Number(url.searchParams.get("offset") || 0);
  if ((dataset && !datasets.has(dataset)) || (state && !["accepted","rejected","returns"].includes(state)) ||
      (source && !sourcePattern.test(source)) || (messageId && !gatewayMessageIdPattern.test(messageId)) ||
      !Number.isSafeInteger(offset) || offset < 0 || offset > 100000) {
    throw fail(400, "Проверьте параметры журнала.");
  }
  const freshness = gatewayRosterFreshness(db,settings.sources);
  const latest = freshness.lastApplied?.dataAt ?? "";
  const enabled = rosterSources(settings.sources);
  const rows = db.prepare(`SELECT i.*,r.snapshot_at,r.decided_at
    FROM integration_inbox i LEFT JOIN gateway_roster_returns r USING(source,message_id)
    WHERE (:dataset IS NULL OR i.dataset=:dataset) ${source ? "AND i.source=:source" : ""}
      ${messageId ? "AND i.message_id=:messageId" : ""} AND (
      :state IS NULL OR :state='accepted' AND i.state='accepted'
      OR :state='returns' AND (${availableReturn})
      OR :state='rejected' AND i.state='rejected' AND NOT COALESCE((${availableReturn}),0))
    ORDER BY i.last_attempt_at DESC,i.source,i.message_id LIMIT 31 OFFSET :offset`)
    .all({dataset,state,latest,offset,rosterSources:JSON.stringify(enabled),...(source && {source}),...(messageId && {messageId})});
  const sources = [...settings.sources.values()].map(source => ({ id: source.id, datasets: [...source.scopes],
    signalCodes: [...source.signalCodes], salesMetricCodes: [...source.salesMetricCodes] }));
  const streams = gatewayStreamStatus(db,sources,latest);
  const rosterStream = streams.find(stream=>stream.dataset==="roster");
  const roster = {...freshness,lastAttempt:rosterStream?.lastAttempt ? {...rosterStream.lastAttempt,source:rosterStream.source} : null,
    returns:gatewayRosterReturnSummary(db,settings.sources)};
  return json(res, 200, { state: settings.state, endpoint: gatewayInboxPath, sources, streams, roster, next: rows.length === 31 ? offset + 30 : null,
    rows: rows.slice(0, 30).map(({result_json,body_sha256,snapshot_at,decided_at,...row}) => {
      const result = JSON.parse(result_json);
      const superseded = snapshot_at && snapshot_at<=latest;
      const disabled = snapshot_at && !enabled.includes(row.source);
      return { ...row, error:superseded ? "Применён более свежий кадровый список." : disabled ? "Источник кадрового обмена отключён." : result.error,
        returns:snapshot_at && !superseded && !disabled ? {count:result.returnCount,decidedAt:decided_at} : null,
        employees: result.employees, rows: result.rows, points: result.credited,
        added: result.added, updated: result.updated, unchanged: result.unchanged, deactivated: result.deactivated,
        reactivated:result.reactivated,restarted:result.restarted,leaveRows:result.leaveRows };
    }) });
}

async function handleRosterReturnDecision({db,req,res,url,json,settings,readJson,recheck}) {
  const source = url.searchParams.get("source"), messageId = url.searchParams.get("messageId");
  if (!["GET","POST"].includes(req.method) || !sourcePattern.test(source || "") || !gatewayMessageIdPattern.test(messageId || "")) {
    throw fail(400,"Укажите источник и пакет кадрового реестра.");
  }
  const body = req.method==="POST" ? await readJson(req,512*1024) : null;
  const actor = recheck()?.employee;
  if (!actor?.roles.some(role=>role.code==="portal_admin")) throw fail(403,"Требуются права администратора портала.");
  const pending = ()=>db.prepare("SELECT * FROM gateway_roster_returns WHERE source=? AND message_id=?").get(source,messageId);
  const load = ()=>{
    const row = pending();
    if (!row) throw fail(404,"Пакет уже обработан или не требует решения.");
    if (!settings.sources.get(source)?.scopes.has("roster") || row.snapshot_at<=(latestRosterSnapshotAt(db) ?? "")) {
      throw fail(409,"Источник отключён или уже применён более свежий кадровый список.");
    }
    return row;
  };
  const reviewKey = row=>createHash("sha256").update(row.reviews_json).digest("hex");
  if (req.method==="GET") {
    const row = load();
    const employee = db.prepare("SELECT full_name FROM employees WHERE id=?");
    return json(res,200,{revision:reviewKey(row),snapshotAt:row.snapshot_at,decidedAt:row.decided_at,
      reviews:JSON.parse(row.reviews_json).map(review=>({...review,fullName:employee.get(review.employeeId)?.full_name || review.employeeId})),
      choices:row.choices_json ? JSON.parse(row.choices_json) : {}});
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = load();
    if (body?.revision!==reviewKey(row) || row.decided_at) throw fail(409,"Решение уже сохранено или состав возвращений изменился.");
    const reviews = JSON.parse(row.reviews_json);
    const archived = db.prepare("SELECT 1 FROM employees WHERE id=? AND employment_status='inactive' AND COALESCE(archived_at,updated_at)=?");
    if (!reviews.every(review=>archived.get(review.employeeId,review.archivedAt))) throw fail(409,"Кадровые карточки изменились. Дождитесь повторной отправки пакета.");
    const choices = requireReturnChoices(reviews,body?.choices);
    const now = new Date().toISOString();
    db.prepare("UPDATE gateway_roster_returns SET choices_json=?,decided_by=?,decided_at=? WHERE source=? AND message_id=?")
      .run(JSON.stringify(choices),actor.id,now,source,messageId);
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
      VALUES(?,?,?,'employee.gateway_returns_decided','gateway_roster',?,?,?)`)
      .run(randomUUID(),actor.id,actor.employeeNumber,`${source}/${messageId}`,JSON.stringify({choices}),now);
    db.exec("COMMIT");
    return json(res,200,{decidedAt:now});
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}
