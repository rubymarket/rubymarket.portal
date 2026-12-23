CREATE TABLE turnover_kpi (
  unit_id TEXT PRIMARY KEY REFERENCES org_units(id),
  period TEXT NOT NULL,
  as_of TEXT NOT NULL,
  completion_pct REAL NOT NULL CHECK(completion_pct>=0),
  run_rate_pct REAL CHECK(run_rate_pct>=0),
  updated_at TEXT NOT NULL
) STRICT;
