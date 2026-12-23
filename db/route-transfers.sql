CREATE TABLE route_transfer_runs (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  source_version INTEGER NOT NULL,
  target_version INTEGER NOT NULL,
  actor_employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  CHECK (source_version < target_version),
  FOREIGN KEY(course_id,source_version) REFERENCES course_versions(course_id,version) ON DELETE RESTRICT,
  FOREIGN KEY(course_id,target_version) REFERENCES course_versions(course_id,version) ON DELETE RESTRICT
);

CREATE TABLE route_transfer_items (
  source_assignment_id TEXT PRIMARY KEY REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  target_assignment_id TEXT NOT NULL UNIQUE REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  transfer_id TEXT NOT NULL REFERENCES route_transfer_runs(id) ON DELETE RESTRICT
);

CREATE INDEX route_transfer_items_run ON route_transfer_items(transfer_id);
CREATE INDEX learning_assignment_route_transfer ON learning_assignments(course_id,course_version,parent_assignment_id,status);
