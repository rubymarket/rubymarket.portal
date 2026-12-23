import { employeeScopeArguments, visibleEmployeesCte } from "./portal-permissions.mjs";
import { employeeWeeklyHistory, learningWeek } from "./learning-weekly-metrics.mjs";
import { overdueAssignment, personalAssignmentStats, personalLearningIndicators, personalLearningProfile } from "./learning-personal-profile.mjs";
import { storeOverduePackages } from "./learning-weekly-overdue.mjs";
import { summarizeKnowledgeCounts } from "./learning-knowledge.mjs";

export const storeAnalyticsPath = "/api/learning/reports/store";
const pageSize = 25;
const team = `${visibleEmployeesCte}, team AS (
  SELECT e.id,e.full_name AS name,e.position_title AS position FROM employees e
  WHERE e.employment_status='active' AND (e.id=? OR e.id IN (SELECT id FROM visible_employees))
)`;

function mean(values) {
  const present = values.filter(Number.isFinite);
  const tenths = present.reduce((sum,value)=>sum+Math.round(value*10),0);
  return {value:present.length ? Math.round(tenths/present.length)/10 : null,people:present.length};
}

function historicalKnowledge(snapshots) {
  const present = snapshots.filter(row=>row.goals>0 && Number.isFinite(row.knowledge));
  const goals = present.reduce((sum,row)=>sum+row.goals,0);
  const totalWeight = present.reduce((sum,row)=>sum+row.weight,0);
  return {value:goals ? Math.round(totalWeight/goals*1000)/10 : null,people:present.length};
}

function storeHistory(db,args,week,now) {
  const rows = db.prepare(`${team}, snapshots AS (
    SELECT s.* FROM team JOIN learning_index_snapshots s ON s.employee_id=team.id
    WHERE s.week_start BETWEEN date(?,'-189 days') AND ? AND s.captured_at<=?
  )
    SELECT s.week_start AS weekStart,
      json_extract(s.knowledge_json,'$.value') AS knowledge,json_extract(s.discipline_json,'$.value') AS discipline,
      json_extract(s.knowledge_json,'$.total') AS goals,
      COALESCE(json_extract(s.knowledge_json,'$.counts.retained')+0.5*json_extract(s.knowledge_json,'$.counts.practicing')+
        0.25*json_extract(s.knowledge_json,'$.counts.needsPractice'),
        json_extract(s.knowledge_json,'$.value')*0.01*json_extract(s.knowledge_json,'$.total')) AS weight
    FROM snapshots s ORDER BY s.week_start DESC`)
    .all(...args,week.localStart,week.localStart,now);
  const weeks = new Map();
  for (const row of rows) {
    if (!weeks.has(row.weekStart)) weeks.set(row.weekStart,[]);
    weeks.get(row.weekStart).push(row);
  }
  return [...weeks].map(([weekStart,snapshots])=>({weekStart,
    knowledge:historicalKnowledge(snapshots),discipline:mean(snapshots.map(row=>row.discipline))}));
}

async function buildStoreOverview(db,args,week,now,res) {
  const records = db.prepare(`${team} SELECT * FROM team ORDER BY name,id`).all(...args);
  const counts = {retained:0,practicing:0,needsPractice:0,unassessed:0};
  const currentWeek = {start:week.localStart,through:week.localThrough,total:0,completed:0};
  const employees = [];
  const overdueByEmployee = new Map();
  for (const {employeeId,review,practical,additionalRoutes} of storeOverduePackages(db,records.map(({id})=>id),now)) {
    if (!overdueByEmployee.has(employeeId)) overdueByEmployee.set(employeeId,{checks:0,routes:new Set()});
    const subtotal = overdueByEmployee.get(employeeId);
    subtotal.checks += Number(Boolean(review))+practical;
    for (const route of additionalRoutes) subtotal.routes.add(route);
  }
  let attention = 0, sliceStart = performance.now();
  for (const employee of records) {
    if (res.destroyed) return null;
    const metrics = personalLearningIndicators(db,employee.id,week,now);
    const extra = overdueByEmployee.get(employee.id);
    const overdue = personalAssignmentStats(db,employee.id,now).overdue+(extra ? extra.checks+extra.routes.size : 0);
    for (const state of Object.keys(counts)) counts[state] += metrics.knowledge.counts[state];
    currentWeek.total += metrics.currentWeek.total;
    currentWeek.completed += metrics.currentWeek.completed;
    attention += Number(overdue>0);
    employees.push({...employee,knowledge:metrics.knowledge.value,discipline:metrics.discipline.value,
      currentWeek:metrics.currentWeek,overdue});
    if (performance.now()-sliceStart>12) {
      await new Promise(resolve=>setImmediate(resolve));
      sliceStart = performance.now();
    }
  }
  const people = employees.filter(row=>Number.isFinite(row.knowledge)).length;
  return {employees,currentWeek,attention,knowledge:{...summarizeKnowledgeCounts(counts),people},
    discipline:mean(employees.map(row=>row.discipline)),history:storeHistory(db,args,week,now)};
}

function assignmentHistory(db,employeeId,now,offset,filter,overduePackages) {
  const extra = Object.fromEntries(overduePackages.flatMap(({deadline,additionalRoutes})=>additionalRoutes.map(id=>[id,deadline])));
  const rows = db.prepare(`WITH extra AS (SELECT key,value FROM json_each(?)), assignments AS (
    SELECT a.id,v.title,a.status,a.assigned_at AS assignedAt,COALESCE(a.due_at,extra.value) AS dueAt,
      COALESCE(p.progress_percent,CASE WHEN a.status='completed' THEN 100 ELSE 0 END) AS progress,
      (${overdueAssignment} OR extra.key IS NOT NULL) AS overdue
    FROM learning_assignments a JOIN course_versions v ON v.course_id=a.course_id AND v.version=a.course_version
    LEFT JOIN learning_progress p ON p.assignment_id=a.id AND p.employee_id=a.employee_id
    LEFT JOIN extra ON extra.key=a.id
    WHERE a.employee_id=? AND a.parent_assignment_id IS NULL
  ) SELECT title,status,assignedAt,dueAt,progress,overdue FROM assignments
    WHERE (?='all' OR overdue) ORDER BY overdue DESC,assignedAt DESC,id DESC LIMIT ? OFFSET ?`)
    .all(JSON.stringify(extra),now,employeeId,filter,pageSize+1,offset);
  return {rows:rows.slice(0,pageSize),offset,filter,previous:offset ? Math.max(0,offset-pageSize) : null,
    next:rows.length>pageSize ? offset+pageSize : null};
}

export async function handleStoreAnalytics({db,res,url,auth,json,openReader}) {
  const employee = auth.employee;
  const scopes = employee.roles.filter(role=>role.code==="store_manager").map(role=>role.scope_org_unit_id).filter(Boolean);
  const stores = db.prepare(`SELECT id,name FROM org_units WHERE active=1 AND unit_type='store'
    AND id IN (SELECT value FROM json_each(?)) ORDER BY name,id`).all(JSON.stringify(scopes));
  if (!stores.length) return json(res,403,{error:"Нет доступа к аналитике магазина."});
  const requested = url.searchParams.get("store") || stores[0].id;
  const store = stores.find(unit=>unit.id===requested);
  if (!store) return json(res,403,{error:"Магазин находится вне вашей области доступа."});
  const args = [...employeeScopeArguments({global:false,orgUnits:[store.id]}),employee.id];
  const now = new Date().toISOString();
  const reader = openReader();
  try {
    reader.exec("BEGIN");
    if (url.pathname===`${storeAnalyticsPath}/profile`) {
      const id = url.searchParams.get("employee") || "";
      const filter = url.searchParams.get("filter") || "all";
      const offset = Number(url.searchParams.get("offset") || 0);
      if (!id || id.length>140 || !["all","overdue"].includes(filter) || !Number.isSafeInteger(offset) || offset<0) {
        return json(res,400,{error:"Проверьте параметры учебного профиля."});
      }
      const member = reader.prepare(`${team} SELECT * FROM team WHERE id=?`).get(...args,id);
      if (!member) return json(res,404,{error:"Сотрудник не найден в команде магазина."});
      const overduePackages = storeOverduePackages(reader,[id],now);
      const assignments = assignmentHistory(reader,id,now,offset,filter,overduePackages);
      if (url.searchParams.get("part")==="assignments") return json(res,200,{assignments});
      const {packages} = employeeWeeklyHistory(reader,id,now,learningWeek(now));
      const weeks = packages.map(({localStart,localThrough,total,completed,required,onTime})=>
        ({start:localStart,through:localThrough,total,completed,required,onTime}));
      const overdueChecks = overduePackages.filter(({review,practical})=>review || practical)
        .map(({deadline,review,practical})=>({deadline,review,practical}));
      return json(res,200,{employee:member,profile:personalLearningProfile(reader,id,now),assignments,weeks,overdueChecks});
    }
    const data = await buildStoreOverview(reader,args,learningWeek(now),now,res);
    if (!res.destroyed) return json(res,200,{stores,store,selfId:employee.id,...data});
  } finally { reader.close(); }
}
