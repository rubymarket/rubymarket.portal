CREATE TABLE learning_cell_goals (
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  goal_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position >= 0),
  title TEXT NOT NULL,
  importance TEXT NOT NULL CHECK(importance IN ('ordinary','critical')),
  PRIMARY KEY(cell_id,cell_version,goal_id),
  UNIQUE(cell_id,cell_version,position),
  FOREIGN KEY(cell_id,cell_version) REFERENCES learning_cell_versions(cell_id,version) ON DELETE CASCADE
) STRICT;

CREATE TABLE learning_cell_goal_questions (
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  goal_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position >= 0),
  question_id TEXT NOT NULL,
  question_version INTEGER NOT NULL,
  explanation TEXT NOT NULL,
  material_id TEXT,
  PRIMARY KEY(cell_id,cell_version,goal_id,position),
  UNIQUE(cell_id,cell_version,question_id),
  FOREIGN KEY(cell_id,cell_version,goal_id) REFERENCES learning_cell_goals(cell_id,cell_version,goal_id) ON DELETE CASCADE,
  FOREIGN KEY(question_id,question_version) REFERENCES bank_question_versions(question_id,version) ON DELETE RESTRICT
) STRICT;

CREATE TABLE learning_cell_goal_cases (
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  goal_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position >= 0),
  task_id TEXT NOT NULL REFERENCES practical_tasks(id) ON DELETE RESTRICT,
  task_revision INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
  PRIMARY KEY(cell_id,cell_version,goal_id,position),
  UNIQUE(cell_id,cell_version,goal_id,task_id),
  FOREIGN KEY(cell_id,cell_version,goal_id) REFERENCES learning_cell_goals(cell_id,cell_version,goal_id) ON DELETE CASCADE
) STRICT;
