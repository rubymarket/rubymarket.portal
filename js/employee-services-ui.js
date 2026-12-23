const servicesManage = "/api/portal/manage/employee-services";
const templateCsv = {
  assets: "portal_id;inventory_number;asset_name;model;assigned_on\nпример-id-из-реестра;A-001;Ноутбук;Модель;\nдругой-id-из-реестра;;;;\n",
};
const importLabels = { leave: "Отпуска", assets: "Оборудование" };
const servicesMonth = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", month: "long", year: "numeric" });
const servicesTimestamp = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short" });

export function renderEmployeeServicesImport() {
  return `<section class="card settings-card"><p>Загрузите выгрузку по оборудованию. Остатки отпусков загружаются через <a href="#management/roster-import" data-management-section="roster-import">импорт кадрового списка</a> в реестре сотрудников.</p>
    <form data-services-import class="automation-editor"><div class="form-grid">
      <input type="hidden" name="kind" value="assets">
      <label class="form-field"><span>Дата выгрузки</span><input class="field" name="asOf" type="date" required></label>
      <label class="form-field"><span>Файл CSV</span><input class="field" name="csv" type="file" accept=".csv,text/csv" required></label>
    </div><p class="hint" data-services-import-help></p><div class="management-toolbar">
      <button type="submit" class="btn">Проверить файл</button><a class="small-btn" data-services-template>Скачать шаблон CSV</a>
    </div></form><div data-services-preview></div><p data-services-message role="status"></p>
  </section><section class="card settings-card"><h3>Последние загрузки</h3><div data-services-history>Загружаем историю…</div></section>`;
}

async function readServiceCsv(file) {
  if (file.size > 1024 * 1024) throw new Error("Размер CSV должен быть не больше 1 МБ.");
  const bytes = await file.arrayBuffer();
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1251").decode(bytes); }
}

export function attachEmployeeServicesImport(host, api, escape) {
  const form = host.querySelector("[data-services-import]");
  const help = host.querySelector("[data-services-import-help]");
  const message = host.querySelector("[data-services-message]");
  const preview = host.querySelector("[data-services-preview]");
  const historyHost = host.querySelector("[data-services-history]");
  const template = host.querySelector("[data-services-template]");
  let busy = false, token = null, revision = 0;
  function refreshHelp() {
    const kind = form.elements.kind.value;
    help.textContent = "Укажите ID сотрудника из реестра портала в столбце portal_id и перечислите всё его оборудование. Чтобы снять всё оборудование, оставьте в его строке только ID.";
    template.href = `data:text/csv;charset=utf-8,${encodeURIComponent(`\ufeff${templateCsv[kind]}`)}`;
    template.download = `RubyMarket-${kind}.csv`;
  }
  async function load() {
    const { today, history } = await api(`${servicesManage}/imports`);
    form.elements.asOf.max = today;
    if (!form.elements.asOf.value) form.elements.asOf.value = today;
    historyHost.innerHTML = history.length ? `<div class="table-wrap"><table class="data-table" aria-label="История загрузок"><thead><tr>
      <th>Тип данных</th><th>Дата выгрузки</th><th>Строк</th><th>Сотрудников</th><th>Кто загрузил</th></tr></thead><tbody>
      ${history.map(batch => `<tr><td>${importLabels[batch.kind]}</td><td>${escape(batch.as_of)}</td><td>${batch.row_count}</td><td>${batch.employee_count}</td>
      <td>${escape(batch.source === "manual" ? batch.actor : `Шлюз · ${batch.source}`)}<small>${servicesTimestamp.format(new Date(batch.applied_at))}</small></td></tr>`).join("")}</tbody></table></div>` : "Загрузок пока нет.";
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    form.querySelector("[type=submit]").disabled = true;
    message.textContent = "Обрабатываем файл…";
    try { message.textContent = await action() || ""; }
    catch (error) { message.textContent = error.message; }
    finally { busy = false; form.querySelector("[type=submit]").disabled = false; }
  }
  form.addEventListener("change", () => { revision++; token = null; preview.replaceChildren(); refreshHelp(); });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const current = revision;
    const { kind, asOf, csv } = Object.fromEntries(new FormData(form));
    token = null;
    preview.replaceChildren();
    void run(async () => {
      const result = await api(`${servicesManage}/imports/preview`, { method: "POST", body: JSON.stringify({ kind, asOf, csv: await readServiceCsv(csv) }) });
      if (revision !== current) return;
      token = result.token;
      preview.innerHTML = `<div class="notice-bar"><strong>Выгрузка на ${escape(result.asOf)}</strong><p>Строк: ${result.rows}. Затрагивает сотрудников: ${result.employees}.</p>
        <ul>${result.sample.map(item => `<li>${escape(item.name)} · ${escape(item.employeeId)} · Активов: ${item.value}</li>`).join("")}</ul>
        <button type="button" class="btn" data-services-apply>Применить выгрузку</button></div>`;
    });
  });
  preview.addEventListener("click", event => {
    const button = event.target.closest("[data-services-apply]");
    if (!button || !token || busy) return;
    button.disabled = true;
    void run(async () => {
      try {
        const result = await api(`${servicesManage}/imports/apply`, { method: "POST", body: JSON.stringify({ token }) });
        token = null;
        preview.replaceChildren();
        form.elements.csv.value = "";
        await load();
        return `Выгрузка применена. Обновлено сотрудников: ${result.employees}.`;
      } finally { button.disabled = false; }
    });
  });
  refreshHelp();
  void run(load);
}

export function renderPayslipAdmin() {
  return `<section class="card settings-card"><p data-payroll-status role="status">Проверяем доступ…</p>
    <div data-payroll-controls hidden><form data-payroll-form class="automation-editor"><div class="form-grid">
      <label class="form-field"><span id="staff-payroll-person-label">Сотрудник</span><select class="select" name="employee" aria-labelledby="staff-payroll-person-label" required></select></label>
      <label class="form-field"><span>Расчётный месяц</span><input class="field" name="period" type="month" required></label>
      <label class="form-field"><span>Расчётный лист PDF</span><input class="field" name="pdf" type="file" accept="application/pdf,.pdf" required></label>
    </div><label data-payroll-manual-scan><input name="confirmed" type="checkbox" required> PDF проверен корпоративным антивирусом</label>
    <p data-payroll-automatic-scan hidden>Портал проверит PDF перед публикацией.</p>
    <div class="management-toolbar"><button type="submit" class="btn" data-payroll-submit>Опубликовать расчётный лист</button>
      <button type="button" class="small-btn" data-payroll-action="reset" hidden>Отмена замены</button></div></form>
    <div data-payroll-documents></div></div></section>`;
}

export function attachPayslipAdmin(host, api, escape) {
  const path = `${servicesManage}/payslips`;
  const controls = host.querySelector("[data-payroll-controls]");
  const status = host.querySelector("[data-payroll-status]");
  const form = host.querySelector("[data-payroll-form]");
  const documents = host.querySelector("[data-payroll-documents]");
  const employee = form.elements.employee;
  const period = form.elements.period;
  const submit = form.querySelector("[data-payroll-submit]");
  const cancel = form.querySelector('[data-payroll-action="reset"]');
  let rows = [];
  let replacement = "";
  let busy = false;
  function resetReplacement() { replacement = ""; submit.textContent = "Опубликовать расчётный лист"; cancel.hidden = true; }
  async function load(number = employee.value) {
    const result = await api(path, number ? { headers: { "X-Ruby-Employee-Number": encodeURIComponent(number) } } : {});
    if (employee.value && employee.value !== number) return;
    employee.innerHTML = '<option value="">Выберите сотрудника</option>' + result.employees.map(item => `<option value="${escape(item.number)}">${escape(item.name)} · таб. № ${escape(item.number)}</option>`).join("");
    employee.value = number;
    period.max = result.maxPeriod;
    if (!period.value) period.value = result.maxPeriod;
    const automatic = Boolean(result.automaticMalwareScan);
    form.querySelector("[data-payroll-manual-scan]").hidden = automatic;
    form.querySelector("[data-payroll-automatic-scan]").hidden = !automatic;
    form.elements.confirmed.disabled = automatic;
    controls.hidden = false;
    rows = result.documents;
    documents.innerHTML = rows.length ? `<ul class="service-items">${rows.map(row => `<li>
      <div><strong>${servicesMonth.format(new Date(`${row.period}-01T00:00:00Z`))}</strong><small>${row.revokedAt ? "Отозван" : "Опубликован"} · ${servicesTimestamp.format(new Date(row.revokedAt || row.uploadedAt))}</small></div>
      ${row.revokedAt ? "" : `<div class="management-toolbar"><button type="button" class="small-btn" data-payroll-action="replace" data-id="${escape(row.id)}">Заменить PDF</button>
      <button type="button" class="small-btn" data-payroll-action="revoke" data-id="${escape(row.id)}">Отозвать</button></div>`}</li>`).join("")}</ul>`
      : `<p>${number ? "Расчётных листов пока нет." : "Выберите сотрудника, чтобы увидеть его расчётные листы."}</p>`;
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    submit.disabled = employee.disabled = period.disabled = true;
    status.textContent = "Обрабатываем запрос…";
    try { status.textContent = await action() || ""; }
    catch (error) { status.textContent = error.message; }
    finally { busy = false; submit.disabled = employee.disabled = period.disabled = false; }
  }
  employee.addEventListener("change", () => { resetReplacement(); void run(() => load()); });
  period.addEventListener("change", resetReplacement);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const file = form.elements.pdf.files[0];
    const recipient = employee.value;
    if (file.size > 5 * 1024 * 1024) { status.textContent = "PDF должен быть не больше 5 МБ."; return; }
    if (!confirm(`Опубликовать PDF за ${period.value} для «${employee.selectedOptions[0].textContent}»?`)) return;
    void run(async () => {
      const result = await api(path, { method: "POST", body: file, headers: { "Content-Type": "application/pdf",
        "X-Ruby-Employee-Number": encodeURIComponent(recipient), "X-Ruby-Period": period.value, "X-Ruby-Scan-Confirmed": String(form.elements.confirmed.checked),
        "X-Ruby-Previous-Document": replacement } });
      resetReplacement();
      form.elements.pdf.value = "";
      form.elements.confirmed.checked = false;
      await load(recipient);
      return result.replay ? "Этот PDF уже опубликован." : "Расчётный лист опубликован.";
    });
  });
  host.addEventListener("click", event => {
    const button = event.target.closest("[data-payroll-action]");
    if (!button || busy) return;
    if (button.dataset.payrollAction === "reset") { resetReplacement(); return; }
    const row = rows.find(item => item.id === button.dataset.id);
    if (!row) return;
    if (button.dataset.payrollAction === "replace") {
      replacement = row.id;
      period.value = row.period;
      submit.textContent = "Опубликовать замену";
      cancel.hidden = false;
      form.elements.pdf.focus();
    } else {
      const reason = prompt("Укажите причину отзыва. Сотрудник больше не сможет скачать этот PDF.")?.trim();
      if (!reason) return;
      void run(async () => {
        await api(`${path}/${encodeURIComponent(row.id)}/revoke`, { method: "POST", body: JSON.stringify({ reason }) });
        resetReplacement();
        await load();
        return "Расчётный лист отозван.";
      });
    }
  });
  void run(() => load(""));
}
