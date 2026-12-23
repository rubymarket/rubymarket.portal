import { randomUUID } from "node:crypto";
import { autoQuestionTypes } from "./assessment-score.mjs";
import { readCellGoals, saveCellGoals, validateCellGoals } from "./learning-cell-goals.mjs";
import { serializeQuestionKey, storeQuestionVersion, validateQuestions } from "./question-bank.mjs";

export const goalLevels = ["L1", "L2", "L3"];
const invalid = message => Object.assign(new Error(message), { status:400 });
const normalized = value => value.normalize("NFKC").trim().toLocaleLowerCase("ru").replace(/\s+/g," ");

export function readGoalWorkspace(db, version, goals = readCellGoals(db,version.cell_id,version.version)) {
  const workspace = JSON.parse(version.goal_workspace_json || "null");
  if (workspace?.goals) return workspace.goals;
  return [
    ...goals.map(goal => ({
      id:goal.id, title:goal.title, archived:false,
      materialIds:goal.usesGoalMaterials ? goal.materialIds : [...new Set(goal.questions.map(question=>question.materialId).filter(Boolean))],
      questions:[...goal.questions.map(question=>({
        ...question, id:question.questionId, level:question.level ?? "L1", archived:false,
      })), ...(workspace?.archivedQuestions?.[goal.id] || [])],
      cases:goal.cases,
    })),
    ...(workspace?.archivedGoals || []),
  ];
}

export function goalWorkspaceHistory(db, cellId) {
  const goalIds = new Set(), questionIds = new Set();
  const history = db.prepare(`WITH answered_questions AS (
    SELECT DISTINCT link.question_id FROM learning_cell_goal_questions link
    WHERE link.cell_id=:cellId AND (
      EXISTS (SELECT 1 FROM learning_weekly_review_questions review WHERE review.question_id=link.question_id
        AND review.answer_json IS NOT NULL AND review.answer_json<>'null')
      OR EXISTS (SELECT 1 FROM assessment_bank_questions bank JOIN assessment_answers answer ON answer.question_id=bank.snapshot_id
        WHERE bank.question_id=link.question_id AND answer.answer_json<>'null')
    )
  ), goal_materials AS (
    SELECT cell_version,goal_id,item_id FROM learning_cell_goal_materials WHERE cell_id=:cellId
    UNION
    SELECT cell_version,goal_id,material_id FROM learning_cell_goal_questions WHERE cell_id=:cellId AND material_id IS NOT NULL
  )
  SELECT 'question' AS kind,question_id AS id FROM answered_questions
  UNION
  SELECT 'goal',goal_id FROM learning_goal_assessment_evidence WHERE cell_id=:cellId
  UNION
  SELECT 'goal',link.goal_id FROM learning_cell_goal_questions link JOIN answered_questions USING (question_id) WHERE link.cell_id=:cellId
  UNION
  SELECT 'goal',goal_id FROM learning_weekly_review_questions WHERE cell_id=:cellId AND answer_json IS NOT NULL AND answer_json<>'null'
  UNION
  SELECT 'goal', link.goal_id FROM goal_materials link
  WHERE EXISTS (SELECT 1 FROM learning_cell_material_study study WHERE study.cell_id=:cellId
    AND study.cell_version=link.cell_version AND study.item_id=link.item_id AND study.completed_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM learning_cell_materials material JOIN learning_cell_study_events study USING (cell_id,cell_version)
      WHERE material.cell_id=:cellId AND material.cell_version=link.cell_version AND material.item_id=link.item_id AND material.required=1)
  UNION
  SELECT 'goal',link.goal_id FROM learning_cell_goal_cases link
  JOIN learning_weekly_cases wc USING (cell_id,cell_version)
  JOIN practical_task_assignments assignment ON assignment.id=wc.assignment_id AND assignment.task_id=link.task_id
  JOIN practical_task_submissions submission ON submission.assignment_id=assignment.id AND submission.review_status='approved'
  WHERE link.cell_id=:cellId AND link.task_revision=wc.task_revision`).all({cellId});
  for (const {kind,id} of history) (kind==="goal" ? goalIds : questionIds).add(id);
  return {goalIds,questionIds};
}

function goalHasHistory(goal,{goalIds,questionIds}) {
  return goalIds.has(goal.id) || goal.questions.some(question=>questionIds.has(question.id));
}

export function withGoalWorkspaceHistory(goals,history) {
  return goals.map(goal=>({ ...goal,hasHistory:goalHasHistory(goal,history),questions:goal.questions.map(question=>({
    ...question,hasHistory:history.questionIds.has(question.id),savedArchived:question.savedArchived ?? Boolean(question.archived),
  })) }));
}

function text(value, limit, label) {
  if (typeof value !== "string" || value.length > limit) throw invalid(`Проверьте поле «${label}».`);
  return value.trim();
}

function list(value, label) {
  if (!Array.isArray(value)) throw invalid(`Ожидается список «${label}».`);
  return value;
}

function strings(value, label, limit) {
  return list(value,label).map(entry=>text(entry,limit,label));
}

export function draftQuestion(entry) {
  const { questionType, level } = entry ?? {};
  if (!autoQuestionTypes.includes(questionType) || level!=="" && !goalLevels.includes(level)) {
    throw invalid("Проверьте формат и уровень вопроса.");
  }
  const options = strings(entry.options,"Варианты",500);
  if (options.length>8) throw invalid("Добавьте до 8 вариантов ответа.");
  const question = { questionType, level, options, prompt:text(entry.prompt,1500,"Формулировка"),
    explanation:text(entry.explanation ?? "",2000,"Объяснение ответа") };
  const indices = (value,label) => list(value,label).map(index=>{
    if (!Number.isSafeInteger(index)) throw invalid(`Проверьте поле «${label}».`);
    return index;
  });
  if (questionType==="sequence") question.correctOrder = indices(entry.correctOrder,"Правильный порядок");
  else if (questionType==="matching") {
    question.matches = strings(entry.matches,"Правая сторона пар",500);
    question.correctMatches = indices(entry.correctMatches,"Соответствия");
  } else question.correctIndices = indices(entry.correctIndices,"Правильные ответы");
  if (question.matches?.length > 8 ||
      (question.correctOrder ?? question.correctMatches ?? question.correctIndices).length > 8) {
    throw invalid("Проверьте количество вариантов и ответов.");
  }
  return question;
}

export function validateWorkspaceQuestion(question) {
  if (!goalLevels.includes(question.level)) throw invalid("Выберите уровень L1, L2 или L3.");
  if (question.questionType==="single_choice" && question.correctIndices.length!==1) {
    throw invalid("Отметьте один правильный ответ.");
  }
  if (question.questionType==="multi_choice" && new Set(question.correctIndices).size!==question.correctIndices.length) {
    throw invalid("Правильные ответы не должны повторяться.");
  }
  return validateQuestions([question])[0];
}

export function validateGoalWorkspace(input, previous, history) {
  const oldGoals = new Map(previous.map(goal=>[goal.id,goal]));
  const oldQuestions = new Map(previous.flatMap(goal=>goal.questions.map(question=>[question.id,question])));
  const caseSnapshots = new Map(previous.flatMap(goal=>goal.cases.map(entry=>[JSON.stringify([entry.taskId,entry.revision]),entry])));
  const seenGoals = new Set(), seenQuestions = new Set();
  function identity(entry, known, seen, prefix) {
    if (entry.id!=null && (!known.has(entry.id) || seen.has(entry.id))) throw invalid("Повторный или неизвестный идентификатор.");
    const id = entry.id ?? prefix+randomUUID();
    seen.add(id);
    return id;
  }
  const goals = list(input,"Цели").map(entry=>{
    if (!entry || typeof entry!=="object") throw invalid("Проверьте данные цели.");
    const id = identity(entry,oldGoals,seenGoals,"");
    const materialIds = [...new Set(strings(entry.materialIds,"Материалы цели",180))];
    const questions = list(entry.questions,"Вопросы цели").map(question=>{
      if (!question || typeof question!=="object") throw invalid("Проверьте данные вопроса.");
      return { ...draftQuestion(question), id:identity(question,oldQuestions,seenQuestions,"bank-"), archived:question.archived===true };
    });
    const cases = list(entry.cases ?? [],"Кейсы цели").map(link=>{
      const {taskId,revision} = link ?? {};
      if (typeof taskId!=="string" || !taskId || taskId.length>180 || !Number.isSafeInteger(revision) || revision<1) {
        throw invalid("Выберите опубликованную редакцию кейса.");
      }
      return caseSnapshots.get(JSON.stringify([taskId,revision])) ?? { taskId,revision };
    });
    return { id, title:text(entry.title,240,"Формулировка цели"), archived:entry.archived===true,materialIds,questions,cases };
  });
  if (history) {
    if (previous.some(goal=>!seenGoals.has(goal.id) && goalHasHistory(goal,history))) {
      throw invalid("У цели есть история обучения. Перенесите её в архив.");
    }
    if ([...oldQuestions.values()].some(question=>!question.archived && !seenQuestions.has(question.id) && history.questionIds.has(question.id))) {
      throw invalid("На вопрос уже отвечали. Сохраните его в архиве перед удалением.");
    }
  }
  return goals;
}

export function workspacePublishCheck(db, goals, materials) {
  const errors = [], warnings = [];
  const ids = new Set(materials.map(material=>material.itemId));
  const checked = new Map();
  const active = goals.filter(goal=>!goal.archived);
  goals.filter(goal=>goal.archived && goal.cases.length).forEach(goal=>{
    warnings.push(`Цели и проверка → «${goal.title || "Без названия"}». Связи с кейсами останутся в истории цели.`);
  });
  // Check case snapshots against the same rules used by the existing weekly case workflow.
  const previous = active.map(goal=>({ ...goal,cases:goal.cases.filter(entry=>entry.title) }));
  for (const [index,goal] of active.entries()) {
    const field = `Цели и проверка → Цель ${index+1}`;
    if (!goal.title) errors.push(`${field}. Заполните формулировку.`);
    if (!goal.materialIds.length || goal.materialIds.some(id=>!ids.has(id))) {
      errors.push(`${field}. Выберите связанные материалы из этой ячейки.`);
    }
    if (goal.cases.length) {
      try {
        const [valid] = validateCellGoals(db,[{...goal,title:goal.title || "Кейс",importance:"ordinary",questions:[]}],previous,materials);
        checked.set(goal.id,valid.cases);
      } catch (error) {
        if (error.status!==400) throw error;
        errors.push(`${field}. ${error.message}`);
      }
    }
    const questions = goal.questions.filter(question=>!question.archived);
    if (!questions.length) warnings.push(`${field}. Банк вопросов пуст.`);
    const prompts = new Set();
    for (const [position,question] of questions.entries()) {
      const label = `${field} → Вопрос ${position+1}`;
      try { checked.set(question.id,validateWorkspaceQuestion(question)); }
      catch (error) {
        if (error.status!==400) throw error;
        errors.push(`${label}. ${error.message}`);
      }
      if (!question.explanation) warnings.push(`${label}. Нет объяснения ответа.`);
      const prompt = normalized(question.prompt);
      if (prompt && prompts.has(prompt)) warnings.push(`${label}. Возможный дубликат формулировки.`);
      prompts.add(prompt);
    }
  }
  return { errors,warnings,checked };
}

export function publishGoalWorkspace(db, version, goals, checked, actor) {
  const latest = db.prepare(`SELECT v.* FROM bank_question_versions v WHERE v.question_id=? ORDER BY version DESC LIMIT 1`);
  const priorLink = db.prepare(`SELECT q.level,q.explanation FROM learning_cells c JOIN learning_cell_goal_questions q
    ON q.cell_id=c.id AND q.cell_version=c.current_version WHERE c.id=? AND q.question_id=?`);
  const markOwned = db.prepare("UPDATE bank_questions SET workspace_cell_id=? WHERE id=?");
  const active = goals.filter(goal=>!goal.archived).map(goal=>({
    ...goal, importance:"ordinary", recheck:false, usesGoalMaterials:true, cases:checked.get(goal.id) ?? [],
    questions:goal.questions.filter(question=>!question.archived).map(entry=>{
      const question = checked.get(entry.id);
      const current = latest.get(entry.id);
      const prior = priorLink.get(version.cell_id,entry.id);
      const changed = !current || current.prompt!==question.prompt || current.question_type!==question.questionType ||
        JSON.stringify(JSON.parse(current.answer_key_json))!==serializeQuestionKey(question) ||
        Boolean(prior && (prior.level!==entry.level || prior.explanation!==entry.explanation));
      const questionVersion = (current?.version ?? 0)+Number(changed);
      if (changed) {
        storeQuestionVersion(db,actor,{...question,points:current?.points ?? 1,required:current?.required ?? 1},
          current?.topic ?? version.category,entry.id,questionVersion);
        if (!current) markOwned.run(version.cell_id,entry.id);
      }
      return {questionId:entry.id,version:questionVersion,explanation:entry.explanation,materialId:null,level:entry.level};
    }),
  }));
  saveCellGoals(db,version.cell_id,version.version,active);
  const archivedGoals = goals.filter(goal=>goal.archived);
  const archivedQuestions = Object.fromEntries(goals.filter(goal=>!goal.archived && goal.questions.some(question=>question.archived))
    .map(goal=>[goal.id,goal.questions.filter(question=>question.archived)]));
  db.prepare("UPDATE learning_cell_versions SET goal_workspace_json=? WHERE cell_id=? AND version=?")
    .run(JSON.stringify({archivedGoals,archivedQuestions}),version.cell_id,version.version);
}
