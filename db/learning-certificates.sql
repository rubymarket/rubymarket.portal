CREATE TABLE learning_certificate_policies (
  course_id TEXT NOT NULL,
  course_version INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (course_id, course_version),
  FOREIGN KEY (course_id, course_version) REFERENCES course_versions(course_id,version) ON DELETE RESTRICT
);

CREATE TABLE learning_certificates (
  serial TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE RESTRICT,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  employee_name TEXT NOT NULL,
  course_title TEXT NOT NULL,
  course_type TEXT NOT NULL,
  course_version INTEGER NOT NULL,
  completed_at TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  policy_revision INTEGER,
  revoked_at TEXT,
  revocation_kind TEXT CHECK (revocation_kind IN ('manual','learning_result')),
  CHECK ((revoked_at IS NULL) = (revocation_kind IS NULL))
);
CREATE UNIQUE INDEX ux_active_learning_certificate ON learning_certificates(assignment_id) WHERE revoked_at IS NULL;
CREATE INDEX ix_learning_certificate_assignment_history ON learning_certificates(assignment_id,issued_at DESC);
CREATE INDEX ix_learning_certificate_owner ON learning_certificates(employee_id,issued_at DESC,serial);
CREATE INDEX ix_assignment_certificate_results ON learning_assignments(course_id,course_version,status) WHERE parent_assignment_id IS NULL;
