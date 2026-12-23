import { randomUUID } from "node:crypto";
import { libraryDashboard } from "./library-api.mjs";
import { newsContent, saveNewsContent, newsCover, newsAssetResponse, newsSaveLimit } from "./news-content.mjs";
import { hasVisibleLibraryContent, searchLibrary } from "./library-cell-catalog.mjs";
import { companyTimeZone, parseCompanyMinute } from "./company-calendar.mjs";
import { staffCalendar } from "./calendar-events.mjs";
import { staffServiceSummary } from "./employee-services.mjs";
import { staffRecommendations } from "./learning-recommendations.mjs";
import { staffTaskSummary } from "./practical-tasks.mjs";
import { staffTurnoverKpi, turnoverUnits } from "./turnover-kpi.mjs";
import { buildDashboardFeed } from "./dashboard-engine.mjs";
import { gatewayRosterFreshness, gatewayRosterReturnSummary } from "./integration-inbox.mjs";
import { employeeKnowledge } from "./learning-knowledge.mjs";
import { employeeLearningCoverage } from "./learning-cell-coverage.mjs";
import { weeklyLearningMetrics } from "./learning-weekly-metrics.mjs";
import { readWeeklySchedule, weeklySchedulePaused } from "./learning-weekly-schedule.mjs";
import { personalAchievement, personalAchievements, savedAchievement, selectAchievement } from "./digital-achievements.mjs";

export const staffAvatars = Object.freeze([
  { id: "ruby", label: "Рубин", symbol: "💎" },
  { id: "star", label: "Звезда", symbol: "⭐" },
  { id: "leaf", label: "Лист", symbol: "🌿" },
  { id: "spark", label: "Искра", symbol: "✨" },
  { id: "sun", label: "Солнце", symbol: "☀️" },
  { id: "book", label: "Книга", symbol: "📚" },
]);

export function getStaffAvatar(db, employeeId) {
  const achievement = savedAchievement(db, employeeId, "avatar");
  if (achievement) return { id: achievement.id, label: achievement.name, symbol: achievement.symbol };
  const saved = db.prepare("SELECT avatar_id FROM employee_preferences WHERE employee_id=?").get(employeeId);
  return staffAvatars.find(avatar => avatar.id === saved?.avatar_id) || null;
}

import { hasPermission, permissionScope } from "./portal-permissions.mjs";

const nowIso = () => new Date().toISOString();
const failure = (status, message) => Object.assign(new Error(message), { status });
const hasRole = (employee, codes) => employee.roles.some(role => codes.includes(role.code));

function writeStaffAction(db, employee, action, type, id, details, update) {
  const date = nowIso();
  db.exec("BEGIN IMMEDIATE");
  try {
    update(date);
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(randomUUID(), employee.id, employee.employeeNumber, action, type, id, JSON.stringify(details), date);
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

const newsTarget = `e.employment_status='active' AND (
  (n.org_unit_id IS NULL AND n.audience_json IS NULL)
  OR e.id IN (SELECT value FROM json_each(n.audience_json,'$.employeeIds'))
  OR e.position_id IN (SELECT value FROM json_each(n.audience_json,'$.positionIds'))
  OR EXISTS (WITH RECURSIVE branch(id,parent_id) AS (
    SELECT id,parent_id FROM org_units WHERE id=e.org_unit_id AND active=1
    UNION SELECT u.id,u.parent_id FROM org_units u JOIN branch b ON u.id=b.parent_id WHERE u.active=1
  ) SELECT 1 FROM branch WHERE id=n.org_unit_id OR id IN (SELECT value FROM json_each(n.audience_json,'$.unitIds')))
)`;

function newsDto(row,now) {
  return { id: row.id, title: row.title, body: row.body, publishedAt: row.published_at,
    importance: row.importance, dueAt: row.review_due_at, acknowledgedAt: row.acknowledged_at, viewedAt: row.viewed_at,
    reacted:Boolean(row.reacted), reactionCount:row.reaction_count ?? 0,
    pinned: Boolean(row.pinned_until && row.pinned_until>now),
    expired: Boolean(row.expires_at && row.expires_at<=now), cover: newsCover(row) };
}

function newsFeed(db, employeeId, limit, {offset=0, onlyPending=false, query="", important=false, archive=false, id=null, now=nowIso()} = {}) {
  const news = [];
  let remaining = offset;
  const pending = onlyPending ? "AND n.importance='required' AND a.acknowledged_at IS NULL" : "";
  for (const row of db.prepare(`
  SELECT n.id,n.title,n.body,n.published_at,n.importance,n.review_due_at,n.pinned_until,n.expires_at,
    n.cover_id,n.cover_x,n.cover_y ${id ? ",n.article_json" : ""},a.acknowledged_at,v.viewed_at,
    (SELECT count(*) FROM portal_news_reactions r WHERE r.news_id=n.id) AS reaction_count,
    EXISTS(SELECT 1 FROM portal_news_reactions r WHERE r.news_id=n.id AND r.employee_id=?) AS reacted
    FROM portal_news n JOIN employees e ON e.id=? LEFT JOIN portal_news_acknowledgements a
    ON a.news_id=n.id AND a.employee_id=? LEFT JOIN portal_news_views v
    ON v.news_id=n.id AND v.employee_id=?
    WHERE n.status='published' AND n.published_at<=? ${pending}
    AND (? OR n.expires_at IS NULL OR n.expires_at>?)
    AND (? IS NULL OR n.id=?) AND (${newsTarget})
    ORDER BY (n.expires_at IS NOT NULL AND n.expires_at<=?),CASE
      WHEN n.importance='required' AND a.acknowledged_at IS NULL THEN 0
      WHEN n.pinned_until>? THEN 1
      WHEN n.importance='important' THEN 2
      ELSE 3
    END,(v.viewed_at IS NOT NULL OR a.acknowledged_at IS NOT NULL),n.published_at DESC,n.id`)
    .iterate(employeeId, employeeId, employeeId, employeeId, now, Number(archive),now,id,id,now,now)) {
    if (important && row.importance==="regular") continue;
    if (query && !`${row.title} ${row.body}`.toLocaleLowerCase("ru").includes(query)) continue;
    if (remaining > 0) { remaining--; continue; }
    const item = newsDto(row,now);
    if (id) item.article = JSON.parse(row.article_json ?? "null");
    news.push(item);
    if (news.length === limit) break;
  }
  return news;
}

function searchStaffPortal(db, employeeId, rawQuery) {
  const query=(rawQuery ?? "").trim().slice(0,150).toLocaleLowerCase("ru");
  const matches={learning:[],library:[],news:[]};
  if (query.length<2) return matches;
  for (const item of db.prepare(`SELECT a.id,v.title,v.description,a.status FROM learning_assignments a
    JOIN course_versions v ON v.course_id=a.course_id AND v.version=a.course_version
    WHERE a.employee_id=? AND a.parent_assignment_id IS NULL AND a.status<>'cancelled' AND a.id NOT GLOB 'cell-player-*'
    ORDER BY (a.status='completed'),a.assigned_at DESC,a.id`).iterate(employeeId)) {
    if (!`${item.title} ${item.description ?? ""}`.toLocaleLowerCase("ru").includes(query)) continue;
    matches.learning.push({id:item.id,title:item.title,status:item.status});
    if (matches.learning.length===5) break;
  }
  matches.library=searchLibrary(db,employeeId,query);
  matches.news=newsFeed(db,employeeId,5,{query});
  return matches;
}

function teamTotals(db, employee, date) {
  const scopes = permissionScope(employee.roles, "reports.read").orgUnits;
  if (!scopes.length) return null;
  return { ...db.prepare(`WITH RECURSIVE units(id) AS (
      SELECT id FROM org_units WHERE active=1 AND id IN (SELECT value FROM json_each(?))
      UNION SELECT child.id FROM org_units child JOIN units ON child.parent_id=units.id WHERE child.active=1
    ), team(id) AS (
      SELECT e.id FROM employees e JOIN units ON e.org_unit_id=units.id WHERE e.employment_status='active' AND e.id<>?
    )
    SELECT (SELECT count(*) FROM team) AS employees,count(a.id) AS assignments,
      count(CASE WHEN a.status='completed' THEN 1 END) AS completed,
      count(CASE WHEN a.status<>'completed' AND (a.status='overdue' OR a.due_at<?) THEN 1 END) AS overdue
    FROM learning_assignments a JOIN team ON team.id=a.employee_id
    WHERE a.status<>'cancelled' AND a.parent_assignment_id IS NULL AND a.id NOT GLOB 'cell-player-*'`).get(JSON.stringify(scopes), employee.id, date) };
}

export function staffDashboard(db, employee, motivationEnabled, recommendationSources, policy, requestedKpiUnit = null) {
  const date = nowIso();
  const learning = db.prepare(`SELECT count(*) AS total,count(CASE WHEN status='completed' THEN 1 END) AS completed,
    count(CASE WHEN status<>'completed' AND (status='overdue' OR due_at<?) THEN 1 END) AS overdue
    FROM learning_assignments WHERE employee_id=? AND parent_assignment_id IS NULL AND status<>'cancelled' AND id NOT GLOB 'cell-player-*'`).get(date, employee.id);
  const upcoming = db.prepare(`SELECT a.id,a.status,a.due_at AS dueAt,c.course_type AS type,v.title,a.course_version AS version,
    COALESCE(p.progress_percent,0) AS progress, CASE WHEN a.status='overdue' OR a.due_at<? THEN 1 ELSE 0 END AS isOverdue FROM learning_assignments a
    JOIN courses c ON c.id=a.course_id JOIN course_versions v ON a.course_id=v.course_id AND a.course_version=v.version
    LEFT JOIN learning_progress p ON p.assignment_id=a.id AND p.employee_id=a.employee_id
    WHERE a.employee_id=? AND a.parent_assignment_id IS NULL AND a.status IN ('assigned','in_progress','overdue') AND a.id NOT GLOB 'cell-player-*'
    ORDER BY isOverdue DESC,a.due_at IS NULL,a.due_at,a.assigned_at,a.id LIMIT 3`).all(date, employee.id);
  const admin = hasRole(employee, ["portal_admin"]) ? {
    registrations: db.prepare("SELECT count(*) AS n FROM registration_requests WHERE status='pending' AND expires_at>?").get(date).n,
    rosterReturns:gatewayRosterReturnSummary(db,recommendationSources),
    rosterStale:gatewayRosterFreshness(db,recommendationSources,date).stale,
    redemptions: motivationEnabled
      ? db.prepare("SELECT count(*) AS n FROM reward_redemptions WHERE status='requested'").get().n : 0,
  } : null;
  const library = libraryDashboard(db, employee.id, 20);
  const news = newsFeed(db, employee.id, 20);
  const recommendations = staffRecommendations(db, employee.id, recommendationSources, 20);
  const { formulaVersion, total, counts, value } = employeeKnowledge(db, employee.id, date);
  const { week, discipline } = weeklyLearningMetrics(db,employee.id,date);
  const overview = {
    learning: { ...learning, upcoming },
    knowledge: { formulaVersion, total, counts, value },
    coverage:employeeLearningCoverage(db,employee.id,date),
    weeklyLearning: { total:week.total, completed:week.completed, discipline, hasPendingMain:Boolean(week.pendingMain),
      hasCarried:week.hasCarried,
      paused:weeklySchedulePaused(readWeeklySchedule(db),week,employee.id,db) },
    recommendations: recommendations.slice(0,3),
    tasks: staffTaskSummary(db, employee.id, date),
    salesKpi: staffTurnoverKpi(db,employee,date,requestedKpiUnit),
    salesKpiUnits: turnoverUnits(db,employee,date),
    salesKpiSelected: requestedKpiUnit,
    library: { ...library, recent: library.recent.slice(0,3) },
    motivation: motivationEnabled ? { balance: db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(employee.id)?.balance || 0 } : null,
    news: news.slice(0,3),
    calendar: staffCalendar(db, employee.id, { now: date, limit: 3, birthdayLimit: 3 }),
    services: staffServiceSummary(db, employee.id),
    team: teamTotals(db, employee, date),
    admin,
  };
  const weeklyRubyEarned = motivationEnabled ? db.prepare(`SELECT COALESCE(sum(delta),0) AS total FROM points_ledger
    WHERE employee_id=? AND occurred_at>=? AND occurred_at<=? AND delta>0
      AND event_type IN ('motivation.rule.award','learning.test.bonus','learning.test.bonus_adjustment','task.approved')`)
    .get(employee.id,week.start,date).total : null;
  const requiredNews = newsFeed(db, employee.id, Infinity, {onlyPending:true});
  const feed = buildDashboardFeed(db, employee, {
    ...overview, library, news, requiredNews, recommendations, weeklyPackages:[week,...week.carried],
  }, { now: date, policy });
  return { ...overview, asOf:date, timeZone:companyTimeZone, feed, newsShowcase:news, weeklyRubyEarned,
    hasLibraryContent: !feed.myDay.length && hasVisibleLibraryContent(db,employee.id) };
}

function newsFields(db, input) {
  const title = typeof input?.title === "string" ? input.title.trim() : "";
  const body = typeof input?.body === "string" ? input.body.trim() : "";
  if (input?.orgUnitId != null && typeof input.orgUnitId !== "string") throw failure(400, "Подразделение недоступно.");
  const orgUnitId = input?.orgUnitId?.trim() || null;
  const importance = input?.importance ?? "regular";
  const dueDay = input?.dueDay ?? "";
  if (!title || title.length > 160 || !body || body.length > 4000) throw failure(400, "Введите заголовок до 160 и текст до 4 000 символов.");
  if (orgUnitId && !db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1").get(orgUnitId)) {
    throw failure(400, "Подразделение недоступно.");
  }
  if (!["regular","important","required"].includes(importance) || typeof dueDay !== "string" ||
      dueDay && (importance !== "required" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(dueDay))) {
    throw failure(400, "Срок ознакомления доступен для обязательного объявления.");
  }
  const minute = dueDay ? parseCompanyMinute(`${dueDay}T23:59`) : null;
  if (dueDay && !minute) throw failure(400, "Проверьте дату окончания ознакомления.");
  const dueAt = minute ? new Date(Date.parse(minute) + 59_999).toISOString() : null;
  const audience = {};
  for (const [key,query] of Object.entries({
    unitIds:"SELECT id FROM org_units WHERE active=1",
    positionIds:"SELECT DISTINCT position_id AS id FROM employees WHERE employment_status='active' AND position_id IS NOT NULL",
    employeeIds:"SELECT id FROM employees WHERE employment_status='active'",
  })) {
    const values = input.audience?.[key] ?? [];
    if (!Array.isArray(values) || values.length>5000 || values.some(value=>typeof value!=="string")) throw failure(400,"Проверьте аудиторию.");
    const valid = new Set(db.prepare(query).all().map(row=>row.id));
    if (values.some(value=>!valid.has(value))) throw failure(400,"В аудитории есть недоступные получатели.");
    if (values.length) audience[key]=[...new Set(values)];
  }
  const timing={};
  for (const key of ["scheduledAt","expiresAt","pinnedUntil"]) {
    timing[key]=input[key] ? parseCompanyMinute(input[key]) : null;
    if (input[key] && !timing[key]) throw failure(400,"Проверьте даты публикации.");
  }
  const start=timing.scheduledAt;
  if (start && [timing.expiresAt,timing.pinnedUntil,dueAt].some(end=>end && start>=end)) throw failure(400,"Сроки должны быть позже начала публикации.");
  return { title, body, orgUnitId, importance, dueAt, ...timing,
    audience:Object.keys(audience).length ? JSON.stringify(audience) : null };
}

function acknowledgeNews(db, employee, id) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const [row] = newsFeed(db,employee.id,1,{id,archive:true});
    if (row?.importance!=="required") throw failure(404, "Объявление недоступно.");
    const now = nowIso();
    const saved = db.prepare(`INSERT INTO portal_news_acknowledgements(news_id,employee_id,acknowledged_at) VALUES(?,?,?)
      ON CONFLICT(news_id,employee_id) DO NOTHING`).run(id, employee.id, now);
    if (saved.changes) db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,occurred_at)
      VALUES(?,?,?,'news.acknowledged','news',?,?)`).run(randomUUID(), employee.id, employee.employeeNumber, id, now);
    const result = db.prepare("SELECT acknowledged_at AS acknowledgedAt FROM portal_news_acknowledgements WHERE news_id=? AND employee_id=?").get(id, employee.id);
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

export async function handleStaffPortal({ db, auth, req, res, url, json, readJson, motivationEnabled, recommendationSources }) {
  if (!auth) throw failure(401, "Войдите в портал.");
  const employee = auth.employee;
  const path = url.pathname;
  const method = req.method;
  if (path === "/api/portal/dashboard" && method === "GET") return json(res, 200,
    staffDashboard(db, employee, motivationEnabled, recommendationSources, undefined, url.searchParams.get("kpiUnit")));
  if (path === "/api/portal/kpi" && method === "GET") return json(res,200,staffTurnoverKpi(db,employee,nowIso(),url.searchParams.get("unitId")));
  if (path === "/api/portal/search" && method === "GET") return json(res,200,searchStaffPortal(db,employee.id,url.searchParams.get("q")));
  if (path === "/api/portal/profile" && method === "GET") {
    const account = db.prepare("SELECT login,password_hash IS NOT NULL AS hasPassword FROM accounts WHERE employee_id=?").get(employee.id);
    const saved = db.prepare("SELECT contact_email FROM employees WHERE id=?").get(employee.id);
    const achievements = personalAchievements(db, employee.id);
    const earnedAvatars = achievements.filter(award => award.kind === "avatar")
      .map(award => ({ id: award.id, label: award.name, symbol: award.symbol, earned: true }));
    return json(res, 200, { employee, login: account.login, email: saved.contact_email,
      canChangePassword: Boolean(account.hasPassword), avatars: [...staffAvatars, ...earnedAvatars],
      achievements, title: savedAchievement(db, employee.id, "title") });
  }
  if (path === "/api/portal/profile/avatar" && method === "PUT") {
    const body = await readJson(req, 4096);
    const base = staffAvatars.find(option => option.id === body?.avatarId);
    const earned = base ? null : personalAchievement(db, employee.id, body?.avatarId, "avatar");
    if (!base && !earned) throw failure(400, "Выберите доступный вам аватар.");
    const avatar = base ?? { id: earned.id, label: earned.name, symbol: earned.symbol };
    writeStaffAction(db, employee, "profile.avatar.updated", "employee", employee.id, { avatarId: avatar.id }, date => {
      if (base) db.prepare(`INSERT INTO employee_preferences(employee_id,avatar_id,updated_at) VALUES(?,?,?)
        ON CONFLICT(employee_id) DO UPDATE SET avatar_id=excluded.avatar_id,updated_at=excluded.updated_at`).run(employee.id, avatar.id, date);
      selectAchievement(db, employee.id, "avatar", earned?.id ?? null);
    });
    return json(res, 200, { avatar });
  }
  if (path === "/api/portal/profile/title" && method === "PUT") {
    const body = await readJson(req, 4096);
    const title = personalAchievement(db, employee.id, body?.titleId, "title");
    if (!title && body?.titleId !== null) throw failure(400, "Выберите доступное вам звание.");
    const titleId = title?.id ?? null;
    writeStaffAction(db, employee, "profile.title.updated", "employee", employee.id, { titleId }, () => {
      selectAchievement(db, employee.id, "title", titleId);
    });
    return json(res, 200, { title });
  }
  if (path === "/api/portal/news" && method === "GET") {
    const offset = Math.min(10000, Math.max(0, Number.parseInt(url.searchParams.get("offset"), 10) || 0));
    const rows = newsFeed(db, employee.id, 21, {offset,important:url.searchParams.get("importance")==="important",archive:url.searchParams.get("archive")==="1"});
    return json(res, 200, { news: rows.slice(0, 20), offset, hasMore: rows.length > 20 });
  }
  const detail = path.match(/^\/api\/portal\/news\/([a-f0-9-]{36})(?:\/asset\/([a-f0-9]{32}))?$/);
  if (detail && method==="GET") {
    const [,id,asset]=detail;
    if (asset) {
      const file = (hasPermission(employee,"news.manage",{global:true}) || newsFeed(db,employee.id,1,{id,archive:true}).length)
        && db.prepare("SELECT name,media_type,data FROM portal_news_assets WHERE news_id=? AND id=?").get(id,asset);
      if (!file) throw failure(404,"Файл недоступен.");
      return newsAssetResponse(res,file,req.headers.range,url.searchParams.has("download"));
    }
    const [article]=newsFeed(db,employee.id,1,{id,archive:true});
    if (!article) throw failure(404,"Новость недоступна.");
    return json(res,200,article);
  }
  const receipt = path.match(/^\/api\/portal\/news\/([a-f0-9-]{36})\/acknowledge$/);
  if (receipt && method === "POST") return json(res, 200, acknowledgeNews(db, employee, receipt[1]));
  const view = path.match(/^\/api\/portal\/news\/([a-f0-9-]{36})\/view$/);
  if (view && method === "POST") {
    if (!newsFeed(db,employee.id,1,{id:view[1],archive:true}).length) throw failure(404,"Новость недоступна.");
    db.prepare(`INSERT INTO portal_news_views(news_id,employee_id,viewed_at) VALUES(?,?,?)
      ON CONFLICT(news_id,employee_id) DO NOTHING`).run(view[1],employee.id,nowIso());
    return json(res,200,{viewed:true});
  }
  const reaction = path.match(/^\/api\/portal\/news\/([a-f0-9-]{36})\/reaction$/);
  if (reaction && ["PUT","DELETE"].includes(method)) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const [row]=newsFeed(db,employee.id,1,{id:reaction[1],archive:true});
      if (!row) throw failure(404,"Новость недоступна.");
      if (method==="PUT") db.prepare(`INSERT INTO portal_news_reactions(news_id,employee_id,created_at) VALUES(?,?,?)
        ON CONFLICT(news_id,employee_id) DO NOTHING`).run(row.id,employee.id,nowIso());
      else db.prepare("DELETE FROM portal_news_reactions WHERE news_id=? AND employee_id=?").run(row.id,employee.id);
      const count = db.prepare("SELECT count(*) AS total FROM portal_news_reactions WHERE news_id=?").get(row.id).total;
      db.exec("COMMIT");
      return json(res,200,{reacted:method==="PUT",count});
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }

  const management = "/api/portal/manage/news";
  const item = path.match(/^\/api\/portal\/manage\/news\/([a-f0-9-]{36})(?:\/(publish|archive|acknowledgements|analytics))?$/);
  if (path !== management && !item) throw failure(404, "Раздел не найден.");
  if (!hasPermission(employee, "news.manage", { global: true })) throw failure(403, "Требуется роль менеджера обучения.");
  if (path === management && method === "GET") {
    const offset = Math.min(100000, Math.max(0, Number.parseInt(url.searchParams.get("offset"), 10) || 0));
    const rows = db.prepare(`SELECT n.id,n.title,n.status,n.audience_json,n.importance,n.published_at,n.scheduled_at,n.expires_at,n.pinned_until,
      n.cover_id,n.cover_x,n.cover_y,u.name AS org_name,e.full_name AS author,
      (SELECT count(*) FROM portal_news_views WHERE news_id=n.id) AS views,
      (SELECT count(*) FROM portal_news_reactions WHERE news_id=n.id) AS reactions,
      (SELECT count(*) FROM portal_news_acknowledgements WHERE news_id=n.id) AS acknowledgements
      FROM portal_news n LEFT JOIN org_units u ON n.org_unit_id=u.id LEFT JOIN employees e ON e.id=n.author_employee_id
      ORDER BY n.updated_at DESC,n.id LIMIT 31 OFFSET ?`).all(offset);
    const units = db.prepare("SELECT id,name,unit_type FROM org_units WHERE active=1 ORDER BY name,id").all();
    const positions = db.prepare(`SELECT DISTINCT p.id,p.name FROM hr_positions p JOIN employees e ON e.position_id=p.id
      WHERE e.employment_status='active' ORDER BY p.name,p.id`).all();
    const employees = db.prepare(`SELECT id,full_name AS name,employee_number AS number FROM employees
      WHERE employment_status='active' ORDER BY full_name,id`).all();
    const now=nowIso();
    const news=rows.slice(0,30).map(row=>({...row,cover:newsCover(row),displayStatus:row.status==="published"
      ? row.published_at>now ? "scheduled" : row.expires_at && row.expires_at<=now ? "archived" : "published" : row.status}));
    return json(res, 200, { news, units, positions, employees, offset, hasMore: rows.length > 30 });
  }
  if (item && !item[2] && method==="GET") {
    const row=db.prepare("SELECT * FROM portal_news WHERE id=?").get(item[1]);
    if (!row) throw failure(404,"Новость не найдена.");
    return json(res,200,{...row,article:JSON.parse(row.article_json ?? "null"),cover:newsCover(row)});
  }
  if (["acknowledgements","analytics"].includes(item?.[2]) && method === "GET") {
    const row = db.prepare("SELECT id,importance FROM portal_news WHERE id=?").get(item[1]);
    if (!row || item[2]==="acknowledgements" && row.importance!=="required") throw failure(404, "Объявление не найдено.");
    const audience = new Set(db.prepare(`SELECT e.id FROM employees e CROSS JOIN portal_news n WHERE n.id=? AND (${newsTarget})`)
      .all(row.id).map(entry=>entry.id));
    const confirmed = db.prepare(`SELECT e.id,e.full_name AS name,a.acknowledged_at AS acknowledgedAt
      FROM portal_news_acknowledgements a JOIN employees e ON e.id=a.employee_id WHERE a.news_id=?`).all(row.id);
    const done = new Set(confirmed.map(entry => entry.id));
    const pending = row.importance==="required" ? [...audience].filter(id => !done.has(id)) : [];
    const remaining = db.prepare(`SELECT id AS employeeId,full_name AS name FROM employees
      WHERE id IN (SELECT value FROM json_each(?)) ORDER BY full_name,id`).all(JSON.stringify(pending));
    const views=db.prepare("SELECT employee_id AS id FROM portal_news_views WHERE news_id=?").all(row.id);
    const reactions=db.prepare("SELECT count(*) AS total FROM portal_news_reactions WHERE news_id=?").get(row.id).total;
    return json(res, 200, { total: audience.size, views:views.length, covered:views.filter(view=>audience.has(view.id)).length,
      reactions, required:row.importance==="required",
      confirmed: confirmed.map(({ id, ...entry }) => ({ ...entry, employeeId: id, inAudience: audience.has(id) })), pending: remaining });
  }
  if (path === management && method === "POST") {
    const input = await readJson(req, newsSaveLimit);
    const data = newsFields(db, input);
    const content = await newsContent(input);
    const id = randomUUID();
    writeStaffAction(db, employee, "news.created", "news", id, { orgUnitId: data.orgUnitId, importance: data.importance, dueAt: data.dueAt }, date => {
      db.prepare(`INSERT INTO portal_news(id,title,body,org_unit_id,importance,review_due_at,status,author_employee_id,created_at,updated_at,
        audience_json,scheduled_at,expires_at,pinned_until) VALUES(?,?,?,?,?,?,'draft',?,?,?,?,?,?,?)`)
        .run(id, data.title, data.body, data.orgUnitId, data.importance, data.dueAt, employee.id, date, date,
          data.audience,data.scheduledAt,data.expiresAt,data.pinnedUntil);
      saveNewsContent(db,id,content);
    });
    return json(res, 201, { id });
  }
  if (item && method === "PUT" && !item[2]) {
    const input = await readJson(req, newsSaveLimit);
    const data = newsFields(db,input);
    const content = Object.hasOwn(input,"article") ? await newsContent(input) : null;
    writeStaffAction(db, employee, "news.updated", "news", item[1], { orgUnitId: data.orgUnitId, importance: data.importance, dueAt: data.dueAt }, date => {
      const result = db.prepare(`UPDATE portal_news SET title=?,body=?,org_unit_id=?,importance=?,review_due_at=?,updated_at=?,
        audience_json=?,scheduled_at=?,expires_at=?,pinned_until=?,
        published_at=CASE WHEN status='published' THEN max(COALESCE(?,?),?) ELSE published_at END
        WHERE id=? AND (status='draft' OR (status='published' AND published_at>?))`)
        .run(data.title, data.body, data.orgUnitId, data.importance, data.dueAt, date,
          data.audience,data.scheduledAt,data.expiresAt,data.pinnedUntil,data.scheduledAt,date,date,item[1],date);
      if (!result.changes) throw failure(409, "Редактировать можно черновик или запланированную новость.");
      if (content) saveNewsContent(db,item[1],content);
    });
    return json(res, 200, { updated: true });
  }
  if (item && method === "POST" && ["publish","archive"].includes(item[2])) {
    const publish = item[2] === "publish";
    writeStaffAction(db, employee, publish ? "news.published" : "news.archived", "news", item[1], {}, date => {
      const change = publish
        ? db.prepare(`UPDATE portal_news SET status='published',published_at=max(COALESCE(scheduled_at,?),?),updated_at=? WHERE id=? AND status='draft'
          AND (review_due_at IS NULL OR review_due_at>=?)
          AND (expires_at IS NULL OR expires_at>?) AND (pinned_until IS NULL OR pinned_until>?)
          AND (org_unit_id IS NULL OR EXISTS (SELECT 1 FROM org_units WHERE id=portal_news.org_unit_id AND active=1))`)
          .run(date,date,date,item[1],date,date,date)
        : db.prepare("UPDATE portal_news SET status='archived',updated_at=? WHERE id=? AND status<>'archived'").run(date, item[1]);
      if (!change.changes) throw failure(409, "Проверьте статус новости, аудиторию и срок ознакомления.");
    });
    return json(res, 200, { updated: true });
  }
  throw failure(405, "Действие не поддерживается.");
}
