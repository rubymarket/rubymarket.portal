import { createHash, randomBytes, randomUUID } from "node:crypto";
import { activePortalAdmins } from "./db/admin-access.mjs";
import { normalizePhone } from "./employee-roster.mjs";

export const recoveryAdminPath = "/api/admin/access/password-recovery";
export const recoveryPublicPath = "/api/auth/password-recovery";
const recoveryTtl = 20 * 60_000;
const windowMs = 15 * 60_000;
const fail = (status, message) => Object.assign(new Error(message), { status });
const digest = input => createHash("sha256").update(input).digest("hex");
const clean = value => typeof value === "string" ? value.trim() : "";

export function allowAuthAttempt(db, key, limit = 20, clock = Date.now()) {
  db.prepare("DELETE FROM auth_attempt_limits WHERE expires_at<=?").run(clock);
  const row = db.prepare(`INSERT INTO auth_attempt_limits(bucket,expires_at,attempts) VALUES(?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET attempts=min(attempts+1,?) RETURNING attempts`)
    .get(digest(key), clock + windowMs, limit + 1);
  return row.attempts <= limit;
}

function transaction(db, operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

const eligibleAccounts = `SELECT a.id,a.employee_id,a.login,a.password_hash,a.status,e.employment_status,e.full_name,e.employee_number
  FROM accounts a JOIN employees e ON e.id=a.employee_id
  WHERE a.status='active' AND a.password_hash IS NOT NULL AND e.employment_status='active'`;

function audit(db, actorId, actorLogin, action, subjectId, payload, now) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,?,'account',?,?,?)`).run(randomUUID(), actorId, actorLogin, action, subjectId, JSON.stringify(payload), now);
}

function eligibleEmployee(db, employeeId, now) {
  const account = db.prepare(`${eligibleAccounts} AND a.employee_id=?`).get(employeeId);
  if (!account || activePortalAdmins(db, now).some(admin => admin.id === employeeId)) return null;
  return account;
}

function issueCode(db, actor, employeeId) {
  return transaction(db, () => {
    const date = new Date();
    const now = date.toISOString();
    const account = eligibleEmployee(db, employeeId, now);
    if (!account) throw fail(404, "Доступной для восстановления учётной записи сотрудника нет.");
    const code = randomBytes(12).toString("hex").toUpperCase();
    const expiresAt = new Date(date.getTime() + recoveryTtl).toISOString();
    db.prepare("UPDATE account_password_recoveries SET revoked_at=? WHERE account_id=? AND revoked_at IS NULL AND redeemed_at IS NULL")
      .run(now, account.id);
    db.prepare(`INSERT INTO account_password_recoveries(id,account_id,code_hash,issued_by,issued_at,expires_at)
      VALUES(?,?,?,?,?,?)`).run(randomUUID(), account.id, digest(code), actor.id, now, expiresAt);
    audit(db, actor.id, actor.employeeNumber, "password_recovery.issued", account.id, { expiresAt, employeeId }, now);
    return { code: code.match(/.{6}/g).join("-"), fullName: account.full_name, expiresAt };
  });
}

function finishRecovery(db, { identifier, code, password }, phoneFingerprint, hashPassword) {
  return transaction(db, () => {
    const now = new Date().toISOString();
    const email = identifier.includes("@") ? identifier : "";
    const credential = db.prepare(`SELECT c.id,c.account_id,c.issued_by,a.employee_id
      FROM account_password_recoveries c JOIN accounts a ON a.id=c.account_id JOIN employees e ON e.id=a.employee_id
      WHERE c.code_hash=? AND c.redeemed_at IS NULL AND c.revoked_at IS NULL AND c.expires_at>?
        AND ((?<>'' AND (lower(a.login)=? OR lower(e.contact_email)=?)) OR (?<>'' AND e.contact_phone_hash=?))`)
      .get(digest(code), now, email, email, email, phoneFingerprint, phoneFingerprint);
    const validIssuer = credential && activePortalAdmins(db, now).some(admin => admin.id === credential.issued_by);
    const account = validIssuer && eligibleEmployee(db, credential.employee_id, now);
    if (!account || account.id !== credential.account_id) throw fail(400, "Проверьте телефон или email и код. Если срок кода истёк, запросите новый.");
    const hash = hashPassword(password);
    db.prepare("UPDATE account_password_recoveries SET redeemed_at=? WHERE id=?").run(now, credential.id);
    db.prepare("UPDATE accounts SET password_hash=?,password_changed_at=?,failed_login_count=0,locked_until=NULL,updated_at=? WHERE id=?")
      .run(hash, now, now, account.id);
    db.prepare("UPDATE portal_sessions SET revoked_at=? WHERE employee_id=? AND revoked_at IS NULL").run(now, account.employee_id);
    db.prepare(`UPDATE auth_challenges SET status='expired' WHERE employee_id=? AND status IN ('pending','waiting_contact','verified')`)
      .run(account.employee_id);
    audit(db, account.employee_id, account.login, "password_recovery.completed", account.id, { issuedRecoveryId: credential.id }, now);
    return { changed: true };
  });
}

export async function handlePasswordRecovery({ db, req, res, url, json, readJson, getAdmin, secure,
  expectedOrigin, phoneFingerprint, hashPassword, passwordMatches, clearSession }) {
  if (!secure) throw fail(426, "Восстановление доступа недоступно в этом режиме подключения.");
  if (req.method !== "GET" && req.headers.origin && req.headers.origin !== expectedOrigin) throw fail(403, "Запрос отправлен с другого адреса.");
  if (url.pathname === recoveryAdminPath) {
    const admin = getAdmin();
    if (!admin) throw fail(403, "Требуются права администратора портала.");
    if (req.method === "GET") {
      const admins = new Set(activePortalAdmins(db).map(row => row.id));
      const employees = db.prepare(`${eligibleAccounts} ORDER BY e.full_name,e.id`).all()
        .filter(row => !admins.has(row.employee_id)).map(row => ({ id: row.employee_id, fullName: row.full_name, employeeNumber: row.employee_number }));
      return json(res, 200, { employees });
    }
    if (req.method === "POST") {
      const body = await readJson(req, 8192);
      const current = getAdmin();
      if (!current) throw fail(403, "Требуются права администратора портала.");
      const employeeId = clean(body?.employeeId);
      const password = body?.currentPassword;
      if (!employeeId || employeeId.length > 180 || body?.identityVerified !== true ||
          typeof password !== "string" || !password || password.length > 4096) {
        throw fail(400, "Выберите сотрудника, подтвердите его личность и введите свой пароль.");
      }
      if (!allowAuthAttempt(db, `recovery-issued:${current.id}`, 12)) throw fail(429, "Слишком много попыток выдачи кода. Попробуйте через 15 минут.");
      const requester = eligibleEmployee(db, employeeId, new Date().toISOString());
      if (!requester) throw fail(404, "Доступной для восстановления учётной записи сотрудника нет.");
      const adminAccount = db.prepare("SELECT password_hash FROM accounts WHERE employee_id=? AND status='active'").get(current.id);
      if (!passwordMatches(password, adminAccount?.password_hash)) throw fail(403, "Пароль администратора неверный.");
      return json(res, 201, issueCode(db, current, employeeId));
    }
  } else if (url.pathname === recoveryPublicPath && req.method === "POST") {
    const ip = String(req.headers["x-real-ip"] || req.socket.remoteAddress || "unknown").slice(0, 150);
    if (!allowAuthAttempt(db, `recovery-use:${ip}`, 20)) throw fail(429, "Слишком много попыток. Попробуйте через 15 минут.");
    const body = await readJson(req, 8192);
    const identifier = clean(body?.identifier).toLowerCase();
    const code = clean(body?.code).replace(/[\s-]/g, "").toUpperCase();
    const password = body?.password;
    if (!identifier || identifier.length > 254 || !/^[A-F0-9]{24}$/.test(code) ||
        typeof password !== "string" || password.length < 12 || password.length > 256) {
      throw fail(400, "Введите телефон или email, код администратора и пароль от 12 до 256 символов.");
    }
    const phone = identifier.includes("@") ? "" : normalizePhone(identifier);
    const result = finishRecovery(db, { identifier, code, password }, phone ? phoneFingerprint(phone) : "", hashPassword);
    return json(res, 200, result, { "Set-Cookie": clearSession() });
  }
  throw fail(405, "Действие восстановления недоступно.");
}
