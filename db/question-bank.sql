CREATE TABLE bank_questions (
  id TEXT PRIMARY KEY,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE bank_question_versions (
  question_id TEXT NOT NULL REFERENCES bank_questions(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version > 0),
  topic TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL,
  question_type TEXT NOT NULL CHECK(question_type IN ('single_choice','multi_choice','free_text')),
  points INTEGER NOT NULL CHECK(points > 0),
  answer_key_json TEXT NOT NULL,
  required INTEGER NOT NULL CHECK(required IN (0,1)),
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY(question_id,version)
);

CREATE TABLE assessment_bank_questions (
  snapshot_id TEXT PRIMARY KEY REFERENCES assessment_questions(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  question_version INTEGER NOT NULL,
  FOREIGN KEY(question_id,question_version) REFERENCES bank_question_versions(question_id,version) ON DELETE RESTRICT
);

-- Historical snapshots have no reliable shared identity. Keep them separate.
INSERT INTO bank_questions(id,created_by,created_at)
SELECT 'legacy-' || q.id,v.created_by,v.created_at
FROM assessment_questions q JOIN assessment_versions v ON v.assessment_id=q.assessment_id AND v.version=q.version;

INSERT INTO bank_question_versions(question_id,version,prompt,question_type,points,answer_key_json,required,created_by,created_at)
SELECT 'legacy-' || q.id,1,q.prompt,q.question_type,q.points,q.answer_key_json,q.required,v.created_by,v.created_at
FROM assessment_questions q JOIN assessment_versions v ON v.assessment_id=q.assessment_id AND v.version=q.version;

INSERT INTO assessment_bank_questions(snapshot_id,question_id,question_version)
SELECT id,'legacy-' || id,1 FROM assessment_questions;
