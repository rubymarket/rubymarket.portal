import { randomUUID } from "node:crypto";
import { autoQuestionKindsSql } from "./assessment-score.mjs";

const invalid = message => Object.assign(new Error(message), { status: 400 });
const versionNumber = value => Number.isSafeInteger(value) && value > 0;
const identifier = value => typeof value === "string" && value.length > 0 && value.length <= 180;

export function readCellGoals(db, cellId, version) {
  const goals = db.prepare(`SELECT goal_id AS id,title,importance,recheck,uses_goal_materials AS usesGoalMaterials FROM learning_cell_goals
    WHERE cell_id=? AND cell_version=? ORDER BY position`).all(cellId,version);
  const questions = db.prepare(`SELECT q.goal_id,q.question_id AS questionId,q.question_version AS version,q.explanation,
    q.material_id AS materialId,q.level,v.prompt,v.question_type AS questionType,v.answer_key_json AS answerKey
    FROM learning_cell_goal_questions q
    JOIN bank_question_versions v ON v.question_id=q.question_id AND v.version=q.question_version
    WHERE q.cell_id=? AND q.cell_version=? ORDER BY q.position`).all(cellId,version);
  const cases = db.prepare(`SELECT goal_id,task_id AS taskId,task_revision AS revision,snapshot_json
    FROM learning_cell_goal_cases WHERE cell_id=? AND cell_version=? ORDER BY position`).all(cellId,version);
  const byId = new Map(goals.map(goal => [goal.id,{ ...goal, recheck:Boolean(goal.recheck), materialIds:[], questions:[], cases:[] }]));
  for (const { goal_id, item_id } of db.prepare(`SELECT goal_id,item_id FROM learning_cell_goal_materials
    WHERE cell_id=? AND cell_version=? ORDER BY item_id`).all(cellId,version)) byId.get(goal_id).materialIds.push(item_id);
  for (const { goal_id, answerKey, ...question } of questions) {
    byId.get(goal_id).questions.push({ ...question, ...JSON.parse(answerKey) });
  }
  for (const { goal_id, snapshot_json, ...entry } of cases) {
    byId.get(goal_id).cases.push({ ...entry, ...JSON.parse(snapshot_json) });
  }
  return [...byId.values()];
}

export function cellGoalOptions(db) {
  return {
    questions: db.prepare(`SELECT question_id AS id,version,prompt FROM bank_question_versions
      WHERE question_type IN (${autoQuestionKindsSql}) AND NOT EXISTS (
        SELECT 1 FROM bank_questions b WHERE b.id=bank_question_versions.question_id AND b.workspace_cell_id IS NOT NULL
      ) ORDER BY prompt,version DESC,question_id`).all(),
    cases: db.prepare(`SELECT id,revision,title,delivery_mode AS deliveryMode FROM practical_tasks
      WHERE status='published' ORDER BY delivery_mode='weekly' DESC,title,id`).all(),
  };
}

export function validateCellGoals(db, input, previous, materials, proposedQuestions = new Map()) {
  if (!Array.isArray(input) || input.length > 30) throw invalid("Можно добавить до 30 учебных целей.");
  const previousIds = new Set(previous.map(goal => goal.id));
  const previousCases = new Map(previous.flatMap(goal => goal.cases.map(entry => [
    JSON.stringify([entry.taskId,entry.revision]), entry,
  ])));
  const materialIds = new Set(materials.map(item => item.itemId));
  const goals = new Set();
  const questions = new Set();
  const findQuestion = db.prepare(`SELECT 1 FROM bank_question_versions v JOIN bank_questions b ON b.id=v.question_id
    WHERE question_id=? AND version=? AND b.workspace_cell_id IS NULL AND question_type IN (${autoQuestionKindsSql})`);
  const findCase = db.prepare(`SELECT title,instructions,org_unit_id AS orgUnitId,photo_required AS photoRequired,
    delivery_mode AS deliveryMode,estimated_minutes AS estimatedMinutes,success_criteria AS successCriteria,reward_points AS rewardPoints
    FROM practical_tasks WHERE id=? AND revision=? AND status='published'`);

  return input.map(goal => {
    const title = typeof goal?.title === "string" ? goal.title.trim() : "";
    const importance = goal?.importance;
    if (goal?.recheck !== undefined && typeof goal.recheck !== "boolean") throw invalid("Проверьте отметку о повторной проверке цели.");
    if (!title || title.length > 240 || !["ordinary","critical"].includes(importance)) {
      throw invalid("Проверьте формулировку и значимость учебной цели.");
    }
    const id = goal.id == null || goal.id === "" ? randomUUID() : goal.id;
    if ((goal.id != null && goal.id !== "" && !previousIds.has(id)) || goals.has(id)) throw invalid("Учебная цель указана повторно или отсутствует в этой ячейке.");
    goals.add(id);
    if (!Array.isArray(goal.questions) || goal.questions.length > 30 || !Array.isArray(goal.cases) || goal.cases.length > 20) {
      throw invalid("На одну учебную цель можно добавить до 30 вопросов и 20 кейсов.");
    }
    const linkedQuestions = goal.questions.map(question => {
      const { questionId, version } = question ?? {};
      const materialId = question?.materialId || null;
      const explanation = typeof question?.explanation === "string" ? question.explanation.trim() : "";
      if (!identifier(questionId) || !versionNumber(version) ||
          !(proposedQuestions.get(questionId) === version || findQuestion.get(questionId,version))) {
        throw invalid("Выберите версию вопроса из банка.");
      }
      if (questions.has(questionId)) throw invalid("Один вопрос можно связать только с одной целью в версии ячейки.");
      if (explanation.length > 2000 || materialId && !materialIds.has(materialId)) {
        throw invalid("Проверьте пояснение и ссылку на материал ячейки.");
      }
      questions.add(questionId);
      return { questionId,version,explanation,materialId };
    });
    const cases = new Set();
    const linkedCases = goal.cases.map(entry => {
      const { taskId,revision } = entry ?? {};
      if (!identifier(taskId) || !versionNumber(revision) || cases.has(taskId)) {
        throw invalid("Выберите разные опубликованные кейсы для учебной цели.");
      }
      const snapshot = previousCases.get(JSON.stringify([taskId,revision])) || findCase.get(taskId,revision);
      if (!snapshot) throw invalid("Кейс изменился или недоступен. Обновите редактор и выберите актуальную версию.");
      const { title,instructions,orgUnitId,photoRequired,deliveryMode,estimatedMinutes,successCriteria,rewardPoints } = snapshot;
      cases.add(taskId);
      return { taskId,revision,title,instructions,orgUnitId,photoRequired,deliveryMode,estimatedMinutes,successCriteria,rewardPoints };
    });
    return { id,title,importance,recheck:goal.recheck ?? previous.find(entry => entry.id === id)?.recheck ?? false,questions:linkedQuestions,cases:linkedCases };
  });
}

export function saveCellGoals(db, cellId, version, goals) {
  db.prepare("DELETE FROM learning_cell_goals WHERE cell_id=? AND cell_version=?").run(cellId,version);
  const addGoal = db.prepare(`INSERT INTO learning_cell_goals
    (cell_id,cell_version,goal_id,position,title,importance,recheck,uses_goal_materials) VALUES (?,?,?,?,?,?,?,?)`);
  const addMaterial = db.prepare("INSERT INTO learning_cell_goal_materials VALUES (?,?,?,?)");
  const addQuestion = db.prepare(`INSERT INTO learning_cell_goal_questions
    (cell_id,cell_version,goal_id,position,question_id,question_version,explanation,material_id,level) VALUES (?,?,?,?,?,?,?,?,?)`);
  const addCase = db.prepare("INSERT INTO learning_cell_goal_cases VALUES (?,?,?,?,?,?,?)");
  goals.forEach((goal,index) => {
    addGoal.run(cellId,version,goal.id,index,goal.title,goal.importance,Number(goal.recheck),Number(Boolean(goal.usesGoalMaterials)));
    goal.materialIds?.forEach(itemId => addMaterial.run(cellId,version,goal.id,itemId));
    goal.questions.forEach((question,position) => addQuestion.run(cellId,version,goal.id,position,
      question.questionId,question.version,question.explanation,question.materialId,question.level ?? null));
    goal.cases.forEach(({ taskId,revision,...snapshot },position) => addCase.run(cellId,version,goal.id,position,taskId,revision,JSON.stringify(snapshot)));
  });
}
