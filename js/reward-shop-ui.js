const rewardAdminApi = "/api/admin/motivation/rewards";
const rewardShopDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Almaty" });
const rewardShopPoints = new Intl.NumberFormat("ru-RU");
const rewardShopSort = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });
const rewardOrderStatus = { requested: "На рассмотрении", approved: "Одобрена", issued: "Выдана", rejected: "Отклонена", cancelled: "Отменена" };
const rewardKinds = { standard: "Обычная награда", day_off: "Дополнительный выходной", event_invitation: "Приглашение на мероприятие", privilege: "Другая привилегия" };
const rewardStockLabels = {
  baseline: "Остаток при обновлении портала", initial: "Начальный остаток", adjustment: "Корректировка остатка",
  receipt: "Приход", write_off: "Списание", order_reserved: "Резерв по заявке", order_released: "Резерв заявки снят",
  order_issued: "Выдача по заявке", auction_reserved: "Резерв под аукцион", auction_released: "Резерв аукциона снят",
  auction_transferred: "Резерв передан в заявку победителя",
};
const rewardPrivilegeLabel = kind => kind && kind !== "standard" ? rewardKinds[kind] : "";
const rewardAmount = value => rewardShopPoints.format(value);

function rewardFulfillment(item, escape) {
  const label = rewardPrivilegeLabel(item.fulfillment_kind);
  return `${label ? `<small>${label}</small>` : ""}
    ${item.privilege_date ? `<p><strong>Согласованная дата</strong> <time datetime="${escape(item.privilege_date)}">${escape(item.privilege_date.split("-").reverse().join("."))}</time></p>` : ""}
    ${item.privilege_confirmation ? `<p class="shop-text">${escape(item.privilege_confirmation)}</p>` : ""}
    ${item.fulfillment_terms ? `<details><summary>Условия получения</summary><p class="shop-text">${escape(item.fulfillment_terms)}</p></details>` : ""}`;
}

function rewardPicture(item, escape, eager = false) {
  const placeholder = escape(item.metadata?.icon || "🎁");
  const src = `/api/motivation/rewards/${encodeURIComponent(item.id)}/photo?v=${item.offer_revision}`;
  return `<div class="shop-cover"><span aria-hidden="true">${placeholder}</span>${item.has_photo ?
    `<img alt="${escape(item.title)}" src="${src}" ${eager ? "" : 'loading="lazy"'} decoding="async">` : ""}</div>`;
}

export function renderRewardShop(data, escape) {
  const categories = [...new Set(data.rewards.map(item => item.category))].sort(rewardShopSort.compare);
  return `<section id="staff-reward-shop">
    <div class="section-title"><h2>Магазин подарков</h2></div>
    ${categories.length ? `<form class="card settings-card shop-filters" data-shop-filters>
      <label class="form-field"><span>Найти подарок</span><input class="field" type="search" name="search" maxlength="120"></label>
      <label class="form-field"><span>Категория</span><select class="select" name="category"><option value="">Все категории</option>
        ${categories.map(category => `<option value="${escape(category)}">${escape(category)}</option>`).join("")}</select></label>
      <label class="form-field"><span>Сортировка</span><select class="select" name="sort">
        <option value="name">По названию</option><option value="asc">Сначала дешевле</option><option value="desc">Сначала дороже</option>
      </select></label><label class="staff-route-required"><input type="checkbox" name="affordable"> Хватает баллов и есть в наличии</label>
    </form>` : ""}
    <p role="status" data-shop-count></p><div class="shop-grid" data-shop-items></div>
    <dialog class="shop-dialog" data-shop-details aria-labelledby="shop-dialog-title"></dialog>
  </section>`;
}

export function attachRewardShop(host, data, escape, filters) {
  host.addEventListener("error", event => {
    if (event.target.matches(".shop-cover img")) event.target.hidden = true;
  }, true);
  const form = host.querySelector("[data-shop-filters]");
  const items = host.querySelector("[data-shop-items]");
  const count = host.querySelector("[data-shop-count]");
  const keyText = value => String(value ?? "").trim().toLocaleLowerCase("ru");
  function paint() {
    const { search, category, affordable, sort } = filters;
    const query = keyText(search);
    const matches = data.rewards.filter(item => (!category || item.category === category) &&
      (!affordable || (item.available > 0 && data.balance >= item.points_cost)) &&
      (!query || keyText(item.title + " " + item.category + " " + (rewardPrivilegeLabel(item.fulfillment_kind) || "")).includes(query)));
    matches.sort((a, b) => {
      const price = sort === "desc" ? b.points_cost - a.points_cost : sort === "asc" ? a.points_cost - b.points_cost : 0;
      return price || rewardShopSort.compare(a.title, b.title);
    });
    count.textContent = data.rewards.length ? `Найдено: ${matches.length}` : "";
    items.innerHTML = matches.length ? matches.map(item => `<article class="card shop-card">
      ${rewardPicture(item, escape)}
      <div class="shop-card-content">
        <small>${escape(rewardPrivilegeLabel(item.fulfillment_kind) || item.category)}</small><h3>${escape(item.title)}</h3>
        <b class="shop-price">${rewardAmount(item.points_cost)} баллов</b>
        <small class="shop-stock">${item.available > 0 ? `В наличии: ${item.available}` : "Нет в наличии"}
          ${item.available && data.balance < item.points_cost ? ` · Не хватает ${rewardAmount(item.points_cost - data.balance)} б.` : ""}</small>
        <button type="button" class="small-btn" data-action="staff-reward-details" data-id="${escape(item.id)}"
          aria-label="Подробнее о награде «${escape(item.title)}»">Подробнее</button>
      </div></article>`).join("") : `<p>${data.rewards.length ? "Подходящих наград нет." : "В магазине пока нет наград."}</p>`;
  }
  if (form) {
    const { search, category, sort, affordable } = form.elements;
    search.value = filters.search;
    category.value = filters.category;
    // An administrator may have removed the last reward in the selected category.
    filters.category = category.value;
    sort.value = filters.sort;
    affordable.checked = filters.affordable;
    const update = () => {
      Object.assign(filters, { search: search.value, category: category.value, sort: sort.value, affordable: affordable.checked });
      paint();
    };
    form.addEventListener("input", update);
    form.addEventListener("submit", event => { event.preventDefault(); update(); });
  }
  paint();
}

export function openRewardDetails(dialog, item, balance, escape) {
  const available = item.available > 0;
  const enough = balance >= item.points_cost;
  dialog.innerHTML = `<div class="shop-dialog-head"><h2 id="shop-dialog-title">${escape(item.title)}</h2>
    <form method="dialog"><button class="small-btn" type="submit" aria-label="Закрыть карточку" autofocus>Закрыть</button></form></div>
    ${rewardPicture(item, escape, true)}
    <p class="shop-price">${rewardAmount(item.points_cost)} баллов <small>· ${available ? `В наличии: ${item.available}` : "Нет в наличии"}</small></p>
    ${item.description ? `<p class="shop-text">${escape(item.description)}</p>` : ""}
    <h3>Как получить</h3><p class="shop-text">${escape(item.fulfillment_terms || "После одобрения обратитесь к администратору портала для получения.")}</p>
    <p class="hint">${!available ? "Сейчас подарок недоступен." : !enough ? `Не хватает ${rewardAmount(item.points_cost - balance)} баллов.`
      : "При оформлении баллы списываются, а подарок резервируется. Если заявку отклонят, баллы вернутся."}</p>
    <p data-shop-exchange-message role="status"></p>
    <button type="button" class="btn" data-action="motivation-redeem" data-id="${escape(item.id)}" data-offer-revision="${item.offer_revision}"
      ${!available || !enough ? "disabled" : ""}>Обменять за ${rewardAmount(item.points_cost)} баллов</button>`;
  dialog.showModal();
}

export function renderRewardOrders(redemptions, escape) {
  return `<section class="card settings-card"><h2>Мои заявки</h2>
    ${redemptions.length ? `<ul class="service-items shop-orders">${redemptions.map(item => `<li><div>
      <h3>${escape(item.title)}</h3><small>${rewardShopDate.format(new Date(item.requested_at))} · ${rewardAmount(item.points_cost_snapshot)} баллов</small>
      ${rewardFulfillment(item, escape)}
    </div><span class="status ${item.status === "issued" ? "ok" : ""}">${item.status === "issued" && rewardPrivilegeLabel(item.fulfillment_kind) ? "Подтверждена" : escape(rewardOrderStatus[item.status] || item.status)}</span></li>`).join("")}</ul>`
      : "<p>Заявок пока нет.</p>"}</section>`;
}

export function renderRewardLedger(ledger, escape) {
  return `<section class="card settings-card"><h2>История баллов</h2><div class="table-wrap"><table>
    <thead><tr><th>Дата</th><th>Событие</th><th>Изменение</th><th>Баланс после</th></tr></thead><tbody>
    ${ledger.length ? ledger.map(item => `<tr><td>${rewardShopDate.format(new Date(item.occurred_at))}</td><td>${escape(item.description)}</td>
      <td class="${item.delta > 0 ? "points-in" : "points-out"}">${item.delta > 0 ? "+" : ""}${rewardAmount(item.delta)}</td>
      <td>${rewardAmount(item.balance_after)}</td></tr>`).join("") : '<tr><td colspan="4" class="empty">Начислений пока нет.</td></tr>'}
    </tbody></table></div></section>`;
}

export function renderRewardRedemptionsManagement() {
  return `<section class="card settings-card" id="reward-redemptions-admin">
    <div class="management-toolbar">
      <button class="small-btn" type="button" data-reward-list="active" aria-pressed="true">Активные</button>
      <button class="small-btn" type="button" data-reward-list="history" aria-pressed="false">История</button>
      <button class="small-btn" type="button" data-reward-reload>Обновить</button>
    </div>
    <p role="status" data-reward-result>Загружаем заявки…</p><div data-reward-rows></div>
    <dialog class="shop-dialog" data-reward-action aria-labelledby="reward-action-title"></dialog>
  </section>`;
}

export function attachRewardRedemptionsManagement(host, api, escape) {
  const route = "/api/admin/motivation/redemptions";
  const message = host.querySelector("[data-reward-result]");
  const list = host.querySelector("[data-reward-rows]");
  const dialog = host.querySelector("[data-reward-action]");
  let rows = [];
  let history = false;
  let offset = 0;
  let busy = false;

  async function load(showHistory, pageOffset) {
    const data = await api(showHistory ? `${route}?history=1&offset=${pageOffset}` : route);
    history = showHistory;
    offset = pageOffset;
    rows = data.redemptions;
    for (const button of host.querySelectorAll("[data-reward-list]")) {
      button.setAttribute("aria-pressed", String((button.dataset.rewardList === "history") === history));
    }
    list.innerHTML = rows.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Сотрудник</th><th>Награда</th><th>Баллы</th><th>Статус</th>${history ? "" : "<th>Действия</th>"}</tr></thead>
      <tbody>${rows.map(row => `<tr><td>${escape(row.full_name)}<small>${escape(row.employee_id)}</small></td>
        <td><strong>${escape(row.title)}</strong>${rewardFulfillment(row, escape)}</td>
        <td>${rewardAmount(row.points_cost_snapshot)}</td>
        <td>${row.status === "issued" && rewardPrivilegeLabel(row.fulfillment_kind) ? "Подтверждена" : escape(rewardOrderStatus[row.status] || row.status)}
          ${history && row.processed_at ? `<small>${rewardShopDate.format(new Date(row.processed_at))}</small>` : ""}</td>
        ${history ? "" : `<td><div class="library-actions">
          <button class="small-btn" type="button" data-reward-choice="${row.status === "requested" ? "approve" : "issue"}" data-reward-id="${escape(row.id)}">
            ${row.status === "requested" ? "Одобрить" : rewardPrivilegeLabel(row.fulfillment_kind) ? "Подтвердить выдачу" : "Отметить выданной"}</button>
          <button class="small-btn" type="button" data-reward-choice="reject" data-reward-id="${escape(row.id)}">Отклонить</button></div></td>`}
      </tr>`).join("")}</tbody></table></div>` : `<p>${history ? "Завершённых заявок пока нет." : "Активных заявок нет."}</p>`;
    if (history && (data.previous !== null || data.next !== null)) {
      list.insertAdjacentHTML("beforeend", `<div class="management-toolbar">
        ${data.previous !== null ? `<button type="button" class="small-btn" data-reward-offset="${data.previous}">Назад</button>` : ""}
        ${data.next !== null ? `<button type="button" class="small-btn" data-reward-offset="${data.next}">Дальше</button>` : ""}
      </div>`);
    }
  }

  async function run(operation, showError = message) {
    if (busy) return;
    busy = true;
    showError.textContent = "";
    try { await operation(); }
    catch (error) { showError.textContent = error.message; }
    finally { busy = false; }
  }

  function openAction(row, action) {
    const privilege = Boolean(rewardPrivilegeLabel(row.fulfillment_kind));
    const fulfillment = action === "issue" && privilege;
    const title = { approve: "Одобрить заявку", reject: "Отклонить заявку", issue: fulfillment ? "Подтвердить выдачу привилегии" : "Отметить награду выданной" }[action];
    const dateLabel = { day_off: "Дата выходного", event_invitation: "Дата мероприятия" }[row.fulfillment_kind] || "Согласованная дата";
    dialog.innerHTML = `<div class="shop-dialog-head"><h2 id="reward-action-title">${title}</h2>
      <form method="dialog"><button class="small-btn" type="submit" autofocus>Закрыть</button></form></div>
      <p>${escape(row.title)} · ${escape(row.full_name)}</p>
      ${action === "reject" ? "<p>Баллы вернутся сотруднику, а резерв будет снят.</p>" : ""}
      <form data-reward-action-form data-reward-id="${escape(row.id)}" data-reward-choice="${action}">
        ${fulfillment ? `<label class="form-field"><span>${dateLabel}</span><input type="date" class="field" name="privilegeDate" required></label>
          <label class="form-field"><span>Комментарий сотруднику</span><textarea class="field" name="privilegeConfirmation" maxlength="500" rows="2"></textarea></label>` : ""}
        <label class="form-field"><span>${action === "reject" ? "Причина для журнала" : "Внутренний комментарий"}</span><textarea class="field" name="note" maxlength="500" rows="2"></textarea></label>
        <p role="alert" data-reward-action-message></p><button class="btn" type="submit">${title}</button>
      </form>`;
    dialog.showModal();
  }

  host.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || busy) return;
    if (button.dataset.rewardList) void run(() => load(button.dataset.rewardList === "history", 0));
    if (button.hasAttribute("data-reward-reload")) void run(() => load(history, offset));
    if (button.dataset.rewardOffset !== undefined) void run(() => load(true, Number(button.dataset.rewardOffset)));
    if (button.dataset.rewardChoice) openAction(rows.find(row => row.id === button.dataset.rewardId), button.dataset.rewardChoice);
  });
  dialog.addEventListener("submit", event => {
    const form = event.target;
    if (!form.matches("[data-reward-action-form]")) return;
    event.preventDefault();
    const submit = form.querySelector("button[type=submit]");
    void run(async () => {
      submit.disabled = true;
      try {
        await api(`${route}/process`, { method: "POST", body: JSON.stringify({
          id: form.dataset.rewardId, action: form.dataset.rewardChoice, ...Object.fromEntries(new FormData(form)),
        }) });
      } finally { submit.disabled = false; }
      dialog.close();
      await load(history, offset).catch(error => { message.textContent = error.message; });
    }, form.querySelector("[data-reward-action-message]"));
  });
  void run(() => load(false, 0));
}

export function renderRewardShopManagement() {
  return `<section class="card settings-card" id="reward-catalog-admin">
    <div class="management-toolbar"><button class="btn" type="button" data-shop-new>Добавить награду</button>
      <button class="small-btn" type="button" data-shop-reload>Обновить каталог</button></div>
    <p role="status" data-shop-admin-message>Загружаем каталог…</p><div data-shop-admin-form></div><div data-shop-admin-list></div>
    <dialog class="shop-dialog" data-shop-stock-dialog aria-labelledby="shop-stock-title"></dialog>
  </section>`;
}

function openRewardStock(dialog, item, api, escape, refreshCatalog) {
  const route = `${rewardAdminApi}/${encodeURIComponent(item.id)}/stock`;
  dialog.innerHTML = `<div class="shop-dialog-head"><div><h2 id="shop-stock-title">Остатки награды</h2><p>${escape(item.title)}</p></div>
    <form method="dialog"><button class="small-btn" type="submit" autofocus>Закрыть</button></form></div>
    <p data-stock-summary></p>
    <form data-stock-operation>
      <div class="form-grid">
        <label class="form-field"><span>Операция</span><select class="select" name="operation">
          <option value="receipt">Приход</option><option value="write_off">Списание</option></select></label>
        <label class="form-field"><span>Количество</span><input type="number" min="1" max="1000000" step="1" name="quantity" class="field" required></label>
      </div>
      <label class="form-field"><span>Причина</span><textarea class="field" name="reason" rows="2" maxlength="300" required></textarea></label>
      <button type="submit" class="btn">Провести операцию</button><p data-stock-result role="status"></p>
    </form>
    <h3>Журнал движений</h3><p data-stock-history-status role="status"></p>
    <div class="table-wrap" data-stock-history hidden><table class="data-table"><thead><tr>
      <th scope="col">Дата (Алматы)</th><th scope="col">Движение</th><th scope="col">Изменение</th><th scope="col">Остаток после</th>
    </tr></thead><tbody></tbody></table></div>
    <button type="button" class="small-btn" data-stock-more hidden>Показать ещё</button>`;
  const form = dialog.querySelector("[data-stock-operation]");
  const result = dialog.querySelector("[data-stock-result]");
  const summary = dialog.querySelector("[data-stock-summary]");
  const history = dialog.querySelector("[data-stock-history]");
  const historyStatus = dialog.querySelector("[data-stock-history-status]");
  const more = dialog.querySelector("[data-stock-more]");
  const submit = form.querySelector("button");
  let next = null, pending, query = 0;
  const signed = value => value > 0 ? `+${value}` : String(value);

  async function load(before = null) {
    const token = ++query;
    more.disabled = true;
    historyStatus.textContent = "Загружаем движения…";
    try {
      const data = await api(before === null ? route : `${route}?before=${before}`);
      if (token !== query || !form.isConnected) return;
      next = data.next;
      summary.textContent = `Всего: ${data.stock.quantity} · Резерв: ${data.stock.reserved} · Доступно: ${data.stock.quantity-data.stock.reserved}`;
      const tbody = history.querySelector("tbody");
      if (before === null) tbody.replaceChildren();
      tbody.insertAdjacentHTML("beforeend",data.movements.map(row => `<tr>
        <td>${rewardShopDate.format(new Date(row.occurred_at))}</td>
        <td><strong>${escape(rewardStockLabels[row.operation] || row.operation)}</strong><small>${escape(row.actor || "Портал")}</small>
          ${row.reason ? `<small class="shop-text">${escape(row.reason)}</small>` : ""}
          ${row.reference_id ? `<small class="shop-text">${escape(row.reference_id)}</small>` : ""}</td>
        <td>${signed(row.quantity_delta)}<small>Резерв ${signed(row.reserved_delta)}</small></td>
        <td>${row.quantity_after}<small>Резерв: ${row.reserved_after}</small></td></tr>`).join(""));
      history.hidden = !tbody.childElementCount;
      historyStatus.textContent = history.hidden ? "Движений пока нет." : "";
    } catch (error) {
      if (token !== query || !form.isConnected) return;
      historyStatus.textContent = error.message;
    } finally {
      if (token === query) {
        more.disabled = false;
        more.hidden = next === null;
      }
    }
  }

  more.addEventListener("click", () => { if (next !== null) void load(next); });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    result.textContent = "";
    const fields = form.elements;
    const body = { operation:fields.operation.value, quantity:fields.quantity.valueAsNumber, reason:fields.reason.value.trim() };
    const signature = JSON.stringify(body);
    if (pending?.signature !== signature) {
      const key = [...crypto.getRandomValues(new Uint8Array(16))].map(value => value.toString(16).padStart(2,"0")).join("");
      pending = { signature, key };
    }
    try {
      await api(route, { method:"POST", body:JSON.stringify({...body, requestKey:pending.key}) });
      pending = undefined;
      form.reset();
      result.textContent = "Операция проведена.";
      await load();
      await refreshCatalog();
    } catch (error) { result.textContent = error.message; }
    finally { submit.disabled = false; }
  });
  dialog.showModal();
  void load();
}

export function attachRewardShopManagement(host, api, escape) {
  const message = host.querySelector("[data-shop-admin-message]");
  const editor = host.querySelector("[data-shop-admin-form]");
  const list = host.querySelector("[data-shop-admin-list]");
  const stockDialog = host.querySelector("[data-shop-stock-dialog]");
  let rows = [];
  let selected = null;
  let busy = false;

  function edit(item = null) {
    selected = item;
    editor.innerHTML = `<section class="shop-editor"><h3>${item ? "Редактирование награды" : "Новая награда"}</h3>
      <form data-shop-offer-editor>
        <div class="form-grid">
          <label class="form-field"><span>Название</span><input class="field" name="title" required maxlength="120" value="${escape(item?.title || "")}"></label>
          <label class="form-field"><span>Категория</span><input class="field" name="category" required maxlength="60" value="${escape(item?.category || "Товары")}"></label>
          <label class="form-field"><span>Тип награды</span><select class="select" name="fulfillmentKind">
            ${Object.entries(rewardKinds).map(([kind, label]) => `<option value="${kind}" ${kind === item?.fulfillment_kind ? "selected" : ""}>${label}</option>`).join("")}
          </select></label>
          <label class="form-field"><span>Цена, баллов</span><input class="field" name="pointsCost" type="number" min="0" max="100000000" step="1" required value="${item?.points_cost ?? 0}"></label>
          ${item ? "" : '<label class="form-field"><span>Начальный остаток</span><input class="field" name="quantity" type="number" min="0" max="1000000" step="1" required value="1"></label>'}
        </div>
        <label class="form-field"><span>Описание</span><textarea class="field" name="description" rows="2" maxlength="1800">${escape(item?.description || "")}</textarea></label>
        <label class="form-field"><span>Условия получения</span><textarea class="field" name="fulfillmentTerms" rows="3" maxlength="1800" placeholder="К кому обратиться и как согласовать получение">${escape(item?.fulfillment_terms || "")}</textarea></label>
        <div class="form-grid">
          <label class="form-field"><span>Фото награды</span><input class="field" name="photo" type="file" accept=".jpg,.jpeg,.png,.webp"><small>JPG, PNG или WebP до 2 МБ</small></label>
          <label class="form-field"><span>Значок без фото</span><input class="field" name="icon" maxlength="12" value="${escape(item?.metadata?.icon || "🎁")}"></label>
        </div>
        ${item?.has_photo ? `<div class="shop-editor-photo">${rewardPicture(item, escape, true)}</div>
          <label class="toggle-row"><span>Удалить текущее фото</span><input type="checkbox" name="removePhoto"></label>` : ""}
        <label class="toggle-row"><span>Показывать в магазине</span><input type="checkbox" name="active" ${item?.active === false ? "" : "checked"}></label>
        <div class="library-actions"><button class="btn" type="submit">Сохранить награду</button><button type="button" class="small-btn" data-shop-cancel>Отмена</button></div>
      </form></section>`;
    editor.querySelector("input[name=title]").focus();
  }

  async function load() {
    const { rewards } = await api(rewardAdminApi);
    rows = rewards;
    list.innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr><th>Награда</th><th>Цена</th>
      <th>Доступно</th><th>Статус</th><th>Действие</th></tr></thead><tbody>
      ${rows.map(item => `<tr><td><strong>${escape(item.title)}</strong><small>${escape(rewardPrivilegeLabel(item.fulfillment_kind) || item.category)}${item.has_photo ? " · с фото" : ""}</small></td>
        <td>${rewardAmount(item.points_cost)} баллов</td><td>${item.quantity_available - item.quantity_reserved}<small>Резерв: ${item.quantity_reserved}</small></td>
        <td>${item.active ? "В магазине" : "Скрыта"}</td><td><div class="library-actions">
          <button type="button" class="small-btn" data-shop-edit="${escape(item.id)}">Изменить</button>
          <button type="button" class="small-btn" data-shop-stock="${escape(item.id)}">Остатки</button>
        </div></td></tr>`).join("")}
      </tbody></table></div>` : "<p>Наград пока нет.</p>";
  }

  async function work(action) {
    if (busy) return;
    busy = true;
    message.textContent = "";
    host.setAttribute("aria-busy", "true");
    try { await action(); }
    catch (error) { message.textContent = error.message; }
    finally { host.removeAttribute("aria-busy"); busy = false; }
  }
  host.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || busy) return;
    if (button.matches("[data-shop-new]")) edit();
    if (button.matches("[data-shop-cancel]")) { editor.replaceChildren(); selected = null; }
    if (button.matches("[data-shop-reload]")) void work(load);
    if (button.dataset.shopEdit) edit(rows.find(item => item.id === button.dataset.shopEdit));
    if (button.dataset.shopStock) openRewardStock(stockDialog,rows.find(item => item.id === button.dataset.shopStock),api,escape,() => work(load));
  });
  host.addEventListener("submit", event => {
    if (!event.target.matches("[data-shop-offer-editor]")) return;
    event.preventDefault();
    const fields = event.target.elements;
    void work(async () => {
      const file = fields.photo.files[0];
      const removePhoto = fields.removePhoto?.checked || false;
      if (file?.size > 2 * 1024 * 1024) throw new Error("Фото награды должно занимать не более 2 МБ.");
      if (file && removePhoto) throw new Error("Чтобы заменить фото, снимите галочку «Удалить текущее фото».");
      const offer = { title: fields.title.value, category: fields.category.value, pointsCost: fields.pointsCost.valueAsNumber,
        quantity: fields.quantity?.valueAsNumber, icon: fields.icon.value, active: fields.active.checked, fulfillmentKind: fields.fulfillmentKind.value,
        description: fields.description.value, fulfillmentTerms: fields.fulfillmentTerms.value, removePhoto, offerRevision: selected?.offer_revision };
      const body = new FormData();
      body.set("offer", JSON.stringify(offer));
      if (file) body.set("photo", file);
      await api(selected ? `${rewardAdminApi}/${encodeURIComponent(selected.id)}` : rewardAdminApi,
        { method: selected ? "PUT" : "POST", body });
      editor.replaceChildren();
      selected = null;
      await load();
      message.textContent = "Награда сохранена.";
    });
  });
  void work(load);
}
