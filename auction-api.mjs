import { randomUUID } from "node:crypto";
import { motivationEnabled } from "./motivation-api.mjs";
import { formatCompanyMinute, parseCompanyMinute } from "./company-calendar.mjs";
import { publishPortalNotification } from "./notification-api.mjs";
import { moveRewardStock } from "./reward-stock.mjs";

import { hasPermission } from "./portal-permissions.mjs";

const adminRoute = "/api/admin/motivation/auctions";
const employeeRoute = "/api/motivation/auctions";
const MAX_BID = 100_000_000;
const PAGE_SIZE = 30;
const error = (status, message) => Object.assign(new Error(message), { status });
const timestamp = () => new Date().toISOString();

const auctionSelect = `SELECT a.*,t.title,t.opening_bid,t.revision,t.leader_bid_id,t.redemption_id,t.closed_reason,
  COALESCE(t.reward_title_snapshot,r.title) AS reward_title,t.reward_terms_snapshot,t.reward_kind_snapshot,
  b.employee_id AS leader_employee_id,b.points_amount AS leading_amount,e.full_name AS leader_name,
  rr.status AS redemption_status FROM auctions a JOIN auction_terms t ON t.auction_id=a.id JOIN rewards r ON r.id=a.reward_id
  LEFT JOIN auction_bids b ON b.id=t.leader_bid_id LEFT JOIN employees e ON e.id=b.employee_id
  LEFT JOIN reward_redemptions rr ON rr.id=t.redemption_id`;

function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (failure) { db.exec("ROLLBACK"); throw failure; }
}

function audit(db, actor, action, id, details, now) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,?,'auction',?,?,?)`).run(randomUUID(), actor?.id || null, actor?.employeeNumber || "system", action, id, JSON.stringify(details), now);
}

function getAuction(db, id) {
  const row = db.prepare(`${auctionSelect} WHERE a.id=?`).get(id);
  if (!row) throw error(404, "Аукцион не найден.");
  return row;
}

function minimumBid(auction) {
  return auction.leading_amount == null ? auction.opening_bid : auction.leading_amount + auction.minimum_step;
}

function auctionView(row, now, employeeId, admin = false) {
  const phase = row.status !== "active" ? row.status : row.ends_at <= now ? "settling" : row.starts_at > now ? "scheduled" : "open";
  return { id: row.id, title: row.title, rewardTitle: row.reward_title, status: row.status, phase,
    startsAt: row.starts_at, endsAt: row.ends_at, closedAt: row.closed_at, openingBid: row.opening_bid, minimumStep: row.minimum_step,
    leadingAmount: row.leading_amount, minimumBid: minimumBid(row), ownHighest: row.own_highest,
    isLeader: Boolean(employeeId && phase === "open" && row.leader_employee_id === employeeId), won: Boolean(employeeId && row.winner_employee_id === employeeId),
    redemptionStatus: admin || (employeeId && row.winner_employee_id === employeeId) ? row.redemption_status : null,
    ...(admin && { rewardId: row.reward_id, revision: row.revision, leaderName: row.leader_name, closedReason: row.closed_reason,
      redemptionId: row.redemption_id, startsLocal: formatCompanyMinute(row.starts_at), endsLocal: formatCompanyMinute(row.ends_at) }),
  };
}

function termsFromInput(db, body, now) {
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const rewardId = typeof body?.rewardId === "string" ? body.rewardId : "";
  const openingBid = body?.openingBid;
  const minimumStep = body?.minimumStep;
  if (!title || title.length > 120 || ![openingBid, minimumStep].every(value => Number.isSafeInteger(value) && value >= 1 && value <= MAX_BID)) {
    throw error(400, "Укажите название, стартовую ставку и шаг от 1 до 100 000 000 баллов.");
  }
  if (!rewardId || rewardId.length > 140 || !db.prepare("SELECT 1 FROM rewards WHERE id=? AND active=1").get(rewardId)) {
    throw error(400, "Выберите активную награду из каталога.");
  }
  const startsAt = parseCompanyMinute(body.startsLocal);
  const endsAt = parseCompanyMinute(body.endsLocal);
  if (!startsAt || !endsAt) throw error(400, "Укажите корректные дату и время начала и окончания.");
  if (startsAt >= endsAt || endsAt <= now) throw error(400, "Окончание должно быть позже начала и текущего времени.");
  return { title, rewardId, openingBid, minimumStep, startsAt, endsAt };
}

function saveDraft(db, actor, row, body, now) {
  if (row && (row.status !== "draft" || row.revision !== body?.revision)) throw error(409, "Черновик изменился. Обновите список аукционов.");
  const terms = termsFromInput(db, body, now);
  const { title, rewardId, openingBid, minimumStep, startsAt, endsAt } = terms;
  const id = row?.id || randomUUID();
  if (row) {
    db.prepare("UPDATE auctions SET reward_id=?,starts_at=?,ends_at=?,minimum_step=? WHERE id=?").run(rewardId, startsAt, endsAt, minimumStep, id);
    db.prepare("UPDATE auction_terms SET title=?,opening_bid=?,revision=revision+1 WHERE auction_id=?").run(title, openingBid, id);
  } else {
    db.prepare("INSERT INTO auctions(id,reward_id,starts_at,ends_at,minimum_step,created_by) VALUES(?,?,?,?,?,?)")
      .run(id, rewardId, startsAt, endsAt, minimumStep, actor.id);
    db.prepare("INSERT INTO auction_terms(auction_id,title,opening_bid) VALUES(?,?,?)").run(id, title, openingBid);
  }
  audit(db, actor, row ? "auction.draft_updated" : "auction.draft_created", id, terms, now);
  return getAuction(db, id);
}

function publishAuction(db, actor, row, now) {
  if (row.status !== "draft" || row.ends_at <= now) throw error(409, "Проверьте даты и состояние черновика.");
  if (!motivationEnabled(db)) throw error(409, "Включите блок мотивации перед публикацией аукциона.");
  const reward = db.prepare("SELECT title,fulfillment_terms,fulfillment_kind FROM rewards WHERE id=? AND active=1").get(row.reward_id);
  if (!reward) throw error(409, "Награда больше не активна.");
  moveRewardStock(db,{rewardId:row.reward_id,operation:"auction_reserved",reservedDelta:1,referenceId:row.id,actorId:actor.id,now});
  db.prepare("UPDATE auctions SET status='active' WHERE id=?").run(row.id);
  db.prepare("UPDATE auction_terms SET revision=revision+1,reward_title_snapshot=?,reward_terms_snapshot=?,reward_kind_snapshot=? WHERE auction_id=?")
    .run(reward.title, reward.fulfillment_terms, reward.fulfillment_kind, row.id);
  audit(db, actor, "auction.published", row.id, { rewardId: row.reward_id, startsAt: row.starts_at, endsAt: row.ends_at }, now);
}

function movePoints(db, { employeeId, delta, auction, bidId, operation, now, actorId = null }) {
  if (delta > 0) {
    db.prepare(`INSERT INTO point_wallets(employee_id,balance,updated_at) VALUES(?,?,?)
      ON CONFLICT(employee_id) DO UPDATE SET balance=balance+excluded.balance,updated_at=excluded.updated_at`).run(employeeId, delta, now);
  } else {
    const changed = db.prepare("UPDATE point_wallets SET balance=balance+?,updated_at=? WHERE employee_id=? AND balance>=?")
      .run(delta, now, employeeId, -delta);
    if (!changed.changes) throw error(409, "Недостаточно доступных баллов для ставки.");
  }
  const balance = db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(employeeId).balance;
  const label = delta > 0 ? "Возврат ставки" : "Резерв ставки";
  db.prepare(`INSERT INTO points_ledger(id,employee_id,delta,balance_after,event_type,source_event_id,description,occurred_at,created_by)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(randomUUID(), employeeId, delta, balance, `motivation.auction.${operation}`, `auction:${bidId}:${operation}`,
    `${label} · ${auction.title}`, now, actorId);
  return balance;
}

function releaseLead(db, row, now, actorId) {
  if (!row.leader_bid_id) return;
  movePoints(db, { employeeId: row.leader_employee_id, delta: row.leading_amount, auction: row, bidId: row.leader_bid_id,
    operation: "release", now, actorId });
}

function closeAuction(db, row, now, actor, cancelReason = null) {
  if (row.status === "closed" || row.status === "cancelled") {
    if (!cancelReason) return;
    throw error(409, "Аукцион уже завершён.");
  }
  if (!cancelReason && (row.status !== "active" || row.ends_at > now)) throw error(409, "Подвести итоги можно после окончания приёма ставок.");
  if (cancelReason && row.status === "active" && row.ends_at <= now) throw error(409, "Приём ставок закончился. Подведите итоги аукциона.");
  const employee = row.leader_employee_id && db.prepare("SELECT employment_status FROM employees WHERE id=?").get(row.leader_employee_id);
  const inactiveWinner = !cancelReason && row.leader_bid_id && employee?.employment_status !== "active";
  const cancelled = Boolean(cancelReason || inactiveWinner);
  const winner = !cancelled ? row.leader_employee_id : null;
  const redemptionId = winner ? randomUUID() : null;
  const closedReason = cancelReason || (inactiveWinner ? "Учётная запись лидера деактивирована." : null);
  if (winner) {
    const reserve = db.prepare("SELECT 1 FROM reward_inventory WHERE reward_id=? AND quantity_reserved>0 AND quantity_available>=quantity_reserved").get(row.reward_id);
    if (!reserve) throw error(409, "Резерв награды отсутствует. Проверьте остаток.");
    db.prepare(`INSERT INTO reward_redemptions(id,employee_id,reward_id,points_cost_snapshot,status,requested_at,note,title_snapshot,fulfillment_terms_snapshot,fulfillment_kind)
      VALUES(?,?,?,?,'requested',?,?,?,?,?)`).run(redemptionId, winner, row.reward_id, row.leading_amount, now, `Аукцион «${row.title}»`,
      row.reward_title, row.reward_terms_snapshot, row.reward_kind_snapshot ?? "standard");
    moveRewardStock(db,{rewardId:row.reward_id,operation:"auction_transferred",referenceId:redemptionId,actorId:actor?.id,now});
    if (motivationEnabled(db)) publishPortalNotification(db, { employeeId: winner, category: "auction", source: row.id,
      title: `Вы выиграли аукцион «${row.title}»`, body: "Заявка на выдачу награды уже создана.", view: "motivation", now });
  } else if (row.status === "active") {
    releaseLead(db, row, now, actor?.id ?? null);
    moveRewardStock(db,{rewardId:row.reward_id,operation:"auction_released",reservedDelta:-1,referenceId:row.id,actorId:actor?.id,now});
  }
  db.prepare("UPDATE auctions SET status=?,winner_employee_id=?,closed_at=? WHERE id=?")
    .run(cancelled ? "cancelled" : "closed", winner, now, row.id);
  db.prepare("UPDATE auction_terms SET redemption_id=?,closed_reason=?,revision=revision+1 WHERE auction_id=?")
    .run(redemptionId, closedReason, row.id);
  audit(db, actor, cancelled ? "auction.cancelled" : "auction.settled", row.id,
    { winner, redemptionId, amount: winner ? row.leading_amount : null, reason: closedReason }, now);
}

export function settleDueAuctions(db, reportError) {
  const now = timestamp();
  const due = db.prepare(`SELECT a.id FROM auctions a JOIN auction_terms t ON t.auction_id=a.id
    WHERE a.status='active' AND a.ends_at<=? ORDER BY a.ends_at,a.id LIMIT 50`).all(now);
  for (const { id } of due) {
    try { transaction(db, () => closeAuction(db, getAuction(db, id), now, null)); }
    catch (failure) { reportError(id, failure); }
  }
}

function placeBid(db, actor, row, body, now) {
  const amount = body?.amount;
  const key = body?.requestKey;
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BID || typeof key !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(key)) {
    throw error(400, "Укажите корректную сумму и номер операции.");
  }
  const existing = db.prepare("SELECT id,points_amount FROM auction_bids WHERE auction_id=? AND employee_id=? AND request_key=?").get(row.id, actor.id, key);
  if (existing) {
    if (existing.points_amount !== amount) throw error(409, "Этот номер использован для ставки с другой суммой.");
    return { bidId: existing.id, amount: existing.points_amount, replay: true };
  }
  if (!motivationEnabled(db)) throw error(404, "Раздел мотивации временно отключён.");
  if (row.status !== "active" || row.starts_at > now || row.ends_at <= now) throw error(409, "Аукцион сейчас не принимает ставки.");
  if (!db.prepare("SELECT 1 FROM employees WHERE id=? AND employment_status='active'").get(actor.id)) throw error(403, "Ставки доступны действующим сотрудникам.");
  if (row.leader_employee_id === actor.id) throw error(409, "Ваша ставка уже лидирует.");
  const minimum = minimumBid(row);
  if (minimum > MAX_BID) throw error(409, "Достигнут предельный размер ставки.");
  if (amount < minimum) throw error(409, `Минимальная ставка сейчас: ${minimum} баллов.`);
  const bidId = randomUUID();
  movePoints(db, { employeeId: actor.id, delta: -amount, auction: row, bidId, operation: "reserve", now, actorId: actor.id });
  releaseLead(db, row, now, actor.id);
  db.prepare("INSERT INTO auction_bids(id,auction_id,employee_id,points_amount,placed_at,request_key) VALUES(?,?,?,?,?,?)")
    .run(bidId, row.id, actor.id, amount, now, key);
  db.prepare("UPDATE auction_terms SET leader_bid_id=? WHERE auction_id=?").run(bidId, row.id);
  audit(db, actor, "auction.bid_accepted", row.id, { bidId, amount, previousBidId: row.leader_bid_id }, now);
  return { bidId, amount, replay: false };
}

function offsetFrom(url) {
  const offset = Number(url.searchParams.get("offset") || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw error(400, "Некорректная страница.");
  return offset;
}

function adminListing(db, url) {
  const offset = offsetFrom(url);
  const rows = db.prepare(`${auctionSelect} ORDER BY CASE a.status WHEN 'active' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END,
    a.ends_at DESC,a.id LIMIT ? OFFSET ?`).all(PAGE_SIZE + 1, offset);
  const rewards = db.prepare(`SELECT r.id,r.title,COALESCE(i.quantity_available-i.quantity_reserved,0) AS available FROM rewards r
    LEFT JOIN reward_inventory i ON i.reward_id=r.id WHERE r.active=1 ORDER BY r.title,r.id`).all();
  const now = timestamp();
  return { auctions: rows.slice(0, PAGE_SIZE).map(row => auctionView(row, now, null, true)), rewards, next: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null };
}

function employeeListing(db, employeeId, url) {
  const offset = offsetFrom(url);
  const rows = db.prepare(`WITH own AS (SELECT auction_id,max(points_amount) AS own_highest FROM auction_bids WHERE employee_id=? GROUP BY auction_id)
    SELECT pool.*,own.own_highest FROM (${auctionSelect}) pool LEFT JOIN own ON own.auction_id=pool.id
    WHERE pool.status='active' OR (pool.status IN ('closed','cancelled') AND own.own_highest IS NOT NULL)
    ORDER BY CASE pool.status WHEN 'active' THEN 0 ELSE 1 END,pool.ends_at DESC,pool.id LIMIT ? OFFSET ?`).all(employeeId, PAGE_SIZE + 1, offset);
  const now = timestamp();
  const balance = db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(employeeId)?.balance || 0;
  return { auctions: rows.slice(0, PAGE_SIZE).map(row => auctionView(row, now, employeeId)), balance, next: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null };
}

export async function handleAuctions({ db, auth, req, res, url, json, readJson }) {
  const actor = auth.employee;
  const pathname = url.pathname;
  const admin = pathname.startsWith(adminRoute);
  if (admin && !hasPermission(actor, "motivation.auctions", { global: true })) throw error(403, "Управление аукционами доступно администратору.");
  if (!admin && req.method === "GET" && !motivationEnabled(db)) throw error(404, "Раздел мотивации временно отключён.");
  if (req.method === "GET" && pathname === adminRoute) return json(res, 200, adminListing(db, url));
  if (req.method === "GET" && pathname === employeeRoute) return json(res, 200, employeeListing(db, actor.id, url));

  if (req.method === "POST" && pathname === adminRoute) {
    const body = await readJson(req, 8 * 1024);
    const now = timestamp();
    return json(res, 201, { auction: auctionView(transaction(db, () => saveDraft(db, actor, null, body, now)), now, null, true) });
  }

  const adminAction = pathname.match(/^\/api\/admin\/motivation\/auctions\/([0-9a-f-]{36})(?:\/(publish|cancel|settle|bids))?$/);
  if (adminAction?.[2] === "bids" && req.method === "GET") {
    getAuction(db, adminAction[1]);
    const offset = offsetFrom(url);
    const rows = db.prepare(`SELECT b.id,b.placed_at,b.points_amount,e.id AS employee_id,e.employee_number,e.full_name,b.id=t.leader_bid_id AS is_leader
      FROM auction_bids b JOIN auction_terms t ON t.auction_id=b.auction_id JOIN employees e ON e.id=b.employee_id
      WHERE b.auction_id=? ORDER BY b.placed_at DESC,b.rowid DESC LIMIT ? OFFSET ?`).all(adminAction[1], PAGE_SIZE + 1, offset);
    return json(res, 200, { bids: rows.slice(0, PAGE_SIZE), next: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null });
  }

  if (adminAction && (req.method === "PUT" && !adminAction[2] || req.method === "POST" && ["publish", "cancel", "settle"].includes(adminAction[2]))) {
    const body = await readJson(req, 8 * 1024);
    const result = transaction(db, () => {
      const row = getAuction(db, adminAction[1]);
      const now = timestamp();
      const action = adminAction[2];
      if (!action) return auctionView(saveDraft(db, actor, row, body, now), now, null, true);
      if ((action === "settle" && row.status === "closed") || (action === "cancel" && row.status === "cancelled")) return auctionView(row, now, null, true);
      if (body?.revision !== row.revision) throw error(409, "Аукцион изменился. Обновите список.");
      if (action === "publish") publishAuction(db, actor, row, now);
      else if (action === "settle") closeAuction(db, row, now, actor);
      else {
        const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
        if (!reason || reason.length > 500) throw error(400, "Укажите причину отмены аукциона.");
        closeAuction(db, row, now, actor, reason);
      }
      return auctionView(getAuction(db, row.id), now, null, true);
    });
    return json(res, 200, { auction: result });
  }

  const bid = pathname.match(/^\/api\/motivation\/auctions\/([0-9a-f-]{36})\/bids$/);
  if (bid && req.method === "POST") {
    const body = await readJson(req, 4 * 1024);
    const result = transaction(db, () => placeBid(db, actor, getAuction(db, bid[1]), body, timestamp()));
    return json(res, result.replay ? 200 : 201, result);
  }
  throw error(404, "Действие не найдено.");
}
