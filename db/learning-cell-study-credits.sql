CREATE TABLE learning_step_progress_with_credits (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  step_number INTEGER NOT NULL,
  completed_at TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('material_open','assessment_pass','child_course','cell_credit')),
  source_assignment_id TEXT,
  source_first_step INTEGER,
  CHECK ((source_type='cell_credit' AND source_assignment_id IS NOT NULL AND source_first_step IS NOT NULL
            AND source_assignment_id<>assignment_id)
    OR (source_type<>'cell_credit' AND source_assignment_id IS NULL AND source_first_step IS NULL)),
  UNIQUE (assignment_id, step_number),
  FOREIGN KEY (source_assignment_id, source_first_step) REFERENCES learning_cell_study_events(assignment_id,first_step)
);

INSERT INTO learning_step_progress_with_credits (id,assignment_id,employee_id,step_number,completed_at,source_type)
SELECT id,assignment_id,employee_id,step_number,completed_at,source_type FROM learning_step_progress;
DROP TABLE learning_step_progress;
ALTER TABLE learning_step_progress_with_credits RENAME TO learning_step_progress;

CREATE INDEX learning_cell_study_version ON learning_cell_study_events(cell_id,cell_version,completed_at);
