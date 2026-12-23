import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { availableParallelism, totalmem } from "node:os";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createHash, createHmac, randomBytes, randomInt, randomUUID, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { handleLearningRequest } from "./learning-api.mjs";
import { handleLearningCertificates } from "./learning-certificates.mjs";
import { handleAssignmentBatches } from "./learning-batch-assignments.mjs";
import { handleWeeklyLearning } from "./learning-weekly.mjs";
import { runWeeklyLearningInBatches } from "./learning-weekly-schedule.mjs";
import { runWeeklyLearningReminders } from "./learning-weekly-reminders.mjs";
import { runWeeklyLearningEscalations } from "./learning-weekly-overdue.mjs";
import { handleLearningAutomation, runLearningAutomation } from "./learning-automation.mjs";
import { handleRecommendations } from "./learning-recommendations.mjs";
import { handlePracticalTasks, runPracticalTaskReminders } from "./practical-tasks.mjs";
import { readPrivilegeFulfillment, readRewardKind, readRewardOffer, saveRewardPhoto, serveRewardPhoto } from "./reward-shop.mjs";
import { adjustRewardStock, listRewardStockMovements, moveRewardStock } from "./reward-stock.mjs";
import { allowAuthAttempt, handlePasswordRecovery, recoveryAdminPath, recoveryPublicPath } from "./password-recovery.mjs";
import { handleProfileSessions, profileSessionsPath, remainingSessionMs, savePortalSession, sessionIdleCutoff } from "./portal-sessions.mjs";
import { handleScopedRoleRules, reconcileScopedRolesIfDirty, scopedRoleDefinitions, scopedRoleRulesPath } from "./scoped-role-rules.mjs";
import { handleLearningReports, installReportFunctions } from "./learning-reports.mjs";
import { handleStoreAnalytics, storeAnalyticsPath } from "./learning-store-analytics.mjs";
import { handleScheduledReports, runScheduledLearningReports } from "./scheduled-learning-reports.mjs";
import { runLearningIndexSnapshots } from "./learning-index-history.mjs";
import { handleMotivationRules, motivationEnabled as isMotivationEnabled } from "./motivation-api.mjs";
import { handlePointTransfers, showPointTransfers } from "./point-transfers.mjs";
import { handlePeerThanks } from "./peer-thanks.mjs";
import { handleAchievementCatalog } from "./digital-achievements.mjs";
import { handleAuctions, settleDueAuctions } from "./auction-api.mjs";
import { handleCompetitions, settleCompetitions } from "./competition-api.mjs";
import { handleNotifications, publishPortalNotification } from "./notification-api.mjs";
import { handleCalendar, runPortalCalendar } from "./calendar-events.mjs";
import { handleBirthdayPanel } from "./birthday-panel.mjs";
import { handleEmployeeServices } from "./employee-services.mjs";
import { gatewayAdminPath, gatewayInboxPath, gatewayReturnPath, handleGatewayAdmin, handleGatewayInbox, loadGatewaySettings } from "./integration-inbox.mjs";
import { canAccessCellScormAsset, handleLibraryRequest, materialFile, runLibraryReviewReminders } from "./library-api.mjs";
import { getStaffAvatar, handleStaffPortal, staffDashboard } from "./staff-portal.mjs";
import { handleDashboardPolicy } from "./dashboard-engine.mjs";
import { handleTurnoverImport } from "./turnover-kpi.mjs";
import { handleLearningCells } from "./learning-cells.mjs";
import { handleLearningContentQuality } from "./learning-content-quality.mjs";
import { customRoleDefinitions, handleCustomRoles, hasPermission } from "./portal-permissions.mjs";
import { serveScormAsset } from "./scorm-runtime.mjs";
import { handleCampaigns, runCampaignNotifications } from "./motivation-campaigns.mjs";
import { listAdminAudit } from "./admin-audit.mjs";
import { previewOrgMove } from "./org-move.mjs";
import { migratePortal } from "./db/migrate.mjs";
import { activePortalAdmins, assertPortalAdminRemains } from "./db/admin-access.mjs";
import { manualRosterPersonKey, normalizePhone } from "./employee-roster.mjs";
import { handleRosterImport, rosterImportPaths } from "./roster-import.mjs";
import { listRosterImportChanges, listRosterImportRuns } from "./roster-import-history.mjs";
import { rosterReferencePath, serveRosterReference } from "./roster-reference.mjs";

import { backupStatus, createMaterialsStatus, createRuntimeStatus } from "./runtime-status.mjs";
import { learningViewerStatus, learningViewerVersions } from "./learning-cell-formats.mjs";
import { learningVideoStatus, pruneLearningVideo, runLearningVideoJob } from "./learning-video-hls.mjs";
import { readMotivationReconciliation, runMotivationReconciliation, runScheduledMotivationReconciliation } from "./motivation-reconciliation.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const releaseFile = path.join(root, "release.json");
const release = fs.existsSync(releaseFile) ? JSON.parse(fs.readFileSync(releaseFile, "utf8")).version : null;
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, "data"));
const materialsDir = path.join(dataDir, "materials");
const readMaterialsStatus = createMaterialsStatus(materialsDir);
const installedPortal = root === "/opt/rubymarket-portal";
const deploymentDataDir = installedPortal ? "/var/lib/rubymarket-portal" : dataDir;
const deploymentMarker = path.join(deploymentDataDir, ".deployment-pending");
const deploymentPending = () => fs.existsSync(deploymentMarker);
const runtimeStatus = createRuntimeStatus({ paused: deploymentPending });
if (dataDir !== deploymentDataDir && deploymentPending()) {
  throw new Error("Обновление остановлено: DATA_DIR службы отличается от каталога, сохранённого установщиком.");
}
const port = Number(process.env.PORT || 4173);
const portalMode = "staff-preview";
const maxJsonBytes = 5 * 1024 * 1024;
const telegramBotToken = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
const telegramBotUsername = String(process.env.TELEGRAM_BOT_USERNAME || "").trim().replace(/^@/, "");
const telegramPhoneHmacKey = String(process.env.TELEGRAM_PHONE_HMAC_KEY || "");
const portalContactHmacKey = String(process.env.PORTAL_CONTACT_HMAC_KEY || telegramPhoneHmacKey);
const phoneHmacEnabled = Buffer.byteLength(portalContactHmacKey, "utf8") >= 32;
const telegramRegistrationEnabled = false;
const requestedSessionTtlHours = Number(process.env.PORTAL_SESSION_TTL_HOURS || 12);
const sessionTtlHours = Number.isFinite(requestedSessionTtlHours) ? Math.floor(Math.max(1, Math.min(24, requestedSessionTtlHours))) : 12;
const allowInsecureSessions = process.env.NODE_ENV !== "production" && process.env.ALLOW_INSECURE_SESSIONS === "true";
const staffSessionsEnabled = process.env.PORTAL_STAFF_SESSIONS_ENABLED !== "false";
const gatewaySettings = loadGatewaySettings("");
const registrationWindowMs = 15 * 60 * 1000;
const registrationRate = new Map();
let telegramOffset = 0;
const mime = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".png": "image/png" };

fs.mkdirSync(materialsDir, { recursive: true });
const databasePath = path.join(dataDir, "portal.sqlite");
const db = new DatabaseSync(databasePath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);
migratePortal(db);
installReportFunctions(db);
db.prepare("INSERT INTO portal_settings(setting_key,setting_value,updated_at) VALUES('motivation.enabled','true',?) ON CONFLICT(setting_key) DO NOTHING").run(new Date().toISOString());
const motivationEnabled = () => isMotivationEnabled(db);
const accessRoleDefinitions = [
  { code:"training_manager", name:"Менеджер обучения", scopeType:null },
  { code:"portal_admin", name:"Администратор портала", scopeType:null },
  ...scopedRoleDefinitions,
];
const orgParentTypes = { company:[], region:["company"], area:["region"], store:["area","region"], department:["company","region","area","store"], team:["department","store"] };
function orgParentAllowed(unitType,parentType){
  if(unitType==="company")return parentType===null;
  if(unitType==="store"&&parentType===null)return true; // legacy imported stores can be organized later
  return Boolean(parentType&&orgParentTypes[unitType]?.includes(parentType));
}
{
  const now=new Date().toISOString();
  const seedRole=db.prepare(`INSERT INTO roles(id,code,name,description,system_role,active,created_at,updated_at)
    VALUES(?,?,?,'Управляется администратором портала',1,1,?,?) ON CONFLICT(code) DO UPDATE SET active=1,updated_at=excluded.updated_at`);
  for(const role of accessRoleDefinitions) seedRole.run(`role-${role.code}`,role.code,role.name,now,now);
}
const employeeColumns = new Set(db.prepare("PRAGMA table_info(employees)").all().map(column => column.name));
if (employeeColumns.has("contact_phone") && phoneHmacEnabled) {
  const legacyPhones = db.prepare("SELECT id,contact_phone FROM employees WHERE contact_phone IS NOT NULL AND contact_phone<>''").all();
  if (legacyPhones.length) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const updatePhone = db.prepare("UPDATE employees SET contact_phone_hash=?,contact_phone=NULL WHERE id=?");
      for (const row of legacyPhones) updatePhone.run(phoneFingerprint(row.contact_phone) || null, row.id);
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }
} else if (employeeColumns.has("contact_phone")) {
  const legacyCount = db.prepare("SELECT COUNT(*) AS count FROM employees WHERE contact_phone IS NOT NULL AND contact_phone<>''").get().count;
  if (legacyCount) console.warn("Legacy employee phone values were left untouched; configure TELEGRAM_PHONE_HMAC_KEY before migrating them.");
}

function json(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function sha256(value) { return createHash("sha256").update(String(value)).digest("hex"); }
const passwordOptions = { N: 16384, r: 8, p: 1 };
const derivePassword = promisify(scrypt);
const maxPendingLoginChecks = 64;
let pendingLoginChecks = 0;

function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, 64, passwordOptions);
  return `scrypt$16384$8$1$${salt.toString("hex")}$${derived.toString("hex")}`;
}
function passwordParts(storedHash) {
  const parts = String(storedHash || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt" || parts[1] !== "16384" || parts[2] !== "8" || parts[3] !== "1") return null;
  const salt = Buffer.from(parts[4], "hex");
  const expected = Buffer.from(parts[5], "hex");
  return salt.length === 16 && expected.length === 64 ? {salt,expected} : null;
}
function passwordMatches(password, storedHash) {
  const parts = passwordParts(storedHash);
  if (!parts) return false;
  try {
    return timingSafeEqual(scryptSync(password,parts.salt,64,passwordOptions),parts.expected);
  } catch { return false; }
}
async function passwordMatchesForLogin(password, storedHash) {
  const parts = passwordParts(storedHash);
  if (!parts) return false;
  pendingLoginChecks++;
  try {
    const actual = await derivePassword(password,parts.salt,64,passwordOptions);
    return timingSafeEqual(actual,parts.expected);
  } finally { pendingLoginChecks--; }
}
function canSignIn(account, now = Date.now()) {
  return account?.status === "active" && account.employment_status === "active" &&
    (!account.locked_until || Date.parse(account.locked_until) <= now);
}
function isPortalAdmin(auth) {
  return Boolean(auth?.employee?.roles?.some(role => role.code === "portal_admin"));
}
function phoneFingerprint(value) {
  const normalized = normalizePhone(value);
  return normalized && phoneHmacEnabled ? createHmac("sha256", portalContactHmacKey).update(normalized).digest("hex") : "";
}
function limitRegistration(key) {
  const now = Date.now();
  const current = registrationRate.get(key);
  if (!current || now - current.start > registrationWindowMs) {
    registrationRate.set(key, { start: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= 5;
}
function expireChallenges() {
  const now = new Date().toISOString();
  db.prepare("UPDATE auth_challenges SET status='expired' WHERE status IN ('pending','waiting_contact') AND expires_at <= ?").run(now);
}

function requestUsesHttps(req) {
  return String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase() === "https";
}
function sessionCookie(req, value, maxAge) {
  const secure = requestUsesHttps(req);
  return `rm_portal_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}
function readSessionToken(req) {
  const cookie = String(req.headers.cookie || "").split(";").map(item => item.trim()).find(item => item.startsWith("rm_portal_session="));
  return cookie ? cookie.slice("rm_portal_session=".length) : "";
}
function employeeProfile(employeeId, accountId, now = new Date().toISOString()) {
  const employee = db.prepare(`SELECT e.id,e.employee_number,e.full_name,e.position_title,e.hire_date,e.birth_date,e.employment_status,
      e.org_unit_id,COALESCE(u.name,json_extract(e.source_attributes_json,'$.Подразделение'),json_extract(e.source_attributes_json,'$.подразделение')) AS org_unit_name FROM employees e LEFT JOIN org_units u ON u.id=e.org_unit_id
    WHERE e.id=?`).get(employeeId);
  if (!employee) return null;
  return {
    id: employee.id,
    employeeNumber: employee.employee_number,
    fullName: employee.full_name,
    positionTitle: employee.position_title,
    hireDate: employee.hire_date,
    birthDate: employee.birth_date,
    orgUnitId: employee.org_unit_id,
    orgUnitName: employee.org_unit_name,
    avatar: getStaffAvatar(db, employee.id),
    roles: [],
  };
}
function getPortalSession(req) {
  const raw = readSessionToken(req);
  if (!raw || !/^[A-Za-z0-9_-]{40,100}$/.test(raw)) return null;
  const time = Date.now();
  const now = new Date(time).toISOString();
  const session = db.prepare(`SELECT s.token_hash,s.public_id,s.employee_id,s.last_seen_at,s.expires_at,a.id AS account_id,a.login,
      e.employee_number,e.full_name,e.position_title,e.employment_status,e.org_unit_id,u.name AS org_unit_name
    FROM portal_sessions s JOIN employees e ON e.id=s.employee_id
    JOIN accounts a ON a.employee_id=e.id LEFT JOIN org_units u ON u.id=e.org_unit_id
    WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND s.last_seen_at>?
      AND a.status='active' AND e.employment_status='active'`).get(sha256(raw), now, sessionIdleCutoff(time));
  if (!session) return null;
  return {
    session: { tokenHash: session.token_hash, publicId: session.public_id, employeeId: session.employee_id,
      expiresAt: session.expires_at, lastSeenAt: session.last_seen_at },
    employee: employeeProfile(session.employee_id, session.account_id, now),
  };
}

async function telegramCall(method, payload, timeoutMs = 10000) {
  const response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) throw new Error(`Telegram ${method} request failed (${response.status})`);
  return result.result;
}

async function telegramMessage(chatId, text, replyMarkup) {
  return telegramCall("sendMessage", { chat_id: chatId, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) });
}

async function handleTelegramUpdate(update) {
  const message = update?.message;
  const senderId = message?.from?.id;
  const chatId = message?.chat?.id;
  if (!message || !senderId || !chatId || message.chat.type !== "private") return;

  const start = String(message.text || "").match(/^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{30,100})$/);
  if (start) {
    const challenge = db.prepare("SELECT * FROM auth_challenges WHERE token_hash = ?").get(sha256(start[1]));
    const now = new Date().toISOString();
    const sameWaitingTelegram = challenge?.status === "waiting_contact" && challenge.telegram_user_id === String(senderId) && challenge.telegram_chat_id === String(chatId);
    if (!challenge || !["pending", "waiting_contact"].includes(challenge.status) || challenge.expires_at <= now || !challenge.employee_id || (challenge.status === "waiting_contact" && !sameWaitingTelegram)) {
      await telegramMessage(chatId, "Ссылка для проверки устарела или недействительна. Вернитесь на портал и начните регистрацию заново.");
      return;
    }
    if (!sameWaitingTelegram) {
      db.prepare("UPDATE auth_challenges SET status='waiting_contact', telegram_user_id=?, telegram_chat_id=? WHERE token_hash=? AND status='pending'")
        .run(String(senderId), String(chatId), challenge.token_hash);
    }
    await telegramMessage(chatId, "Для сверки с кадровым реестром поделитесь своим номером телефона. Нажмите кнопку ниже; номер должен совпасть с номером, указанным в 1С.", {
      keyboard: [[{ text: "Поделиться моим номером", request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    });
    return;
  }

  if (message.contact) {
    const challenge = db.prepare(`SELECT * FROM auth_challenges
      WHERE telegram_user_id=? AND telegram_chat_id=? AND status='waiting_contact' AND expires_at > ?
      ORDER BY created_at DESC LIMIT 1`).get(String(senderId), String(chatId), new Date().toISOString());
    if (!challenge) {
      await telegramMessage(chatId, "Сначала откройте свежую ссылку Telegram с портала RubyMarket.");
      return;
    }
    if (String(message.contact.user_id || "") !== String(senderId)) {
      const attempts = Number(challenge.attempt_count || 0) + 1;
      db.prepare("UPDATE auth_challenges SET attempt_count=?, status=? WHERE token_hash=?")
        .run(attempts, attempts >= 3 ? "rejected" : "waiting_contact", challenge.token_hash);
      await telegramMessage(chatId, "Нужно отправить именно свой номер кнопкой «Поделиться моим номером». Контакт другого человека не принимается.");
      return;
    }

    const employee = db.prepare("SELECT id,employee_number,employment_status,contact_phone_hash FROM employees WHERE id=? AND employment_status='active'").get(challenge.employee_id);
    const suppliedPhone = normalizePhone(message.contact.phone_number);
    const suppliedPhoneHash = phoneFingerprint(message.contact.phone_number);
    const registeredPhoneHash = employee?.contact_phone_hash || "";
    if (!employee || !suppliedPhone || !suppliedPhoneHash || suppliedPhoneHash !== registeredPhoneHash) {
      const attempts = Number(challenge.attempt_count || 0) + 1;
      db.prepare("UPDATE auth_challenges SET attempt_count=?, status=? WHERE token_hash=?")
        .run(attempts, attempts >= 3 ? "rejected" : "waiting_contact", challenge.token_hash);
      await telegramMessage(chatId, attempts >= 3
        ? "Не удалось подтвердить номер. Начните заново или обратитесь к HR, чтобы проверить телефон в кадровой системе."
        : "Номер не совпал с кадровой записью. Проверьте, что отправили свой актуальный номер из 1С, и попробуйте ещё раз.");
      return;
    }

    const byEmployee = db.prepare("SELECT telegram_user_id FROM account_telegram_links WHERE employee_id=?").get(employee.id);
    const byTelegram = db.prepare("SELECT employee_id FROM account_telegram_links WHERE telegram_user_id=?").get(String(senderId));
    if ((byEmployee && byEmployee.telegram_user_id !== String(senderId)) || (byTelegram && byTelegram.employee_id !== employee.id)) {
      db.prepare("UPDATE auth_challenges SET status='rejected' WHERE token_hash=?").run(challenge.token_hash);
      await telegramMessage(chatId, "Эта запись уже связана с другим Telegram-аккаунтом. Для безопасной перепривязки обратитесь к HR или администратору.");
      return;
    }

    const now = new Date().toISOString();
    const account = db.prepare("SELECT * FROM accounts WHERE employee_id=?").get(employee.id);
    if (account?.status === "disabled" || account?.status === "blocked") {
      db.prepare("UPDATE auth_challenges SET status='rejected' WHERE token_hash=?").run(challenge.token_hash);
      await telegramMessage(chatId, "Доступ к порталу для этой записи отключён. Обратитесь к HR или администратору.");
      return;
    }

    db.exec("BEGIN IMMEDIATE");
    try {
      const employeeRoleId = "role-employee";
      db.prepare(`INSERT INTO roles(id,code,name,description,system_role,active,created_at,updated_at)
        VALUES(?, 'employee', 'Сотрудник', 'Базовая роль сотрудника', 1, 1, ?, ?)
        ON CONFLICT(code) DO NOTHING`).run(employeeRoleId, now, now);
      const savedEmployeeRoleId = db.prepare("SELECT id FROM roles WHERE code='employee'").get().id;
      db.prepare(`INSERT INTO accounts(id,employee_id,login,password_hash,status,verified_at,created_at,updated_at)
        VALUES(?,?,?,NULL,'active',?,?,?)
        ON CONFLICT(employee_id) DO UPDATE SET status='active', verified_at=excluded.verified_at, updated_at=excluded.updated_at`)
        .run(`account-${employee.id}`, employee.id, employee.employee_number, now, now, now);
      db.prepare(`INSERT INTO account_telegram_links(employee_id,telegram_user_id,telegram_chat_id,verified_at,created_at)
        VALUES(?,?,?,?,?) ON CONFLICT(employee_id) DO UPDATE SET telegram_user_id=excluded.telegram_user_id,
        telegram_chat_id=excluded.telegram_chat_id, verified_at=excluded.verified_at`)
        .run(employee.id, String(senderId), String(chatId), now, now);
      const accountId = db.prepare("SELECT id FROM accounts WHERE employee_id=?").get(employee.id).id;
      const alreadyHasRole = db.prepare("SELECT 1 FROM account_role_assignments WHERE account_id=? AND role_id=? AND valid_to IS NULL").get(accountId, savedEmployeeRoleId);
      if (!alreadyHasRole) {
        db.prepare(`INSERT INTO account_role_assignments(id,account_id,role_id,scope_org_unit_id,assignment_source,valid_from)
          VALUES(?,?,?,NULL,'rule',?)`).run(`role-assignment-${randomBytes(12).toString("hex")}`, accountId, savedEmployeeRoleId, now);
      }
      const sessionExchangeExpiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      db.prepare("UPDATE auth_challenges SET status='verified', verified_at=?, expires_at=? WHERE token_hash=? AND status='waiting_contact'")
        .run(now, sessionExchangeExpiresAt, challenge.token_hash);
      db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
        VALUES(?,?,?,'telegram_phone_verified','account',?,?,?)`)
        .run(`audit-${randomBytes(12).toString("hex")}`, employee.id, employee.employee_number, accountId,
          JSON.stringify({ method: "telegram_contact_match", registryStatus: "active" }), now);
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      throw error;
    }
    await telegramMessage(chatId, "Номер подтверждён и совпал с активной записью в кадровом реестре. Привязка сохранена. Доступ к персональному кабинету будет включён после подключения учётных записей и разграничения данных портала.", {
      remove_keyboard: true,
    });
    return;
  }

  if (String(message.text || "").startsWith("/start")) {
    await telegramMessage(chatId, "Чтобы начать проверку, откройте ссылку, созданную порталом RubyMarket.");
  }
}

async function pollTelegram() {
  while (telegramRegistrationEnabled) {
    if (deploymentPending()) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      continue;
    }
    try {
      const updates = await telegramCall("getUpdates", { offset: telegramOffset, timeout: 25, allowed_updates: ["message"] }, 35000);
      for (const update of updates || []) {
        if (deploymentPending()) break;
        telegramOffset = Math.max(telegramOffset, Number(update.update_id || 0) + 1);
        try { await handleTelegramUpdate(update); }
        catch (error) { console.error("Telegram update could not be processed:", error.message); }
      }
    } catch (error) {
      console.error("Telegram polling unavailable:", error.message);
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }
}

async function readBytes(req, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("Request body too large"), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, limit = maxJsonBytes) {
  const bytes = await readBytes(req, limit);
  try { return JSON.parse(bytes.toString("utf8")); }
  catch { throw Object.assign(new Error("Invalid JSON"), { status: 400 }); }
}

function employeeEditionRoute(pathname,method) {
  if (/^\/api\/(?:admin|integrations)(?:\/|$)/.test(pathname)) return false;
  if (/^\/api\/(?:portal|learning|library)\/manage(?:\/|$)/.test(pathname)) return false;
  if (/^\/api\/learning\/(?:reports|report-schedules|assignment-batches|people)(?:\/|$)/.test(pathname)) return false;
  if (pathname==="/api/library/cell-layout" || pathname==="/api/learning/assignments" && method!=="GET") return false;
  return !/^\/api\/auth\/(?:registration-requests|register|email-register|password-recovery|telegram\/challenges)(?:\/|$)/.test(pathname);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  try {
    if (!employeeEditionRoute(url.pathname,req.method)) return json(res,404,{error:"Раздел недоступен в версии для сотрудников."});
    const deploying = deploymentPending();
    if (url.pathname === "/api/health" && req.method === "GET") {
      const learningViewers = deploying ? await learningViewerStatus() : undefined;
      return json(res, 200, { status: "ok", deploying, release, mode: portalMode, persistence: "sqlite", materials: "scoped-api", telegramRegistration: telegramRegistrationEnabled ? "configured" : "not-configured", personalSessions: staffSessionsEnabled ? "enabled" : "disabled", integrationGateway: gatewaySettings.state, learningViewers });
    }
    if (deploying) {
      const message = "Портал обновляется. Повторите попытку через минуту.";
      if (url.pathname.startsWith("/api/")) return json(res, 503, { error: message }, { "Retry-After": "60" });
      res.writeHead(503, { "Content-Type":"text/html; charset=utf-8", "Cache-Control":"no-store", "Retry-After":"60" });
      return res.end(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Обновление RubyMarket</title><main><h1>Обновление RubyMarket</h1><p>${message}</p></main></html>`);
    }
    if (url.pathname.startsWith("/scorm/content/") && staffSessionsEnabled) {
      return await serveScormAsset({ db, req, res, url, materialsDir, canAccessAssignment:canAccessCellScormAsset,
        origin: `${requestUsesHttps(req) ? "https" : "http"}://${url.host}` });
    }
    if (url.pathname === gatewayInboxPath) {
      return await handleGatewayInbox({ db, req, res, json, readBytes, phoneFingerprint, secure: requestUsesHttps(req), settings: gatewaySettings });
    }
    if (url.pathname === "/api/auth/telegram/config" && req.method === "GET") {
      return json(res, 200, { enabled: telegramRegistrationEnabled, sessionsEnabled: staffSessionsEnabled, sessionTransportReady: staffSessionsEnabled && (requestUsesHttps(req) || allowInsecureSessions), mode: portalMode, method: "telegram_verified_1c_phone", botUsername: telegramRegistrationEnabled ? telegramBotUsername : null });
    }
    if ([recoveryPublicPath, recoveryAdminPath].includes(url.pathname)) {
      return await handlePasswordRecovery({ db, req, res, url, json, readJson, phoneFingerprint, hashPassword, passwordMatches,
        secure: staffSessionsEnabled && (requestUsesHttps(req) || allowInsecureSessions),
        expectedOrigin: `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`,
        getAdmin: () => {
          const auth = getPortalSession(req);
          return isPortalAdmin(auth) ? auth.employee : null;
        },
        clearSession: () => sessionCookie(req, "", 0),
      });
    }
    if (url.pathname === scopedRoleRulesPath || url.pathname.startsWith(`${scopedRoleRulesPath}/`)) {
      return await handleScopedRoleRules({ db, req, res, url, json, readJson,
        expectedOrigin: `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`,
        getAdmin: () => {
          const auth = getPortalSession(req);
          return isPortalAdmin(auth) ? auth.employee : null;
        },
      });
    }

    if (req.method === "GET" && url.pathname.startsWith(`${rosterReferencePath}/`)) {
      const auth = getPortalSession(req);
      if (!isPortalAdmin(auth)) return json(res,403,{error:"Требуются права администратора портала."});
      const sent = await serveRosterReference({db,res,actor:auth.employee,file:url.pathname.slice(rosterReferencePath.length+1),
        openReader:()=>new DatabaseSync(databasePath,{readOnly:true})});
      if (!sent) return json(res,404,{error:"Справочник не найден."});
      return;
    }
    const rosterHistory = /^\/api\/admin\/registration\/imports(?:\/([a-f0-9-]{36})\/changes)?$/.exec(url.pathname);
    if (rosterHistory && req.method==="GET") {
      if (!isPortalAdmin(getPortalSession(req))) return json(res,403,{error:"Требуются права администратора портала."});
      const result=rosterHistory[1]?listRosterImportChanges(db,rosterHistory[1],url.searchParams):listRosterImportRuns(db,url.searchParams);
      return json(res,200,result);
    }
    if (req.method === "POST" && rosterImportPaths.includes(url.pathname)) {
      return await handleRosterImport({ db, req, res, url, json, readJson, phoneFingerprint,
        origin: `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`,
        getAdmin: () => { const auth = getPortalSession(req); return isPortalAdmin(auth) ? auth : null; },
      });
    }

    if (url.pathname === "/api/admin/employees" && req.method === "GET") {
      const auth=getPortalSession(req); if(!auth||!isPortalAdmin(auth)) return json(res,403,{error:"Требуются права администратора портала."});
      const rows=db.prepare(`SELECT e.id,e.employee_number,e.full_name,e.position_title,e.org_unit_id,COALESCE(u.name,json_extract(e.source_attributes_json,'$.Подразделение'),json_extract(e.source_attributes_json,'$.подразделение')) AS org_unit_name,e.hire_date,e.birth_date,e.employment_status,
        CASE WHEN a.status='active' AND a.password_hash IS NOT NULL THEN 1 ELSE 0 END AS registered,
        e.source_person_id IS NOT NULL AS has_person_id
        FROM employees e LEFT JOIN org_units u ON u.id=e.org_unit_id LEFT JOIN accounts a ON a.employee_id=e.id ORDER BY e.full_name`).all();
      return json(res,200,{employees:rows});
    }
    const employeeUnitMatch = url.pathname.match(/^\/api\/admin\/employees\/([^/]+)\/org-unit$/);
    if (employeeUnitMatch && req.method === "PUT") {
      const auth = getPortalSession(req);
      if (!isPortalAdmin(auth)) return json(res, 403, { error: "Требуются права администратора портала." });
      const employeeId = decodeURIComponent(employeeUnitMatch[1]);
      const body = await readJson(req, 4096);
      if (body?.unitId !== null && (typeof body?.unitId !== "string" || !body.unitId)) {
        return json(res, 400, { error: "Выберите подразделение." });
      }
      const now = new Date().toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        const employee = db.prepare("SELECT org_unit_id FROM employees WHERE id=? AND employment_status='active'").get(employeeId);
        if (!employee) throw Object.assign(new Error("Активный сотрудник не найден."), { status: 404 });
        if (body.unitId && !db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1").get(body.unitId)) {
          throw Object.assign(new Error("Подразделение недоступно."), { status: 409 });
        }
        if (employee.org_unit_id !== body.unitId) {
          db.prepare("UPDATE employees SET org_unit_id=?,updated_at=? WHERE id=?").run(body.unitId, now, employeeId);
          db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,after_json,occurred_at)
            VALUES(?,?,?,'employee.org_unit_changed','employee',?,?,?,?)`).run(
            `audit-${randomBytes(12).toString("hex")}`,auth.employee.id,auth.employee.employeeNumber,employeeId,
            JSON.stringify({ orgUnitId: employee.org_unit_id }), JSON.stringify({ orgUnitId: body.unitId }), now);
        }
        db.exec("COMMIT");
        return json(res, 200, { updated: true });
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    }
    if(url.pathname==="/api/admin/org-units"&&req.method==="GET"){
      const auth=getPortalSession(req);if(!auth||!isPortalAdmin(auth))return json(res,403,{error:"Требуются права администратора портала."});
      const units=db.prepare(`SELECT u.id,u.external_id,u.parent_id,u.unit_type,u.name,u.active,u.source_system,u.updated_at,p.name AS parent_name,
        (SELECT COUNT(*) FROM employees e WHERE e.org_unit_id=u.id AND e.employment_status='active') AS active_employees,
        (SELECT COUNT(*) FROM org_units c WHERE c.parent_id=u.id AND c.active=1) AS active_children
        FROM org_units u LEFT JOIN org_units p ON p.id=u.parent_id ORDER BY u.unit_type,u.name`).all();
      return json(res,200,{units});
    }
    const orgUnitMatch = url.pathname.match(/^\/api\/admin\/org-units\/([^/]+)(\/preview)?$/);
    const createUnit = url.pathname === "/api/admin/org-units" && req.method === "POST";
    const previewUnit = Boolean(orgUnitMatch?.[2] && req.method === "POST");
    if (createUnit || previewUnit || (orgUnitMatch && !orgUnitMatch[2] && req.method === "PUT")) {
      if (!isPortalAdmin(getPortalSession(req))) return json(res, 403, { error: "Требуются права администратора портала." });
      if (req.headers.origin && req.headers.origin !== `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`) {
        return json(res, 403, { error: "Недопустимый источник запроса." });
      }
      const body = await readJson(req, 4096);
      const auth = getPortalSession(req);
      if (!isPortalAdmin(auth)) return json(res, 403, { error: "Требуются права администратора портала." });
      const name = String(body?.name || "").trim().slice(0, 160);
      const parentId = String(body?.parentId || "") || null;
      const active = createUnit || body?.active === true;
      if (!name || (!createUnit && typeof body?.active !== "boolean")) {
        return json(res, 400, { error: "Укажите название и состояние подразделения." });
      }
      const id = createUnit ? `org-${randomBytes(12).toString("hex")}` : decodeURIComponent(orgUnitMatch[1]);
      const now = new Date().toISOString();
      const reject = (status, message) => { throw Object.assign(new Error(message), { status }); };
      db.exec(previewUnit ? "BEGIN" : "BEGIN IMMEDIATE");
      try {
        const current = createUnit ? null : db.prepare("SELECT * FROM org_units WHERE id=?").get(id);
        if (!createUnit && !current) reject(404, "Подразделение не найдено.");
        const unitType = current?.unit_type || String(body?.unitType || "");
        if (!Object.hasOwn(orgParentTypes, unitType)) reject(400, "Выберите тип подразделения.");
        if (parentId === id) reject(400, "Подразделение не может быть родителем самого себя.");
        const parent = parentId && db.prepare("SELECT unit_type,active FROM org_units WHERE id=?").get(parentId);
        if (parentId && (!parent || (!parent.active && (active || parentId !== current?.parent_id)))) {
          reject(400, "Родительское подразделение не найдено или отключено.");
        }
        if ((active || parentId !== current?.parent_id) && !orgParentAllowed(unitType, parent?.unit_type || null)) {
          reject(400, "Выбранный тип подразделения нельзя вложить в указанного родителя.");
        }
        if (parentId && db.prepare(`WITH RECURSIVE descendants(id) AS (
            SELECT id FROM org_units WHERE id=? UNION SELECT c.id FROM org_units c JOIN descendants d ON c.parent_id=d.id
          ) SELECT 1 FROM descendants WHERE id=? LIMIT 1`).get(id, parentId)) {
          reject(409, "Нельзя переместить подразделение внутрь его собственного дерева.");
        }
        if (active && unitType === "company" &&
            db.prepare("SELECT 1 FROM org_units WHERE unit_type='company' AND active=1 AND id<>? LIMIT 1").get(id)) {
          reject(409, "В оргструктуре уже есть активная компания верхнего уровня.");
        }
        if (!active) {
          if (db.prepare("SELECT 1 FROM employees WHERE org_unit_id=? AND employment_status='active' LIMIT 1").get(id)) {
            reject(409, "В подразделении есть активные сотрудники. Сначала переместите их.");
          }
          if (db.prepare("SELECT 1 FROM org_units WHERE parent_id=? AND active=1 LIMIT 1").get(id)) {
            reject(409, "У подразделения есть активные дочерние узлы. Сначала переместите или отключите их.");
          }
          if (db.prepare(`SELECT 1 FROM account_role_assignments WHERE scope_org_unit_id=?
            AND (valid_to IS NULL OR valid_to>?) LIMIT 1`).get(id, now)) {
            reject(409, "На подразделение назначены роли. Сначала переназначьте или отзовите их.");
          }
        }
        let moveImpact;
        if (current && (parentId !== current.parent_id || previewUnit || body.previewFingerprint !== undefined)) {
          if (parentId === current.parent_id) reject(409, "Родительский узел уже соответствует выбранному. Обновите структуру.");
          const impact = previewOrgMove(db,current,{name,parentId,active},now);
          if (previewUnit) {
            db.exec("COMMIT");
            return json(res,200,{impact});
          }
          if (body.previewFingerprint !== impact.fingerprint) {
            reject(409, "Обновите предпросмотр переноса. Структура, сотрудники или области доступа могли измениться.");
          }
          moveImpact = {
            activeUnits:impact.activeUnits,activeEmployees:impact.activeEmployees,
            inheritedGains:impact.inheritedGains.total,inheritedLosses:impact.inheritedLosses.total,
            automaticGains:impact.automaticGains.total,automaticLosses:impact.automaticLosses.total,
          };
        }
        if (createUnit) {
          db.prepare("INSERT INTO org_units(id,parent_id,unit_type,name,active,source_system,updated_at) VALUES(?,?,?,?,1,'manual_admin',?)")
            .run(id, parentId, unitType, name, now);
        } else {
          db.prepare("UPDATE org_units SET name=?,parent_id=?,active=?,updated_at=? WHERE id=?")
            .run(name, parentId, active ? 1 : 0, now, id);
        }
        const before = current ? JSON.stringify({ name: current.name, parentId: current.parent_id, active: Boolean(current.active) }) : null;
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,after_json,occurred_at)
          VALUES(?,?,?,?,'org_unit',?,?,?,?)`).run(
          `audit-${randomBytes(12).toString("hex")}`, auth.employee.id, auth.employee.employeeNumber,
          createUnit ? "org_unit.created" : "org_unit.updated", id, before, JSON.stringify({ name, unitType, parentId, active, moveImpact }), now);
        db.exec("COMMIT");
        return json(res, createUnit ? 201 : 200, createUnit ? { created: true, id } : { updated: true, id });
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    }
    if (/^\/api\/admin\/access\/custom-roles(?:\/|$)/.test(url.pathname)) {
      if (req.method !== "GET" && req.headers.origin && req.headers.origin !== `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`)
        return json(res,403,{error:"Недопустимый источник запроса."});
      return await handleCustomRoles({ db, req, res, url, json, readJson, getAdmin: () => {
        const session = getPortalSession(req);
        return isPortalAdmin(session) ? session.employee : null;
      } });
    }
    if (url.pathname === "/api/admin/access/roles" && req.method === "GET") {
      const auth=getPortalSession(req); if(!auth||!isPortalAdmin(auth)) return json(res,403,{error:"Требуются права администратора портала."});
      const employees=db.prepare(`SELECT e.id,e.employee_number,e.full_name,a.status AS account_status
        FROM employees e JOIN accounts a ON a.employee_id=e.id WHERE e.employment_status='active' ORDER BY e.full_name`).all();
      const assignments=db.prepare(`SELECT ara.id,ara.account_id,e.id AS employee_id,e.employee_number,e.full_name,r.code AS role_code,r.name AS role_name,
        ara.scope_org_unit_id,u.name AS scope_name,ara.assignment_source,ara.valid_from,ara.automation_managed
        FROM account_role_assignments ara JOIN accounts a ON a.id=ara.account_id JOIN employees e ON e.id=a.employee_id
        JOIN roles r ON r.id=ara.role_id LEFT JOIN org_units u ON u.id=ara.scope_org_unit_id
        WHERE ara.valid_to IS NULL AND e.employment_status='active' ORDER BY e.full_name,r.name,u.name`).all();
      const units=db.prepare("SELECT id,name,unit_type,parent_id FROM org_units WHERE active=1 ORDER BY unit_type,name").all();
      return json(res,200,{employees,assignments,units,roles:[...accessRoleDefinitions, ...customRoleDefinitions(db)]});
    }
    if (url.pathname === "/api/admin/access/roles" && req.method === "POST") {
      const auth=getPortalSession(req); if(!auth||!isPortalAdmin(auth)) return json(res,403,{error:"Требуются права администратора портала."});
      const body=await readJson(req,4*1024), employeeId=String(body?.employeeId||""), roleCode=String(body?.roleCode||""), scopeId=String(body?.scopeOrgUnitId||"");
      const actor=getPortalSession(req);
      if(!isPortalAdmin(actor)||actor.employee.id!==auth.employee.id) return json(res,403,{error:"Доступ к назначению ролей изменился."});
      const definition=accessRoleDefinitions.find(role=>role.code===roleCode) || customRoleDefinitions(db).find(role=>role.code===roleCode);
      if(!employeeId||!definition) return json(res,400,{error:"Выберите сотрудника и роль из списка."});
      if(Boolean(definition.scopeType)!==Boolean(scopeId)) return json(res,400,{error:definition.scopeType?"Для этой роли нужно выбрать область доступа.":"Эта роль назначается без ограничения по подразделению."});
      const employee=db.prepare(`SELECT e.id,e.employee_number,e.full_name,a.id AS account_id,a.status AS account_status
        FROM employees e JOIN accounts a ON a.employee_id=e.id WHERE e.id=? AND e.employment_status='active'`).get(employeeId);
      if(!employee||employee.account_status!=="active") return json(res,409,{error:"Роль можно назначить только активному сотруднику с активной учётной записью."});
      let scope=null;
      if(scopeId){scope=db.prepare("SELECT id,name,unit_type FROM org_units WHERE id=? AND active=1").get(scopeId);
        if(!scope||scope.unit_type!==definition.scopeType) return json(res,400,{error:`Для роли «${definition.name}» выберите активную область типа «${definition.scopeType}».`});}
      const role=db.prepare("SELECT id FROM roles WHERE code=? AND active=1").get(roleCode); const now=new Date().toISOString();
      const assignmentId=`role-assignment-${randomBytes(12).toString("hex")}`;
      db.exec("BEGIN IMMEDIATE");
      try {
        const existing=db.prepare(`SELECT id FROM account_role_assignments WHERE account_id=? AND role_id=? AND COALESCE(scope_org_unit_id,'')=? AND valid_to IS NULL AND automation_managed=0`)
          .get(employee.account_id,role.id,scopeId);
        if(existing) throw Object.assign(new Error("Такая роль уже назначена этому сотруднику."),{status:409});
        db.prepare(`INSERT INTO account_role_assignments(id,account_id,role_id,scope_org_unit_id,assignment_source,assigned_by,valid_from,created_at)
          VALUES(?,?,?,?,'manual',?,?,?)`).run(assignmentId,employee.account_id,role.id,scopeId||null,auth.employee.id,now,now);
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
          VALUES(?,?,?,'portal.role.assigned','account_role_assignment',?,?,?)`)
          .run(`audit-${randomBytes(10).toString("hex")}`,auth.employee.id,auth.employee.employeeNumber,assignmentId,
            JSON.stringify({employeeId,employeeNumber:employee.employee_number,roleCode,scopeOrgUnitId:scopeId||null}),now);
        db.exec("COMMIT"); return json(res,201,{assigned:true,assignmentId});
      } catch(error) { try{db.exec("ROLLBACK");}catch{} return json(res,error.status||500,{error:error.message||"Не удалось назначить роль."}); }
    }
    const roleAssignmentMatch=url.pathname.match(/^\/api\/admin\/access\/roles\/([^/]+)$/);
    if(roleAssignmentMatch&&req.method==="DELETE") {
      const auth=getPortalSession(req); if(!auth||!isPortalAdmin(auth)) return json(res,403,{error:"Требуются права администратора портала."});
      const assignmentId=decodeURIComponent(roleAssignmentMatch[1]), now=new Date().toISOString();
      const assignment=db.prepare(`SELECT ara.id,ara.account_id,ara.automation_managed,r.code AS role_code,e.employee_number,e.id AS employee_id FROM account_role_assignments ara
        JOIN roles r ON r.id=ara.role_id JOIN accounts a ON a.id=ara.account_id JOIN employees e ON e.id=a.employee_id
        WHERE ara.id=? AND ara.valid_to IS NULL`).get(assignmentId);
      if(!assignment) return json(res,404,{error:"Активное назначение роли не найдено."});
      if(assignment.automation_managed) return json(res,409,{error:"Эта роль выдана автоматически. Измените или приостановите правило назначения."});
      db.exec("BEGIN IMMEDIATE");
      try {
        const admins = assignment.role_code === "portal_admin" ? activePortalAdmins(db, now) : [];
        const revoked = db.prepare("UPDATE account_role_assignments SET valid_to=? WHERE id=? AND valid_to IS NULL").run(now,assignmentId);
        if (!revoked.changes) throw Object.assign(new Error("Назначение уже отозвано."), { status: 409 });
        assertPortalAdminRemains(db, admins, now);
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
          VALUES(?,?,?,'portal.role.revoked','account_role_assignment',?,?,?)`)
          .run(`audit-${randomBytes(10).toString("hex")}`,auth.employee.id,auth.employee.employeeNumber,assignmentId,
            JSON.stringify({employeeId:assignment.employee_id,employeeNumber:assignment.employee_number,roleCode:assignment.role_code}),now);
        db.exec("COMMIT"); return json(res,200,{revoked:true});
      } catch(error) { try{db.exec("ROLLBACK");}catch{} throw error; }
    }
    if (url.pathname.startsWith("/api/admin/employees/") && req.method === "PUT") {
      const id = decodeURIComponent(url.pathname.slice("/api/admin/employees/".length));
      if (!isPortalAdmin(getPortalSession(req))) return json(res,403,{error:"Требуются права администратора портала."});
      const body = await readJson(req,8*1024);
      const auth = getPortalSession(req);
      if (!isPortalAdmin(auth)) return json(res,403,{error:"Требуются права администратора портала."});
      const row = db.prepare("SELECT full_name,position_title,birth_date,org_unit_id,source_person_id FROM employees WHERE id=?").get(id);
      if (!row) return json(res,404,{error:"Сотрудник не найден."});
      const unitId = body.orgUnitId === undefined ? row.org_unit_id : body.orgUnitId || null;
      if (unitId && unitId !== row.org_unit_id && (typeof unitId !== "string" || !db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1").get(unitId))) {
        return json(res,400,{error:"Выберите действующее подразделение."});
      }
      const personId = typeof body.personId === "string" ? body.personId.trim() : body.personId;
      const personKey = personId === undefined || personId === "" ? null : manualRosterPersonKey(personId);
      if (personId !== undefined && personId !== "" && !personKey) return json(res,400,{error:"Проверьте постоянный кадровый ID."});
      if (personKey && row.source_person_id && row.source_person_id !== personKey) {
        return json(res,409,{error:"У сотрудника уже есть кадровый ID."});
      }
      if (personKey && db.prepare("SELECT 1 FROM employees WHERE source_person_id=? AND id<>?").get(personKey,id)) {
        return json(res,409,{error:"Этот кадровый ID уже связан с другим сотрудником."});
      }
      const next = { source_person_id: personKey || row.source_person_id, full_name: String(body.fullName || "").trim().slice(0,180), position_title: String(body.positionTitle || "").trim().slice(0,180) || null,
        birth_date: String(body.birthDate || "").trim().slice(0,40) || null, org_unit_id: unitId };
      if (!next.full_name) return json(res,400,{error:"ФИО обязательно."});
      const fields = Object.keys(next).filter(field => row[field] !== next[field]);
      const now = new Date().toISOString();
      if (!fields.length && body.orgUnitId === undefined) return json(res,200,{updated:true});
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare(`UPDATE employees SET full_name=?,position_title=?,birth_date=?,org_unit_id=?,source_person_id=?,
          source_attributes_json=CASE WHEN ? THEN json_remove(source_attributes_json,'$.Подразделение','$.подразделение') ELSE source_attributes_json END,
          updated_at=? WHERE id=?`)
          .run(next.full_name,next.position_title,next.birth_date,unitId,next.source_person_id,Number(body.orgUnitId !== undefined),now,id);
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
          VALUES(?,?,?,'employee.profile_edited','employee',?,?,?)`).run(randomUUID(),auth.employee.id,auth.employee.employeeNumber,id,JSON.stringify({fields}),now);
        db.exec("COMMIT");
      } catch (error) { db.exec("ROLLBACK"); throw error; }
      return json(res,200,{updated:true});
    }
    if (url.pathname.startsWith("/api/admin/employees/") && req.method === "DELETE") {
      const auth=getPortalSession(req); if(!auth||!isPortalAdmin(auth)) return json(res,403,{error:"Требуются права администратора портала."});
      const id=decodeURIComponent(url.pathname.slice("/api/admin/employees/".length));
      const now = new Date().toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        const admins = activePortalAdmins(db, now);
        const updated = db.prepare("UPDATE employees SET employment_status='inactive',updated_at=?,archived_at=COALESCE(archived_at,?) WHERE id=?").run(now,now,id);
        if (!updated.changes) throw Object.assign(new Error("Сотрудник не найден."), { status: 404 });
        assertPortalAdminRemains(db, admins, now);
        db.prepare("UPDATE registration_requests SET status='expired' WHERE employee_id=? AND status IN ('pending','approved','verified')").run(id);
        db.prepare("UPDATE portal_sessions SET revoked_at=? WHERE employee_id=? AND revoked_at IS NULL").run(now,id);
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,occurred_at)
          VALUES(?,?,?,'employee.archived','employee',?,?)`)
          .run(`audit-${randomBytes(12).toString("hex")}`,auth.employee.id,auth.employee.employeeNumber,id,now);
        db.exec("COMMIT");
      } catch (error) { db.exec("ROLLBACK"); throw error; }
      return json(res,200,{archived:true});
    }

    if (url.pathname === "/api/auth/registration-requests" && req.method === "POST") {
      if (!staffSessionsEnabled) return json(res, 503, { error: "Регистрация временно недоступна." });
      if (!requestUsesHttps(req) && !allowInsecureSessions) return json(res, 426, { error: "Для регистрации требуется HTTPS." });
      const body = await readJson(req, 8 * 1024);
      const contact = String(body?.contact || "").trim().slice(0,254);
      const email = contact.includes("@") ? contact.toLowerCase() : "";
      const phone = email ? "" : normalizePhone(contact);
      const type = email ? "email" : "phone";
      const hash = email ? sha256(email) : phoneFingerprint(phone);
      if (!hash) return json(res, 400, { error: "Введите корректный телефон или email." });
      const ip = String(req.headers["x-real-ip"] || req.socket.remoteAddress || "unknown").slice(0,150);
      if (!allowAuthAttempt(db,`registration-request:${ip}`,40)) return json(res,429,{error:"Слишком много запросов. Попробуйте через 15 минут."});
      const id = `registration-request-${randomBytes(12).toString("hex")}`;
      const token = randomBytes(32).toString("base64url");
      const now = new Date(), at = now.toISOString(), expires = new Date(+now+24*60*60*1000).toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        const employee = email
          ? db.prepare("SELECT id FROM employees WHERE lower(contact_email)=? AND employment_status='active'").get(email)
          : db.prepare("SELECT id FROM employees WHERE contact_phone_hash=? AND employment_status='active'").get(hash);
        if (!employee) throw Object.assign(new Error("Совпадение не найдено. Проверьте контакт или обратитесь к администратору."),{status:404});
        const account = db.prepare("SELECT id FROM accounts WHERE employee_id=? AND (password_hash IS NOT NULL OR status IN ('blocked','disabled'))").get(employee.id);
        if (account) throw Object.assign(new Error("Для этого сотрудника уже есть учётная запись. Войдите или обратитесь к администратору."),{status:409});
        const pending = db.prepare(`SELECT 1 FROM registration_requests WHERE employee_id=? AND status IN ('pending','approved','verified')
          AND expires_at>?`).get(employee.id,at);
        if (pending) throw Object.assign(new Error("Заявка уже есть. Откройте её в той же вкладке или попросите администратора отозвать её."),{status:409});
        db.prepare("UPDATE registration_requests SET status='expired' WHERE employee_id=? AND status IN ('pending','approved','verified')").run(employee.id);
        db.prepare(`INSERT INTO registration_requests(id,employee_id,contact_type,contact_hash,request_token_hash,status,expires_at,created_at)
          VALUES(?,?,?,?,?,'pending',?,?)`).run(id,employee.id,type,hash,sha256(token),expires,at);
        db.exec("COMMIT");
      } catch (error) { db.exec("ROLLBACK"); throw error; }
      return json(res,202,{requestToken:token,status:"pending",expiresAt:expires});
    }

    if (url.pathname === "/api/auth/registration-requests/status" && req.method === "POST") {
      if (!staffSessionsEnabled || !(requestUsesHttps(req) || allowInsecureSessions)) {
        return json(res,426,{error:"Регистрация недоступна в этом режиме подключения."});
      }
      const body = await readJson(req, 4 * 1024); const token = String(body?.requestToken || "");
      const request = db.prepare("SELECT status,expires_at FROM registration_requests WHERE request_token_hash=?").get(sha256(token));
      if (!request || request.expires_at <= new Date().toISOString()) return json(res,404,{error:"Заявка истекла. Начните регистрацию заново."});
      return json(res,200,{status:request.status});
    }

    if (url.pathname === "/api/auth/registration-requests/verify" && req.method === "POST") {
      if (!staffSessionsEnabled || !(requestUsesHttps(req) || allowInsecureSessions)) {
        return json(res,426,{error:"Регистрация недоступна в этом режиме подключения."});
      }
      const body = await readJson(req, 4 * 1024); const token = String(body?.requestToken || ""); const code = String(body?.code || "").trim();
      const request = db.prepare("SELECT * FROM registration_requests WHERE request_token_hash=? AND status IN ('approved','verified')").get(sha256(token));
      if (!request || request.expires_at <= new Date().toISOString()) return json(res,410,{error:"Заявка закрыта или истекла."});
      const actual=Buffer.from(sha256(`${request.code_salt}:${code}`),"hex"), expected=Buffer.from(request.code_hash||"","hex");
      if (!/^\d{8}$/.test(code) || actual.length!==expected.length || !timingSafeEqual(actual,expected)) {
        const attempts=request.attempts+1;
        db.prepare("UPDATE registration_requests SET attempts=?,status=? WHERE id=?").run(attempts,attempts>=5?"rejected":request.status,request.id);
        return json(res,attempts>=5?410:400,{error:attempts>=5?"Попытки закончились. Подайте новую заявку.":"Код неверный. Проверьте его и попробуйте ещё раз."});
      }
      db.prepare("UPDATE registration_requests SET status='verified',verified_at=? WHERE id=?").run(new Date().toISOString(),request.id);
      return json(res,200,{verified:true});
    }

    if (url.pathname === "/api/admin/registration/requests" && req.method === "GET") {
      const auth=getPortalSession(req); if(!auth||!isPortalAdmin(auth)) return json(res,403,{error:"Требуются права администратора портала."});
      const requests=db.prepare(`SELECT r.id,r.contact_type,r.status,r.created_at,r.expires_at,e.full_name,e.employee_number
        FROM registration_requests r JOIN employees e ON e.id=r.employee_id WHERE r.status IN ('pending','approved','verified')
          AND r.expires_at>? AND e.employment_status='active' ORDER BY r.status<>'pending',r.created_at,r.id`).all(new Date().toISOString());
      return json(res,200,{requests});
    }
    const registrationDecision = /^\/api\/admin\/registration\/requests\/(approve|reject)$/.exec(url.pathname)?.[1];
    if (registrationDecision && req.method === "POST") {
      if(!isPortalAdmin(getPortalSession(req))) return json(res,403,{error:"Требуются права администратора портала."});
      if (req.headers.origin && req.headers.origin !== `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`) {
        return json(res,403,{error:"Недопустимый источник запроса."});
      }
      const body=await readJson(req,4*1024);
      const auth=getPortalSession(req);
      if(!isPortalAdmin(auth)) return json(res,403,{error:"Требуются права администратора портала."});
      const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
      if (registrationDecision === "reject" && (!reason || reason.length > 300)) {
        return json(res,400,{error:"Укажите причину длиной до 300 символов."});
      }
      const now=new Date(), approvedAt=now.toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        const request=db.prepare(`SELECT r.*,e.full_name FROM registration_requests r JOIN employees e ON e.id=r.employee_id
          WHERE r.id=? AND r.status IN ('pending','approved','verified') AND r.expires_at>? AND e.employment_status='active'`)
          .get(String(body?.requestId||""),approvedAt);
        if (!request || registrationDecision === "approve" && request.status !== "pending") {
          throw Object.assign(new Error("Заявка уже обработана, истекла или не найдена."),{status:409});
        }
        if (registrationDecision === "reject") {
          db.prepare("UPDATE registration_requests SET status='rejected',code_salt=NULL,code_hash=NULL WHERE id=?").run(request.id);
          db.prepare(`UPDATE registration_invites SET status='revoked' WHERE employee_id=? AND code_salt=? AND code_hash=? AND status='pending'`)
            .run(request.employee_id,request.code_salt,request.code_hash);
          db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,reason,occurred_at)
            VALUES(?,?,?,'employee.registration_rejected','employee',?,?,?,?)`)
            .run(randomUUID(),auth.employee.id,auth.employee.employeeNumber,request.employee_id,JSON.stringify({requestId:request.id,status:request.status}),reason,approvedAt);
          db.exec("COMMIT");
          return json(res,200,{status:"rejected"});
        }
        const code=String(randomInt(0,100000000)).padStart(8,"0"), salt=randomBytes(16).toString("hex");
        const expiry=new Date(+now+24*60*60*1000).toISOString(), hash=sha256(`${salt}:${code}`);
        db.prepare("UPDATE registration_requests SET status='approved',code_salt=?,code_hash=?,approved_at=?,approved_by=?,expires_at=? WHERE id=?")
          .run(salt,hash,approvedAt,auth.employee.id,expiry,request.id);
        db.prepare("UPDATE registration_invites SET status='revoked' WHERE employee_id=? AND status='pending'").run(request.employee_id);
        db.prepare(`INSERT INTO registration_invites(id,employee_id,contact_type,contact_hash,code_salt,code_hash,status,expires_at,created_by,created_at)
          VALUES(?,?,?,?,?,?,'pending',?,?,?)`).run(`req-invite-${randomBytes(10).toString("hex")}`,request.employee_id,request.contact_type,request.contact_hash,salt,hash,expiry,auth.employee.id,approvedAt);
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,occurred_at)
          VALUES(?,?,?,'employee.registration_approved','employee',?,?)`)
          .run(randomUUID(),auth.employee.id,auth.employee.employeeNumber,request.employee_id,approvedAt);
        db.exec("COMMIT");
        return json(res,200,{code,employeeName:request.full_name,contactType:request.contact_type,expiresAt:expiry});
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    }

    if (url.pathname === "/api/admin/registration/invites" && req.method === "POST") {
      const auth = getPortalSession(req);
      if (!auth || !isPortalAdmin(auth)) return json(res, 403, { error: "Требуются права администратора портала." });
      const body = await readJson(req, 16 * 1024);
      const employee = db.prepare("SELECT id,full_name,contact_email,employment_status FROM employees WHERE id=?").get(String(body?.employeeId || ""));
      const contactType = body?.contactType === "phone" ? "phone" : "email";
      const fullEmployee = employee && db.prepare("SELECT contact_phone_hash FROM employees WHERE id=?").get(employee.id);
      if (!employee || employee.employment_status !== "active" || (contactType === "email" && !employee.contact_email) || (contactType === "phone" && !fullEmployee?.contact_phone_hash)) return json(res, 404, { error: "У сотрудника нет активного контакта выбранного типа в реестре." });
      const account = db.prepare("SELECT status,password_hash FROM accounts WHERE employee_id=?").get(employee.id);
      if (account?.status === "active" && account.password_hash) return json(res, 409, { error: "У сотрудника уже есть активная учётная запись." });
      const now = new Date(); const nowIso = now.toISOString();
      const code = String(randomInt(0, 100000000)).padStart(8, "0");
      const salt = randomBytes(16).toString("hex");
      const inviteId = `email-invite-${randomBytes(12).toString("hex")}`;
      const expiresAt = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
      const contactHash = contactType === "email" ? sha256(employee.contact_email.trim().toLowerCase()) : fullEmployee.contact_phone_hash;
      db.prepare("UPDATE registration_invites SET status='revoked' WHERE employee_id=? AND status='pending'").run(employee.id);
      db.prepare(`INSERT INTO registration_invites(id,employee_id,contact_type,contact_hash,code_salt,code_hash,status,expires_at,created_by,created_at)
        VALUES(?,?,?,?,?,?, 'pending',?,?,?)`).run(inviteId, employee.id, contactType, contactHash, salt, sha256(`${salt}:${code}`), expiresAt, auth.employee.id, nowIso);
      db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
        VALUES(?,?,?,'employee.registration_invite_created','employee',?,?,?)`)
        .run(`audit-${randomBytes(12).toString("hex")}`, auth.employee.id, auth.employee.employeeNumber, employee.id,
          JSON.stringify({ contactType, expiresAt }), nowIso);
      return json(res, 201, { employeeName: employee.full_name, contactType, email: contactType === "email" ? employee.contact_email : null, code, expiresAt });
    }

    if (["/api/auth/register", "/api/auth/email-register"].includes(url.pathname) && req.method === "POST") {
      if (portalMode !== "staff-preview" || !staffSessionsEnabled) return json(res, 503, { error: "Регистрация пока не включена." });
      if (!requestUsesHttps(req) && !allowInsecureSessions) return json(res, 426, { error: "Для регистрации требуется HTTPS." });
      const body = await readJson(req, 16 * 1024);
      const requestToken = typeof body?.requestToken === "string" ? body.requestToken : "";
      const contact = String(body?.contact || body?.email || "").trim().slice(0,254);
      const email = contact.includes("@") ? contact.toLowerCase() : "";
      const normalizedPhone = email ? "" : normalizePhone(contact);
      const contactType = email ? "email" : "phone";
      const contactHash = email ? sha256(email) : phoneFingerprint(normalizedPhone);
      const code = String(body?.code || "").trim();
      const password = String(body?.password || "");
      if ((requestToken ? !/^[A-Za-z0-9_-]{43}$/.test(requestToken) : !contactHash) ||
          !/^\d{8}$/.test(code) || password.length < 12 || password.length > 256) {
        return json(res,400,{error:"Подтвердите код из заявки и введите пароль от 12 до 256 символов."});
      }
      const ip = String(req.headers["x-real-ip"] || req.socket.remoteAddress || "unknown");
      const tokenHash = requestToken ? sha256(requestToken) : "";
      if (!allowAuthAttempt(db, `register:${ip}:${tokenHash || contactHash}`)) return json(res, 429, { error: "Слишком много попыток. Попробуйте через 15 минут." });
      const now = new Date(); const nowIso = now.toISOString();
      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(now.getTime() + sessionTtlHours * 60 * 60 * 1000).toISOString();
      let invite;
      db.exec("BEGIN IMMEDIATE");
      try {
        invite = db.prepare(`SELECT i.*,r.id AS request_id,e.contact_email,e.contact_phone_hash,
            a.id AS account_id,a.status AS account_status,a.password_hash AS existing_password_hash
          FROM registration_requests r JOIN registration_invites i ON i.employee_id=r.employee_id AND i.contact_type=r.contact_type
            AND i.contact_hash=r.contact_hash AND i.code_salt=r.code_salt AND i.code_hash=r.code_hash
          JOIN employees e ON e.id=r.employee_id AND e.employment_status='active'
          LEFT JOIN accounts a ON a.employee_id=e.id
          WHERE r.status='verified' AND r.expires_at>? AND i.status='pending' AND i.expires_at>?
            AND ${tokenHash ? "r.request_token_hash=?" : "r.contact_type=? AND r.contact_hash=?"}
          ORDER BY r.verified_at DESC,i.created_at DESC LIMIT 1`).get(nowIso,nowIso,...(tokenHash?[tokenHash]:[contactType,contactHash]));
        const verifiedEmail = invite?.contact_email?.trim().toLowerCase();
        const currentHash = invite?.contact_type === "email" && verifiedEmail ? sha256(verifiedEmail) : invite?.contact_phone_hash;
        if (!invite || currentHash !== invite.contact_hash || invite.existing_password_hash ||
            ["disabled","blocked"].includes(invite.account_status)) {
          throw Object.assign(new Error("Заявка уже закрыта или код отозван. Проверьте статус регистрации."),{status:410});
        }
        const expected = Buffer.from(invite.code_hash,"hex"), actual = Buffer.from(sha256(`${invite.code_salt}:${code}`),"hex");
        if (expected.length !== actual.length || !timingSafeEqual(expected,actual)) {
          const attempts = invite.attempt_count+1;
          db.prepare("UPDATE registration_invites SET attempt_count=?,status=? WHERE id=?")
            .run(attempts,attempts>=5?"revoked":"pending",invite.id);
          if (attempts>=5) db.prepare("UPDATE registration_requests SET status='rejected' WHERE id=?").run(invite.request_id);
          db.exec("COMMIT");
          return json(res,attempts>=5?410:400,{error:attempts>=5?"Попытки закончились. Подайте новую заявку.":"Код не совпал. Проверьте статус и введите код ещё раз."});
        }
        const employeeRoleId = "role-employee";
        db.prepare(`INSERT INTO roles(id,code,name,description,system_role,active,created_at,updated_at)
          VALUES(?, 'employee', 'Сотрудник', 'Базовая роль сотрудника', 1, 1, ?, ?) ON CONFLICT(code) DO NOTHING`).run(employeeRoleId, nowIso, nowIso);
        const role = db.prepare("SELECT id FROM roles WHERE code='employee'").get();
        const accountId = invite.account_id || `account:${invite.employee_id}`;
        const login = invite.contact_type === "email" ? verifiedEmail : `phone:${invite.contact_hash}`;
        db.prepare(`INSERT INTO accounts(id,employee_id,login,password_hash,status,verified_at,password_changed_at,created_at,updated_at)
          VALUES(?,?,?,?, 'active',?,?,?,?) ON CONFLICT(employee_id) DO UPDATE SET login=excluded.login,password_hash=excluded.password_hash,
          status='active',verified_at=excluded.verified_at,password_changed_at=excluded.password_changed_at,failed_login_count=0,locked_until=NULL,updated_at=excluded.updated_at`)
          .run(accountId, invite.employee_id, login, hashPassword(password), nowIso, nowIso, nowIso, nowIso);
        const account = db.prepare("SELECT id FROM accounts WHERE employee_id=?").get(invite.employee_id);
        db.prepare(`INSERT INTO account_role_assignments(id,account_id,role_id,assignment_source,assigned_by,valid_from,created_at)
          SELECT ?,?,?,'rule','manual-contact-registration',?,? WHERE NOT EXISTS (
            SELECT 1 FROM account_role_assignments WHERE account_id=? AND role_id=? AND valid_to IS NULL
          )`).run(`role-assignment-${randomBytes(12).toString("hex")}`, account.id, role.id, nowIso, nowIso, account.id, role.id);
        db.prepare("UPDATE registration_invites SET status='used',consumed_at=? WHERE id=? AND status='pending'").run(nowIso, invite.id);
        db.prepare("UPDATE registration_requests SET status='completed',completed_at=? WHERE id=?").run(nowIso,invite.request_id);
        savePortalSession(db, { tokenHash:sha256(token), employeeId:invite.employee_id,
          now:nowIso, expiresAt, userAgent:req.headers["user-agent"] });
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
          VALUES(?,?,?,'employee.account_registered','account',?,?,?)`)
          .run(`audit-${randomBytes(12).toString("hex")}`, invite.employee_id, login, account.id,
            JSON.stringify({ method: "manual_contact_invite", contactType:invite.contact_type }), nowIso);
        db.exec("COMMIT");
      } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
      const account = db.prepare("SELECT id FROM accounts WHERE employee_id=?").get(invite.employee_id);
      return json(res, 201, { authenticated: true, employee: employeeProfile(invite.employee_id, account.id, nowIso), expiresAt,
        sessionRemainingMs:remainingSessionMs(nowIso, expiresAt) }, {
        "Set-Cookie": sessionCookie(req, token, sessionTtlHours * 60 * 60),
      });
    }

    if (url.pathname === "/api/auth/telegram/challenges" && req.method === "POST") {
      if (!telegramRegistrationEnabled) return json(res, 503, { error: "Telegram verification is not configured" });
      const body = await readJson(req, 16 * 1024);
      const employeeNumber = String(body?.employeeNumber || "").trim().slice(0, 80);
      if (!employeeNumber) return json(res, 400, { error: "Enter your employee number" });
      const ip = String(req.headers["x-real-ip"] || req.socket.remoteAddress || "unknown");
      const rateKey = sha256(`${ip}|${employeeNumber.toLowerCase()}`);
      for (const [key, value] of registrationRate) if (Date.now() - value.start > registrationWindowMs) registrationRate.delete(key);
      if (!limitRegistration(rateKey)) return json(res, 429, { error: "Too many registration attempts. Try again in 15 minutes." });

      expireChallenges();
      const employee = db.prepare("SELECT id FROM employees WHERE employee_number=? AND employment_status='active'").get(employeeNumber);
      const token = randomBytes(32).toString("base64url");
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
      db.prepare("INSERT INTO auth_challenges(token_hash,employee_id,status,expires_at,created_at) VALUES(?,?, 'pending', ?, ?)")
        .run(sha256(token), employee?.id || null, expiresAt, now.toISOString());
      const deepLink = `https://t.me/${telegramBotUsername}?start=${encodeURIComponent(token)}`;
      return json(res, 201, { message: "If an active employee record is found, verify the phone number registered in the HR system.", token, deepLink, expiresInSeconds: 600 });
    }

    const telegramStatus = url.pathname.match(/^\/api\/auth\/telegram\/challenges\/([A-Za-z0-9_-]{30,100})$/);
    if (telegramStatus && req.method === "GET") {
      const challenge = db.prepare("SELECT status, expires_at FROM auth_challenges WHERE token_hash=?").get(sha256(telegramStatus[1]));
      if (!challenge) return json(res, 404, { status: "unknown" });
      if (["pending", "waiting_contact"].includes(challenge.status) && challenge.expires_at <= new Date().toISOString()) {
        db.prepare("UPDATE auth_challenges SET status='expired' WHERE token_hash=?").run(sha256(telegramStatus[1]));
        return json(res, 200, { status: "expired" });
      }
      return json(res, 200, { status: challenge.status });
    }

    const sessionExchange = url.pathname.match(/^\/api\/auth\/telegram\/challenges\/([A-Za-z0-9_-]{30,100})\/session$/);
    if (sessionExchange && req.method === "POST") {
      if (req.headers.origin) {
        let origin;
        try { origin = new URL(req.headers.origin); } catch { return json(res, 403, { error: "Origin not allowed" }); }
        const expectedHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
        if (!expectedHost || origin.host.toLowerCase() !== expectedHost.toLowerCase()) return json(res, 403, { error: "Origin not allowed" });
      }
      if (!staffSessionsEnabled) return json(res, 503, { error: "Personal sessions are disabled until employee data isolation is enabled" });
      if (!requestUsesHttps(req) && !allowInsecureSessions) return json(res, 426, { error: "HTTPS is required to create a personal session" });
      const tokenHash = sha256(sessionExchange[1]);
      const now = new Date();
      const nowIso = now.toISOString();
      const challenge = db.prepare("SELECT * FROM auth_challenges WHERE token_hash=?").get(tokenHash);
      if (!challenge || challenge.status !== "verified" || challenge.expires_at <= nowIso || challenge.session_issued_at) {
        return json(res, 409, { error: "Verification challenge cannot be exchanged for a session" });
      }
      const employee = db.prepare(`SELECT e.id,e.employment_status,a.id AS account_id,a.status AS account_status
        FROM employees e JOIN accounts a ON a.employee_id=e.id WHERE e.id=?`).get(challenge.employee_id);
      if (!employee || employee.employment_status !== "active" || employee.account_status !== "active") {
        return json(res, 403, { error: "Employee account is not active" });
      }
      const rawSessionToken = randomBytes(32).toString("base64url");
      const sessionExpires = new Date(now.getTime() + sessionTtlHours * 60 * 60 * 1000).toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        const publicId = savePortalSession(db, { tokenHash:sha256(rawSessionToken), employeeId:employee.id,
          now:nowIso, expiresAt:sessionExpires, userAgent:req.headers["user-agent"] });
        const update = db.prepare("UPDATE auth_challenges SET session_issued_at=? WHERE token_hash=? AND status='verified' AND session_issued_at IS NULL")
          .run(nowIso, tokenHash);
        if (update.changes !== 1) throw new Error("Challenge already exchanged");
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
          VALUES(?,?,?,'portal_session_issued','session',?,?,?)`)
          .run(`audit-${randomBytes(12).toString("hex")}`, employee.id, employee.employee_number, publicId,
            JSON.stringify({ expiresAt: sessionExpires, method: "telegram_verified_phone" }), nowIso);
        db.exec("COMMIT");
      } catch (error) {
        try { db.exec("ROLLBACK"); } catch {}
        if (error.message === "Challenge already exchanged") return json(res, 409, { error: "Verification challenge has already been used" });
        throw error;
      }
      return json(res, 200, { authenticated: true, expiresAt: sessionExpires, employee: employeeProfile(employee.id, employee.account_id, nowIso),
        sessionRemainingMs:remainingSessionMs(nowIso, sessionExpires) }, {
        "Set-Cookie": sessionCookie(req, rawSessionToken, sessionTtlHours * 60 * 60),
      });
    }

    if (url.pathname === "/api/auth/login" && req.method === "POST") {
      if (portalMode !== "staff-preview" || !staffSessionsEnabled) return json(res, 503, { error: "Personal sign-in is not enabled" });
      if (!requestUsesHttps(req) && !allowInsecureSessions) return json(res, 426, { error: "HTTPS is required to create a personal session" });
      if (req.headers.origin) {
        let origin;
        try { origin = new URL(req.headers.origin); } catch { return json(res, 403, { error: "Origin not allowed" }); }
        if (origin.host !== req.headers.host) return json(res, 403, { error: "Origin not allowed" });
      }
      const body = await readJson(req, 16 * 1024);
      const identifier = String(body?.identifier || body?.email || "").trim().toLowerCase().slice(0, 254);
      const loginEmail = identifier.includes("@") ? identifier : "";
      const loginName = loginEmail || (/^[a-z][a-z0-9._-]{2,63}$/.test(identifier) ? identifier : "");
      const loginPhone = loginName ? "" : normalizePhone(identifier);
      const loginPhoneHash = loginPhone ? phoneFingerprint(loginPhone) : "";
      const password = String(body?.password || "");
      if (!identifier || !password) return json(res, 400, { error: "Введите логин, телефон или email и пароль" });
      if (pendingLoginChecks >= maxPendingLoginChecks) {
        return json(res,503,{error:"Много одновременных запросов на вход. Повторите попытку через несколько секунд."},{"Retry-After":"2"});
      }
      const ip = String(req.headers["x-real-ip"] || req.socket.remoteAddress || "unknown");
      if (!allowAuthAttempt(db, `login:${ip}:${identifier}`)) return json(res, 429, { error: "Слишком много попыток входа. Попробуйте через 15 минут." });

      const lookup = db.prepare(`SELECT a.*,e.id AS employee_id,e.employee_number,e.employment_status
        FROM accounts a JOIN employees e ON e.id=a.employee_id
        WHERE (?<>'' AND lower(a.login)=?) OR (?<>'' AND lower(e.contact_email)=?) OR (?<>'' AND e.contact_phone_hash=?)`);
      const params = [loginName,loginName,loginEmail,loginEmail,loginPhoneHash,loginPhoneHash];
      const initial = lookup.get(...params);
      const rejected = {error:"Логин, телефон, email или пароль указаны неверно"};
      if (!canSignIn(initial)) return json(res,401,rejected);
      const matches = await passwordMatchesForLogin(password,initial.password_hash);
      if (deploymentPending()) return json(res,503,{error:"Портал обновляется. Повторите попытку через минуту."},{"Retry-After":"60"});
      const now = new Date();
      const nowIso = now.toISOString();
      const rawSessionToken = randomBytes(32).toString("base64url");
      const sessionExpires = new Date(now.getTime() + sessionTtlHours * 60 * 60 * 1000).toISOString();
      let account;
      db.exec("BEGIN IMMEDIATE");
      try {
        account = lookup.get(...params);
        if (!canSignIn(account,now.getTime()) || account.id !== initial.id || account.password_hash !== initial.password_hash) {
          db.exec("COMMIT");
          return json(res,401,rejected);
        }
        if (!matches) {
          const failures = Number(account.failed_login_count || 0) + 1;
          const nextLock = failures >= 5 ? new Date(now.getTime() + 15 * 60 * 1000).toISOString() : null;
          db.prepare("UPDATE accounts SET failed_login_count=?,locked_until=?,updated_at=? WHERE id=?")
            .run(failures,nextLock,nowIso,account.id);
          db.exec("COMMIT");
          return json(res,401,rejected);
        }
        db.prepare("UPDATE accounts SET failed_login_count=0,locked_until=NULL,last_login_at=?,updated_at=? WHERE id=?")
          .run(nowIso, nowIso, account.id);
        const publicId = savePortalSession(db, { tokenHash:sha256(rawSessionToken), employeeId:account.employee_id,
          now:nowIso, expiresAt:sessionExpires, userAgent:req.headers["user-agent"] });
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
          VALUES(?,?,?,'portal_session_issued','session',?,?,?)`)
          .run(`audit-${randomBytes(12).toString("hex")}`, account.employee_id, account.login,
            publicId, JSON.stringify({ expiresAt: sessionExpires, method: "email_password" }), nowIso);
        db.exec("COMMIT");
      } catch (error) {
        try { db.exec("ROLLBACK"); } catch {}
        throw error;
      }
      return json(res, 200, { authenticated: true, expiresAt: sessionExpires, employee: employeeProfile(account.employee_id, account.id, nowIso),
        sessionRemainingMs:remainingSessionMs(nowIso, sessionExpires) }, {
        "Set-Cookie": sessionCookie(req, rawSessionToken, sessionTtlHours * 60 * 60),
      });
    }

    if (url.pathname === "/api/auth/me" && req.method === "GET") {
      const auth = getPortalSession(req);
      if (!auth) return json(res, 401, { authenticated: false });
      return json(res, 200, { authenticated: true, employee: auth.employee, expiresAt: auth.session.expiresAt,
        sessionRemainingMs:remainingSessionMs(auth.session.lastSeenAt, auth.session.expiresAt) });
    }

    if (url.pathname === "/api/auth/logout" && req.method === "POST") {
      const auth = getPortalSession(req);
      if (auth) {
        const now = new Date().toISOString();
        db.prepare("UPDATE portal_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL").run(now, auth.session.tokenHash);
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,occurred_at)
          VALUES(?,?,?,'portal_session_revoked','session',?,?)`)
          .run(`audit-${randomBytes(12).toString("hex")}`, auth.employee.id, auth.employee.employeeNumber, auth.session.publicId, now);
      }
      return json(res, 200, { loggedOut: true }, { "Set-Cookie": sessionCookie(req, "", 0) });
    }

    if (url.pathname.startsWith("/api/portal/")) {
      if (!["GET", "HEAD"].includes(req.method) && req.headers.origin) {
        const expectedOrigin = `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`;
        if (req.headers.origin !== expectedOrigin) return json(res, 403, { error: "Origin not allowed" });
      }
      if (url.pathname === "/api/portal/profile/password" && req.method === "POST") {
        if (!staffSessionsEnabled || !(requestUsesHttps(req) || allowInsecureSessions)) {
          return json(res, 403, { error: "Смена пароля недоступна в этом режиме подключения." });
        }
        if (!getPortalSession(req)) return json(res, 401, { error: "Войдите в портал." });
        const body = await readJson(req, 32 * 1024);
        const auth = getPortalSession(req);
        if (!auth) return json(res, 401, { error: "Войдите в портал." });
        const { currentPassword, newPassword } = body || {};
        if (typeof currentPassword !== "string" || !currentPassword || currentPassword.length > 4096 ||
            typeof newPassword !== "string" || newPassword.length < 12 || newPassword.length > 256) {
          return json(res, 400, { error: "Введите текущий пароль и новый пароль длиной от 12 до 256 символов." });
        }
        if (currentPassword === newPassword) return json(res, 400, { error: "Новый пароль должен отличаться от текущего." });
        if (!allowAuthAttempt(db, `password-change:${auth.employee.id}`)) {
          return json(res, 429, { error: "Слишком много попыток. Попробуйте через 15 минут." });
        }
        const account = db.prepare("SELECT password_hash FROM accounts WHERE employee_id=? AND status='active'").get(auth.employee.id);
        if (!account?.password_hash) return json(res, 409, { error: "У этой учётной записи нет локального пароля." });
        if (!passwordMatches(currentPassword, account.password_hash)) return json(res, 403, { error: "Текущий пароль неверен." });

        const hash = hashPassword(newPassword);
        const now = new Date().toISOString();
        const token = randomBytes(32).toString("base64url");
        db.exec("BEGIN IMMEDIATE");
        try {
          const changed = db.prepare(`UPDATE accounts SET password_hash=?,password_changed_at=?,updated_at=?,failed_login_count=0,locked_until=NULL
            WHERE employee_id=? AND password_hash=? AND status='active'`).run(hash, now, now, auth.employee.id, account.password_hash);
          if (!changed.changes) throw Object.assign(new Error("Пароль уже изменился. Войдите снова."), { status: 409 });
          db.prepare("UPDATE portal_sessions SET revoked_at=? WHERE employee_id=? AND revoked_at IS NULL").run(now, auth.employee.id);
          savePortalSession(db, { tokenHash:sha256(token), employeeId:auth.employee.id,
            now, expiresAt:auth.session.expiresAt, userAgent:req.headers["user-agent"] });
          db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,occurred_at)
            VALUES(?,?,?,'profile.password.changed','employee',?,?)`)
            .run(randomUUID(), auth.employee.id, auth.employee.employeeNumber, auth.employee.id, now);
          db.exec("COMMIT");
        } catch (failure) { db.exec("ROLLBACK"); throw failure; }
        const ttl = Math.max(1, Math.floor((Date.parse(auth.session.expiresAt) - Date.parse(now)) / 1000));
        return json(res, 200, { changed: true }, { "Set-Cookie": sessionCookie(req, token, ttl) });
      }
      const auth = staffSessionsEnabled ? getPortalSession(req) : null;
      if (url.pathname === profileSessionsPath || url.pathname.startsWith(`${profileSessionsPath}/`)) {
        if (!requestUsesHttps(req) && !allowInsecureSessions) {
          return json(res, 403, { error: "Управление сеансами недоступно в этом режиме подключения." });
        }
        return await handleProfileSessions({ db, req, res, url, json, auth, readJson });
      }
      if (url.pathname === "/api/portal/manage/audit" && req.method === "GET") {
        if (!auth) return json(res, 401, { error: "Войдите в портал." });
        if (!isPortalAdmin(auth)) return json(res, 403, { error: "Требуются права администратора портала." });
        return json(res, 200, listAdminAudit(db, url.searchParams));
      }
      if (/^\/api\/portal\/manage\/dashboard(?:\/|$)/.test(url.pathname)) {
        return await handleDashboardPolicy({ db, req, res, url, json, readJson,
          recheck: () => staffSessionsEnabled ? getPortalSession(req) : null,
          previewFor: (employeeId, policy) => {
            const account = db.prepare(`SELECT a.id FROM accounts a JOIN employees e ON e.id=a.employee_id
              WHERE e.id=? AND e.employment_status='active' AND a.status='active'`).get(employeeId);
            if (!account) return null;
            const employee = employeeProfile(employeeId, account.id);
            return staffDashboard(db, employee, motivationEnabled(), gatewaySettings.sources, policy).feed;
          } });
      }
      if (url.pathname.startsWith("/api/portal/manage/kpi/")) {
        return await handleTurnoverImport({db,req,res,url,json,readJson,getAdmin:()=>{
          const session = staffSessionsEnabled ? getPortalSession(req) : null;
          return isPortalAdmin(session) ? session.employee : null;
        }});
      }
      if (/^\/api\/portal\/manage\/learning-cells(?:\/|$)/.test(url.pathname)) {
        return await handleLearningCells({db,req,res,url,json,readJson,materialsDir,recheck:()=>getPortalSession(req)});
      }
      if (url.pathname === "/api/portal/manage/learning-content-quality") {
        return handleLearningContentQuality({db,req,res,url,json,auth});
      }
      if (url.pathname === gatewayAdminPath || url.pathname === gatewayReturnPath) {
        if (req.method !== "GET" && req.headers.origin && req.headers.origin !== `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`) {
          return json(res,403,{error:"Недопустимый источник запроса."});
        }
        return await handleGatewayAdmin({db,auth,req,res,url,json,settings:gatewaySettings,readJson,recheck:()=>getPortalSession(req)});
      }
      if (/^\/api\/portal\/tasks(?:\/|$)/.test(url.pathname)) {
        return await handlePracticalTasks({ db, auth, req, res, url, json, readJson, readBytes, recheck: () => getPortalSession(req) });
      }
      if (/^\/api\/portal\/(?:manage\/)?recommendations(?:\/|$)/.test(url.pathname)) {
        return await handleRecommendations({ db, auth, req, res, url, json, readJson,
          recheck: () => getPortalSession(req), sources: gatewaySettings.sources });
      }
      if (/^\/api\/portal\/(?:profile\/services|manage\/employee-services)(?:\/|$)/.test(url.pathname)) {
        return await handleEmployeeServices({ db, auth, req, res, url, json, readJson, readBytes, secure: requestUsesHttps(req), recheck: () => getPortalSession(req) });
      }
      if (/^\/api\/portal\/notifications(?:\/|$)/.test(url.pathname)) {
        return await handleNotifications({ db, auth, req, res, url, json, readJson, recheck:() => getPortalSession(req) });
      }
      if (/^\/api\/portal\/(?:manage\/)?thanks(?:\/|$)/.test(url.pathname)) {
        return await handlePeerThanks({ db, req, res, url, json, readJson,
          recheck: () => staffSessionsEnabled ? getPortalSession(req) : null });
      }
      if (/^\/api\/portal\/(?:manage\/)?calendar\/birthdays(?:\/|$)/.test(url.pathname)) {
        return await handleBirthdayPanel({ db, req, res, url, json, readJson,
          recheck: () => staffSessionsEnabled ? getPortalSession(req) : null,
          avatarFor: employeeId => getStaffAvatar(db, employeeId) });
      }
      if (url.pathname === "/api/portal/calendar" || /^\/api\/portal\/manage\/calendar(?:\/|$)/.test(url.pathname)) {
        return await handleCalendar({ db, auth, req, res, url, json, readJson });
      }
      return await handleStaffPortal({ db, auth, req, res, url, json, readJson, motivationEnabled: motivationEnabled(),
        recommendationSources: gatewaySettings.sources });
    }

    if (url.pathname.startsWith("/api/library/")) {
      return await handleLibraryRequest({ req, res, url, db, auth: getPortalSession(req), portalMode, json, readJson, materialsDir,
        recheck: () => getPortalSession(req) });
    }
    if (["/api/learning/reports", "/api/learning/reports/options", "/api/learning/reports/weekly-overdue",storeAnalyticsPath,
      `${storeAnalyticsPath}/profile`].includes(url.pathname) && req.method === "GET") {
      const auth = staffSessionsEnabled ? getPortalSession(req) : null;
      if (!auth) return json(res, 401, { error: "Войдите в портал." });
      const reports = url.pathname.startsWith(storeAnalyticsPath) ? handleStoreAnalytics : handleLearningReports;
      return await reports({ db, res, url, auth, json,
        openReader: () => new DatabaseSync(databasePath, { readOnly: true }) });
    }

    if (url.pathname.startsWith("/api/learning/")) {
      const auth = getPortalSession(req);
      if (portalMode === "staff-preview" && /^\/api\/learning\/(?:weekly(?:\/|$)|manage\/weekly(?:\/|$))/.test(url.pathname)) {
        if (req.method !== "GET" && req.headers.origin && req.headers.origin !== `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`) {
          return json(res,403,{error:"Недопустимый источник запроса."});
        }
        return await handleWeeklyLearning({ db,req,res,url,json,readJson,recheck:()=>getPortalSession(req) });
      }
      if (portalMode === "staff-preview" && /^\/api\/learning\/report-schedules(?:\/|$)/.test(url.pathname)) {
        if (req.method !== "GET" && req.headers.origin && req.headers.origin !== `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`) {
          return json(res, 403, { error: "Недопустимый источник запроса." });
        }
        return await handleScheduledReports({ db, req, res, url, json, readJson, recheck: () => getPortalSession(req),
          openReader: () => new DatabaseSync(databasePath, { readOnly: true }) });
      }
      if (portalMode === "staff-preview" && /^\/api\/learning\/assignment-batches(?:\/|$)/.test(url.pathname)) {
        if (req.method !== "GET" && req.headers.origin && req.headers.origin !== `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`) {
          return json(res, 403, { error: "Недопустимый источник запроса." });
        }
        return await handleAssignmentBatches({ db, req, res, url, json, readJson, recheck: () => getPortalSession(req) });
      }
      if (portalMode === "staff-preview" && /^\/api\/learning\/(?:manage\/)?certificates(?:\/|$)/.test(url.pathname)) {
        return await handleLearningCertificates({ db, auth, req, res, url, json, readJson, recheck: () => getPortalSession(req) });
      }
      if (/^\/api\/learning\/manage\/automation(?:\/|$)/.test(url.pathname)) {
        return await handleLearningAutomation({ db, auth, req, res, url, json, readJson });
      }
      if (await handleLearningRequest({ req, res, url, db, auth, portalMode, json, readJson, materialsDir, recheck: () => getPortalSession(req) })) return;
    }

    const reconciliationPath = "/api/admin/motivation/reconciliation";
    const runReconciliation = url.pathname === `${reconciliationPath}/run` && req.method === "POST";
    if (runReconciliation || (url.pathname === reconciliationPath && req.method === "GET")) {
      if (!isPortalAdmin(getPortalSession(req))) return json(res,403,{error:"Требуются права администратора портала."});
      if (runReconciliation) {
        if (req.headers.origin && req.headers.origin !== `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`) {
          return json(res,403,{error:"Недопустимый источник запроса."});
        }
        runMotivationReconciliation(db, "manual");
      }
      return json(res, 200, readMotivationReconciliation(db, url.searchParams));
    }

    if (url.pathname === "/api/admin/runtime" && req.method === "GET") {
      if (!isPortalAdmin(getPortalSession(req))) return json(res,403,{error:"Требуются права администратора портала."});
      const [backup, materials, learningViewers] = await Promise.all([
        backupStatus(process.env.PORTAL_BACKUP_DIRECTORY,Date.now(),process.env.PORTAL_BACKUP_MAX_AGE_HOURS), readMaterialsStatus(),
        learningViewerStatus(),
      ]);
      if (!isPortalAdmin(getPortalSession(req))) return json(res,403,{error:"Требуются права администратора портала."});
      const bytes = file => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
      const disk = fs.statfsSync(dataDir);
      const schemaVersion = db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get().version;
      return json(res, 200, { release, schemaVersion, nodeVersion: process.versions.node,
        workersEnabled: staffSessionsEnabled, jobs: runtimeStatus.snapshot(), backup, materials, learningViewers, learningViewerVersions,
        video:{...learningVideoStatus(db),workers:1,cpu:availableParallelism(),memoryBytes:totalmem()},
        storage: { databaseBytes: bytes(databasePath), walBytes: bytes(databasePath + "-wal"), freeBytes: disk.bavail * disk.bsize } });
    }

    if (url.pathname === "/api/modules" && req.method === "GET") {
      return json(res,200,{motivationEnabled:motivationEnabled()});
    }

    if (url.pathname === "/api/admin/modules/motivation" && req.method === "PUT") {
      const auth=getPortalSession(req); if(!auth||!isPortalAdmin(auth)) return json(res,403,{error:"Требуются права администратора портала."});
      const body=await readJson(req,2*1024); if(typeof body?.enabled!=="boolean") return json(res,400,{error:"Не задано состояние блока мотивации."});
      const now=new Date().toISOString(), before=motivationEnabled(), enabled=body.enabled;
      db.prepare("INSERT INTO portal_settings(setting_key,setting_value,updated_at) VALUES('motivation.enabled',?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at")
        .run(String(enabled),now);
      db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,after_json,occurred_at)
        VALUES(?,?,?,'portal.module_toggled','module','motivation',?,?,?)`)
        .run(`audit-${randomBytes(10).toString("hex")}`,auth.employee.id,auth.employee.employeeNumber,JSON.stringify({enabled:before}),JSON.stringify({enabled}),now);
      return json(res,200,{motivationEnabled:enabled});
    }

    const auctionPath = /^\/api\/(?:admin\/)?motivation\/auctions(?:\/|$)/.test(url.pathname);
    const competitionPath = /^\/api\/(?:admin\/)?motivation\/competitions(?:\/|$)/.test(url.pathname);
    const campaignPath = /^\/api\/(?:admin\/)?motivation\/campaigns(?:\/|$)/.test(url.pathname);
    if (campaignPath) {
      if (req.method !== "GET" && req.headers.origin && req.headers.origin !== `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`) {
        return json(res,403,{error:"Недопустимый источник запроса."});
      }
      return await handleCampaigns({db,req,res,url,json,readJson,recheck:()=>staffSessionsEnabled ? getPortalSession(req) : null,
        openReader:()=>new DatabaseSync(databasePath,{readOnly:true})});
    }
    if (portalMode === "staff-preview" && /^\/api\/admin\/motivation\/achievements(?:\/|$)/.test(url.pathname)) {
      if (req.method !== "GET" && req.headers.origin && req.headers.origin !== `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`) {
        return json(res, 403, { error: "Недопустимый источник запроса." });
      }
      return await handleAchievementCatalog({ db, req, res, url, json, readJson, recheck: () => getPortalSession(req), isAdmin: isPortalAdmin });
    }
    if (portalMode === "staff-preview" && /^\/api\/(?:admin\/)?motivation\/transfers(?:\/|$)/.test(url.pathname)) {
      if (req.method !== "GET" && req.headers.origin && req.headers.origin !== `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`) {
        return json(res, 403, { error: "Недопустимый источник запроса." });
      }
      return await handlePointTransfers({ db, req, res, url, json, readJson, recheck: () => getPortalSession(req), isAdmin: isPortalAdmin });
    }
    if (auctionPath || competitionPath || ["/api/admin/motivation/rules", "/api/admin/motivation/events"].includes(url.pathname) || url.pathname.startsWith("/api/admin/motivation/rules/")) {
      const auth = staffSessionsEnabled ? getPortalSession(req) : null;
      if (!auth) return json(res, 401, { error: "Войдите в портал." });
      if (req.method !== "GET" && req.headers.origin) {
        const origin = `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`;
        if (req.headers.origin !== origin) return json(res, 403, { error: "Origin not allowed" });
      }
      const handler = competitionPath ? handleCompetitions : auctionPath ? handleAuctions : handleMotivationRules;
      return await handler({ db, auth, req, res, url, json, readJson });
    }

    const rewardPhoto = /^\/api\/motivation\/rewards\/([A-Za-z0-9_-]{1,140})\/photo$/.exec(url.pathname);
    if (rewardPhoto && req.method === "GET") {
      const auth = getPortalSession(req);
      if (!auth) return json(res, 401, { error: "Войдите в портал." });
      return serveRewardPhoto(db, rewardPhoto[1], hasPermission(auth.employee,"rewards.catalog",{global:true}), motivationEnabled(), res);
    }

    if (req.headers.origin && !["GET", "HEAD"].includes(req.method) &&
        (url.pathname === "/api/motivation/redeem" || /^\/api\/admin\/motivation\/(?:rewards|redemptions)(?:\/|$)/.test(url.pathname))) {
      const origin = `${requestUsesHttps(req) ? "https" : "http"}://${req.headers.host}`;
      if (req.headers.origin !== origin) return json(res, 403, { error: "Origin not allowed" });
    }
    if (url.pathname === "/api/motivation/summary" && req.method === "GET") {
      const auth=getPortalSession(req); if(!auth) return json(res,401,{error:"Войдите в портал."});
      if(!motivationEnabled()&&!isPortalAdmin(auth)) return json(res,404,{error:"Раздел мотивации временно отключён."});
      const employeeId=auth.employee.id;
      const wallet=db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(employeeId);
      const ledger=db.prepare("SELECT id,delta,balance_after,event_type,description,occurred_at FROM points_ledger WHERE employee_id=? ORDER BY occurred_at DESC LIMIT 100").all(employeeId);
      const rewards=db.prepare(`SELECT r.id,r.title,r.category,r.points_cost,r.metadata_json,r.description,r.fulfillment_terms,r.offer_revision,r.fulfillment_kind,
        EXISTS(SELECT 1 FROM reward_photos f WHERE f.reward_id=r.id) AS has_photo,COALESCE(i.quantity_available-i.quantity_reserved,0) AS available
        FROM rewards r LEFT JOIN reward_inventory i ON i.reward_id=r.id WHERE r.active=1 ORDER BY r.category,r.points_cost,r.title`).all()
        .map(item=>({...item,metadata:JSON.parse(item.metadata_json||"{}")}));
      const redemptions=db.prepare(`SELECT rr.id,rr.status,rr.points_cost_snapshot,rr.requested_at,rr.processed_at,
        COALESCE(rr.title_snapshot,r.title) AS title,r.category,rr.fulfillment_terms_snapshot AS fulfillment_terms,
        rr.fulfillment_kind,rr.privilege_date,rr.privilege_confirmation
        FROM reward_redemptions rr JOIN rewards r ON r.id=rr.reward_id WHERE rr.employee_id=? ORDER BY rr.requested_at DESC LIMIT 100`).all(employeeId);
      return json(res,200,{balance:Number(wallet?.balance||0),ledger,rewards,redemptions,showPointTransfers:showPointTransfers(db,employeeId)});
    }

    if (url.pathname === "/api/motivation/redeem" && req.method === "POST") {
      if(!getPortalSession(req)) return json(res,401,{error:"Войдите в портал."});
      const body=await readJson(req,4*1024), rewardId=String(body?.rewardId||"");
      const auth=getPortalSession(req); if(!auth) return json(res,401,{error:"Войдите в портал."});
      const requestKey = body?.requestKey ?? null;
      const offerRevision = body?.offerRevision;
      if (offerRevision !== undefined && (!Number.isSafeInteger(offerRevision) || offerRevision < 1)) {
        return json(res, 400, { error: "Обновите карточку награды." });
      }
      if (requestKey !== null && (typeof requestKey !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestKey))) {
        return json(res, 400, { error: "Некорректный номер заявки." });
      }
      const now=new Date().toISOString(), redemptionId=`redemption-${randomBytes(12).toString("hex")}`;
      db.exec("BEGIN IMMEDIATE");
      try {
        const previous = requestKey ? db.prepare(`SELECT id,reward_id,status FROM reward_redemptions
          WHERE employee_id=? AND request_key=?`).get(auth.employee.id, requestKey) : null;
        if (previous) {
          if (previous.reward_id !== rewardId) throw Object.assign(new Error("Этот номер заявки относится к другой награде."), { status: 409 });
          const balance = db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(auth.employee.id)?.balance || 0;
          db.exec("COMMIT");
          return json(res, 200, { redemptionId: previous.id, balance, status: previous.status, replay: true });
        }
        if (!motivationEnabled()) throw Object.assign(new Error("Раздел мотивации временно отключён."), { status: 404 });
        const reward=db.prepare(`SELECT r.id,r.title,r.points_cost,r.offer_revision,r.fulfillment_terms,r.fulfillment_kind,i.quantity_available,i.quantity_reserved FROM rewards r
          JOIN reward_inventory i ON i.reward_id=r.id WHERE r.id=? AND r.active=1`).get(rewardId);
        if(!reward) throw Object.assign(new Error("Награда недоступна."),{status:404});
        if (offerRevision !== undefined && reward.offer_revision !== offerRevision) {
          throw Object.assign(new Error("Условия награды изменились. Откройте обновлённую карточку."), { status: 409 });
        }
        if(reward.quantity_available-reward.quantity_reserved<1) throw Object.assign(new Error("Награды закончились."),{status:409});
        db.prepare("INSERT INTO point_wallets(employee_id,balance,updated_at) VALUES(?,0,?) ON CONFLICT(employee_id) DO NOTHING").run(auth.employee.id,now);
        const wallet=db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(auth.employee.id), cost=Number(reward.points_cost);
        if(wallet.balance<cost) throw Object.assign(new Error("Недостаточно баллов."),{status:409});
        const balance=wallet.balance-cost;
        db.prepare("UPDATE point_wallets SET balance=?,updated_at=? WHERE employee_id=?").run(balance,now,auth.employee.id);
        moveRewardStock(db,{rewardId:reward.id,operation:"order_reserved",reservedDelta:1,referenceId:redemptionId,actorId:auth.employee.id,now});
        db.prepare(`INSERT INTO reward_redemptions(id,employee_id,reward_id,points_cost_snapshot,status,requested_at,request_key,title_snapshot,fulfillment_terms_snapshot,fulfillment_kind)
          VALUES(?,?,?,?,'requested',?,?,?,?,?)`).run(redemptionId,auth.employee.id,reward.id,cost,now,requestKey,reward.title,reward.fulfillment_terms,reward.fulfillment_kind);
        if(cost>0) db.prepare(`INSERT INTO points_ledger(id,employee_id,delta,balance_after,event_type,source_event_id,description,occurred_at,created_by)
          VALUES(?,?,?,?,?,?,?,?,?)`).run(`ledger-${randomBytes(12).toString("hex")}`,auth.employee.id,-cost,balance,"motivation.reward_redemption",redemptionId,`Заявка на награду: ${reward.title}`,now,auth.employee.id);
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at) VALUES(?,?,?,'motivation.reward_requested','reward_redemption',?,?,?)`)
          .run(`audit-${randomBytes(10).toString("hex")}`,auth.employee.id,auth.employee.employeeNumber,redemptionId,JSON.stringify({rewardId:reward.id,points:cost}),now);
        db.exec("COMMIT"); return json(res,201,{redemptionId,balance,status:"requested"});
      } catch(error) { try{db.exec("ROLLBACK");}catch{} return json(res,error.status||500,{error:error.message||"Не удалось оформить заявку."}); }
    }

    if (url.pathname === "/api/admin/motivation/rewards" && req.method === "GET") {
      const auth=getPortalSession(req); if(!hasPermission(auth?.employee,"rewards.catalog",{global:true})) return json(res,403,{error:"Недостаточно прав для управления каталогом наград."});
      const rewards=db.prepare(`SELECT r.id,r.title,r.category,r.points_cost,r.active,r.metadata_json,r.description,r.fulfillment_terms,r.offer_revision,r.fulfillment_kind,
        EXISTS(SELECT 1 FROM reward_photos f WHERE f.reward_id=r.id) AS has_photo,
        COALESCE(i.quantity_available,0) AS quantity_available,COALESCE(i.quantity_reserved,0) AS quantity_reserved
        FROM rewards r LEFT JOIN reward_inventory i ON i.reward_id=r.id ORDER BY r.category,r.title`).all()
        .map(item=>({...item,active:Boolean(item.active),metadata:JSON.parse(item.metadata_json||"{}")}));
      return json(res,200,{rewards});
    }
    if (url.pathname === "/api/admin/motivation/rewards" && req.method === "POST") {
      if(!hasPermission(getPortalSession(req)?.employee,"rewards.catalog",{global:true})) return json(res,403,{error:"Недостаточно прав для управления каталогом наград."});
      const body=await readRewardOffer(req,readJson,readBytes);
      const auth=getPortalSession(req); if(!hasPermission(auth?.employee,"rewards.catalog",{global:true})) return json(res,403,{error:"Недостаточно прав для управления каталогом наград."});
      const fulfillmentKind=readRewardKind(body.fulfillmentKind);
      const title=String(body.title||"").trim().slice(0,120), category=String(body.category||"Призы").trim().slice(0,60);
      const pointsCost=Number(body?.pointsCost), quantity=Number(body?.quantity), icon=String(body?.icon||"🎁").trim().slice(0,12);
      if(!title||!category||!Number.isSafeInteger(pointsCost)||pointsCost<0||pointsCost>100000000||!Number.isSafeInteger(quantity)||quantity<0||quantity>1000000)
        return json(res,400,{error:"Проверьте название, категорию, стоимость и остаток. Баллы и остаток должны быть целыми числами не меньше нуля."});
      const now=new Date().toISOString(), id=`reward-${randomBytes(12).toString("hex")}`;
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("INSERT INTO rewards(id,code,title,category,points_cost,active,metadata_json,updated_at,description,fulfillment_terms,fulfillment_kind) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
          .run(id,id,title,category,pointsCost,Number(body.active!==false),JSON.stringify({icon}),now,body.description??"",body.fulfillmentTerms??"",fulfillmentKind);
        db.prepare("INSERT INTO reward_inventory(reward_id,quantity_available,quantity_reserved,updated_at) VALUES(?,0,0,?)").run(id,now);
        moveRewardStock(db,{rewardId:id,operation:"initial",quantityDelta:quantity,actorId:auth.employee.id,now});
        saveRewardPhoto(db,id,body,now);
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
          VALUES(?,?,?,'motivation.reward_created','reward',?,?,?)`)
          .run(`audit-${randomBytes(10).toString("hex")}`,auth.employee.id,auth.employee.employeeNumber,id,JSON.stringify({title,category,pointsCost,quantity,icon,fulfillmentKind}),now);
        db.exec("COMMIT"); return json(res,201,{created:true,id});
      } catch(error) { try{db.exec("ROLLBACK");}catch{} throw error; }
    }
    const rewardStockMatch=url.pathname.match(/^\/api\/admin\/motivation\/rewards\/([^/]+)\/stock$/);
    if(rewardStockMatch && ["GET","POST"].includes(req.method)) {
      if(!hasPermission(getPortalSession(req)?.employee,"rewards.catalog",{global:true})) return json(res,403,{error:"Недостаточно прав для управления складом наград."});
      const id=decodeURIComponent(rewardStockMatch[1]);
      if(req.method==="GET") return json(res,200,listRewardStockMovements(db,id,url.searchParams.get("before")));
      const body=await readJson(req,4*1024), auth=getPortalSession(req);
      if(!hasPermission(auth?.employee,"rewards.catalog",{global:true})) return json(res,403,{error:"Недостаточно прав для управления складом наград."});
      const result=adjustRewardStock(db,id,body,auth.employee);
      return json(res,result.replay?200:201,result);
    }
    const rewardAdminMatch=url.pathname.match(/^\/api\/admin\/motivation\/rewards\/([^/]+)$/);
    if(rewardAdminMatch&&req.method==="PUT") {
      if(!hasPermission(getPortalSession(req)?.employee,"rewards.catalog",{global:true})) return json(res,403,{error:"Недостаточно прав для управления каталогом наград."});
      const id=decodeURIComponent(rewardAdminMatch[1]), body=await readRewardOffer(req,readJson,readBytes);
      const auth=getPortalSession(req); if(!hasPermission(auth?.employee,"rewards.catalog",{global:true})) return json(res,403,{error:"Недостаточно прав для управления каталогом наград."});
      const title=String(body?.title||"").trim().slice(0,120), category=String(body?.category||"").trim().slice(0,60),
        pointsCost=Number(body?.pointsCost), requestedQuantity=body.quantity===undefined?undefined:Number(body.quantity),
        active=body?.active===true, icon=String(body?.icon||"🎁").trim().slice(0,12);
      if(!title||!category||!Number.isSafeInteger(pointsCost)||pointsCost<0||pointsCost>100000000||
        (requestedQuantity!==undefined&&(!Number.isSafeInteger(requestedQuantity)||requestedQuantity<0||requestedQuantity>1000000)))
        return json(res,400,{error:"Проверьте название, категорию, стоимость и остаток. Баллы и остаток должны быть целыми числами не меньше нуля."});
      const now=new Date().toISOString(); db.exec("BEGIN IMMEDIATE");
      try {
        const current=db.prepare(`SELECT r.*,COALESCE(i.quantity_available,0) AS quantity_available,COALESCE(i.quantity_reserved,0) AS quantity_reserved
          FROM rewards r LEFT JOIN reward_inventory i ON i.reward_id=r.id WHERE r.id=?`).get(id);
        if(!current) throw Object.assign(new Error("Награда не найдена."),{status:404});
        if(body.offerRevision!==undefined && body.offerRevision!==current.offer_revision)
          throw Object.assign(new Error("Карточка уже изменена. Обновите каталог и откройте её снова."),{status:409});
        const quantity=requestedQuantity??current.quantity_available;
        if(requestedQuantity!==undefined&&quantity<current.quantity_reserved)
          throw Object.assign(new Error(`Нельзя установить остаток ниже зарезервированного количества (${current.quantity_reserved}).`),{status:409});
        const before={title:current.title,category:current.category,pointsCost:current.points_cost,active:Boolean(current.active),quantity:current.quantity_available,metadata:JSON.parse(current.metadata_json||"{}"),description:current.description,fulfillmentTerms:current.fulfillment_terms,fulfillmentKind:current.fulfillment_kind};
        const description=body.description??current.description, fulfillmentTerms=body.fulfillmentTerms??current.fulfillment_terms;
        const fulfillmentKind=body.fulfillmentKind===undefined ? current.fulfillment_kind : readRewardKind(body.fulfillmentKind);
        db.prepare("UPDATE rewards SET title=?,category=?,points_cost=?,active=?,metadata_json=?,updated_at=?,description=?,fulfillment_terms=?,fulfillment_kind=?,offer_revision=offer_revision+1 WHERE id=?")
          .run(title,category,pointsCost,active?1:0,JSON.stringify({...before.metadata,icon}),now,description,fulfillmentTerms,fulfillmentKind,id);
        if(quantity!==current.quantity_available) {
          db.prepare(`INSERT INTO reward_inventory(reward_id,quantity_available,quantity_reserved,updated_at)
            VALUES(?,0,0,?) ON CONFLICT(reward_id) DO NOTHING`).run(id,now);
          moveRewardStock(db,{rewardId:id,operation:"adjustment",quantityDelta:quantity-current.quantity_available,actorId:auth.employee.id,now});
        }
        saveRewardPhoto(db,id,body,now);
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,after_json,occurred_at)
          VALUES(?,?,?,'motivation.reward_updated','reward',?,?,?,?)`)
          .run(`audit-${randomBytes(10).toString("hex")}`,auth.employee.id,auth.employee.employeeNumber,id,JSON.stringify(before),JSON.stringify({title,category,pointsCost,active,quantity,icon,description,fulfillmentTerms,fulfillmentKind,photoChanged:Boolean(body.photo||body.removePhoto)}),now);
        db.exec("COMMIT"); return json(res,200,{updated:true,id});
      } catch(error) { try{db.exec("ROLLBACK");}catch{} return json(res,error.status||500,{error:error.message||"Не удалось сохранить награду."}); }
    }

    if (url.pathname === "/api/admin/motivation/redemptions" && req.method === "GET") {
      const auth=getPortalSession(req); if(!hasPermission(auth?.employee,"rewards.orders",{global:true})) return json(res,403,{error:"Недостаточно прав для просмотра заявок на награды."});
      const history=url.searchParams.get("history")==="1", offset=Number(url.searchParams.get("offset")||0);
      if (!Number.isSafeInteger(offset) || offset<0) return json(res,400,{error:"Некорректная страница."});
      const select=`SELECT rr.id,rr.status,rr.points_cost_snapshot,rr.requested_at,rr.processed_at,rr.employee_id,e.full_name,e.employee_number,
        COALESCE(rr.title_snapshot,r.title) AS title,rr.fulfillment_terms_snapshot AS fulfillment_terms,
        rr.fulfillment_kind,rr.privilege_date,rr.privilege_confirmation
        FROM reward_redemptions rr JOIN employees e ON e.id=rr.employee_id JOIN rewards r ON r.id=rr.reward_id`;
      const pageSize=30;
      const rows=history
        ? db.prepare(`${select} WHERE rr.status IN ('issued','rejected','cancelled') ORDER BY rr.processed_at DESC,rr.id LIMIT ? OFFSET ?`).all(pageSize+1,offset)
        : db.prepare(`${select} WHERE rr.status IN ('requested','approved') ORDER BY rr.requested_at,rr.id`).all();
      return json(res,200,{redemptions:history?rows.slice(0,pageSize):rows,
        previous:history&&offset>0?Math.max(0,offset-pageSize):null,next:history&&rows.length>pageSize?offset+pageSize:null});
    }
    if (url.pathname === "/api/admin/motivation/redemptions/process" && req.method === "POST") {
      if(!hasPermission(getPortalSession(req)?.employee,"rewards.orders",{global:true})) return json(res,403,{error:"Недостаточно прав для обработки заявок на награды."});
      const body=await readJson(req,4*1024), id=String(body?.id||""), action=String(body?.action||""), note=String(body?.note||"").trim().slice(0,500);
      const auth=getPortalSession(req); if(!hasPermission(auth?.employee,"rewards.orders",{global:true})) return json(res,403,{error:"Недостаточно прав для обработки заявок на награды."});
      const now=new Date().toISOString(); db.exec("BEGIN IMMEDIATE");
      try {
        const row=db.prepare(`SELECT rr.*,COALESCE(rr.title_snapshot,r.title) AS title FROM reward_redemptions rr JOIN rewards r ON r.id=rr.reward_id WHERE rr.id=?`).get(id);
        if(!row) throw Object.assign(new Error("Заявка не найдена."),{status:404});
        let fulfillment=null;
        if(action==="approve"&&row.status==="requested") db.prepare("UPDATE reward_redemptions SET status='approved',processed_by=?,processed_at=?,note=? WHERE id=?").run(auth.employee.id,now,note,id);
        else if(action==="issue"&&row.status==="approved") {
          if (row.fulfillment_kind!=="standard") fulfillment=readPrivilegeFulfillment(body);
          moveRewardStock(db,{rewardId:row.reward_id,operation:"order_issued",quantityDelta:-1,reservedDelta:-1,referenceId:id,actorId:auth.employee.id,now});
          db.prepare("UPDATE reward_redemptions SET status='issued',processed_by=?,processed_at=?,note=?,privilege_date=?,privilege_confirmation=? WHERE id=?")
            .run(auth.employee.id,now,note,fulfillment?.date??null,fulfillment?.confirmation??null,id);
        } else if(action==="reject"&&["requested","approved"].includes(row.status)) {
          moveRewardStock(db,{rewardId:row.reward_id,operation:"order_released",reservedDelta:-1,referenceId:id,actorId:auth.employee.id,now});
          db.prepare("INSERT INTO point_wallets(employee_id,balance,updated_at) VALUES(?,0,?) ON CONFLICT(employee_id) DO NOTHING").run(row.employee_id,now);
          const balance=db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(row.employee_id).balance, restored=balance+row.points_cost_snapshot;
          db.prepare("UPDATE point_wallets SET balance=?,updated_at=? WHERE employee_id=?").run(restored,now,row.employee_id);
          if(row.points_cost_snapshot>0) db.prepare("INSERT INTO points_ledger(id,employee_id,delta,balance_after,event_type,source_event_id,description,occurred_at,created_by) VALUES(?,?,?,?,?,?,?,?,?)")
            .run(`ledger-${randomBytes(12).toString("hex")}`,row.employee_id,row.points_cost_snapshot,restored,"motivation.reward_refund",`${id}:refund`,`Возврат за отклонённую награду: ${row.title}`,now,auth.employee.id);
          db.prepare("UPDATE reward_redemptions SET status='rejected',processed_by=?,processed_at=?,note=? WHERE id=?").run(auth.employee.id,now,note,id);
        } else throw Object.assign(new Error("Недопустимый переход статуса заявки."),{status:409});
        if (row.fulfillment_kind!=="standard") {
          const titles={approve:"Заявка на привилегию одобрена",issue:"Привилегия подтверждена",reject:"Заявка на привилегию отклонена"};
          publishPortalNotification(db,{employeeId:row.employee_id,category:"reward",source:`${id}:${action}`,title:titles[action],
            body:`«${row.title}». Подробности в разделе «Мотивация → Мои заявки».`,view:"reward-orders",now});
        }
        db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,reason,occurred_at) VALUES(?,?,?,'motivation.reward_processed','reward_redemption',?,?,?,?)`)
          .run(`audit-${randomBytes(10).toString("hex")}`,auth.employee.id,auth.employee.employeeNumber,id,JSON.stringify({action,fulfillment}),note,now);
        db.exec("COMMIT"); return json(res,200,{processed:true});
      } catch(error) { try{db.exec("ROLLBACK");}catch{} return json(res,error.status||500,{error:error.message||"Не удалось обработать заявку."}); }
    }

    if (url.pathname === "/api/state" || url.pathname.startsWith("/api/materials/")) {
      return json(res, 410, { error: "Устаревший интерфейс удалён." });
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" });
      return res.end("Method not allowed");
    }
    let decoded;
    try { decoded = decodeURIComponent(url.pathname); }
    catch { res.writeHead(400); return res.end("Bad request"); }
    const requested = decoded === "/" ? "/index.html" : decoded;
    if (!["/index.html", "/styles.css", "/theme.css", "/news-covers.jpg", "/rubymarket-learning.jpg", "/birthday-popper.png", "/vendor/hls-light.min.mjs"].includes(requested) &&
        !/^\/js\/[a-zA-Z0-9_-]+\.js$/.test(requested)) {
      return json(res, 404, { error: "Not found" });
    }
    const file = path.resolve(root, `.${requested}`);
    if (file !== root && !file.startsWith(`${root}${path.sep}`)) { res.writeHead(403); return res.end("Forbidden"); }
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Not found"); }
      res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-cache" });
      if (req.method === "HEAD") { res.end(); return; }
      fs.createReadStream(file).pipe(res);
    });
  } catch (error) {
    if (!res.headersSent) {
      const status = Number(error.status) || 500;
      json(res, status, { error: error.expose === true || status >= 400 && status < 500 ? error.message : "Request failed" });
    }
    else res.destroy(error);
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`RubyMarket portal: http://127.0.0.1:${server.address().port}`);
  console.log(`Portal mode: ${portalMode}. Personal learning APIs ${portalMode === "staff-preview" ? "are available" : "are disabled"}.`);
  if (staffSessionsEnabled) {
    const videoSource = version=>materialFile(db,version,materialsDir);
    const startJobs = (intervalMs, jobs) => {
      const tick = () => {
        for (const [id, work] of jobs) runtimeStatus.run(id, intervalMs, work);
      };
      tick();
      setInterval(tick, intervalMs).unref();
    };
    startJobs(5000, [
      ["auctions", error => settleDueAuctions(db, (id, cause) => error(cause, id))],
      ["competitions", () => settleCompetitions(db)],
      ["campaigns", error => runCampaignNotifications(db, { onError: (id, cause) => error(cause, id) })],
    ]);
    startJobs(60000, [
      ["learning-weekly", error => runWeeklyLearningInBatches(db,{canContinue:()=>!deploymentPending(),onError:(id,cause)=>error(cause,id)})],
      ["learning-weekly-reminders", () => runWeeklyLearningReminders(db)],
      ["learning-weekly-escalations", () => runWeeklyLearningEscalations(db)],
      ["library-review-reminders", () => runLibraryReviewReminders(db)],
      ["learning-video-cleanup", () => pruneLearningVideo(db,materialsDir,videoSource)],
    ]);
    startJobs(10000, [
      ["learning-video", reportError=>runLearningVideoJob(db,materialsDir,videoSource,reportError)],
      ["learning", error => runLearningAutomation(db, { onError: (id, cause) => error(cause, id) })],
      ["learning-index-history", error => runLearningIndexSnapshots(db,{onError:(id,cause)=>error(cause,id)})],
      ["tasks", () => runPracticalTaskReminders(db)],
    ]);
    startJobs(30000, [["calendar", () => runPortalCalendar(db)]]);
    startJobs(60000, [["reports", error => runScheduledLearningReports(db, {
      getEmployee: employeeProfile, onError: (id, cause) => error(cause, id),
    })]]);
    startJobs(60000, [["motivation-reconciliation", () => runScheduledMotivationReconciliation(db)]]);
  }
  if (telegramRegistrationEnabled) {
    console.log("Telegram phone-verification worker is enabled.");
    void pollTelegram();
  } else {
    console.log("Telegram phone-verification worker is disabled until bot settings are provided.");
  }
});
