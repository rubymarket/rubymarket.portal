import { randomUUID } from "node:crypto";
import { prepareLearningMetric } from "./learning-metric-queries.mjs";
import { publishPortalNotification } from "./notification-api.mjs";

export function selectWeeklyCase(db, employeeId, course, minutes) {
  if (minutes < 1) return null;
  const candidate = prepareLearningMetric(db,`WITH RECURSIVE units(id,parent_id) AS (
    SELECT u.id,u.parent_id FROM org_units u JOIN employees e ON e.org_unit_id=u.id WHERE e.id=? AND u.active=1
    UNION SELECT u.id,u.parent_id FROM org_units u JOIN units child ON child.parent_id=u.id WHERE u.active=1
  )
  SELECT link.task_id AS taskId,link.task_revision AS revision,link.snapshot_json AS snapshot,
    json_extract(link.snapshot_json,'$.estimatedMinutes') AS minutes
  FROM learning_cell_goal_cases link
  JOIN learning_cell_goals goal ON goal.cell_id=link.cell_id AND goal.cell_version=link.cell_version AND goal.goal_id=link.goal_id
  JOIN practical_tasks t ON t.id=link.task_id AND t.revision=link.task_revision
  WHERE link.cell_id=? AND link.cell_version=? AND t.status='published' AND t.delivery_mode='weekly'
    AND minutes BETWEEN 1 AND ? AND json_extract(link.snapshot_json,'$.successCriteria')<>''
    AND (t.org_unit_id IS NULL OR t.org_unit_id IN (SELECT id FROM units))
    AND NOT EXISTS (SELECT 1 FROM practical_task_assignments a WHERE a.task_id=t.id AND a.employee_id=?)
  ORDER BY goal.importance='critical' DESC,minutes,t.id LIMIT 1`)
    .get(employeeId,course.cellId,course.cellVersion,minutes,employeeId);
  return candidate ? { ...candidate,cellId:course.cellId,cellVersion:course.cellVersion } : null;
}

export function publishWeeklyCase(db, packageId, employeeId, week, picked, now) {
  const assignmentId = randomUUID();
  const dueAt = new Date(Date.parse(week.until)-1).toISOString();
  db.prepare(`INSERT INTO practical_task_assignments(id,task_id,employee_id,assigned_at,status)
    VALUES(?,?,?,?,'assigned')`).run(assignmentId,picked.taskId,employeeId,now);
  db.prepare(`INSERT INTO learning_weekly_cases(package_id,assignment_id,cell_id,cell_version,task_revision,snapshot_json,due_at)
    VALUES(?,?,?,?,?,?,?)`).run(packageId,assignmentId,picked.cellId,picked.cellVersion,picked.revision,picked.snapshot,dueAt);
  publishPortalNotification(db,{ employeeId,category:"tasks",source:`weekly-case:${assignmentId}`,
    title:"Назначен практический кейс",body:JSON.parse(picked.snapshot).title,view:"tasks",taskAssignmentId:assignmentId,now });
}
