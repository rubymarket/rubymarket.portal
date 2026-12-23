import { randomUUID } from "node:crypto";
import { formatCompanyMinute } from "./company-calendar.mjs";
import { pausedWeeklyEmployees, readWeeklySchedule } from "./learning-weekly-pauses.mjs";
import { publishPortalNotification } from "./notification-api.mjs";
import { scopedManagementRoles } from "./portal-permissions.mjs";
import { reconcileScopedRolesIfDirty } from "./scoped-role-rules.mjs";

const hour = 3_600_000;
const lookback = (now, hours) => new Date(Date.parse(now) - hours * hour).toISOString();
const deadline = "COALESCE(p.effective_until,p.week_until)";
const pendingRoutes = `FROM learning_weekly_blocks b JOIN learning_assignments a ON a.id=b.assignment_id
  WHERE b.required=1 AND b.excluded_at IS NULL AND a.status IN ('assigned','in_progress','overdue')`;
const overduePackages = `pending AS (
  SELECT p.id,p.employee_id,e.org_unit_id AS unit_id,e.full_name,u.name AS unit_name,p.week_start,${deadline} AS deadline,
    (SELECT COUNT(*) ${pendingRoutes} AND b.package_id=p.id) AS routes,
    (SELECT r.kind FROM learning_weekly_reviews r WHERE r.package_id=p.id AND r.submitted_at IS NULL AND r.excluded_at IS NULL
      AND EXISTS(SELECT 1 FROM learning_weekly_review_questions q WHERE q.package_id=r.package_id)) AS review_kind,
    EXISTS(SELECT 1 FROM learning_weekly_cases w JOIN practical_task_assignments a ON a.id=w.assignment_id
      WHERE w.package_id=p.id AND w.excluded_at IS NULL AND a.status IN ('assigned','returned')) AS practical
  FROM learning_weekly_packages p JOIN employees e ON e.id=p.employee_id
  LEFT JOIN org_units u ON u.id=e.org_unit_id
  WHERE ${deadline} BETWEEN :from AND :through AND p.published_at<=:now AND e.employment_status='active'
    AND e.id NOT IN (SELECT value FROM json_each(:paused))
), overdue AS (
  SELECT * FROM pending WHERE routes>0 OR review_kind IS NOT NULL OR practical=1
)`;

const blockFilters = {
  route:"routes>0", interval:"review_kind='interval'", quarterly:"review_kind='quarterly'", case:"practical=1",
};
const pageSize = 50;

export function weeklyOverdueFilters(url) {
  const params = url.searchParams;
  const employee = (params.get("employee") || "").trim().toLocaleLowerCase("ru");
  const org = params.get("org") || "";
  const block = params.get("block") || "";
  const format = params.get("format") || "";
  const offset = Number(params.get("offset") || 0);
  if (employee.length>160 || org.length>140 || block && !Object.hasOwn(blockFilters,block) ||
      !["","csv"].includes(format) || !Number.isSafeInteger(offset) || offset<0) {
    throw Object.assign(new Error("Проверьте фильтры отчёта по просроченным пакетам."),{status:400});
  }
  return {employee,org,block,format,offset};
}

function weeklyOverdueSelection(db,scope,employeeId,filters,now) {
  const {employee,org,block} = filters;
  const query = `WITH RECURSIVE permitted(id) AS (
    SELECT id FROM org_units WHERE active=1 AND id IN (SELECT value FROM json_each(:units))
    UNION SELECT u.id FROM org_units u JOIN permitted p ON p.id=u.parent_id WHERE u.active=1
  ), selected_units(id) AS (
    SELECT id FROM org_units WHERE id=:org AND active=1
    UNION SELECT u.id FROM org_units u JOIN selected_units p ON p.id=u.parent_id WHERE u.active=1
  ), ${overduePackages}
  SELECT id,employee_id,full_name,unit_name,week_start,deadline,routes,review_kind,practical,
    (SELECT json_group_array(title) FROM (
      SELECT (SELECT title FROM course_versions v WHERE v.course_id=a.course_id AND v.version=a.course_version) AS title
      ${pendingRoutes} AND b.package_id=overdue.id ORDER BY b.kind,a.id
    )) AS route_titles
  FROM overdue
  WHERE employee_id<>:self AND (:global=1 OR unit_id IN (SELECT id FROM permitted))
    AND (:org='' OR unit_id IN (SELECT id FROM selected_units))
    ${employee ? "AND (instr(report_fold(full_name),:employee)>0 OR instr(report_fold(employee_id),:employee)>0)" : ""}
    ${block ? `AND ${blockFilters[block]}` : ""}
  ORDER BY deadline DESC,id`;
  const params = {
    units:JSON.stringify(scope.orgUnits), global:Number(scope.global), self:employeeId,
    now, from:lookback(now,12*7*24), through:now,
    paused:JSON.stringify(pausedWeeklyEmployees(db,now)), org:org || "",
    ...(employee && {employee}),
  };
  return {query,params};
}

function overdueRow(row) {
  const {route_titles,week_start,...rest} = row;
  return {...rest,routeTitles:JSON.parse(route_titles).filter(Boolean),weekStart:formatCompanyMinute(week_start).slice(0,10)};
}

export function weeklyOverdueReport(db, scope, employeeId, offset, now = new Date().toISOString(), filters = {}) {
  const {query,params} = weeklyOverdueSelection(db,scope,employeeId,filters,now);
  const rows = db.prepare(`${query} LIMIT :limit OFFSET :offset`).all({...params,limit:pageSize+1,offset});
  return {rows:rows.slice(0,pageSize).map(overdueRow),next:rows.length>pageSize ? offset+pageSize : null,pageSize};
}

export function* iterateWeeklyOverdueReport(db,scope,employeeId,filters,now = new Date().toISOString()) {
  const {query,params} = weeklyOverdueSelection(db,scope,employeeId,filters,now);
  for (const row of db.prepare(query).iterate(params)) yield overdueRow(row);
}

export function storeOverduePackages(db,employeeIds,now) {
  return db.prepare(`WITH ${overduePackages}
    SELECT employee_id AS employeeId,deadline,review_kind AS review,practical,
      (SELECT json_group_array(a.id) ${pendingRoutes} AND b.package_id=overdue.id AND a.parent_assignment_id IS NULL
        AND a.status<>'overdue' AND (a.due_at IS NULL OR a.due_at>=:now)) AS additionalRoutes
    FROM overdue WHERE employee_id IN (SELECT value FROM json_each(:employees))
    ORDER BY deadline DESC,id`).all({now,from:lookback(now,12*7*24),through:now,
      paused:JSON.stringify(pausedWeeklyEmployees(db,now)),employees:JSON.stringify(employeeIds)})
    .map(({additionalRoutes,...row})=>({...row,additionalRoutes:JSON.parse(additionalRoutes)}));
}

export function runWeeklyLearningEscalations(db, now = new Date().toISOString()) {
  const { escalationHours } = readWeeklySchedule(db);
  if (!escalationHours) return;
  reconcileScopedRolesIfDirty(db,now);
  const through = lookback(now,escalationHours);
  const args = { now, through, from:lookback(through,7*24), paused:JSON.stringify(pausedWeeklyEmployees(db,now)),
    managerRoles:JSON.stringify([...scopedManagementRoles]) };
  const recipients = db.prepare(`WITH RECURSIVE ${overduePackages}, ancestors(package_id,unit_id,depth,visited) AS (
    SELECT d.id,u.id,0,json_array(u.id) FROM overdue d JOIN org_units u ON u.id=d.unit_id WHERE u.active=1
    UNION ALL SELECT a.package_id,p.id,a.depth+1,json_insert(a.visited,'$[#]',p.id)
    FROM ancestors a JOIN org_units u ON u.id=a.unit_id JOIN org_units p ON p.id=u.parent_id AND p.active=1
    WHERE p.id NOT IN (SELECT value FROM json_each(a.visited))
  ), managers AS (
    SELECT DISTINCT r.scope_org_unit_id AS unit_id,e.id AS employee_id
    FROM account_role_assignments r JOIN roles role ON role.id=r.role_id
    JOIN accounts a ON a.id=r.account_id JOIN employees e ON e.id=a.employee_id
    WHERE r.scope_org_unit_id IS NOT NULL AND role.active=1 AND a.status='active' AND e.employment_status='active'
      AND role.code IN (SELECT value FROM json_each(:managerRoles))
      AND r.valid_from<=:now AND (r.valid_to IS NULL OR r.valid_to>:now)
  ), nearest AS (
    SELECT d.id,d.deadline,m.employee_id AS recipient_id,
      DENSE_RANK() OVER (PARTITION BY d.id ORDER BY a.depth) AS proximity
    FROM overdue d JOIN ancestors a ON a.package_id=d.id JOIN managers m ON m.unit_id=a.unit_id
    WHERE m.employee_id<>d.employee_id
  )
  SELECT DISTINCT n.id,n.deadline,n.recipient_id FROM nearest n WHERE n.proximity=1
    AND NOT EXISTS(SELECT 1 FROM learning_weekly_escalations sent
      WHERE sent.package_id=n.id AND sent.recipient_id=n.recipient_id AND sent.deadline=n.deadline)
  ORDER BY n.deadline,n.id,n.recipient_id LIMIT 500`);
  if (!recipients.get(args)) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    const mark = db.prepare("INSERT INTO learning_weekly_escalations VALUES(?,?,?,?)");
    const teams = new Set();
    for (const row of recipients.all(args)) {
      mark.run(row.id,row.recipient_id,row.deadline,now);
      teams.add(row.recipient_id);
    }
    for (const employeeId of teams) {
      publishPortalNotification(db,{employeeId,category:"learning_overdue",source:randomUUID(),
        title:"Просрочено недельное обучение команды",
        body:"В отчёте доступны сотрудники вашего подразделения и открытые просроченные блоки.",
        view:"weekly-overdue",now});
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
