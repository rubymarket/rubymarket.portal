import { canStartLearning, createAssignmentTree } from "./learning-api.mjs";
import { formatCompanyMinute } from "./company-calendar.mjs";

const requestedDays = Number(process.env.PORTAL_REHIRE_REVIEW_DAYS);
export const rehireReviewDays = Number.isSafeInteger(requestedDays) && requestedDays > 0 ? requestedDays : 90;
const restartReason = "Обучение начато заново после возвращения.";
const openWeeklyPackages = `SELECT id FROM learning_weekly_packages WHERE employee_id=:employeeId
  AND published_at<=:now AND week_start<=:now AND COALESCE(effective_until,week_until)>:now`;

function localDay(value) {
  return Date.parse(formatCompanyMinute(value).slice(0, 10) + "T00:00:00Z");
}

export function rosterReturnReviews(writes, now) {
  const today = localDay(now);
  return writes.filter(({ old }) => old?.employment_status === "inactive").map(({ old, next }) => {
    const archivedAt = old.archived_at || old.updated_at;
    const days = Math.max(0, (today - localDay(archivedAt)) / 86_400_000);
    return { employeeId: old.id, fullName: next.full_name, archivedAt, days };
  }).filter(row => row.days >= rehireReviewDays);
}

export function requireReturnChoices(reviews, choices) {
  const selected = choices === undefined ? {} : choices;
  if (!selected || typeof selected !== "object" || Array.isArray(selected) ||
      Object.keys(selected).length !== reviews.length ||
      reviews.some(({ employeeId }) => !Object.hasOwn(selected, employeeId) || !["continue", "restart"].includes(selected[employeeId]))) {
    throw Object.assign(new Error("Выберите режим обучения для каждого сотрудника, возвращающегося после длительного перерыва."), { status: 400 });
  }
  return selected;
}

export function restartEmployeeLearning(db, employeeId, actorId, runId, now = new Date().toISOString()) {
  const available = db.prepare(`SELECT c.id,c.course_type,MAX(v.version) AS version
    FROM courses c JOIN course_versions v ON v.course_id=c.id
    WHERE c.status<>'archived' AND c.course_type<>'library' AND v.published_at IS NOT NULL
    GROUP BY c.id ORDER BY c.id`).all().filter(course => canStartLearning(db, employeeId, course.id, course.version));
  const steps = db.prepare(`SELECT target_id,target_version FROM learning_routes
    WHERE course_id=? AND course_version=? AND step_type='course'`);
  const covered = new Set(available.filter(course => course.course_type === "route").flatMap(course =>
    steps.all(course.id, course.version).map(step => JSON.stringify([step.target_id, step.target_version]))));
  const roots = available.filter(course => !covered.has(JSON.stringify([course.id, course.version])));
  const excluded = { now,actorId,employeeId,reason:restartReason };
  db.prepare(`UPDATE learning_weekly_blocks SET excluded_at=:now,excluded_by=:actorId,exclusion_reason=:reason
    WHERE excluded_at IS NULL AND package_id IN (${openWeeklyPackages}) AND assignment_id IN (
      SELECT id FROM learning_assignments WHERE employee_id=:employeeId AND status IN ('assigned','in_progress','overdue')
    )`).run(excluded);
  db.prepare(`UPDATE learning_weekly_reviews SET excluded_at=:now,excluded_by=:actorId,exclusion_reason=:reason
    WHERE submitted_at IS NULL AND excluded_at IS NULL AND package_id IN (${openWeeklyPackages})`).run(excluded);
  db.prepare(`UPDATE learning_weekly_cases SET excluded_at=:now,excluded_by=:actorId,exclusion_reason=:reason
    WHERE excluded_at IS NULL AND package_id IN (${openWeeklyPackages}) AND assignment_id IN (
      SELECT id FROM practical_task_assignments WHERE employee_id=:employeeId AND status<>'approved'
    )`).run(excluded);
  db.prepare(`UPDATE learning_assignments SET status='cancelled' WHERE employee_id=?
    AND status IN ('assigned','in_progress','overdue')`).run(employeeId);
  db.prepare(`UPDATE assessment_sessions SET status='cancelled' WHERE employee_id=? AND status='open'
    AND EXISTS (SELECT 1 FROM learning_assignments WHERE id=assessment_sessions.assignment_id AND status='cancelled')`).run(employeeId);
  for (const course of roots) {
    createAssignmentTree(db, employeeId, course.id, course.version, "hire", null, actorId,
      null, `rehire:${runId}:${course.id}`,new Set(),now,{freshAttempts:true});
  }
  return roots.length;
}
