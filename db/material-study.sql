CREATE TABLE material_study_views (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  material_id TEXT NOT NULL REFERENCES course_materials(id) ON DELETE RESTRICT,
  opened_at TEXT NOT NULL,
  last_report_at TEXT NOT NULL,
  reported_seconds INTEGER NOT NULL DEFAULT 0 CHECK(reported_seconds >= 0),
  closed_at TEXT
);
CREATE UNIQUE INDEX ix_material_study_active_employee ON material_study_views(employee_id) WHERE closed_at IS NULL;
