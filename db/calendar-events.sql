CREATE TABLE calendar_holidays (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  event_on TEXT NOT NULL,
  annual INTEGER NOT NULL CHECK(annual IN (0,1)),
  notify INTEGER NOT NULL CHECK(notify IN (0,1)),
  org_unit_id TEXT REFERENCES org_units(id),
  status TEXT NOT NULL CHECK(status IN ('draft','published','archived')),
  revision INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES employees(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX calendar_holidays_status_date ON calendar_holidays(status,event_on);

CREATE TABLE calendar_holiday_deliveries (
  event_id TEXT NOT NULL REFERENCES calendar_holidays(id),
  event_on TEXT NOT NULL,
  delivered_at TEXT NOT NULL,
  PRIMARY KEY(event_id,event_on)
);

CREATE TABLE calendar_birthday_runs (
  day TEXT PRIMARY KEY,
  recorded_at TEXT NOT NULL
);

CREATE TABLE calendar_birthdays (
  day TEXT NOT NULL REFERENCES calendar_birthday_runs(day),
  employee_id TEXT NOT NULL REFERENCES employees(id),
  shared INTEGER NOT NULL CHECK(shared IN (0,1)),
  PRIMARY KEY(day,employee_id)
);
