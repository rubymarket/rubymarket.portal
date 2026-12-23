ALTER TABLE employee_assets RENAME TO employee_assets_v12;
ALTER TABLE employee_leave_balances RENAME TO employee_leave_balances_v12;
ALTER TABLE employee_asset_snapshots RENAME TO employee_asset_snapshots_v12;
ALTER TABLE employee_service_imports RENAME TO employee_service_imports_v12;

CREATE TABLE employee_service_imports (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('leave','assets')),
  as_of TEXT NOT NULL,
  row_count INTEGER NOT NULL,
  employee_count INTEGER NOT NULL,
  actor_id TEXT REFERENCES employees(id),
  applied_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  CHECK((source='manual' AND actor_id IS NOT NULL) OR (source<>'manual' AND actor_id IS NULL))
);

CREATE TABLE employee_leave_balances (
  employee_id TEXT PRIMARY KEY REFERENCES employees(id),
  days_hundredths INTEGER NOT NULL,
  as_of TEXT NOT NULL,
  import_id TEXT NOT NULL REFERENCES employee_service_imports(id)
);

CREATE TABLE employee_asset_snapshots (
  employee_id TEXT PRIMARY KEY REFERENCES employees(id),
  as_of TEXT NOT NULL,
  import_id TEXT NOT NULL REFERENCES employee_service_imports(id)
);

CREATE TABLE employee_assets (
  inventory_number TEXT PRIMARY KEY,
  employee_id TEXT REFERENCES employees(id),
  asset_name TEXT NOT NULL,
  model TEXT,
  assigned_on TEXT,
  as_of TEXT NOT NULL,
  import_id TEXT NOT NULL REFERENCES employee_service_imports(id)
);

INSERT INTO employee_service_imports(id,kind,as_of,row_count,employee_count,actor_id,applied_at)
  SELECT id,kind,as_of,row_count,employee_count,actor_id,applied_at FROM employee_service_imports_v12 ORDER BY rowid;
INSERT INTO employee_leave_balances SELECT * FROM employee_leave_balances_v12;
INSERT INTO employee_asset_snapshots SELECT * FROM employee_asset_snapshots_v12;
INSERT INTO employee_assets SELECT * FROM employee_assets_v12;

DROP TABLE employee_leave_balances_v12;
DROP TABLE employee_asset_snapshots_v12;
DROP TABLE employee_assets_v12;
DROP TABLE employee_service_imports_v12;

CREATE INDEX employee_service_imports_kind ON employee_service_imports(kind,applied_at);
CREATE INDEX employee_assets_owner ON employee_assets(employee_id,asset_name);

CREATE TABLE integration_inbox (
  source TEXT NOT NULL,
  message_id TEXT NOT NULL,
  dataset TEXT NOT NULL CHECK(dataset IN ('leave','assets','motivation.signal')),
  body_sha256 TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('accepted','rejected')),
  http_status INTEGER NOT NULL,
  result_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  received_at TEXT NOT NULL,
  last_attempt_at TEXT NOT NULL,
  PRIMARY KEY(source,message_id)
);

CREATE INDEX integration_inbox_recent ON integration_inbox(last_attempt_at DESC,source,message_id);
