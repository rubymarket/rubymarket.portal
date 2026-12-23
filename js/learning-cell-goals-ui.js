import { portalIcon } from "./staff-home-ui.js";

const formats = {
  single_choice:"Один правильный ответ", multi_choice:"Несколько правильных ответов",
  sequence:"Последовательность", matching:"Соответствие",
};
const levels = {L1:"L1 — Знание",L2:"L2 — Понимание",L3:"L3 — Применение"};
const purposes = {main:"Основные материалы",additional:"Дополнительные материалы",reference:"Памятки"};
const freshQuestion = () => ({questionType:"single_choice",level:"",prompt:"",explanation:"",options:["",""],correctIndices:[]});
const editIcon = '<svg class="portal-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="m4 16 11-11 4 4L8 20H4zm9-9 4 4"/></svg>';
const archiveIcon = '<svg class="portal-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8v11h14V8M10 12h4"/><rect x="3" y="4" width="18" height="4" rx="1"/></svg>';
const restoreIcon = '<svg class="portal-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 10a7 7 0 1 1 0 5m0-10v5h5"/></svg>';
const infoIcon = '<svg class="portal-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8v.1"/></svg>';

export function learningGoalEditor(options, escape) {
  let layout = localStorage.getItem("ruby-learning-goal-layout")==="stack" ? "stack" : "split";
  let area = "questions", selected = 0, showArchived = false, readOnly = false;
  let splitOpen = true, editingGoal = null;
  let collapsed = new Set();

  const action = (name,label,attributes="") => `<button type="button" class="small-btn" data-goal-action="${name}" ${attributes}>${label}</button>`;
  const iconAction = (name,icon,label) => action(name,icon,`aria-label="${label}" title="${label}"`);
  const canDeleteQuestion = question=>!question.hasHistory || question.archived && question.savedArchived;
  const areaTab = (id,label) => `<button type="button" role="tab" id="goal-tab-${id}" aria-controls="goal-panel-${id}"
    data-goal-action="select-area" data-select-area="${id}" aria-selected="${area===id}" tabindex="${area===id ? 0 : -1}">${label}</button>`;
  const layoutButton = () => action("layout",
    `<svg class="portal-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6">
      <rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 4v16"/></svg>`,
    'data-goal-layout-toggle aria-label="Отображение лентой"');
  const choose = (items,current) => Object.entries(items).map(([value,label])=>
    `<option value="${escape(value)}" ${value===current ? "selected" : ""}>${escape(label)}</option>`).join("");
  const title = (goal,index) => goal.title || `Цель ${index+1}`;
  const matching = question => question.questionType==="matching";
  const choice = question => ["single_choice","multi_choice"].includes(question.questionType);

  function questionSummary({prompt,level,archived},index) {
    const number = `Вопрос ${index+1}`;
    const archive = archived ? " · В архиве" : "";
    return `<span class="goal-question-title">${escape(prompt.trim() || number)}${archive}</span>
      <span class="goal-question-number">${number}${archive}</span>
      <span class="goal-question-level" title="${escape(levels[level] ?? "")}" ${level ? "" : "hidden"}>${escape(level)}</span>`;
  }

  function questionCard(question,index,goalIndex,open=false) {
    const ordered = question.questionType==="sequence" && question.correctOrder.length===question.options.length &&
      new Set(question.correctOrder).size===question.options.length &&
      question.correctOrder.every(position=>question.options[position]!==undefined) ? question.correctOrder : question.options.map((_,i)=>i);
    const rows = ordered.map((position,row)=>{
      const option = question.options[position];
      const answer = matching(question) ? question.matches[question.correctMatches[position]] ?? question.matches[position] ?? "" : "";
      return `<li class="goal-answer-row" data-goal-option>
        ${choice(question) ? `<input type="${question.questionType==="single_choice" ? "radio" : "checkbox"}"
          name="goal-correct-${goalIndex}-${index}" aria-label="Правильный вариант ${row+1}" data-option-correct
          ${question.correctIndices.includes(position) ? "checked" : ""}>` : `<span>${row+1}.</span>`}
        <input class="field" type="text" maxlength="500" aria-label="Вариант ${row+1}" data-option-text value="${escape(option)}">
        ${matching(question) ? `<input class="field" type="text" maxlength="500" aria-label="Соответствие ${row+1}" data-option-pair value="${escape(answer)}">` : ""}
        ${question.questionType==="sequence" ? action("option-up","↑",'aria-label="Выше"')+action("option-down","↓",'aria-label="Ниже"') : ""}
        ${iconAction("option-remove",portalIcon("close"),"Убрать вариант")}
      </li>`;
    }).join("");
    const summaryId = `goal-question-summary-${goalIndex}-${index}`;
    return `<details class="goal-question-card" ${open ? "open" : ""} ${question.archived && !showArchived ? "hidden" : ""}>
      <summary id="${summaryId}"><span data-question-summary>${questionSummary(question,index)}</span>${portalIcon("chevron")}</summary>
      <fieldset class="goal-question" data-goal-question data-index="${index}" data-question-id="${escape(question.id ?? "")}"
      data-format="${question.questionType}" data-archived="${Boolean(question.archived)}"
      data-has-history="${Boolean(question.hasHistory)}" data-saved-archived="${Boolean(question.savedArchived)}" aria-labelledby="${summaryId}">
      <label class="form-field"><span>Формулировка</span><textarea class="field" rows="2" maxlength="1500" data-question-prompt>${escape(question.prompt)}</textarea></label>
      <div class="goal-question-parameters">
        <label class="form-field"><span>Формат</span><select class="select" data-question-format>${choose(formats,question.questionType)}</select></label>
        <label class="form-field"><span>Уровень</span><select class="select" data-question-level>${choose({"":"Выберите уровень",...levels},question.level)}</select></label>
      </div>
      <div class="goal-answer-options">
        <div class="goal-answer-heading"><strong>Варианты ответа</strong>
          <span class="hint">${matching(question) ? "Укажите правильные пары в каждой строке." : question.questionType==="sequence" ?
            "Расположите элементы в правильном порядке." : "Отметьте правильные ответы."}</span>
        </div>
        <ol data-goal-options>${rows}</ol>
        ${action("option-add","+ Вариант ответа", ordered.length>=8 ? "disabled" : "")}
      </div>
      <label class="form-field"><span>Объяснение ответа <small>(необязательно)</small></span><textarea class="field" rows="2" maxlength="2000"
        data-question-explanation>${escape(question.explanation)}</textarea></label>
      <div class="goal-question-actions library-actions">
        ${question.archived ? iconAction("question-archive",restoreIcon,"Восстановить вопрос") : action("question-copy","Дублировать")}
        ${canDeleteQuestion(question) ? iconAction("question-delete",portalIcon("trash"),"Удалить вопрос") : question.archived ?
          action("question-delete",portalIcon("trash"),'disabled aria-label="Удалить вопрос" title="Сохраните черновик, чтобы удалить вопрос из архива"') :
          iconAction("question-archive",archiveIcon,"Архивировать вопрос")}
      </div>
    </fieldset></details>`;
  }

  const caseKey = entry=>JSON.stringify([entry.taskId ?? entry.id,entry.revision]);
  function caseRow(entry,locked=false) {
    const key = caseKey(entry);
    const cases = options.cases || [];
    const names = {"":"Выберите опубликованный кейс",...Object.fromEntries(cases.map(item=>[caseKey(item),`${item.title} · ред. ${item.revision}`]))};
    if (entry.taskId && !Object.hasOwn(names,key)) names[key] = entry.title || "Закреплённая редакция";
    return `<li class="management-toolbar"><select class="select" aria-label="Практический кейс"
      data-case-value ${locked ? "disabled" : ""}>${choose(names,entry.taskId ? key : "")}</select>
      ${locked ? "" : action("case-remove","Убрать")}</li>`;
  }

  function goalMarkup(goal,index) {
    const archiveLabel = goal.archived ? "Восстановить цель" : "Архивировать цель";
    return `<section class="goal-body" data-goal-index="${index}">
      <div class="goal-card">
        <header class="goal-card-heading">
          <button type="button" class="goal-disclosure" data-goal-action="goal-select" aria-controls="goal-details-${index}">
            <strong data-goal-summary>${escape(title(goal,index))}</strong>
            <small data-goal-count></small>${portalIcon("chevron")}
          </button>
          <div class="goal-title-editor" data-goal-title-editor hidden>
            <input class="field" aria-label="Формулировка цели" data-goal-title maxlength="240" value="${escape(goal.title)}">
            ${action("goal-edit-done",portalIcon("check"),'aria-label="Готово" title="Готово"')}
          </div>
        </header>
        <div class="goal-form" id="goal-details-${index}">
          <div class="goal-materials"><strong>Связанные материалы</strong>
            <div data-goal-material-list>${goal.materialIds.map(id=>`<input type="checkbox" data-goal-material checked value="${escape(id)}" hidden>`).join("")}</div>
          </div>
          <p class="hint goal-ki">${infoIcon}<span data-goal-ki></span></p>
          ${readOnly ? "" : `<div class="goal-card-actions">
            ${iconAction("goal-edit",editIcon,"Редактировать цель")}
            ${goal.archived || goal.hasHistory || goal.questions.some(question=>question.hasHistory) ?
              iconAction("goal-archive",goal.archived ? restoreIcon : archiveIcon,archiveLabel) :
              iconAction("goal-delete",portalIcon("trash"),"Удалить цель")}
          </div>`}
        </div>
      </div>
      <div class="goal-bank" data-goal-bank="${index}">
        <header class="goal-section-heading"><h4 id="goal-bank-heading-${index}">Банк вопросов</h4>
          ${readOnly ? "" : action("question-add","+ Вопрос",`aria-label="Добавить вопрос" ${goal.archived ? "disabled" : ""}`)}
        </header>
        <div class="goal-questions" data-goal-questions role="group" aria-labelledby="goal-bank-heading-${index}">
          ${goal.questions.map((question,i)=>questionCard(question,i,index)).join("")}
        </div>
      </div>
    </section>`;
  }

  function renderContents(root, goals) {
    root.querySelector("[data-goal-bank-column]").replaceChildren();
    root.querySelector("[data-goal-list]").innerHTML = goals.map(goalMarkup).join("");
    root.querySelector("[data-case-list]").innerHTML = goals.map((goal,index)=>`<section class="goal-case-card" data-case-index="${index}">
      <header><h4>${portalIcon("link")}${escape(title(goal,index))}</h4>
        ${goal.archived ? "" : action("case-add","Привязать кейс",options.cases?.length ? "" : "disabled")}</header>
      <ul class="service-items">${goal.cases.map(entry=>caseRow(entry,goal.archived)).join("")}</ul>
    </section>`).join("");
    if (readOnly) root.querySelectorAll(":is(.goal-form,.goal-bank,.goal-title-editor,[data-case-list]) :is(input,textarea,select,button)")
      .forEach(control=>{ control.disabled = true; });
    syncMaterials(root.closest("form"));
    refresh(root);
  }

  function readQuestion(card) {
    const questionType = card.dataset.format;
    const rows = [...card.querySelectorAll("[data-goal-option]")];
    const question = { id:card.dataset.questionId || null, archived:card.dataset.archived==="true",
      hasHistory:card.dataset.hasHistory==="true",savedArchived:card.dataset.savedArchived==="true",
      questionType, prompt:card.querySelector("[data-question-prompt]").value, level:card.querySelector("[data-question-level]").value,
      explanation:card.querySelector("[data-question-explanation]").value, options:rows.map(row=>row.querySelector("[data-option-text]").value) };
    if (choice(question)) question.correctIndices = rows.flatMap((row,index)=>row.querySelector("[data-option-correct]").checked ? [index] : []);
    else if (matching(question)) {
      question.matches = rows.map(row=>row.querySelector("[data-option-pair]").value);
      question.correctMatches = rows.map((_,index)=>index);
    } else question.correctOrder = rows.map((_,index)=>index);
    return question;
  }

  function read(form) {
    const root = form.querySelector("[data-goal-workspace]");
    return [...root.querySelectorAll("[data-goal-index]")].map((section,index)=>{
      const goals = root.goals;
      const refs = root.querySelector(`[data-case-index="${index}"]`).querySelectorAll("[data-case-value]");
      const cases = Array.from(refs,select=>select.value).filter(Boolean).map(value=>{
        const [taskId,revision] = JSON.parse(value);
        return goals[index].cases.find(entry=>entry.taskId===taskId && entry.revision===revision) ?? {taskId,revision};
      });
      return { id:goals[index].id ?? null, archived:Boolean(goals[index].archived), hasHistory:Boolean(goals[index].hasHistory),
        title:section.querySelector("[data-goal-title]").value,
        materialIds:[...section.querySelectorAll("[data-goal-material]:checked")].map(input=>input.value), cases,
        questions:[...root.querySelector(`[data-goal-bank="${index}"]`).querySelectorAll("[data-goal-question]")].map(readQuestion) };
    });
  }

  function syncMaterials(form) {
    if (!form) return;
    const primaries = new Set();
    const materials = new Map();
    const materialRow = (id,label,checked) => `<label>
      <span class="cell-publish-check"><input type="checkbox" data-goal-material value="${escape(id)}" ${checked ? "checked" : ""}>${portalIcon("check")}</span>
      <span>${escape(label)}</span>
    </label>`;
    for (const select of form.querySelectorAll('[name="material"]')) {
      if (!select.value) continue;
      const id = select.value.slice(0,select.value.lastIndexOf(":"));
      const purpose = select.closest("[data-cell-purpose]").dataset.cellPurpose;
      materials.set(id,{ title:options.materials.find(item=>`${item.id}:${item.version}`===select.value)?.title || select.selectedOptions[0].textContent,purpose });
      if (purpose==="main") primaries.add(id);
    }
    for (const section of form.querySelectorAll("[data-goal-index]")) {
      const holder = section.querySelector("[data-goal-material-list]");
      const selected = new Set([...holder.querySelectorAll("[data-goal-material]:checked")].map(input=>input.value));
      const markup = Object.entries(purposes).map(([purpose,label])=>{
        const choices = [...materials].filter(([,item])=>item.purpose===purpose);
        return choices.length ? `<div><strong>${label}</strong>${choices.map(([id,item])=>
          materialRow(id,item.title,selected.has(id))).join("")}</div>` : "";
      }).join("");
      const missing = [...selected].filter(id=>!materials.has(id));
      holder.innerHTML = (markup || '<span class="hint">Добавьте материалы во вкладке «Материал».</span>')+
        missing.map(id=>materialRow(id,"Материал убран из ячейки",true)).join("");
      if (readOnly) holder.querySelectorAll("input").forEach(input=>{ input.disabled = true; });
    }
    updateKI(form,primaries);
  }

  function updateKI(form, primaryIds) {
    const ids = primaryIds ?? new Set([...form.querySelectorAll('[data-cell-purpose="main"] [name="material"]')]
      .map(select=>select.value.slice(0,select.value.lastIndexOf(":"))));
    for (const section of form.querySelectorAll("[data-goal-index]")) {
      const linked = [...section.querySelectorAll("[data-goal-material]:checked")];
      const eligible = linked.some(input=>ids.has(input.value));
      section.querySelector("[data-goal-ki]").textContent = eligible ? "Участвует в индексе знаний" : "Не участвует в индексе знаний";
    }
  }

  function refresh(root) {
    const split = layout === "split" && (!root.clientWidth || root.clientWidth >= 620);
    root.dataset.layout = split ? "split" : "stack";
    root.querySelector("[data-goal-question-area]").hidden = area!=="questions";
    root.querySelector("[data-goal-case-area]").hidden = area!=="cases";
    const importer = root.querySelector("[data-goal-import]");
    if (importer) {
      importer.dataset.goalImport = area;
      importer.title = area==="cases" ? "Импорт связей с опубликованными практическими кейсами" : "Импорт целей и тестовых вопросов";
    }
    for (const button of root.querySelectorAll("[data-select-area]")) {
      const active = button.dataset.selectArea===area;
      button.setAttribute("aria-selected",String(active));
      button.tabIndex = active ? 0 : -1;
    }
    const toggle = root.querySelector("[data-goal-layout-toggle]");
    toggle.setAttribute("aria-pressed",String(!split));
    toggle.title = split ? "Переключить на ленту" : "Переключить на две колонки";
    root.toggleAttribute("data-goal-narrow",Boolean(root.clientWidth && root.clientWidth<620));
    root.querySelector("[data-goal-archived]").setAttribute("aria-pressed",String(showArchived));
    const goals = read(root.closest("form"));
    const eligible = goals.flatMap((goal,index)=>showArchived || !goal.archived ? [index] : []);
    if (!eligible.includes(selected)) {
      selected = eligible[0] ?? 0;
      splitOpen = true;
    }
    const column = root.querySelector("[data-goal-bank-column]");
    const selectedBank = split && eligible.length ? root.querySelector(`[data-goal-bank="${selected}"]`) : null;
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    const previousBank = column.firstElementChild;
    if (previousBank && previousBank!==selectedBank) {
      root.querySelector(`[data-goal-index="${previousBank.dataset.goalBank}"]`).append(previousBank);
    }
    if (selectedBank && selectedBank!==previousBank) column.append(selectedBank);
    column.hidden = !selectedBank;
    root.querySelector("[data-goal-list]").tabIndex = split ? 0 : -1;
    for (const section of root.querySelectorAll("[data-goal-index]")) {
      const index = Number(section.dataset.goalIndex), goal = goals[index];
      const current = index===selected;
      const open = split ? current && splitOpen : !collapsed.has(index);
      const bank = root.querySelector(`[data-goal-bank="${index}"]`);
      section.hidden = !eligible.includes(index);
      section.querySelector(".goal-form").hidden = !open;
      const disclosure = section.querySelector(".goal-disclosure");
      disclosure.setAttribute("aria-expanded",String(open));
      disclosure.hidden = editingGoal===index;
      section.querySelector("[data-goal-title-editor]").hidden = editingGoal!==index;
      section.querySelector("[data-goal-summary]").textContent = title(goal,index)+(goal.archived ? " · В архиве" : "");
      const count = goal.questions.filter(question=>showArchived || !question.archived).length;
      const counter = section.querySelector("[data-goal-count]");
      counter.textContent = count;
      counter.setAttribute("aria-label",`Вопросов: ${count}`);
      bank.hidden = split ? !current : !open;
      bank.querySelector("[data-goal-questions]").tabIndex = split && current ? 0 : -1;
      for (const card of bank.querySelectorAll("[data-goal-question]")) {
        const question = goal.questions[Number(card.dataset.index)];
        card.closest(".goal-question-card").hidden = !showArchived && question.archived;
      }
      root.querySelector(`[data-case-index="${index}"]`).hidden = section.hidden;
    }
    if (focused?.isConnected && focused!==document.activeElement) focused.focus({preventScroll:true});
    root.querySelector("[data-goal-empty]").hidden = Boolean(eligible.length);
  }

  function replace(root, goals, focus) {
    const scrollPositions = [...root.querySelectorAll('[data-goal-list],[data-goal-bank-column] [data-goal-questions]')]
      .map(list=>[list.closest("[data-goal-bank]")?.dataset.goalBank,list.scrollTop]);
    root.goals = goals;
    renderContents(root,goals);
    const field = focus ? root.querySelector(focus) : null;
    const question = field?.closest(".goal-question-card");
    if (question) question.open = true;
    for (const [bankIndex,top] of scrollPositions) {
      const list = root.querySelector(bankIndex===undefined ? "[data-goal-list]" : `[data-goal-bank-column] [data-goal-bank="${bankIndex}"] [data-goal-questions]`);
      if (list) list.scrollTop = top;
    }
    focusField(field);
  }

  function focusField(field) {
    if (!field) return;
    field.focus({preventScroll:true});
    const list = field.closest('[data-layout="split"] :is([data-goal-list],[data-goal-questions])');
    if (!list) {
      field.scrollIntoView({block:"nearest"});
      return;
    }
    const {top,bottom} = field.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (top < bounds.top + 2) list.scrollTop += top - bounds.top - 2;
    else if (bottom > bounds.bottom - 2) list.scrollTop += bottom - bounds.bottom + 2;
  }

  function act(button,form) {
    const root = button.closest("[data-goal-workspace]");
    if (!root) return false;
    const type = button.dataset.goalAction;
    if (type==="select-area") { area = button.dataset.selectArea; editingGoal = null; refresh(root); return false; }
    if (type==="toggle-archive") { showArchived = !showArchived; refresh(root); return false; }
    if (type==="layout") {
      layout = layout==="split" ? "stack" : "split";
      localStorage.setItem("ruby-learning-goal-layout",layout);
      refresh(root);
      return false;
    }
    const section = button.closest("[data-goal-index]");
    const index = Number(section?.dataset.goalIndex ?? button.closest("[data-goal-bank]")?.dataset.goalBank ??
      button.closest("[data-case-index]")?.dataset.caseIndex);
    if (type==="goal-select") {
      editingGoal = null;
      if (root.dataset.layout==="split") splitOpen = selected!==index || !splitOpen;
      else if (!collapsed.delete(index)) collapsed.add(index);
      selected = index;
      refresh(root);
      return false;
    }
    if (type==="goal-edit" || type==="goal-edit-done") {
      editingGoal = type==="goal-edit" ? index : null;
      refresh(root);
      focusField(section.querySelector(editingGoal===null ? ".goal-disclosure" : "[data-goal-title]"));
      return false;
    }
    const goals = read(form);
    const goal = goals[index];
    const card = button.closest("[data-goal-question]");
    const position = Number(card?.dataset.index), question = goal?.questions[position];
    let focus;
    switch (type) {
      case "goal-add":
        goals.push({title:"",materialIds:[],questions:[],cases:[]});
        selected = goals.length-1;
        editingGoal = selected;
        splitOpen = true;
        focus = `[data-goal-index="${selected}"] [data-goal-title]`;
        break;
      case "goal-archive":
        goal.archived = !goal.archived;
        editingGoal = null;
        break;
      case "goal-delete":
        if ((goal.id || goal.questions.length) && !window.confirm(goal.questions.length ? "Удалить цель вместе с её вопросами?" : "Удалить цель?")) return false;
        goals.splice(index,1);
        collapsed = new Set([...collapsed].filter(i=>i!==index).map(i=>i>index ? i-1 : i));
        if (selected>index) selected--;
        if (selected===index) splitOpen = true;
        editingGoal = null;
        break;
      case "question-add":
        goal.questions.push(freshQuestion());
        focus = `[data-goal-bank="${index}"] [data-index="${goal.questions.length-1}"] [data-question-prompt]`;
        break;
      case "question-archive":
        question.archived = !question.archived;
        if (showArchived) focus = `[data-goal-bank="${index}"] [data-index="${position}"] [data-goal-action="question-archive"]`;
        break;
      case "question-delete":
        if (question.id && !window.confirm("Удалить вопрос?")) return false;
        goal.questions.splice(position,1);
        break;
      case "question-copy":
        goal.questions.splice(position+1,0,{...question,id:null,archived:false,hasHistory:false,savedArchived:false});
        focus = `[data-goal-bank="${index}"] [data-index="${position+1}"] [data-question-prompt]`;
        break;
      case "option-add":
      case "option-remove":
      case "option-up":
      case "option-down": {
        const rows = [...card.querySelectorAll("[data-goal-option]")];
        const at = rows.indexOf(button.closest("[data-goal-option]"));
        const order = rows.map((_,i)=>i);
        if (type==="option-add" && order.length<8) order.push(-1);
        if (type==="option-remove") order.splice(at,1);
        if (type==="option-up" || type==="option-down") {
          const next = at + (type==="option-up" ? -1 : 1);
          if (next<0 || next>=rows.length) return false;
          [order[next],order[at]] = [order[at],order[next]];
        }
        question.options = order.map(i=>question.options[i] ?? "");
        if (choice(question)) question.correctIndices = order.flatMap((i,index)=>question.correctIndices.includes(i) ? [index] : []);
        else if (matching(question)) {
          question.matches = order.map(i=>question.matches[i] ?? "");
          question.correctMatches = order.map((_,i)=>i);
        } else question.correctOrder = order.map((_,i)=>i);
        const bank = card.closest("[data-goal-bank]");
        card.closest(".goal-question-card").outerHTML = questionCard(question,position,index,true);
        const current = bank.querySelector(`[data-goal-question][data-index="${position}"]`);
        if (type==="option-add") focusField([...current.querySelectorAll("[data-option-text]")].at(-1));
        else focusField(current.querySelector(`[data-goal-action="${type}"]`));
        return true;
      }
      case "case-add": {
        const list = button.closest("[data-case-index]").querySelector("ul");
        list.insertAdjacentHTML("beforeend",caseRow({}));
        list.lastElementChild.querySelector("select").focus();
        return false;
      }
      case "case-remove": button.closest("li").remove(); return true;
      default: return false;
    }
    replace(root,goals,focus);
    return true;
  }

  function input(event) {
    const field = event.target, root = field.closest("[data-goal-workspace]");
    if (!root) return false;
    if (field.matches("[data-goal-material]")) updateKI(field.form);
    const card = field.closest("[data-goal-question]");
    if (field.matches("[data-question-format]")) {
      const item = readQuestion(card);
      item.questionType = field.value;
      item.correctIndices = item.correctIndices?.slice(0,item.questionType==="single_choice" ? 1 : undefined) ?? [];
      item.correctOrder = item.options.map((_,i)=>i);
      item.matches ||= item.options.map(()=>"");
      item.correctMatches = item.options.map((_,i)=>i);
      const bank = card.closest("[data-goal-bank]"), index = Number(bank.dataset.goalBank), position = Number(card.dataset.index);
      card.closest(".goal-question-card").outerHTML = questionCard(item,position,index,true);
      focusField(bank.querySelector(`[data-index="${position}"] [data-question-format]`));
    } else if (card && field.matches("[data-question-prompt],[data-question-level]")) {
      card.closest(".goal-question-card").querySelector("[data-question-summary]").innerHTML = questionSummary(readQuestion(card),Number(card.dataset.index));
    }
    return true;
  }

  return {
    render(locked) {
      readOnly = locked;
      return `<div class="goal-workspace" data-goal-workspace>
        <div class="goal-workspace-toolbar">
          <div class="goal-workspace-tabs" role="tablist" aria-label="Области вкладки">
            ${areaTab("questions","Цели и вопросы")}
            ${areaTab("cases","Практические кейсы")}
          </div>
          <div class="goal-view-tools">
            ${readOnly ? "" : '<button type="button" class="small-btn" data-goal-import>Импорт JSON</button>'}
            ${action("toggle-archive",archiveIcon,`data-goal-archived aria-pressed="${showArchived}" aria-label="Показать архив" title="Показать архив"`)}
            ${layoutButton()}
          </div>
        </div>
        <div class="goal-workspace-panel">
          <div id="goal-panel-questions" role="tabpanel" aria-labelledby="goal-tab-questions" data-goal-question-area ${area==="questions" ? "" : "hidden"}>
            <div class="goal-workspace-body">
              <div class="goal-columns">
                <div class="goal-list-column">
                  <header class="goal-section-heading"><h4 id="goal-list-heading">Цели обучения</h4>
                    ${readOnly ? "" : action("goal-add","+ Цель",'aria-label="Добавить цель"')}
                  </header>
                  <p class="hint goal-workspace-hint" data-goal-empty>Нет целей для отображения.</p>
                  <div data-goal-list role="group" aria-labelledby="goal-list-heading"></div>
                </div>
                <div data-goal-bank-column hidden></div>
              </div>
            </div>
          </div>
          <div id="goal-panel-cases" role="tabpanel" aria-labelledby="goal-tab-cases" data-goal-case-area ${area==="cases" ? "" : "hidden"}>
            <div class="goal-workspace-body">
              <p class="hint goal-workspace-hint">Свяжите опубликованные практические кейсы с учебными целями.</p>
              <div data-case-list></div>
            </div>
          </div>
        </div>
      </div>`;
    },
    mount(form,goals) {
      const root = form.querySelector("[data-goal-workspace]");
      editingGoal = null;
      root.goals = goals;
      renderContents(root,goals);
      let narrow;
      const observer = new ResizeObserver(([entry])=>{
        if (!root.isConnected) { observer.disconnect(); return; }
        const width = entry.contentRect.width;
        if (!width || narrow === (width<620)) return;
        narrow = width<620;
        refresh(root);
      });
      observer.observe(root);
      root.addEventListener("keydown",event=>{
        if (event.key!=="Enter" || !event.target.matches("[data-goal-title]")) return;
        event.preventDefault();
        act(event.target.nextElementSibling,form);
      });
    },
    reveal(form,goalNumber,questionNumber) {
      const root = form.querySelector("[data-goal-workspace]");
      area = "questions";
      const goals = read(form);
      selected = goals.map((goal,index)=>goal.archived ? null : index).filter(index=>index!==null)[goalNumber-1] ?? 0;
      splitOpen = true;
      collapsed.delete(selected);
      editingGoal = questionNumber ? null : selected;
      refresh(root);
      const section = root.querySelector(`[data-goal-index="${selected}"]`);
      if (!section) return;
      const bank = root.querySelector(`[data-goal-bank="${selected}"]`);
      const card = [...bank.querySelectorAll('[data-goal-question][data-archived="false"]')][questionNumber-1];
      if (card) card.closest(".goal-question-card").open = true;
      const field = card?.querySelector("[data-question-prompt]") ?? section.querySelector("[data-goal-title]");
      focusField(field);
    },
    replace(form,goals) { replace(form.querySelector("[data-goal-workspace]"),goals); },
    read,syncMaterials,act,input,
  };
}

