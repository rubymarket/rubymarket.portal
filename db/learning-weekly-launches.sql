CREATE TABLE learning_weekly_launches (
  id TEXT PRIMARY KEY,
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  target_week TEXT NOT NULL,
  org_unit_id TEXT REFERENCES org_units(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','launched','cancelled')),
  blocked_reason TEXT,
  launched_week TEXT UNIQUE,
  launched_at TEXT,
  launched_count INTEGER,
  UNIQUE(cell_id,cell_version),
  FOREIGN KEY(cell_id,cell_version) REFERENCES learning_cell_versions(cell_id,version) ON DELETE RESTRICT
) STRICT;

CREATE INDEX ix_learning_weekly_launch_queue ON learning_weekly_launches(state,target_week,created_at);
ALTER TABLE learning_weekly_packages ADD COLUMN launch_id TEXT REFERENCES learning_weekly_launches(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX ix_learning_weekly_launch_recipient ON learning_weekly_packages(launch_id,employee_id) WHERE launch_id IS NOT NULL;
