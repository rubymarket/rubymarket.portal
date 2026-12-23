CREATE TABLE birthday_greetings (
  occurrence_on TEXT NOT NULL,
  sender_employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  recipient_employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (occurrence_on,sender_employee_id,recipient_employee_id),
  CHECK (sender_employee_id<>recipient_employee_id)
);
