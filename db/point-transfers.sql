CREATE TABLE point_transfer_settings (
  id INTEGER PRIMARY KEY CHECK (id=1),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  max_per_transfer INTEGER NOT NULL CHECK (max_per_transfer>=0),
  max_per_day INTEGER NOT NULL CHECK (max_per_day>=0),
  revision INTEGER NOT NULL CHECK (revision>=0)
);
INSERT INTO point_transfer_settings VALUES(1,0,0,0,0);

CREATE TABLE point_transfer_previews (
  sender_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE RESTRICT,
  id TEXT NOT NULL UNIQUE,
  session_hash TEXT NOT NULL,
  recipient_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  recipient_identity_json TEXT NOT NULL,
  points INTEGER NOT NULL CHECK (points>0),
  settings_revision INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  CHECK (sender_id<>recipient_id)
);

CREATE TABLE point_transfers (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  recipient_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  sender_name TEXT NOT NULL,
  recipient_name TEXT NOT NULL,
  sender_number TEXT NOT NULL,
  recipient_number TEXT NOT NULL,
  points INTEGER NOT NULL CHECK (points>0),
  sender_balance_after INTEGER NOT NULL CHECK (sender_balance_after>=0),
  created_at TEXT NOT NULL,
  local_day TEXT NOT NULL,
  settings_revision INTEGER NOT NULL,
  CHECK (sender_id<>recipient_id)
);
CREATE INDEX ix_point_transfer_sender_day ON point_transfers(sender_id,local_day);
CREATE INDEX ix_point_transfer_sender_history ON point_transfers(sender_id,created_at DESC,id DESC);
CREATE INDEX ix_point_transfer_recipient_history ON point_transfers(recipient_id,created_at DESC,id DESC);
CREATE INDEX ix_point_transfer_history ON point_transfers(created_at DESC,id DESC);

CREATE TRIGGER invalidate_point_transfer_previews_when_motivation_disabled
AFTER UPDATE OF setting_value ON portal_settings
WHEN NEW.setting_key='motivation.enabled' AND NEW.setting_value='false'
BEGIN
  DELETE FROM point_transfer_previews;
END;
