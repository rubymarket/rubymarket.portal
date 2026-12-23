CREATE TABLE account_password_recoveries (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  issued_by TEXT NOT NULL REFERENCES employees(id),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  redeemed_at TEXT
);

CREATE UNIQUE INDEX open_password_recovery_by_account ON account_password_recoveries(account_id)
  WHERE revoked_at IS NULL AND redeemed_at IS NULL;

CREATE TRIGGER revoke_password_recoveries_on_account_change
AFTER UPDATE OF password_hash, status, login ON accounts
WHEN NEW.password_hash IS NOT OLD.password_hash OR NEW.status IS NOT OLD.status OR NEW.login IS NOT OLD.login
BEGIN
  UPDATE account_password_recoveries SET revoked_at=NEW.updated_at WHERE account_id=NEW.id AND redeemed_at IS NULL AND revoked_at IS NULL;
END;

CREATE TRIGGER revoke_password_recoveries_on_employee_change
AFTER UPDATE OF employment_status, contact_email, contact_phone_hash ON employees
WHEN NEW.employment_status IS NOT OLD.employment_status OR NEW.contact_email IS NOT OLD.contact_email
  OR NEW.contact_phone_hash IS NOT OLD.contact_phone_hash
BEGIN
  UPDATE account_password_recoveries SET revoked_at=NEW.updated_at
    WHERE redeemed_at IS NULL AND revoked_at IS NULL AND account_id IN (SELECT id FROM accounts WHERE employee_id=NEW.id);
END;

CREATE TABLE auth_attempt_limits (
  bucket TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);

CREATE INDEX auth_attempt_expiration ON auth_attempt_limits(expires_at);
