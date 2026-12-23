CREATE TABLE scorm_package_results (
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  material_id TEXT NOT NULL REFERENCES scorm_packages(material_id) ON DELETE RESTRICT,
  completion_status TEXT NOT NULL CHECK(completion_status IN ('completed','incomplete','unknown')),
  success_status TEXT NOT NULL CHECK(success_status IN ('passed','failed','unknown')),
  score_percent REAL CHECK(score_percent BETWEEN 0 AND 100),
  updated_at TEXT NOT NULL,
  counted_at TEXT,
  PRIMARY KEY(assignment_id,material_id)
);

CREATE TRIGGER report_snapshot_scorm_package AFTER INSERT ON scorm_package_results BEGIN
  INSERT INTO learning_report_org_snapshots(record_type,record_id,org_unit_id,org_name,org_path_json,position_title)
  SELECT 'scorm_package',NEW.assignment_id||':'||NEW.material_id,e.org_unit_id,u.name,(
    WITH RECURSIVE ancestors(id,parent_id) AS (
      SELECT id,parent_id FROM org_units WHERE id=e.org_unit_id
      UNION SELECT p.id,p.parent_id FROM org_units p JOIN ancestors c ON c.parent_id=p.id
    ) SELECT json_group_array(id) FROM ancestors
  ),e.position_title
  FROM learning_assignments a JOIN employees e ON e.id=a.employee_id LEFT JOIN org_units u ON u.id=e.org_unit_id
  WHERE a.id=NEW.assignment_id;
END;
