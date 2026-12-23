ALTER TABLE scorm_launches ADD COLUMN terminated_at TEXT;
ALTER TABLE scorm_progress ADD COLUMN attempt_ended INTEGER NOT NULL DEFAULT 0 CHECK(attempt_ended IN (0,1));

CREATE TABLE scorm_retry_attempts (
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  material_id TEXT NOT NULL REFERENCES scorm_packages(material_id) ON DELETE RESTRICT,
  sco_id TEXT NOT NULL,
  attempt_number INTEGER NOT NULL CHECK(attempt_number > 0),
  data_json TEXT NOT NULL,
  completed INTEGER NOT NULL CHECK(completed IN (0,1)),
  score_percent REAL,
  total_seconds REAL NOT NULL,
  ended_at TEXT NOT NULL,
  PRIMARY KEY(assignment_id,material_id,sco_id,attempt_number)
);

CREATE TRIGGER report_snapshot_scorm_retry AFTER INSERT ON scorm_retry_attempts BEGIN
  INSERT INTO learning_report_org_snapshots(record_type,record_id,org_unit_id,org_name,org_path_json,position_title)
  SELECT 'scorm_attempt',NEW.assignment_id||':'||NEW.material_id||':'||NEW.sco_id||':'||NEW.attempt_number,
    e.org_unit_id,u.name,(
      WITH RECURSIVE ancestors(id,parent_id) AS (
        SELECT id,parent_id FROM org_units WHERE id=e.org_unit_id
        UNION SELECT p.id,p.parent_id FROM org_units p JOIN ancestors c ON c.parent_id=p.id
      ) SELECT json_group_array(id) FROM ancestors
    ),e.position_title
  FROM learning_assignments a JOIN employees e ON e.id=a.employee_id LEFT JOIN org_units u ON u.id=e.org_unit_id
  WHERE a.id=NEW.assignment_id;
END;
