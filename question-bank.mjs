import { randomUUID } from "node:crypto";
import { autoQuestionTypes, expectedAssessmentAnswer, validAssessmentAnswer } from "./assessment-score.mjs";

export function validateQuestions(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 100) throw Object.assign(new Error("Добавьте от 1 до 100 вопросов"), { status: 400 });
  return input.map((raw, index) => {
    const prompt = String(raw?.prompt || "").trim();
    const questionType = String(raw?.questionType || "single_choice");
    const options = Array.isArray(raw?.options) ? raw.options.map(value => String(value).trim()) : [];
    const points = Number(raw?.points ?? 1);
    if (!prompt || prompt.length > 1500) throw Object.assign(new Error(`Проверьте формулировку вопроса ${index + 1}`), { status: 400 });
    if (!autoQuestionTypes.includes(questionType)) throw Object.assign(new Error("Выберите поддерживаемый тип вопроса."), { status: 400 });
    if (options.length < 2 || options.length > 8 || options.some(option => !option || option.length > 500)) throw Object.assign(new Error(`В вопросе ${index + 1} должно быть от 2 до 8 непустых вариантов`), { status: 400 });
    const key = { options };
    if (questionType === "sequence") key.correctOrder = raw.correctOrder;
    else if (questionType === "matching") {
      key.matches = Array.isArray(raw.matches) ? raw.matches.map(value => typeof value === "string" ? value.trim() : "") : [];
      key.correctMatches = raw.correctMatches;
      if (key.matches.length !== options.length || key.matches.some(value => !value || value.length > 500) ||
          new Set(key.matches).size !== key.matches.length) {
        throw Object.assign(new Error(`В вопросе ${index + 1} укажите разные варианты справа для каждой пары.`), { status: 400 });
      }
    } else {
      const correct = Array.isArray(raw?.correctIndices) ? raw.correctIndices : [raw?.correctIndex];
      key.correctIndices = [...new Set(correct)].sort((a,b)=>a-b);
    }
    if (["sequence","matching"].includes(questionType) && new Set(options).size !== options.length) {
      throw Object.assign(new Error(`В вопросе ${index + 1} варианты должны различаться.`), { status: 400 });
    }
    const expected = expectedAssessmentAnswer(questionType,key);
    const correct = questionType === "single_choice" ? expected.length === 1 && expected[0] : expected;
    if (!validAssessmentAnswer(questionType,key,correct)) throw Object.assign(new Error(`Укажите правильный ответ в вопросе ${index + 1}`), { status: 400 });
    if (!Number.isInteger(points) || points < 1 || points > 100) throw Object.assign(new Error(`Баллы за вопрос ${index + 1} должны быть от 1 до 100`), { status: 400 });
    return { prompt, questionType, ...key, points, required: raw?.required === false ? 0 : 1 };
  });
}

export function serializeQuestionKey({ options, matches, correctIndices, correctOrder, correctMatches }) {
  return JSON.stringify({ options, matches, correctIndices, correctOrder, correctMatches });
}

export function storeQuestionVersion(db, actor, question, topic, questionId = `bank-${randomUUID()}`, version = 1) {
  const now = new Date().toISOString();
  if (version === 1) db.prepare("INSERT INTO bank_questions(id,created_by,created_at) VALUES(?,?,?)")
    .run(questionId, actor.id, now);
  db.prepare(`INSERT INTO bank_question_versions(question_id,version,topic,prompt,question_type,points,answer_key_json,required,created_by,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(questionId, version, topic, question.prompt, question.questionType, question.points,
    serializeQuestionKey(question), question.required, actor.id, now);
  return { questionId, version };
}
