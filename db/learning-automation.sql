CREATE TABLE learning_automation_rules (
  id TEXT PRIMARY KEY,
  current_version INTEGER NOT NULL,
  next_run_on TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE learning_automation_versions (
  rule_id TEXT NOT NULL REFERENCES learning_automation_rules(id),
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  trigger_type TEXT NOT NULL CHECK(trigger_type IN ('hire','transfer','recurring')),
  course_id TEXT NOT NULL REFERENCES courses(id),
  org_unit_id TEXT REFERENCES org_units(id),
  position_title TEXT,
  due_days INTEGER NOT NULL CHECK(due_days BETWEEN 1 AND 365),
  first_run_on TEXT,
  interval_days INTEGER,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES employees(id),
  PRIMARY KEY(rule_id,version),
  CHECK((trigger_type='recurring' AND first_run_on IS NOT NULL AND interval_days BETWEEN 1 AND 365)
    OR (trigger_type<>'recurring' AND first_run_on IS NULL AND interval_days IS NULL))
);

CREATE TABLE learning_automation_jobs (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL,
  rule_version INTEGER NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  event_key TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','assigned','skipped','error')),
  created_at TEXT NOT NULL,
  finished_at TEXT,
  assignment_id TEXT REFERENCES learning_assignments(id),
  detail TEXT,
  reminder_sent_at TEXT,
  overdue_sent_at TEXT,
  FOREIGN KEY(rule_id,rule_version) REFERENCES learning_automation_versions(rule_id,version),
  UNIQUE(rule_id,employee_id,event_key)
);

CREATE INDEX learning_automation_jobs_queue ON learning_automation_jobs(state,created_at);
CREATE INDEX learning_automation_jobs_assignment ON learning_automation_jobs(assignment_id);
CREATE INDEX learning_automation_open_assignments ON learning_assignments(employee_id,course_id)
  WHERE parent_assignment_id IS NULL AND status IN ('assigned','in_progress','overdue');

CREATE VIEW learning_automation_matches AS
  SELECT e.id AS employee_id,v.rule_id,v.version,v.trigger_type
  FROM employees e JOIN learning_automation_rules r JOIN learning_automation_versions v
    ON v.rule_id=r.id AND v.version=r.current_version
  WHERE e.employment_status='active' AND v.enabled=1
    AND (v.position_title IS NULL OR v.position_title=trim(e.position_title) COLLATE NOCASE)
    AND (v.org_unit_id IS NULL OR v.org_unit_id IN (
      WITH RECURSIVE parents(id,parent_id) AS (
        SELECT id,parent_id FROM org_units WHERE id=e.org_unit_id AND active=1
        UNION SELECT u.id,u.parent_id FROM org_units u JOIN parents p ON u.id=p.parent_id WHERE u.active=1
      ) SELECT id FROM parents
    ));

CREATE TRIGGER learning_automation_hire AFTER INSERT ON employees WHEN NEW.employment_status='active'
BEGIN
  INSERT INTO learning_automation_jobs(id,rule_id,rule_version,employee_id,event_key,created_at)
    SELECT lower(hex(randomblob(16))),rule_id,version,NEW.id,'hire:' || lower(hex(randomblob(16))),NEW.updated_at
    FROM learning_automation_matches WHERE employee_id=NEW.id AND trigger_type='hire';
END;

CREATE TRIGGER learning_automation_employee_changed AFTER UPDATE OF employment_status,org_unit_id,position_title ON employees
WHEN NEW.employment_status='active' AND (OLD.employment_status='inactive' OR (OLD.employment_status='active' AND (
  (OLD.org_unit_id IS NOT NULL AND NEW.org_unit_id IS NOT NULL AND NEW.org_unit_id IS NOT OLD.org_unit_id)
  OR (NULLIF(trim(OLD.position_title),'') IS NOT NULL AND NULLIF(trim(NEW.position_title),'') IS NOT NULL
    AND trim(NEW.position_title) IS NOT trim(OLD.position_title) COLLATE NOCASE)
)))
BEGIN
  INSERT INTO learning_automation_jobs(id,rule_id,rule_version,employee_id,event_key,created_at)
    SELECT lower(hex(randomblob(16))),rule_id,version,NEW.id,'staff:' || lower(hex(randomblob(16))),NEW.updated_at
    FROM learning_automation_matches WHERE employee_id=NEW.id AND trigger_type=CASE OLD.employment_status WHEN 'inactive' THEN 'hire' ELSE 'transfer' END;
END;
