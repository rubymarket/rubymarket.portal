import { randomUUID } from "node:crypto";
import { publishPortalNotification } from "./notification-api.mjs";

const kinds = new Set(["badge","sticker","title","avatar"]);
const symbols = ["💎","⭐","🏆","🏅","🎯","⚡","🔥","🚀","👑","🌟","🎉","💡","🛡️","🦊","🐯","👋"];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const failure = (status, message) => Object.assign(new Error(message), { status });
const catalogQuery = `SELECT a.id,a.kind,a.current_version AS version,a.revision,a.active,v.name,v.description,v.symbol
  FROM digital_achievements a JOIN digital_achievement_versions v ON v.achievement_id=a.id AND v.version=a.current_version`;
const earnedQuery = `SELECT g.id,g.achievement_id AS achievementId,g.achievement_version AS version,g.earned_at AS earnedAt,
    g.rule_version AS ruleVersion,a.kind,v.name,v.description,v.symbol
  FROM employee_achievements g JOIN digital_achievements a ON a.id=g.achievement_id
    JOIN digital_achievement_versions v ON v.achievement_id=g.achievement_id AND v.version=g.achievement_version`;

export function availableAchievements(db) {
  return db.prepare(`${catalogQuery} WHERE a.active=1 ORDER BY v.name,a.id`).all();
}

export function resolveRuleAchievement(db, id, version, employeeId = null) {
  if (!id) return null;
  return db.prepare(`SELECT a.id,a.kind,v.name,v.symbol,v.version FROM digital_achievements a
    JOIN digital_achievement_versions v ON v.achievement_id=a.id AND v.version=COALESCE(?,a.current_version)
    WHERE a.id=? AND a.active=1
      AND NOT EXISTS(SELECT 1 FROM employee_achievements g WHERE g.employee_id=? AND g.achievement_id=a.id)`)
    .get(version ?? null, id, employeeId) ?? null;
}

export function grantAchievement(db, award, { eventId, employeeId, ruleId, ruleVersion, month, date }) {
  const id = randomUUID();
  db.prepare(`INSERT INTO employee_achievements(id,employee_id,achievement_id,achievement_version,event_id,rule_id,rule_version,calendar_month,earned_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(id, employeeId, award.id, award.version, eventId, ruleId, ruleVersion, month, date);
  publishPortalNotification(db, { employeeId, category: "achievement", source: id, title: "Вы получили цифровую награду",
    body: award.name, view: "profile", now: date });
}

export function eventAchievements(db, eventId) {
  return db.prepare(`${earnedQuery} WHERE g.event_id=? ORDER BY g.rowid`).all(eventId);
}

export function personalAchievements(db, employeeId) {
  return db.prepare(`${earnedQuery} WHERE g.employee_id=? ORDER BY g.earned_at DESC,g.id`).all(employeeId);
}

export function personalAchievement(db, employeeId, id, kind) {
  return typeof id === "string" && uuid.test(id)
    ? db.prepare(`${earnedQuery} WHERE g.employee_id=? AND g.id=? AND a.kind=?`).get(employeeId, id, kind) ?? null : null;
}

export function savedAchievement(db, employeeId, kind) {
  const saved = db.prepare("SELECT avatar_award_id,title_award_id FROM employee_achievement_preferences WHERE employee_id=?").get(employeeId);
  return personalAchievement(db, employeeId, kind === "title" ? saved?.title_award_id : saved?.avatar_award_id, kind);
}

export function selectAchievement(db, employeeId, kind, id) {
  const column = kind === "title" ? "title_award_id" : "avatar_award_id";
  db.prepare(`INSERT INTO employee_achievement_preferences(employee_id,${column}) VALUES(?,?)
    ON CONFLICT(employee_id) DO UPDATE SET ${column}=excluded.${column}`).run(employeeId, id);
}

function writeCatalogItem(db, actor, id, body) {
  const before = id ? db.prepare(`${catalogQuery} WHERE a.id=?`).get(id) : null;
  if (id && !before) throw failure(404, "Цифровая награда не найдена.");
  if (before && body?.revision !== before.revision) throw failure(409, "Карточка изменилась. Обновите раздел.");
  const { kind, active, symbol } = body ?? {};
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  if (!kinds.has(kind) || (before && before.kind !== kind) || typeof active !== "boolean" || !symbols.includes(symbol) ||
      !name || name.length > 100 || description.length > 400) {
    throw failure(400, "Проверьте тип, символ, название и описание награды.");
  }
  const key = before?.id ?? randomUUID();
  const now = new Date().toISOString();
  const changed = !before || before.name !== name || before.description !== description || before.symbol !== symbol;
  if (before && !changed && Boolean(before.active) === active) return before;
  const version = (before?.version ?? 0) + Number(changed);
  const revision = (before?.revision ?? 0) + 1;
  if (before) {
    db.prepare("UPDATE digital_achievements SET current_version=?,revision=?,active=? WHERE id=?")
      .run(version, revision, Number(active), key);
  } else {
    db.prepare("INSERT INTO digital_achievements(id,kind,current_version,revision,active,created_at) VALUES(?,?,?,?,?,?)")
      .run(key, kind, version, revision, Number(active), now);
  }
  if (changed) {
    db.prepare("INSERT INTO digital_achievement_versions(achievement_id,version,name,description,symbol,created_at) VALUES(?,?,?,?,?,?)")
      .run(key, version, name, description, symbol, now);
  }
  const award = db.prepare(`${catalogQuery} WHERE a.id=?`).get(key);
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,after_json,occurred_at)
    VALUES(?,?,?,'motivation.achievement.saved','digital_achievement',?,?,?,?)`)
    .run(randomUUID(), actor.id, actor.employeeNumber, key, before && JSON.stringify(before), JSON.stringify(award), now);
  return award;
}

export async function handleAchievementCatalog({ db, req, res, url, json, readJson, recheck, isAdmin }) {
  const check = () => {
    const auth = recheck();
    if (!auth) throw failure(401, "Войдите в портал.");
    if (!isAdmin(auth)) throw failure(403, "Требуются права администратора портала.");
    return auth.employee;
  };
  check();
  const base = "/api/admin/motivation/achievements";
  if (url.pathname === base && req.method === "GET") {
    return json(res, 200, { awards: db.prepare(`${catalogQuery} ORDER BY a.active DESC,v.name,a.id`).all(), symbols });
  }
  const key = url.pathname.slice(base.length + 1);
  if (url.pathname === base && req.method === "POST" || uuid.test(key) && req.method === "PUT") {
    const body = await readJson(req, 4096);
    const actor = check();
    db.exec("BEGIN IMMEDIATE");
    let award;
    try {
      award = writeCatalogItem(db, actor, key || null, body);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    return json(res, key ? 200 : 201, { award });
  }
  return json(res, 404, { error: "Действие не найдено." });
}
