CREATE TABLE motivation_reconciliation (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL,
  checked_at TEXT NOT NULL,
  trigger TEXT NOT NULL CHECK (trigger IN ('scheduled', 'manual')),
  wallets_checked INTEGER NOT NULL,
  rewards_checked INTEGER NOT NULL
) STRICT;

CREATE TABLE motivation_reconciliation_issues (
  kind TEXT NOT NULL CHECK (kind IN ('wallet', 'reward')),
  subject_id TEXT NOT NULL,
  details_json TEXT NOT NULL CHECK (json_valid(details_json)),
  PRIMARY KEY (kind, subject_id)
) STRICT;
