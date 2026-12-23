CREATE TABLE employee_service_imports (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('leave','assets')),
  as_of TEXT NOT NULL,
  row_count INTEGER NOT NULL,
  employee_count INTEGER NOT NULL,
  actor_id TEXT NOT NULL REFERENCES employees(id),
  applied_at TEXT NOT NULL
);

CREATE INDEX employee_service_imports_kind ON employee_service_imports(kind,applied_at);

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

CREATE INDEX employee_assets_owner ON employee_assets(employee_id,asset_name);

CREATE TABLE employee_payslips (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  period TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_by TEXT NOT NULL REFERENCES employees(id),
  uploaded_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT REFERENCES employees(id)
);

CREATE UNIQUE INDEX employee_payslips_active_period ON employee_payslips(employee_id,period) WHERE revoked_at IS NULL;

CREATE TABLE employee_payslip_files (
  id TEXT PRIMARY KEY REFERENCES employee_payslips(id),
  content BLOB NOT NULL
);
