ALTER TABLE registry_import_runs ADD COLUMN snapshot_at TEXT;

CREATE TABLE integration_inbox_v14 (
  source TEXT NOT NULL,
  message_id TEXT NOT NULL,
  dataset TEXT NOT NULL CHECK(dataset IN ('leave','assets','motivation.signal','roster')),
  body_sha256 TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('accepted','rejected')),
  http_status INTEGER NOT NULL,
  result_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  received_at TEXT NOT NULL,
  last_attempt_at TEXT NOT NULL,
  PRIMARY KEY(source,message_id)
);

INSERT INTO integration_inbox_v14 SELECT * FROM integration_inbox;
DROP TABLE integration_inbox;
ALTER TABLE integration_inbox_v14 RENAME TO integration_inbox;
CREATE INDEX integration_inbox_recent ON integration_inbox(last_attempt_at DESC,source,message_id);
