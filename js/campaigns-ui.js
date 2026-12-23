const campaignAdminApi = "/api/admin/motivation/campaigns";
const campaignStaffApi = "/api/motivation/campaigns";
const campaignDate = new Intl.DateTimeFormat("ru-RU",{dateStyle:"short",timeStyle:"short",timeZone:"Asia/Almaty"});
const campaignLocal = new Intl.DateTimeFormat("sv-SE",{dateStyle:"short",timeStyle:"short",timeZone:"Asia/Almaty"});
const campaignPhases = {draft:"Черновик",scheduled:"Запланирована",active:"Идёт",ended:"Завершена",archived:"В архиве"};
const campaignTargets = {none:"Без перехода",learning:"Моё обучение",tasks:"Задания",shop:"Магазин подарков",auctions:"Аукционы",rating:"Соревнования",points:"История баллов"};
const campaignUnitKinds = {company:"Компания",region:"Регион",area:"Кластер",store:"Магазин",department:"Подразделение",team:"Команда"};
const campaignRange = (startsAt,endsAt) => `${campaignDate.format(new Date(startsAt))} — ${campaignDate.format(new Date(endsAt))}`;

function campaignPager(page, marker) {
  if (page.previous === null && page.next === null) return "";
  return `<nav class="management-toolbar campaign-pager" aria-label="Страницы">
    ${page.previous === null ? "" : `<button type="button" class="small-btn" ${marker}="${page.previous}">Назад</button>`}
    ${page.next === null ? "" : `<button type="button" class="small-btn" ${marker}="${page.next}">Дальше</button>`}
  </nav>`;
}

function campaignDialog(dialog,title,body,escape) {
  dialog.innerHTML = `<div class="shop-dialog-head"><h2>${escape(title)}</h2>
    <form method="dialog"><button type="submit" class="small-btn" autofocus>Закрыть</button></form></div>${body}`;
  if (!dialog.open) dialog.showModal();
}

function campaignTerms(item,escape) {
  return `<p class="campaign-dates">${campaignRange(item.startsAt,item.endsAt)} · время Алматы</p>
    <p class="campaign-text">${escape(item.summary)}</p>
    <h3>Условия участия</h3><p class="campaign-text">${escape(item.terms)}</p>
    ${item.rewardInfo ? `<h3>Награда</h3><p class="campaign-text">${escape(item.rewardInfo)}</p>` : ""}`;
}

function campaignNavigation(target) {
  if (!target || target === "none") return "";
  const isDirect = ["learning","tasks"].includes(target);
  return `<button type="button" class="small-btn" data-view="${isDirect ? target : "motivation"}"
    ${isDirect ? "" : `data-motivation-section="${target}"`}>${campaignTargets[target]}</button>`;
}

export function renderStaffCampaigns() {
  return `<section class="card settings-card campaigns" id="staff-campaigns">
    <div class="section-title"><h2>Акции RubyMarket</h2></div>
    <div class="management-toolbar" aria-label="Период акций">
      <button class="small-btn" type="button" data-campaign-period="active" aria-pressed="true">Активные</button>
      <button class="small-btn" type="button" data-campaign-period="ended" aria-pressed="false">Завершённые</button>
    </div>
    <p role="status" data-campaign-message>Загружаем акции…</p><div data-campaign-list></div>
    <dialog class="shop-dialog campaign-dialog" data-campaign-dialog aria-label="Условия акции"></dialog>
  </section>`;
}

export function attachStaffCampaigns(host,api,escape,initialId) {
  const list = host.querySelector("[data-campaign-list]");
  const message = host.querySelector("[data-campaign-message]");
  const dialog = host.querySelector("[data-campaign-dialog]");
  let period = "active", offset = 0, busy = false, openId;
  async function load(targetPeriod = period, targetOffset = offset) {
    const data = await api(`${campaignStaffApi}?period=${targetPeriod}&offset=${targetOffset}`);
    if (!host.isConnected) return;
    period = targetPeriod;
    offset = targetOffset;
    for (const button of host.querySelectorAll("[data-campaign-period]")) {
      button.setAttribute("aria-pressed",String(button.dataset.campaignPeriod === period));
    }
    list.innerHTML = data.campaigns.length ? `<div class="campaign-grid">${data.campaigns.map(item => `<article class="campaign-tile">
      <div><p class="campaign-dates">${campaignRange(item.startsAt,item.endsAt)}</p>
      <h3>${escape(item.title)}</h3><p class="campaign-text">${escape(item.summary)}</p></div>
      <div class="library-actions"><button class="small-btn" type="button" data-campaign-open="${escape(item.id)}"
        aria-label="Условия акции «${escape(item.title)}»">Условия акции</button>
      ${item.requiresAck && !item.acknowledgedAt && item.phase === "active" ? '<small class="status warn">Требует ознакомления</small>' : ""}
      ${item.acknowledgedAt ? '<small class="status ok">Ознакомление подтверждено</small>' : ""}</div>
    </article>`).join("")}</div>${campaignPager(data,"data-campaign-page")}`
      : `<p>${period === "active" ? "Для вас сейчас нет активных акций." : "Завершённых акций пока нет."}</p>${campaignPager(data,"data-campaign-page")}`;
  }
  function show(item) {
    openId = item.id;
    campaignDialog(dialog,item.title,`${campaignTerms(item,escape)}
      <p role="status" data-campaign-detail-message>${item.acknowledgedAt ? `Ознакомление подтверждено ${campaignDate.format(new Date(item.acknowledgedAt))}` : ""}</p>
      <div class="library-actions">
        ${item.phase === "active" && item.requiresAck && !item.acknowledgedAt
          ? '<button type="button" class="btn" data-campaign-ack>Подтвердить ознакомление</button>' : ""}
        ${item.phase === "active" ? campaignNavigation(item.destination) : ""}
      </div>`,escape);
  }
  async function run(operation, output = message) {
    if (busy) return;
    busy = true;
    output.textContent = "";
    try { await operation(); }
    catch (error) { if (host.isConnected) output.textContent = error.message; }
    finally { busy = false; }
  }
  async function open(id) {
    const { campaign } = await api(`${campaignStaffApi}/${encodeURIComponent(id)}`);
    if (host.isConnected) show(campaign);
  }
  host.addEventListener("click",event=>{
    const button = event.target.closest("button");
    if (!button || busy) return;
    if (button.dataset.campaignPeriod) void run(()=>load(button.dataset.campaignPeriod,0));
    if (button.dataset.campaignPage !== undefined) void run(()=>load(period,Number(button.dataset.campaignPage)));
    if (button.dataset.campaignOpen) void run(()=>open(button.dataset.campaignOpen));
    if (button.hasAttribute("data-campaign-ack")) void run(async()=>{
      button.disabled = true;
      const id = openId;
      try {
        const result = await api(`${campaignStaffApi}/${encodeURIComponent(id)}/acknowledge`,{method:"POST",body:"{}"});
        if (host.isConnected && dialog.open && id === openId) {
          dialog.querySelector("[data-campaign-detail-message]").textContent =
            `Ознакомление подтверждено ${campaignDate.format(new Date(result.acknowledgedAt))}`;
          button.remove();
        }
        await load().catch(error=>{ if (host.isConnected) message.textContent=error.message; });
      } finally { button.disabled = false; }
    },dialog.querySelector("[data-campaign-detail-message]"));
  });
  void run(async()=>{
    await load();
    if (initialId && host.isConnected) await open(initialId);
  });
}

export function renderCampaignsManagement({ reportsOnly = false } = {}) {
  return `<section class="card settings-card campaigns" data-campaigns-management>
    <div class="management-toolbar">${reportsOnly ? "<h2>Отчёты по акциям</h2>"
      : '<button type="button" class="btn" data-campaign-new>Создать акцию</button>'}
      <button type="button" class="small-btn" data-campaign-reload>Обновить</button></div>
    <p role="status" data-campaign-message>Загружаем акции…</p><div data-campaign-editor></div><div data-campaign-list></div>
    <dialog class="shop-dialog campaign-dialog" data-campaign-dialog aria-label="Просмотр акции"></dialog>
  </section>`;
}

export function attachCampaignsManagement(host,api,escape, options = {}) {
  const message = host.querySelector("[data-campaign-message]");
  const editor = host.querySelector("[data-campaign-editor]");
  const list = host.querySelector("[data-campaign-list]");
  const dialog = host.querySelector("[data-campaign-dialog]");
  let campaigns = [], units = [], offset = 0, selected = null, selectedUnits = new Map(), busy = false;
  let appliedAwardFilters = new URLSearchParams();
  const send = (path,body,method = "POST") => api(path,{method,body:JSON.stringify(body)});
  const eventPath = id => `${campaignAdminApi}/${encodeURIComponent(id)}`;
  const local = date => campaignLocal.format(date).replace(" ","T");
  const getId = id => campaigns.find(campaign=>campaign.id === id);

  async function load(page = offset) {
    const result = await api(`${campaignAdminApi}?offset=${page}`);
    if (!host.isConnected) return;
    message.textContent = "";
    offset = page;
    ({campaigns,units} = result);
    list.innerHTML = campaigns.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Акция</th><th>Аудитория</th><th>Период</th><th>Статус</th><th>Действия</th></tr></thead>
      <tbody>${campaigns.map(item=>`<tr><td><strong>${escape(item.title)}</strong></td>
        <td>${item.audience === "company" ? "Вся компания" : escape(item.units.map(unit=>unit.name).join(", "))}</td>
        <td>${campaignRange(item.startsAt,item.endsAt)}</td>
        <td>${campaignPhases[item.phase]}${item.requiresAck ? `<small>Подтверждений: ${item.confirmations}</small>` : ""}</td>
        <td><div class="library-actions">
          <button class="small-btn" type="button" data-campaign-admin-action="view" data-id="${item.id}">Посмотреть</button>
          ${options.reportsOnly ? "" : item.status === "draft" ? `<button class="small-btn" type="button" data-campaign-admin-action="edit" data-id="${item.id}">Изменить</button>
            <button class="small-btn" type="button" data-campaign-admin-action="publish" data-id="${item.id}">Опубликовать</button>` :
            `<button class="small-btn" type="button" data-campaign-admin-action="copy" data-id="${item.id}">Копировать в черновик</button>`}
          ${item.requiresAck && item.status !== "draft" ? `<button class="small-btn" type="button" data-campaign-admin-action="receipts" data-id="${item.id}">Ознакомления</button>` : ""}
          ${item.status !== "draft" ? `<button class="small-btn" type="button" data-campaign-admin-action="awards" data-id="${item.id}">Начисления</button>` : ""}
          ${options.reportsOnly || item.status === "archived" ? "" : `<button class="small-btn" type="button" data-campaign-admin-action="archive" data-id="${item.id}">В архив</button>`}
        </div></td></tr>`).join("")}</tbody></table></div>` : "<p>Акций пока нет.</p>";
    list.insertAdjacentHTML("beforeend",campaignPager(result,"data-campaign-admin-page"));
  }

  function unitLabel(unit) {
    const parent = units.find(candidate=>candidate.id === unit.parent_id);
    return `${unit.name} · ${campaignUnitKinds[unit.unit_type] || unit.unit_type}${parent ? ` · ${parent.name}` : ""}`;
  }

  function updateUnits() {
    const form = editor.querySelector("form");
    form.querySelector("[data-campaign-scope]").hidden = form.elements.audience.value === "company";
    form.elements.unitPick.replaceChildren(new Option("Выберите подразделение",""),
      ...units.filter(unit=>!selectedUnits.has(unit.id)).map(unit=>new Option(unitLabel(unit),unit.id)));
    form.querySelector("[data-campaign-unit-list]").innerHTML = [...selectedUnits.values()].map(unit=>`<li>
      <span>${escape(unit.name)}${unit.active === 0 ? " · отключено" : ""}</span>
      <button class="small-btn" type="button" data-campaign-remove-unit="${escape(unit.id)}" aria-label="Убрать ${escape(unit.name)}">Убрать</button></li>`).join("");
  }

  function edit(source = null,copy = false) {
    selected = copy ? null : source;
    selectedUnits = new Map((source?.units || []).map(unit=>[unit.id,unit]));
    const now = Date.now();
    const starts = !copy && source?.startsLocal || local(now);
    const ends = !copy && source?.endsLocal || local(now + 7 * 86400000);
    editor.innerHTML = `<section class="shop-editor"><h3>${selected ? "Редактирование акции" : "Новая акция"}</h3>
      <form data-campaign-editor-form>
        <label class="form-field"><span>Название</span><input class="field" name="title" maxlength="140" required value="${escape(source?.title)}"></label>
        <label class="form-field"><span>Краткое описание</span><textarea class="field" name="summary" maxlength="240" rows="2" required>${escape(source?.summary)}</textarea></label>
        <label class="form-field"><span>Условия участия</span><textarea class="field" name="terms" maxlength="5000" rows="5" required>${escape(source?.terms)}</textarea></label>
        <label class="form-field"><span>Награда и порядок получения</span><textarea class="field" name="rewardInfo" maxlength="800" rows="2">${escape(source?.rewardInfo)}</textarea></label>
        <div class="form-grid">
          <label class="form-field"><span>Начало · Алматы</span><input class="field" type="datetime-local" name="startsLocal" value="${escape(starts)}" required></label>
          <label class="form-field"><span>Окончание · Алматы</span><input class="field" type="datetime-local" name="endsLocal" value="${escape(ends)}" required></label>
          <label class="form-field"><span>Для кого</span><select class="select" name="audience">
            <option value="company">Для всей компании</option><option value="branches" ${source?.audience === "branches" ? "selected" : ""}>Для выбранных подразделений</option>
          </select></label>
          <label class="form-field"><span>Куда перейти из акции</span><select class="select" name="destination">
            ${Object.entries(campaignTargets).map(([key,label])=>`<option value="${key}" ${source?.destination === key ? "selected" : ""}>${label}</option>`).join("")}
          </select></label>
        </div>
        <fieldset data-campaign-scope><legend>Подразделения и их дочерние команды</legend>
          <label class="form-field"><span>Подразделение</span><select class="select" name="unitPick"></select></label>
          <button class="small-btn" type="button" data-campaign-add-unit>Добавить подразделение</button>
          <ul class="service-items" data-campaign-unit-list></ul>
        </fieldset>
        <label class="toggle-row"><span>Уведомить внутри портала о начале акции</span><input type="checkbox" name="notify" ${source?.notify ? "checked" : ""}></label>
        <label class="toggle-row"><span>Запросить подтверждение ознакомления</span><input type="checkbox" name="requiresAck" ${source?.requiresAck ? "checked" : ""}></label>
        <p role="status" data-campaign-editor-message></p>
        <div class="library-actions"><button type="submit" class="btn">Сохранить черновик</button>
          <button type="button" class="small-btn" data-campaign-preview>Предпросмотр</button>
          <button type="button" class="small-btn" data-campaign-cancel>Отмена</button></div>
      </form></section>`;
    updateUnits();
    editor.querySelector("input[name=title]").focus();
  }

  function formValues(form) {
    const {title,summary,terms,rewardInfo,startsLocal,endsLocal,audience,destination,notify,requiresAck} = form.elements;
    return { title:title.value,summary:summary.value,terms:terms.value,rewardInfo:rewardInfo.value,startsLocal:startsLocal.value,
      endsLocal:endsLocal.value,audience:audience.value,destination:destination.value,notify:notify.checked,
      requiresAck:requiresAck.checked,unitIds:audience.value === "branches" ? [...selectedUnits.keys()] : [],revision:selected?.revision };
  }

  async function run(operation,output = message) {
    if (busy) return;
    busy = true;
    output.textContent = "";
    try { await operation(); }
    catch (error) { if (host.isConnected) (output.isConnected ? output : message).textContent = error.message; }
    finally { busy = false; }
  }

  function preview(item,numbers) {
    const audience = numbers ? `<p>В аудитории ${numbers.eligible} · активных учётных записей ${numbers.withAccount}</p>` : "";
    campaignDialog(dialog,item.title,`${audience}${campaignTerms(item,escape)}
      ${item.destination !== "none" ? `<p>Переход в раздел «${campaignTargets[item.destination]}»</p>` : ""}
      ${item.requiresAck ? "<p>Сотрудник сможет подтвердить ознакомление.</p>" : ""}`,escape);
  }

  function awards(item) {
    campaignDialog(dialog,`Начисления · ${item.title}`,`
      <form class="campaign-award-filters" data-campaign-award-filter data-campaign-id="${escape(item.id)}">
        <label class="form-field"><span>Сотрудник</span><input type="search" name="employee" class="field" maxlength="160" placeholder="ФИО или ID сотрудника"></label>
        <label class="form-field"><span>Вид награды</span><select name="reward" class="select">
          <option value="">Все виды</option><option value="points">Баллы</option><option value="digital">Цифровая награда</option>
        </select></label>
        <label class="form-field"><span>Дата с</span><input type="date" name="from" class="field"></label>
        <label class="form-field"><span>Дата по</span><input type="date" name="to" class="field"></label>
        <button type="submit" class="small-btn">Применить</button>
      </form>
      <p class="hint">Даты по времени Алматы.</p>
      <p data-campaign-award-status role="status"></p><section data-campaign-award-results aria-label="Журнал начислений"></section>`,escape);
    appliedAwardFilters=new URLSearchParams();
    requestAwardPage(item.id,appliedAwardFilters,0);
  }

  function requestAwardPage(id,filters,page) {
    const status=dialog.querySelector("[data-campaign-award-status]");
    const form=dialog.querySelector("[data-campaign-award-filter]");
    const submit=form.querySelector('button[type="submit"]');
    void run(async()=>{
      status.textContent="Загружаем начисления…";
      submit.disabled=true;
      try { await loadAwards(id,filters,page); }
      finally { submit.disabled=false; }
    },status);
  }

  async function loadAwards(id,filters,page) {
    const path=`${eventPath(id)}/awards`;
    const query=new URLSearchParams(filters);
    query.set("offset",String(page));
    const data=await api(`${path}?${query}`);
    if (!host.isConnected || !dialog.open || dialog.querySelector("[data-campaign-award-filter]")?.dataset.campaignId!==id) return;
    appliedAwardFilters=filters;
    const {numbers,items}=data;
    const csv=new URLSearchParams(filters);
    csv.set("format","csv");
    const results=dialog.querySelector("[data-campaign-award-results]");
    results.innerHTML=`<div class="result-summary">
      <div><small>Получателей</small><b>${numbers.recipients}</b></div><div><small>Баллов выдано</small><b>${numbers.points}</b></div>
      <div><small>Начислений баллов</small><b>${numbers.pointAwards}</b></div><div><small>Цифровых наград</small><b>${numbers.digitalAwards}</b></div>
      </div>${items.length ? `<div class="management-toolbar"><a class="small-btn" href="${escape(`${path}?${csv}`)}">Выгрузить CSV</a></div>
        <div class="table-wrap" role="region" aria-label="Таблица начислений" tabindex="0"><table>
          <thead><tr><th scope="col">Сотрудник</th><th scope="col">Дата и событие</th><th scope="col">Правило</th><th scope="col">Награда</th></tr></thead>
          <tbody>${items.map(row=>`<tr>
            <td><strong>${escape(row.employeeName)}</strong><small>${escape(row.employeeId)}</small></td>
            <td>${campaignDate.format(new Date(row.occurredAt))}<small>${escape(row.eventLabel)}
              ${row.reference ? ` · ${escape(row.reference)}` : ""}</small></td>
            <td>${escape(row.ruleName)}<small>Версия ${row.ruleVersion}</small></td>
            <td>${row.points ? `<span>${row.points} баллов</span>` : ""}
              ${row.achievementName ? `<small>${escape(row.achievementName)} · версия ${row.achievementVersion}</small>` : ""}</td>
          </tr>`).join("")}</tbody>
        </table></div>` : "<p>Начислений по выбранным фильтрам пока нет.</p>"}
      ${campaignPager(data,"data-campaign-award-page")}`;
    dialog.querySelector("[data-campaign-award-status]").textContent=items.length ? `Записи ${page+1}–${page+items.length}` : "";
  }

  async function receipts(item,page = 0) {
    const data = await api(`${eventPath(item.id)}/receipts?offset=${page}`);
    if (!host.isConnected) return;
    campaignDialog(dialog,`Ознакомления · ${item.title}`,`
      <p>В текущей аудитории подтвердили ${data.numbers.confirmedInAudience} из ${data.numbers.eligible}.
        Всего за время акции ${data.numbers.confirmations}.</p>
      ${data.receipts.length ? `<div class="table-wrap"><table><thead><tr><th>Сотрудник</th><th>Подразделение на дату подтверждения</th><th>Дата</th></tr></thead>
        <tbody>${data.receipts.map(row=>`<tr><td>${escape(row.employee_name)}<small>${escape(row.employee_id)}</small></td>
          <td>${escape(row.organization_name || "—")}</td><td>${campaignDate.format(new Date(row.acknowledged_at))}</td></tr>`).join("")}</tbody></table></div>`
        : "<p>Подтверждений пока нет.</p>"}
      <div data-campaign-receipt-id="${item.id}">${campaignPager(data,"data-campaign-receipt-page")}</div>`,escape);
  }

  host.addEventListener("change",event=>{
    if (event.target.name === "audience" && editor.contains(event.target)) updateUnits();
  });
  host.addEventListener("submit",event=>{
    const form = event.target;
    if (form.matches("[data-campaign-award-filter]")) {
      event.preventDefault();
      requestAwardPage(form.dataset.campaignId,new URLSearchParams(new FormData(form)),0);
      return;
    }
    if (!form.matches("[data-campaign-editor-form]")) return;
    event.preventDefault();
    void run(async()=>{
      const payload = formValues(form);
      await send(selected ? eventPath(selected.id) : campaignAdminApi,payload,selected ? "PUT" : "POST");
      editor.replaceChildren();
      await load(0);
      message.textContent = "Черновик сохранён.";
    },form.querySelector("[data-campaign-editor-message]"));
  });
  host.addEventListener("click",event=>{
    const button = event.target.closest("button");
    if (!button || busy) return;
    if (button.hasAttribute("data-campaign-new")) edit();
    if (button.hasAttribute("data-campaign-cancel")) editor.replaceChildren();
    if (button.hasAttribute("data-campaign-add-unit")) {
      const id = editor.querySelector("select[name=unitPick]").value;
      if (id && selectedUnits.size < 30) selectedUnits.set(id,units.find(unit=>unit.id === id));
      else if (id) message.textContent = "Можно добавить до 30 подразделений.";
      updateUnits();
    }
    if (button.hasAttribute("data-campaign-remove-unit")) {
      selectedUnits.delete(button.dataset.campaignRemoveUnit);
      updateUnits();
    }
    if (button.hasAttribute("data-campaign-reload")) void run(()=>load());
    if (button.dataset.campaignAdminPage !== undefined) void run(()=>load(Number(button.dataset.campaignAdminPage)));
    if (button.dataset.campaignReceiptPage !== undefined) {
      void run(()=>receipts(getId(button.closest("[data-campaign-receipt-id]").dataset.campaignReceiptId),Number(button.dataset.campaignReceiptPage)));
    }
    if (button.dataset.campaignAwardPage !== undefined) {
      const form=dialog.querySelector("[data-campaign-award-filter]");
      requestAwardPage(form.dataset.campaignId,appliedAwardFilters,Number(button.dataset.campaignAwardPage));
    }
    if (button.hasAttribute("data-campaign-preview")) {
      const form = editor.querySelector("form");
      if (form.reportValidity()) void run(async()=>{
        const input = formValues(form);
        const {numbers,startsAt,endsAt} = await send(`${campaignAdminApi}/preview`,input);
        if (host.isConnected) preview({...input,startsAt,endsAt},numbers);
      },form.querySelector("[data-campaign-editor-message]"));
    }
    const action = button.dataset.campaignAdminAction;
    if (!action) return;
    const item = getId(button.dataset.id);
    if (action === "edit" || action === "copy") edit(item,action === "copy");
    if (action === "view") preview(item);
    if (action === "awards") awards(item);
    if (action === "receipts") void run(()=>receipts(item));
    if (action === "publish" || action === "archive") {
      const accepted = action === "archive" ? confirm(`Переместить акцию «${item.title}» в архив?`) :
        confirm(`Опубликовать «${item.title}» на период ${campaignRange(item.startsAt,item.endsAt)}?`);
      if (!accepted) return;
      void run(async()=>{
        const {campaign} = await send(`${eventPath(item.id)}/${action}`,{revision:item.revision});
        if (item.id === selected?.id) editor.replaceChildren();
        await load(0);
        message.textContent = {archived:"Акция в архиве.",scheduled:"Публикация запланирована.",active:"Акция опубликована."}[campaign.phase] || "";
      });
    }
  });
  void run(async () => {
    message.textContent = "Загружаем акции…";
    await load();
    const item = options.campaign ? (getId(options.campaign) || (await api(eventPath(options.campaign))).campaign) : null;
    if (!host.isConnected) return;
    if (item?.status === "draft") edit(item);
    else if (item) preview(item);
    else if (options.create) edit();
  });
}
