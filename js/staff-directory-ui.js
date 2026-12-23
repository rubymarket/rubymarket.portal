const directoryBindings = new WeakMap();
const directoryPageSize = 25;
const directoryEscape = value => String(value ?? "").replace(/[&<>"']/g, ch =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const directoryLabels = {
  registered: "Зарегистрирован", waiting: "Ожидает регистрации", inactive: "Архив",
  leave: "В отпуске", unknown: "Статус не указан",
};
const directoryStatus = row => row.employment_status === "active" ? row.registered ? "registered" : "waiting" : row.employment_status;

const importHistoryBindings = new WeakMap();
const importHistoryDate = new Intl.DateTimeFormat("ru-RU",{dateStyle:"short",timeStyle:"short",timeZone:"Asia/Almaty"});
const importChangeLabels = {added:"Добавлен",updated:"Обновлён",reactivated:"Возвращён в список",deactivated:"Отключён"};
const previewChangeLabels = {added:"Будет добавлен",updated:"Будет обновлён",reactivated:"Будет возвращён",deactivated:"Будет перенесён в архив"};
const importFieldLabels = {
  name:"ФИО",position:"Должность",unit:"Подразделение",hireDate:"Дата приёма",birthday:"Дата рождения",
  email:"Почта",phone:"Телефон",login:"Контакт для входа",status:"Статус",source:"Связь с 1С",attributes:"Поля кадрового списка",
};

const rosterPath = "/api/admin/registration/import";
const rosterPartLength = 128 * 1024;
const rosterFileSize = 8 * 1024 * 1024;

async function decodeRosterFile(file) {
  if (file.size > rosterFileSize) throw new Error("Размер кадрового CSV должен быть не больше 8 МБ.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch {
    const choices = ["windows-1251", "ibm866"].map(encoding => new TextDecoder(encoding).decode(bytes));
    return choices.find(text => /фио/i.test(text.split(/\r?\n/, 1)[0])) || choices[0];
  }
}

export async function previewStaffRoster(file, api, onProgress) {
  const csv = await decodeRosterFile(file);
  if (!csv.trim()) throw new Error("Кадровый файл пуст.");
  if (new Blob([csv]).size > rosterFileSize) throw new Error("Размер кадрового CSV превышает 8 МБ после декодирования.");
  const parts = [];
  for (let start = 0; start < csv.length;) {
    let end = Math.min(start + rosterPartLength, csv.length);
    const last = csv.charCodeAt(end - 1);
    if (end < csv.length && last >= 0xd800 && last <= 0xdbff) end--;
    parts.push(csv.slice(start, end));
    start = end;
  }
  const uploadId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  async function post(path, data) {
    const request = { method: "POST", body: JSON.stringify(data) };
    try { return await api(path, request); }
    catch (failure) {
      if (failure.status && ![502, 503, 504].includes(failure.status)) throw failure;
      return api(path, request);
    }
  }
  for (const [index, part] of parts.entries()) {
    onProgress(`Загружаем кадровый список… ${index + 1} из ${parts.length}`);
    await post(`${rosterPath}/parts`, { uploadId, index, total: parts.length, csv: part });
  }
  onProgress("Проверяем полный кадровый список…");
  return post(rosterPath, { preview: true, uploadId });
}

export function rosterImportSummary({added,updated,unchanged,reactivated,deactivated}) {
  const groups=[
    ["Добавлены",added],["Обновлены",Number.isInteger(reactivated)?updated-reactivated:updated],
    ["Возвращены",reactivated],["Без изменений",unchanged],["Исключены и лишены доступа",deactivated],
  ];
  return groups.filter(([,count])=>Number.isInteger(count)).map(([label,count])=>`${label} — ${count}`).join(" · ");
}

export function renderRosterImportPreview(preview, returnChoices = {}) {
  const { unmatchedUnits: unmatched, additionalColumns, selectedColumns, returnReviews, returnReviewDays } = preview;
  const safe = directoryEscape;
  const unitWarning = unmatched?.count
    ? `<p class="notice-bar">Подразделение не найдено в справочнике у ${safe(unmatched.count)} строк. Строки: ${safe(unmatched.lines.join(", "))}${unmatched.count > unmatched.lines.length ? " и другие" : ""}. Прежние привязки сохранятся. Чтобы привязать этих сотрудников, укажите код подразделения и проверьте файл повторно.</p>` : "";
  const columnControls = additionalColumns.length ? `<fieldset class="form-grid roster-columns" data-roster-column-options>
    <legend>Дополнительные поля CSV</legend>
    <p>Отметьте поля, которые нужно сохранить. Проверьте обновлённый итог перед подтверждением. Пустая ячейка в выбранном столбце очищает значение в карточке.</p>
    ${additionalColumns.map(({ name, label, filled }) => `<label class="roster-column"><input type="checkbox" data-roster-column
      value="${safe(name)}" ${selectedColumns.includes(name) ? "checked" : ""}><span>${safe(label)} · заполнено строк — ${safe(filled)}</span></label>`).join("")}
    <button class="small-btn" type="button" data-action="roster-review-columns" disabled>Проверить выбранные поля</button></fieldset>` : "";
  const returnControls = returnReviews?.length ? `<fieldset class="form-grid"><legend>Возврат после перерыва от ${safe(returnReviewDays)} дней</legend>
    <p>При начале с нуля портал назначит доступные опубликованные курсы и маршруты. Прежние результаты сохранятся в истории.</p>
    ${returnReviews.map(row => `<label class="form-field"><span>${safe(row.fullName)} · дней в архиве: ${safe(row.days)}</span>
      <select class="select" data-return-employee="${safe(row.employeeId)}" required>
        <option value="">Выберите режим обучения</option>
        <option value="continue" ${returnChoices[row.employeeId] === "continue" ? "selected" : ""}>Продолжить с прежними результатами</option>
        <option value="restart" ${returnChoices[row.employeeId] === "restart" ? "selected" : ""}>Начать обучение с нуля</option>
      </select></label>`).join("")}</fieldset>` : "";
  const previewDetails = preview.added || preview.updated || preview.deactivated
    ? `<button class="small-btn" type="button" data-roster-preview-details data-kind="${preview.deactivated ? "deactivated" : ""}">Посмотреть изменения</button>
       <dialog class="shop-dialog" data-roster-preview-dialog aria-labelledby="roster-preview-dialog-title"></dialog>` : "";
  return `<div class="notice-bar">После подтверждения: ${safe(rosterImportSummary(preview))}.${preview.leaveRows ? ` Остатки отпуска в файле: ${safe(preview.leaveRows)}.` : ""}</div>
    ${previewDetails}${unitWarning}${columnControls}${returnControls}<p role="status" data-roster-review-status></p>
    <button class="btn" type="button" data-action="roster-import-confirm" data-token="${safe(preview.previewToken)}">Подтвердить полный импорт</button>`;
}

function openRosterChanges(dialog,{title,description,labels,kind="",loadPage}) {
  dialog.innerHTML=`<div class="shop-dialog-head"><div><h2 id="${dialog.getAttribute("aria-labelledby")}">${directoryEscape(title)}</h2>
    <p>${directoryEscape(description)}</p></div><form method="dialog"><button class="small-btn" autofocus>Закрыть</button></form></div>
    <label class="form-field"><span>Тип изменения</span><select class="select"><option value="">Все изменения</option>
      ${Object.entries(labels).map(([key,label])=>`<option value="${key}">${label}</option>`).join("")}
    </select></label><p role="status" data-roster-change-status></p>
    <div class="table-wrap" data-roster-change-table hidden><table><thead><tr><th scope="col">Сотрудник</th>
      <th scope="col">Изменение</th></tr></thead><tbody></tbody></table></div>
    <button type="button" class="small-btn" data-roster-change-more hidden>Показать ещё</button>`;
  const filter = dialog.querySelector("select");
  const message = dialog.querySelector("[data-roster-change-status]");
  const result = dialog.querySelector("[data-roster-change-table]");
  const nextButton = dialog.querySelector("[data-roster-change-more]");
  const body = result.querySelector("tbody");
  filter.value = kind;
  let after=null, generation=0;
  async function details(cursor=null) {
    const token=++generation;
    nextButton.disabled=true;
    message.textContent="Загружаем изменения…";
    if (cursor===null) { body.replaceChildren(); result.hidden=true; after=null; }
    try {
      const data=await loadPage(filter.value,cursor);
      if (token!==generation || !body.isConnected || !dialog.open) return;
      const rows=data.changes.map(row=>`<tr><td><strong>${directoryEscape(row.fullName)}</strong>
        ${row.previousName ? `<small>Прежнее ФИО: ${directoryEscape(row.previousName)}</small>` : ""}
        ${row.employeeId ? `<small>${directoryEscape(row.employeeId)}</small>` : ""}</td>
        <td>${labels[row.kind]}${row.line ? `<small>Строка CSV ${directoryEscape(row.line)}</small>` : ""}
        ${row.fields.length ? `<small>${row.fields.map(key=>directoryEscape(importFieldLabels[key])).join(", ")}</small>` : ""}</td></tr>`);
      body.insertAdjacentHTML("beforeend",rows.join(""));
      after=data.next;
      result.hidden=!body.childElementCount;
      message.textContent=result.hidden?"По этому фильтру изменений нет.":"";
    } catch(error) { if (token===generation) message.textContent=error.message; }
    finally {
      if (token===generation) { nextButton.disabled=false; nextButton.hidden=after===null; }
    }
  }
  filter.addEventListener("change",()=>void details());
  nextButton.addEventListener("click",()=>{if(after!==null) void details(after);});
  dialog.showModal();
  void details();
}

export function attachRosterPreviewChanges(host,api,previewToken) {
  const button = host.querySelector("[data-roster-preview-details]");
  if (!button) return;
  const dialog = host.querySelector("[data-roster-preview-dialog]");
  button.addEventListener("click",() => openRosterChanges(dialog,{title:"Предпросмотр изменений кадрового списка",
    description:"Эти изменения вступят в силу после подтверждения полного импорта.",labels:previewChangeLabels,kind:button.dataset.kind,
    loadPage:(kind,offset) => api(`${rosterPath}/preview-changes`,{method:"POST",body:JSON.stringify({previewToken,kind,offset:offset ?? 0})}),
  }));
}

export function attachRosterImportHistory(host,api) {
  if (!host) return;
  const refresh=importHistoryBindings.get(host);
  if (refresh) return refresh();
  host.innerHTML=`<div class="section-title"><h2>История загрузок</h2>
    <button class="small-btn" type="button" data-roster-history-reload>Обновить историю</button></div>
    <p role="status" data-roster-history-status></p><div data-roster-history-items></div>
    <button class="small-btn" type="button" data-roster-history-more hidden>Показать ещё</button>
    <dialog class="shop-dialog" data-roster-history-dialog aria-labelledby="roster-history-dialog-title"></dialog>`;
  const root="/api/admin/registration/imports";
  const table=host.querySelector("[data-roster-history-items]");
  const status=host.querySelector("[data-roster-history-status]");
  const more=host.querySelector("[data-roster-history-more]");
  const dialog=host.querySelector("dialog");
  let next=null, request=0;
  async function load(before=null) {
    const token=++request;
    more.disabled=true;
    status.textContent="Загружаем историю…";
    try {
      const data=await api(before===null?root:`${root}?before=${before}`);
      if (token!==request || !host.isConnected) return;
      if (before===null) table.replaceChildren();
      if (!table.firstElementChild && data.runs.length) table.innerHTML=`<div class="table-wrap"><table><thead><tr>
        <th scope="col">Дата (Алматы)</th><th scope="col">Источник</th><th scope="col">Итог</th><th scope="col">Изменения</th>
        </tr></thead><tbody></tbody></table></div>`;
      const rows=data.runs.map(row=>{
        const source=row.source==="portal_csv"?"Загрузка CSV":row.source.startsWith("gateway:")?`Шлюз · ${row.source.slice(8)}`:"Командная строка";
        const date=importHistoryDate.format(new Date(row.appliedAt));
        const snapshot=row.snapshotAt?importHistoryDate.format(new Date(row.snapshotAt)):"";
        const summary=row.counts?rosterImportSummary(row.counts):`Принято ${row.acceptedRows} из ${row.totalRows}`;
        return `<tr><td>${directoryEscape(date)}${snapshot?`<small>Выгрузка от ${directoryEscape(snapshot)}</small>`:""}</td>
          <td>${directoryEscape(source)}${row.actor?`<small>${directoryEscape(row.actor)}</small>`:""}</td><td>${directoryEscape(summary)}</td>
          <td>${row.changesAvailable?`<button class="small-btn" type="button" data-roster-run="${directoryEscape(row.id)}" data-roster-date="${directoryEscape(date)}">Посмотреть</button>`:"Нет детализации"}</td></tr>`;
      });
      table.querySelector("tbody")?.insertAdjacentHTML("beforeend",rows.join(""));
      next=data.next;
      status.textContent=table.firstElementChild?"":"Загрузок пока нет.";
    } catch(error) { if (token===request) status.textContent=error.message; }
    finally {
      if (token===request) { more.disabled=false; more.hidden=next===null; }
    }
  }

  function openRun(id,date) {
    openRosterChanges(dialog,{title:"Изменения кадрового списка",description:date,labels:importChangeLabels,
      loadPage:(kind,after) => {
        const params=new URLSearchParams({kind});
        if (after!==null) params.set("after",after);
        return api(`${root}/${encodeURIComponent(id)}/changes?${params}`);
      },
    });
  }
  host.querySelector("[data-roster-history-reload]").addEventListener("click",()=>void load());
  more.addEventListener("click",()=>{if(next!==null) void load(next);});
  table.addEventListener("click",event=>{
    const button=event.target.closest("[data-roster-run]");
    if(button) openRun(button.dataset.rosterRun,button.dataset.rosterDate);
  });
  importHistoryBindings.set(host,load);
  return load();
}

export function attachStaffDirectory(host, api, notify) {
  if (!host) return;
  const existing = directoryBindings.get(host);
  if (existing) return existing();
  host.innerHTML = `
    <div class="directory-filters">
      <label class="form-field"><span>Поиск сотрудников</span><input class="field" type="search" data-directory-query placeholder="ФИО или должность"></label>
      <label class="form-field"><span>Подразделение</span><select class="select" data-directory-unit><option value="">Все подразделения</option></select></label>
      <label class="form-field"><span>Статус</span><select class="select" data-directory-status><option value="">Все статусы</option>
        ${Object.entries(directoryLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
      <label class="form-field"><span>Кадровая сверка</span><select class="select" data-directory-reconcile>
        <option value="">Все карточки</option><option value="unit">Без привязки к подразделению</option>
      </select></label>
      <button class="small-btn" type="button" data-directory-action="reset">Сбросить</button>
    </div>
    <p class="directory-count" role="status" data-directory-count>Загружаем список…</p>
    <div data-directory-results></div>
    <dialog class="directory-drawer" aria-labelledby="directory-edit-title">
      <form data-directory-edit>
        <header><div><h3 id="directory-edit-title">Редактировать сотрудника</h3><p data-directory-person></p></div>
          <button class="small-btn" type="button" aria-label="Закрыть" data-directory-action="close">✕</button></header>
        <label class="form-field"><span>ФИО</span><input class="field" name="fullName" maxlength="180" required></label>
        <label class="form-field"><span>Должность</span><input class="field" name="positionTitle" maxlength="180"></label>
        <label class="form-field"><span>Подразделение</span><select class="select" name="orgUnitId"></select></label>
        <label class="form-field"><span>Дата рождения</span><input class="field" name="birthDate" maxlength="40" placeholder="ДД.ММ.ГГГГ"></label>
        <p class="directory-error" data-directory-error role="alert"></p>
        <div class="library-actions"><button class="btn" type="submit">Сохранить</button><button class="small-btn" type="button" data-directory-action="close">Отмена</button></div>
      </form>
    </dialog>`;
  const query = host.querySelector("[data-directory-query]");
  const unit = host.querySelector("[data-directory-unit]");
  const status = host.querySelector("[data-directory-status]");
  const reconcile = host.querySelector("[data-directory-reconcile]");
  const count = host.querySelector("[data-directory-count]");
  const results = host.querySelector("[data-directory-results]");
  const dialog = host.querySelector("dialog");
  const form = host.querySelector("form");
  const errorText = host.querySelector("[data-directory-error]");
  let employees = [], page = 0, selected, pending = false, request = 0;
  const normalize = value => String(value ?? "").trim().toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
  const endpoint = employee => `/api/admin/employees/${encodeURIComponent(employee.id)}`;

  function render() {
    const words = normalize(query.value).split(/\s+/).filter(Boolean);
    const filtered = employees.filter(row => {
      const haystack = normalize([row.full_name, row.position_title, row.org_unit_name].join(" "));
      return (!unit.value || row.org_unit_name === unit.value) && (!status.value || directoryStatus(row) === status.value)
        && (reconcile.value !== "unit" || !row.org_unit_id)
        && words.every(word => haystack.includes(word));
    });
    const pages = Math.max(1, Math.ceil(filtered.length / directoryPageSize));
    page = Math.min(page, pages - 1);
    const from = page * directoryPageSize;
    count.textContent = filtered.length
      ? `Показано ${from + 1}–${Math.min(from + directoryPageSize, filtered.length)} из ${filtered.length}`
      : employees.length ? "По выбранным фильтрам никого не найдено." : "В справочнике пока нет сотрудников.";
    results.innerHTML = filtered.length ? `<div class="table-wrap directory-table"><table aria-label="Реестр сотрудников" role="table">
      <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Сотрудник</th><th role="columnheader" scope="col">Должность и подразделение</th><th role="columnheader" scope="col">Статус</th><th role="columnheader" scope="col">Действия</th></tr></thead>
      <tbody role="rowgroup">${filtered.slice(from, from + directoryPageSize).map(row => `<tr role="row">
        <td role="cell"><strong>${directoryEscape(row.full_name)}</strong><small>ID в портале: ${directoryEscape(row.id)}</small></td>
        <td role="cell">${directoryEscape(row.position_title || "—")}<small>${directoryEscape(row.org_unit_name || "Подразделение не указано")}</small></td>
        <td role="cell"><span class="status ${directoryStatus(row) === "registered" ? "ok" : ""}">${directoryLabels[directoryStatus(row)] || directoryLabels.unknown}</span></td>
        <td role="cell"><div class="directory-row-actions"><button class="small-btn" type="button" data-directory-action="edit" data-id="${directoryEscape(row.id)}">Изменить</button>
          ${row.employment_status === "inactive" ? "" : `<button class="small-btn" type="button" data-directory-action="archive" data-id="${directoryEscape(row.id)}">Архивировать</button>`}</div></td>
        </tr>`).join("")}</tbody></table></div>
        ${pages > 1 ? `<div class="library-actions directory-pagination"><button class="small-btn" type="button" data-directory-action="prev" ${page === 0 ? "disabled" : ""}>Назад</button>
          <span>Страница ${page + 1} из ${pages}</span><button class="small-btn" type="button" data-directory-action="next" ${page === pages - 1 ? "disabled" : ""}>Далее</button></div>` : ""}` : "";
  }
  async function refresh() {
    const revision = ++request;
    try {
      const [data, structure] = await Promise.all([api("/api/admin/employees"), api("/api/admin/org-units")]);
      if (revision !== request || !host.isConnected) return;
      employees = data.employees;
      form.elements.orgUnitId.replaceChildren(new Option("Без подразделения", ""),
        ...structure.units.filter(item => item.active).map(item =>
          new Option([item.parent_name, item.name].filter(Boolean).join(" / "), item.id)));
      const current = unit.value;
      const departments = new Set(employees.map(row => row.org_unit_name).filter(Boolean));
      if (current) departments.add(current);
      unit.replaceChildren(new Option("Все подразделения", ""), ...[...departments].sort((a, b) => a.localeCompare(b, "ru")).map(name => new Option(name, name)));
      unit.value = current;
      render();
    } catch (error) { if (revision === request) count.textContent = error.message; }
  }
  directoryBindings.set(host, refresh);
  const applyFilters = () => { page = 0; render(); };
  query.addEventListener("input", applyFilters);
  unit.addEventListener("change", applyFilters);
  status.addEventListener("change", applyFilters);
  reconcile.addEventListener("change", applyFilters);
  dialog.addEventListener("cancel", event => { if (pending) event.preventDefault(); });
  host.addEventListener("click", async event => {
    const button = event.target.closest("[data-directory-action]");
    if (!button || pending) return;
    const action = button.dataset.directoryAction;
    if (action === "reset") { query.value = unit.value = status.value = reconcile.value = ""; applyFilters(); query.focus(); return; }
    if (action === "prev" || action === "next") {
      page = Math.max(0, page + (action === "next" ? 1 : -1));
      render();
      const focus = results.querySelector(`[data-directory-action="${action}"]:not([disabled])`) || results.querySelector(".directory-pagination button:not([disabled])");
      focus?.focus();
      return;
    }
    if (action === "close") { dialog.close(); return; }
    const row = employees.find(item => item.id === button.dataset.id);
    if (!row) return;
    if (action === "edit") {
      selected = row;
      dialog.querySelector("[data-directory-person]").textContent = row.full_name;
      form.elements.fullName.value = row.full_name;
      form.elements.positionTitle.value = row.position_title || "";
      const department = form.elements.orgUnitId;
      for (const option of department.querySelectorAll("option[data-previous]")) option.remove();
      if (row.org_unit_id && !Array.from(department.options).some(option => option.value === row.org_unit_id)) {
        const previous = new Option(row.org_unit_name || "Текущее подразделение", row.org_unit_id);
        previous.dataset.previous = "";
        department.add(previous);
      }
      department.value = row.org_unit_id || "";
      form.elements.birthDate.value = row.birth_date || "";
      errorText.textContent = "";
      dialog.showModal();
      return;
    }
    if (action === "archive" && confirm(`Архивировать сотрудника «${row.full_name}»? Доступ будет закрыт, история обучения сохранится.`)) {
      pending = true;
      try { await api(endpoint(row), { method: "DELETE" }); await refresh(); notify("Сотрудник перемещён в архив"); query.focus(); }
      catch (error) { notify(error.message); }
      finally { pending = false; }
    }
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (pending || !selected) return;
    const body = Object.fromEntries(new FormData(form));
    pending = true;
    const submit = form.querySelector("[type=submit]");
    submit.disabled = true;
    errorText.textContent = "";
    try {
      await api(endpoint(selected), { method: "PUT", body: JSON.stringify(body) });
      dialog.close();
      await refresh();
      const current = [...results.querySelectorAll('[data-directory-action="edit"]')].find(button => button.dataset.id === selected.id);
      (current || query).focus();
      notify("Данные сотрудника обновлены");
    } catch (error) { errorText.textContent = error.message; }
    finally { pending = false; submit.disabled = false; }
  });
  return refresh();
}
