-- Normalized employee-portal domain model. The current demo APIs still use the
-- compatibility snapshot; new business APIs should write these tables.

CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  source_person_id TEXT UNIQUE,
  employee_number TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  position_title TEXT,
  hire_date TEXT,
  birth_date TEXT,
  source_attributes_json TEXT NOT NULL DEFAULT '{}',
  employment_status TEXT NOT NULL DEFAULT 'active' CHECK (employment_status IN ('active','inactive','leave','unknown')),
  org_unit_id TEXT REFERENCES org_units(id) ON DELETE SET NULL,
  manager_employee_id TEXT REFERENCES employees(id),
  contact_email TEXT,
  contact_phone_hash TEXT,
  source_system TEXT NOT NULL DEFAULT 'manual_import',
  source_updated_at TEXT,
  imported_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS registry_import_runs (
  id TEXT PRIMARY KEY,
  source_name TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('merge','full_snapshot')),
  status TEXT NOT NULL CHECK (status IN ('preview','applied','rejected','failed')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  accepted_rows INTEGER NOT NULL DEFAULT 0,
  rejected_rows INTEGER NOT NULL DEFAULT 0,
  errors_json TEXT NOT NULL DEFAULT '[]',
  imported_by TEXT,
  created_at TEXT NOT NULL,
  applied_at TEXT
);

CREATE TABLE IF NOT EXISTS org_units (
  id TEXT PRIMARY KEY,
  external_id TEXT UNIQUE,
  parent_id TEXT REFERENCES org_units(id),
  unit_type TEXT NOT NULL CHECK (unit_type IN ('company','region','area','store','department','team')),
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  source_system TEXT NOT NULL DEFAULT 'manual',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  system_role INTEGER NOT NULL DEFAULT 0 CHECK (system_role IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS permissions (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL UNIQUE REFERENCES employees(id) ON DELETE RESTRICT,
  login TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','blocked','disabled')),
  verified_at TEXT,
  password_changed_at TEXT,
  failed_login_count INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Telegram is used only as proof of possession of the phone from the HR registry.
-- Bot tokens and the actual phone number are never stored in these tables.
CREATE TABLE IF NOT EXISTS account_telegram_links (
  employee_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE RESTRICT,
  telegram_user_id TEXT NOT NULL UNIQUE,
  telegram_chat_id TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_challenges (
  token_hash TEXT PRIMARY KEY,
  employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','waiting_contact','verified','rejected','expired')),
  telegram_user_id TEXT,
  telegram_chat_id TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  verified_at TEXT,
  session_issued_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_auth_challenges_status_expiry ON auth_challenges(status, expires_at);

CREATE TABLE IF NOT EXISTS email_registration_invites (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  code_salt TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','used','expired','revoked')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  consumed_at TEXT
);

CREATE INDEX IF NOT EXISTS ix_email_registration_invites_employee ON email_registration_invites(employee_id,status,expires_at);

CREATE TABLE IF NOT EXISTS registration_invites (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  contact_type TEXT NOT NULL CHECK (contact_type IN ('email','phone')),
  contact_hash TEXT NOT NULL,
  code_salt TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','used','expired','revoked')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  consumed_at TEXT
);

CREATE INDEX IF NOT EXISTS ix_registration_invites_lookup ON registration_invites(contact_type,contact_hash,status,expires_at);

CREATE TABLE IF NOT EXISTS registration_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  contact_type TEXT NOT NULL CHECK (contact_type IN ('email','phone')),
  contact_hash TEXT NOT NULL,
  request_token_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','verified','completed','rejected','expired')),
  code_salt TEXT,
  code_hash TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  approved_at TEXT,
  verified_at TEXT,
  completed_at TEXT,
  approved_by TEXT REFERENCES employees(id)
);
CREATE INDEX IF NOT EXISTS ix_registration_requests_status ON registration_requests(status,created_at);

CREATE TABLE IF NOT EXISTS portal_sessions (
  token_hash TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS ix_portal_sessions_employee_expiry ON portal_sessions(employee_id, expires_at, revoked_at);

CREATE TABLE IF NOT EXISTS account_role_assignments (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  scope_org_unit_id TEXT REFERENCES org_units(id) ON DELETE RESTRICT,
  assignment_source TEXT NOT NULL CHECK (assignment_source IN ('manual','rule','import')),
  assigned_by TEXT,
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE,
  course_type TEXT NOT NULL CHECK (course_type IN ('standalone','route','mandatory','library')),
  current_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS course_versions (
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  published_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (course_id, version)
);

CREATE TABLE IF NOT EXISTS course_materials (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  course_version INTEGER NOT NULL,
  name TEXT NOT NULL,
  media_type TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  checksum_sha256 TEXT,
  scan_status TEXT NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending','clean','rejected','error')),
  created_by TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (course_id, course_version) REFERENCES course_versions(course_id, version) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS learning_routes (
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  course_version INTEGER NOT NULL,
  step_number INTEGER NOT NULL,
  step_type TEXT NOT NULL CHECK (step_type IN ('course','assessment','material')),
  target_id TEXT NOT NULL,
  target_version INTEGER NOT NULL DEFAULT 1,
  required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0,1)),
  PRIMARY KEY (course_id, course_version, step_number),
  FOREIGN KEY (course_id, course_version) REFERENCES course_versions(course_id, version) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS course_assessments (
  course_id TEXT NOT NULL,
  course_version INTEGER NOT NULL,
  assessment_id TEXT NOT NULL,
  assessment_version INTEGER NOT NULL,
  ordinal INTEGER NOT NULL DEFAULT 1,
  required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0,1)),
  PRIMARY KEY (course_id, course_version, assessment_id),
  FOREIGN KEY (course_id, course_version) REFERENCES course_versions(course_id, version) ON DELETE CASCADE,
  FOREIGN KEY (assessment_id, assessment_version) REFERENCES assessment_versions(assessment_id, version) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS learning_assignments (
  id TEXT PRIMARY KEY,
  parent_assignment_id TEXT REFERENCES learning_assignments(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  course_version INTEGER NOT NULL,
  trigger_type TEXT NOT NULL CHECK (trigger_type IN ('manual','hire','transfer','recurring','recommendation','external')),
  assigned_at TEXT NOT NULL,
  due_at TEXT,
  assigned_by TEXT,
  source_event_id TEXT,
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','in_progress','completed','overdue','cancelled')),
  completed_at TEXT,
  FOREIGN KEY (course_id, course_version) REFERENCES course_versions(course_id, version) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS learning_progress (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  course_version INTEGER NOT NULL,
  progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  started_at TEXT,
  completed_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (assignment_id, employee_id)
);

CREATE TABLE IF NOT EXISTS learning_step_progress (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  step_number INTEGER NOT NULL,
  completed_at TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('material_open','assessment_pass','child_course')),
  UNIQUE (assignment_id, step_number)
);

-- Pins test versions to an assignment so later edits never change old attempts.
CREATE TABLE IF NOT EXISTS assignment_assessments (
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE CASCADE,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE RESTRICT,
  assessment_version INTEGER NOT NULL,
  ordinal INTEGER NOT NULL DEFAULT 1,
  required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0,1)),
  PRIMARY KEY (assignment_id, assessment_id),
  FOREIGN KEY (assessment_id, assessment_version) REFERENCES assessment_versions(assessment_id, version) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS learning_activity (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  assignment_id TEXT REFERENCES learning_assignments(id) ON DELETE SET NULL,
  material_id TEXT REFERENCES course_materials(id) ON DELETE SET NULL,
  activity_type TEXT NOT NULL CHECK (activity_type IN ('open','progress','complete','download')),
  duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  occurred_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assessments (
  id TEXT PRIMARY KEY,
  course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
  code TEXT UNIQUE,
  current_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assessment_versions (
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  max_attempts INTEGER NOT NULL DEFAULT 1 CHECK (max_attempts > 0),
  pass_score INTEGER NOT NULL DEFAULT 80 CHECK (pass_score BETWEEN 0 AND 100),
  counted_rule TEXT NOT NULL DEFAULT 'best' CHECK (counted_rule IN ('best','last','first_pass','average')),
  bonus_points INTEGER NOT NULL DEFAULT 0 CHECK (bonus_points >= 0),
  bonus_condition TEXT NOT NULL DEFAULT 'none',
  published_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (assessment_id, version)
);

CREATE TABLE IF NOT EXISTS assessment_questions (
  id TEXT PRIMARY KEY,
  assessment_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  ordinal INTEGER NOT NULL,
  prompt TEXT NOT NULL,
  question_type TEXT NOT NULL CHECK (question_type IN ('single_choice','multi_choice','free_text')),
  points INTEGER NOT NULL DEFAULT 1 CHECK (points > 0),
  answer_key_json TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0,1)),
  UNIQUE (assessment_id, version, ordinal),
  FOREIGN KEY (assessment_id, version) REFERENCES assessment_versions(assessment_id, version) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS assessment_attempts (
  id TEXT PRIMARY KEY,
  assessment_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  assignment_id TEXT REFERENCES learning_assignments(id) ON DELETE SET NULL,
  attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
  score_percent INTEGER NOT NULL CHECK (score_percent BETWEEN 0 AND 100),
  earned_points INTEGER NOT NULL DEFAULT 0,
  bonus_points_awarded INTEGER NOT NULL DEFAULT 0 CHECK (bonus_points_awarded >= 0),
  status TEXT NOT NULL CHECK (status IN ('passed','failed','voided')),
  counted INTEGER NOT NULL DEFAULT 1 CHECK (counted IN (0,1)),
  duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  settings_snapshot_json TEXT NOT NULL,
  started_at TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  corrected_by TEXT,
  correction_reason TEXT,
  corrected_at TEXT,
  UNIQUE (assessment_id, version, employee_id, attempt_number),
  FOREIGN KEY (assessment_id, version) REFERENCES assessment_versions(assessment_id, version) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS assessment_sessions (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE CASCADE,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','submitted','expired','cancelled')),
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  submitted_at TEXT,
  FOREIGN KEY (assessment_id, version) REFERENCES assessment_versions(assessment_id, version) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS assessment_answers (
  attempt_id TEXT NOT NULL REFERENCES assessment_attempts(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES assessment_questions(id) ON DELETE RESTRICT,
  answer_json TEXT NOT NULL,
  is_correct INTEGER,
  earned_points INTEGER NOT NULL DEFAULT 0,
  reviewer_comment TEXT,
  PRIMARY KEY (attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS motivation_rules (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','archived')),
  current_version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS motivation_rule_versions (
  rule_id TEXT NOT NULL REFERENCES motivation_rules(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  name TEXT NOT NULL,
  trigger_type TEXT NOT NULL,
  trigger_config_json TEXT NOT NULL,
  points_delta INTEGER NOT NULL,
  limits_json TEXT NOT NULL DEFAULT '{}',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (rule_id, version)
);

CREATE TABLE IF NOT EXISTS point_wallets (
  employee_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE RESTRICT,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS points_ledger (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  delta INTEGER NOT NULL CHECK (delta <> 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  event_type TEXT NOT NULL,
  source_event_id TEXT UNIQUE,
  rule_id TEXT,
  rule_version INTEGER,
  rule_snapshot_json TEXT,
  description TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  created_by TEXT
);

CREATE TABLE IF NOT EXISTS rewards (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  points_cost INTEGER NOT NULL CHECK (points_cost >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reward_inventory (
  reward_id TEXT PRIMARY KEY REFERENCES rewards(id) ON DELETE CASCADE,
  quantity_available INTEGER NOT NULL DEFAULT 0 CHECK (quantity_available >= 0),
  quantity_reserved INTEGER NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reward_redemptions (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  reward_id TEXT NOT NULL REFERENCES rewards(id) ON DELETE RESTRICT,
  points_cost_snapshot INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','issued','rejected','cancelled')),
  requested_at TEXT NOT NULL,
  processed_by TEXT,
  processed_at TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS auctions (
  id TEXT PRIMARY KEY,
  reward_id TEXT NOT NULL REFERENCES rewards(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','closed','cancelled')),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  minimum_step INTEGER NOT NULL CHECK (minimum_step > 0),
  winner_employee_id TEXT REFERENCES employees(id) ON DELETE RESTRICT,
  closed_at TEXT,
  created_by TEXT
);

CREATE TABLE IF NOT EXISTS auction_bids (
  id TEXT PRIMARY KEY,
  auction_id TEXT NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  points_amount INTEGER NOT NULL CHECK (points_amount > 0),
  placed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('portal','push')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  scheduled_at TEXT,
  delivered_at TEXT,
  read_at TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','read'))
);

CREATE TABLE IF NOT EXISTS notification_preferences (
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('portal','push')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (employee_id, category, channel)
);

CREATE TABLE IF NOT EXISTS integration_outbox (
  id TEXT PRIMARY KEY,
  destination TEXT NOT NULL,
  event_type TEXT NOT NULL,
  source_event_id TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  delivered_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  actor_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  actor_login TEXT,
  action TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  occurred_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portal_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_employees_org_status ON employees(org_unit_id, employment_status);
CREATE INDEX IF NOT EXISTS ix_assignments_employee_status_due ON learning_assignments(employee_id, status, due_at);
CREATE INDEX IF NOT EXISTS ix_progress_employee_course ON learning_progress(employee_id, course_id, updated_at);
CREATE INDEX IF NOT EXISTS ix_activity_employee_time ON learning_activity(employee_id, occurred_at);
CREATE INDEX IF NOT EXISTS ix_attempts_employee_test_time ON assessment_attempts(employee_id, assessment_id, submitted_at);
CREATE INDEX IF NOT EXISTS ix_assessment_sessions_employee_status ON assessment_sessions(employee_id, status, expires_at);
CREATE INDEX IF NOT EXISTS ix_ledger_employee_time ON points_ledger(employee_id, occurred_at);
CREATE INDEX IF NOT EXISTS ix_notifications_employee_status ON notifications(employee_id, status, scheduled_at);
CREATE INDEX IF NOT EXISTS ix_outbox_status_retry ON integration_outbox(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS ix_audit_object_time ON audit_log(object_type, object_id, occurred_at);
