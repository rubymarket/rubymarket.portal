ALTER TABLE practical_tasks ADD COLUMN delivery_mode TEXT NOT NULL DEFAULT 'audience' CHECK(delivery_mode IN ('audience','weekly'));
ALTER TABLE practical_tasks ADD COLUMN estimated_minutes INTEGER CHECK(estimated_minutes BETWEEN 1 AND 480);
ALTER TABLE practical_tasks ADD COLUMN success_criteria TEXT;

CREATE TABLE learning_weekly_cases (
  package_id TEXT PRIMARY KEY REFERENCES learning_weekly_packages(id) ON DELETE RESTRICT,
  assignment_id TEXT NOT NULL UNIQUE REFERENCES practical_task_assignments(id) ON DELETE RESTRICT,
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  task_revision INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
  due_at TEXT NOT NULL,
  excluded_at TEXT,
  excluded_by TEXT REFERENCES employees(id) ON DELETE RESTRICT,
  exclusion_reason TEXT,
  FOREIGN KEY(cell_id,cell_version) REFERENCES learning_cell_versions(cell_id,version) ON DELETE RESTRICT
) STRICT;
