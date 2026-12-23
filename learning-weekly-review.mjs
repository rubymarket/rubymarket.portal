import { autoQuestionKindsSql, isCorrectAssessmentAnswer, questionOptions, validAssessmentAnswer } from "./assessment-score.mjs";
import { employeeKnowledge } from "./learning-knowledge.mjs";
import { prepareLearningMetric } from "./learning-metric-queries.mjs";
import { libraryAllowed, weeklyReviewMaterials } from "./library-api.mjs";
import { assignmentAudience } from "./cell-distribution.mjs";

const fail = (status,message) => Object.assign(new Error(message),{status});

export function selectWeeklyReview(db, employeeId, now, studied, mainCellId, minutes, kind, inAssignmentAudience = assignmentAudience(db)) {
  const quarterly = kind === "quarterly";
  const target = quarterly ? 30 : 5;
  const limit = Math.min(quarterly ? 30 : 10,minutes);
  const empty = reason => ({ questions:[],limit,kind,target,unavailable:reason });
  if (limit < 1) return empty("weekly_limit");
  if (!studied.size) return empty("no_study");
  const statePriority = { needsPractice:0, practicing:1, retained:2 };
  const compatibleVersions = db.prepare(`SELECT json_extract(distribution_json,'$.routeContentVersion') AS first
    FROM learning_cell_versions WHERE cell_id=? AND version=?`);
  const studiedVersions = new Map();
  for (const key of studied.keys()) {
    const separator = key.lastIndexOf("@");
    const cellId = key.slice(0,separator),version = Number(key.slice(separator+1));
    studiedVersions.set(cellId,Math.max(studiedVersions.get(cellId) ?? 0,version));
  }
  const hasStudied = goal=>{
    const latest = studiedVersions.get(goal.cellId);
    if (!latest) return false;
    if (latest===goal.cellVersion) return true;
    const first = compatibleVersions.get(goal.cellId,goal.cellVersion)?.first;
    return first!=null && latest>=first && latest<goal.cellVersion;
  };
  const studiedGoals = employeeKnowledge(db,employeeId,now).goals.filter(goal=>goal.cellId !== mainCellId &&
    hasStudied(goal) && inAssignmentAudience(goal.cellId,employeeId));
  if (!studiedGoals.length) return empty("no_study");
  const goals = studiedGoals.filter(goal=>quarterly || goal.nextCheckAt && goal.nextCheckAt<=now)
    .sort((a,b)=>(statePriority[a.state] ?? 3)-(statePriority[b.state] ?? 3) ||
      (a.nextCheckAt || "").localeCompare(b.nextCheckAt || ""));
  if (!goals.length) return empty("not_due");
  const lastUsed = new Map(prepareLearningMetric(db,`WITH seen AS (
    SELECT bank.question_id,a.submitted_at FROM assessment_attempts a JOIN assessment_answers ans ON ans.attempt_id=a.id
    JOIN assessment_bank_questions bank ON bank.snapshot_id=ans.question_id WHERE a.employee_id=? AND a.submitted_at<=?
    UNION ALL
    SELECT q.question_id,r.submitted_at FROM learning_weekly_packages p JOIN learning_weekly_reviews r ON r.package_id=p.id
    JOIN learning_weekly_review_questions q ON q.package_id=r.package_id WHERE p.employee_id=? AND r.submitted_at<=?
  ) SELECT question_id AS id,MAX(submitted_at) AS lastUsed FROM seen GROUP BY question_id`)
    .all(employeeId,now,employeeId,now).map(row=>[row.id,row.lastUsed]));
  const options = prepareLearningMetric(db,`SELECT q.question_id AS questionId,q.question_version AS version,m.*
    FROM learning_cell_goal_questions q JOIN library_items m ON (m.id=q.material_id OR EXISTS (
      SELECT 1 FROM learning_cell_goal_materials gm JOIN learning_cell_materials cm USING (cell_id,cell_version,item_id)
      WHERE gm.cell_id=q.cell_id AND gm.cell_version=q.cell_version AND gm.goal_id=q.goal_id AND gm.item_id=m.id AND cm.required=1
    ))
    JOIN bank_question_versions bank ON bank.question_id=q.question_id AND bank.version=q.question_version
    WHERE q.cell_id=? AND q.cell_version=? AND q.goal_id=? AND m.status='published'
    AND bank.question_type IN (${autoQuestionKindsSql})`);
  const questions = [];
  const seen = new Set();
  const pool = goals.map(goal=>({ goal, candidates:options.all(goal.cellId,goal.cellVersion,goal.goalId)
    .filter(option=>libraryAllowed(db,option,employeeId))
    .sort((a,b)=>(lastUsed.get(a.questionId) || "").localeCompare(lastUsed.get(b.questionId) || "") || a.questionId.localeCompare(b.questionId)) }));
  // Distinguish a shortage of eligible questions from a shortage of time.
  const selectionLimit = Math.max(target,limit);
  do {
    const start = questions.length;
    for (const { goal,candidates } of pool) {
      while (candidates.length && seen.has(candidates[0].questionId)) candidates.shift();
      const selected = candidates.shift();
      if (!selected) continue;
      seen.add(selected.questionId);
      questions.push({ cellId:goal.cellId,cellVersion:goal.cellVersion,goalId:goal.goalId,
        questionId:selected.questionId,version:selected.version });
      if (questions.length===selectionLimit) break;
    }
    if (questions.length===start) break;
  } while (quarterly && questions.length<selectionLimit);
  return { questions:questions.slice(0,limit),limit,kind,target,available:questions.length,goalCount:goals.length };
}

export function publishWeeklyReview(db, packageId, { questions,limit,kind }) {
  if (!questions.length) return;
  db.prepare("INSERT INTO learning_weekly_reviews(package_id,kind,question_limit) VALUES(?,?,?)").run(packageId,kind,limit);
  const insert = db.prepare(`INSERT INTO learning_weekly_review_questions
    (package_id,position,cell_id,cell_version,goal_id,question_id,question_version) VALUES(?,?,?,?,?,?,?)`);
  questions.forEach((q,i)=>insert.run(packageId,i+1,q.cellId,q.cellVersion,q.goalId,q.questionId,q.version));
}

function ownedReview(db, packageId, employeeId) {
  const review = db.prepare(`SELECT r.*,COALESCE(p.effective_until,p.week_until) AS week_until FROM learning_weekly_reviews r
    JOIN learning_weekly_packages p ON p.id=r.package_id WHERE r.package_id=? AND p.employee_id=?`).get(packageId,employeeId);
  if (!review) throw fail(404,"Проверка недоступна.");
  return review;
}

function reviewQuestions(db, packageId) {
  return db.prepare(`SELECT q.position,q.answer_json,q.correct,b.prompt,b.question_type,b.answer_key_json,link.explanation
    FROM learning_weekly_review_questions q
    JOIN bank_question_versions b ON b.question_id=q.question_id AND b.version=q.question_version
    JOIN learning_cell_goal_questions link ON link.cell_id=q.cell_id AND link.cell_version=q.cell_version
      AND link.goal_id=q.goal_id AND link.question_id=q.question_id AND link.question_version=q.question_version
    WHERE q.package_id=? ORDER BY q.position`).all(packageId);
}

function result(db, employeeId, review, questions) {
  const complete = Boolean(review.submitted_at);
  const materials = new Map(complete ? weeklyReviewMaterials(db,employeeId,review.package_id).map(item=>[item.position,{
    title:item.title,version:item.version,
    href:`/api/library/items/${encodeURIComponent(item.id)}/versions/${item.version}/open?reviewId=${encodeURIComponent(review.package_id)}`,
  }]) : []);
  return { kind:review.kind, completed:complete, submittedAt:review.submitted_at,
    questions:questions.map(row=>{
      const key = JSON.parse(row.answer_key_json);
      const material = materials.get(row.position);
      return { position:row.position, prompt:row.prompt, type:row.question_type, ...questionOptions(key),
        ...(complete && { answer:JSON.parse(row.answer_json),correct:Boolean(row.correct),explanation:row.explanation }),
        ...(material && { material }) };
    }) };
}

export async function handleWeeklyReview({ db,req,res,json,readJson,recheck,actor,packageId }) {
  const employeeId = actor.employee.id;
  if (req.method === "GET") {
    const review = ownedReview(db,packageId,employeeId);
    if (review.excluded_at) throw fail(409,"Проверка исключена из недельного пакета.");
    if (!review.submitted_at && review.week_until<=new Date().toISOString()) throw fail(409,"Срок этой проверки истёк.");
    return json(res,200,result(db,employeeId,review,reviewQuestions(db,packageId)));
  }
  if (req.method !== "POST") throw fail(404,"Действие недоступно.");
  const input = await readJson(req,8*1024);
  if (recheck()?.employee.id !== employeeId) throw fail(401,"Войдите в портал.");
  db.exec("BEGIN IMMEDIATE");
  try {
    const review = ownedReview(db,packageId,employeeId);
    const now = new Date().toISOString();
    if (review.excluded_at) throw fail(409,"Проверка исключена из недельного пакета.");
    if (review.submitted_at) {
      const saved = result(db,employeeId,review,reviewQuestions(db,packageId));
      db.exec("COMMIT");
      return json(res,200,saved);
    }
    if (review.week_until<=now) throw fail(409,"Срок этой проверки истёк.");
    const questions = reviewQuestions(db,packageId);
    if (!Array.isArray(input?.answers) || input.answers.length!==questions.length) throw fail(400,"Ответьте на все вопросы.");
    const save = db.prepare("UPDATE learning_weekly_review_questions SET answer_json=?,correct=? WHERE package_id=? AND position=?");
    for (const [index,row] of questions.entries()) {
      const key = JSON.parse(row.answer_key_json);
      const answer = input.answers[index];
      if (!validAssessmentAnswer(row.question_type,key,answer)) throw fail(400,`Ответьте на вопрос ${row.position}.`);
      save.run(JSON.stringify(answer),Number(isCorrectAssessmentAnswer(row.question_type,key,answer)),packageId,row.position);
    }
    db.prepare("UPDATE learning_weekly_reviews SET submitted_at=? WHERE package_id=?").run(now,packageId);
    const saved = result(db,employeeId,{ ...review,submitted_at:now },reviewQuestions(db,packageId));
    db.exec("COMMIT");
    return json(res,201,saved);
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}
