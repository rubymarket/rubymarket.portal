CREATE TABLE motivation_rule_drafts (
  rule_id TEXT PRIMARY KEY REFERENCES motivation_rules(id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  configuration_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE motivation_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  source_key TEXT NOT NULL,
  context_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  calendar_month TEXT NOT NULL,
  module_enabled INTEGER NOT NULL CHECK(module_enabled IN (0,1)),
  recorded_by TEXT,
  UNIQUE(event_type,employee_id,source_key)
);

CREATE TABLE motivation_event_awards (
  event_id TEXT NOT NULL REFERENCES motivation_events(id) ON DELETE RESTRICT,
  rule_id TEXT NOT NULL,
  rule_version INTEGER NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  calendar_month TEXT NOT NULL,
  ledger_id TEXT NOT NULL UNIQUE REFERENCES points_ledger(id) ON DELETE RESTRICT,
  PRIMARY KEY(event_id,rule_id),
  FOREIGN KEY(rule_id,rule_version) REFERENCES motivation_rule_versions(rule_id,version) ON DELETE RESTRICT
);

CREATE INDEX ix_motivation_awards_employee_rule ON motivation_event_awards(rule_id,employee_id,calendar_month);
CREATE INDEX ix_motivation_events_recorded ON motivation_events(recorded_at,id);

ALTER TABLE reward_redemptions ADD COLUMN request_key TEXT;
CREATE UNIQUE INDEX ix_reward_redemption_request ON reward_redemptions(employee_id,request_key) WHERE request_key IS NOT NULL;
