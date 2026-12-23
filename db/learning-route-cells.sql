CREATE TABLE learning_route_cell_steps (
  course_id TEXT NOT NULL,
  course_version INTEGER NOT NULL,
  step_number INTEGER NOT NULL,
  first_step INTEGER NOT NULL CHECK(first_step > 0 AND first_step <= step_number),
  cell_id TEXT NOT NULL,
  cell_version INTEGER NOT NULL,
  required INTEGER NOT NULL CHECK(required IN (0,1)),
  PRIMARY KEY(course_id,course_version,step_number),
  FOREIGN KEY(course_id,course_version,step_number)
    REFERENCES learning_routes(course_id,course_version,step_number) ON DELETE CASCADE,
  FOREIGN KEY(cell_id,cell_version) REFERENCES learning_cell_versions(cell_id,version) ON DELETE RESTRICT
) STRICT;
