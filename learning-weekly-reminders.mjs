import { companyTimeZone } from "./company-calendar.mjs";
import { pausedWeeklyEmployees, readWeeklySchedule } from "./learning-weekly-pauses.mjs";
import { publishPortalNotification } from "./notification-api.mjs";

const deadline = "COALESCE(p.effective_until,p.week_until)";
const deadlineFormat = new Intl.DateTimeFormat("ru-RU", {
  dateStyle:"short", timeStyle:"short", timeZone:companyTimeZone,
});

export function runWeeklyLearningReminders(db, now = new Date().toISOString()) {
  const { reminderHours } = readWeeklySchedule(db);
  if (!reminderHours) return;
  const until = new Date(Date.parse(now)+reminderHours*3_600_000).toISOString();
  const paused = JSON.stringify(pausedWeeklyEmployees(db,now));
  const eligible = db.prepare(`SELECT p.id,p.employee_id,${deadline} AS deadline
    FROM learning_weekly_packages p JOIN employees e ON e.id=p.employee_id
    JOIN accounts a ON a.employee_id=p.employee_id
    WHERE ${deadline}>:now AND ${deadline}<=:until AND p.published_at<=:now
      AND p.reminded_for_deadline IS NOT ${deadline}
      AND e.employment_status='active' AND a.status='active'
      AND p.employee_id NOT IN (SELECT value FROM json_each(:paused))
      AND (
        EXISTS(SELECT 1 FROM learning_weekly_blocks b JOIN learning_assignments l ON l.id=b.assignment_id
          WHERE b.package_id=p.id AND b.required=1 AND b.excluded_at IS NULL
            AND l.status IN ('assigned','in_progress','overdue'))
        OR EXISTS(SELECT 1 FROM learning_weekly_reviews r
          WHERE r.package_id=p.id AND r.submitted_at IS NULL AND r.excluded_at IS NULL
            AND EXISTS(SELECT 1 FROM learning_weekly_review_questions q WHERE q.package_id=r.package_id))
      )
    ORDER BY ${deadline},p.id LIMIT 300`);
  const args = { now,until,paused };
  if (!eligible.get(args)) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    const mark = db.prepare("UPDATE learning_weekly_packages SET reminded_for_deadline=? WHERE id=?");
    for (const row of eligible.all(args)) {
      publishPortalNotification(db,{
        employeeId:row.employee_id, category:"learning", source:`weekly-deadline:${row.id}:${row.deadline}`,
        title:"Скоро срок недельного обучения",
        body:`В недельном пакете остались обязательные материалы или проверки. Срок по Алматы — ${deadlineFormat.format(new Date(Date.parse(row.deadline)-1))}.`,
        view:"learning", weeklyPackageId:row.id, now,
      });
      mark.run(row.deadline,row.id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
