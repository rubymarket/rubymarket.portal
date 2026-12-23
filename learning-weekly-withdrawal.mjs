// Used both when an administrator excludes a block and when upgrading an older database.
export function closeExcludedWeeklyAssignments(db, assignmentId = null) {
  const affected = `WITH RECURSIVE affected(id) AS (
    SELECT assignment_id FROM learning_weekly_blocks WHERE excluded_at IS NOT NULL${assignmentId === null ? "" : " AND assignment_id=?"}
    UNION SELECT child.id FROM learning_assignments child JOIN affected parent ON child.parent_assignment_id=parent.id
  )`;
  const args = assignmentId === null ? [] : [assignmentId];
  db.prepare(`${affected} UPDATE learning_assignments SET status='cancelled'
    WHERE id IN (SELECT id FROM affected) AND status IN ('assigned','in_progress','overdue')`).run(...args);
  db.prepare(`${affected} UPDATE assessment_sessions SET status='cancelled'
    WHERE assignment_id IN (SELECT id FROM affected) AND status='open'`).run(...args);
}
