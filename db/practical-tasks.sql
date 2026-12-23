CREATE TABLE practical_tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  instructions TEXT NOT NULL,
  org_unit_id TEXT REFERENCES org_units(id),
  due_at TEXT,
  photo_required INTEGER NOT NULL CHECK(photo_required IN (0,1)),
  reward_points INTEGER NOT NULL CHECK(reward_points BETWEEN 0 AND 100000),
  status TEXT NOT NULL CHECK(status IN ('draft','published','archived')),
  revision INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES employees(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE practical_task_assignments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES practical_tasks(id),
  employee_id TEXT NOT NULL REFERENCES employees(id),
  assigned_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('assigned','submitted','returned','approved')),
  current_submission_id TEXT REFERENCES practical_task_submissions(id),
  awarded_points INTEGER NOT NULL DEFAULT 0 CHECK(awarded_points>=0),
  UNIQUE(task_id,employee_id)
);

CREATE TABLE practical_task_submissions (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES practical_task_assignments(id),
  request_key TEXT NOT NULL,
  request_sha256 TEXT NOT NULL,
  answer TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  review_status TEXT CHECK(review_status IN ('returned','approved')),
  reviewer_id TEXT REFERENCES employees(id),
  reviewed_at TEXT,
  review_note TEXT,
  UNIQUE(assignment_id,request_key)
);

CREATE TABLE practical_task_photos (
  submission_id TEXT PRIMARY KEY REFERENCES practical_task_submissions(id),
  filename TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK(media_type IN ('image/jpeg','image/png','image/webp')),
  bytes BLOB NOT NULL CHECK(length(bytes) BETWEEN 1 AND 5242880)
);

CREATE INDEX practical_assignments_by_employee ON practical_task_assignments(employee_id,status,assigned_at);
CREATE INDEX practical_assignments_by_status ON practical_task_assignments(status,assigned_at);
