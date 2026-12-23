import { randomUUID } from "node:crypto";
import { autoQuestionKindsSql } from "./assessment-score.mjs";
import { assignmentAudience } from "./cell-distribution.mjs";

const fail = (status, message) => Object.assign(new Error(message), { status });
const courseIdFor = (cell, mode) => `cell-launch-${mode}-${cell.id}-${cell.version}`;
const testIdFor = cell => `cell-launch-test-${cell.id}-${cell.version}`;

const cellAssessmentQuestions = `SELECT q.question_id,q.question_version,v.prompt,v.question_type,v.points,v.answer_key_json,v.required
  FROM learning_cell_goal_questions q
  JOIN learning_cell_goals g USING (cell_id,cell_version,goal_id)
  JOIN bank_question_versions v ON v.question_id=q.question_id AND v.version=q.question_version
  WHERE q.cell_id=? AND q.cell_version=? AND v.question_type IN (${autoQuestionKindsSql})
  ORDER BY g.position,q.position`;

function ensureCellAssessment(db, cell, actorId, now) {
  const id = testIdFor(cell);
  if (db.prepare("SELECT 1 FROM assessments WHERE id=?").get(id)) return id;
  const questions = db.prepare(cellAssessmentQuestions).all(cell.id, cell.version);
  if (!questions.length) return null;
  db.prepare(`INSERT INTO assessments(id,status,created_by,created_at,updated_at)
    VALUES(?,'published',?,?,?)`).run(id, actorId, now, now);
  db.prepare(`INSERT INTO assessment_versions(assessment_id,version,title,published_at,created_by,created_at)
    VALUES(?,1,'Тест по ячейке',?,?,?)`).run(id, now, actorId, now);
  const insert = db.prepare(`INSERT INTO assessment_questions
    (id,assessment_id,version,ordinal,prompt,question_type,points,answer_key_json,required) VALUES(?,?,1,?,?,?,?,?,?)`);
  const pin = db.prepare("INSERT INTO assessment_bank_questions(snapshot_id,question_id,question_version) VALUES(?,?,?)");
  for (const [index, question] of questions.entries()) {
    const snapshot = randomUUID();
    insert.run(snapshot, id, index + 1, question.prompt, question.question_type, question.points, question.answer_key_json,question.required);
    pin.run(snapshot, question.question_id, question.question_version);
  }
  return id;
}

function ensureCellRoute(db, cell, mode, actorId, now) {
  const id = courseIdFor(cell, mode);
  if (db.prepare("SELECT 1 FROM courses WHERE id=?").get(id)) return id;
  const test = ensureCellAssessment(db, cell, actorId, now);
  if (!test && mode==="library") throw fail(409,"В ячейке нет вопросов для теста.");
  const materials = mode==="urgent" ? db.prepare(`SELECT item_id,item_version,required FROM learning_cell_materials
    WHERE cell_id=? AND cell_version=? ORDER BY position`).all(cell.id, cell.version) : [];
  const requireAll = !test && !materials.some(material => material.required);

  db.prepare(`INSERT INTO courses(id,course_type,status,created_by,created_at,updated_at)
    VALUES(?,'route','published',?,?,?)`).run(id, actorId, now, now);
  db.prepare(`INSERT INTO course_versions(course_id,version,title,description,metadata_json,published_at,created_by,created_at)
    VALUES(?,1,?,?,?,?,?,?)`).run(id, cell.title, cell.description, JSON.stringify({cellLaunch:mode}), now, actorId, now);
  const addStep = db.prepare(`INSERT INTO learning_routes(course_id,course_version,step_number,step_type,target_id,target_version,required)
    VALUES(?,1,?,?,?,?,?)`);
  const materialPin = db.prepare("INSERT INTO library_route_steps VALUES (?,1,?,?,?)");
  const cellPin = db.prepare("INSERT INTO learning_route_cell_steps VALUES (?,1,?,1,?,?,?)");
  for (const [index, material] of materials.entries()) {
    const step = index + 1;
    addStep.run(id, step, "material", material.item_id, material.item_version, Number(requireAll || material.required));
    materialPin.run(id, step, material.item_id, material.item_version);
    cellPin.run(id, step, cell.id, cell.version, 1);
  }
  if (test) {
    const step = materials.length + 1;
    addStep.run(id, step, "assessment", test, 1, 1);
    // This pin supplies goal evidence for the library test without a material step.
    if (!materials.length) cellPin.run(id, step, cell.id, cell.version, 0);
  }
  return id;
}

// The cell publication transaction already holds the write lock.
export function assignUrgentCell(db, cell, actorId, now, {canStartLearning,createAssignmentTree}) {
  const route = ensureCellRoute(db, cell, "urgent", actorId, now);
  const inAudience = assignmentAudience(db);
  const employees = db.prepare("SELECT id FROM employees WHERE employment_status='active' ORDER BY id").all();
  let assigned = 0;
  for (const {id} of employees) {
    if (!inAudience(cell.id,id) || !canStartLearning(db,id,route,1)) continue;
    createAssignmentTree(db,id,route,1,"manual",null,actorId,null,route,new Set(),now);
    assigned++;
  }
  if (!assigned) throw fail(409,"Срочное назначение невозможно. Проверьте аудиторию назначения и доступ к материалам.");
  return assigned;
}

export function startLibraryCellTest(db, cell, employeeId, now, createAssignmentTree) {
  const cycle = db.prepare(`SELECT occurred_at FROM audit_log WHERE object_type='employee' AND object_id=?
    AND action='employee.roster_returned' AND json_extract(after_json,'$.mode')='restart'
    ORDER BY occurred_at DESC LIMIT 1`).get(employeeId)?.occurred_at ?? "";
  const existing = db.prepare(`SELECT id,self_started FROM learning_assignments WHERE employee_id=? AND course_id IN (?,?)
    AND status<>'cancelled' AND assigned_at>=? ORDER BY self_started,assigned_at DESC LIMIT 1`)
    .get(employeeId,courseIdFor(cell,"urgent"),courseIdFor(cell,"library"),cycle);
  if (existing) return {assignmentId:existing.id,created:false,selfStarted:Boolean(existing.self_started)};
  const route = ensureCellRoute(db,cell,"library",cell.authorId,now);
  return {assignmentId:createAssignmentTree(db,employeeId,route,1,"manual",null,null,null,null,new Set(),now,{selfStarted:true}),
    created:true,selfStarted:true};
}
