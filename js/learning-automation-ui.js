const automationPath = "/api/learning/manage/automation";
const automationEvents = { hire: "Приём или повторный приём", transfer: "Перевод", recurring: "Регулярный цикл" };
const automationStates = { pending: "В очереди", assigned: "Назначено", skipped: "Пропущено", error: "Ошибка" };
const automationClock = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short" });

export function renderLearningAutomation() {
  return `<section class="card settings-card">
    <div class="management-toolbar"><button type="button" class="btn" data-automation-action="new" disabled>Создать правило</button>
      <button type="button" class="small-btn" data-automation-action="reload">Обновить</button></div>
    <p>Настройте обучение при приёме, переводе или по расписанию. При изменении правила уже созданные назначения сохраняют прежние сроки.</p>
    <p data-automation-message role="status"></p><div data-automation-editor></div><div data-automation-rules></div>
  </section><section class="card settings-card">
    <h3>Последние события</h3><div data-automation-history>Загружаем журнал…</div>
  </section>`;
}

export function attachLearningAutomation(host, api, escape) {
  const message = host.querySelector("[data-automation-message]");
  const editor = host.querySelector("[data-automation-editor]");
  const rulesHost = host.querySelector("[data-automation-rules]");
  const historyHost = host.querySelector("[data-automation-history]");
  let data;
  let busy = false;
  const option = (id, title, selected) => `<option value="${escape(id)}" ${id === selected ? "selected" : ""}>${escape(title)}</option>`;

  async function load() {
    const [rules, history] = await Promise.all([api(automationPath), api(`${automationPath}/history`)]);
    data = rules;
    host.querySelector('[data-automation-action="new"]').disabled = !data.courses.length;
    rulesHost.innerHTML = data.rules.length ? `<div class="management-catalog-list">${data.rules.map(rule => `<article class="management-catalog-row">
      <div><h4>${escape(rule.title)}</h4><p>${automationEvents[rule.trigger_type]} · ${escape(rule.course_title)}</p>
      <small>${escape(rule.org_name || "Все подразделения")} · ${escape(rule.position_title || "Все должности")} · срок ${rule.due_days} дн.</small></div>
      <div class="management-catalog-status"><span class="status ${rule.enabled ? "ok" : ""}">${rule.enabled ? "Включено" : "На паузе"}</span>
      <small>Версия ${rule.version}${rule.enabled && rule.next_run_on ? ` · запуск с ${escape(rule.next_run_on)}` : ""}</small>
      <button type="button" class="small-btn" data-automation-action="edit" data-id="${escape(rule.rule_id)}">Настроить</button></div>
    </article>`).join("")}</div>` : `<p>${data.courses.length ? "Правил пока нет." : "Для первого правила опубликуйте курс или маршрут."}</p>`;
    historyHost.innerHTML = history.items.length ? `<div class="table-wrap"><table class="data-table" aria-label="Журнал автоназначений">
      <thead><tr><th>Дата и время</th><th>Сотрудник</th><th>Правило</th><th>Итог</th></tr></thead><tbody>${history.items.map(row => `<tr>
        <td>${automationClock.format(new Date(row.created_at))}</td><td>${escape(row.full_name)}<small>${escape(row.employee_id)}</small></td>
        <td>${escape(row.title)} · v${row.version}<small>${automationEvents[row.trigger_type]}${row.event_key.startsWith("recurring:") ? ` · ${escape(row.event_key.slice(10))}` : ""}</small></td>
        <td>${automationStates[row.state]}${row.detail || row.course_title ? `<small>${escape(row.detail || row.course_title)}</small>` : ""}</td>
      </tr>`).join("")}</tbody></table></div><p class="hint">До 100 последних записей. Время Алматы.</p>` : "Событий пока нет.";
  }

  function edit(rule = {}) {
    const course = rule.course_id;
    const org = rule.org_unit_id;
    editor.innerHTML = `<form class="automation-editor" data-rule-id="${escape(rule.rule_id || "")}" data-version="${rule.version || 0}">
      <h3>${rule.rule_id ? "Настройка правила" : "Новое правило"}</h3><div class="form-grid">
        <label class="form-field"><span>Название правила</span><input class="field" name="title" required maxlength="120" value="${escape(rule.title || "")}"></label>
        <label class="form-field"><span id="auto-trigger-label">Событие</span><select class="select" name="triggerType" aria-labelledby="auto-trigger-label">${Object.entries(automationEvents).map(([id, label]) => option(id, label, rule.trigger_type)).join("")}</select></label>
        <label class="form-field"><span id="auto-course-label">Курс или маршрут</span><select class="select" name="courseId" aria-labelledby="auto-course-label" required>${option("", "Выберите обучение", course)}
          ${course && !data.courses.some(item => item.id === course) ? option(course, rule.course_title, course) : ""}${data.courses.map(item => option(item.id, item.title, course)).join("")}</select></label>
        <label class="form-field"><span>Срок прохождения, дней</span><input class="field" type="number" name="dueDays" min="1" max="365" value="${rule.due_days || 14}" required></label>
        <label class="form-field"><span id="auto-org-label">Подразделение и его ветвь</span><select class="select" name="orgUnitId" aria-labelledby="auto-org-label">${option("", "Вся компания", org)}
          ${org && !data.units.some(item => item.id === org) ? option(org, rule.org_name, org) : ""}${data.units.map(item => option(item.id, [item.name, item.parent_name].filter(Boolean).join(" · "), org)).join("")}</select></label>
        <label class="form-field"><span>Должность</span><input class="field" name="positionTitle" list="auto-position-options" maxlength="180" value="${escape(rule.position_title || "")}" placeholder="Все должности"></label>
        <datalist id="auto-position-options">${data.positions.map(item => option(item.name, item.name)).join("")}</datalist>
        <label class="form-field" data-automation-calendar><span>Дата первого запуска</span><input class="field" type="date" name="firstRunOn" value="${escape(rule.first_run_on || data.today)}"></label>
        <label class="form-field" data-automation-calendar><span>Интервал, дней</span><input class="field" type="number" name="intervalDays" min="1" max="365" value="${rule.interval_days || 90}"></label>
      </div><p class="hint">Укажите должность как в кадровом списке или оставьте поле пустым. Расписание и сроки используют время Алматы.</p>
      <label><input name="enabled" type="checkbox" ${rule.enabled ? "checked" : ""}> Включить правило</label>
      <div class="management-toolbar"><button type="submit" class="btn">Сохранить правило</button>
        <button type="button" class="small-btn" data-automation-action="preview">Проверить аудиторию</button>
        <button type="button" class="small-btn" data-automation-action="cancel">Отмена</button></div>
      <div data-automation-preview role="status"></div></form>`;
    updateCalendar();
    editor.querySelector("[name=title]").focus();
  }

  function updateCalendar() {
    const form = editor.querySelector("form");
    const scheduled = form.elements.triggerType.value === "recurring";
    for (const label of form.querySelectorAll("[data-automation-calendar]")) {
      label.hidden = !scheduled;
      const input = label.querySelector("input");
      input.required = scheduled;
      input.disabled = !scheduled;
    }
  }

  const payload = form => ({ ...Object.fromEntries(new FormData(form)), enabled: form.elements.enabled.checked,
    dueDays: Number(form.elements.dueDays.value), intervalDays: Number(form.elements.intervalDays.value), expectedVersion: Number(form.dataset.version) });
  const send = (path, method, body) => api(path, { method, body: JSON.stringify(body) });

  async function run(action) {
    if (busy) return;
    busy = true;
    message.textContent = "Обрабатываем запрос…";
    try {
      message.textContent = await action() || "";
    } catch (error) { message.textContent = error.message; }
    finally { busy = false; }
  }

  host.addEventListener("change", event => { if (event.target.name === "triggerType") updateCalendar(); });
  host.addEventListener("input", event => {
    if (editor.contains(event.target)) editor.querySelector("[data-automation-preview]").textContent = "";
  });
  host.addEventListener("click", event => {
    const button = event.target.closest("[data-automation-action]");
    if (!button || busy) return;
    const { automationAction: action, id } = button.dataset;
    if (action === "reload") void run(load);
    else if (action === "new") edit();
    else if (action === "edit") edit(data.rules.find(rule => rule.rule_id === id));
    else if (action === "cancel") { editor.replaceChildren(); host.querySelector('[data-automation-action="new"]')?.focus(); }
    else if (action === "preview") {
      const form = editor.querySelector("form");
      if (!form.reportValidity()) return;
      const input = payload(form);
      void run(async () => {
        const result = await send(`${automationPath}/preview`, "POST", input);
        if (JSON.stringify(input) !== JSON.stringify(payload(form))) return;
        form.querySelector("[data-automation-preview]").innerHTML = `<p>Сотрудников в аудитории: <strong>${result.count}</strong>.</p>
          ${result.examples.length ? `<ul>${result.examples.map(row => `<li>${escape(row.full_name)} · ${escape(row.employee_id)}</li>`).join("")}</ul>` : ""}`;
      });
    }
  });
  editor.addEventListener("submit", event => {
    event.preventDefault();
    const form = event.target;
    void run(async () => {
      const id = form.dataset.ruleId;
      const saved = await send(id ? `${automationPath}/${encodeURIComponent(id)}` : automationPath, id ? "PUT" : "POST", payload(form));
      editor.replaceChildren();
      await load();
      return `Правило сохранено. Версия ${saved.version}.`;
    });
  });
  void run(load);
}
