ALTER TABLE registry_import_runs ADD COLUMN changes_available INTEGER NOT NULL DEFAULT 0 CHECK(changes_available IN (0,1));

CREATE TABLE registry_import_changes (
  run_id TEXT NOT NULL REFERENCES registry_import_runs(id) ON DELETE RESTRICT,
  employee_number TEXT NOT NULL,
  full_name TEXT NOT NULL,
  change_type TEXT NOT NULL CHECK(change_type IN ('added','updated','reactivated','deactivated')),
  fields_json TEXT NOT NULL,
  PRIMARY KEY(run_id,employee_number)
);
