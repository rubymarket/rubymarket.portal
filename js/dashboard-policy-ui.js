const dashboardPolicyPath = "/api/portal/manage/dashboard";
const dashboardPolicyNames = {
  learning_overdue: "Просроченное обучение", learning_due: "Ближайший срок обучения", learning_new: "Новое назначение",
  weekly_review_due: "Ближайший срок недельной проверки", weekly_review: "Недельная проверка",
  learning_resume: "Продолжение обучения", onboarding: "Адаптация", task_overdue: "Просроченное задание",
  task_due: "Ближайший срок задания", task_open: "Открытое задание", required_material: "Обязательный материал",
  news: "Новость", news_important: "Важная новость", recommendation: "Рекомендация", library_new: "Материал библиотеки", achievement: "Достижение",
  notification: "Уведомления", motivation: "Баланс баллов", competition: "Соревнование", auction: "Аукцион", campaign: "Корпоративная акция",
};

export function renderDashboardPolicy() {
  return `<section class="card settings-card" data-dashboard-policy>
    <p>Уточните стандартный приоритет для всех сотрудников или для выбранной аудитории. Ноль дней означает бессрочный показ.</p>
    <form class="form-grid" data-dashboard-policy-form>
      <label class="form-field"><span>Тип события</span><select class="select" name="type"></select></label>
      <label class="form-field"><span>Приоритет</span><select class="select" name="priority">
        <option value="0">P0 · Критический</option><option value="1">P1 · Высокий</option><option value="2">P2 · Актуальный</option>
        <option value="3">P3 · Развитие</option><option value="4">P4 · Дополнительный</option></select></label>
      <label class="form-field"><span>Лимит карточек</span><input class="field" type="number" name="limit" min="1" max="20" required></label>
      <label class="form-field"><span>Актуальность, дней</span><input class="field" type="number" name="days" min="0" max="3650" required></label>
      <label class="form-field"><span>Подразделение и филиалы</span><select class="select" name="org"></select></label>
      <label class="form-field"><span>Роль</span><select class="select" name="role"></select></label>
      <label class="form-field"><span>Должность</span><input class="field" name="position" maxlength="180"></label>
      <label class="check-field"><input type="checkbox" name="enabled"> Показывать</label>
      <button class="small-btn" type="submit" disabled>Добавить в черновик</button>
    </form>
    <div data-dashboard-policy-rules></div>
    <button class="btn" type="button" data-dashboard-policy-publish disabled>Опубликовать правила</button>
    <p data-dashboard-policy-message role="status">Загружаем правила…</p></section>
    <section class="card settings-card">
      <h3>Предпросмотр для сотрудника</h3>
      <form class="form-grid" data-dashboard-policy-preview>
        <label class="form-field"><span>ID сотрудника в портале</span><input class="field" name="employeeId" maxlength="180" required></label>
        <button class="small-btn" type="submit" disabled>Сравнить порядок</button>
      </form><div data-dashboard-policy-result aria-live="polite"></div>
    </section>`;
}

export function attachDashboardPolicy(host, api, escape) {
  const form = host.querySelector("[data-dashboard-policy-form]");
  const fields = form.elements;
  const preview = host.querySelector("[data-dashboard-policy-preview]");
  const result = host.querySelector("[data-dashboard-policy-result]");
  const message = host.querySelector("[data-dashboard-policy-message]");
  const list = host.querySelector("[data-dashboard-policy-rules]");
  const publish = host.querySelector("[data-dashboard-policy-publish]");
  let current, draft = [];
  const draftKey = rule => JSON.stringify([rule.type,rule.org,rule.role,String(rule.position).normalize("NFKC").trim().replace(/\s+/gu," ").toLocaleLowerCase("ru")]);
  function loadDefaults() {
    const base = current.defaults.find(rule => rule.type === fields.type.value);
    fields.priority.value = base.priority;
    fields.enabled.checked = base.enabled;
    fields.limit.value = base.limit;
    fields.days.value = base.days;
    fields.priority.options[0].disabled = base.type !== "required_material";
    fields.enabled.disabled = fields.days.disabled = base.type === "required_material";
  }
  function paint() {
    publish.disabled = JSON.stringify(draft) === JSON.stringify(current.rules);
    list.innerHTML = draft.length ? `<ul class="service-items">${draft.map((rule,index) => `<li>
      <div><strong>${dashboardPolicyNames[rule.type]} · P${rule.priority}</strong>
      <small>${escape([current.units.find(unit => unit.id === rule.org)?.name,current.roles.find(role => role.code === rule.role)?.name,rule.position].filter(Boolean).join(" · ") || "Все сотрудники")}
        · ${rule.enabled ? `до ${rule.limit} карточек` : "Скрыто"}</small></div>
      <button class="small-btn" type="button" data-dashboard-rule-remove="${index}">Убрать из черновика</button></li>`).join("")}</ul>`
      : "<p>Действуют стандартные правила.</p>";
  }
  fields.type.addEventListener("change", loadDefaults);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const rule = { type: fields.type.value, priority: Number(fields.priority.value), limit: Number(fields.limit.value),
      days: Number(fields.days.value), enabled: fields.enabled.checked, org: fields.org.value, role: fields.role.value, position: fields.position.value.trim() };
    const index = draft.findIndex(item => draftKey(item) === draftKey(rule));
    if (index < 0) draft.push(rule); else draft[index] = rule;
    paint();
    message.textContent = "Правило в черновике. Проверьте предпросмотр перед публикацией.";
  });
  list.addEventListener("click", event => {
    const button = event.target.closest("[data-dashboard-rule-remove]");
    if (!button) return;
    draft.splice(Number(button.dataset.dashboardRuleRemove),1);
    paint();
  });
  publish.addEventListener("click", async () => {
    publish.disabled = true;
    try {
      Object.assign(current, await api(dashboardPolicyPath, { method: "PUT", body: JSON.stringify({ revision: current.revision, rules: draft }) }));
      draft = [...current.rules];
      message.textContent = "Правила опубликованы.";
    } catch (error) { message.textContent = error.message; }
    finally { paint(); }
  });
  preview.addEventListener("submit", async event => {
    event.preventDefault();
    result.textContent = "Считаем приоритеты…";
    try {
      const compute = rules => api(`${dashboardPolicyPath}/preview`, { method: "POST",
        body: JSON.stringify({ employeeId: preview.elements.employeeId.value, rules }) });
      const [before,after] = await Promise.all([compute(current.rules),compute(draft)]);
      result.innerHTML = [["Сейчас",before.feed],["Черновик",after.feed]].map(([label,feed]) => `<section class="card info-card">
        <h4>${label}</h4>
        <ol>${[...feed.critical,...feed.groups.flatMap(group=>group.items)].map(item => `<li>P${item.priority} · ${escape(item.title)}</li>`).join("")}</ol>
        ${!feed.critical.length && !feed.groups.length ? "<p>Активных событий нет.</p>" : ""}</section>`).join("");
    } catch (error) { result.textContent = error.message; }
  });
  void api(dashboardPolicyPath).then(data => {
    if (!host.isConnected) return;
    current = data;
    draft = [...data.rules];
    fields.type.replaceChildren(...data.defaults.map(rule => new Option(dashboardPolicyNames[rule.type],rule.type)));
    fields.org.replaceChildren(new Option("Все подразделения",""), ...data.units.map(unit=>new Option(unit.name,unit.id)));
    fields.role.replaceChildren(new Option("Все роли",""), ...data.roles.map(role=>new Option(role.name,role.code)));
    form.querySelector("button").disabled = preview.querySelector("button").disabled = false;
    loadDefaults();
    paint();
    message.textContent = "";
  }).catch(error => { message.textContent = error.message; });
}

export function renderTurnoverImport() {
  return `<section class="card settings-card"><h2>Показатели товарооборота</h2>
    <p>Загрузите CSV в UTF-8 до 256 КБ. Для каждого подразделения из файла сохраняется только самый новый период.</p>
    <p><code>unit_id;period;as_of;completion_pct;run_rate_pct</code></p>
    <form data-turnover-form>
      <label class="form-field"><span>Готовая выгрузка процентов</span><input type="file" class="field" name="snapshot" accept=".csv,text/csv" required></label>
      <div class="form-actions"><button type="submit" class="btn">Проверить CSV</button></div>
      <p role="status" data-turnover-status></p>
      <div data-turnover-preview></div>
      <button type="button" class="btn" data-turnover-confirm hidden>Подтвердить загрузку</button>
    </form></section>`;
}

export function attachTurnoverImport(host,api,escape) {
  const form = host.querySelector("[data-turnover-form]");
  const file = form.elements.snapshot;
  const check = form.querySelector('[type="submit"]');
  const confirm = form.querySelector("[data-turnover-confirm]");
  const results = form.querySelector("[data-turnover-preview]");
  const status = form.querySelector("[data-turnover-status]");
  let preview = null;
  const resetPreview = () => {
    preview = null;
    confirm.hidden = true;
    results.replaceChildren();
  };
  file.addEventListener("change",()=>{
    resetPreview();
    status.textContent = "";
  });
  async function run(action) {
    file.disabled = check.disabled = confirm.disabled = true;
    try { await action(); }
    catch (error) { status.textContent = error.message; }
    finally { file.disabled = check.disabled = confirm.disabled = false; }
  }
  form.addEventListener("submit",event=>{
    event.preventDefault();
    if (check.disabled) return;
    resetPreview();
    void run(async()=>{
      const selected = file.files[0];
      if (!selected || selected.size > 256 * 1024) throw new Error("Выберите CSV размером до 256 КБ.");
      status.textContent = "Проверяем файл…";
      const csv = await selected.text();
      const {token,rows} = await api("/api/portal/manage/kpi/preview",{method:"POST",body:JSON.stringify({csv})});
      preview = {csv,token};
      const percent = value => value == null ? "—" : value.toLocaleString("ru-RU") + "%";
      const headings = ["Подразделение","Период","Данные на","Выполнение","Прогноз Run Rate"];
      results.innerHTML = '<div class="table-wrap"><table class="data-table"><thead><tr>' +
        headings.map(label=>'<th scope="col">'+label+'</th>').join("") + '</tr></thead><tbody>' +
        rows.map(row=>'<tr>' + [row.unitName,row.period,row.asOf,percent(row.completionPct),percent(row.runRatePct)]
          .map(value=>'<td>'+escape(value)+'</td>').join("") + '</tr>').join("") + '</tbody></table></div>';
      status.textContent = "Проверено подразделений: " + rows.length + ".";
      confirm.hidden = false;
    });
  });
  confirm.addEventListener("click",()=>{
    if (!preview || confirm.disabled) return;
    void run(async()=>{
      status.textContent = "Сохраняем показатели…";
      const {saved} = await api("/api/portal/manage/kpi/import",{method:"POST",body:JSON.stringify(preview)});
      resetPreview();
      file.value = "";
      status.textContent = "Обновлено подразделений: " + saved + ".";
      status.tabIndex = -1;
      status.focus();
    });
  });
}
