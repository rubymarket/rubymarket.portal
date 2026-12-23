import { attachScheduledLearningReports, renderScheduledLearningReports } from "./scheduled-learning-reports-ui.js";
import { attachStoreAnalytics, renderStoreAnalytics } from "./learning-store-analytics-ui.js";

const reportEscape = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const reportDateFormat = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short",
});
const reportDayFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", dateStyle: "short" });
const indexFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
const indexValue = value => value == null ? "Нет данных" : `${indexFormat.format(value)}%`;
const reportDate = value => {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? reportDateFormat.format(date) : "—";
};
const reportDuration = seconds => {
  if (seconds == null) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours && `${hours} ч`, minutes && `${minutes} мин`, seconds % 60 && `${seconds % 60} сек`].filter(Boolean).join(" ") || "0 сек";
};

const reportUi = {
  assignments: {
    statuses: { assigned: "Назначено", in_progress: "В процессе", completed: "Завершено", overdue: "Просрочено", cancelled: "Закрыто" },
    headers: ["Курс или программа", "Дата назначения", "Срок", "Завершено", "Статус", "Прогресс"],
    describe: "Период применяется к дате назначения. Статус и прогресс отражают текущее состояние назначений из выборки.",
    cells: row => [reportTitle(row), reportDate(row.occurred_at), reportDate(row.due_at), reportDate(row.completed_at),
      reportUi.assignments.statuses[row.status], `${row.progress}%`],
    cards: row => [
      ["Назначений", row.assigned], ["Завершено", row.completed], ["Просрочено", row.overdue],
      ["Завершено в срок", `${row.onTime} из ${row.completedWithDeadline}`],
    ],
  },
  attempts: {
    statuses: { passed: "Сдан", failed: "Не сдан", voided: "Исключена" },
    headers: ["Тест", "Дата сдачи", "Попытка", "Статус", "Баллы теста", "В зачёте", "Время", "Бонус"],
    describe: "Период применяется к дате сдачи. Средний результат считается по зачтённым попыткам. Исключённые попытки доступны в истории.",
    cells: row => [reportTitle(row), reportDate(row.occurred_at), String(row.attempt_number), reportUi.attempts.statuses[row.status],
      `${row.score_percent}%`, row.counted ? "Да" : "Нет", reportDuration(row.duration_seconds), String(row.bonus_points_awarded)],
    cards: row => [["Попыток", row.submitted], ["Успешных", row.passed],
      ["Средний результат", row.averageScore == null ? "—" : `${row.averageScore}%`], ["Время тестов", reportDuration(row.durationSeconds)]],
  },
  materials: {
    statuses: { open: "Открытие", progress: "Время в окне просмотра", complete: "Ознакомление", studied:"Изучено", download: "Скачивание",
      scorm_completed: "SCORM завершён", scorm_in_progress: "SCORM в процессе", scorm_failed: "SCORM не пройден",
      scorm_package_completed: "Пакет SCORM зачтён", scorm_package_in_progress: "Пакет SCORM в процессе",
      scorm_package_failed: "Пакет SCORM не пройден", scorm_attempt_retried:"SCORM · назначена новая попытка" },
    headers: ["Материал", "Дата события", "Действие", "Время", "Результат SCORM"],
    describe: "Период применяется к дате события. Для SCORM доступны результаты блоков, предыдущие попытки и итог пакета, если он рассчитывается по правилам курса.",
    cells: row => [reportTitle(row), reportDate(row.occurred_at), reportUi.materials.statuses[row.status],
      row.status === "progress" || row.record_type === "scorm" || row.record_type === "scorm_attempt" ? reportDuration(row.duration_seconds) : "—",
      row.score_percent == null ? "—" : `${row.score_percent}%`],
    cards: row => [["Открытия", row.views], ["Ознакомления", row.completed], ["Изучено",row.studied ?? 0], ["Время просмотров", reportDuration(row.durationSeconds)]],
  },
  "library-reviews": {
    statuses:{pending:"Ожидает подтверждения",overdue:"Просрочено",confirmed:"Подтверждено",unavailable:"Доступ закрыт"},
    headers:["Материал","Дата назначения","Срок","Статус","Дата подтверждения"],
    describe:"Даты фильтруют назначения. Просроченные входят в число ожидающих. Подтверждения сохраняются после изменения доступа.",
    cells:row=>[reportTitle(row),reportDate(row.occurred_at),reportDate(row.due_at),reportUi["library-reviews"].statuses[row.status],reportDate(row.acknowledged_at)],
    cards:row=>[["Назначено",row.total],["Ожидают подтверждения",row.pending],["В том числе просрочено",row.overdue],
      ["Подтверждено",row.confirmed],["Доступ закрыт",row.unavailable]],
  },
  indices: {
    statuses: {},
    headers: ["Индекс знаний (KI)", "Индекс дисциплины (DI)", "Текущая неделя", "Покрытие учебной базы"],
    describe: "Индексы рассчитаны на текущий момент. DI учитывает обязательные блоки за последние 12 завершённых недель по времени Алматы.",
    cells: ({ knowledge, discipline, currentWeek, coverage }) => [
      `<strong>${indexValue(knowledge.value)}</strong>${knowledge.goals ? `<small>Учебных целей: ${knowledge.goals}</small>` : ""}`,
      `<strong>${indexValue(discipline.value)}</strong>${discipline.blocks ? `<small>В срок: ${discipline.onTime} из ${discipline.blocks} блоков</small>` : ""}`,
      currentWeek.total ? `<strong>${currentWeek.completed} из ${currentWeek.total}</strong><small>Выполнено</small>` : "Нет назначений",
      `<strong>${indexValue(coverage.value)}</strong>${coverage.total ? `<small>Изученные темы · ${coverage.studied} из ${coverage.total}</small>` : ""}`,
    ],
    cards: row => [["Сотрудников", row.total]],
  },
};

function reportTitle(row) {
  return `<strong>${reportEscape(row.title)}</strong>${row.version ? `<small>Версия ${row.version}</small>` : ""}`;
}

export function renderLearningReports({storeManager=false}={}) {
  return `<div id="learning-reports">
    <nav class="shop-navigation" aria-label="Режим отчётности">
      ${storeManager ? '<button class="small-btn" type="button" data-report-mode="store" aria-pressed="true">Мой магазин</button>' : ""}
      <button class="small-btn" type="button" data-report-mode="manual" aria-pressed="${!storeManager}">Разовый отчёт</button>
      <button class="small-btn" type="button" data-report-mode="scheduled" aria-pressed="false">По расписанию</button>
      <button class="small-btn" type="button" data-report-mode="weekly-overdue" aria-pressed="false">Просроченные пакеты</button>
    </nav>
    ${storeManager ? `<div data-learning-report-store>${renderStoreAnalytics()}</div>` : ""}
    <div data-learning-report-manual>
    <form class="card settings-card report-filters">
      <label class="form-field"><span>Отчёт</span><select name="kind" class="select">
        <option value="assignments">Назначения</option><option value="attempts">Результаты тестов</option>
        <option value="materials">Просмотры материалов</option><option value="library-reviews">Обязательные ознакомления</option>
        <option value="indices">Индексы обучения</option></select></label>
      <label class="form-field"><span>Сотрудник</span><input name="employee" class="field" type="search" maxlength="160" placeholder="ФИО или ID в портале"></label>
      <label class="form-field"><span>Должность</span><input name="position" class="field" type="search" maxlength="160"></label>
      <label class="form-field" data-report-event-filter><span>Дата с</span><input name="from" class="field" type="date"></label>
      <label class="form-field" data-report-event-filter><span>Дата по</span><input name="to" class="field" type="date"></label>
      <label class="form-field"><span>Подразделение</span><select name="org" class="select"><option value="">Все доступные</option></select></label>
      <label class="form-field"><span>Представление</span><select name="group" class="select">
        <option value="">Отдельные записи</option><option value="unit">По подразделениям</option></select></label>
      <label class="form-field" data-report-event-filter data-report-course-filter><span>Курс или программа</span><select name="course" class="select"><option value="">Все доступные</option></select></label>
      <label class="form-field" data-report-event-filter data-report-material-filter hidden><span>Название материала</span><input name="material" class="field" type="search" maxlength="160" disabled></label>
      <label class="form-field" data-report-event-filter><span>Статус</span><select name="status" class="select"></select></label>
      <div class="report-actions"><button class="btn" type="submit">Показать отчёт</button><button type="reset" class="small-btn">Сбросить</button></div>
    </form>
    <p class="hint" data-report-date-hint>Даты указаны по времени Алматы. Пустые даты показывают всю доступную историю.</p>
    <p data-report-description class="hint"></p>
    <div data-report-message role="status"></div>
    <div data-report-result></div>
    </div>
    <div data-learning-report-scheduled hidden>${renderScheduledLearningReports()}</div>
    <section class="card settings-card" data-learning-report-overdue hidden>
      <p class="hint">Незавершённые обязательные блоки со сроком за последние 12 недель. Показаны только доступные вам сотрудники.</p>
      <form class="report-filters">
        <label class="form-field"><span>Сотрудник</span><input name="employee" class="field" type="search" maxlength="160" placeholder="ФИО или ID в портале"></label>
        <div class="form-field"><label for="weekly-overdue-unit">Подразделение</label>
          <select id="weekly-overdue-unit" name="org" class="select"><option value="">Все доступные</option></select></div>
        <div class="form-field"><label for="weekly-overdue-block">Незавершённый блок</label>
          <select id="weekly-overdue-block" name="block" class="select">
          <option value="">Все типы</option><option value="route">Обязательный маршрут</option>
          <option value="interval">Интервальная проверка</option><option value="quarterly">Квартальный контроль</option>
          <option value="case">Практический кейс</option></select></div>
        <div class="report-actions"><button class="btn" type="submit">Показать отчёт</button><button class="small-btn" type="reset">Сбросить</button></div>
      </form>
      <p data-overdue-options-error role="alert" hidden></p>
      <p role="status"></p>
      <div data-overdue-result></div>
    </section>
  </div>`;
}

function reportResults(kind, data, applied, downloadBase = "/api/learning/reports") {
  const { rows, summary, offset, pageSize } = data;
  const display = reportUi[kind];
  const indices = kind === "indices";
  const period = indices ? reportDayFormat.formatRange(new Date(data.weekStart), new Date(data.weekThrough)) : "";
  const range = summary.total ? `${offset + 1}–${offset + rows.length} из ${summary.total}` : "0 записей";
  const download = new URLSearchParams(applied);
  download.set("format", "csv");
  const headers = ["Сотрудник", "Подразделение и должность", ...display.headers, ...(kind === "attempts" ? ["Результат"] : [])];
  const body = rows.map(row => `<tr>
    <td><strong>${reportEscape(row.full_name)}</strong><small>${reportEscape(row.employee_id)}${row.employment_status === "inactive" ? " · Архив" : ""}</small></td>
    <td>${reportEscape(row.org_name || "—")}<small>${reportEscape(row.position_title || "—")}${indices || row.historical_org ? "" : " · текущие данные"}</small></td>
    ${display.cells(row).map(cell => `<td>${cell ?? "—"}</td>`).join("")}
    ${kind === "attempts" ? `<td><button type="button" class="small-btn" data-action="staff-attempt-review" data-report-readonly data-id="${reportEscape(row.id)}">Открыть результат</button></td>` : ""}
  </tr>`).join("");
  return `<div class="result-summary report-summary">${display.cards(summary).map(([name, value]) => `<div><small>${name}</small><b>${reportEscape(value)}</b></div>`).join("")}</div>
    <div class="report-toolbar"><span>${range}${period ? ` · Неделя ${period}` : ""}</span><a class="btn btn-outline" href="${downloadBase}?${reportEscape(download)}">Выгрузить CSV</a></div>
    ${rows.length ? `<div class="table-wrap report-table" tabindex="0" role="region" aria-label="Таблица отчёта">
      <table><thead><tr>${headers.map(header => `<th scope="col">${header}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`
      : `<div class="card info-card">${indices ? "По выбранным фильтрам сотрудников нет." : "За выбранный период записей нет."}</div>`}
    ${reportPaging(summary.total,rows.length,pageSize,offset)}`;
}

function reportIndexTeam(data, applied) {
  const {summary} = data;
  const {headers} = reportUi.indices;
  const period = reportDayFormat.formatRange(new Date(data.weekStart), new Date(data.weekThrough));
  const download = new URLSearchParams(applied);
  download.set("format","csv");
  const indices = [[headers[0],summary.knowledge],[headers[1],summary.discipline],[headers[3],summary.coverage]];
  const week = summary.currentWeek;
  return `<section aria-label="Сводка по выбранным сотрудникам">
    <p class="hint">Средние значения рассчитаны по сотрудникам, у которых есть данные по показателю. Текущая неделя показывает общее число выполненных блоков.</p>
    <div class="result-summary report-summary">
      <div><small>Сотрудников</small><b>${summary.total}</b></div>
      ${indices.map(([name,index])=>`<div><small>${name}</small><b>${indexValue(index.value)}</b>
        <small>Есть данные у ${index.people} из ${summary.total}</small></div>`).join("")}
      <div><small>${headers[2]}</small><b>${week.total ? `${week.completed} из ${week.total}` : "Нет назначений"}</b></div>
    </div>
    <div class="report-toolbar"><span>Неделя ${period}</span><a class="btn btn-outline" href="/api/learning/reports?${reportEscape(download)}">Выгрузить CSV</a></div>
  </section>`;
}

function reportPaging(total,length,pageSize,offset) {
  if (total<=pageSize) return "";
  return `<nav class="report-toolbar" aria-label="Страницы отчёта">
    <button type="button" class="small-btn" data-report-page="${Math.max(0,offset-pageSize)}" ${offset?"":"disabled"}>Назад</button>
    <button type="button" class="small-btn" data-report-page="${offset+pageSize}" ${offset+length<total?"":"disabled"}>Далее</button>
  </nav>`;
}

function reportUnitResults(kind,data,applied) {
  const {rows,summary,offset,pageSize,groupCount}=data;
  const display=reportUi[kind];
  const download=new URLSearchParams(applied);
  download.set("format","csv");
  const headers=["Подразделение","Сотрудников",...display.cards(summary).map(([label])=>label),"Записи"];
  const items=rows.map(row=>{
    const repeated=row.sameNameCount>1 && row.unit_code;
    const unitLabel=repeated?`${row.unit_name} · ${row.unit_code}`:row.unit_name;
    return `<tr><th scope="row">${reportEscape(row.unit_name)}
    ${repeated?`<small>Код ${reportEscape(row.unit_code)}</small>`:""}
    ${row.withoutSnapshot?`<small>Без снимка: ${row.withoutSnapshot}</small>`:""}</th><td>${row.people}</td>
    ${display.cards(row).map(([,value])=>`<td>${reportEscape(value)}</td>`).join("")}
    <td><button type="button" class="small-btn" data-report-unit="${reportEscape(row.unit_key)}" data-report-unit-name="${reportEscape(unitLabel)}"
      aria-label="Открыть записи: ${reportEscape(unitLabel)}">Открыть записи</button></td></tr>`;
  }).join("");
  return `<div class="report-toolbar">
      <span>${groupCount?`Подразделения ${offset+1}–${offset+rows.length} из ${groupCount}`:"0 подразделений"}</span>
      <a class="btn btn-outline" href="/api/learning/reports?${reportEscape(download)}">Выгрузить сводку CSV</a>
    </div>
    <p class="hint">Подразделение берётся на дату события. Если исторического снимка нет, используются текущие данные сотрудника.</p>
    ${rows.length?`<div class="table-wrap report-table" tabindex="0" role="region" aria-label="Сводка по подразделениям">
      <table><thead><tr>${headers.map(header=>`<th scope="col">${header}</th>`).join("")}</tr></thead><tbody>${items}</tbody></table></div>`
      :`<div class="card info-card">За выбранный период записей нет.</div>`}
    ${reportPaging(groupCount,rows.length,pageSize,offset)}`;
}

function attachWeeklyOverdue(pane, api) {
  const form = pane.querySelector("form");
  const status = pane.querySelector("[role=status]");
  const result = pane.querySelector("[data-overdue-result]");
  const base = "/api/learning/reports/weekly-overdue";
  let request = 0;
  let applied = new URLSearchParams();
  async function load(offset=0) {
    const current = ++request;
    const query = new URLSearchParams(applied);
    query.set("offset",String(offset));
    result.setAttribute("aria-busy","true");
    status.textContent = "Загружаем просроченные пакеты…";
    try {
      const { rows,next,pageSize } = await api(`${base}?${query}`);
      if (current !== request || !pane.isConnected) return;
      if (!rows.length && offset) { await load(); return; }
      status.textContent = rows.length ? "" : applied.size ? "По выбранным фильтрам просроченных пакетов нет." : "Просроченных пакетов нет.";
      const download = new URLSearchParams(applied);
      download.set("format","csv");
      const items = rows.map(row=>{
        const blocks = [
          row.routes && `Обязательные маршруты (${row.routes})`,
          row.review_kind === "quarterly" ? "Квартальный контроль" : row.review_kind && "Интервальная проверка",
          row.practical && "Практический кейс",
        ].filter(Boolean).join(", ");
        return `<tr><th scope="row">${reportEscape(row.full_name)}<small>${reportEscape(row.employee_id)}</small></th>
          <td>${reportEscape(row.unit_name || "—")}</td>
          <td>${reportEscape(reportDayFormat.format(new Date(row.weekStart)))}</td>
          <td>${reportEscape(reportDate(Date.parse(row.deadline)-1))}</td>
          <td>${reportEscape(blocks)}${row.routeTitles.length ? `<small>${reportEscape(row.routeTitles.join(" · "))}</small>` : ""}</td></tr>`;
      });
      result.innerHTML = `<div class="report-toolbar"><a class="btn btn-outline" href="${base}?${reportEscape(download)}">Выгрузить CSV</a></div>
        ${items.length ? `<div class="table-wrap report-table" tabindex="0" role="region" aria-label="Просроченные недельные пакеты">
        <table><thead><tr><th scope="col">Сотрудник</th><th scope="col">Подразделение</th>
        <th scope="col">Неделя пакета</th><th scope="col">Срок по Алматы</th><th scope="col">Незавершённые блоки</th></tr></thead>
        <tbody>${items.join("")}</tbody></table></div>` : ""}
        ${offset || next != null ? `<nav class="report-toolbar" aria-label="Страницы отчёта">
        <button class="small-btn" type="button" data-overdue-offset="${Math.max(0,offset-pageSize)}" ${offset ? "" : "disabled"}>Назад</button>
        <button class="small-btn" type="button" data-overdue-offset="${next ?? 0}" ${next == null ? "disabled" : ""}>Далее</button></nav>` : ""}`;
    } catch (error) {
      if (current !== request) return;
      status.textContent = error.message;
      result.replaceChildren();
    } finally { if (current === request) result.setAttribute("aria-busy","false"); }
  }
  form.addEventListener("submit",event=>{
    event.preventDefault();
    applied = new URLSearchParams([...new FormData(form)].filter(([, value]) => value));
    void load();
  });
  form.addEventListener("reset",()=>{
    applied = new URLSearchParams();
    void load();
  });
  result.addEventListener("click",event=>{
    if (result.getAttribute("aria-busy")==="true") { event.preventDefault(); return; }
    const button = event.target.closest("[data-overdue-offset]");
    if (button) void load(Number(button.dataset.overdueOffset));
  });
  void api("/api/learning/reports/options?kind=weekly-overdue").then(({units})=>{
    form.elements.org.append(...units.map(unit=>new Option(unit.name,unit.id)));
  }).catch(error=>{
    const message = pane.querySelector("[data-overdue-options-error]");
    message.textContent = error.message;
    message.hidden = false;
  });
  void load();
}

export function attachLearningReports(host, api, { mode, initialRun, onModeChanged } = {}) {
  if (!host) return;
  const manual = host.querySelector("[data-learning-report-manual]");
  const planned = host.querySelector("[data-learning-report-scheduled]");
  const overdue = host.querySelector("[data-learning-report-overdue]");
  const store = host.querySelector("[data-learning-report-store]");
  const form = manual.querySelector("form");
  const description = host.querySelector("[data-report-description]");
  const dateHint = host.querySelector("[data-report-date-hint]");
  const message = host.querySelector("[data-report-message]");
  const result = host.querySelector("[data-report-result]");
  let applied = new URLSearchParams();
  let drill = null;
  let request = 0;

  function updateFilters() {
    const kind = form.elements.kind.value;
    const { statuses, describe } = reportUi[kind];
    const indices = kind === "indices";
    const library = kind === "library-reviews";
    for (const field of form.querySelectorAll("[data-report-event-filter]")) {
      const hidden = indices || (library && field.hasAttribute("data-report-course-filter")) || (!library && field.hasAttribute("data-report-material-filter"));
      field.hidden = hidden;
      field.querySelector("input, select").disabled = hidden;
    }
    const group = form.elements.group;
    const previousGroup = group.value;
    const grouped = indices ? new Option("Сводка по выборке", "team") : new Option("По подразделениям", "unit");
    group.replaceChildren(new Option(indices ? "По сотрудникам" : "Отдельные записи", ""), grouped);
    group.value = previousGroup === grouped.value ? previousGroup : "";
    dateHint.hidden = indices;
    form.elements.status.replaceChildren(new Option("Любой статус", ""),
      ...Object.entries(statuses).map(([value, label]) => new Option(label, value)));
    description.textContent = describe;
  }

  async function load(offset = 0) {
    const id = ++request;
    const query = new URLSearchParams(applied);
    query.set("offset", String(offset));
    result.replaceChildren();
    message.textContent = "Загружаем отчёт…";
    try {
      const data = await api(`/api/learning/reports?${query}`);
      if (id !== request || !host.isConnected) return;
      if (data.rows && !data.rows.length && offset) { await load(0); return; }
      const kind=query.get("kind")||"assignments";
      const group=query.get("group");
      const breadcrumb=drill?`<div class="report-toolbar"><button class="small-btn" type="button" data-report-unit-back>К сводке</button>
        <strong>${reportEscape(drill.name)}</strong></div>`:"";
      result.innerHTML = group==="team" ? reportIndexTeam(data,applied)
        : group==="unit" ? reportUnitResults(kind,data,applied) : breadcrumb+reportResults(kind,data,applied);
      message.textContent = "";
    } catch (error) {
      if (id === request) message.textContent = error.message;
    }
  }

  function applyFilters() {
    drill=null;
    applied = new URLSearchParams([...new FormData(form)].filter(([, value]) => value));
    void load();
  }
  updateFilters();
  form.addEventListener("submit", event => { event.preventDefault(); applyFilters(); });
  form.addEventListener("reset", () => setTimeout(() => { updateFilters(); applyFilters(); }, 0));
  form.elements.kind.addEventListener("change", () => { updateFilters(); applyFilters(); });
  result.addEventListener("click", event => {
    const unit=event.target.closest("[data-report-unit]");
    if (unit) {
      drill={name:unit.dataset.reportUnitName,previous:applied};
      applied=new URLSearchParams(applied);
      applied.delete("group");
      applied.set("unit",unit.dataset.reportUnit);
      form.elements.group.value="";
      void load();
      return;
    }
    if (drill && event.target.closest("[data-report-unit-back]")) {
      applied=drill.previous;
      drill=null;
      form.elements.group.value="unit";
      void load();
      return;
    }
    const page = event.target.closest("[data-report-page]");
    if (page) void load(Number(page.dataset.reportPage));
  });
  let manualInitialized = false, plannedInitialized = false, overdueInitialized = false, detachStore;
  function selectMode(next) {
    manual.hidden = next !== "manual";
    planned.hidden = next !== "scheduled";
    overdue.hidden = next !== "weekly-overdue";
    if (store) {
      store.hidden = next !== "store";
      if (!store.hidden && !detachStore) detachStore = attachStoreAnalytics(store.querySelector("[data-store-analytics]"),api,reportEscape);
    }
    for (const button of host.querySelectorAll("[data-report-mode]")) {
      button.setAttribute("aria-pressed", String(button.dataset.reportMode === next));
    }
    if (next === "weekly-overdue" && !overdueInitialized) {
      overdueInitialized = true;
      attachWeeklyOverdue(overdue,api);
    }
    if (next === "scheduled" && !plannedInitialized) {
      plannedInitialized = true;
      attachScheduledLearningReports(planned, api, reportEscape,
        Object.fromEntries(Object.entries(reportUi).map(([kind, view]) => [kind, view.statuses])),
        (kind, data, path) => reportResults(kind, data, new URLSearchParams(), path), initialRun);
    }
    if (next === "manual" && !manualInitialized) {
      manualInitialized = true;
      void api("/api/learning/reports/options").then(({ courses, units }) => {
        form.elements.org.append(...units.map(unit => new Option(unit.name, unit.id)));
        form.elements.course.append(...courses.map(course => new Option(course.title, course.id)));
      }).catch(error => { description.textContent = error.message; });
      applyFilters();
    }
  }
  host.addEventListener("click", event => {
    const button = event.target.closest("[data-report-mode]");
    if (!button) return;
    selectMode(button.dataset.reportMode);
    onModeChanged?.(button.dataset.reportMode);
  });
  selectMode(mode && (mode!=="store" || store) ? mode : store ? "store" : "manual");
  return ()=>detachStore?.();
}
