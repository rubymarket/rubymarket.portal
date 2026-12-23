import { randomUUID } from "node:crypto";
import { setImmediate as yieldToRequests } from "node:timers/promises";
import { parseCompanyMinute } from "./company-calendar.mjs";
import { canStartLearning } from "./learning-api.mjs";
import { assignmentAudience } from "./cell-distribution.mjs";
import { validCellStudyAssignment } from "./learning-goal-evidence.mjs";
import { repeatedLearningGaps } from "./learning-knowledge.mjs";
import { prepareLearningMetric } from "./learning-metric-queries.mjs";
import { learningWeek, weeklyPackage } from "./learning-weekly-metrics.mjs";
import { publishWeeklyAssignments } from "./learning-weekly-publication.mjs";
import { hasPermission } from "./portal-permissions.mjs";
import { publishWeeklyReview, selectWeeklyReview } from "./learning-weekly-review.mjs";
import { publishWeeklyCase, selectWeeklyCase } from "./learning-weekly-case.mjs";
import { calendarPaused, readWeeklySchedule, reconcileWeeklyPauses, weeklyDeadlineProjection, weeklyPauseApplies, weeklyScheduleKey } from "./learning-weekly-pauses.mjs";

const fail = (status,message) => Object.assign(new Error(message),{status});
const day = 86_400_000;
const branch = (unit = "?") => `WITH RECURSIVE units(id) AS (
  SELECT id FROM org_units WHERE id=${unit} AND active=1
  UNION SELECT u.id FROM org_units u JOIN units parent ON u.parent_id=parent.id WHERE u.active=1
)`;
const unfinishedCarried = `EXISTS(SELECT 1 FROM learning_weekly_reviews r WHERE r.package_id=p.id AND r.submitted_at IS NULL AND r.excluded_at IS NULL)
  OR EXISTS(SELECT 1 FROM learning_weekly_cases c JOIN practical_task_assignments a ON a.id=c.assignment_id
    WHERE c.package_id=p.id AND c.excluded_at IS NULL AND a.status IN ('assigned','returned'))`;

function inAudience(db, schedule, employeeId) {
  if (!schedule.orgUnitId) return true;
  return Boolean(db.prepare(`${branch()} SELECT 1 FROM employees WHERE id=? AND org_unit_id IN (SELECT id FROM units)`)
    .get(schedule.orgUnitId,employeeId));
}

export { readWeeklySchedule };

export function weeklySchedulePaused(schedule, week, employeeId, db) {
  return weeklyPauseApplies(schedule,week,employeeId) || calendarPaused(schedule,week) && inAudience(db,schedule,employeeId);
}

function eligibleRoutes(db,cellId=null,cellVersion=null) {
  return prepareLearningMetric(db,`WITH routes AS (
    SELECT c.id,cv.version,cv.title,cv.published_at FROM courses c JOIN course_versions cv ON cv.course_id=c.id
      AND (:cellId IS NOT NULL OR cv.version=(SELECT MAX(p.version) FROM course_versions p WHERE p.course_id=c.id AND p.published_at IS NOT NULL))
    WHERE c.status<>'archived' AND c.course_type='route' AND cv.published_at IS NOT NULL AND c.id NOT GLOB 'cell-launch-*'
  )
  SELECT r.id,r.version,r.title,r.published_at AS publishedAt,p.cell_id AS cellId,p.cell_version AS cellVersion,
    v.importance,v.repeat_weeks AS repeatWeeks,v.estimated_minutes AS studyMinutes,
    (SELECT COUNT(*) FROM assessment_questions q
      JOIN assessment_bank_questions bank ON bank.snapshot_id=q.id
      JOIN learning_cell_goal_questions goal ON goal.cell_id=p.cell_id AND goal.cell_version=p.cell_version
        AND goal.question_id=bank.question_id AND goal.question_version=bank.question_version
      WHERE q.assessment_id=test.target_id AND q.version=test.target_version AND q.required=1) AS questionCount
  FROM routes r JOIN learning_route_cell_steps p ON p.course_id=r.id AND p.course_version=r.version AND p.first_step=p.step_number AND p.required=1
  JOIN learning_cells c ON c.id=p.cell_id AND c.archived_at IS NULL
  JOIN learning_cell_versions v ON v.cell_id=p.cell_id AND v.version=p.cell_version
  JOIN learning_cell_versions current ON current.cell_id=c.id AND current.version=c.current_version
  JOIN learning_routes test ON test.course_id=r.id AND test.course_version=r.version AND test.step_type='assessment' AND test.required=1
  JOIN assessments a ON a.id=test.target_id AND a.status<>'archived'
  JOIN assessment_versions version ON version.assessment_id=test.target_id AND version.version=test.target_version AND version.published_at IS NOT NULL
  WHERE ((:cellId IS NULL AND p.cell_version BETWEEN
    COALESCE(json_extract(current.distribution_json,'$.routeContentVersion'),c.current_version) AND c.current_version)
    OR (p.cell_id=:cellId AND p.cell_version=:cellVersion))
    AND NOT EXISTS (SELECT 1 FROM learning_routes s LEFT JOIN learning_route_cell_steps material
      ON material.course_id=s.course_id AND material.course_version=s.course_version AND material.step_number=s.step_number
    WHERE s.course_id=r.id AND s.course_version=r.version AND s.step_number<>test.step_number
      AND (material.first_step IS NULL OR material.first_step<>p.first_step))
    AND questionCount BETWEEN 1 AND 5
    AND questionCount=(SELECT COUNT(*) FROM assessment_questions q WHERE q.assessment_id=test.target_id AND q.version=test.target_version)
  ORDER BY CASE WHEN :cellId IS NULL THEN r.title END,r.published_at DESC,r.version DESC,r.title,r.id`).all({cellId,cellVersion});
}

const cellKey = route => `${route.cellId}@${route.cellVersion}`;

function selectWeeklyMain(db,employeeId,{schedule,now,week,inAssignmentAudience},routes,studied,active) {
  const time = Date.parse(now);
  const eligible = routes.filter(route=>!active.has(cellKey(route)) && inAssignmentAudience(route.cellId,employeeId))
    .map(route=>({...route,lastStudied:studied.get(cellKey(route))}));
  const criticalFirst = (a,b)=>Number(b.importance==="critical")-Number(a.importance==="critical");
  const available = route=>canStartLearning(db,employeeId,route.id,route.version);
  if (schedule.gapRepeatsEnabled) {
    const candidates = eligible.filter(route=>route.lastStudied &&
      Date.parse(route.lastStudied)+schedule.gapRepeatMinWeeks*7*day<=time);
    if (candidates.length && !recentGapRepeat(db,employeeId,week,now,schedule.gapRepeatActiveWeeks-1)) {
      const gaps = repeatedLearningGaps(db,employeeId,now,new Map(candidates.map(route=>[route.cellId,route.lastStudied])));
      const repeat = candidates.map(route=>({...route,gapCount:gaps.get(route.cellId) || 0}))
        .filter(route=>route.gapCount>0)
        .sort((a,b)=>b.gapCount-a.gapCount || criticalFirst(a,b) || a.lastStudied.localeCompare(b.lastStudied) || a.id.localeCompare(b.id))
        .find(available);
      if (repeat) return repeat;
    }
  }
  return eligible.filter(route=> !route.lastStudied || Date.parse(route.lastStudied)+route.repeatWeeks*7*day<=time)
    .sort((a,b)=>Number(Boolean(a.lastStudied))-Number(Boolean(b.lastStudied)) || criticalFirst(a,b) ||
      (a.lastStudied || a.publishedAt).localeCompare(b.lastStudied || b.publishedAt) || a.id.localeCompare(b.id))
    .find(available);
}

function recentGapRepeat(db,employeeId,week,now,activeWeeks) {
  if (!activeWeeks) return false;
  return Boolean(db.prepare(`WITH recent AS (
    SELECT p.id,p.selection_reason FROM learning_weekly_packages p
    WHERE p.employee_id=? AND p.week_start<? AND p.published_at>COALESCE((SELECT MAX(occurred_at) FROM audit_log
      WHERE object_type='employee' AND object_id=p.employee_id AND action='employee.roster_returned'
        AND occurred_at<=? AND json_extract(after_json,'$.mode')='restart'),'')
      AND (EXISTS(SELECT 1 FROM learning_weekly_blocks b WHERE b.package_id=p.id AND b.required=1 AND b.excluded_at IS NULL)
        OR EXISTS(SELECT 1 FROM learning_weekly_reviews r WHERE r.package_id=p.id AND r.excluded_at IS NULL)
        OR EXISTS(SELECT 1 FROM learning_weekly_cases c WHERE c.package_id=p.id AND c.excluded_at IS NULL))
    ORDER BY p.week_start DESC LIMIT ?
  ) SELECT 1 FROM recent p JOIN learning_weekly_blocks b ON b.package_id=p.id AND b.kind='main' AND b.excluded_at IS NULL
    WHERE json_extract(p.selection_reason,'$.kind')='gap_repeat' LIMIT 1`).get(employeeId,week.start,now,activeWeeks));
}

function explainWeeklyReview(review) {
  if (review.questions.length >= review.target) return null;
  const reasons = [];
  if (review.unavailable) reasons.push(review.unavailable);
  else {
    const possible = review.kind === "quarterly" ? review.target : Math.min(review.goalCount,review.target);
    if (review.available > review.questions.length) reasons.push("weekly_limit");
    if (possible < review.target) reasons.push("due_goals");
    if (review.available < possible) reasons.push("question_bank");
  }
  return { kind:review.kind,target:review.target,reasons };
}

function selectWeeklyPlan(db,id,{now,minutes,quarterly,inAssignmentAudience},{picked,studied,launch=null}) {
  const mainMinutes = picked ? picked.studyMinutes+picked.questionCount : 0;
  const remaining = minutes-mainMinutes;
  const review = selectWeeklyReview(db,id,now,studied,picked?.cellId,remaining,quarterly ? "quarterly" : "interval",inAssignmentAudience);
  const reserved = quarterly ? review.questions.length : Math.min(5,review.questions.length);
  const practice = picked ? selectWeeklyCase(db,id,picked,remaining-reserved) : null;
  if (practice && review.questions.length) {
    review.limit = Math.min(review.limit,remaining-practice.minutes);
    review.questions = review.questions.slice(0,review.limit);
  }
  const reason = picked ? { kind:launch ? "mass_launch" : picked.gapCount ? "gap_repeat" : picked.lastStudied ? "repeat_due" : "unseen",
    ...(picked.gapCount && {gapCount:picked.gapCount}),
    questionCount:picked.questionCount,studyMinutes:picked.studyMinutes,totalMinutes:mainMinutes } :
    { kind:quarterly ? "quarterly_only" : "interval_only",questionCount:review.questions.length,totalMinutes:review.questions.length };
  if (quarterly && !review.questions.length) reason.quarterlyUnavailable = review.limit<1 ? "time" : "bank";
  const reviewExplanation = explainWeeklyReview(review);
  if (reviewExplanation) reason.reviewExplanation = reviewExplanation;
  return {picked,review,practice,reason,launch};
}

function issueWeeklyPlan(db,id,context,selection) {
  const plan = selectWeeklyPlan(db,id,context,selection);
  if (!plan.picked && !plan.review.questions.length) return false;
  const {now,schedule,week} = context;
  const {picked,review,practice,reason,launch} = plan;
  const packageId = publishWeeklyAssignments(db,{employeeId:id,week,actorId:launch?.created_by ?? schedule.actorId,now,schedule,
    reason:JSON.stringify(reason),launchId:launch?.id,freshAttempts:["repeat_due","gap_repeat"].includes(reason.kind),
    blocks:picked ? [{kind:"main",courseId:picked.id,version:picked.version,required:true}] : []});
  if (review.questions.length) publishWeeklyReview(db,packageId,review);
  if (practice) publishWeeklyCase(db,packageId,id,week,practice,now);
  return true;
}

function selectMassLaunch(db,{schedule,week,mainLimit,inAssignmentAudience},{studyHistory,inProgress},{employeeId,markBlocked=()=>{}}={}) {
  if (db.prepare("SELECT 1 FROM learning_weekly_launches WHERE launched_week=?").get(week.localStart)) return null;
  const queue = db.prepare(`SELECT q.* FROM learning_weekly_launches q JOIN learning_cell_versions v
    ON v.cell_id=q.cell_id AND v.version=q.cell_version WHERE q.state='queued' AND q.target_week<=?
    ORDER BY q.target_week,v.importance='critical' DESC,q.created_at,q.id`).all(week.localStart);
  if (!queue.length) return null;
  const available = db.prepare(`${branch()} SELECT e.id FROM employees e WHERE e.employment_status='active'
    AND (? IS NULL OR e.org_unit_id IN (SELECT id FROM units))
    AND NOT EXISTS (SELECT 1 FROM learning_weekly_packages p WHERE p.employee_id=e.id AND p.week_start=?)
    ORDER BY e.id`).all(schedule.orgUnitId,schedule.orgUnitId,week.start);
  for (const launch of queue) {
    const routes = eligibleRoutes(db,launch.cell_id,launch.cell_version);
    const picked = routes.find(item=>item.studyMinutes+item.questionCount<=mainLimit);
    if (!picked) { markBlocked(launch.id,routes.length ? "time_limit" : "route_missing"); continue; }
    const key = cellKey(picked);
    const eligible = ({id}) => {
      if (!inAssignmentAudience(picked.cellId,id) || weeklyPauseApplies(schedule,week,id) || !inAudience(db,{orgUnitId:launch.org_unit_id},id) ||
          inProgress.all(id).some(item=>cellKey(item)===key) || !canStartLearning(db,id,picked.id,picked.version)) return null;
      const studied = studyHistory(id);
      return studied.has(key) ? null : {id,studied};
    };
    if (employeeId) {
      const target = available.find(({id})=>id===employeeId);
      const recipient = target && eligible(target);
      if (recipient) return {launch,picked,recipients:[recipient]};
      // The first viable launch consumes the slot even when the previewed employee is outside its audience.
      if (available.some(row=>row!==target && eligible(row))) return {launch,picked,recipients:[]};
    } else {
      const recipients = available.map(eligible).filter(Boolean);
      if (recipients.length) return {launch,picked,recipients};
    }
    markBlocked(launch.id,"no_recipients");
  }
  return null;
}

function runMassLaunch(db,context,employeePlanning) {
  const {now,week} = context;
  if (!db.prepare("SELECT 1 FROM learning_weekly_launches WHERE state='queued' AND target_week<=? LIMIT 1").get(week.localStart) ||
      db.prepare("SELECT 1 FROM learning_weekly_launches WHERE launched_week=?").get(week.localStart)) return 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    let count = 0;
    const blocked = db.prepare("UPDATE learning_weekly_launches SET blocked_reason=? WHERE id=? AND blocked_reason IS NOT ?");
    const selection = selectMassLaunch(db,context,employeePlanning,{markBlocked:(id,reason)=>blocked.run(reason,id,reason)});
    if (selection) {
      const {launch,picked,recipients} = selection;
      for (const {id,studied} of recipients) issueWeeklyPlan(db,id,context,{picked,studied,launch});
      count = recipients.length;
      db.prepare(`UPDATE learning_weekly_launches SET state='launched',blocked_reason=NULL,launched_week=?,launched_at=?,launched_count=?
        WHERE id=?`).run(week.localStart,now,count,launch.id);
      db.prepare("UPDATE learning_cell_versions SET novelty=0,launch_requested=0 WHERE cell_id=? AND version=?").run(launch.cell_id,launch.cell_version);
    }
    db.exec("COMMIT");
    return count;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function checkSchedule(db, actor, input, now) {
  const current = readWeeklySchedule(db);
  if (current.revision !== input?.revision) throw fail(409,"Настройки изменились. Откройте их заново.");
  const { enabled,startTime,maxMinutes,orgUnitId,courses,pauses,absences=current.absences,
    quarterlyWeeks=current.quarterlyWeeks,quarterlyMaxMinutes=current.quarterlyMaxMinutes,
    gapRepeatsEnabled=current.gapRepeatsEnabled,gapRepeatMinWeeks=current.gapRepeatMinWeeks,
    gapRepeatActiveWeeks=current.gapRepeatActiveWeeks,reminderHours=current.reminderHours,
    escalationHours=current.escalationHours } = input;
  if (typeof enabled !== "boolean" || typeof startTime !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
    !Number.isInteger(maxMinutes) || maxMinutes < 1 || maxMinutes > 480 || !Array.isArray(courses) ||
    courses.length > 200 || new Set(courses).size !== courses.length ||
    !courses.every(id=>typeof id === "string" && /^[A-Za-z0-9_-]{1,140}$/.test(id)) ||
    !Array.isArray(pauses) || pauses.length > 24 ||
    pauses.some(range=> !parseCompanyMinute(`${range?.from}T12:00`) || !parseCompanyMinute(`${range?.to}T12:00`) || range.from > range.to)) {
    throw fail(400,"Проверьте часы запуска, лимит времени, маршруты и даты учебных пауз.");
  }
  if (!Number.isInteger(quarterlyMaxMinutes) || quarterlyMaxMinutes < 1 || quarterlyMaxMinutes > 480 ||
    !Array.isArray(quarterlyWeeks) || quarterlyWeeks.length>24 || new Set(quarterlyWeeks).size!==quarterlyWeeks.length ||
    quarterlyWeeks.some(date=>!parseCompanyMinute(`${date}T12:00`) || new Date(`${date}T00:00:00Z`).getUTCDay()!==1)) {
    throw fail(400,"Укажите даты понедельников и лимит времени для квартального контроля.");
  }
  if (typeof gapRepeatsEnabled!=="boolean" || ![gapRepeatMinWeeks,gapRepeatActiveWeeks].every(value=>
    Number.isInteger(value) && value>=1 && value<=52)) {
    throw fail(400,"Укажите целое число недель от 1 до 52 для адресного повторения.");
  }
  if (!Number.isInteger(reminderHours) || reminderHours<0 || reminderHours>168) {
    throw fail(400,"Укажите от 0 до 168 целых часов до срока. Ноль отключает напоминания.");
  }
  if (!Number.isInteger(escalationHours) || escalationHours<0 || escalationHours>168) {
    throw fail(400,"Укажите от 0 до 168 целых часов после срока. Ноль отключает оповещения руководителей.");
  }
  if (orgUnitId !== null && (typeof orgUnitId !== "string" || !db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1").get(orgUnitId))) {
    throw fail(400,"Выберите действующее подразделение.");
  }
  const staff = db.prepare("SELECT 1 FROM employees WHERE id=?");
  if (!Array.isArray(absences) || absences.length>100 || absences.some(range=>typeof range?.employeeId!=="string" ||
      !staff.get(range.employeeId) || !parseCompanyMinute(`${range.from}T12:00`) || !parseCompanyMinute(`${range.to}T12:00`) || range.from>range.to)) {
    throw fail(400,"Выберите сотрудника и укажите даты начала и окончания отсутствия.");
  }
  const candidates = eligibleRoutes(db);
  if (enabled && courses.length && !candidates.some(route=>courses.includes(route.id) && route.studyMinutes+route.questionCount <= maxMinutes)) {
    throw fail(409,"Выберите маршрут с актуальной ячейкой и проверкой, который укладывается в недельный лимит.");
  }
  const currentWeek = learningWeek(now).localStart;
  const savePeriods = (ranges,saved) => ranges.map(({from,to,employeeId})=>{
    const previous = saved.find(range=>range.from===from && range.to===to && range.employeeId===employeeId);
    return {from,to,...(employeeId && {employeeId}),effectiveFrom:previous?.effectiveFrom || (previous ? from : currentWeek)};
  });
  return { revision:input.revision+1, enabled,startTime,maxMinutes,quarterlyMaxMinutes,quarterlyWeeks:[...quarterlyWeeks].sort(),orgUnitId,courses,
    pauses:savePeriods(pauses,current.pauses),absences:savePeriods(absences,current.absences),
    gapRepeatsEnabled,gapRepeatMinWeeks,gapRepeatActiveWeeks,reminderHours,escalationHours,actorId:actor.employee.id };
}

function saveSchedule(db, actor, input, now) {
  const schedule = checkSchedule(db,actor,input,now);
  db.prepare(`INSERT INTO portal_settings(setting_key,setting_value,updated_at) VALUES(?,?,?)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at`)
    .run(weeklyScheduleKey,JSON.stringify(schedule),now);
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,'learning.weekly.schedule_saved','portal_setting',?,?,?)`)
    .run(randomUUID(),actor.employee.id,actor.employee.employeeNumber,weeklyScheduleKey,JSON.stringify(schedule),now);
  reconcileWeeklyPauses(db,schedule,now);
  return schedule;
}

export async function handleWeeklySchedule({ db, req, res, json, readJson, recheck, actor, now, preview = false }) {
  if (!hasPermission(actor.employee,"learning.automation",{global:true})) throw fail(403,"Нужно право управления автоматизацией обучения.");
  if (preview ? req.method !== "POST" : !["GET","PUT"].includes(req.method)) throw fail(404,"Действие не найдено.");
  if (req.method === "GET") return json(res,200,{
    schedule:readWeeklySchedule(db), routes:eligibleRoutes(db), week:learningWeek(now).localStart,
    units:db.prepare("SELECT id,name FROM org_units WHERE active=1 ORDER BY name,id").all(),
    employees:db.prepare(`SELECT id,full_name AS name FROM employees WHERE employment_status IN ('active','leave')
      ORDER BY full_name,id`).all(),
  });
  const input = await readJson(req,preview ? 36*1024 : 32*1024);
  const current = recheck();
  if (current?.employee.id !== actor.employee.id || !hasPermission(current.employee,"learning.automation",{global:true})) {
    throw fail(403,"Доступ к настройкам изменился.");
  }
  db.exec(preview ? "BEGIN" : "BEGIN IMMEDIATE");
  try {
    const result = preview ? previewWeeklySchedule(db,current,input,now) : {schedule:saveSchedule(db,current,input,now)};
    db.exec("COMMIT");
    return json(res,200,result);
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function weeklyContext(db,schedule,week,now) {
  const quarterly = schedule.quarterlyWeeks.includes(week.localStart);
  const minutes = quarterly ? schedule.quarterlyMaxMinutes : schedule.maxMinutes;
  return {schedule,week,now,quarterly,minutes,mainLimit:Math.min(minutes,schedule.maxMinutes),inAssignmentAudience:assignmentAudience(db)};
}

function regularRoutes(db,{schedule,mainLimit}) {
  const queued = new Set(db.prepare("SELECT cell_id AS cellId,cell_version AS cellVersion FROM learning_weekly_launches WHERE state='queued'")
    .all().map(cellKey));
  return eligibleRoutes(db).filter(route=>schedule.courses.includes(route.id) &&
    route.studyMinutes+route.questionCount <= mainLimit && !queued.has(cellKey(route)));
}

function regularStaff(db,{schedule,week,now},employeeId=null) {
  return prepareLearningMetric(db,`${branch(":unit")} SELECT e.id,
    EXISTS (SELECT 1 FROM learning_weekly_packages p JOIN learning_weekly_blocks b ON b.package_id=p.id
      JOIN learning_assignments a ON a.id=b.assignment_id WHERE p.employee_id=e.id AND p.week_start<:start
        AND b.kind='main' AND b.excluded_at IS NULL AND a.status IN ('assigned','in_progress','overdue')) AS hasDebt
    FROM employees e WHERE e.employment_status='active' AND (:unit IS NULL OR e.org_unit_id IN (SELECT id FROM units))
    ${employeeId === null ? "" : "AND e.id=:employeeId"}
    AND NOT EXISTS (SELECT 1 FROM learning_weekly_packages p WHERE p.employee_id=e.id AND p.week_start=:start)
    AND NOT EXISTS (SELECT 1 FROM learning_weekly_packages p WHERE p.employee_id=e.id AND p.week_start<:start AND p.effective_until>:now
      AND (${unfinishedCarried}))
    ORDER BY e.id`).all({unit:schedule.orgUnitId,start:week.start,now,...(employeeId === null ? {} : {employeeId})});
}

function hasProjectedCarriedWork(db,employeeId,{schedule,week,now}) {
  const affected = [...schedule.pauses,...schedule.absences.filter(range=>range.employeeId===employeeId)];
  if (!affected.length) return false;
  const packages = db.prepare(`SELECT p.id,p.week_start,p.published_at,COALESCE(p.effective_until,p.week_until) AS until
    FROM learning_weekly_packages p WHERE p.employee_id=? AND p.week_start<? AND (${unfinishedCarried})`)
    .all(employeeId,week.start);
  return packages.some(pack=>weeklyDeadlineProjection(db,pack,affected,week.localStart).until>now);
}

function employeePlanning(db,now) {
  const lookup = prepareLearningMetric(db,`SELECT s.cell_id AS cellId,s.cell_version AS cellVersion,MAX(s.completed_at) AS lastStudied
    FROM learning_cell_study_events s JOIN learning_assignments a ON a.id=s.assignment_id WHERE a.employee_id=?
    AND ${validCellStudyAssignment("a")} AND s.completed_at<=?
    AND s.completed_at>COALESCE((SELECT MAX(occurred_at) FROM audit_log WHERE object_type='employee'
      AND object_id=a.employee_id AND occurred_at<=? AND action='employee.roster_returned'
      AND json_extract(after_json,'$.mode')='restart'),'') GROUP BY s.cell_id,s.cell_version`);
  const inProgress = prepareLearningMetric(db,`SELECT DISTINCT pin.cell_id AS cellId,pin.cell_version AS cellVersion
    FROM learning_assignments a JOIN learning_route_cell_steps pin ON pin.course_id=a.course_id AND pin.course_version=a.course_version
    WHERE a.employee_id=? AND a.self_started=0 AND a.status IN ('assigned','in_progress','overdue')
    AND ${validCellStudyAssignment("a")}`);
  return {inProgress,studyHistory:id=>new Map(lookup.all(id,now,now).map(row=>[cellKey(row),row.lastStudied]))};
}

function previewWeeklySchedule(db,actor,input,now) {
  const schedule = checkSchedule(db,actor,input?.schedule,now);
  const {employeeId,week:date} = input;
  const monday = typeof date === "string" && parseCompanyMinute(`${date}T12:00`);
  if (typeof employeeId !== "string" || !employeeId || employeeId.length>180 || !monday) {
    throw fail(400,"Выберите сотрудника и дату понедельника.");
  }
  const week = learningWeek(monday);
  if (week.localStart !== date || week.localStart < learningWeek(now).localStart) {
    throw fail(400,"Укажите понедельник текущей или будущей недели.");
  }
  const employee = db.prepare("SELECT employment_status FROM employees WHERE id=?").get(employeeId);
  if (!employee) throw fail(404,"Сотрудник не найден.");
  const startsAt = parseCompanyMinute(`${date}T${schedule.startTime}`);
  const context = weeklyContext(db,schedule,week,now>startsAt ? now : startsAt);
  const overview = {state:"planned",week:{localStart:week.localStart,localThrough:week.localThrough},startsAt,
    minutes:context.minutes,quarterly:context.quarterly};
  const published = weeklyPackage(db,employeeId,week);
  if (published.id) {
    const { review,selectionReason } = published;
    return {...overview,state:"published",total:published.total,completed:published.completed,
      review:review && {kind:review.kind,questions:review.questionCount,limit:review.questionLimit},
      reviewExplanation:selectionReason?.reviewExplanation ?? null,quarterlyUnavailable:selectionReason?.quarterlyUnavailable ?? null};
  }
  if (!schedule.enabled) return {...overview,state:"disabled"};
  if (employee.employment_status !== "active") return {...overview,state:"inactive"};
  if (!inAudience(db,schedule,employeeId)) return {...overview,state:"outside"};
  if (calendarPaused(schedule,week)) return {...overview,state:"pause"};
  if (weeklyPauseApplies(schedule,week,employeeId)) return {...overview,state:"absence"};
  const resources = employeePlanning(db,context.now);
  const mass = selectMassLaunch(db,context,resources,{employeeId});
  const recipient = mass?.recipients[0];
  if (recipient) return {...overview,...previewPlan(selectWeeklyPlan(db,employeeId,context,{...mass,studied:recipient.studied}))};
  if (!schedule.courses.length && !context.quarterly) return {...overview,state:"no_routes"};
  const [member] = regularStaff(db,context,employeeId);
  if (!member || hasProjectedCarriedWork(db,employeeId,context)) return {...overview,state:"carried"};
  const studied = resources.studyHistory(employeeId);
  const picked = member.hasDebt ? null : selectWeeklyMain(db,employeeId,context,regularRoutes(db,context),studied,
    new Set(resources.inProgress.all(employeeId).map(cellKey)));
  const plan = selectWeeklyPlan(db,employeeId,context,{picked,studied});
  if (!picked && !plan.review.questions.length) return {...overview,state:member.hasDebt ? "debt" : "no_content",
    reviewExplanation:plan.reason.reviewExplanation};
  return {...overview,...previewPlan(plan),previousMainPending:Boolean(member.hasDebt)};
}

function previewPlan({picked,review,practice,reason}) {
  const main = picked ? {id:picked.id,version:picked.version,title:picked.title,questions:picked.questionCount,minutes:reason.totalMinutes} : null;
  const check = review.questions.length ? {kind:review.kind,questions:review.questions.length,limit:review.limit} : null;
  const task = practice ? {title:JSON.parse(practice.snapshot).title,revision:practice.revision,minutes:practice.minutes} : null;
  return {reason:reason.kind,main,review:check,practice:task,totalMinutes:(main?.minutes || 0)+(check?.questions || 0)+(task?.minutes || 0),
    reviewExplanation:reason.reviewExplanation ?? null,quarterlyUnavailable:reason.quarterlyUnavailable ?? null};
}

function* weeklyLearningBatches(db,{now,clock,canContinue,onError=()=>{}}) {
  if (!canContinue()) return 0;
  const schedule = readWeeklySchedule(db);
  if (schedule.pauses.length || schedule.absences.length) {
    db.exec("BEGIN IMMEDIATE");
    try {
      reconcileWeeklyPauses(db,schedule,now);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  if (!schedule.enabled) return 0;
  const week = learningWeek(now);
  const launch = parseCompanyMinute(`${week.localStart}T${schedule.startTime}`);
  if (!launch || now < launch || calendarPaused(schedule,week)) return 0;
  let context = weeklyContext(db,schedule,week,now);
  let resources = employeePlanning(db,now);
  let routes = regularRoutes(db,context);
  let published = runMassLaunch(db,context,resources);
  // An empty route list keeps ordinary scheduling in mass-launch-only mode.
  if (!schedule.courses.length && !context.quarterly) return published;
  let started = performance.now(), size = 0;
  for (const { id } of regularStaff(db,context)) {
    if (size >= 8 || performance.now()-started >= 12) {
      yield;
      const currentTime = clock();
      if (!canContinue() || readWeeklySchedule(db).revision !== schedule.revision || learningWeek(currentTime).start !== week.start) return published;
      context = weeklyContext(db,schedule,week,currentTime);
      resources = employeePlanning(db,currentTime);
      routes = regularRoutes(db,context);
      started = performance.now();
      size = 0;
    }
    size++;
    if (weeklyPauseApplies(schedule,week,id)) continue;
    try {
      db.exec("BEGIN IMMEDIATE");
      // Settings, assignments and personnel can change while other requests are served.
      const [member] = regularStaff(db,context,id);
      if (member) {
        const studied = resources.studyHistory(id);
        const picked = member.hasDebt ? null : selectWeeklyMain(db,id,context,routes,studied,new Set(resources.inProgress.all(id).map(cellKey)));
        const hasWork = issueWeeklyPlan(db,id,context,{picked,studied});
        db.exec("COMMIT");
        if (hasWork) published++;
      } else db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      onError(id,error);
    }
  }
  return published;
}

export function runWeeklyLearning(db,{now=new Date().toISOString(),onError}={}) {
  const batches = weeklyLearningBatches(db,{ now,clock:()=>now,canContinue:()=>true,onError });
  let result = batches.next();
  while (!result.done) result = batches.next();
  return result.value;
}

export async function runWeeklyLearningInBatches(db,{now,onError,canContinue=()=>true}={}) {
  const clock = now ? ()=>now : ()=>new Date().toISOString();
  const batches = weeklyLearningBatches(db,{ now:clock(),clock,canContinue,onError });
  let result = batches.next();
  while (!result.done) {
    await yieldToRequests();
    result = batches.next();
  }
  return result.value;
}
