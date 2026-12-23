import { companyDateRange, companyTimeZone } from "./company-calendar.mjs";

const pageSize = 30;
const motivationEvents = ["motivation.*", "auction.*", "competition.*", "achievement.*", "point_transfer.*", "portal.module_toggled"];
const eventGroups = {
  access: ["portal_session_*", "portal.role.*", "portal.custom_role.*", "scoped_role.*",
    "password_recovery.*", "profile.password.*", "employee.*", "employee_registry.*", "org_unit.*",
    "portal.bootstrap_admin.*", "telegram_phone_verified"],
  learning: ["learning.*", "library.*", "certificate.*"],
  communication: ["news.*", "calendar.*", "birthday.*", "dashboard.*", "social.*"],
  motivation: motivationEvents,
  "motivation-workspace": [...motivationEvents, "social.thanks.*", "learning.certificate.*", "certificate.*"],
  services: ["employee_services.*", "payslip.*"],
};

function invalid(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function readAuditCursor(value) {
  if (!value) return null;
  if (!/^[A-Za-z0-9_-]{1,400}$/.test(value)) throw invalid("Откройте журнал заново, чтобы продолжить просмотр.");
  try {
    const cursor = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (typeof cursor?.time === "string" && cursor.time.length <= 40 && Number.isFinite(Date.parse(cursor.time)) &&
        typeof cursor.id === "string" && /^[\w:-]{1,120}$/.test(cursor.id)) return cursor;
  } catch {}
  throw invalid("Откройте журнал заново, чтобы продолжить просмотр.");
}

export function listAdminAudit(db, params) {
  const actor = (params.get("actor") || "").trim().toLocaleLowerCase("ru");
  const group = params.get("group") || "";
  if (actor.length > 160 || group && !Object.hasOwn(eventGroups, group)) {
    throw invalid("Проверьте фильтры журнала.");
  }
  const {from, until} = companyDateRange(params.get("from"), params.get("to"));
  const cursor = readAuditCursor(params.get("before"));
  const conditions = [], values = [];
  if (from) { conditions.push("l.occurred_at >= ?"); values.push(from); }
  if (until) { conditions.push("l.occurred_at < ?"); values.push(until); }
  if (actor) {
    conditions.push("(instr(report_fold(e.full_name),?) > 0 OR instr(report_fold(e.id),?) > 0)");
    values.push(actor, actor);
  }
  if (group) {
    conditions.push("(" + eventGroups[group].map(() => "l.action GLOB ?").join(" OR ") + ")");
    values.push(...eventGroups[group]);
  }
  if (cursor) {
    conditions.push("(l.occurred_at,l.id) < (?,?)");
    values.push(cursor.time, cursor.id);
  }
  const rows = db.prepare(`SELECT l.id, l.occurred_at AS occurredAt, l.action, l.object_type AS subjectType,
      e.id AS actorId, e.full_name AS actorName,
      subject.id AS subjectId, subject.full_name AS subjectName, role.name AS roleName,
      CASE WHEN l.action='employee.registration_rejected' THEN l.reason END AS reason
    FROM audit_log l LEFT JOIN employees e ON e.id=l.actor_employee_id
    LEFT JOIN account_role_assignments grant ON l.object_type='account_role_assignment' AND grant.id=l.object_id
    LEFT JOIN roles role ON role.id=grant.role_id
    LEFT JOIN accounts account ON account.id=CASE WHEN l.object_type='account' THEN l.object_id ELSE grant.account_id END
    LEFT JOIN employees subject ON subject.id=CASE WHEN l.object_type='employee' THEN l.object_id ELSE account.employee_id END
    ${conditions.length ? "WHERE " + conditions.join(" AND ") : ""}
    ORDER BY l.occurred_at DESC,l.id DESC LIMIT ?`).all(...values, pageSize + 1);
  const items = rows.slice(0, pageSize);
  const last = items.at(-1);
  const next = rows.length > pageSize ? Buffer.from(JSON.stringify({time:last.occurredAt,id:last.id})).toString("base64url") : null;
  return { items: items.map(({id, ...row}) => row), timeZone: companyTimeZone, next };
}
