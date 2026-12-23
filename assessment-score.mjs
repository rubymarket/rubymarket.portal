export const autoQuestionTypes = ["single_choice","multi_choice","sequence","matching"];
export const autoQuestionKindsSql = autoQuestionTypes.map(type => `'${type}'`).join(",");

export function validAssessmentAnswer(type, key, answer) {
  const options = type === "matching" ? key.matches : key.options;
  const count = Array.isArray(options) ? options.length : 0;
  const validIndex = index => Number.isInteger(index) && index >= 0 && index < count;
  if (type === "single_choice") return validIndex(answer);
  if (!Array.isArray(answer) || !answer.length || answer.length > count ||
      new Set(answer).size !== answer.length || !answer.every(validIndex)) return false;
  if (type === "multi_choice") return true;
  return (type === "sequence" || type === "matching") && answer.length === count;
}

export function questionOptions(key) {
  return { options: Array.isArray(key.options) ? key.options : [],
    ...(Array.isArray(key.matches) && { matches:key.matches }) };
}

export function expectedAssessmentAnswer(type, key) {
  if (type === "sequence") return key.correctOrder;
  if (type === "matching") return key.correctMatches;
  return key.correctIndices;
}

export function isCorrectAssessmentAnswer(type, key, answer) {
  if (!validAssessmentAnswer(type,key,answer)) return false;
  const expected = expectedAssessmentAnswer(type,key);
  if (!Array.isArray(expected) || !expected.length) return false;
  if (type === "single_choice") return answer === expected[0];
  const selected = type === "multi_choice" ? [...answer].sort((a,b)=>a-b) : answer;
  return selected.length === expected.length && selected.every((value,index)=>value===expected[index]);
}
