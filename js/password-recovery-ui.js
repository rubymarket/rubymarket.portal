const passwordRecoveryAdminApi = "/api/admin/access/password-recovery";
const recoveryCodeDate = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", timeStyle: "short" });

export function renderPasswordRecoveryForm(enabled) {
  return `<h1>Восстановление доступа</h1>
    <p>Подтвердите личность у администратора портала и получите одноразовый код. Затем задайте новый пароль.</p>
    <form id="password-recovery-form">
      <label class="form-field"><span>Телефон или email</span><input class="field" name="identifier"
        autocomplete="username" maxlength="254" required></label>
      <label class="form-field"><span>Код администратора</span><input class="field" name="code"
        autocomplete="one-time-code" spellcheck="false" maxlength="40" required></label>
      <label class="form-field"><span>Новый пароль</span><input class="field" name="password" type="password"
        autocomplete="new-password" minlength="12" maxlength="256" required></label>
      <label class="form-field"><span>Повторите новый пароль</span><input class="field" name="passwordRepeat" type="password"
        autocomplete="new-password" minlength="12" maxlength="256" required></label>
      <button class="btn sso-button" type="submit" ${enabled ? "" : "disabled"}>Сменить пароль</button>
    </form>
    <div id="password-recovery-result" class="login-registration-result" role="status"></div>
    <button type="button" class="text-link" data-action="show-login">Вернуться ко входу</button>`;
}

export function renderPasswordRecoveryAdministration() {
  return `<section class="card settings-card" data-password-recovery-admin>
    <p>Выдавайте код после проверки личности сотрудника лично или по известному вам рабочему каналу.</p>
    <form data-recovery-issue class="form-grid">
      <label class="form-field"><span>Найти сотрудника</span><input class="field" type="search" data-recovery-search placeholder="ФИО или ID сотрудника"></label>
      <label class="form-field"><span>Сотрудник</span><select class="select" name="employeeId" required></select></label>
      <label class="form-field"><span>Ваш пароль администратора</span><input class="field" type="password" name="currentPassword" autocomplete="current-password" required></label>
      <label class="toggle-row"><span>Я подтвердил личность сотрудника</span><input type="checkbox" name="identityVerified" required></label>
      <button type="submit" class="btn" disabled>Выдать одноразовый код</button>
    </form>
    <p role="status" data-recovery-admin-message>Загружаем список…</p>
    <section class="card info-card" data-recovery-secret hidden>
      <h3>Одноразовый код</h3><p data-recovery-recipient></p>
      <label class="form-field"><span>Код для сотрудника</span><input class="field" data-recovery-code readonly autocomplete="off"></label>
      <button type="button" class="small-btn" data-recovery-copy>Копировать код</button>
    </section></section>`;
}

export function attachPasswordRecoveryAdministration(host, api) {
  const form = host.querySelector("[data-recovery-issue]");
  const search = host.querySelector("[data-recovery-search]");
  const select = form.elements.employeeId;
  const submit = form.querySelector("[type=submit]");
  const message = host.querySelector("[data-recovery-admin-message]");
  const secret = host.querySelector("[data-recovery-secret]");
  const code = host.querySelector("[data-recovery-code]");
  const recipient = host.querySelector("[data-recovery-recipient]");
  let rows = [];
  let busy = false;
  let hideCode;

  function clearCode() {
    clearTimeout(hideCode);
    secret.hidden = true;
    code.value = "";
    recipient.textContent = "";
  }
  function fillEmployees() {
    const needle = search.value.trim().toLocaleLowerCase("ru");
    const visible = rows.filter(row => `${row.fullName} ${row.id}`.toLocaleLowerCase("ru").includes(needle));
    const previous = select.value;
    select.replaceChildren(new Option(visible.length ? "Выберите сотрудника" : "Сотрудники не найдены", ""),
      ...visible.map(row => new Option(`${row.fullName} · ${row.id}`, row.id)));
    if (visible.some(row => row.id === previous)) select.value = previous;
    submit.disabled = busy || !visible.length;
  }
  search.addEventListener("input", () => { clearCode(); fillEmployees(); });
  select.addEventListener("change", () => { clearCode(); form.elements.identityVerified.checked = false; });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    clearCode();
    message.textContent = "";
    submit.disabled = true;
    busy = true;
    search.disabled = select.disabled = true;
    const input = { employeeId: select.value, currentPassword: form.elements.currentPassword.value,
      identityVerified: form.elements.identityVerified.checked };
    form.elements.currentPassword.value = "";
    try {
      const result = await api(passwordRecoveryAdminApi, { method: "POST", body: JSON.stringify(input) });
      if (!host.isConnected) return;
      recipient.textContent = `${result.fullName} · действует до ${recoveryCodeDate.format(new Date(result.expiresAt))} по Алматы`;
      code.value = result.code;
      secret.hidden = false;
      code.focus();
      code.select();
      hideCode = setTimeout(clearCode, Math.max(0, Date.parse(result.expiresAt) - Date.now()));
      message.textContent = "Передайте код лично сотруднику.";
      form.elements.identityVerified.checked = false;
    } catch (error) { message.textContent = error.message; }
    finally { busy = false; search.disabled = select.disabled = false; fillEmployees(); }
  });
  host.querySelector("[data-recovery-copy]").addEventListener("click", async () => {
    if (!code.value) return;
    try {
      await navigator.clipboard.writeText(code.value);
      message.textContent = "Код скопирован.";
    } catch {
      code.focus();
      code.select();
      message.textContent = "Код выделен. Нажмите Ctrl+C для копирования.";
    }
  });
  void api(passwordRecoveryAdminApi).then(result => {
    if (!host.isConnected) return;
    rows = result.employees;
    fillEmployees();
    message.textContent = rows.length ? "" : "Доступных для восстановления учётных записей пока нет.";
  }).catch(error => { message.textContent = error.message; });
}
