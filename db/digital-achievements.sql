CREATE TABLE digital_achievements (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('badge','sticker','title','avatar')),
  current_version INTEGER NOT NULL CHECK (current_version>0),
  revision INTEGER NOT NULL CHECK (revision>0),
  active INTEGER NOT NULL CHECK (active IN (0,1)),
  created_at TEXT NOT NULL
);
CREATE TABLE digital_achievement_versions (
  achievement_id TEXT NOT NULL REFERENCES digital_achievements(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  symbol TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (achievement_id,version)
);
CREATE TABLE motivation_rule_achievements (
  rule_id TEXT NOT NULL,
  rule_version INTEGER NOT NULL,
  achievement_id TEXT NOT NULL,
  achievement_version INTEGER NOT NULL,
  PRIMARY KEY (rule_id,rule_version),
  FOREIGN KEY (rule_id,rule_version) REFERENCES motivation_rule_versions(rule_id,version) ON DELETE RESTRICT,
  FOREIGN KEY (achievement_id,achievement_version) REFERENCES digital_achievement_versions(achievement_id,version) ON DELETE RESTRICT
);
CREATE TABLE employee_achievements (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  achievement_id TEXT NOT NULL,
  achievement_version INTEGER NOT NULL,
  event_id TEXT NOT NULL REFERENCES motivation_events(id) ON DELETE RESTRICT,
  rule_id TEXT NOT NULL,
  rule_version INTEGER NOT NULL,
  calendar_month TEXT NOT NULL,
  earned_at TEXT NOT NULL,
  UNIQUE (employee_id,achievement_id),
  UNIQUE (employee_id,id),
  FOREIGN KEY (rule_id,rule_version) REFERENCES motivation_rule_achievements(rule_id,rule_version) ON DELETE RESTRICT,
  FOREIGN KEY (achievement_id,achievement_version) REFERENCES digital_achievement_versions(achievement_id,version) ON DELETE RESTRICT
);
CREATE INDEX ix_earned_achievements_rule ON employee_achievements(rule_id,employee_id,calendar_month);
CREATE INDEX ix_earned_achievements_event ON employee_achievements(event_id);
CREATE TABLE employee_achievement_preferences (
  employee_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE RESTRICT,
  avatar_award_id TEXT,
  title_award_id TEXT,
  FOREIGN KEY (employee_id,avatar_award_id) REFERENCES employee_achievements(employee_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (employee_id,title_award_id) REFERENCES employee_achievements(employee_id,id) ON DELETE RESTRICT
);
