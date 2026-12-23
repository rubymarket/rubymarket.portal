CREATE TABLE peer_thanks_previews (
  sender_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE RESTRICT,
  id TEXT UNIQUE NOT NULL,
  session_hash TEXT NOT NULL,
  recipient_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  recipient_json TEXT NOT NULL,
  message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 500),
  visibility TEXT NOT NULL CHECK(visibility IN ('private','unit')),
  org_unit_id TEXT REFERENCES org_units(id) ON DELETE RESTRICT,
  points INTEGER NOT NULL CHECK(points>=0),
  point_revision INTEGER,
  policy_revision INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE peer_thanks (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  recipient_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  sender_name TEXT NOT NULL,
  recipient_name TEXT NOT NULL,
  message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 500),
  visibility TEXT NOT NULL CHECK(visibility IN ('private','unit')),
  org_unit_id TEXT REFERENCES org_units(id) ON DELETE RESTRICT,
  transfer_id TEXT UNIQUE REFERENCES point_transfers(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  local_day TEXT NOT NULL,
  hidden_at TEXT,
  hidden_by TEXT REFERENCES employees(id) ON DELETE RESTRICT,
  hidden_reason TEXT,
  CHECK(sender_id<>recipient_id)
);
CREATE INDEX ix_peer_thanks_sender ON peer_thanks(sender_id,local_day,created_at DESC);
CREATE INDEX ix_peer_thanks_recipient ON peer_thanks(recipient_id,created_at DESC);
CREATE INDEX ix_peer_thanks_team ON peer_thanks(org_unit_id,created_at DESC) WHERE visibility='unit' AND hidden_at IS NULL;
CREATE INDEX ix_peer_thanks_history ON peer_thanks(created_at DESC,id DESC);

CREATE TRIGGER invalidate_paid_thanks_when_motivation_disabled
AFTER UPDATE OF setting_value ON portal_settings
WHEN NEW.setting_key='motivation.enabled' AND NEW.setting_value='false'
BEGIN
  DELETE FROM peer_thanks_previews WHERE points>0;
END;
