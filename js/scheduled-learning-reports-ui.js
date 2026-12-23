const learningSchedulePath = "/api/learning/report-schedules";
const scheduleKinds = { assignments: "Назначения", attempts: "Результаты тестов", materials: "Просмотры материалов" };
const scheduleDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Almaty" });
const timeOfSchedule = value => value ? scheduleDate.format(new Date(value)) : "";

export function renderScheduledLearningReports() {
  return `<section class="card settings-card">
    <h2>Отчёты по расписанию</h2>
    <p>Портал формирует выпуск за прошедшую неделю или месяц. Время запуска указано по Алматы.</p>
    <button class="btn" type="button" data-report-schedule-new>Создать расписание</button>
    <p role="status" data-report-schedule-state>Загружаем расписания…</p>
    <div data-report-schedule-list></div>
    <dialog class="shop-dialog report-schedule-dialog" data-report-schedule-dialog aria-labelledby="report-schedule-dialog-title"></dialog>
  </section>
  <section class="card settings-card">
    <h2>История выпусков</h2><div data-report-schedule-history></div>
  </section>
  <section data-report-issue hidden aria-live="polite"></section>`;
}

export function attachScheduledLearningReports(host, api, escape, statusLabels, renderResult, initialRun) {
  const info = host.querySelector("[data-report-schedule-state]");
  const list = host.querySelector("[data-report-schedule-list]");
  const history = host.querySelector("[data-report-schedule-history]");
  const editor = host.querySelector("[data-report-schedule-dialog]");
  const issue = host.querySelector("[data-report-issue]");
  const create = host.querySelector("[data-report-schedule-new]");
  let data, editing = null, activeIssue = null, request = 0;
  create.disabled = true;

  const options = (entries, current, empty) => [new Option(empty, ""), ...entries.map(([key,label]) => new Option(label,key)),
    ...(current && !entries.some(([key]) => key === current) ? [new Option("Сохранённый фильтр", current)] : [])];

  function open(schedule) {
    editing = schedule ?? null;
    const filters = schedule?.filters || {};
    editor.innerHTML = `<div class="shop-dialog-head"><h3 id="report-schedule-dialog-title">${schedule ? "Изменить расписание" : "Новое расписание"}</h3>
      <form method="dialog"><button class="small-btn" type="submit">Закрыть</button></form></div>
      <form data-report-schedule-form class="report-schedule-editor">
        <label class="form-field"><span>Название</span><input class="field" name="name" required maxlength="120" value="${escape(schedule?.name || "")}"></label>
        <label class="form-field"><span>Отчёт</span><select class="select" name="kind"></select></label>
        <label class="form-field"><span>Периодичность</span><select class="select" name="frequency">
          <option value="weekly">Каждый понедельник</option><option value="monthly">Первого числа месяца</option></select></label>
        <label class="form-field"><span>Время запуска в Алматы</span><input class="field" type="time" required name="localTime" value="${escape(schedule?.local_time || "09:00")}"></label>
        <label class="form-field"><span>Подразделение</span><select class="select" name="org"></select></label>
        <label class="form-field"><span>Курс или программа</span><select class="select" name="course"></select></label>
        <details><summary>Дополнительные фильтры</summary>
          <label class="form-field"><span>Сотрудник</span><input class="field" type="search" name="employee" maxlength="160" placeholder="ФИО или ID в портале" value="${escape(filters.employee || "")}"></label>
          <label class="form-field"><span>Должность</span><input class="field" type="search" name="position" maxlength="160" value="${escape(filters.position || "")}"></label>
          <label class="form-field"><span>Статус</span><select class="select" name="status"></select></label>
        </details>
        <label class="check-field"><input name="enabled" type="checkbox" ${schedule ? schedule.enabled ? "checked" : "" : "checked"}> Активное расписание</label>
        <p role="status" data-report-schedule-editor-message></p><button class="btn" type="submit">Сохранить расписание</button>
      </form>`;
    const form = editor.querySelector("[data-report-schedule-form]");
    const fields = form.elements;
    fields.kind.replaceChildren(...Object.entries(scheduleKinds).map(([key,label]) => new Option(label,key)));
    fields.kind.value = filters.kind || "assignments";
    fields.frequency.value = schedule?.frequency || "weekly";
    fields.org.replaceChildren(...options(data.units.map(item => [item.id,item.name]), filters.org, "Все доступные"));
    fields.org.value = filters.org || "";
    fields.course.replaceChildren(...options(data.courses.map(item => [item.id,item.title]), filters.course, "Все доступные"));
    fields.course.value = filters.course || "";
    function statuses(selected = "") {
      fields.status.replaceChildren(...options(Object.entries(statusLabels[fields.kind.value]), selected, "Любой статус"));
      fields.status.value = selected;
    }
    statuses(filters.status);
    fields.kind.addEventListener("change", () => statuses());
    editor.showModal();
    fields.name.focus();
  }

  async function load(before = "") {
    const current = ++request;
    try {
      const response = await api(`${learningSchedulePath}?${new URLSearchParams({ before })}`);
      if (current !== request || !host.isConnected) return;
      data = response;
      info.textContent = "";
      create.disabled = false;
      list.innerHTML = data.schedules.length ? `<ul class="service-items">${data.schedules.map(schedule => {
        const status = schedule.paused_reason ? "Приостановлено при изменении доступа" : !schedule.enabled ? "На паузе"
          : schedule.retry_at ? `Повтор после ${timeOfSchedule(schedule.retry_at)}` : `Следующий запуск: ${timeOfSchedule(schedule.next_run_at)}`;
        return `<li><div><strong>${escape(schedule.name)}</strong><small>${escape(status)}</small></div>
          <button class="small-btn" type="button" data-report-schedule-edit="${escape(schedule.id)}">Настроить</button></li>`;
      }).join("")}</ul>` : "<p>Расписаний пока нет.</p>";
      history.innerHTML = data.history.length ? `<ul class="service-items">${data.history.map(run => `<li>
        <div><strong>${escape(run.name)}</strong><small>${escape(run.period_from)} — ${escape(run.period_to)} · ${scheduleKinds[run.kind]}</small></div>
        <button class="small-btn" type="button" data-report-schedule-issue="${escape(run.id)}">Открыть выпуск</button></li>`).join("")}</ul>
        <div class="library-actions">${before ? '<button type="button" class="small-btn" data-report-history-page="">К новым</button>' : ""}
          ${data.next ? `<button type="button" class="small-btn" data-report-history-page="${escape(data.next)}">Ранее</button>` : ""}</div>`
        : "<p>Выпусков пока нет.</p>";
    } catch (error) { if (current === request) info.textContent = error.message; }
  }

  const closeIssue = '<button class="small-btn" type="button" data-close-report-issue>Закрыть выпуск</button>';

  function issueView(runId, offset = 0) {
    const path = `${learningSchedulePath}/runs/${encodeURIComponent(runId)}`;
    const entry = { runId };
    activeIssue = entry;
    issue.hidden = false;
    issue.textContent = "Загружаем выпуск…";
    void api(`${path}?offset=${offset}`).then(result => {
      if (activeIssue !== entry || !host.isConnected) return;
      if (offset && !result.rows.length) { issueView(runId); return; }
      const {run} = result;
      issue.innerHTML = `<div class="section-title"><h2 tabindex="-1">${escape(run.name)}</h2>${closeIssue}</div>
        <p>${escape(run.period_from)} — ${escape(run.period_to)} · сформирован ${timeOfSchedule(run.created_at)}</p>
        ${renderResult(run.kind, result, path)}`;
      if (!offset) issue.querySelector("h2").focus();
    }).catch(error => {
      if (activeIssue !== entry || !host.isConnected) return;
      issue.innerHTML = `<div class="card info-card"><p>${escape(error.message)}</p>${closeIssue}</div>`;
      issue.querySelector("button").focus();
    });
  }

  create.addEventListener("click", () => open(null));
  list.addEventListener("click", event => {
    const id = event.target.closest("[data-report-schedule-edit]")?.dataset.reportScheduleEdit;
    if (id) open(data.schedules.find(schedule => schedule.id === id));
  });
  history.addEventListener("click", event => {
    const id = event.target.closest("[data-report-schedule-issue]")?.dataset.reportScheduleIssue;
    const page = event.target.closest("[data-report-history-page]");
    if (id) issueView(id);
    if (page) void load(page.dataset.reportHistoryPage);
  });
  issue.addEventListener("click", event => {
    const page = event.target.closest("[data-report-page]");
    if (page && activeIssue) issueView(activeIssue.runId, Number(page.dataset.reportPage));
    if (event.target.closest("[data-close-report-issue]")) { issue.hidden = true; activeIssue = null; }
  });
  editor.addEventListener("submit", async event => {
    const form = event.target;
    if (!form.matches("[data-report-schedule-form]")) return;
    event.preventDefault();
    const field = form.elements, button = form.querySelector("button");
    const message = form.querySelector("[data-report-schedule-editor-message]");
    button.disabled = true;
    try {
      const path = editing ? `${learningSchedulePath}/${encodeURIComponent(editing.id)}` : learningSchedulePath;
      await api(path, { method: editing ? "PUT" : "POST", body: JSON.stringify({
        revision: editing?.revision, name: field.name.value, frequency: field.frequency.value, localTime: field.localTime.value,
        enabled: field.enabled.checked, filters: Object.fromEntries(
          ["kind","org","course","status","employee","position"].map(key => [key, field[key].value])),
      }) });
      editor.close();
      await load();
      info.textContent = "Расписание сохранено.";
    } catch (error) { (editor.open ? message : info).textContent = error.message; }
    finally { button.disabled = false; }
  });
  void load();
  if (initialRun) issueView(initialRun);
}
