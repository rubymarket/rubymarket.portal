import { companyDateRange, formatCompanyMinute } from "./company-calendar.mjs";
import { prepareLearningMetric } from "./learning-metric-queries.mjs";

const packageDeadline = "COALESCE(effective_until,week_until)";

export function learningWeek(now) {
  const monday = new Date(formatCompanyMinute(now).slice(0,10) + "T00:00:00Z");
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const day = offset => new Date(+monday + offset * 86_400_000).toISOString().slice(0,10);
  return { start:companyDateRange(day(0)).from, until:companyDateRange(day(7)).from,
    historyFrom:companyDateRange(day(-84)).from, localStart:day(0), localThrough:day(6) };
}

export function summarizeDiscipline(weeks) {
  const countedWeeks = weeks.filter(blocks => blocks.length);
  const blocks = countedWeeks.flat();
  const onTime = blocks.filter(Boolean).length;
  const fullWeeks = countedWeeks.filter(blocks => blocks.every(Boolean)).length;
  return { formulaVersion:2, blocks:blocks.length, onTime, weeks:countedWeeks.length, fullWeeks,
    value:blocks.length ? Math.round(700 * onTime / blocks.length + 300 * fullWeeks / countedWeeks.length) / 10 : null };
}

export function weeklyPackage(db, employeeId, week) {
  const pack = prepareLearningMetric(db, `SELECT id,published_at AS publishedAt,source,selection_reason AS selectionReason,
    ${packageDeadline} AS effectiveUntil
    FROM learning_weekly_packages WHERE employee_id=? AND week_start=?`)
    .get(employeeId,week.start);
  const blocks = pack ? prepareLearningMetric(db, `SELECT b.kind,b.required,b.exclusion_reason AS exclusionReason,b.assignment_id AS assignmentId,
    a.status,a.course_id AS courseId,a.course_version AS version,a.due_at AS dueAt,v.title
    FROM learning_weekly_blocks b JOIN learning_assignments a ON a.id=b.assignment_id
    JOIN course_versions v ON v.course_id=a.course_id AND v.version=a.course_version
    WHERE b.package_id=? ORDER BY b.kind<>'main',b.kind`).all(pack.id) : [];
  const active = blocks.filter(block => !block.exclusionReason);
  const review = pack ? prepareLearningMetric(db, `SELECT r.package_id AS id,r.kind,r.question_limit AS questionLimit,
    r.submitted_at AS submittedAt,r.excluded_at AS excludedAt,r.exclusion_reason AS exclusionReason,
    (SELECT COUNT(*) FROM learning_weekly_review_questions q WHERE q.package_id=r.package_id) AS questionCount
    FROM learning_weekly_reviews r WHERE r.package_id=?`).get(pack.id) : null;
  const countedReview = Boolean(review && !review.excludedAt);
  const practice = pack ? prepareLearningMetric(db, `SELECT w.assignment_id AS id,w.due_at AS dueAt,w.exclusion_reason AS exclusionReason,
    a.status,json_extract(w.snapshot_json,'$.title') AS title,json_extract(w.snapshot_json,'$.estimatedMinutes') AS minutes
    FROM learning_weekly_cases w JOIN practical_task_assignments a ON a.id=w.assignment_id WHERE w.package_id=?`).get(pack.id) : null;
  const countedCase = Boolean(practice && !practice.exclusionReason);
  return { ...pack, selectionReason:pack?.selectionReason ? JSON.parse(pack.selectionReason) : null,
    start:week.start, until:week.until, localStart:week.localStart, localThrough:week.localThrough,
    effectiveUntil:pack?.effectiveUntil ?? week.until,
    blocks, review:review ?? null, practice:practice ?? null, total:active.length+Number(countedReview)+Number(countedCase),
    completed:active.filter(block => block.status === "completed").length+Number(countedReview && Boolean(review.submittedAt))+
      Number(countedCase && practice.status==="approved") };
}

function disciplineBlocksByPackage(db,employeeId,packageFilter,filterArguments) {
  const rows = prepareLearningMetric(db, `WITH RECURSIVE packages AS (
    SELECT id,${packageDeadline} AS effective_until FROM learning_weekly_packages
    WHERE employee_id=? AND ${packageFilter}
  ), historical AS (
    SELECT p.id AS package_id,p.effective_until,a.due_at,b.assignment_id FROM packages p
    JOIN learning_weekly_blocks b ON b.package_id=p.id
    JOIN learning_assignments a ON a.id=b.assignment_id
    WHERE b.required=1 AND b.excluded_at IS NULL
  ), tree(root,id,course_id,course_version,course_type) AS (
    SELECT a.id,a.id,a.course_id,a.course_version,c.course_type FROM historical h
    JOIN learning_assignments a ON a.id=h.assignment_id JOIN courses c ON c.id=a.course_id
    UNION ALL
    SELECT tree.root,child.id,child.course_id,child.course_version,c.course_type FROM tree
    JOIN learning_routes route ON route.course_id=tree.course_id AND route.course_version=tree.course_version
      AND route.step_type='course' AND route.required=1
    JOIN learning_assignments child ON child.parent_assignment_id=tree.id AND child.source_event_id=tree.id||':step:'||route.step_number
    JOIN courses c ON c.id=child.course_id
  ), work(root,done_at) AS (
    SELECT t.root,(SELECT MIN(a.submitted_at) FROM assessment_attempts a WHERE a.assignment_id=t.id
      AND a.assessment_id=q.assessment_id AND a.version=q.assessment_version AND a.status<>'voided')
    FROM tree t JOIN assignment_assessments q ON q.assignment_id=t.id AND q.required=1
    UNION ALL
    SELECT t.root,p.completed_at FROM tree t JOIN learning_routes r ON r.course_id=t.course_id AND r.course_version=t.course_version
      AND r.step_type='material' AND r.required=1
    LEFT JOIN learning_step_progress p ON p.assignment_id=t.id AND p.step_number=r.step_number
    UNION ALL
    SELECT t.root,(SELECT MIN(a.occurred_at) FROM learning_activity a WHERE a.assignment_id=t.id
      AND a.material_id=m.id AND a.activity_type='complete')
    FROM tree t JOIN course_materials m ON m.course_id=t.course_id AND m.course_version=t.course_version
    WHERE t.course_type<>'route'
  ), finished AS (
    SELECT root,COUNT(*) AS required,COUNT(done_at) AS done,MAX(done_at) AS done_at FROM work GROUP BY root
  )
  SELECT h.package_id AS packageId,
    CASE WHEN f.required>0 AND f.required=f.done THEN COALESCE(f.done_at<=h.due_at,f.done_at<h.effective_until) ELSE 0 END AS onTime
  FROM historical h LEFT JOIN finished f ON f.root=h.assignment_id
  UNION ALL
  SELECT p.id,COALESCE(r.submitted_at<p.effective_until,0)
  FROM packages p JOIN learning_weekly_reviews r ON r.package_id=p.id WHERE r.excluded_at IS NULL
  UNION ALL
  SELECT p.id,EXISTS(SELECT 1 FROM practical_task_submissions s WHERE s.assignment_id=w.assignment_id AND s.submitted_at<=w.due_at)
  FROM packages p JOIN learning_weekly_cases w ON w.package_id=p.id WHERE w.excluded_at IS NULL`)
    .all(employeeId,...filterArguments);
  const weeks = new Map();
  for (const { packageId,onTime } of rows) {
    if (!weeks.has(packageId)) weeks.set(packageId,[]);
    weeks.get(packageId).push(Boolean(onTime));
  }
  return weeks;
}

export function employeeDiscipline(db,employeeId,week,{withStreak=false}={}) {
  const blocks = disciplineBlocksByPackage(db,employeeId,`${packageDeadline}>? AND ${packageDeadline}<=?`,
    [week.historyFrom,week.start]);
  const summary = {...summarizeDiscipline([...blocks.values()]),from:week.historyFrom,until:week.start};
  if (!withStreak) return summary;
  const recent=db.prepare(`SELECT id FROM learning_weekly_packages WHERE employee_id=? AND ${packageDeadline}>?
    AND ${packageDeadline}<=? ORDER BY ${packageDeadline} DESC,week_start DESC`).all(employeeId,week.historyFrom,week.start)
    .map(({id})=>blocks.get(id)).filter(Boolean);
  const firstIncomplete=recent.findIndex(values=>!values.every(Boolean));
  return {...summary,streak:firstIncomplete<0 ? recent.length : firstIncomplete};
}

export function employeeWeeklyHistory(db,employeeId,now,before) {
  const pageSize = 6;
  const found = db.prepare(`SELECT id,week_start FROM learning_weekly_packages WHERE employee_id=? AND week_start<?
    AND published_at<=? AND ${packageDeadline}<=? ORDER BY week_start DESC LIMIT ?`)
    .all(employeeId,before.start,now,now,pageSize+1);
  if (!found.length) return { packages:[],nextBefore:null };

  const page = found.slice(0,pageSize);
  const {start,historyFrom} = learningWeek(now);
  const timeliness = disciplineBlocksByPackage(db,employeeId,"id IN (SELECT value FROM json_each(?))",
    [JSON.stringify(page.map(row=>row.id))]);
  const packages = page.map(row=>{
    const pack = weeklyPackage(db,employeeId,learningWeek(row.week_start));
    const blocks = timeliness.get(pack.id) || [];
    return { ...pack,required:blocks.length,onTime:blocks.filter(Boolean).length,
      countedInDiscipline:Boolean(blocks.length && pack.effectiveUntil>historyFrom && pack.effectiveUntil<=start) };
  });
  return { packages,nextBefore:found.length>pageSize ? packages.at(-1).localStart : null };
}

export function weeklyLearningMetrics(db, employeeId, now) {
  const week = learningWeek(now);
  const pack = weeklyPackage(db,employeeId,week);
  pack.carried = db.prepare(`SELECT week_start FROM learning_weekly_packages WHERE employee_id=? AND week_start<?
    AND effective_until>? ORDER BY week_start DESC`).all(employeeId,week.start,now).map(row=>
    weeklyPackage(db,employeeId,learningWeek(row.week_start)));
  pack.hasCarried = pack.carried.some(({blocks,review,practice})=>
    blocks.some(block=>!block.exclusionReason && ["assigned","in_progress","overdue"].includes(block.status)) ||
    Boolean(review?.questionCount && !review.excludedAt && !review.submittedAt) ||
    Boolean(practice && !practice.exclusionReason && ["assigned","returned"].includes(practice.status)));
  if (!pack.blocks.some(block=>block.kind==="main")) {
    pack.pendingMain = db.prepare(`SELECT a.id AS assignmentId,v.title FROM learning_weekly_packages previous
      JOIN learning_weekly_blocks b ON b.package_id=previous.id AND b.kind='main' AND b.excluded_at IS NULL
      JOIN learning_assignments a ON a.id=b.assignment_id
      JOIN course_versions v ON v.course_id=a.course_id AND v.version=a.course_version
      WHERE previous.employee_id=? AND previous.week_start<? AND a.status IN ('assigned','in_progress','overdue')
      ORDER BY previous.week_start,a.id LIMIT 1`).get(employeeId,week.start) ?? null;
  }
  return { week:pack,discipline:employeeDiscipline(db,employeeId,week) };
}
