CREATE TABLE library_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  owner_employee_id TEXT REFERENCES employees(id),
  visibility TEXT NOT NULL CHECK (visibility IN ('company','org','private')),
  org_unit_id TEXT REFERENCES org_units(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  current_version INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((visibility='org') = (org_unit_id IS NOT NULL)),
  FOREIGN KEY (id,current_version) REFERENCES library_versions(item_id,version)
);

CREATE TABLE library_versions (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES library_items(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version > 0),
  title TEXT NOT NULL,
  change_note TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('file','link')),
  storage_key TEXT UNIQUE,
  legacy_material_id TEXT UNIQUE REFERENCES course_materials(id) ON DELETE RESTRICT,
  file_name TEXT,
  media_type TEXT,
  size_bytes INTEGER,
  sha256 TEXT,
  external_url TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  scan_status TEXT NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending','clean','rejected','error')),
  author_employee_id TEXT REFERENCES employees(id),
  created_at TEXT NOT NULL,
  published_at TEXT,
  UNIQUE (item_id,version),
  CHECK (
    (kind='link' AND external_url IS NOT NULL AND storage_key IS NULL AND legacy_material_id IS NULL) OR
    (kind='file' AND external_url IS NULL AND ((storage_key IS NOT NULL) <> (legacy_material_id IS NOT NULL)))
  )
);

CREATE TABLE library_route_steps (
  course_id TEXT NOT NULL,
  course_version INTEGER NOT NULL,
  step_number INTEGER NOT NULL,
  item_id TEXT NOT NULL,
  item_version INTEGER NOT NULL,
  PRIMARY KEY (course_id,course_version,step_number),
  FOREIGN KEY (course_id,course_version,step_number)
    REFERENCES learning_routes(course_id,course_version,step_number) ON DELETE CASCADE,
  FOREIGN KEY (item_id,item_version) REFERENCES library_versions(item_id,version) ON DELETE RESTRICT
);

CREATE TABLE library_read_requirements (
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  item_id TEXT NOT NULL,
  item_version INTEGER NOT NULL,
  assigned_at TEXT NOT NULL,
  acknowledged_at TEXT,
  PRIMARY KEY (employee_id,item_id,item_version),
  FOREIGN KEY (item_id,item_version) REFERENCES library_versions(item_id,version) ON DELETE RESTRICT
);

CREATE TABLE library_activity (
  id INTEGER PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  item_id TEXT NOT NULL,
  item_version INTEGER NOT NULL,
  assignment_id TEXT REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  step_number INTEGER,
  event_type TEXT NOT NULL CHECK (event_type IN ('opened','acknowledged')),
  occurred_at TEXT NOT NULL,
  FOREIGN KEY (item_id,item_version) REFERENCES library_versions(item_id,version) ON DELETE RESTRICT
);

CREATE INDEX library_activity_lookup ON library_activity(employee_id,item_id,item_version,assignment_id,step_number,event_type);
CREATE INDEX library_requirements_employee ON library_read_requirements(employee_id,acknowledged_at);

-- Each existing material keeps its own identity. The existing file and learning history are retained.
INSERT INTO library_items(id,title,description,category,visibility,created_at,updated_at)
SELECT 'lib-legacy-'||id,name,'Материал из существующего курса','Из курсов','private',created_at,created_at
FROM course_materials;

INSERT INTO library_versions(id,item_id,version,title,kind,legacy_material_id,file_name,media_type,size_bytes,sha256,scan_status,created_at)
SELECT 'libver-legacy-'||id,'lib-legacy-'||id,1,name,'file',id,name,media_type,size_bytes,checksum_sha256,scan_status,created_at
FROM course_materials;
