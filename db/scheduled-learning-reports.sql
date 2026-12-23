CREATE TABLE learning_report_schedules (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  filters_json TEXT NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('weekly','monthly')),
  local_time TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  revision INTEGER NOT NULL CHECK (revision>0),
  next_run_at TEXT,
  retry_at TEXT,
  paused_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_report_schedule_due ON learning_report_schedules(next_run_at,id) WHERE enabled=1;
CREATE INDEX ix_report_schedule_owner ON learning_report_schedules(employee_id,created_at);

CREATE TABLE learning_report_schedule_runs (
  id TEXT PRIMARY KEY,
  schedule_id TEXT NOT NULL REFERENCES learning_report_schedules(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('assignments','attempts','materials')),
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (schedule_id,period_from,period_to)
);
CREATE INDEX ix_report_runs_history ON learning_report_schedule_runs(schedule_id,created_at DESC);

CREATE TABLE learning_report_snapshot_rows (
  run_id TEXT NOT NULL REFERENCES learning_report_schedule_runs(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  id TEXT NOT NULL,
  record_type TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (run_id,record_type,id)
);
CREATE INDEX ix_report_snapshot_order ON learning_report_snapshot_rows(run_id,occurred_at DESC,record_type,id);
