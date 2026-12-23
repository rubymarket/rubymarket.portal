ALTER TABLE learning_weekly_reviews ADD COLUMN kind TEXT NOT NULL DEFAULT 'interval' CHECK(kind IN ('interval','quarterly'));
ALTER TABLE learning_weekly_reviews ADD COLUMN question_limit INTEGER CHECK(question_limit BETWEEN 1 AND 30);

CREATE TABLE learning_weekly_review_questions_extended (
  package_id TEXT NOT NULL REFERENCES learning_weekly_reviews(package_id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 30),
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  goal_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  question_version INTEGER NOT NULL,
  answer_json TEXT CHECK(answer_json IS NULL OR json_valid(answer_json)),
  correct INTEGER CHECK(correct IN (0,1)),
  PRIMARY KEY(package_id,position),
  UNIQUE(package_id,question_id),
  FOREIGN KEY(cell_id,cell_version,goal_id) REFERENCES learning_cell_goals(cell_id,cell_version,goal_id) ON DELETE RESTRICT,
  FOREIGN KEY(question_id,question_version) REFERENCES bank_question_versions(question_id,version) ON DELETE RESTRICT
) STRICT;

INSERT INTO learning_weekly_review_questions_extended SELECT * FROM learning_weekly_review_questions;
DROP TABLE learning_weekly_review_questions;
ALTER TABLE learning_weekly_review_questions_extended RENAME TO learning_weekly_review_questions;
