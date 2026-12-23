ALTER TABLE learning_weekly_packages ADD COLUMN effective_until TEXT CHECK(effective_until>=week_until);

CREATE TABLE learning_weekly_pause_weeks (
  package_id TEXT NOT NULL REFERENCES learning_weekly_packages(id) ON DELETE RESTRICT,
  week_start TEXT NOT NULL,
  applied_at TEXT NOT NULL,
  PRIMARY KEY(package_id,week_start)
) STRICT;
