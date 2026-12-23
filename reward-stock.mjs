import { randomUUID } from "node:crypto";

const fail = (status, message) => Object.assign(new Error(message), { status });
const pageSize = 30;
const maxQuantity = 1_000_000;

// The caller runs this in the same transaction as the order, auction or catalog change.
export function moveRewardStock(db, { rewardId, operation, quantityDelta = 0, reservedDelta = 0, referenceId = null,
  actorId = null, reason = null, requestKey = null, now }) {
  const stock = db.prepare(`UPDATE reward_inventory
    SET quantity_available=quantity_available+:quantityDelta, quantity_reserved=quantity_reserved+:reservedDelta, updated_at=:now
    WHERE reward_id=:rewardId AND quantity_reserved+:reservedDelta >= 0
      AND quantity_available+:quantityDelta >= quantity_reserved+:reservedDelta
      AND (:quantityDelta <= 0 OR quantity_available+:quantityDelta <= :maxQuantity)
    RETURNING quantity_available AS quantity_after, quantity_reserved AS reserved_after`)
    .get({ rewardId, quantityDelta, reservedDelta, now, maxQuantity });
  if (!stock) {
    if (operation === "write_off") throw fail(409, "Можно списать только свободный остаток без резерва.");
    if (operation === "receipt") throw fail(409, "Общий остаток не может превышать 1 000 000 единиц.");
    if (reservedDelta > 0) throw fail(409, "Все экземпляры этой награды уже зарезервированы.");
    throw fail(409, "Проверьте остаток и резерв награды.");
  }
  db.prepare(`INSERT INTO reward_stock_movements(reward_id,operation,quantity_delta,reserved_delta,quantity_after,reserved_after,
    reference_id,actor_employee_id,reason,occurred_at,request_key) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    .run(rewardId,operation,quantityDelta,reservedDelta,stock.quantity_after,stock.reserved_after,referenceId,actorId,reason,now,requestKey);
  return stock;
}

export function adjustRewardStock(db, rewardId, body, actor) {
  const { operation, quantity, requestKey } = body ?? {};
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!["receipt","write_off"].includes(operation) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > maxQuantity ||
      !reason || reason.length > 300 || typeof requestKey !== "string" || !/^[\w-]{16,80}$/.test(requestKey)) {
    throw fail(400, "Укажите операцию, целое количество и причину длиной до 300 символов.");
  }
  const quantityDelta = operation === "receipt" ? quantity : -quantity;
  const now = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    const previous = db.prepare(`SELECT operation,quantity_delta,reason,actor_employee_id,quantity_after,reserved_after
      FROM reward_stock_movements WHERE reward_id=? AND request_key=?`).get(rewardId, requestKey);
    if (previous) {
      if (previous.operation !== operation || previous.quantity_delta !== quantityDelta || previous.reason !== reason ||
          previous.actor_employee_id !== actor.id) throw fail(409, "Этот номер уже использован для другой операции.");
      db.exec("COMMIT");
      return { replay: true, quantity_after: previous.quantity_after, reserved_after: previous.reserved_after };
    }
    if (!db.prepare("SELECT 1 FROM rewards WHERE id=?").get(rewardId)) throw fail(404, "Награда не найдена.");
    db.prepare(`INSERT INTO reward_inventory(reward_id,quantity_available,quantity_reserved,updated_at)
      VALUES(?,0,0,?) ON CONFLICT(reward_id) DO NOTHING`).run(rewardId,now);
    const result = moveRewardStock(db, { rewardId, operation, quantityDelta, actorId:actor.id, reason, requestKey, now });
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,reason,occurred_at)
      VALUES(?,?,?,?,'reward',?,?,?,?)`).run(randomUUID(),actor.id,actor.employeeNumber,`motivation.stock.${operation}`,rewardId,
      JSON.stringify({ quantityDelta, ...result }),reason,now);
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

export function listRewardStockMovements(db, rewardId, before) {
  if (before !== null && (!/^[1-9]\d{0,15}$/.test(before) || !Number.isSafeInteger(Number(before)))) {
    throw fail(400, "Проверьте номер страницы журнала.");
  }
  const stock = db.prepare(`SELECT r.title,COALESCE(i.quantity_available,0) AS quantity,
    COALESCE(i.quantity_reserved,0) AS reserved FROM rewards r LEFT JOIN reward_inventory i ON i.reward_id=r.id WHERE r.id=?`).get(rewardId);
  if (!stock) throw fail(404, "Награда не найдена.");
  const rows = db.prepare(`SELECT m.id,m.operation,m.quantity_delta,m.reserved_delta,m.quantity_after,m.reserved_after,
    m.reference_id,m.reason,m.occurred_at,e.full_name AS actor FROM reward_stock_movements m
    LEFT JOIN employees e ON e.id=m.actor_employee_id WHERE m.reward_id=? ${before === null ? "" : "AND m.id<?"}
    ORDER BY m.id DESC LIMIT ?`).all(rewardId,...(before === null ? [] : [Number(before)]),pageSize+1);
  return { stock, movements: rows.slice(0,pageSize), next: rows.length > pageSize ? rows[pageSize-1].id : null };
}
