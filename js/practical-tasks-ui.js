const practicalTaskApi = "/api/portal/tasks";
export const practicalTaskStates = { assigned: "К выполнению", submitted: "На проверке", returned: "На доработке", approved: "Принято" };
const practicalTaskPublication = { draft: "Черновик", published: "Опубликовано", archived: "В архиве" };
const practicalTaskDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Almaty" });
const practicalDate = value => practicalTaskDate.format(new Date(value));
const taskBadge = state => `<span class="status ${state === "approved" ? "ok" : state === "returned" ? "warn" : ""}">${practicalTaskStates[state]}</span>`;
const practicalRequestKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, "0")).join("");

function practicalDeadlineBadge(item) {
  if (!item.due_at) return "";
  if (["assigned", "returned"].includes(item.status) && Date.parse(item.due_at) < Date.now()) return ' <span class="status warn">Срок прошёл</span>';
  if (item.submitted_at > item.due_at) return ' <span class="status warn">Сдано после срока</span>';
  return "";
}

function practicalTaskPages(data, offset) {
  return `<div class="library-actions">${offset ? `<button type="button" class="small-btn" data-task-page="${Math.max(0, offset - 30)}">Назад</button>` : ""}
    ${data.next != null ? `<button type="button" class="small-btn" data-task-page="${data.next}">Далее</button>` : ""}</div>`;
}

function practicalPhoto(id) {
  return `<a class="small-btn" href="${practicalTaskApi}/photos/${encodeURIComponent(id)}" target="_blank" rel="noopener noreferrer"
    aria-label="Посмотреть фото ответа в новой вкладке">Посмотреть фото</a>`;
}

export function renderPracticalTaskPanel() {
  return `<section class="card settings-card" id="staff-tasks"><div data-task-toolbar class="library-actions"></div>
    <p role="status" data-task-message>Загружаем задания…</p><div data-task-content></div></section>`;
}

export function attachPracticalTaskPanel(host, api, escape, initialAssignment = "") {
  const toolbar = host.querySelector("[data-task-toolbar]");
  const message = host.querySelector("[data-task-message]");
  const content = host.querySelector("[data-task-content]");
  let review = false;
  let reviewStatus = "submitted";
  let canReview = false;
  let offset = 0;
  let busy = false;
  let requestKey = "";

  async function load(nextOffset = 0) {
    const path = review ? `${practicalTaskApi}/review?status=${reviewStatus}&offset=${nextOffset}` : `${practicalTaskApi}?offset=${nextOffset}`;
    const data = await api(path);
    offset = nextOffset;
    if (!review) canReview = data.canReview;
    toolbar.innerHTML = canReview ? `<button type="button" class="small-btn" data-task-tab="own" aria-pressed="${!review}">Мои задания</button>
      <button type="button" class="small-btn" data-task-tab="review" aria-pressed="${review}">Проверка команды</button>` : "";
    content.innerHTML = `${review ? `<label class="form-field"><span>Статус проверки</span>
      <select class="select" data-task-review-status>${["submitted", "returned", "approved"].map(state =>
      `<option value="${state}" ${state === reviewStatus ? "selected" : ""}>${practicalTaskStates[state]}</option>`).join("")}</select></label>` : ""}
      ${data.items.length ? `<ul class="service-items">${data.items.map(item => `<li><div><h3>${escape(item.title)}</h3>
        <small>${review ? `${escape(item.full_name)} · ${escape(item.org_name || "Без подразделения")}` : item.due_at ? `До ${practicalDate(item.due_at)}` : "Без срока"}</small>
        ${taskBadge(item.status)}${practicalDeadlineBadge(item)}${item.task_status === "archived" ? ' <span class="status">В архиве</span>' : ""}</div>
        <button type="button" class="small-btn" data-open-task="${escape(item.id)}">Открыть</button></li>`).join("")}</ul>`
      : `<p>${review ? "Ответов с выбранным статусом нет." : "Вам пока не назначены задания."}</p>`}
      ${practicalTaskPages(data, offset)}`;
  }

  async function open(id) {
    const { assignment: item, history } = await api(`${practicalTaskApi}/assignments/${encodeURIComponent(id)}`);
    const canSubmit = !review && ["assigned", "returned"].includes(item.status) && item.task_status === "published";
    const canDecide = review && item.status === "submitted" && !item.exclusion_reason;
    requestKey = practicalRequestKey();
    content.innerHTML = `<div class="library-actions"><button type="button" class="small-btn" data-task-page="${offset}">Назад к списку</button></div>
      <div class="section-title"><h2 tabindex="-1" data-task-title>${escape(item.title)}</h2><div>${taskBadge(item.status)}${practicalDeadlineBadge(item)}</div></div>
      ${review ? `<p>${escape(item.full_name)} · ${escape(item.employee_id)}</p>` : ""}
      <p class="task-text">${escape(item.instructions)}</p>
      ${item.success_criteria ? `<h3>Критерии приёмки</h3><p class="task-text">${escape(item.success_criteria)}</p>` : ""}
      ${item.due_at ? `<p>Срок по Алматы: ${practicalDate(item.due_at)}</p>` : ""}
      ${item.reward_points ? `<p>${item.status === "approved" ? `Начислено: ${item.awarded_points}` : `Награда за принятие: ${item.reward_points}`} баллов</p>` : ""}
      ${item.exclusion_reason ? `<p>Кейс исключён из недельного пакета. ${escape(item.exclusion_reason)}</p>`
        : item.task_status === "archived" ? "<p>Задание в архиве. Новые ответы закрыты.</p>" : ""}
      ${canSubmit ? `<form data-task-submit data-task-id="${escape(id)}">
        <label class="form-field"><span>Ваш ответ</span><textarea class="field" name="answer" rows="4" maxlength="4000"></textarea></label>
        <label class="form-field"><span>Фото ${item.photo_required ? "(обязательно)" : "(при необходимости)"}</span>
          <input class="field" name="photo" type="file" accept=".jpg,.jpeg,.png,.webp" ${item.photo_required ? "required" : ""}></label>
        <p class="hint">JPG, PNG или WebP до 5 МБ</p><button class="btn" type="submit">Отправить на проверку</button></form>` : ""}
      ${canDecide ? `<form data-task-review data-task-id="${escape(id)}" data-task-submission="${escape(item.current_submission_id)}">
        <label class="form-field"><span>Комментарий руководителя</span><textarea class="field" name="note" rows="3" maxlength="2000"></textarea></label>
        <div class="library-actions"><button class="btn" value="approved">Принять</button>
          <button class="small-btn" value="returned" ${item.task_status === "archived" ? "disabled" : ""}>Вернуть на доработку</button></div></form>` : ""}
      ${history.length ? `<div class="section-title"><h3>История ответов</h3></div><ul class="service-items task-history">${history.map(response =>
        `<li><div><small>${practicalDate(response.submitted_at)}</small> ${taskBadge(response.review_status || "submitted")}
          ${response.answer ? `<p class="task-text">${escape(response.answer)}</p>` : ""}
          ${response.review_note ? `<p class="task-text"><strong>Комментарий руководителя</strong><br>${escape(response.review_note)}</p>` : ""}
          ${response.has_photo ? practicalPhoto(response.id) : ""}</div></li>`).join("")}</ul>` : ""}`;
    content.querySelector("[data-task-title]").focus({ preventScroll: true });
  }

  async function work(action) {
    if (busy) return;
    busy = true;
    message.textContent = "";
    host.setAttribute("aria-busy", "true");
    try { await action(); }
    catch (error) { message.textContent = error.message; }
    finally { busy = false; host.removeAttribute("aria-busy"); }
  }
  host.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || busy) return;
    if (button.dataset.taskTab) void work(async () => { review = button.dataset.taskTab === "review"; await load(); });
    if (button.dataset.openTask) void work(() => open(button.dataset.openTask));
    if (button.dataset.taskPage != null) void work(() => load(Number(button.dataset.taskPage)));
  });
  host.addEventListener("change", event => {
    if (event.target.matches("[data-task-review-status]")) {
      const value = event.target.value;
      void work(async () => { reviewStatus = value; await load(); });
    }
    if (!busy && event.target.closest("[data-task-submit]")) {
      requestKey = practicalRequestKey();
    }
  });
  host.addEventListener("submit", event => {
    event.preventDefault();
    const form = event.target;
    const id = form.dataset.taskId;
    if (!id || busy) return;
    const values = new FormData(form);
    const path = `${practicalTaskApi}/assignments/${encodeURIComponent(id)}`;
    if (form.matches("[data-task-submit]")) {
      void work(async () => {
        if (values.get("photo")?.size > 5 * 1024 * 1024) throw new Error("Размер фото не должен превышать 5 МБ.");
        values.set("requestKey", requestKey);
        await api(`${path}/submit`, { method: "POST", body: values });
        await open(id);
        message.textContent = "Ответ отправлен на проверку.";
      });
    } else if (form.matches("[data-task-review]")) {
      const decision = event.submitter?.value;
      if (!decision) return;
      void work(async () => {
        const result = await api(`${path}/review`, { method: "POST", body: JSON.stringify({
          submissionId: form.dataset.taskSubmission, decision, note: values.get("note"),
        }) });
        await open(id);
        message.textContent = decision === "approved" ? `Задание принято. Начислено баллов: ${result.awardedPoints}.` : "Ответ возвращён на доработку.";
      });
    }
  });
  void work(async () => {
    await load();
    if (initialAssignment && host.isConnected) await open(initialAssignment);
  });
}

export function renderPracticalTaskManagement() {
  return `<section class="card settings-card" data-task-management><div class="library-actions">
      <button type="button" class="small-btn" data-view="tasks">Перейти в задания и проверку</button></div>
    <h3 data-task-form-title>Новое задание</h3>
    <form data-task-editor>
      <label class="form-field"><span>Название задания</span><input class="field" name="title" required maxlength="160"></label>
      <label class="form-field"><span>Что нужно сделать</span><textarea class="field" name="instructions" required rows="4" maxlength="5000"></textarea></label>
      <label class="form-field"><span>Как назначать</span><select class="select" name="deliveryMode">
        <option value="audience">Сотрудникам подразделения при публикации</option>
        <option value="weekly">Кейс для недельного пакета</option></select></label>
      <div data-task-weekly hidden>
        <label class="form-field"><span>Критерии приёмки</span><textarea class="field" name="successCriteria" rows="3" maxlength="2000" disabled></textarea></label>
        <label class="form-field"><span>Оценка времени в минутах</span><input class="field" type="number" name="estimatedMinutes" min="1" max="480" disabled></label>
        <p>После публикации привяжите кейс к учебной цели. Срок будет задан недельным пакетом.</p>
      </div>
      <div class="form-grid">
        <label class="form-field"><span>Подразделение</span><select class="select" name="orgUnitId"></select></label>
        <label class="form-field"><span>Срок по Алматы</span><input class="field" type="datetime-local" name="dueAt"></label>
        <label class="form-field"><span>Награда в баллах</span><input class="field" type="number" name="rewardPoints" min="0" max="100000" value="0" required></label>
      </div>
      <label class="toggle-row"><span>Обязательное фото</span><input type="checkbox" name="photoRequired"></label>
      <div class="library-actions"><button class="btn" disabled>Сохранить черновик</button>
        <button type="button" class="small-btn" data-task-new hidden>Новое задание</button></div>
    </form>
    <p role="status" data-task-admin-message>Загружаем задания…</p>
    <div class="section-title"><h3>Сохранённые задания</h3></div><div data-task-admin-list></div></section>`;
}

export function attachPracticalTaskManagement(host, api, escape) {
  const form = host.querySelector("[data-task-editor]");
  const list = host.querySelector("[data-task-admin-list]");
  const message = host.querySelector("[data-task-admin-message]");
  const { elements } = form;
  const path = `${practicalTaskApi}/manage`;
  const actions = { publish: "Опубликовать", archive: "В архив", restore: "Восстановить" };
  let rows = [];
  let editing = null;
  let offset = 0;
  let busy = false;

  function syncDelivery() {
    const weekly = elements.deliveryMode.value==="weekly";
    form.querySelector("[data-task-weekly]").hidden = !weekly;
    for (const input of [elements.successCriteria,elements.estimatedMinutes]) {
      input.disabled = !weekly;
      input.required = weekly;
    }
    elements.dueAt.disabled = weekly;
    elements.dueAt.closest("label").hidden = weekly;
  }
  function edit(item = null) {
    editing = item;
    form.reset();
    host.querySelector("[data-task-form-title]").textContent = item ? "Редактирование черновика" : "Новое задание";
    host.querySelector("[data-task-new]").hidden = !item;
    if (!item) { syncDelivery(); return; }
    elements.title.value = item.title;
    elements.instructions.value = item.instructions;
    elements.orgUnitId.value = item.org_unit_id ?? "";
    elements.dueAt.value = item.dueLocal;
    elements.rewardPoints.value = item.reward_points;
    elements.photoRequired.checked = Boolean(item.photo_required);
    elements.deliveryMode.value = item.delivery_mode;
    elements.successCriteria.value = item.success_criteria || "";
    elements.estimatedMinutes.value = item.estimated_minutes ?? "";
    syncDelivery();
    elements.title.focus();
  }
  async function load(nextOffset = 0) {
    const data = await api(`${path}?offset=${nextOffset}`);
    offset = nextOffset;
    rows = data.items;
    elements.orgUnitId.innerHTML = '<option value="">Вся компания</option>' + data.units.map(unit =>
      `<option value="${escape(unit.id)}">${escape(unit.name)} · ${escape(unit.id)}</option>`).join("");
    edit();
    list.innerHTML = `${rows.length ? `<ul class="service-items">${rows.map(item => {
      const action = { draft: "publish", published: "archive", archived: "restore" }[item.status];
      return `<li><div><strong>${escape(item.title)}</strong><small>${escape(item.org_name || "Вся компания")} · ${practicalTaskPublication[item.status]} · Назначено: ${item.assigned}</small>
        ${item.delivery_mode==="weekly" ? "<small>Кейс для недельных пакетов</small>" : ""}</div>
        <div class="library-actions">${item.status === "draft" ? `<button type="button" class="small-btn" data-task-edit="${escape(item.id)}">Редактировать</button>` : ""}
        <button type="button" class="small-btn" data-task-transition="${action}" data-task-id="${escape(item.id)}">${actions[action]}</button></div></li>`;
    }).join("")}</ul>` : "<p>Заданий пока нет.</p>"}${practicalTaskPages(data, offset)}`;
    form.querySelector("[type=submit], button").disabled = false;
  }
  async function work(action) {
    if (busy) return;
    busy = true;
    message.textContent = "";
    host.setAttribute("aria-busy", "true");
    try { await action(); }
    catch (error) { message.textContent = error.message; }
    finally { busy = false; host.removeAttribute("aria-busy"); }
  }
  elements.deliveryMode.addEventListener("change",syncDelivery);
  form.addEventListener("submit", event => {
    event.preventDefault();
    void work(async () => {
      const payload = { title: elements.title.value, instructions: elements.instructions.value,
        orgUnitId: elements.orgUnitId.value, dueAt: elements.dueAt.disabled ? "" : elements.dueAt.value, rewardPoints: elements.rewardPoints.valueAsNumber,
        deliveryMode:elements.deliveryMode.value,successCriteria:elements.successCriteria.value,
        estimatedMinutes:elements.estimatedMinutes.valueAsNumber,
        photoRequired: elements.photoRequired.checked, revision: editing?.revision };
      await api(editing ? `${path}/${encodeURIComponent(editing.id)}` : path,
        { method: editing ? "PUT" : "POST", body: JSON.stringify(payload) });
      await load();
      message.textContent = "Черновик сохранён.";
    });
  });
  host.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || busy) return;
    if (button.matches("[data-task-new]")) edit();
    if (button.dataset.taskEdit) edit(rows.find(item => item.id === button.dataset.taskEdit));
    if (button.dataset.taskPage != null) void work(() => load(Number(button.dataset.taskPage)));
    if (button.dataset.taskTransition) void work(async () => {
      const action = button.dataset.taskTransition;
      const item = rows.find(row => row.id === button.dataset.taskId);
      const weekly = item.delivery_mode==="weekly";
      const confirms = { publish: weekly ? "Опубликовать шаблон кейса для учебных ячеек?" : "Опубликовать задание для выбранного подразделения?",
        archive: weekly ? "Убрать шаблон из будущих недельных пакетов?" : "Перенести задание в архив и закрыть приём новых ответов?",
        restore: "Восстановить приём ответов для текущих участников?" };
      if (!window.confirm(confirms[action])) return;
      const result = await api(`${path}/${encodeURIComponent(item.id)}/${action}`, { method: "POST", body: JSON.stringify({ revision: item.revision }) });
      await load(offset);
      message.textContent = action === "publish" ? weekly ? "Кейс опубликован. Его можно связать с учебной целью." : `Задание опубликовано. Назначено сотрудникам: ${result.assigned}.`
        : action === "archive" ? "Задание в архиве." : "Приём ответов восстановлен.";
    });
  });
  void work(load);
}
