import { attachLearningIndexHistory, renderLearningIndexHistory } from "./learning-index-history-ui.js";

const states = {retained:"Закреплено",practicing:"Закрепляется",needsPractice:"Требует закрепления",unassessed:"Не оценено"};
const number = new Intl.NumberFormat("ru-RU",{maximumFractionDigits:1});
export const learningPercent = value => Number.isFinite(value) ? `${number.format(value)}%` : "Нет данных";
const percent = learningPercent;
const share = (count,total) => total ? count*100/total : null;

export function knowledgeLegend(knowledge) {
  if (!knowledge?.total) return "";
  return `<dl class="home-knowledge-legend">${Object.entries(states).map(([state,name])=>
    `<dt><span class="personal-learning-dot" data-knowledge-state="${state}"></span>${name}</dt><dd>${knowledge.counts[state]}</dd>`
  ).join("")}</dl>`;
}

export function knowledgeRing(knowledge) {
  if (!knowledge?.total) return '<div class="learning-kpi-ring" role="img" aria-label="Индекс знаний — нет данных"><strong>—</strong><small>Индекс знаний</small></div>';
  const {retained,practicing,needsPractice} = knowledge.counts;
  const width = count => share(count,knowledge.total);
  const label = percent(knowledge.value);
  const counts = Object.entries(states).map(([state,name])=>`${name}: ${knowledge.counts[state]}`).join(". ");
  return `<div class="learning-kpi-ring has-knowledge" role="img"
    style="--ki-retained:${width(retained)}%;--ki-practicing:${width(retained+practicing)}%;--ki-practice:${width(retained+practicing+needsPractice)}%"
    aria-label="Индекс знаний ${label}. ${counts}."><strong>${label}</strong><small>Индекс знаний</small></div>`;
}

export function renderPersonalLearning() {
  return `<section class="card settings-card personal-learning" data-personal-learning>
    <p data-personal-loading role="status">Загружаем учебные показатели…</p>
    <button type="button" class="small-btn" data-personal-retry hidden>Повторить</button>
    <div data-personal-results></div>
  </section>`;
}

export function knowledgeMap(knowledge) {
  return `<div class="personal-knowledge-map">${knowledgeRing(knowledge)}
    ${knowledge.total ? `<dl>${Object.entries(states).map(([state,label])=>`<div>
      <dt><span class="personal-learning-dot" data-knowledge-state="${state}"></span>${label}</dt>
      <dd>${percent(share(knowledge.counts[state],knowledge.total))}</dd></div>`).join("")}</dl>` :
    "<p>Карта появится, когда появятся актуальные учебные цели.</p>"}</div>`;
}

export function personalLearningMarkup({knowledge,categories,coverage,discipline,currentWeek,stats},escape,{readOnly=false}={}) {
  const weekValue = percent(currentWeek.total ? Math.round(100*currentWeek.completed/currentWeek.total) : null);
  return `<div class="personal-learning-metrics" aria-label="Показатели обучения">
    <div><span>Индекс знаний</span><strong data-learning-ki>${percent(knowledge.value)}</strong>
      <small>${knowledge.total ? `Учебных целей: ${knowledge.total}` : "Нет актуальных целей"}</small></div>
    <div><span>Дисциплина</span><strong data-learning-di>${percent(discipline.value)}</strong><small>За 12 завершённых недель</small></div>
    <div><span>Текущая неделя</span><strong data-learning-week>${weekValue}</strong>
      <small>${currentWeek.total ? `Выполнено ${currentWeek.completed} из ${currentWeek.total}` : "Нет назначенных блоков"}</small>
      ${readOnly ? "" : '<a class="text-link" href="#learning-current-week" data-personal-week>Открыть пакет</a>'}</div>
  </div>
  <section class="personal-learning-section" aria-labelledby="personal-knowledge-heading">
    <h2 id="personal-knowledge-heading">Карта знаний</h2>
    ${knowledgeMap(knowledge)}
    ${knowledge.total ? `<details data-personal-detail="goals"><summary>Учебные цели · ${knowledge.total}</summary>
      <ul class="service-items">${knowledge.goals.map(goal=>`<li><div><strong>${escape(goal.title)}</strong>
      <small>${escape(goal.cellTitle)} · ${states[goal.state]}</small></div></li>`).join("")}</ul></details>` : ""}
  </section>
  <section class="personal-learning-section" aria-labelledby="personal-category-heading">
    <h2 id="personal-category-heading">Знания по категориям</h2>
    ${categories.length ? `<ul class="personal-learning-categories">${categories.map(category=>`<li>
      <div><strong>${escape(category.name)}</strong><span>${percent(category.value)}</span></div>
      <progress max="100" value="${category.value}" aria-label="${escape(category.name)}"></progress>
    </li>`).join("")}</ul>` : "<p>Актуальных учебных целей по категориям пока нет.</p>"}
  </section>
  ${renderLearningIndexHistory()}
  <section class="personal-learning-section" aria-labelledby="personal-learning-stats">
    <h2 id="personal-learning-stats">${readOnly ? "Статистика сотрудника" : "Моя статистика"}</h2>
    <dl class="personal-learning-stats">
      <div><dt>Изученные темы</dt><dd>${coverage.total ? `${coverage.studied} из ${coverage.total}` : "Нет доступных тем"}</dd></div>
      <div><dt>Самостоятельно завершено курсов и маршрутов</dt><dd>${number.format(stats.selfCompleted)}</dd></div>
      <div><dt>Учебных целей закреплено</dt><dd>${percent(share(knowledge.counts.retained,knowledge.total))}</dd></div>
      <div><dt>Обязательных блоков выполнено в срок</dt><dd>${percent(share(discipline.onTime,discipline.blocks))}</dd></div>
      <div><dt>Пакетов подряд выполнено в срок</dt><dd>${discipline.weeks ? discipline.streak : "Нет данных"}</dd></div>
      <div><dt>Просроченные назначения</dt><dd>${stats.overdue}</dd></div>
    </dl>
    <p class="hint">Своевременность и серия пакетов рассчитаны за последние 12 завершённых недель.</p>
    <section aria-labelledby="learning-coverage-heading">
      <h3 id="learning-coverage-heading">Покрытие учебной базы <strong>${percent(coverage.value)}</strong></h3>
      ${coverage.total ? `<p>Изученные темы · ${coverage.studied} из ${coverage.total}</p>
        <details data-personal-detail="coverage"><summary>Посмотреть темы</summary>
          <ul class="service-items">${coverage.topics.map(topic=>`<li><div><strong>${escape(topic.title)}</strong>
            <small>Версия ${topic.version} · ${topic.studiedAt ? "Изучена" : "Предстоит изучить"}</small></div></li>`).join("")}</ul>
        </details>` : "<p>Доступных учебных тем пока нет.</p>"}
    </section>
  </section>`;
}

export function attachPersonalLearning(host,api,escape) {
  const message = host.querySelector("[data-personal-loading]");
  const retry = host.querySelector("[data-personal-retry]");
  const results = host.querySelector("[data-personal-results]");
  let stopChart, months = 6, sequence = 0;
  async function refresh() {
    const request = ++sequence;
    if (!results.children.length) message.textContent = "Загружаем учебные показатели…";
    retry.hidden = true;
    try {
      const data = await api("/api/learning/profile");
      if (!host.isConnected || request!==sequence) return;
      const open = new Set([...results.querySelectorAll("details[open][data-personal-detail]")]
        .map(detail=>detail.dataset.personalDetail));
      stopChart?.();
      results.innerHTML = personalLearningMarkup(data,escape);
      for (const detail of results.querySelectorAll("details[data-personal-detail]")) {
        detail.open = open.has(detail.dataset.personalDetail);
      }
      stopChart = attachLearningIndexHistory(results.querySelector(".learning-index-history"),data.history,data.currentWeek.start,
        escape,{months,onPeriodChange:value=>{ months = value; }});
      message.textContent = "";
    } catch (error) {
      if (!host.isConnected || request!==sequence) return;
      message.textContent = error.message;
      retry.hidden = false;
    }
  }
  host.addEventListener("click",event=>{
    if (!event.target.closest("[data-personal-week]")) return;
    event.preventDefault();
    const week = document.querySelector("#learning-current-week");
    week.querySelector("h2")?.focus({preventScroll:true});
    week.scrollIntoView({block:"start"});
  });
  retry.addEventListener("click",()=>void refresh());
  void refresh();
  return {refresh,detach:()=>stopChart?.()};
}
