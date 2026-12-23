const assignmentBatchPath = "/api/learning/assignment-batches";
const assignmentBatchPageSize = 25;
const assignmentBatchDateFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "medium" });
const assignmentBatchReasons = { open: "Есть действующее назначение", completed: "Эта версия уже пройдена",
  unavailable: "Есть недоступный шаг или материал" };
const assignmentBatchStates = { assigned: "Назначено", in_progress: "В процессе", overdue: "Просрочено", completed: "Завершено", cancelled: "Отменено" };
const assignmentBatchDate = value => value ? assignmentBatchDateFormat.format(new Date(value)) : "Без срока";
const calendarMonth = new Intl.DateTimeFormat("ru-RU", { timeZone:"UTC", month:"long", year:"numeric" });
const calendarDay = new Intl.DateTimeFormat("ru-RU", { timeZone:"UTC", dateStyle:"full" });

function attachBatchCalendar(form) {
  const calendar = form.querySelector(".assignment-batch-calendar");
  if (typeof calendar.showPopover !== "function" || !CSS.supports("position-area","block-end")) return;
  const field = form.elements.dueDate;
  const trigger = form.querySelector(".assignment-batch-date-toggle");
  const title = calendar.querySelector("strong");
  const days = calendar.querySelector("[data-calendar-days]");
  const prev = calendar.querySelector('[data-month="-1"]');
  let month;

  function renderDays() {
    title.textContent = calendarMonth.format(month);
    prev.disabled = month.toISOString().slice(0,7) <= field.min.slice(0,7);
    const offset = (month.getUTCDay() + 6) % 7;
    const end = new Date(month);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    days.innerHTML = '<span aria-hidden="true"></span>'.repeat(offset);
    for (let day = 1; day <= end.getUTCDate(); day++) {
      const date = new Date(month);
      date.setUTCDate(day);
      const value = date.toISOString().slice(0,10);
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = day;
      button.dataset.date = value;
      button.disabled = value < field.min;
      button.setAttribute("aria-label", calendarDay.format(date));
      button.setAttribute("aria-pressed", String(value === field.value));
      if (value === field.min) button.setAttribute("aria-current","date");
      button.tabIndex = -1;
      days.append(button);
    }
    const active = days.querySelector('button[aria-pressed="true"]:enabled') || days.querySelector("button:enabled");
    if (active) active.tabIndex = 0;
  }

  trigger.hidden = false;
  calendar.hidden = false;
  calendar.addEventListener("beforetoggle", event => {
    if (event.newState !== "open") return;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(field.value) && field.value >= field.min ? field.value : field.min;
    month = new Date(`${date.slice(0,7)}-01T00:00:00Z`);
    const bounds = field.getBoundingClientRect();
    const below = window.innerHeight - bounds.bottom;
    const above = bounds.top;
    const openAbove = below < 325 && above > below;
    calendar.toggleAttribute("data-above", openAbove);
    calendar.style.maxBlockSize = `${Math.max(0, (openAbove ? above : below) - 12)}px`;
    renderDays();
  });
  calendar.addEventListener("toggle", event => {
    if (event.newState === "open") days.querySelector('button[tabindex="0"]')?.focus();
  });
  calendar.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.month) {
      month.setUTCMonth(month.getUTCMonth() + Number(button.dataset.month));
      renderDays();
      if (button.disabled) days.querySelector('button[tabindex="0"]')?.focus();
      return;
    }
    const value = button.hasAttribute("data-calendar-clear") ? "" : button.dataset.date;
    if (value !== field.value) {
      field.value = value;
      field.dispatchEvent(new Event("input",{bubbles:true}));
      field.dispatchEvent(new Event("change",{bubbles:true}));
    }
    calendar.hidePopover();
    trigger.focus();
  });
  days.addEventListener("keydown", event => {
    const delta = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-7, ArrowDown:7}[event.key];
    if (!delta) return;
    const buttons = Array.from(days.querySelectorAll("button"));
    const current = event.target;
    const next = buttons[buttons.indexOf(current) + delta];
    event.preventDefault();
    if (!next || next.disabled) return;
    current.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  });
}

export function renderLearningAssignmentBatch(icon) {
  return `<details class="card settings-card management-disclosure" data-assignment-batch>
    <summary>Ручные назначения маршрутов</summary>
    <p>Выберите подразделение и должность для группы или введите ФИО для индивидуального назначения. Проверьте получателей перед отправкой.</p>
    <form data-assignment-batch-form>
      <fieldset class="form-grid" data-assignment-batch-fields disabled>
        <label class="form-field"><span>Маршрут</span><select class="select" name="courseId" required></select></label>
        <label class="form-field"><span>Подразделение и его филиалы</span><select class="select" name="unitId" required></select></label>
        <label class="form-field"><span>Должность</span><select class="select" name="position"></select></label>
        <label class="form-field"><span>ФИО сотрудника (необязательно)</span><input class="field" name="employeeQuery" type="search" maxlength="160"></label>
        <div class="form-field">
          <label for="assignment-batch-deadline">Завершить до конца дня по времени Алматы</label>
          <div class="assignment-batch-date">
            <input class="field" type="date" name="dueDate" id="assignment-batch-deadline">
            <button class="small-btn assignment-batch-date-toggle" type="button" popovertarget="assignment-batch-calendar" aria-label="Открыть календарь срока" hidden>
              ${icon("calendar")}
            </button>
            <section class="assignment-batch-calendar" id="assignment-batch-calendar" popover hidden role="dialog" aria-label="Срок назначения">
              <header>
                <button class="small-btn" type="button" data-month="-1" aria-label="Предыдущий месяц">‹</button>
                <strong aria-live="polite"></strong>
                <button class="small-btn" type="button" data-month="1" aria-label="Следующий месяц">›</button>
              </header>
              <div class="assignment-batch-calendar-grid" aria-hidden="true"><span>Пн</span><span>Вт</span><span>Ср</span><span>Чт</span><span>Пт</span><span>Сб</span><span>Вс</span></div>
              <div class="assignment-batch-calendar-grid" data-calendar-days></div>
              <footer><button class="small-btn" type="button" data-calendar-clear>Очистить дату</button></footer>
            </section>
          </div>
        </div>
        <label class="check-field"><input type="checkbox" name="includeCompleted"> Повторно назначить сотрудникам, прошедшим эту версию</label>
        <button class="btn" type="submit">Проверить список</button>
      </fieldset>
    </form>
    <p role="status" data-assignment-batch-message>Загружаем каталог и аудитории…</p>
    <div data-assignment-batch-preview hidden>
      <h3>Предварительный список</h3><p data-assignment-batch-summary></p>
      <div class="assignment-batch-toolbar">
        <label class="form-field"><span>Поиск по ФИО или ID сотрудника</span><input class="field" type="search" data-assignment-batch-query></label>
        <button class="small-btn" type="button" data-assignment-batch-select="all">Выбрать всех подходящих</button>
        <button class="small-btn" type="button" data-assignment-batch-select="none">Снять все отметки</button>
      </div>
      <div data-assignment-batch-rows></div>
      <p role="status" data-assignment-batch-picked></p>
      <button class="btn" data-assignment-batch-confirm type="button">Назначить выбранным</button>
    </div>
  </details>
  <details class="card settings-card management-disclosure">
    <summary>История ручных назначений</summary><p role="status" data-assignment-batch-history-message></p>
    <div data-assignment-batch-history></div>
    <dialog class="shop-dialog" data-assignment-batch-dialog aria-labelledby="assignment-batch-dialog-title">
      <div class="shop-dialog-head"><h2 id="assignment-batch-dialog-title">Состав группы</h2>
        <form method="dialog"><button class="small-btn" type="submit">Закрыть</button></form></div>
      <div data-assignment-batch-members></div>
    </dialog>
  </details>`;
}

export function attachLearningAssignmentBatch(host, api, escape, onIssued) {
  const panel = host.querySelector("[data-assignment-batch]");
  const form = host.querySelector("[data-assignment-batch-form]");
  const fields = host.querySelector("[data-assignment-batch-fields]");
  const preview = host.querySelector("[data-assignment-batch-preview]");
  const rows = preview.querySelector("[data-assignment-batch-rows]");
  const query = preview.querySelector("[data-assignment-batch-query]");
  const confirm = preview.querySelector("[data-assignment-batch-confirm]");
  const picked = preview.querySelector("[data-assignment-batch-picked]");
  const message = host.querySelector("[data-assignment-batch-message]");
  const history = host.querySelector("[data-assignment-batch-history]");
  const historyMessage = host.querySelector("[data-assignment-batch-history-message]");
  const dialog = host.querySelector("[data-assignment-batch-dialog]");
  const members = dialog.querySelector("[data-assignment-batch-members]");
  let plan = null, page = 0, selected = new Set();
  attachBatchCalendar(form);

  function selectionChanged() {
    picked.textContent = `Будет назначено сотрудникам: ${selected.size}.`;
    confirm.disabled = !selected.size;
  }

  function paintRows() {
    const search = query.value.trim().toLocaleLowerCase("ru");
    const filtered = plan.rows.filter(row => !search || `${row.name} ${row.id}`.toLocaleLowerCase("ru").includes(search));
    const offset = page * assignmentBatchPageSize;
    const visible = filtered.slice(offset, offset + assignmentBatchPageSize);
    rows.innerHTML = visible.length ? `<ul class="assignment-batch-list">${visible.map(row => `<li>
      <label><input type="checkbox" value="${escape(row.id)}" data-assignment-batch-employee ${selected.has(row.id) ? "checked" : ""} ${row.reason ? "disabled" : ""}>
      <span><strong>${escape(row.name)}</strong><small>${escape([row.id, row.department, row.position].filter(Boolean).join(" · "))}</small></span></label>
      <span class="status ${row.reason ? "warn" : "ok"}">${row.reason ? assignmentBatchReasons[row.reason] : "Доступно"}</span></li>`).join("")}
    </ul><div class="library-actions">
      ${offset ? '<button class="small-btn" type="button" data-assignment-batch-page="-1">Назад</button>' : ""}
      <small>${offset + 1}–${offset + visible.length} из ${filtered.length}</small>
      ${offset + visible.length < filtered.length ? '<button class="small-btn" type="button" data-assignment-batch-page="1">Дальше</button>' : ""}
    </div>` : "<p>По выбранным условиям сотрудников нет.</p>";
    selectionChanged();
  }

  function paintHistory(entries) {
    history.innerHTML = entries.length ? `<ul class="service-items">${entries.map(entry => `<li>
      <div><strong>${escape(entry.course_title)} · версия ${entry.course_version}</strong>
      <small>${assignmentBatchDate(entry.created_at)} · назначено: ${entry.assigned_count} ·
        ${entry.due_at ? `срок до ${assignmentBatchDate(entry.due_at)}` : "без срока"}</small></div>
      <button type="button" class="small-btn" data-assignment-batch-detail="${escape(entry.id)}">Состав группы</button></li>`).join("")}</ul>`
      : "<p>Ручных назначений пока нет.</p>";
  }

  async function load(initial = false) {
    try {
      const data = await api(`${assignmentBatchPath}?type=route`);
      if (!host.isConnected) return;
      if (initial) {
        form.elements.courseId.innerHTML = '<option value="">Выберите маршрут</option>' + data.courses.map(course =>
          `<option value="${escape(course.id)}">${escape(course.title)} · версия ${course.version}</option>`).join("");
        form.elements.unitId.innerHTML = '<option value="*">Все сотрудники в моей области доступа</option>' +
          data.units.map(unit => `<option value="${escape(unit.id)}">${escape([unit.parent, unit.name].filter(Boolean).join(" / "))}</option>`).join("");
        form.elements.position.innerHTML = '<option value="">Все должности</option>' + data.positions.map(position =>
          `<option value="${escape(position)}">${escape(position)}</option>`).join("");
        form.elements.dueDate.min = data.today;
        fields.disabled = !data.courses.length;
        message.textContent = data.courses.length ? "" : "Для назначения нужен опубликованный маршрут.";
      }
      paintHistory(data.history);
      historyMessage.textContent = "";
    } catch (error) { (initial ? message : historyMessage).textContent = error.message; }
  }

  function invalidatePreview() {
    if (!plan) return;
    plan = null;
    preview.hidden = true;
    message.textContent = "Параметры изменились. Сформируйте новый список.";
  }
  form.addEventListener("change", invalidatePreview);
  form.elements.employeeQuery.addEventListener("input", invalidatePreview);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (fields.disabled) return;
    const data = new FormData(form);
    fields.disabled = true;
    plan = null;
    preview.hidden = true;
    message.textContent = "Проверяем сотрудников и доступ к материалам…";
    try {
      plan = await api(`${assignmentBatchPath}/preview`, { method: "POST", body: JSON.stringify({
        courseId: data.get("courseId"), unitId: data.get("unitId") === "*" ? null : data.get("unitId"),
        position: data.get("position"), dueDate: data.get("dueDate"), includeCompleted: data.has("includeCompleted"),
        employeeQuery: data.get("employeeQuery"), routeOnly: true,
      }) });
      selected = new Set(plan.rows.filter(row => !row.reason).map(row => row.id));
      page = 0;
      query.value = "";
      preview.querySelector("[data-assignment-batch-summary]").textContent =
        `${plan.course.title} · версия ${plan.course.version} · найдено: ${plan.rows.length} · исключено по условиям: ${plan.rows.length - selected.size}`;
      paintRows();
      preview.hidden = false;
      message.textContent = "";
    } catch (error) { message.textContent = error.message; }
    finally { fields.disabled = false; }
  });
  query.addEventListener("input", () => { page = 0; paintRows(); });
  preview.addEventListener("change", event => {
    const checkbox = event.target.closest("[data-assignment-batch-employee]");
    if (!checkbox) return;
    if (checkbox.checked) selected.add(checkbox.value); else selected.delete(checkbox.value);
    selectionChanged();
  });
  preview.addEventListener("click", event => {
    const pageButton = event.target.closest("[data-assignment-batch-page]");
    const groupButton = event.target.closest("[data-assignment-batch-select]");
    if (pageButton) { page += Number(pageButton.dataset.assignmentBatchPage); paintRows(); }
    if (groupButton) {
      selected = new Set(groupButton.dataset.assignmentBatchSelect === "all" ? plan.rows.filter(row => !row.reason).map(row => row.id) : []);
      paintRows();
    }
  });
  confirm.addEventListener("click", async () => {
    if (!plan || !selected.size || confirm.disabled) return;
    fields.disabled = preview.inert = true;
    picked.textContent = "Назначаем обучение…";
    try {
      const result = await api(`${assignmentBatchPath}/confirm`, { method: "POST",
        body: JSON.stringify({ id: plan.id, employeeIds: [...selected] }) });
      message.textContent = `Маршрут назначен. Сотрудников: ${result.assigned}.`;
      plan = null;
      preview.hidden = true;
      void load();
      onIssued();
    } catch (error) { picked.textContent = error.message; }
    finally { fields.disabled = preview.inert = false; }
  });
  history.addEventListener("click", async event => {
    const button = event.target.closest("[data-assignment-batch-detail]");
    if (!button) return;
    button.disabled = true;
    try {
      const data = await api(`${assignmentBatchPath}/${encodeURIComponent(button.dataset.assignmentBatchDetail)}`);
      if (!host.isConnected) return;
      members.innerHTML = `<p>${escape(data.batch.course_title)} · версия ${data.batch.course_version} ·
        ${data.batch.due_at ? `срок до ${assignmentBatchDate(data.batch.due_at)}` : "без срока"}</p>
        ${data.members.length < data.batch.assigned_count ? `<p>Доступно сейчас: ${data.members.length} из ${data.batch.assigned_count}.</p>` : ""}
        <ul class="service-items">${data.members.map(member => `<li><div><strong>${escape(member.name)}</strong>
          <small>${escape([member.id, member.department].filter(Boolean).join(" · "))}</small></div>
          <span class="status">${assignmentBatchStates[member.status]}</span></li>`).join("")}</ul>`;
      if (!dialog.open) dialog.showModal();
    } catch (error) { historyMessage.textContent = error.message; }
    finally { button.disabled = false; }
  });
  const catalogReady = load(true);
  host.querySelectorAll("[data-assign-route]").forEach(button => button.addEventListener("click", async () => {
    panel.open = true;
    await catalogReady;
    if (!panel.isConnected || fields.disabled) return;
    const route = form.elements.courseId;
    if ([...route.options].some(option => option.value === button.dataset.assignRoute)) {
      if (route.value !== button.dataset.assignRoute) invalidatePreview();
      route.value = button.dataset.assignRoute;
      form.elements.employeeQuery.focus();
    }
  }));
}
