import { randomUUID } from "node:crypto";
import { formatCompanyMinute, parseCompanyMinute } from "./company-calendar.mjs";
import { motivationEnabled } from "./motivation-api.mjs";
import { publishPortalNotification } from "./notification-api.mjs";
import { hasPermission } from "./portal-permissions.mjs";
import { campaignAudience, campaignLineage } from "./motivation-campaign-scope.mjs";
import { respondCampaignAwards } from "./campaign-award-report.mjs";

const management = "/api/admin/motivation/campaigns";
const staff = "/api/motivation/campaigns";
const destinations = new Set(["none","learning","tasks","shop","auctions","rating","points"]);
const pageSize = 24;
const fail = (status,message) => Object.assign(new Error(message), { status });
const nowIso = () => new Date().toISOString();

function transaction(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function text(value, max, required = false) {
  const content = typeof value === "string" ? value.trim() : "";
  if (content.length > max || required && !content) throw fail(400,"Заполните обязательные поля и проверьте длину текстов акции.");
  return content;
}

function config(db, body) {
  const title = text(body?.title,140,true), summary = text(body?.summary,240,true);
  const terms = text(body?.terms,5000,true), rewardInfo = text(body?.rewardInfo,800);
  const startsAt = parseCompanyMinute(body?.startsLocal), endsAt = parseCompanyMinute(body?.endsLocal);
  const { audience, destination, notify, requiresAck, unitIds } = body ?? {};
  if (!startsAt || !endsAt || startsAt >= endsAt) throw fail(400,"Укажите даты начала и окончания акции. Окончание должно быть позже начала.");
  if (!destinations.has(destination) || !["company","branches"].includes(audience) || typeof notify !== "boolean" || typeof requiresAck !== "boolean" ||
      !Array.isArray(unitIds) || unitIds.length > 30 || unitIds.some(id=>typeof id !== "string" || !id || id.length > 150)) {
    throw fail(400,"Проверьте аудиторию, действие и настройки акции.");
  }
  const branches = [...new Set(unitIds)];
  if ((audience === "branches") !== Boolean(branches.length)) throw fail(400,"Выберите хотя бы одно подразделение или всю компанию.");
  const activeUnit = db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1");
  if (branches.some(id=>!activeUnit.get(id))) throw fail(400,"В списке есть подразделение, которое больше не действует.");
  return { title,summary,terms,rewardInfo,startsAt,endsAt,audience,destination,notify,requiresAck,unitIds:branches };
}

function campaignNumbers(db, audience, unitIds, id = null) {
  return db.prepare(`WITH RECURSIVE branch(id) AS (
    SELECT id FROM org_units WHERE active=1 AND id IN (SELECT value FROM json_each(?))
    UNION SELECT u.id FROM org_units u JOIN branch b ON u.parent_id=b.id WHERE u.active=1
  ), eligible AS (
    SELECT e.id FROM employees e WHERE e.employment_status='active'
      AND (?='company' OR e.org_unit_id IN (SELECT id FROM branch))
  )
  SELECT count(*) AS eligible, count(a.id) FILTER (WHERE a.status='active') AS withAccount,
    count(r.employee_id) AS confirmedInAudience,
    (SELECT count(*) FROM motivation_campaign_receipts WHERE campaign_id=?) AS confirmations
  FROM eligible e LEFT JOIN accounts a ON a.employee_id=e.id
  LEFT JOIN motivation_campaign_receipts r ON r.campaign_id=? AND r.employee_id=e.id`).get(JSON.stringify(unitIds),audience,id,id);
}

function phase(row, now) {
  if (row.status !== "published") return row.status;
  if (row.starts_at > now) return "scheduled";
  return row.ends_at <= now ? "ended" : "active";
}

const adminSelect = `SELECT c.*,
  (SELECT json_group_array(json_object('id',u.id,'name',u.name,'active',u.active))
    FROM motivation_campaign_units cu JOIN org_units u ON u.id=cu.unit_id WHERE cu.campaign_id=c.id) AS units_json,
  (SELECT count(*) FROM motivation_campaign_receipts WHERE campaign_id=c.id) AS confirmations FROM motivation_campaigns c`;

function writeScope(db, id, unitIds) {
  db.prepare("DELETE FROM motivation_campaign_units WHERE campaign_id=?").run(id);
  const insert = db.prepare("INSERT INTO motivation_campaign_units(campaign_id,unit_id) VALUES(?,?)");
  for (const unitId of unitIds) insert.run(id,unitId);
}

function dto(row, now, admin = false, detail = false) {
  return { id:row.id,title:row.title,summary:row.summary,startsAt:row.starts_at,endsAt:row.ends_at,phase:phase(row,now),
    requiresAck:Boolean(row.requires_ack),acknowledgedAt:row.acknowledged_at ?? null,
    ...(detail || admin ? { terms:row.terms,rewardInfo:row.reward_info,destination:row.destination } : {}),
    ...(admin ? { status:row.status,revision:row.revision,audience:row.audience,units:JSON.parse(row.units_json),
      notify:Boolean(row.notify),notifiedAt:row.notified_at,confirmations:row.confirmations,
      startsLocal:formatCompanyMinute(row.starts_at),endsLocal:formatCompanyMinute(row.ends_at) } : {}),
  };
}

function getAdminRow(db,id) {
  const row = db.prepare(`${adminSelect} WHERE c.id=?`).get(id);
  if (!row) throw fail(404,"Акция не найдена.");
  return row;
}

function audit(db, actor, id, operation, before, after, now) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,after_json,occurred_at)
    VALUES(?,?,?,?,'motivation_campaign',?,?,?,?)`).run(randomUUID(),actor.id,actor.employeeNumber,
    `motivation.campaign.${operation}`,id,before ? JSON.stringify(before) : null,JSON.stringify(after),now);
}

function saveDraft(db,actor,id,body,now) {
  return transaction(db,()=>{
    const previous = id ? getAdminRow(db,id) : null;
    if (previous && (previous.status !== "draft" || previous.revision !== body?.revision)) {
      throw fail(409,"Черновик изменился или уже опубликован. Обновите список акций.");
    }
    const data = config(db,body);
    const key = id ?? randomUUID();
    db.prepare(`INSERT INTO motivation_campaigns(id,title,summary,terms,reward_info,starts_at,ends_at,audience,destination,notify,requires_ack,created_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,summary=excluded.summary,
      terms=excluded.terms,reward_info=excluded.reward_info,starts_at=excluded.starts_at,ends_at=excluded.ends_at,
      audience=excluded.audience,destination=excluded.destination,notify=excluded.notify,requires_ack=excluded.requires_ack,
      updated_at=excluded.updated_at,revision=motivation_campaigns.revision+1`)
      .run(key,data.title,data.summary,data.terms,data.rewardInfo,data.startsAt,data.endsAt,data.audience,data.destination,
        Number(data.notify),Number(data.requiresAck),actor.id,now,now);
    writeScope(db,key,data.unitIds);
    const updated = dto(getAdminRow(db,key),now,true);
    audit(db,actor,key,id ? "draft_updated" : "draft_created",previous && dto(previous,now,true),updated,now);
    return updated;
  });
}

function changeStatus(db,actor,id,action,revision,now) {
  return transaction(db,()=>{
    const row = getAdminRow(db,id);
    if (row.revision !== revision) throw fail(409,"Версия акции изменилась. Обновите список.");
    if (action === "publish") {
      if (row.status !== "draft" || row.ends_at <= now) throw fail(409,"Опубликовать можно черновик с действующим периодом.");
      if (!motivationEnabled(db)) throw fail(409,"Для публикации включите модуль мотивации.");
      const units = JSON.parse(row.units_json);
      if (row.audience === "branches" && (!units.length || units.some(unit=>!unit.active))) {
        throw fail(409,"Проверьте актуальность выбранных подразделений.");
      }
      db.prepare("UPDATE motivation_campaigns SET status='published',published_at=?,updated_at=?,revision=revision+1 WHERE id=?").run(now,now,id);
    } else {
      if (row.status === "archived") throw fail(409,"Акция уже в архиве.");
      db.prepare("UPDATE motivation_campaigns SET status='archived',archived_at=?,updated_at=?,revision=revision+1 WHERE id=?").run(now,now,id);
    }
    const updated = dto(getAdminRow(db,id),now,true);
    audit(db,actor,id,action === "publish" ? "published" : "archived",dto(row,now,true),updated,now);
    return updated;
  });
}

const employeeCampaigns = `${campaignLineage}
SELECT c.*,r.acknowledged_at FROM motivation_campaigns c
LEFT JOIN motivation_campaign_receipts r ON r.campaign_id=c.id AND r.employee_id=?
WHERE c.status='published' AND c.starts_at<=? AND ${campaignAudience}`;

export function campaignDashboardCards(db, employeeId, now) {
  return db.prepare(`${employeeCampaigns} AND c.ends_at>?
    ORDER BY (c.requires_ack=1 AND r.acknowledged_at IS NULL) DESC,c.ends_at,c.id LIMIT 4`).all(employeeId,employeeId,now,now)
    .map(row=>({ id:row.id,title:row.title,description:row.summary,occurredAt:row.starts_at,expiresAt:row.ends_at,
      dueAt:row.ends_at,requiresAck:Boolean(row.requires_ack && !row.acknowledged_at) }));
}

function acknowledge(db, employee, id, now) {
  return transaction(db,()=>{
    if (!motivationEnabled(db)) throw fail(404,"Акция недоступна.");
    const row = db.prepare(`${employeeCampaigns} AND c.id=?`).get(employee.id,employee.id,now,id);
    if (!row) throw fail(404,"Акция недоступна.");
    if (row.acknowledged_at) return { acknowledgedAt:row.acknowledged_at };
    if (!row.requires_ack || row.ends_at <= now) throw fail(409,"Подтверждение для этой акции недоступно.");
    db.prepare(`INSERT INTO motivation_campaign_receipts(campaign_id,employee_id,employee_name,employee_number,organization_name,acknowledged_at)
      VALUES(?,?,?,?,?,?)`).run(id,employee.id,employee.fullName,employee.employeeNumber,employee.orgUnitName,now);
    return { acknowledgedAt:now };
  });
}

export async function handleCampaigns({ db, req, res, url, json, readJson, recheck, openReader }) {
  const admin = url.pathname.startsWith(management);
  const endpoint = admin ? management : staff;
  const checkAccess = () => {
    const actor = recheck();
    if (!actor) throw fail(401,"Войдите в портал.");
    if (admin ? !hasPermission(actor.employee,"motivation.campaigns",{global:true}) : !motivationEnabled(db)) {
      throw fail(admin ? 403 : 404,admin ? "Недостаточно прав для управления акциями." : "Модуль мотивации отключён.");
    }
    return actor.employee;
  };
  const employee = checkAccess();
  const now = nowIso();
  const offset = Number(url.searchParams.get("offset") || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw fail(400,"Некорректная страница.");
  const paged = rows => ({ next:rows.length > pageSize ? offset + pageSize : null, previous:offset > 0 ? Math.max(0,offset - pageSize) : null });
  const match = /^\/([0-9a-f-]{36})(?:\/(publish|archive|receipts|awards|acknowledge))?$/.exec(url.pathname.slice(endpoint.length));
  const id = match?.[1], action = match?.[2];

  if (url.pathname === endpoint && req.method === "GET") {
    if (admin) {
      const query = (url.searchParams.get("q") || "").trim().slice(0, 140).toLocaleLowerCase("ru");
      const rows = db.prepare(`${adminSelect} WHERE (?='' OR instr(report_fold(c.title),?)>0)
        ORDER BY c.updated_at DESC,c.id LIMIT ? OFFSET ?`).all(query, query, pageSize+1, offset);
      const units = db.prepare("SELECT id,name,unit_type,parent_id FROM org_units WHERE active=1 ORDER BY name,id").all();
      return json(res,200,{ campaigns:rows.slice(0,pageSize).map(row=>dto(row,now,true)),units,...paged(rows) });
    }
    const ended = url.searchParams.get("period") === "ended";
    const rows = db.prepare(`${employeeCampaigns} AND c.ends_at${ended ? "<=" : ">"}?
      ORDER BY ${ended ? "c.ends_at DESC" : "(c.requires_ack=1 AND r.acknowledged_at IS NULL) DESC,c.ends_at"},c.id LIMIT ? OFFSET ?`)
      .all(employee.id,employee.id,now,now,pageSize+1,offset);
    return json(res,200,{ campaigns:rows.slice(0,pageSize).map(row=>dto(row,now)),...paged(rows) });
  }
  if (id && admin && !action && req.method === "GET") {
    return json(res, 200, { campaign: dto(getAdminRow(db, id), now, true) });
  }
  if (id && !admin && !action && req.method === "GET") {
    const row = db.prepare(`${employeeCampaigns} AND c.id=?`).get(employee.id,employee.id,now,id);
    if (!row) throw fail(404,"Акция недоступна.");
    return json(res,200,{ campaign:dto(row,now,false,true) });
  }
  if (id && admin && action === "receipts" && req.method === "GET") {
    const row = getAdminRow(db,id);
    const numbers = campaignNumbers(db,row.audience,JSON.parse(row.units_json).map(unit=>unit.id),id);
    const rows = db.prepare(`SELECT employee_id,employee_name,organization_name,acknowledged_at
      FROM motivation_campaign_receipts WHERE campaign_id=? ORDER BY acknowledged_at DESC,employee_id LIMIT ? OFFSET ?`).all(id,pageSize+1,offset);
    return json(res,200,{ numbers,receipts:rows.slice(0,pageSize),...paged(rows) });
  }
  if (id && admin && action === "awards" && req.method === "GET") {
    getAdminRow(db,id);
    return await respondCampaignAwards({db,openReader,res,json,url,campaignId:id,offset});
  }
  if (!admin && id && action === "acknowledge" && req.method === "POST") {
    const result = acknowledge(db,employee,id,now);
    return json(res,200,result);
  }
  if (admin && req.method === "POST" && url.pathname === `${management}/preview`) {
    const body = await readJson(req,32*1024);
    checkAccess();
    const data = config(db,body);
    return json(res,200,{ startsAt:data.startsAt,endsAt:data.endsAt,numbers:campaignNumbers(db,data.audience,data.unitIds) });
  }
  if (admin && (req.method === "POST" && url.pathname === management || req.method === "PUT" && id && !action)) {
    const body = await readJson(req,32*1024);
    return json(res,id ? 200 : 201,{ campaign:saveDraft(db,checkAccess(),id,body,nowIso()) });
  }
  if (admin && id && req.method === "POST" && (action === "publish" || action === "archive")) {
    const body = await readJson(req,4096);
    return json(res,200,{ campaign:changeStatus(db,checkAccess(),id,action,body?.revision,nowIso()) });
  }
  throw fail(404,"Действие с акциями не найдено.");
}

export function runCampaignNotifications(db, { now = nowIso(), onError = () => {} } = {}) {
  if (!motivationEnabled(db)) return;
  const due = db.prepare(`SELECT id FROM motivation_campaigns WHERE status='published' AND notify=1 AND notified_at IS NULL
    AND starts_at<=? AND ends_at>? ORDER BY starts_at,id LIMIT 20`).all(now,now);
  for (const {id} of due) {
    try {
      transaction(db,()=>{
        if (!motivationEnabled(db)) return;
        const campaign = db.prepare(`SELECT audience,notify FROM motivation_campaigns WHERE id=? AND status='published' AND notify=1
          AND notified_at IS NULL AND starts_at<=? AND ends_at>?`).get(id,now,now);
        if (!campaign) return;
        const recipients = db.prepare(`WITH RECURSIVE branch(id) AS (
          SELECT u.id FROM motivation_campaign_units cu JOIN org_units u ON u.id=cu.unit_id
            WHERE cu.campaign_id=? AND u.active=1
          UNION SELECT u.id FROM org_units u JOIN branch b ON u.parent_id=b.id WHERE u.active=1
        ) SELECT e.id FROM employees e JOIN accounts a ON a.employee_id=e.id AND a.status='active'
          WHERE e.employment_status='active' AND (?='company' OR e.org_unit_id IN (SELECT id FROM branch))`).all(id,campaign.audience);
        for (const employee of recipients) publishPortalNotification(db,{ employeeId:employee.id,category:"campaign",source:id,
          title:"Новая акция RubyMarket",body:"Условия и сроки доступны в разделе «Мотивация → Акции».",
          view:"motivation-campaign",campaignId:id,now });
        db.prepare("UPDATE motivation_campaigns SET notified_at=? WHERE id=?").run(now,id);
      });
    } catch (error) { onError(id,error); }
  }
}
