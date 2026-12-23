const scopedRulesApi = "/api/admin/access/role-rules";
const scopedRuleTypes = { store: "магазин", area: "кластер", region: "регион", company: "компания", department: "подразделение", team: "команда" };

export function renderScopedRoleRules() {
  return `<section class="card settings-card" data-scoped-role-rules>
    <p>Роль применяется при совпадении должности из реестра. Портал находит ближайший магазин, кластер или регион в оргструктуре. Ручные назначения действуют отдельно.</p>
    <h3 data-scoped-rule-heading>Новое правило</h3>
    <form data-scoped-rule-form>
      <div class="form-grid">
        <label class="form-field"><span>Название правила</span><input class="field" name="title" required maxlength="120"></label>
        <label class="form-field"><span>Должность из реестра</span><input class="field" name="positionTitle" list="scoped-rule-positions" required maxlength="180">
          <datalist id="scoped-rule-positions"></datalist></label>
        <label class="form-field"><span>Роль руководителя</span><select class="select" name="roleCode" required></select></label>
        <label class="form-field"><span>Разрешённая ветка оргструктуры</span><select class="select" name="orgUnitId"></select></label>
      </div>
      <label class="toggle-row"><span>Включить правило</span><input type="checkbox" name="enabled"></label>
      <div class="library-actions">
        <button type="submit" class="small-btn" value="preview" disabled>Предварительный просмотр</button>
        <button type="submit" class="btn" value="save" disabled>Сохранить правило</button>
        <button type="button" class="small-btn" data-scoped-rule-new hidden>Новое правило</button>
      </div>
    </form>
    <p role="status" data-scoped-rule-message>Загружаем правила…</p><div data-scoped-rule-preview></div>
    <div class="section-title"><h3>Сохранённые правила</h3></div><div data-scoped-rule-list></div>
  </section>`;
}

export function attachScopedRoleRules(host, api, escape, refreshAssignments) {
  const form = host.querySelector("[data-scoped-rule-form]");
  const { elements } = form;
  const message = host.querySelector("[data-scoped-rule-message]");
  const preview = host.querySelector("[data-scoped-rule-preview]");
  const list = host.querySelector("[data-scoped-rule-list]");
  const title = host.querySelector("[data-scoped-rule-heading]");
  const add = host.querySelector("[data-scoped-rule-new]");
  const submit = [...form.querySelectorAll("[type=submit]")];
  const option = (value, label) => `<option value="${escape(value)}">${escape(label)}</option>`;
  let data;
  let current = null;
  let busy = false;

  function edit(rule = null) {
    current = rule;
    form.reset();
    preview.replaceChildren();
    title.textContent = rule ? `Редактирование «${rule.title}»` : "Новое правило";
    add.hidden = !rule;
    elements.roleCode.innerHTML = option("", "Выберите роль") + data.roles.map(role => option(role.code, role.name)).join("");
    elements.orgUnitId.innerHTML = option("", "Вся компания") + data.units.map(unit =>
      option(unit.id, `${unit.name} · ${scopedRuleTypes[unit.unit_type] || unit.unit_type} · ${unit.id}`)).join("");
    if (!rule) return;
    if (rule.org_unit_id && !rule.org_active) {
      elements.orgUnitId.add(new Option(`${rule.org_name || rule.org_unit_id} · в архиве`, rule.org_unit_id));
    }
    elements.title.value = rule.title;
    elements.positionTitle.value = rule.position_title;
    elements.roleCode.value = rule.role_code;
    elements.orgUnitId.value = rule.org_unit_id || "";
    elements.enabled.checked = Boolean(rule.enabled);
  }

  async function reload(selected = "") {
    data = await api(scopedRulesApi);
    host.querySelector("#scoped-rule-positions").innerHTML = data.positions.map(position => option(position, position)).join("");
    const names = new Map(data.roles.map(role => [role.code, role.name]));
    list.innerHTML = data.rules.length ? `<ul class="service-items">${data.rules.map(rule => `<li>
      <div><strong>${escape(rule.title)}</strong><small>${escape(rule.position_title)} · ${escape(names.get(rule.role_code))}
        · ${escape(rule.org_name || "Вся компания")}</small><span class="status ${rule.enabled ? "ok" : ""}">${rule.enabled ? "Включено" : "На паузе"}</span></div>
      <button type="button" class="small-btn" data-edit-scoped-rule="${escape(rule.id)}">Редактировать</button></li>`).join("")}</ul>`
      : "<p>Правил пока нет.</p>";
    edit(data.rules.find(rule => rule.id === selected) || null);
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    message.textContent = "";
    submit.forEach(button => { button.disabled = true; });
    try { await action(); }
    catch (error) { message.textContent = error.message; }
    finally {
      busy = false;
      submit.forEach(button => { button.disabled = !data; });
    }
  }
  list.addEventListener("click", event => {
    const button = event.target.closest("[data-edit-scoped-rule]");
    if (!button || busy) return;
    message.textContent = "";
    edit(data.rules.find(rule => rule.id === button.dataset.editScopedRule));
    elements.title.focus();
  });
  add.addEventListener("click", () => {
    if (busy) return;
    message.textContent = "";
    edit();
    elements.title.focus();
  });
  form.addEventListener("input", () => { preview.replaceChildren(); });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (busy) return;
    const payload = { title: elements.title.value, positionTitle: elements.positionTitle.value, roleCode: elements.roleCode.value,
      orgUnitId: elements.orgUnitId.value, enabled: elements.enabled.checked, revision: current?.revision };
    const checking = event.submitter?.value === "preview";
    void run(async () => {
      if (checking) {
        const result = await api(`${scopedRulesApi}/preview`, { method: "POST", body: JSON.stringify(payload) });
        message.textContent = `Подходящих учётных записей: ${result.count}.`;
        preview.innerHTML = result.items.length ? `<div class="table-wrap"><table aria-label="Результат предпросмотра">
          <thead><tr><th>Сотрудник</th><th>Область доступа</th></tr></thead><tbody>
          ${result.items.map(row => `<tr><td>${escape(row.fullName)}<small>${escape(row.employeeId)}</small></td>
            <td>${escape(row.scopeName)}<small>${escape(row.scopeId)}</small></td></tr>`).join("")}</tbody></table></div>
          ${result.count > result.items.length ? `<p>Показаны первые ${result.items.length}.</p>` : ""}` : "";
        return;
      }
      const result = await api(current ? `${scopedRulesApi}/${encodeURIComponent(current.id)}` : scopedRulesApi, {
        method: current ? "PUT" : "POST", body: JSON.stringify(payload),
      });
      await reload(result.id);
      message.textContent = `Правило сохранено. Назначено ролей: ${result.assigned}. Отозвано: ${result.revoked}.`;
      if (refreshAssignments) await refreshAssignments();
    });
  });
  void run(reload);
}
