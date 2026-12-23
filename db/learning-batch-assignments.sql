CREATE TABLE learning_assignment_batch_previews (
  id TEXT PRIMARY KEY,
  actor_employee_id TEXT NOT NULL UNIQUE REFERENCES employees(id) ON DELETE RESTRICT,
  session_hash TEXT NOT NULL,
  config_json TEXT NOT NULL,
  audience_digest TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE learning_assignment_batches (
  id TEXT PRIMARY KEY,
  actor_employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  course_id TEXT NOT NULL,
  course_version INTEGER NOT NULL,
  course_title TEXT NOT NULL,
  criteria_json TEXT NOT NULL,
  selection_digest TEXT NOT NULL,
  assigned_count INTEGER NOT NULL CHECK (assigned_count>0),
  due_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (course_id, course_version) REFERENCES course_versions(course_id,version) ON DELETE RESTRICT
);
CREATE INDEX ix_learning_assignment_batch_history ON learning_assignment_batches(actor_employee_id,created_at DESC,id);
CREATE INDEX ix_learning_assignment_batch_members ON learning_assignments(source_event_id)
  WHERE parent_assignment_id IS NULL AND source_event_id IS NOT NULL;
