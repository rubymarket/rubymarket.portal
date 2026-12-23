CREATE TABLE learning_cell_material_study (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  item_id TEXT NOT NULL,
  item_version INTEGER NOT NULL,
  cycle TEXT NOT NULL,
  video_ranges TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(video_ranges)),
  pages TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(pages)),
  opened_at TEXT,
  completed_at TEXT,
  UNIQUE(employee_id,cell_id,cell_version,item_id,item_version,cycle),
  FOREIGN KEY(cell_id,cell_version,item_id) REFERENCES learning_cell_materials(cell_id,cell_version,item_id) ON DELETE RESTRICT,
  FOREIGN KEY(item_id,item_version) REFERENCES library_versions(item_id,version) ON DELETE RESTRICT
) STRICT;

CREATE TABLE learning_cell_material_dimensions (
  item_id TEXT NOT NULL,
  item_version INTEGER NOT NULL,
  dimension INTEGER NOT NULL CHECK(dimension>0),
  PRIMARY KEY(item_id,item_version),
  FOREIGN KEY(item_id,item_version) REFERENCES library_versions(item_id,version) ON DELETE CASCADE
) STRICT;

CREATE TABLE learning_cell_video_sessions (
  id TEXT PRIMARY KEY,
  study_id TEXT NOT NULL UNIQUE REFERENCES learning_cell_material_study(id) ON DELETE CASCADE,
  updated_ms INTEGER NOT NULL
) STRICT;

CREATE TABLE learning_cell_material_receipts (
  id TEXT PRIMARY KEY,
  study_id TEXT NOT NULL REFERENCES learning_cell_material_study(id) ON DELETE CASCADE,
  page INTEGER NOT NULL CHECK(page>0),
  expires_at TEXT NOT NULL
) STRICT;

CREATE TABLE learning_cell_scorm_packages (
  item_id TEXT NOT NULL,
  item_version INTEGER NOT NULL,
  material_id TEXT NOT NULL UNIQUE REFERENCES course_materials(id) ON DELETE RESTRICT,
  PRIMARY KEY(item_id,item_version),
  FOREIGN KEY(item_id,item_version) REFERENCES library_versions(item_id,version) ON DELETE RESTRICT
) STRICT;

CREATE TABLE learning_cell_scorm_assignments (
  study_id TEXT PRIMARY KEY REFERENCES learning_cell_material_study(id) ON DELETE RESTRICT,
  assignment_id TEXT NOT NULL UNIQUE REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  route_assignment_id TEXT REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  route_step INTEGER
) STRICT;
