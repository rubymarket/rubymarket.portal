CREATE TABLE employee_preferences (
  employee_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE RESTRICT,
  avatar_id TEXT NOT NULL CHECK (avatar_id IN ('ruby','star','leaf','spark','sun','book')),
  updated_at TEXT NOT NULL
);

CREATE TABLE portal_news (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  org_unit_id TEXT REFERENCES org_units(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('draft','published','archived')),
  author_employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT
);

CREATE INDEX portal_news_feed ON portal_news(status,published_at DESC);
