CREATE TABLE assessment_questions_new (
  id TEXT PRIMARY KEY,
  assessment_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  ordinal INTEGER NOT NULL,
  prompt TEXT NOT NULL,
  question_type TEXT NOT NULL CHECK (question_type IN ('single_choice','multi_choice','free_text','sequence','matching')),
  points INTEGER NOT NULL DEFAULT 1 CHECK (points > 0),
  answer_key_json TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0,1)),
  UNIQUE (assessment_id, version, ordinal),
  FOREIGN KEY (assessment_id, version) REFERENCES assessment_versions(assessment_id, version) ON DELETE CASCADE
);

INSERT INTO assessment_questions_new SELECT id,assessment_id,version,ordinal,prompt,question_type,points,answer_key_json,required
FROM assessment_questions;
DROP TABLE assessment_questions;
ALTER TABLE assessment_questions_new RENAME TO assessment_questions;

CREATE TABLE bank_question_versions_new (
  question_id TEXT NOT NULL REFERENCES bank_questions(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version > 0),
  topic TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL,
  question_type TEXT NOT NULL CHECK(question_type IN ('single_choice','multi_choice','free_text','sequence','matching')),
  points INTEGER NOT NULL CHECK(points > 0),
  answer_key_json TEXT NOT NULL,
  required INTEGER NOT NULL CHECK(required IN (0,1)),
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY(question_id,version)
);

INSERT INTO bank_question_versions_new
SELECT question_id,version,topic,prompt,question_type,points,answer_key_json,required,created_by,created_at FROM bank_question_versions;
DROP TABLE bank_question_versions;
ALTER TABLE bank_question_versions_new RENAME TO bank_question_versions;
