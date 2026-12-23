CREATE TABLE sales_metric_observations (
  source TEXT NOT NULL,
  code TEXT NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  measured_on TEXT NOT NULL,
  value REAL NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (source, code, employee_id, measured_on)
) WITHOUT ROWID;

CREATE TABLE learning_recommendation_rules (
  id TEXT PRIMARY KEY,
  current_version INTEGER NOT NULL
);

CREATE TABLE learning_recommendation_versions (
  rule_id TEXT NOT NULL REFERENCES learning_recommendation_rules(id),
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  course_id TEXT NOT NULL REFERENCES courses(id),
  org_unit_id TEXT REFERENCES org_units(id),
  lookback_days INTEGER NOT NULL CHECK (lookback_days BETWEEN 1 AND 365),
  assessment_id TEXT REFERENCES assessments(id),
  score_below INTEGER CHECK (score_below BETWEEN 1 AND 100),
  sales_source TEXT,
  sales_code TEXT,
  sales_below REAL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES employees(id),
  PRIMARY KEY (rule_id, version),
  CHECK ((assessment_id IS NULL) = (score_below IS NULL)),
  CHECK ((sales_source IS NULL) = (sales_code IS NULL) AND (sales_source IS NULL) = (sales_below IS NULL)),
  CHECK (assessment_id IS NOT NULL OR sales_source IS NOT NULL)
);

CREATE TABLE learning_recommendation_starts (
  assignment_id TEXT PRIMARY KEY REFERENCES learning_assignments(id),
  employee_id TEXT NOT NULL REFERENCES employees(id),
  rule_id TEXT NOT NULL,
  rule_version INTEGER NOT NULL,
  qualifying_attempt_id TEXT REFERENCES assessment_attempts(id),
  qualifying_score INTEGER,
  qualifying_sales_day TEXT,
  qualifying_sales_value REAL,
  started_at TEXT NOT NULL,
  FOREIGN KEY (rule_id, rule_version) REFERENCES learning_recommendation_versions(rule_id, version)
);

CREATE UNIQUE INDEX recommendation_starts_by_employee
  ON learning_recommendation_starts(employee_id, rule_id, rule_version);
CREATE TABLE integration_inbox_v15 (
  source TEXT NOT NULL,
  message_id TEXT NOT NULL,
  dataset TEXT NOT NULL CHECK(dataset IN ('leave','assets','motivation.signal','roster','sales.metrics')),
  body_sha256 TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('accepted','rejected')),
  http_status INTEGER NOT NULL,
  result_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  received_at TEXT NOT NULL,
  last_attempt_at TEXT NOT NULL,
  PRIMARY KEY(source,message_id)
);

INSERT INTO integration_inbox_v15 SELECT * FROM integration_inbox;
DROP TABLE integration_inbox;
ALTER TABLE integration_inbox_v15 RENAME TO integration_inbox;
CREATE INDEX integration_inbox_recent ON integration_inbox(last_attempt_at DESC,source,message_id);

