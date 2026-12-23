const roleEditorApi = "/api/admin/access/custom-roles";
const roleUnitLabels = { company: "Компания", region: "Регион", area: "Кластер", store: "Магазин", department: "Подразделение", team: "Команда" };

export function renderCustomRoles() {
  return `<section class="card settings-card" data-custom-roles>
    <div class="management-toolbar">
      <button type="button" class="btn" data-custom-role-new>Создать роль</button>
      <a class="small-btn" href="#management/roles" data-management-section="roles">Назначения</a>
      <a class="small-btn" href="#management/role-rules" data-management-section="role-rules">Автоназначение</a>
    </div>
    <p role="status" data-custom-role-message>Загружаем роли…</p>
    <div data-custom-role-editor></div><div data-custom-role-list></div>
  </section>`;
}

export function attachCustomRoles(host, api, escape, updated) {
  const message = host.querySelector("[data-custom-role-message]");
  const editor = host.querySelector("[data-custom-role-editor]");
  const list = host.querySelector("[data-custom-role-list]");
  let catalog, selected, busy = false;

  async function load() {
    catalog = await api(roleEditorApi);
    list.innerHTML = catalog.roles.length ? `<div class="table-wrap"><table><thead><tr>
      <th>Роль</th><th>Область</th><th>Права</th><th>Статус</th><th>Действие</th></tr></thead>
      <tbody>${catalog.roles.map(role => `<tr><td><strong>${escape(role.name)}</strong><small>${escape(role.description || "")}</small></td>
        <td>${roleUnitLabels[role.scopeType] || "Вся компания"}</td><td>${catalog.permissions.filter(permission => role.permissions.includes(permission.code))
          .map(permission => `<small>${escape(permission.description)}</small>`).join("")}</td>
        <td>${role.active ? "Действует" : "В архиве"}</td>
        <td><button type="button" class="small-btn" data-custom-role-edit="${role.id}">Изменить</button></td></tr>`).join("")}</tbody></table></div>`
      : "<p>Пользовательских ролей пока нет.</p>";
  }

  function edit(role) {
    selected = role;
    editor.innerHTML = `<section class="shop-editor"><h3>${role ? "Параметры роли" : "Новая роль"}</h3><form data-custom-role-form>
      <div class="form-grid">
        <label class="form-field"><span>Название</span><input class="field" name="name" maxlength="100" required value="${escape(role?.name)}"></label>
        <label class="form-field"><span>Тип области</span><select class="select" name="scopeType"><option value="">Вся компания</option>
          ${catalog.scopeTypes.map(type => `<option value="${type}" ${type === role?.scopeType ? "selected" : ""}>${roleUnitLabels[type]}</option>`).join("")}</select></label>
      </div>
      <label class="form-field"><span>Описание</span><textarea class="field" name="description" rows="2" maxlength="500">${escape(role?.description)}</textarea></label>
      <fieldset><legend>Разрешения</legend>
        ${catalog.permissions.map(item => `<label class="toggle-row" data-role-permission data-scoped="${item.scoped}">
          <span>${escape(item.description)}</span><input name="permission" type="checkbox" value="${escape(item.code)}" ${role?.permissions.includes(item.code) ? "checked" : ""}></label>`).join("")}
      </fieldset>
      <label class="toggle-row"><span>Роль действует</span><input name="active" type="checkbox" ${role?.active === false ? "" : "checked"}></label>
      <p class="hint">Архивация завершает действующие назначения и приостанавливает правила автоназначения этой роли.</p>
      <div class="library-actions"><button type="submit" class="btn">Сохранить роль</button><button type="button" class="small-btn" data-custom-role-cancel>Отмена</button></div>
    </form></section>`;
    applyScope(editor.querySelector("form"));
    editor.querySelector("input").focus();
  }

  function applyScope(form) {
    for (const row of form.querySelectorAll("[data-role-permission]")) {
      const hidden = Boolean(form.elements.scopeType.value) && row.dataset.scoped !== "true";
      row.hidden = hidden;
      row.querySelector("input").disabled = hidden;
    }
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    try { message.textContent = ""; await action(); }
    catch (error) { message.textContent = error.message; }
    finally { busy = false; }
  }

  host.addEventListener("change", event => {
    if (event.target.name === "scopeType") applyScope(event.target.form);
  });
  host.addEventListener("click", event => {
    const control = event.target.closest("button");
    if (!control || busy || !catalog) return;
    if (control.hasAttribute("data-custom-role-new")) edit(null);
    if (control.dataset.customRoleEdit) edit(catalog.roles.find(role => role.id === control.dataset.customRoleEdit));
    if (control.hasAttribute("data-custom-role-cancel")) editor.replaceChildren();
  });
  host.addEventListener("submit", event => {
    const form = event.target;
    if (!form.hasAttribute("data-custom-role-form")) return;
    event.preventDefault();
    const fields = new FormData(form);
    const record = { name: fields.get("name"), description: fields.get("description"), scopeType: fields.get("scopeType"),
      permissions: fields.getAll("permission"), active: fields.has("active"), revision: selected?.revision };
    if (!record.permissions.length) { message.textContent = "Выберите хотя бы одно разрешение."; return; }
    if (selected?.active && !record.active && !confirm("Архивировать роль и завершить её действующие назначения?")) return;
    void run(async () => {
      await api(selected ? `${roleEditorApi}/${selected.id}` : roleEditorApi, {
        method: selected ? "PUT" : "POST", body: JSON.stringify(record),
      });
      editor.replaceChildren();
      updated();
      await load();
      message.textContent = "Роль сохранена.";
    });
  });
  void run(load);
}
