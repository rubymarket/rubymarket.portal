CREATE TABLE scoped_role_rules (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  role_code TEXT NOT NULL CHECK(role_code IN ('store_manager','area_manager','regional_manager')),
  position_title TEXT NOT NULL,
  org_unit_id TEXT REFERENCES org_units(id) ON DELETE RESTRICT,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE account_role_assignments ADD COLUMN automation_managed INTEGER NOT NULL DEFAULT 0 CHECK(automation_managed IN (0,1));

CREATE UNIQUE INDEX active_automated_scoped_assignment
  ON account_role_assignments(account_id,role_id,scope_org_unit_id)
  WHERE automation_managed=1 AND valid_to IS NULL;

CREATE TABLE scoped_role_reconciliation (
  id INTEGER PRIMARY KEY CHECK(id=1),
  dirty INTEGER NOT NULL CHECK(dirty IN (0,1))
);
INSERT INTO scoped_role_reconciliation VALUES(1,1);

CREATE TRIGGER scoped_roles_employee_changed AFTER UPDATE OF position_title,org_unit_id,employment_status ON employees
WHEN NEW.position_title IS NOT OLD.position_title OR NEW.org_unit_id IS NOT OLD.org_unit_id OR NEW.employment_status IS NOT OLD.employment_status
BEGIN
  UPDATE scoped_role_reconciliation SET dirty=1 WHERE id=1 AND dirty=0;
END;

CREATE TRIGGER scoped_roles_account_added AFTER INSERT ON accounts
WHEN NEW.status='active'
BEGIN
  UPDATE scoped_role_reconciliation SET dirty=1 WHERE id=1 AND dirty=0;
END;

CREATE TRIGGER scoped_roles_account_changed AFTER UPDATE OF status,employee_id ON accounts
WHEN NEW.status IS NOT OLD.status OR NEW.employee_id IS NOT OLD.employee_id
BEGIN
  UPDATE scoped_role_reconciliation SET dirty=1 WHERE id=1 AND dirty=0;
END;

CREATE TRIGGER scoped_roles_unit_changed AFTER UPDATE OF parent_id,active,unit_type ON org_units
WHEN NEW.parent_id IS NOT OLD.parent_id OR NEW.active IS NOT OLD.active OR NEW.unit_type IS NOT OLD.unit_type
BEGIN
  UPDATE scoped_role_reconciliation SET dirty=1 WHERE id=1 AND dirty=0;
END;
