import { attachBirthdayPolicy, renderBirthdayPolicy } from "./staff-birthday-panel-ui.js";

const calendarManagementPath = "/api/portal/manage/calendar";
const calendarEventStatus = { draft: "Черновик", published: "Опубликован", archived: "В архиве" };

export function renderCalendarManagement() {
  return `<section class="card settings-card">
    <div class="management-toolbar"><button class="btn" type="button" data-calendar-action="new" disabled>Добавить дату</button>
    <button class="small-btn" type="button" data-calendar-action="reload">Обновить</button></div>
    <p>Публикуйте корпоративные даты для всей компании или отдельной ветви. Если включена отправка, уведомление появится в день события с 09:00 по Алматы.</p>
    <p data-calendar-status role="status"></p><div data-calendar-editor></div><div data-calendar-list></div><div data-calendar-pages></div>
  </section>${renderBirthdayPolicy()}`;
}

export function attachCalendarManagement(host, api, escape) {
  attachBirthdayPolicy(host,api);
  const status = host.querySelector("[data-calendar-status]");
  const list = host.querySelector("[data-calendar-list]");
  const pages = host.querySelector("[data-calendar-pages]");
  const editor = host.querySelector("[data-calendar-editor]");
  let data;
  let busy = false;

  function dateLabel(date) { return date.split("-").reverse().join("."); }

  async function load(offset = data?.offset || 0) {
    data = await api(`${calendarManagementPath}?offset=${offset}`);
    host.querySelector('[data-calendar-action="new"]').disabled = false;
    list.innerHTML = data.events.length ? `<div class="management-catalog-list">${data.events.map(event => `<article class="management-catalog-row">
      <div><h4>${escape(event.title)}</h4><p>${escape(dateLabel(event.event_on))}${event.annual ? " · ежегодно" : ""} · ${escape(event.org_name || "Вся компания")}</p>
        <small>${event.notify ? "С уведомлением" : "В календаре"}</small></div>
      <div class="management-catalog-status"><span class="status ${event.status === "published" ? "ok" : ""}">${calendarEventStatus[event.status]}</span>
        <div class="management-toolbar">${event.status === "draft" ? `<button class="small-btn" type="button" data-calendar-action="edit" data-id="${escape(event.id)}">Изменить</button>
          <button class="small-btn" type="button" data-calendar-action="publish" data-id="${escape(event.id)}">Опубликовать</button>` : ""}
        ${event.status !== "archived" ? `<button class="small-btn" type="button" data-calendar-action="archive" data-id="${escape(event.id)}">В архив</button>` : ""}</div></div>
    </article>`).join("")}</div>` : "<p>В календаре пока нет дат.</p>";
    pages.innerHTML = `<div class="library-actions">${offset ? `<button class="small-btn" data-calendar-action="page" data-offset="${offset - 30}">Назад</button>` : ""}
      ${data.hasMore ? `<button class="small-btn" data-calendar-action="page" data-offset="${offset + 30}">Далее</button>` : ""}</div>`;
  }

  function edit(event) {
    editor.innerHTML = `<form class="automation-editor" data-id="${escape(event?.id)}" data-revision="${event?.revision || 0}">
      <h3>${event ? "Изменить черновик" : "Новая дата"}</h3>
      <div class="form-grid">
        <label class="form-field"><span>Название</span><input class="field" name="title" maxlength="140" required value="${escape(event?.title)}"></label>
        <label class="form-field"><span>Дата события</span><input class="field" name="eventOn" type="date" required value="${escape(event?.event_on || data.today)}"></label>
        <label class="form-field"><span id="calendar-scope-label">Кто увидит публикацию</span><select class="select" name="orgUnitId" aria-labelledby="calendar-scope-label"><option value="">Вся компания</option>
          ${event?.org_unit_id && !data.units.some(unit => unit.id === event.org_unit_id) ? `<option value="${escape(event.org_unit_id)}" selected>${escape(event.org_name)} · отключено</option>` : ""}
          ${data.units.map(unit => `<option value="${escape(unit.id)}" ${unit.id === event?.org_unit_id ? "selected" : ""}>${escape([unit.name, unit.parent_name].filter(Boolean).join(" · "))}</option>`).join("")}</select></label>
      </div><label class="form-field"><span>Текст публикации</span><textarea class="field" rows="4" name="message" maxlength="1800" required>${escape(event?.message)}</textarea></label>
      <label><input name="annual" type="checkbox" ${event?.annual ? "checked" : ""}> Повторять ежегодно</label>
      <label><input name="notify" type="checkbox" ${(event?.notify ?? true) ? "checked" : ""}> Отправить уведомление в портале</label>
      <div class="management-toolbar"><button type="submit" class="btn">Сохранить черновик</button>
      <button type="button" class="small-btn" data-calendar-action="cancel">Отмена</button></div></form>`;
    editor.querySelector("[name=title]").focus();
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    status.textContent = "Обрабатываем запрос…";
    try { status.textContent = await action() || ""; }
    catch (error) { status.textContent = error.message; }
    finally { busy = false; }
  }

  host.addEventListener("click", event => {
    const button = event.target.closest("[data-calendar-action]");
    if (!button || busy) return;
    const { calendarAction: action, id, offset } = button.dataset;
    if (action === "new") edit();
    else if (action === "reload") void run(() => load());
    else if (action === "page") void run(() => load(Number(offset)));
    else if (action === "cancel") { editor.replaceChildren(); host.querySelector('[data-calendar-action="new"]').focus(); }
    else {
      const event = data.events.find(row => row.id === id);
      if (!event) return;
      if (action === "edit") { edit(event); return; }
      const prompt = action === "publish" ? `Опубликовать «${event.title}» для ${event.org_name ? `подразделения «${event.org_name}» и его ветви` : "всей компании"}?`
        : `Перенести «${event.title}» в архив? Будущие уведомления об этой дате отключатся.`;
      if (!confirm(prompt)) return;
      void run(async () => {
        await api(`${calendarManagementPath}/${encodeURIComponent(id)}/${action}`, { method: "POST", body: JSON.stringify({ revision: event.revision }) });
        if (editor.querySelector("form")?.dataset.id === id) editor.replaceChildren();
        await load();
        return action === "publish" ? "Дата опубликована." : "Дата перенесена в архив.";
      });
    }
  });
  editor.addEventListener("submit", event => {
    event.preventDefault();
    const form = event.target;
    void run(async () => {
      const id = form.dataset.id;
      const body = { ...Object.fromEntries(new FormData(form)), annual: form.elements.annual.checked,
        notify: form.elements.notify.checked, revision: Number(form.dataset.revision) };
      await api(id ? `${calendarManagementPath}/${encodeURIComponent(id)}` : calendarManagementPath, {
        method: id ? "PUT" : "POST", body: JSON.stringify(body),
      });
      editor.replaceChildren();
      await load();
      return "Черновик сохранён.";
    });
  });
  void run(() => load(0));
}
