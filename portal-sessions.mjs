import { randomBytes, randomUUID } from "node:crypto";

export const profileSessionsPath = "/api/portal/profile/sessions";
const idleMs = 60 * 60_000;
export const sessionIdleCutoff = now => new Date(now - idleMs).toISOString();

export function remainingSessionMs(lastSeenAt, expiresAt, now = Date.now()) {
  return Math.max(0, Math.min(Date.parse(lastSeenAt) + idleMs, Date.parse(expiresAt)) - now);
}

function clientLabel(agent) {
  const browser = [
    [/Edg(?:e|A|iOS)?\//i, "Edge"], [/OPR\/|OPiOS\//i, "Opera"],
    [/Firefox\/|FxiOS\//i, "Firefox"], [/Chrome\/|CriOS\//i, "Chrome"],
    [/Chromium\//i, "Chromium"], [/Safari\//i, "Safari"],
  ].find(([pattern]) => pattern.test(agent))?.[1];
  const platform = [
    [/Android/i, "Android"], [/iPhone|iPad|iPod/i, "iOS"],
    [/Windows/i, "Windows"], [/Macintosh/i, "macOS"], [/Linux/i, "Linux"],
  ].find(([pattern]) => pattern.test(agent))?.[1];
  return [browser, platform].filter(Boolean).join(" · ") || null;
}

export function savePortalSession(db, { tokenHash, employeeId, now, expiresAt, userAgent }) {
  const id = randomBytes(16).toString("hex");
  db.prepare(`INSERT INTO portal_sessions(token_hash,employee_id,created_at,last_seen_at,expires_at,public_id,client_label)
    VALUES(?,?,?,?,?,?,?)`).run(tokenHash, employeeId, now, now, expiresAt, id, clientLabel(userAgent || ""));
  return id;
}

export async function handleProfileSessions({ db, req, res, url, json, auth, readJson }) {
  if (!auth) return json(res, 401, { error: "Войдите в портал." });
  const { employee, session } = auth;
  const time = Date.now();
  const now = new Date(time).toISOString();
  const cutoff = sessionIdleCutoff(time);
  if (url.pathname === `${profileSessionsPath}/activity` && req.method === "POST") {
    const { ageMs } = await readJson(req, 1024) || {};
    if (!Number.isSafeInteger(ageMs) || ageMs < 0 || ageMs > 30_000) {
      return json(res, 400, { error: "Некорректное время действия." });
    }
    const checkedAt = Date.now();
    const updated = db.prepare(`UPDATE portal_sessions SET last_seen_at=max(last_seen_at,?)
      WHERE token_hash=? AND revoked_at IS NULL AND expires_at>? AND last_seen_at>?
        AND EXISTS(SELECT 1 FROM employees e JOIN accounts a ON a.employee_id=e.id
          WHERE e.id=portal_sessions.employee_id AND e.employment_status='active' AND a.status='active')
      RETURNING last_seen_at,expires_at`).get(new Date(checkedAt - ageMs).toISOString(), session.tokenHash,
        new Date(checkedAt).toISOString(), sessionIdleCutoff(checkedAt));
    if (!updated) return json(res, 401, { error: "Сеанс завершён. Войдите в портал." });
    return json(res, 200, { sessionRemainingMs:remainingSessionMs(updated.last_seen_at, updated.expires_at, checkedAt) });
  }
  if (url.pathname === profileSessionsPath && req.method === "GET") {
    const sessions = db.prepare(`SELECT public_id AS id, client_label AS clientLabel, created_at AS signedInAt,
        last_seen_at AS lastSeenAt, expires_at AS expiresAt, token_hash=? AS current
      FROM portal_sessions WHERE employee_id=? AND revoked_at IS NULL AND expires_at>? AND last_seen_at>?
      ORDER BY current DESC,last_seen_at DESC,created_at DESC,public_id`).all(session.tokenHash, employee.id, now, cutoff);
    return json(res, 200, { sessions: sessions.map(row => ({ ...row, current: Boolean(row.current) })) });
  }

  const target = url.pathname.slice(profileSessionsPath.length + 1);
  if (req.method !== "DELETE" || !/^(others|[0-9a-f]{32})$/.test(target)) {
    return json(res, 404, { error: "Действие с сеансом не найдено." });
  }
  if (target === session.publicId) {
    return json(res, 409, { error: "Для завершения текущего сеанса выйдите из учётной записи." });
  }
  const onlyOne = target !== "others";
  let revoked;
  db.exec("BEGIN IMMEDIATE");
  try {
    const { changes } = db.prepare(`UPDATE portal_sessions SET revoked_at=? WHERE employee_id=? AND token_hash<>?
      AND revoked_at IS NULL AND expires_at>? AND last_seen_at>? ${onlyOne ? "AND public_id=?" : ""}`)
      .run(now, employee.id, session.tokenHash, now, cutoff, ...(onlyOne ? [target] : []));
    if (changes) {
      db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
        VALUES(?,?,?,'portal_session_revoked_remote','employee',?,?,?)`)
        .run(randomUUID(), employee.id, employee.employeeNumber, employee.id, JSON.stringify({ revoked: changes }), now);
    }
    revoked = changes;
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return json(res, 200, { revoked });
}
