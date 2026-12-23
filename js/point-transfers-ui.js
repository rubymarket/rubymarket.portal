import { attachColleaguePicker, colleagueDetails, renderColleaguePicker } from "./colleague-picker.js";

const transfersEndpoint = "/api/motivation/transfers";
const transferAdminEndpoint = "/api/admin/motivation/transfers";
const transferPoints = new Intl.NumberFormat("ru-RU");
const transferDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Almaty" });

function transferHistoryControls(cursor, next) {
  return `<div class="library-actions">
    ${cursor ? '<button type="button" class="small-btn" data-transfer-page="">К новым</button>' : ""}
    ${next ? `<button type="button" class="small-btn" data-transfer-page="${next}">Ранее</button>` : ""}
  </div>`;
}

export function renderPointTransfers() {
  return `<section class="card settings-card" data-staff-point-transfers>
    <h2>Переводы баллов</h2><p role="status" data-transfer-message>Загружаем переводы…</p>
    <form class="form-grid" data-transfer-form hidden>
      ${renderColleaguePicker("transfer-suggestions", "Кому перевести")}
      <label class="form-field"><span>Сколько баллов перевести</span><input class="field" type="number" name="points" min="1" step="1" required></label>
      <button class="btn" type="submit">Проверить перевод</button>
    </form>
    <dialog class="shop-dialog" data-transfer-dialog aria-labelledby="transfer-confirm-title">
      <div class="shop-dialog-head"><h2 id="transfer-confirm-title">Подтвердить перевод</h2>
        <form method="dialog"><button class="small-btn" data-transfer-cancel>Отмена</button></form></div>
      <p data-transfer-recipient></p><p data-transfer-preview-amount></p><p>Баллы спишутся сразу после подтверждения.</p>
      <p role="status" data-transfer-confirm-message></p><button class="btn" type="button" data-transfer-confirm>Перевести баллы</button>
    </dialog>
    <div data-transfer-history></div>
  </section>`;
}

export function attachPointTransfers(host, api, escape, onComplete) {
  const form = host.querySelector("[data-transfer-form]");
  const message = host.querySelector("[data-transfer-message]");
  const history = host.querySelector("[data-transfer-history]");
  const dialog = host.querySelector("[data-transfer-dialog]");
  const confirm = dialog.querySelector("[data-transfer-confirm]");
  const result = dialog.querySelector("[data-transfer-confirm-message]");
  const previewButton = form.querySelector("button");
  const picker = attachColleaguePicker(form, {
    api, endpoint: `${transfersEndpoint}/colleagues`, escape,
    onChange(recipient) { if (recipient) form.elements.points.focus(); },
  });
  let currentPreview = null;

  async function load(cursor = "") {
    history.inert = true;
    try {
      const data = await api(`${transfersEndpoint}?${new URLSearchParams({ before: cursor })}`);
      if (!host.isConnected) return;
      const remainingDay = data.maxPerDay ? Math.max(0, data.maxPerDay - data.sentToday) : Infinity;
      const max = Math.min(data.balance, data.maxPerTransfer || Infinity, remainingDay);
      form.hidden = !data.enabled;
      form.elements.points.max = max;
      previewButton.disabled = max < 1;
      const limits = [data.maxPerTransfer && `за один раз до ${transferPoints.format(data.maxPerTransfer)} баллов`,
        data.maxPerDay && `остаток на сегодня ${transferPoints.format(remainingDay)} баллов`].filter(Boolean);
      message.textContent = data.enabled ? (limits.length ? `Лимиты: ${limits.join(", ")}.` : "Проверьте ФИО получателя перед подтверждением.")
        : "Новые переводы отключены. История доступна ниже.";
      if (data.enabled && max < 1) message.textContent += " Сейчас нет баллов, доступных для перевода.";
      history.innerHTML = data.items.length ? `<h3>История переводов</h3><ul class="service-items shop-orders">
        ${data.items.map(item => `<li><div><h3>${item.outgoing ? "Кому: " : "От кого: "}${escape(item.colleague)}</h3>
          <small>${transferDate.format(new Date(item.created_at))}</small></div>
          <strong class="status ${item.outgoing ? "" : "ok"}">${item.outgoing ? "−" : "+"}${transferPoints.format(item.points)} баллов</strong></li>`).join("")}
        </ul>${transferHistoryControls(cursor, data.next)}` : "<p>Переводов пока нет.</p>";
    } catch (error) { message.textContent = error.message; }
    finally { history.inert = false; }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (previewButton.disabled) return;
    const selected = picker.selected();
    if (!selected) return;
    previewButton.disabled = true;
    try {
      currentPreview = await api(`${transfersEndpoint}/preview`, { method: "POST", body: JSON.stringify({
        recipientId:selected.id, points: form.elements.points.valueAsNumber,
      }) });
      if (!host.isConnected) return;
      const { recipient, points, balanceAfter } = currentPreview;
      dialog.querySelector("[data-transfer-recipient]").textContent = [recipient.name,colleagueDetails({...selected,...recipient})]
        .filter(Boolean).join(" · ");
      dialog.querySelector("[data-transfer-preview-amount]").textContent = `Сумма: ${transferPoints.format(points)} баллов. Останется: ${transferPoints.format(balanceAfter)} баллов.`;
      result.textContent = "";
      confirm.disabled = false;
      dialog.showModal();
    } catch (error) { message.textContent = error.message; }
    finally { previewButton.disabled = false; }
  });

  dialog.addEventListener("cancel", event => { if (confirm.disabled) event.preventDefault(); });
  confirm.addEventListener("click", async () => {
    if (!currentPreview || confirm.disabled) return;
    const close = dialog.querySelector("[data-transfer-cancel]");
    close.disabled = confirm.disabled = true;
    result.textContent = "Подтверждаем перевод…";
    try {
      const { transfer } = await api(`${transfersEndpoint}/confirm`, { method: "POST", body: JSON.stringify({ id: currentPreview.id }) });
      currentPreview = null;
      dialog.close();
      onComplete(`Перевод отправлен: ${transferPoints.format(transfer.points)} баллов.`);
    } catch (error) { result.textContent = error.message; }
    finally { close.disabled = confirm.disabled = false; }
  });
  history.addEventListener("click", event => {
    const button = event.target.closest("[data-transfer-page]");
    if (button) void load(button.dataset.transferPage);
  });
  void load();
}

export function renderPointTransferManagement({ readOnly = false } = {}) {
  return `<section class="card settings-card" data-manage-point-transfers>
    ${readOnly ? "" : `<h3>Настройки переводов</h3>
    <p>Ноль означает отсутствие лимита. Дневной лимит считается по времени Алматы.</p>
    <form class="form-grid" data-transfer-settings hidden>
      <label class="check-field"><input type="checkbox" name="enabled"> Разрешить переводы между сотрудниками</label>
      <label class="form-field"><span>Баллов за один перевод</span><input class="field" type="number" name="maxPerTransfer" min="0" step="1" required></label>
      <label class="form-field"><span>Баллов в день на сотрудника</span><input class="field" type="number" name="maxPerDay" min="0" step="1" required></label>
      <button class="btn" type="submit">Сохранить настройки</button>
    </form>
    <p data-transfer-settings-message role="status"></p>`}
    <h3>Журнал переводов</h3>
    <form class="form-grid" data-transfer-search>
      <label class="form-field"><span>ФИО, ID сотрудника или номер перевода</span><input class="field" type="search" name="query" maxlength="140"></label>
      <button class="small-btn" type="submit">Найти</button>
    </form>
    <p data-transfer-history-message role="status"></p><div data-transfer-history></div>
  </section>`;
}

export function attachPointTransferManagement(host, api, escape) {
  const form = host.querySelector("[data-transfer-settings]");
  const status = host.querySelector("[data-transfer-settings-message]");
  const search = host.querySelector("[data-transfer-search]");
  const historyStatus = host.querySelector("[data-transfer-history-message]");
  const history = host.querySelector("[data-transfer-history]");
  let revision = null;
  let query = "", historyRequest = 0;
  function setSettings(settings) {
    revision = settings.revision;
    form.elements.enabled.checked = settings.enabled;
    form.elements.maxPerTransfer.value = settings.maxPerTransfer;
    form.elements.maxPerDay.value = settings.maxPerDay;
    form.hidden = false;
  }
  async function load(cursor = "") {
    const request = ++historyRequest;
    history.inert = true;
    historyStatus.textContent = "Загружаем журнал…";
    try {
      const data = await api(`${transferAdminEndpoint}?${new URLSearchParams({ before: cursor, q: query })}`);
      if (request !== historyRequest || !host.isConnected) return;
      if (form && revision === null) {
        setSettings(data.settings);
        status.textContent = data.motivationEnabled ? "" : "Блок мотивации отключён. Переводы станут доступны после его включения.";
      }
      historyStatus.textContent = "";
      history.innerHTML = data.items.length ? `<div class="table-wrap directory-table"><table><thead><tr>
        <th>Дата и номер</th><th>Отправитель</th><th>Получатель</th><th>Баллы</th></tr></thead><tbody>${data.items.map(item => `<tr>
          <td>${transferDate.format(new Date(item.created_at))}<small>${escape(item.id)}</small></td>
          <td>${escape(item.sender_name)}<small>${escape(item.sender_id)}</small></td>
          <td>${escape(item.recipient_name)}<small>${escape(item.recipient_id)}</small></td>
          <td>${transferPoints.format(item.points)}</td></tr>`).join("")}</tbody></table></div>
        ${transferHistoryControls(cursor, data.next)}` : "<p>Переводов по этому запросу нет.</p>";
    } catch (error) { if (request === historyRequest) historyStatus.textContent = error.message; }
    finally { if (request === historyRequest) history.inert = false; }
  }
  form?.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const { settings } = await api(`${transferAdminEndpoint}/settings`, { method: "PUT", body: JSON.stringify({
        revision, enabled: form.elements.enabled.checked, maxPerTransfer: form.elements.maxPerTransfer.valueAsNumber,
        maxPerDay: form.elements.maxPerDay.valueAsNumber,
      }) });
      setSettings(settings);
      status.textContent = "Настройки сохранены.";
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
  search.addEventListener("submit", event => {
    event.preventDefault();
    query = search.elements.query.value.trim();
    void load();
  });
  history.addEventListener("click", event => {
    const button = event.target.closest("[data-transfer-page]");
    if (button) void load(button.dataset.transferPage);
  });
  void load();
}
