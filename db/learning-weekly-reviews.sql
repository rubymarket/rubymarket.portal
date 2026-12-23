CREATE TABLE learning_weekly_reviews (
  package_id TEXT PRIMARY KEY REFERENCES learning_weekly_packages(id) ON DELETE RESTRICT,
  submitted_at TEXT,
  excluded_at TEXT,
  excluded_by TEXT REFERENCES employees(id) ON DELETE RESTRICT,
  exclusion_reason TEXT
) STRICT;

CREATE TABLE learning_weekly_review_questions (
  package_id TEXT NOT NULL REFERENCES learning_weekly_reviews(package_id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 10),
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  goal_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  question_version INTEGER NOT NULL,
  answer_json TEXT CHECK(answer_json IS NULL OR json_valid(answer_json)),
  correct INTEGER CHECK(correct IN (0,1)),
  PRIMARY KEY(package_id,position),
  UNIQUE(package_id,cell_id,goal_id),
  FOREIGN KEY(cell_id,cell_version,goal_id) REFERENCES learning_cell_goals(cell_id,cell_version,goal_id) ON DELETE RESTRICT,
  FOREIGN KEY(question_id,question_version) REFERENCES bank_question_versions(question_id,version) ON DELETE RESTRICT
) STRICT;
