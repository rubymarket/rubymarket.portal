ALTER TABLE scorm_packages ADD COLUMN adaptive_json TEXT;

CREATE TABLE scorm_global_objectives (
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE CASCADE,
  material_id TEXT NOT NULL REFERENCES scorm_packages(material_id) ON DELETE CASCADE,
  objective_id TEXT NOT NULL,
  satisfied INTEGER CHECK(satisfied IN (0,1)),
  measure REAL CHECK(measure BETWEEN -1 AND 1),
  PRIMARY KEY(assignment_id,material_id,objective_id)
);
