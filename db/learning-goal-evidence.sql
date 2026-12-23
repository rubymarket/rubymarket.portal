CREATE TABLE learning_goal_assessment_evidence (
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  goal_id TEXT NOT NULL,
  PRIMARY KEY(attempt_id,question_id),
  FOREIGN KEY(attempt_id,question_id) REFERENCES assessment_answers(attempt_id,question_id) ON DELETE RESTRICT,
  FOREIGN KEY(cell_id,cell_version,goal_id) REFERENCES learning_cell_goals(cell_id,cell_version,goal_id) ON DELETE RESTRICT
) STRICT;

CREATE TABLE learning_cell_study_events (
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  first_step INTEGER NOT NULL,
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  completed_at TEXT NOT NULL,
  PRIMARY KEY(assignment_id,first_step),
  FOREIGN KEY(cell_id,cell_version) REFERENCES learning_cell_versions(cell_id,version) ON DELETE RESTRICT
) STRICT;
