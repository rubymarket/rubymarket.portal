import { randomUUID } from "node:crypto";
import { pendingReviews } from "./library-review-access.mjs";
import { campaignDashboardCards } from "./motivation-campaigns.mjs";
import { pendingStaffTasks } from "./practical-tasks.mjs";
import { formatCompanyMinute } from "./company-calendar.mjs";

const day = 86_400_000;
const policyKey = "dashboard.policy";
const defaults = {
  learning_overdue: [1,5,0], task_overdue: [1,5,0], learning_due: [1,5,0], task_due: [1,5,0],
  weekly_review_due: [1,4,0], weekly_review: [2,4,0],
  onboarding: [2,5,0], learning_new: [2,4,0], task_open: [2,4,0], required_material: [2,4,0],
  news: [2,3,30], news_important: [1,3,30], learning_resume: [3,4,0], recommendation: [3,3,0], library_new: [3,3,30],
  achievement: [3,3,30], notification: [2,1,0], motivation: [4,1,0], competition: [4,2,0], auction: [4,2,0], campaign: [3,3,0],
};
const fallback = [
  { view: "learning", label: "Моё обучение" },
  { view: "library", label: "Поиск в библиотеке" },
];
const path = "/api/portal/manage/dashboard";
const invalid = (status, message) => Object.assign(new Error(message), { status });

function defaultFor(type) {
  const [priority, limit, days] = defaults[type];
  return { type, priority, limit, days, enabled: true };
}

export function dashboardPolicy(db) {
  const saved = db.prepare("SELECT setting_value FROM portal_settings WHERE setting_key=?").get(policyKey);
  return saved ? JSON.parse(saved.setting_value) : { revision: 0, rules: [] };
}

function dashboardRules(db, rules) {
  if (!Array.isArray(rules) || rules.length > 150) throw invalid(400, "Проверьте список правил главной.");
  const scopes = new Set(db.prepare("SELECT id FROM org_units WHERE active=1").all().map(unit => unit.id));
  const roles = new Set(db.prepare("SELECT code FROM roles WHERE active=1").all().map(role => role.code));
  const unique = new Set();
  return rules.map(rule => {
    const { type, priority, limit, days, enabled } = rule ?? {};
    const org = rule?.org || "", role = rule?.role || "", position = rule?.position || "";
    if (!Object.hasOwn(defaults,type) || !Number.isInteger(priority) || priority < (type === "required_material" ? 0 : 1) || priority > 4 ||
        !Number.isInteger(limit) || limit < 1 || limit > 20 || !Number.isInteger(days) || days < 0 || days > 3650 ||
        typeof enabled !== "boolean" || org && !scopes.has(org) || role && !roles.has(role) ||
        typeof position !== "string" || position.length > 180) {
      throw invalid(400, "Проверьте тип, аудиторию, приоритет, лимит и срок актуальности.");
    }
    if (type === "required_material" && (!enabled || days)) throw invalid(400, "Обязательные материалы остаются видимыми до ознакомления.");
    const positionKey = normalizePosition(position);
    const key = JSON.stringify([type,org,role,positionKey]);
    if (unique.has(key)) throw invalid(400, "Для этого типа и аудитории уже задано правило.");
    unique.add(key);
    return { type, priority, limit, days, enabled, org, role, position: positionKey };
  });
}

const normalizePosition = value => String(value || "").normalize("NFKC").trim().replace(/\s+/gu," ").toLocaleLowerCase("ru");

function relevantRules(db, employee, policy) {
  const path = employee.orgUnitId ? db.prepare(`WITH RECURSIVE branch(id,parent_id) AS (
    SELECT id,parent_id FROM org_units WHERE id=? AND active=1
    UNION SELECT u.id,u.parent_id FROM org_units u JOIN branch b ON b.parent_id=u.id WHERE u.active=1
  ) SELECT id FROM branch`).all(employee.orgUnitId).map(row => row.id) : [];
  const roles = new Set(employee.roles.map(role => role.code));
  if (!roles.size) roles.add("employee");
  const position = normalizePosition(employee.positionTitle);
  const distance = rule => rule.org ? path.indexOf(rule.org) : Number.MAX_SAFE_INTEGER;
  // A more specific rule wins. Equal rules keep the order of the published list.
  const ranked = policy.rules.map(rule => ({ rule, fields: Number(Boolean(rule.org)) + Number(Boolean(rule.role)) + Number(Boolean(rule.position)) }))
    .filter(({ rule }) => (!rule.org || path.includes(rule.org)) && (!rule.role || roles.has(rule.role)) &&
      (!rule.position || rule.position === position))
    .sort((a,b) => b.fields - a.fields || distance(a.rule) - distance(b.rule));
  return new Map(Object.keys(defaults).map(type => [type, ranked.find(({ rule }) => rule.type === type)?.rule || defaultFor(type)]));
}

function entry(group, type, row, action, fields = {}) {
  return { id: `${group}:${row.id}${fields.version ? `:v${fields.version}` : ""}`, sourceId: row.id, group, type, title: row.title,
    description: row.description || "", occurredAt: row.occurredAt || null, dueAt: row.dueAt || null,
    expiresAt: row.expiresAt || null, status: row.status || "visible", action, ...fields };
}

const hoursUntil = (iso, nowMs) => iso ? (Date.parse(iso) - nowMs) / 3_600_000 : Infinity;

function learningEntries(db, employeeId, nowMs) {
  const assignments = db.prepare(`SELECT a.id,v.title,a.trigger_type AS trigger,a.source_event_id AS sourceEvent,a.status,a.assigned_at AS occurredAt,a.due_at AS dueAt,a.self_started AS selfStarted,
    b.required AS weeklyRequired,b.excluded_at AS weeklyExcludedAt,w.published_at AS weeklyPublishedAt,w.week_start AS weeklyStart,
    COALESCE(p.progress_percent,0) AS progress
    FROM learning_assignments a JOIN course_versions v ON v.course_id=a.course_id AND v.version=a.course_version
    JOIN courses c ON c.id=a.course_id LEFT JOIN learning_progress p ON p.assignment_id=a.id AND p.employee_id=a.employee_id
    LEFT JOIN learning_weekly_blocks b ON b.assignment_id=a.id LEFT JOIN learning_weekly_packages w ON w.id=b.package_id
    WHERE a.employee_id=? AND a.parent_assignment_id IS NULL AND a.id NOT GLOB 'cell-player-*'
      AND a.status IN ('assigned','in_progress','overdue')`).all(employeeId);
  return assignments.map(row => {
    const remaining = hoursUntil(row.dueAt, nowMs);
    const onboarding = ["hire","transfer"].includes(row.trigger) && !row.sourceEvent?.startsWith("route-transfer:");
    const urgent = Boolean(row.sourceEvent?.startsWith("cell-launch-urgent-"));
    const type = row.status === "overdue" || remaining < 0 ? "learning_overdue"
      : remaining <= 48 ? "learning_due" : onboarding ? "onboarding" : row.status === "in_progress" || row.selfStarted ? "learning_resume" : "learning_new";
    return entry("learning", type, row, { view: "learning", assignmentId: row.id }, {
      progress: row.progress, onboarding, ...(urgent && {urgent}), voluntary: Boolean(row.selfStarted || row.trigger === "recommendation"),
      unavailableForMyDay: Boolean(row.weeklyRequired === 0 || row.weeklyExcludedAt ||
        Date.parse(row.weeklyPublishedAt)>nowMs || Date.parse(row.weeklyStart)>nowMs),
    });
  });
}

function weeklyReviewEntries(packages=[],nowMs) {
  const entries = [];
  for (const pack of packages) {
    const review = pack.review;
    const until = Date.parse(pack.effectiveUntil);
    if (!review || review.submittedAt || review.excludedAt || !review.questionCount ||
      !(until>nowMs && Date.parse(pack.publishedAt)<=nowMs)) continue;
    const dueAt = new Date(until-1).toISOString();
    const type = hoursUntil(dueAt,nowMs)<=48 ? "weekly_review_due" : "weekly_review";
    const title = review.kind==="quarterly" ? "Квартальный контроль" : "Интервальная проверка";
    entries.push(entry("learning",type,{id:review.id,title,occurredAt:pack.publishedAt,dueAt,expiresAt:pack.effectiveUntil,status:"pending"},
      {view:"learning",reviewId:review.id,reviewKind:review.kind},{questionCount:review.questionCount}));
  }
  return entries;
}

function taskEntries(db, employeeId, nowMs) {
  return pendingStaffTasks(db,employeeId).map(row => {
    const remaining = hoursUntil(row.dueAt, nowMs);
    const type = remaining < 0 ? "task_overdue" : remaining <= 48 ? "task_due" : "task_open";
    return entry("tasks", type, row, { view: "tasks", assignmentId: row.id });
  });
}

function moduleEntries(db, employee, data, nowMs) {
  const required = pendingReviews(db, employee.id);
  const requiredIds = new Set(required.map(row => row.item_id));
  const pendingNews = new Set(data.requiredNews.map(row => row.id));
  const notices = db.prepare(`SELECT count(*) AS unread,MAX(delivered_at) AS occurredAt FROM notifications
    WHERE employee_id=? AND status='sent' AND channel='portal'`).get(employee.id);
  const accolades = db.prepare(`SELECT a.id,v.name AS title,g.earned_at AS occurredAt FROM employee_achievements g
    JOIN digital_achievements a ON a.id=g.achievement_id
    JOIN digital_achievement_versions v ON v.achievement_id=g.achievement_id AND v.version=g.achievement_version
    WHERE g.employee_id=? ORDER BY g.earned_at DESC,g.id LIMIT 20`).all(employee.id);
  const at = new Date(nowMs).toISOString();
  const competitions = data.motivation ? db.prepare(`SELECT c.id,c.title,c.published_at AS occurredAt,c.ends_at AS expiresAt
    FROM motivation_competitions c JOIN competition_members m ON m.competition_id=c.id
    WHERE m.employee_id=? AND c.status='published' AND c.starts_at<=? AND c.ends_at>? ORDER BY c.published_at DESC,c.id LIMIT 20`).all(employee.id,at,at) : [];
  const auctions = data.motivation ? db.prepare(`SELECT a.id,t.title,a.starts_at AS occurredAt,a.ends_at AS expiresAt
    FROM auctions a JOIN auction_terms t ON t.auction_id=a.id
    WHERE a.status='active' AND a.starts_at<=? AND a.ends_at>? ORDER BY a.starts_at DESC,a.id LIMIT 20`).all(at,at) : [];
  const campaigns = data.motivation ? campaignDashboardCards(db,employee.id,at) : [];
  return [
    ...learningEntries(db, employee.id, nowMs),
    ...weeklyReviewEntries(data.weeklyPackages,nowMs),
    ...taskEntries(db, employee.id, nowMs),
    ...required.map(row => entry("library", "required_material",
      { id: row.item_id, title: row.title, occurredAt: row.assigned_at,dueAt:row.due_at,
        status:hoursUntil(row.due_at,nowMs)<=0 ? "overdue" : "pending" },
      { view: "library", materialId: row.item_id, materialVersion: row.item_version }, { required: true, version: row.item_version })),
    ...data.library.recent.filter(row => !requiredIds.has(row.id)).map(row => entry("library","library_new",
      { ...row, occurredAt: row.publishedAt }, { view: "library", materialId: row.id, materialVersion: row.version })),
    ...data.requiredNews.map(row => entry("news","required_news",
      { ...row, description: row.body, occurredAt: row.publishedAt, status: "pending" }, { view: "home", newsId: row.id },
      { required: true, reacted:row.reacted, reactionCount:row.reactionCount, viewedAt:row.viewedAt })),
    ...data.news.filter(row => !pendingNews.has(row.id)).map(row => entry("news", row.importance === "important" ? "news_important" : "news",
      { ...row, description: row.body, occurredAt: row.publishedAt }, { view: "home", newsId: row.id },
      { acknowledgedAt: row.acknowledgedAt, viewedAt:row.viewedAt, reacted:row.reacted, reactionCount:row.reactionCount })),
    ...data.recommendations.map(row => entry("development","recommendation", row,
      { view: "learning", recommendationId: row.id, version: row.version, courseVersion: row.courseVersion })),
    ...accolades.map(row => entry("development","achievement", row, { view: "profile" })),
    ...competitions.map(row => entry("motivation","competition", row, { view: "motivation", section: "rating" })),
    ...auctions.map(row => entry("motivation","auction", row, { view: "motivation", section: "auctions" })),
    ...campaigns.map(row => entry("motivation","campaign",row,
      {view:"motivation",section:"campaigns",campaignId:row.id},{requiresAck:row.requiresAck})),
    ...(notices.unread ? [entry("notifications","notification",
      { id: "unread", title: `Непрочитанные уведомления · ${notices.unread}`, occurredAt: notices.occurredAt },
      { view: "notifications" }, { unread:notices.unread })] : []),
    ...(data.motivation ? [entry("motivation","motivation",
      { id: "balance", title: `Доступно баллов: ${data.motivation.balance.toLocaleString("ru-RU")}` }, { view: "motivation" })] : []),
  ];
}

function myDayActions(cards, packages, now) {
  const today = formatCompanyMinute(now).slice(0,10);
  const timing = card => card.status === "overdue" || (card.dueAt && card.dueAt < now) ? "overdue"
    : card.dueAt && formatCompanyMinute(card.dueAt).slice(0,10) === today ? "today" : "upcoming";
  const rank = { overdue:0, today:1, upcoming:2 };
  const compare = (a,b) => Number(Boolean(b.urgent))-Number(Boolean(a.urgent)) || rank[a.timing] - rank[b.timing] ||
    (a.dueAt || "~").localeCompare(b.dueAt || "~") || a.id.localeCompare(b.id);
  const actions = new Map(cards.filter(card=>(card.group === "learning" && !card.voluntary && !card.unavailableForMyDay) ||
    card.group === "tasks" || card.required)
    .map(card=>[card.id,{ ...card, timing:timing(card) }]));
  const packageActions = [];
  for (const pack of packages) {
    if (!pack.id) continue;
    const blocks = new Map(pack.blocks.map(block=>[block.assignmentId,block]));
    const future = pack.publishedAt > now || pack.start > now;
    const active = !future && pack.effectiveUntil > now;
    const deadline = new Date(Date.parse(pack.effectiveUntil)-1).toISOString();
    const members = [];
    for (const card of actions.values()) {
      const block = card.group === "learning" && blocks.get(card.action.assignmentId);
      const practice = card.group === "tasks" && pack.practice?.id === card.sourceId ? pack.practice : null;
      const review = card.action.reviewId && card.action.reviewId === pack.review?.id;
      if (!block && !practice && !review) continue;
      const excluded = block?.exclusionReason || practice?.exclusionReason;
      if (active || future || excluded) actions.delete(card.id);
      if (active && !excluded) {
        const member = { ...card, dueAt:card.dueAt || deadline };
        members.push({ ...member, timing:timing(member) });
      }
    }
    const leading = members.sort(compare)[0];
    if (!leading) continue;
    if (members.length === 1 && leading.action.reviewId) {
      packageActions.push(leading);
      continue;
    }
    const optional = pack.blocks.filter(block=>!block.required && !block.exclusionReason);
    packageActions.push({ ...leading, id:`weekly:${pack.id}`, type:"weekly_package", title:"Недельный пакет обучения",
      action:{view:"learning",packageId:pack.id}, completed:pack.completed-optional.filter(block=>block.status==="completed").length,
      total:pack.total-optional.length,
      periodStart:pack.localStart, periodThrough:pack.localThrough });
  }
  return [...actions.values(),...packageActions].sort(compare);
}

export function buildDashboardFeed(db, employee, data, { now = new Date().toISOString(), policy = dashboardPolicy(db) } = {}) {
  const clock = Date.parse(now);
  const rules = relevantRules(db, employee, policy);
  const candidates = [];
  const seen = new Set();
  const entries = moduleEntries(db, employee, data, clock);
  for (const card of entries) {
    if (card.type === "required_news") {
      candidates.push({ ...card, priority: 0 });
      continue;
    }
    const rule = rules.get(card.type);
    const policyEnd = rule.days && card.occurredAt ? Date.parse(card.occurredAt) + rule.days * day : Infinity;
    const end = card.expiresAt ? Math.min(policyEnd, Date.parse(card.expiresAt)) : policyEnd;
    const key = card.id;
    if (!rule.enabled || end <= clock || seen.has(key)) continue;
    seen.add(key);
    candidates.push({ ...card, expiresAt: Number.isFinite(end) ? new Date(end).toISOString() : null, priority: rule.priority });
  }
  candidates.sort((a,b) => a.priority - b.priority || +Boolean(b.onboarding) - +Boolean(a.onboarding) ||
    (a.dueAt || "~").localeCompare(b.dueAt || "~") || (b.occurredAt || "").localeCompare(a.occurredAt || "") || a.id.localeCompare(b.id));
  const critical = candidates.filter(card => card.priority === 0);
  const groups = new Map(), counts = new Map(), moreLearning = [];
  for (const [order,card] of candidates.entries()) {
    if (card.priority === 0) continue;
    const group = groups.get(card.group) || { id: card.group, priority: card.priority, total: 0, items: [] };
    const count = counts.get(card.type) || 0;
    group.total++;
    if (count < rules.get(card.type).limit) {
      counts.set(card.type, count + 1);
      group.items.push({ ...card, order });
    } else if (card.group === "news" && !card.viewedAt && !card.acknowledgedAt) {
      const replace = group.items.findIndex(item=>item.type===card.type && (item.viewedAt || item.acknowledgedAt));
      if (replace>=0) group.items[replace] = { ...card, order };
    } else if (card.group === "learning" || card.type === "required_material") {
      moreLearning.push({ ...card, order });
    }
    groups.set(card.group, group);
  }
  return { version: 1, policyRevision: policy.revision, critical, groups: [...groups.values()], moreLearning, shortcuts: fallback,
    myDay:myDayActions(entries,data.weeklyPackages ?? [],now) };
}

export async function handleDashboardPolicy({ db, req, res, url, json, readJson, recheck, previewFor }) {
  const admin = () => {
    const actor = recheck();
    if (!actor) throw invalid(401, "Войдите в портал.");
    if (!actor.employee.roles.some(role => role.code === "portal_admin")) throw invalid(403, "Требуется роль администратора портала.");
    return actor.employee;
  };
  admin();
  if (url.pathname === path && req.method === "GET") {
    const units = db.prepare("SELECT id,name FROM org_units WHERE active=1 ORDER BY name,id").all();
    const roles = db.prepare("SELECT code,name FROM roles WHERE active=1 ORDER BY name,code").all();
    return json(res, 200, { ...dashboardPolicy(db), defaults: Object.keys(defaults).map(defaultFor), units, roles });
  }
  if (url.pathname === `${path}/preview` && req.method === "POST") {
    const body = await readJson(req, 128 * 1024);
    admin();
    const employeeId = typeof body?.employeeId === "string" ? body.employeeId.trim()
      : typeof body?.employeeNumber === "string" && body.employeeNumber.length <= 140
        ? db.prepare("SELECT id FROM employees WHERE employee_number=?").get(body.employeeNumber.trim())?.id : null;
    if (!employeeId || employeeId.length > 180) throw invalid(400, "Укажите ID действующего сотрудника.");
    const policy = { revision: dashboardPolicy(db).revision, rules: dashboardRules(db, body.rules) };
    const feed = previewFor(employeeId, policy);
    if (!feed) throw invalid(404, "Не найден действующий сотрудник с активной учётной записью.");
    return json(res, 200, { feed });
  }
  if (url.pathname === path && req.method === "PUT") {
    const body = await readJson(req, 128 * 1024);
    const actor = admin();
    db.exec("BEGIN IMMEDIATE");
    try {
      const current = dashboardPolicy(db);
      if (body?.revision !== current.revision) throw invalid(409, "Настройки уже изменились. Обновите раздел.");
      const policy = { revision: current.revision + 1, rules: dashboardRules(db, body.rules) };
      const now = new Date().toISOString();
      db.prepare(`INSERT INTO portal_settings(setting_key,setting_value,updated_at) VALUES(?,?,?)
        ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at`).run(policyKey, JSON.stringify(policy), now);
      db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,after_json,occurred_at)
        VALUES(?,?,?,'dashboard.policy.published','dashboard',?,?,?,?)`)
        .run(randomUUID(), actor.id, actor.employeeNumber, policyKey, JSON.stringify(current), JSON.stringify(policy), now);
      db.exec("COMMIT");
      return json(res, 200, policy);
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  return json(res, 404, { error: "Действие не найдено." });
}
