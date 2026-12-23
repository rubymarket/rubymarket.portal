CREATE TABLE motivation_competitions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL CHECK(format IN ('employee','store','team')),
  metric TEXT NOT NULL CHECK(metric IN ('earned_points','course_completions','test_passes')),
  scope_org_id TEXT REFERENCES org_units(id) ON DELETE RESTRICT,
  course_id TEXT REFERENCES courses(id) ON DELETE RESTRICT,
  rule_id TEXT REFERENCES motivation_rules(id) ON DELETE RESTRICT,
  show_names INTEGER NOT NULL DEFAULT 0 CHECK(show_names IN (0,1)),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','finished','cancelled')),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  published_at TEXT,
  closed_at TEXT,
  cancellation_reason TEXT
);

CREATE TABLE competition_entrants (
  competition_id TEXT NOT NULL REFERENCES motivation_competitions(id) ON DELETE RESTRICT,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  public_name TEXT NOT NULL,
  PRIMARY KEY(competition_id,id)
);

CREATE TABLE competition_members (
  competition_id TEXT NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  entrant_id TEXT NOT NULL,
  PRIMARY KEY(competition_id,employee_id),
  FOREIGN KEY(competition_id,entrant_id) REFERENCES competition_entrants(competition_id,id) ON DELETE RESTRICT
);

CREATE TABLE competition_results (
  competition_id TEXT NOT NULL,
  entrant_id TEXT NOT NULL,
  score INTEGER NOT NULL CHECK(score >= 0),
  place INTEGER CHECK(place > 0),
  PRIMARY KEY(competition_id,entrant_id),
  FOREIGN KEY(competition_id,entrant_id) REFERENCES competition_entrants(competition_id,id) ON DELETE RESTRICT
);

CREATE INDEX ix_competition_schedule ON motivation_competitions(status,ends_at,id);
CREATE INDEX ix_competition_member_employee ON competition_members(employee_id,competition_id);
CREATE INDEX ix_competition_members_entrant ON competition_members(competition_id,entrant_id);
CREATE INDEX ix_motivation_event_employee_signal ON motivation_events(employee_id,event_type,recorded_at);
