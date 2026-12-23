import { employeeKnowledge } from "./learning-knowledge.mjs";
import { employeeDiscipline, learningWeek } from "./learning-weekly-metrics.mjs";

export function runLearningIndexSnapshots(db,{
  now=new Date().toISOString(),batchSize=40,budgetMs=40,onError=()=>{},
} = {}) {
  const week = learningWeek(now);
  const employeeQuery = db.prepare(`SELECT e.id FROM employees e WHERE e.employment_status='active'
    AND NOT EXISTS (SELECT 1 FROM learning_index_snapshots s WHERE s.employee_id=e.id AND s.week_start=?)
    ORDER BY e.id LIMIT ?`);
  const employees = employeeQuery.all(week.localStart,batchSize);
  if (!employees.length) return 0;

  const insert = db.prepare(`INSERT INTO learning_index_snapshots
    (employee_id,week_start,captured_at,knowledge_json,discipline_json) VALUES(?,?,?,?,?)
    ON CONFLICT(employee_id,week_start) DO NOTHING`);
  const active = db.prepare("SELECT 1 FROM employees WHERE id=? AND employment_status='active'");
  const started = performance.now();
  let captured = 0;
  const failures = [];
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const {id} of employees) {
      if (!active.get(id)) continue;
      try {
        const {formulaVersion,total,counts,value} = employeeKnowledge(db,id,now);
        const discipline = employeeDiscipline(db,id,week);
        captured += Number(insert.run(id,week.localStart,now,JSON.stringify({formulaVersion,total,counts,value}),
          JSON.stringify(discipline)).changes);
      } catch (error) { failures.push([id,error]); }
      if (performance.now()-started>=budgetMs) break;
    }
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  for (const [id,error] of failures) onError(id,error);
  return captured;
}

export function employeeLearningIndexHistory(db,employeeId,now=new Date().toISOString(),limit=12) {
  return db.prepare(`SELECT week_start AS weekStart,captured_at AS capturedAt,knowledge_json,discipline_json
    FROM learning_index_snapshots WHERE employee_id=? AND week_start<=? AND captured_at<=?
    ORDER BY week_start DESC LIMIT ?`).all(employeeId,learningWeek(now).localStart,now,limit)
    .map(({weekStart,capturedAt,knowledge_json,discipline_json})=>({weekStart,capturedAt,
      knowledge:JSON.parse(knowledge_json),discipline:JSON.parse(discipline_json)}));
}
