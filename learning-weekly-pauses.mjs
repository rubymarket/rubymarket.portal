import { learningWeek } from "./learning-weekly-metrics.mjs";

export const weeklyScheduleKey = "learning.weekly.schedule";
const defaults = { revision:0, enabled:false, startTime:"08:00", maxMinutes:20, quarterlyMaxMinutes:50,
  orgUnitId:null, courses:[], pauses:[], absences:[], quarterlyWeeks:[],
  gapRepeatsEnabled:false,gapRepeatMinWeeks:6,gapRepeatActiveWeeks:4,reminderHours:0,escalationHours:0 };
const branch = `WITH RECURSIVE units(id) AS (
  SELECT id FROM org_units WHERE id=? AND active=1
  UNION SELECT u.id FROM org_units u JOIN units parent ON u.parent_id=parent.id WHERE u.active=1
)`;
const shiftDay = (day,count)=>new Date(Date.parse(day)+count*86_400_000).toISOString().slice(0,10);
const overlaps = (range,week)=>(range.effectiveFrom || range.from)<=week.localThrough &&
  range.from<=week.localThrough && range.to>=week.localStart;

export function weeklyPauseApplies(schedule,week,employeeId) {
  return (schedule.absences || []).some(range=>range.employeeId===employeeId && overlaps(range,week));
}

export function calendarPaused(schedule,week) {
  return schedule.pauses.some(range=>overlaps(range,week));
}

export function readWeeklySchedule(db) {
  const saved = db.prepare("SELECT setting_value FROM portal_settings WHERE setting_key=?").get(weeklyScheduleKey);
  return saved ? { ...defaults,...JSON.parse(saved.setting_value) } : defaults;
}

export function pausedWeeklyEmployees(db,now) {
  const schedule = readWeeklySchedule(db);
  if (!schedule.pauses.length && !schedule.absences.length) return [];
  const week = learningWeek(now);
  const ids = (schedule.absences || []).filter(range=>overlaps(range,week)).map(range=>range.employeeId);
  if (calendarPaused(schedule,week)) {
    const employees = db.prepare(`${branch} SELECT id FROM employees
      WHERE (? IS NULL OR org_unit_id IN (SELECT id FROM units))`).all(schedule.orgUnitId,schedule.orgUnitId);
    ids.push(...employees.map(employee=>employee.id));
  }
  return [...new Set(ids)];
}

export function weeklyDeadlineProjection(db,pack,affected,todayWeek) {
  const applied = new Set(db.prepare("SELECT week_start FROM learning_weekly_pause_weeks WHERE package_id=?")
    .all(pack.id).map(row=>row.week_start));
  const weeks = new Set();
  const issuedWeek = learningWeek(pack.week_start).localStart;
  for (const range of affected) {
    const first = [range.from,range.effectiveFrom || range.from,issuedWeek].sort().at(-1);
    const last = range.to<todayWeek ? range.to : todayWeek;
    if (first>range.to || first>shiftDay(todayWeek,6)) continue;
    const firstWeek = learningWeek(first+"T12:00:00.000Z").localStart;
    for (let week=firstWeek;week<=last;week=shiftDay(week,7)) weeks.add(week);
  }
  let until = pack.until;
  const extensions = [];
  for (const date of [...weeks].sort()) {
    if (applied.has(date)) continue;
    const week = learningWeek(date+"T12:00:00.000Z");
    if (week.start>=until || week.until<=pack.published_at) continue;
    until = learningWeek(until).until;
    extensions.push(date);
  }
  return {until,extensions};
}

// Call inside the same transaction that saves the schedule, or via the scheduler's transaction.
export function reconcileWeeklyPauses(db,schedule,now) {
  if (!schedule.pauses.length && !schedule.absences?.length) return;
  const scope = schedule.orgUnitId ? new Set(db.prepare(`${branch} SELECT id FROM units`).all(schedule.orgUnitId).map(row=>row.id)) : null;
  const personal = new Map();
  for (const range of schedule.absences || []) {
    if (!personal.has(range.employeeId)) personal.set(range.employeeId,[]);
    personal.get(range.employeeId).push(range);
  }
  const todayWeek = learningWeek(now).localStart;
  const ranges = [...schedule.pauses,...(schedule.absences || [])];
  const earliest = ranges.reduce((minimum,range)=>{
    const first = range.effectiveFrom>range.from ? range.effectiveFrom : range.from;
    return first<minimum ? first : minimum;
  },todayWeek);
  const earliestWeek = learningWeek(earliest+"T12:00:00.000Z").start;
  const packages = db.prepare(`SELECT p.id,p.employee_id,p.week_start,p.published_at,COALESCE(p.effective_until,p.week_until) AS until,e.org_unit_id
    FROM learning_weekly_packages p JOIN employees e ON e.id=p.employee_id
    WHERE p.week_start<=? AND COALESCE(p.effective_until,p.week_until)>? AND (
      EXISTS(SELECT 1 FROM learning_weekly_blocks b JOIN learning_assignments a ON a.id=b.assignment_id
        WHERE b.package_id=p.id AND b.excluded_at IS NULL AND a.status IN ('assigned','in_progress','overdue'))
      OR EXISTS(SELECT 1 FROM learning_weekly_reviews r WHERE r.package_id=p.id AND r.submitted_at IS NULL AND r.excluded_at IS NULL)
      OR EXISTS(SELECT 1 FROM learning_weekly_cases c JOIN practical_task_assignments a ON a.id=c.assignment_id
        WHERE c.package_id=p.id AND c.excluded_at IS NULL AND a.status<>'approved')
    )`).all(now,earliestWeek);
  const record = db.prepare("INSERT INTO learning_weekly_pause_weeks VALUES(?,?,?)");
  const move = db.prepare("UPDATE learning_weekly_packages SET effective_until=? WHERE id=?");
  const moveLearning = db.prepare(`WITH RECURSIVE tree(id) AS (
    SELECT b.assignment_id FROM learning_weekly_blocks b WHERE b.package_id=? AND b.excluded_at IS NULL
    UNION SELECT a.id FROM learning_assignments a JOIN tree parent ON parent.id=a.parent_assignment_id
  )
  UPDATE learning_assignments AS a SET due_at=?,
    status=CASE WHEN a.status='overdue' AND ?>? THEN CASE WHEN EXISTS (
      SELECT 1 FROM learning_progress p WHERE p.assignment_id=a.id AND p.started_at IS NOT NULL
    ) THEN 'in_progress' ELSE 'assigned' END ELSE a.status END
  WHERE a.id IN (SELECT id FROM tree) AND a.status IN ('assigned','in_progress','overdue')`);
  const moveCase = db.prepare(`UPDATE learning_weekly_cases SET due_at=? WHERE package_id=? AND excluded_at IS NULL
    AND EXISTS(SELECT 1 FROM practical_task_assignments a WHERE a.id=learning_weekly_cases.assignment_id AND a.status<>'approved')
    RETURNING assignment_id`);
  const resetReminder = db.prepare(`UPDATE practical_task_assignments SET due_notice_at=NULL,overdue_notice_at=NULL WHERE id=?`);
  for (const pack of packages) {
    const affected = [...(!scope || scope.has(pack.org_unit_id) ? schedule.pauses : []),...(personal.get(pack.employee_id) || [])];
    if (!affected.length) continue;
    const {until,extensions} = weeklyDeadlineProjection(db,pack,affected,todayWeek);
    if (!extensions.length) continue;
    for (const date of extensions) record.run(pack.id,date,now);
    move.run(until,pack.id);
    const due = new Date(Date.parse(until)-1).toISOString();
    moveLearning.run(pack.id,due,until,now);
    for (const row of moveCase.all(due,pack.id)) resetReminder.run(row.assignment_id);
  }
}
