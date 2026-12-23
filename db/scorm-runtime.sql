CREATE TABLE scorm_packages (
  material_id TEXT PRIMARY KEY REFERENCES course_materials(id) ON DELETE CASCADE,
  standard TEXT NOT NULL CHECK(standard IN ('1.2','2004')),
  sco_json TEXT NOT NULL,
  entries_json TEXT NOT NULL
);

CREATE TABLE scorm_progress (
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  material_id TEXT NOT NULL REFERENCES scorm_packages(material_id) ON DELETE RESTRICT,
  sco_id TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  completed INTEGER NOT NULL DEFAULT 0 CHECK(completed IN (0,1)),
  score_percent REAL,
  total_seconds REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(assignment_id,material_id,sco_id)
);

CREATE TABLE scorm_launches (
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE CASCADE,
  material_id TEXT NOT NULL REFERENCES scorm_packages(material_id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  sco_id TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  read_only INTEGER NOT NULL DEFAULT 0 CHECK(read_only IN (0,1)),
  saved_seconds REAL NOT NULL DEFAULT 0,
  sequence INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(assignment_id,material_id)
);

CREATE TRIGGER report_snapshot_scorm AFTER INSERT ON scorm_progress BEGIN
  INSERT INTO learning_report_org_snapshots(record_type,record_id,org_unit_id,org_name,org_path_json,position_title)
  SELECT 'scorm',NEW.assignment_id||':'||NEW.material_id||':'||NEW.sco_id,e.org_unit_id,u.name,(
    WITH RECURSIVE ancestors(id,parent_id) AS (
      SELECT id,parent_id FROM org_units WHERE id=e.org_unit_id
      UNION SELECT p.id,p.parent_id FROM org_units p JOIN ancestors c ON c.parent_id=p.id
    ) SELECT json_group_array(id) FROM ancestors
  ),e.position_title
  FROM learning_assignments a JOIN employees e ON e.id=a.employee_id LEFT JOIN org_units u ON u.id=e.org_unit_id
  WHERE a.id=NEW.assignment_id;
END;
