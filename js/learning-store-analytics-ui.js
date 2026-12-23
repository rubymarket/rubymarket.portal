import { learningPercent, knowledgeMap, personalLearningMarkup } from "./learning-personal-ui.js";
import { renderLearningIndexHistory, attachLearningIndexHistory } from "./learning-index-history-ui.js";

const endpoint = "/api/learning/reports/store";
const date = new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Almaty"});
const nameOrder = new Intl.Collator("ru");
const statuses = {assigned:"Назначено",in_progress:"В процессе",completed:"Завершено",cancelled:"Закрыто"};
const percent = value => Number.isFinite(value) ? learningPercent(value) : "—";
const weekPercent = week => week.total ? Math.round(100*week.completed/week.total) : null;

function overview({store,employees,currentWeek,knowledge,discipline,attention},escape) {
  return `<h2 id="store-analytics-heading">Аналитика магазина</h2>
    <p class="store-analytics-caption">${escape(store.name)} · Сотрудников: ${employees.length} · ${date.formatRange(new Date(currentWeek.start),new Date(currentWeek.through))}</p>
    <div class="personal-learning-metrics" aria-label="Показатели магазина">
      <div><span>Индекс знаний</span><strong data-store-ki>${learningPercent(knowledge.value)}</strong>
        <small>Сотрудников с данными: ${knowledge.people}</small></div>
      <div><span>Дисциплина</span><strong data-store-di>${learningPercent(discipline.value)}</strong>
        <small>Сотрудников с данными: ${discipline.people}</small></div>
      <div><span>Выполнение недели</span><strong data-store-week>${learningPercent(weekPercent(currentWeek))}</strong>
        <small>${currentWeek.total ? `Выполнено ${currentWeek.completed} из ${currentWeek.total} блоков` : "Нет назначенных блоков"}</small></div>
    </div>
    <section class="personal-learning-section" aria-labelledby="store-knowledge-heading">
      <h2 id="store-knowledge-heading">Карта знаний команды</h2>${knowledgeMap(knowledge)}
    </section>
    ${renderLearningIndexHistory({team:true})}
    <section class="personal-learning-section" aria-labelledby="store-team-heading">
      <h2 id="store-team-heading">Сотрудники</h2>
      <div class="store-team-filters">
        <label class="form-field"><span>Поиск сотрудника</span><input type="search" class="field" data-store-search placeholder="Введите имя или фамилию"></label>
        <label class="form-field"><span>Показать</span><select class="select" data-store-filter>
          <option value="all">Все сотрудники</option><option value="overdue">С просрочками</option></select></label>
        <label class="form-field"><span>Сортировка</span><select class="select" data-store-sort>
          <option value="knowledge">По знаниям</option><option value="discipline">По дисциплине</option>
          <option value="week">По выполнению недели</option><option value="overdue">По просрочкам</option><option value="name">По имени</option></select></label>
      </div>
      <div class="table-wrap store-team-table" role="region" aria-label="Показатели сотрудников" tabindex="0"><table>
        <thead><tr><th scope="col">Сотрудник</th><th scope="col">Знания</th><th scope="col">Дисциплина</th>
          <th scope="col">Неделя</th><th scope="col">Просрочки</th></tr></thead><tbody></tbody>
      </table></div>
    </section>
    <section class="personal-learning-section store-attention" aria-labelledby="store-attention-heading">
      <h2 id="store-attention-heading">Требуют внимания</h2>
      ${attention ? `<p>Сотрудников с просроченными назначениями: <strong>${attention}</strong></p>
        <button type="button" class="small-btn" data-store-attention>Показать сотрудников с просрочками</button>` :
        "<p>Просроченных назначений нет.</p>"}
    </section>`;
}

function renderTeamRows({employees,selfId},query,filter,sort,escape) {
  const value = row => sort === "week" ? weekPercent(row.currentWeek) : row[sort];
  const rows = employees.filter(row=>(filter!=="overdue" || row.overdue) && row.name.toLocaleLowerCase("ru").includes(query))
    .sort((a,b)=>(sort==="name" ? 0 : (value(b) ?? -1)-(value(a) ?? -1)) || nameOrder.compare(a.name,b.name));
  return rows.map(row=>`<tr><th scope="row"><button type="button" class="text-link" data-store-employee="${escape(row.id)}">${escape(row.name)}</button>
    ${row.id===selfId ? '<small class="store-self">Вы</small>' : ""}
    ${row.position ? `<small>${escape(row.position)}</small>` : ""}</th><td>${percent(row.knowledge)}</td><td>${percent(row.discipline)}</td>
    <td>${percent(weekPercent(row.currentWeek))}</td><td class="${row.overdue ? "store-overdue" : ""}">${row.overdue}</td></tr>`).join("") ||
    '<tr><td colspan="5">По выбранным условиям сотрудников нет.</td></tr>';
}

function historyMarkup({rows,previous,next},escape) {
  const toolbar = [[previous,"Назад"],[next,"Далее"]].filter(([offset])=>offset!==null)
    .map(([offset,label])=>`<button class="small-btn" type="button" data-store-assignment-page="${offset}">${label}</button>`).join("");
  return `${rows.length ? `<ul class="service-items store-assignment-list">${rows.map(row=>`<li><div>
      <strong>${escape(row.title)}</strong><small>Назначено ${date.format(new Date(row.assignedAt))}${row.dueAt ? ` · Срок ${date.format(new Date(row.dueAt))}` : ""}</small>
      </div><span class="${row.overdue ? "store-overdue" : ""}">${row.overdue ? "Просрочено" : escape(statuses[row.status] || row.status)} · ${row.progress}%</span></li>`).join("")}</ul>` :
      "<p>Назначений в этой выборке нет.</p>"}${toolbar ? `<div class="report-toolbar">${toolbar}</div>` : ""}`;
}

function weeklyHistory({weeks,overdueChecks}) {
  const items = overdueChecks.flatMap(({review,practical,deadline})=>[
    ...(review ? [review==="quarterly" ? "Квартальный контроль" : "Интервальная проверка"] : []),
    ...(practical ? ["Практический кейс"] : []),
  ].map(title=>`<li><div><strong>${title}</strong><small>Срок ${date.format(new Date(deadline))}</small></div></li>`)).join("");
  return `${items ? `<section class="personal-learning-section"><h2>Просроченные проверки и кейсы</h2><ul class="service-items">${items}</ul></section>` : ""}
    ${weeks.length ? `<details class="personal-learning-section"><summary>Последние недельные пакеты</summary><ul class="service-items">
      ${weeks.map(week=>`<li><div><strong>${date.formatRange(new Date(week.start),new Date(week.through))}</strong>
        <small>Выполнено ${week.completed} из ${week.total}${week.required ? ` · В срок ${week.onTime} из ${week.required} обязательных` : ""}</small></div></li>`).join("")}</ul></details>` : ""}`;
}

export function renderStoreAnalytics() {
  return `<section class="card settings-card personal-learning store-analytics" data-store-analytics>
    <label class="form-field store-analytics-selector" data-store-selector hidden><span>Магазин</span><select class="select"></select></label>
    <p role="status" data-store-status></p><div data-store-overview></div>
    <dialog class="weekly-review-dialog store-learning-dialog" aria-labelledby="store-person-heading">
      <div class="section-title"><div><h2 id="store-person-heading"></h2><p data-store-person-position></p></div>
        <form method="dialog"><button type="submit" class="small-btn" autofocus>Закрыть</button></form></div>
      <p role="status" data-store-person-status></p><div data-store-person-profile></div>
      <section class="personal-learning-section" data-store-assignments hidden aria-labelledby="store-assignments-heading">
        <h2 id="store-assignments-heading">История назначений</h2>
        <label class="form-field"><span>Показать назначения</span><select class="select" data-store-assignment-filter>
          <option value="all">Все назначения</option><option value="overdue">Просроченные</option></select></label>
        <div data-store-assignment-rows></div>
      </section>
    </dialog>
  </section>`;
}

export function attachStoreAnalytics(host,api,escape) {
  const surface = host.querySelector("[data-store-overview]");
  const message = host.querySelector("[data-store-status]");
  const selector = host.querySelector("[data-store-selector]");
  const storeSelect = selector.querySelector("select");
  const dialog = host.querySelector("dialog");
  const personStatus = dialog.querySelector("[data-store-person-status]");
  const personProfile = dialog.querySelector("[data-store-person-profile]");
  const assignments = dialog.querySelector("[data-store-assignments]");
  const assignmentFilter = dialog.querySelector("[data-store-assignment-filter]");
  const assignmentRows = dialog.querySelector("[data-store-assignment-rows]");
  let data, storeChart, personChart, storeRequest=0, personRequest=0, person;

  function refreshRows() {
    const query = surface.querySelector("[data-store-search]").value.trim().toLocaleLowerCase("ru");
    const filter = surface.querySelector("[data-store-filter]").value;
    const sort = surface.querySelector("[data-store-sort]").value;
    surface.querySelector(".store-team-table tbody").innerHTML = renderTeamRows(data,query,filter,sort,escape);
  }

  async function load(store="") {
    const request = ++storeRequest;
    message.textContent = "Загружаем аналитику магазина…";
    storeChart?.();
    surface.replaceChildren();
    try {
      const received = await api(`${endpoint}?${new URLSearchParams({store})}`);
      if (request!==storeRequest || !host.isConnected) return;
      data = received;
      storeSelect.replaceChildren(...data.stores.map(row=>new Option(row.name,row.id)));
      storeSelect.value = data.store.id;
      selector.hidden = data.stores.length<2;
      surface.innerHTML = overview(data,escape);
      refreshRows();
      storeChart = attachLearningIndexHistory(surface.querySelector(".learning-index-history"),data.history,data.currentWeek.start,escape);
      message.textContent = "";
    } catch (error) {
      if (request===storeRequest && host.isConnected) message.textContent = error.message;
    }
  }

  async function loadPerson(offset=0,{showProfile=false}={}) {
    const request = ++personRequest;
    personStatus.textContent = showProfile ? "Загружаем учебный профиль…" : "Загружаем назначения…";
    assignmentRows.replaceChildren();
    try {
      const query = new URLSearchParams({store:data.store.id,employee:person.id,filter:assignmentFilter.value,offset:String(offset)});
      if (!showProfile) query.set("part","assignments");
      const payload = await api(`${endpoint}/profile?${query}`);
      if (request!==personRequest || !dialog.open || !host.isConnected) return;
      if (showProfile) {
        personProfile.innerHTML = personalLearningMarkup(payload.profile,escape,{readOnly:true})+weeklyHistory(payload);
        personChart = attachLearningIndexHistory(personProfile.querySelector(".learning-index-history"),payload.profile.history,
          payload.profile.currentWeek.start,escape);
      }
      assignmentRows.innerHTML = historyMarkup(payload.assignments,escape);
      assignments.hidden = false;
      personStatus.textContent = "";
    } catch (error) {
      if (request!==personRequest || !dialog.open || !host.isConnected) return;
      if (error.status===404 || error.status===403) {
        personChart?.();
        personProfile.replaceChildren();
        assignments.hidden = true;
      }
      personStatus.textContent = error.message;
    }
  }

  storeSelect.addEventListener("change",()=>void load(storeSelect.value));
  surface.addEventListener("input",event=>{ if (event.target.matches("[data-store-search]")) refreshRows(); });
  surface.addEventListener("change",event=>{ if (event.target.matches("[data-store-filter],[data-store-sort]")) refreshRows(); });
  surface.addEventListener("click",event=>{
    if (event.target.closest("[data-store-attention]")) {
      const filter = surface.querySelector("[data-store-filter]");
      surface.querySelector("[data-store-search]").value = "";
      filter.value = "overdue";
      refreshRows();
      filter.focus();
      return;
    }
    const trigger = event.target.closest("[data-store-employee]");
    if (!trigger) return;
    person = data.employees.find(row=>row.id===trigger.dataset.storeEmployee);
    dialog.querySelector("h2").textContent = person.name;
    dialog.querySelector("[data-store-person-position]").textContent = person.position ?? "";
    personProfile.replaceChildren();
    assignmentRows.replaceChildren();
    assignments.hidden = true;
    assignmentFilter.value = "all";
    dialog.showModal();
    void loadPerson(0,{showProfile:true});
  });
  dialog.addEventListener("close",()=>{ personRequest++; personChart?.(); });
  assignmentFilter.addEventListener("change",()=>void loadPerson());
  assignmentRows.addEventListener("click",event=>{
    const button = event.target.closest("[data-store-assignment-page]");
    if (button) void loadPerson(Number(button.dataset.storeAssignmentPage));
  });
  void load();
  return ()=>{ storeRequest++; personRequest++; storeChart?.(); personChart?.(); };
}
