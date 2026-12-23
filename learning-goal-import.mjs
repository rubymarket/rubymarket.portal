import { draftQuestion, validateWorkspaceQuestion } from "./learning-goal-workspace.mjs";

const normalize = text => text.normalize("NFKC").toLocaleLowerCase("ru").replace(/\s+/g," ").trim();
const goalKey = goal => JSON.stringify([normalize(goal.title),[...goal.materialIds].sort()]);

function questionKey(question) {
  try { validateWorkspaceQuestion(question); }
  catch (error) { if (error.status===400) return null; throw error; }
  const options = question.options.map(normalize);
  let content;
  if (question.questionType==="sequence") content = question.correctOrder.map(index=>options[index]);
  else if (question.questionType==="matching") {
    content = options.map((item,index)=>JSON.stringify([item,normalize(question.matches[question.correctMatches[index]])])).sort();
  } else {
    content = options.map((item,index)=>JSON.stringify([item,question.correctIndices.includes(index)])).sort();
  }
  return JSON.stringify([normalize(question.prompt),question.questionType,content]);
}

function grams(value) {
  const text = normalize(value), pairs = new Set();
  for (let index=1; index<text.length; index++) pairs.add(text.slice(index-1,index+1));
  return pairs;
}

function similarity(left,right) {
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const pair of left) shared += Number(right.has(pair));
  return 2*shared/(left.size+right.size);
}

function questionSummary(question) {
  const options = question.options;
  let answers;
  if (question.questionType==="matching") {
    answers = options.map((option,index)=>`${option} → ${question.matches[question.correctMatches[index]] ?? "—"}`);
  } else if (question.questionType==="sequence") {
    answers = [question.correctOrder.map(index=>options[index] ?? "—").join(" → ")];
  } else {
    answers = question.correctIndices.map(index=>options[index] ?? "—");
  }
  return { level:question.level, explanation:question.explanation, options, answers };
}

function decode(document, materialIds) {
  const object = (value, allowed) => value && typeof value==="object" && !Array.isArray(value) &&
    Object.keys(value).every(key=>allowed.includes(key));
  if (!object(document,["formatVersion","goals"]) || document.formatVersion!==1 || !Array.isArray(document.goals) || !document.goals.length) {
    return { issues:["Ожидается JSON с formatVersion: 1 и непустым списком goals."] };
  }
  const issues = [];
  const goals = document.goals.map((raw,index)=>{
    const label = `Цель ${index+1}`;
    if (!object(raw,["title","materialIds","questions"]) || typeof raw.title!=="string" || !raw.title.trim() || raw.title.length>240 ||
        !Array.isArray(raw.materialIds) || !raw.materialIds.length || raw.materialIds.some(id=>!materialIds.has(id)) ||
        new Set(raw.materialIds).size!==raw.materialIds.length || !Array.isArray(raw.questions)) {
      issues.push(`${label}. Проверьте формулировку, список материалов ячейки и список вопросов.`);
      return null;
    }
    const questions = raw.questions.map((entry,position)=>{
      try {
        const answerFields = {single_choice:["correctIndices"],multi_choice:["correctIndices"],
          sequence:["correctOrder"],matching:["matches","correctMatches"]};
        const fields = Object.hasOwn(answerFields,entry?.questionType) ? answerFields[entry.questionType] : [];
        if (!object(entry,["questionType","level","prompt","explanation","options",...fields])) {
          throw Object.assign(new Error("Проверьте поля вопроса."),{status:400});
        }
        const question = draftQuestion(entry);
        validateWorkspaceQuestion(question);
        return question;
      } catch (error) {
        if (error.status!==400) throw error;
        issues.push(`${label} → Вопрос ${position+1}. ${error.message}`);
        return null;
      }
    });
    return { title:raw.title.trim(),materialIds:raw.materialIds,questions,cases:[] };
  });
  return { issues,goals };
}

export function compareGoalImport(document, existing, materials, decisions = {}) {
  const decoded = decode(document,new Set(materials));
  if (decoded.issues.length) return { issues:decoded.issues };
  const goals = structuredClone(existing);
  const rows = [];
  const indexed = goals.map(goal=>({goal,key:goalKey(goal),text:grams(goal.title)}));
  const questions = indexed.flatMap(({goal})=>goal.questions.map(question=>({
    goal,question,key:questionKey(question),text:grams(question.prompt),
  })));
  const choose = (key,kind,status,label,options,related=[],comparison=[]) => {
    const chosen = options.some(option=>option.value===decisions[key]) ? decisions[key] : options[0].value;
    rows.push({key,kind,status,label,options,chosen,related,comparison});
    return chosen;
  };
  const add = {value:"add",label:"Добавить"};
  const skip = {value:"skip",label:"Пропустить"};
  for (const [index,incoming] of decoded.goals.entries()) {
    const key = goalKey(incoming), text = grams(incoming.title);
    const matched = indexed.find(entry=>entry.key===key && !entry.goal.archived);
    const similar = indexed.filter(entry=>!entry.goal.archived && (normalize(entry.goal.title)===normalize(incoming.title) ||
      similarity(entry.text,text)>=0.8)).slice(0,5);
    const archived = indexed.filter(entry=>entry.goal.archived && (entry.key===key || similarity(entry.text,text)>=0.8));
    const matches = matched ? [matched] : similar;
    const uses = matches.map(entry=>({value:`use:${indexed.indexOf(entry)}`,label:`Использовать «${entry.goal.title}»`}));
    const choice = choose(`g${index}`,"goal",matched ? "exact" : similar.length || archived.length ? "possible" : "new",
      incoming.title,matched ? [...uses,skip] : uses.length || archived.length ? [skip,...uses,add] : [add,skip],
      [...similar,...archived].map(entry=>entry.goal.title+(entry.goal.archived ? " (архив)" : "")+
        ` · Материалы: ${entry.goal.materialIds.join(", ") || "—"}`));
    if (choice==="skip") continue;
    let target;
    if (choice==="add") {
      target = { ...incoming,questions:[] };
      goals.push(target);
      indexed.push({goal:target,key,text});
    } else target = indexed[Number(choice.split(":")[1])].goal;
    for (const [position,question] of incoming.questions.entries()) {
      const contentKey = questionKey(question), prompt = grams(question.prompt);
      const hits = questions.filter(entry=>entry.key===contentKey);
      const active = hits.filter(entry=>!entry.goal.archived && !entry.question.archived);
      const here = active.find(entry=>entry.goal===target);
      const near = questions.filter(entry=>entry.key!==contentKey &&
        (normalize(entry.question.prompt)===normalize(question.prompt) || similarity(entry.text,prompt)>=0.8)).slice(0,5);
      const moves = active.filter(entry=>entry.goal!==target && entry.question.id).map(entry=>({
        value:`move:${questions.indexOf(entry)}`,label:`Перенести из «${entry.goal.title}»`,
      }));
      const action = choose(`g${index}q${position}`,"question",here ? "exact" : hits.length || near.length ? "possible" : "new",question.prompt,
        here ? [skip] : active.length ? [skip,...moves] : hits.length || near.length ? [skip,add] : [add,skip],
        [...hits,...near].map(entry=>`${entry.question.prompt} — ${entry.goal.title}${entry.goal.archived || entry.question.archived ? " (архив)" : ""}`),
        [...hits,...near].map(entry=>({ existing:questionSummary(entry.question), incoming:questionSummary(question) })));
      if (action==="add") {
        target.questions.push(question);
        questions.push({goal:target,question,key:contentKey,text:prompt});
      } else if (action.startsWith("move:")) {
        const source = questions[Number(action.split(":")[1])];
        source.goal.questions.splice(source.goal.questions.indexOf(source.question),1);
        target.questions.push(source.question);
        source.goal = target;
      }
    }
  }
  return { issues:[],rows,goals };
}
