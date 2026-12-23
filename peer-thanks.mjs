import { randomUUID } from "node:crypto";
import { findPointTransferRecipient, pointTransfersAvailable, quotePointTransfer, recordPointTransfer, searchActiveColleagues } from "./point-transfers.mjs";
import { formatCompanyMinute } from "./company-calendar.mjs";
import { publishPortalNotification } from "./notification-api.mjs";

const base = "/api/portal/thanks";
const manage = "/api/portal/manage/thanks";
const key = "social.peer_thanks";
const defaults = { enabled:true, teamEnabled:true, maxPerDay:10, revision:0 };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const pageSize = 20;
const failure = (status,message) => Object.assign(new Error(message),{status});
const today = now => formatCompanyMinute(now).slice(0,10);
const iso = () => new Date().toISOString();

function settings(db) {
  const row=db.prepare("SELECT setting_value FROM portal_settings WHERE setting_key=?").get(key);
  return row ? JSON.parse(row.setting_value) : defaults;
}

function transaction(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function audit(db,actor,action,type,id,details,now) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(randomUUID(),actor.id,actor.employeeNumber,action,type,id,JSON.stringify(details),now);
}

function sameOrg(db,senderId,recipientId) {
  return db.prepare(`SELECT u.id FROM employees a JOIN employees b ON b.org_unit_id=a.org_unit_id
    JOIN org_units u ON u.id=a.org_unit_id AND u.active=1
    WHERE a.id=? AND b.id=? AND a.employment_status='active' AND b.employment_status='active'`).get(senderId,recipientId)?.id ?? null;
}

function checkAvailable(db,sender,recipient,visibility,policy,day) {
  if (!policy.enabled) throw failure(403,"Отправка благодарностей приостановлена.");
  if (sender.id===recipient.id) throw failure(400,"Выберите другого сотрудника.");
  const org=visibility==="unit" ? sameOrg(db,sender.id,recipient.id) : null;
  if (visibility==="unit" && (!org || !policy.teamEnabled)) throw failure(403,"Публикация для этой команды недоступна. Выберите личную благодарность.");
  const used=db.prepare("SELECT count(*) AS total FROM peer_thanks WHERE sender_id=? AND local_day=?").get(sender.id,day).total;
  if (used>=policy.maxPerDay) throw failure(409,"Лимит благодарностей на сегодня исчерпан.");
  return org;
}

function preview(db,auth,body) {
  const employeeNumber=typeof body?.employeeNumber==="string" ? body.employeeNumber.trim() : "";
  const recipientId=typeof body?.recipientId==="string" ? body.recipientId.trim() : "";
  const message=typeof body?.message==="string" ? body.message.trim() : "";
  const visibility=body?.visibility ?? "private", points=body?.points ?? 0;
  if (!(recipientId || employeeNumber) || recipientId.length>180 || employeeNumber.length>140 || recipientId && employeeNumber || !message || message.length>500 ||
      !["private","unit"].includes(visibility) || !Number.isSafeInteger(points) || points<0) {
    throw failure(400,"Укажите получателя, текст до 500 символов и целое количество баллов.");
  }
  return transaction(db,()=>{
    const policy=settings(db);
    if (!policy.enabled) throw failure(403,"Отправка благодарностей приостановлена.");
    const sender=auth.employee, now=iso();
    const recipient=findPointTransferRecipient(db,recipientId || employeeNumber,Boolean(recipientId));
    if (!recipient) throw failure(404,"Коллега недоступен. Повторите поиск.");
    const org=checkAvailable(db,sender,recipient,visibility,policy,today(now));
    const quote=points ? quotePointTransfer(db,sender.id,points,now) : null;
    const id=randomUUID();
    const expiresAt=new Date(Date.parse(now)+5*60_000).toISOString();
    db.prepare(`INSERT INTO peer_thanks_previews(sender_id,id,session_hash,recipient_id,recipient_json,message,visibility,org_unit_id,points,point_revision,policy_revision,expires_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(sender_id) DO UPDATE SET id=excluded.id,session_hash=excluded.session_hash,
      recipient_id=excluded.recipient_id,recipient_json=excluded.recipient_json,message=excluded.message,visibility=excluded.visibility,
      org_unit_id=excluded.org_unit_id,points=excluded.points,point_revision=excluded.point_revision,policy_revision=excluded.policy_revision,expires_at=excluded.expires_at`)
      .run(sender.id,id,auth.session.tokenHash,recipient.id,JSON.stringify(recipient),message,visibility,org,points,quote?.revision ?? null,policy.revision,expiresAt);
    return { id,name:recipient.name,department:recipient.department,position:recipient.position,...(employeeNumber && {number:recipient.number}),
      message,visibility,points,balanceAfter:quote?.balance ?? null,expiresAt };
  });
}

function confirm(db,auth,id) {
  if (typeof id!=="string" || !uuid.test(id)) throw failure(400,"Сначала проверьте благодарность.");
  return transaction(db,()=>{
    const sender=auth.employee, now=iso(), day=today(now);
    const existing=db.prepare("SELECT id,transfer_id AS transferId FROM peer_thanks WHERE id=? AND sender_id=?").get(id,sender.id);
    if (existing) {
      const balance = existing.transferId ? db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(sender.id)?.balance : null;
      return { ...existing,balance,replay:true };
    }
    const row=db.prepare("SELECT * FROM peer_thanks_previews WHERE id=? AND sender_id=? AND session_hash=? AND expires_at>?")
      .get(id,sender.id,auth.session.tokenHash,now);
    const policy=settings(db);
    if (!row || row.policy_revision!==policy.revision) throw failure(409,"Подтверждение устарело. Проверьте благодарность ещё раз.");
    const recipient=findPointTransferRecipient(db,row.recipient_id,true);
    if (!recipient || JSON.stringify(recipient)!==row.recipient_json) throw failure(409,"Данные получателя изменились. Проверьте благодарность ещё раз.");
    const org=checkAvailable(db,sender,recipient,row.visibility,policy,day);
    if (org!==row.org_unit_id) throw failure(409,"Подразделение изменилось. Проверьте благодарность ещё раз.");
    const transferId=row.points ? randomUUID() : null;
    const transfer = transferId ? recordPointTransfer(db,{ id:transferId,sender,recipient,points:row.points,now,
      expectedRevision:row.point_revision,notify:false }) : null;
    db.prepare(`INSERT INTO peer_thanks(id,sender_id,recipient_id,sender_name,recipient_name,message,visibility,org_unit_id,transfer_id,created_at,local_day)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id,sender.id,recipient.id,sender.fullName,recipient.name,row.message,row.visibility,org,transferId,now,day);
    db.prepare("DELETE FROM peer_thanks_previews WHERE id=?").run(id);
    publishPortalNotification(db,{ employeeId:recipient.id,category:"peer_thanks",source:id,title:"Вам сказали спасибо",
      body:`${sender.fullName} отправил(а) вам благодарность.`,view:"thanks",now });
    audit(db,sender,"social.thanks.sent","peer_thanks",id,{recipientId:recipient.id,visibility:row.visibility,transferId},now);
    return { id,transferId,balance:transfer?.balance ?? null,replay:false };
  });
}

function feed(db,employee,url,mode) {
  const args={}, admin=mode==="admin", team=mode==="team";
  let where="1=1";
  if (!admin) args.me=employee.id;
  if (team) where=`x.visibility='unit' AND x.hidden_at IS NULL AND x.org_unit_id IN (
    SELECT e.org_unit_id FROM employees e JOIN org_units u ON u.id=e.org_unit_id WHERE e.id=:me AND u.active=1)
    AND a.employment_status='active' AND b.employment_status='active' AND a.org_unit_id=x.org_unit_id AND b.org_unit_id=x.org_unit_id
    AND EXISTS (SELECT 1 FROM accounts WHERE employee_id=a.id AND status='active')
    AND EXISTS (SELECT 1 FROM accounts WHERE employee_id=b.id AND status='active')`;
  if (mode==="mine") where="(x.sender_id=:me OR x.recipient_id=:me)";
  if (admin) {
    const search=(url.searchParams.get("q") || "").trim().slice(0,140).toLocaleLowerCase("ru-RU");
    if (search) {
      args.search=search;
      where=`(instr(report_fold(x.sender_name),:search)>0 OR instr(report_fold(x.recipient_name),:search)>0
        OR instr(report_fold(x.sender_id),:search)>0 OR instr(report_fold(x.recipient_id),:search)>0
        OR instr(COALESCE(x.transfer_id,''),:search)>0)`;
    }
  }
  const before=url.searchParams.get("before");
  const total = !before && !admin ? db.prepare(`SELECT count(*) AS total FROM peer_thanks x
    JOIN employees a ON a.id=x.sender_id JOIN employees b ON b.id=x.recipient_id WHERE ${where}`).get(args).total : undefined;
  if (before) {
    if (!uuid.test(before)) throw failure(400,"Некорректная страница.");
    const cursor=db.prepare(`SELECT x.created_at AS date FROM peer_thanks x
      JOIN employees a ON a.id=x.sender_id JOIN employees b ON b.id=x.recipient_id WHERE x.id=:id AND (${where})`).get({...args,id:before});
    if (!cursor) throw failure(404,"Эта страница больше недоступна.");
    Object.assign(args,{date:cursor.date,cursor:before});
    where=`(${where}) AND (x.created_at,x.id)<(:date,:cursor)`;
  }
  const fields=team ? "" : `,x.visibility,x.hidden_at AS hiddenAt,x.transfer_id AS transferId,
    ${admin ? "x.hidden_reason AS hiddenReason" : "t.points AS points"}`;
  const message=admin ? "CASE WHEN x.visibility='unit' THEN x.message END AS message" : "x.message";
  const items=db.prepare(`SELECT x.id,x.sender_name AS sender,x.recipient_name AS recipient,${message},x.created_at AS createdAt${fields}
    FROM peer_thanks x JOIN employees a ON a.id=x.sender_id JOIN employees b ON b.id=x.recipient_id
    ${mode==="mine" ? "LEFT JOIN point_transfers t ON t.id=x.transfer_id" : ""} WHERE ${where}
    ORDER BY x.created_at DESC,x.id DESC LIMIT ${pageSize+1}`).all(args);
  return { items:items.slice(0,pageSize),next:items.length>pageSize ? items[pageSize-1].id : null,total };
}

function changeVisibility(db,employee,id,hideReason=null) {
  return transaction(db,()=>{
    const now=iso();
    const change=hideReason===null
      ? db.prepare("UPDATE peer_thanks SET visibility='private' WHERE id=? AND visibility='unit' AND (sender_id=? OR recipient_id=?)").run(id,employee.id,employee.id)
      : db.prepare("UPDATE peer_thanks SET hidden_at=?,hidden_by=?,hidden_reason=? WHERE id=? AND visibility='unit' AND hidden_at IS NULL")
        .run(now,employee.id,hideReason,id);
    if (!change.changes) throw failure(404,"Публикация недоступна.");
    audit(db,employee,hideReason===null ? "social.thanks.private" : "social.thanks.hidden","peer_thanks",id,{reason:hideReason},now);
    return { updated:true };
  });
}

export async function handlePeerThanks({ db,req,res,url,json,readJson,recheck }) {
  const path=url.pathname;
  const administrator=path.startsWith(manage);
  function access() {
    const auth=recheck();
    if (!auth) throw failure(401,"Войдите в портал.");
    if (administrator && !auth.employee.roles.some(role=>role.code==="portal_admin")) throw failure(403,"Требуются права администратора портала.");
    return auth;
  }
  const actor=access(), policy=settings(db);
  if (path===base && req.method==="GET") {
    const mode=url.searchParams.get("view")==="mine" ? "mine" : "team";
    const page=mode==="team" && !policy.teamEnabled ? {items:[],next:null} : feed(db,actor.employee,url,mode);
    return json(res,200,{ ...page,enabled:policy.enabled,teamEnabled:policy.teamEnabled,transferEnabled:pointTransfersAvailable(db),maxPerDay:policy.maxPerDay });
  }
  if (path===`${base}/colleagues` && req.method==="GET") {
    const items = policy.enabled ? searchActiveColleagues(db, actor.employee.id, url.searchParams.get("q")) : [];
    return json(res,200,{items});
  }
  if ([`${base}/preview`,`${base}/confirm`].includes(path) && req.method==="POST") {
    const body=await readJson(req,8192);
    return json(res,200,path.endsWith("/preview") ? preview(db,access(),body) : confirm(db,access(),body?.id));
  }
  if (path===manage && req.method==="GET") return json(res,200,{...feed(db,actor.employee,url,"admin"),settings:policy});
  if (path===`${manage}/settings` && req.method==="PUT") {
    const body=await readJson(req,4096), employee=access().employee;
    const {enabled,teamEnabled,maxPerDay,revision}=body ?? {};
    if (typeof enabled!=="boolean" || typeof teamEnabled!=="boolean" || !Number.isInteger(maxPerDay) || maxPerDay<1 || maxPerDay>100) {
      throw failure(400,"Укажите видимость и лимит от 1 до 100 благодарностей в день.");
    }
    const saved=transaction(db,()=>{
      if (settings(db).revision!==revision) throw failure(409,"Настройки изменились. Обновите страницу.");
      const result={enabled,teamEnabled,maxPerDay,revision:revision+1}, now=iso();
      db.prepare(`INSERT INTO portal_settings(setting_key,setting_value,updated_at) VALUES(?,?,?)
        ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at`).run(key,JSON.stringify(result),now);
      db.prepare("DELETE FROM peer_thanks_previews").run();
      audit(db,employee,"social.thanks.settings_changed","module",key,result,now);
      return result;
    });
    return json(res,200,{settings:saved});
  }
  const [,id,action]=path.match(/\/([0-9a-f-]{36})\/(privatize|hide)$/) || [];
  if (req.method==="POST" && uuid.test(id ?? "") && path===`${action==="hide" ? manage : base}/${id}/${action}`) {
    const body=await readJson(req,4096);
    const reason=typeof body?.reason==="string" ? body.reason.trim() : "";
    if (action==="hide" && (!reason || reason.length>400)) throw failure(400,"Укажите причину скрытия до 400 символов.");
    return json(res,200,changeVisibility(db,access().employee,id,action==="hide" ? reason : null));
  }
  throw failure(404,"Действие не найдено.");
}
