import { randomUUID } from "node:crypto";
import { createAssignmentTree } from "./learning-api.mjs";
import { validCellStudyAssignment } from "./learning-goal-evidence.mjs";

// The caller owns the transaction and validates the audience and the selected routes.
export function publishWeeklyAssignments(db, { employeeId, week, blocks, actorId, now, schedule, reason, launchId, freshAttempts=false }) {
  const packageId = randomUUID();
  db.prepare(`INSERT INTO learning_weekly_packages
    (id,employee_id,week_start,week_until,published_by,published_at,source,selection_reason,schedule_revision,launch_id)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(packageId,employeeId,week.start,week.until,actorId,now,
    schedule ? "scheduled" : "manual",reason ?? null,schedule?.revision ?? null,launchId ?? null);
  const insert = db.prepare("INSERT INTO learning_weekly_blocks(package_id,kind,assignment_id,required) VALUES(?,?,?,?)");
  const latestAssignment = db.prepare(`SELECT NOT (${validCellStudyAssignment("a")}) AS removed
    FROM learning_assignments a WHERE a.employee_id=? AND a.course_id=? AND a.course_version=? AND a.assigned_at<=?
    ORDER BY a.assigned_at DESC,a.rowid DESC LIMIT 1`);
  const dueAt = new Date(Date.parse(week.until)-1).toISOString();
  for (const block of blocks) {
    const fresh = freshAttempts || Boolean(latestAssignment.get(employeeId,block.courseId,block.version,now)?.removed);
    const assignmentId = createAssignmentTree(db,employeeId,block.courseId,block.version,schedule ? "recurring" : "manual",dueAt,
      schedule ? null : actorId,null,`weekly:${packageId}:${block.kind}`,new Set(),now,{freshAttempts:fresh});
    insert.run(packageId,block.kind,assignmentId,Number(block.required));
  }
  return packageId;
}
