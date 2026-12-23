CREATE TABLE learning_cells (
  id TEXT PRIMARY KEY,
  current_version INTEGER,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY(id,current_version) REFERENCES learning_cell_versions(cell_id,version)
) STRICT;

CREATE TABLE learning_cell_versions (
  cell_id TEXT NOT NULL REFERENCES learning_cells(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version > 0),
  revision INTEGER NOT NULL CHECK(revision > 0),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  org_unit_id TEXT REFERENCES org_units(id) ON DELETE RESTRICT,
  positions_json TEXT NOT NULL CHECK(json_valid(positions_json)),
  importance TEXT NOT NULL CHECK(importance IN ('ordinary','critical')),
  estimated_minutes INTEGER NOT NULL CHECK(estimated_minutes BETWEEN 1 AND 480),
  repeat_weeks INTEGER NOT NULL CHECK(repeat_weeks IN (12,16)),
  reviewed_on TEXT,
  review_due_on TEXT,
  novelty INTEGER NOT NULL CHECK(novelty IN (0,1)),
  launch_requested INTEGER NOT NULL CHECK(launch_requested IN (0,1)),
  change_note TEXT NOT NULL,
  author_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  PRIMARY KEY(cell_id,version)
) STRICT;

CREATE UNIQUE INDEX learning_cell_one_draft ON learning_cell_versions(cell_id) WHERE published_at IS NULL;

CREATE TABLE learning_cell_materials (
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK(position >= 0),
  item_id TEXT NOT NULL,
  item_version INTEGER NOT NULL,
  required INTEGER NOT NULL CHECK(required IN (0,1)),
  PRIMARY KEY(cell_id,cell_version,position),
  UNIQUE(cell_id,cell_version,item_id),
  FOREIGN KEY(cell_id,cell_version) REFERENCES learning_cell_versions(cell_id,version) ON DELETE RESTRICT,
  FOREIGN KEY(item_id,item_version) REFERENCES library_versions(item_id,version) ON DELETE RESTRICT
) STRICT;
