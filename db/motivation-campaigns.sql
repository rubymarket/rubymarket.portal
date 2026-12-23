CREATE TABLE motivation_campaigns (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  terms TEXT NOT NULL,
  reward_info TEXT NOT NULL DEFAULT '',
  destination TEXT NOT NULL CHECK(destination IN ('none','learning','tasks','shop','auctions','rating','points')),
  audience TEXT NOT NULL CHECK(audience IN ('company','branches')),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL CHECK(ends_at>starts_at),
  notify INTEGER NOT NULL CHECK(notify IN (0,1)),
  requires_ack INTEGER NOT NULL CHECK(requires_ack IN (0,1)),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','archived')),
  revision INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  archived_at TEXT,
  notified_at TEXT
);

CREATE TABLE motivation_campaign_units (
  campaign_id TEXT NOT NULL REFERENCES motivation_campaigns(id) ON DELETE RESTRICT,
  unit_id TEXT NOT NULL REFERENCES org_units(id) ON DELETE RESTRICT,
  PRIMARY KEY(campaign_id,unit_id)
);

CREATE TABLE motivation_campaign_receipts (
  campaign_id TEXT NOT NULL REFERENCES motivation_campaigns(id) ON DELETE RESTRICT,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  employee_name TEXT NOT NULL,
  employee_number TEXT NOT NULL,
  organization_name TEXT,
  acknowledged_at TEXT NOT NULL,
  PRIMARY KEY(campaign_id,employee_id)
);

CREATE INDEX ix_campaign_visibility ON motivation_campaigns(status,starts_at,ends_at);
CREATE INDEX ix_campaign_receipt_order ON motivation_campaign_receipts(campaign_id,acknowledged_at,employee_id);

INSERT INTO permissions(id,code,description)
VALUES('motivation.campaigns','motivation.campaigns','Публикация акций и просмотр ознакомлений')
ON CONFLICT(code) DO NOTHING;
