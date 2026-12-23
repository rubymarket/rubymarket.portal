CREATE TABLE learning_weekly_packages (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  week_start TEXT NOT NULL,
  week_until TEXT NOT NULL CHECK(week_until > week_start),
  published_by TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  published_at TEXT NOT NULL,
  UNIQUE(employee_id,week_start)
) STRICT;

CREATE TABLE learning_weekly_blocks (
  package_id TEXT NOT NULL REFERENCES learning_weekly_packages(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK(kind IN ('main','review','quarterly')),
  assignment_id TEXT NOT NULL UNIQUE REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  required INTEGER NOT NULL CHECK(required IN (0,1)),
  excluded_at TEXT,
  excluded_by TEXT REFERENCES employees(id) ON DELETE RESTRICT,
  exclusion_reason TEXT,
  PRIMARY KEY(package_id,kind)
) STRICT;
