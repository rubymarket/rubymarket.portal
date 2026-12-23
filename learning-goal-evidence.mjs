export function matchesCellPosition(positionsJson, position) {
  const positions = JSON.parse(positionsJson);
  const key = value => (value || "").trim().toLocaleLowerCase("ru");
  return !positions.length || positions.some(title=>key(title)===key(position));
}

// A route may contain standalone course assignments, so check both the assignment and its parent.
export function validCellStudyAssignment(alias) {
  return `${alias}.status<>'cancelled'
    AND NOT EXISTS (SELECT 1 FROM learning_assignments parent
      WHERE parent.id=${alias}.parent_assignment_id AND parent.status='cancelled')
    AND NOT EXISTS (SELECT 1 FROM learning_weekly_blocks block
      WHERE block.assignment_id IN (${alias}.id,${alias}.parent_assignment_id) AND block.excluded_at IS NOT NULL)`;
}

export function recordRouteGoalEvidence(db, attemptId, { course_id: courseId, course_version: courseVersion }) {
  // A bank question is evidence only in the context of a pinned cell in the assigned route.
  db.prepare(`WITH pins AS (
    SELECT DISTINCT cell_id,cell_version FROM learning_route_cell_steps WHERE course_id=? AND course_version=?
  ), matches AS (
    SELECT answers.attempt_id,answers.question_id,goals.cell_id,goals.cell_version,goals.goal_id,
      COUNT(*) OVER (PARTITION BY answers.question_id) AS match_count
    FROM assessment_answers answers
    JOIN assessment_bank_questions bank ON bank.snapshot_id=answers.question_id
    JOIN learning_cell_goal_questions goals ON goals.question_id=bank.question_id AND goals.question_version=bank.question_version
    JOIN pins ON pins.cell_id=goals.cell_id AND pins.cell_version=goals.cell_version
    WHERE answers.attempt_id=? AND answers.answer_json<>'null'
  )
  INSERT INTO learning_goal_assessment_evidence (attempt_id,question_id,cell_id,cell_version,goal_id)
  SELECT attempt_id,question_id,cell_id,cell_version,goal_id FROM matches WHERE match_count=1`).run(courseId, courseVersion, attemptId);
}

export function recordRouteCellStudy(db, { id: assignmentId, course_id: courseId, course_version: courseVersion }, stepNumber, completedAt) {
  db.prepare(`INSERT INTO learning_cell_study_events (assignment_id,first_step,cell_id,cell_version,completed_at)
    SELECT ?,pin.first_step,pin.cell_id,pin.cell_version,?
    FROM learning_route_cell_steps pin
    WHERE pin.course_id=? AND pin.course_version=? AND pin.step_number=?
      AND NOT EXISTS (
        SELECT 1 FROM learning_route_cell_steps required
        JOIN learning_routes step USING (course_id,course_version,step_number)
        WHERE required.course_id=pin.course_id AND required.course_version=pin.course_version
          AND required.first_step=pin.first_step AND step.required=1
          AND NOT EXISTS (
            SELECT 1 FROM learning_step_progress progress WHERE progress.assignment_id=? AND progress.step_number=step.step_number
              AND progress.source_type='material_open'
          )
      )
    ON CONFLICT(assignment_id,first_step) DO NOTHING`).run(assignmentId, completedAt, courseId, courseVersion, stepNumber, assignmentId);
}

export function reusableRouteCellStudies(db, assignment, now, firstStep = null) {
  return db.prepare(`WITH unfinished AS (
    SELECT p.first_step,p.cell_id,p.cell_version,MIN(p.step_number) AS action_step
    FROM learning_route_cell_steps p JOIN learning_routes step USING (course_id,course_version,step_number)
    WHERE p.course_id=:courseId AND p.course_version=:version AND step.required=1 AND step.step_type='material'
      AND (:firstStep IS NULL OR p.first_step=:firstStep)
      AND NOT EXISTS (SELECT 1 FROM learning_step_progress progress
        WHERE progress.assignment_id=:assignmentId AND progress.step_number=p.step_number)
    GROUP BY p.first_step,p.cell_id,p.cell_version
  ), restart AS (
    SELECT COALESCE(MAX(occurred_at),'') AS since FROM audit_log
    WHERE object_type='employee' AND object_id=:employeeId AND action='employee.roster_returned'
      AND occurred_at<=:now AND json_extract(after_json,'$.mode')='restart'
  ), sources AS (
    SELECT u.first_step AS firstStep,u.action_step AS actionStep,s.assignment_id AS sourceAssignmentId,
      s.first_step AS sourceFirstStep,ROW_NUMBER() OVER(PARTITION BY u.first_step
        ORDER BY s.completed_at DESC,s.assignment_id,s.first_step) AS priority
    FROM unfinished u JOIN learning_cell_study_events s ON s.cell_id=u.cell_id AND s.cell_version=u.cell_version
    JOIN learning_assignments origin ON origin.id=s.assignment_id CROSS JOIN restart
    WHERE origin.employee_id=:employeeId AND origin.id<>:assignmentId AND ${validCellStudyAssignment("origin")}
      AND (origin.course_id<>:courseId OR origin.self_started=1 AND :selfStarted=0)
      AND s.completed_at>restart.since AND s.completed_at<=:now
      AND NOT EXISTS (SELECT 1 FROM learning_weekly_blocks b JOIN learning_weekly_packages p ON p.id=b.package_id
        WHERE b.assignment_id=:assignmentId AND (b.excluded_at IS NOT NULL OR json_extract(p.selection_reason,'$.kind') IN ('repeat_due','gap_repeat')))
  ) SELECT firstStep,actionStep,sourceAssignmentId,sourceFirstStep FROM sources WHERE priority=1`)
    .all({courseId:assignment.course_id,version:assignment.course_version,assignmentId:assignment.id,
      employeeId:assignment.employee_id,selfStarted:assignment.self_started,now,firstStep});
}
