const queriesByConnection = new WeakMap();

export function prepareLearningMetric(db, sql) {
  let queries = queriesByConnection.get(db);
  if (!queries) {
    queries = new Map();
    queriesByConnection.set(db, queries);
  }
  let statement = queries.get(sql);
  if (!statement) {
    statement = db.prepare(sql);
    queries.set(sql, statement);
  }
  return statement;
}

