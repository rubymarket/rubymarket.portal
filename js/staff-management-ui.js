import { motivationManagementSection, motivationManagementSections } from "./motivation-management-ui.js";

const managementGroups = [
  { title: "Персонал", icon: "person", sections: {
    employees: "Реестр сотрудников", organization: "Организационная структура", roles: "Роли и доступ",
    "custom-roles": "Пользовательские роли", registrations: "Заявки на регистрацию", recovery: "Восстановление доступа",
    "service-import": "Отпуска и оборудование",
  } },
  { title: "Контент", icon: "library", sections: {
    "learning-cells": "Обучающие ячейки", routes: "Учебные маршруты",
    "weekly-learning": "Недельные пакеты",
    results: "Результаты тестов", "content-quality": "Качество обучения", tasks: "Практические задания",
  } },
  { title: "Мотивация", icon: "motivation" },
  { title: "Коммуникации", icon: "bell", sections: {
    news: "Новости", calendar: "Календарь и поздравления", "peer-thanks": "Благодарности",
  } },
  { title: "Рабочий стол", icon: "home", sections: {
    "dashboard-policy": "Правила главной", "turnover-kpi": "Импорт показателей товарооборота",
  } },
  { title: "Система", icon: "admin", sections: {
    integrations: "Интеграционный шлюз", audit: "Журнал действий", "role-rules": "Правила назначения ролей",
    automation: "Автоназначения", recommendations: "Рекомендации обучения",
  } },
];

const trainingSections = new Set([
  "automation", "weekly-learning", "routes",
  "learning-cells", "results", "content-quality", "recommendations", "tasks", "news", "calendar",
]);

const sectionPermissions = {
  routes: "courses.manage", "content-quality": "tests.manage",
  "weekly-learning": "learning.assign", automation: "learning.automation",
  recommendations: "learning.automation", results: "results.read", "learning-cells": "library.manage", tasks: "tasks.manage",
  news: "news.manage", calendar: "calendar.manage",
};

function accessibleManagementGroups(level, grants) {
  if (!level) return [];
  return managementGroups.map(group => ({ ...group, sections: group.icon === "motivation" ? motivationManagementSections(level, grants)
    : Object.fromEntries(Object.entries(group.sections)
    .filter(([key]) => level === "admin" || level === "training" && trainingSections.has(key) ||
      level === "scoped" && ["routes","weekly-learning"].includes(key) ||
      key === "routes" && grants.includes("learning.assign") || grants.includes(sectionPermissions[key]))) }))
    .filter(group => Object.keys(group.sections).length);
}

export function allowedManagementSection(requested, level, grants = []) {
  const motivation = motivationManagementSection(requested, level, grants);
  if (motivation) return motivation;
  if (["courses", "course-create", "library", "bank"].includes(requested)) requested = "learning-cells";
  if (["assignments", "batch-assignments"].includes(requested)) requested = "routes";
  if (requested === "roster-import") requested = "employees";
  if (requested === "point-transfers") requested = "peer-thanks";
  const groups = accessibleManagementGroups(level, grants);
  return groups.some(group => Object.hasOwn(group.sections, requested)) ? requested
    : Object.keys(groups[0]?.sections || {})[0];
}

export function renderStaffManagementNavigation(level, grants, icon) {
  const groups = accessibleManagementGroups(level, grants);
  return `<div class="management-rail" inert>
    <nav id="staff-management-nav" class="management-menu" aria-label="Разделы управления">
      <div class="management-navigation">
      <span class="management-indicator" data-management-indicator="group" aria-hidden="true" hidden></span>
      <span class="management-indicator" data-management-indicator="section" aria-hidden="true" hidden></span>
      ${groups.map(({ title, sections, icon: symbol }) => {
        const entries = Object.entries(sections);
        const settings = symbol === "motivation" && level === "admin" ? `<button type="button" class="small-btn management-group-settings"
          aria-label="Общие настройки мотивации" title="Общие настройки мотивации" aria-haspopup="dialog" data-action="motivation-settings">⋯</button>` : "";
        return `<div class="management-group" data-management-group>
          <div class="management-group-heading">
          <h2><a class="management-group-card" href="#management/${entries[0][0]}" data-management-section="${entries[0][0]}" data-management-group-link aria-controls="management-group-${entries[0][0]}" aria-expanded="false">
            <span aria-hidden="true">${icon(symbol)}</span><span>${title}</span>
          </a></h2>${settings}</div>
          <ul id="management-group-${entries[0][0]}" hidden>${entries.map(([id, label]) => `<li><a href="#management/${id}" data-management-section="${id}">${label}</a></li>`).join("")}</ul>
        </div>`;
      }).join("")}
      </div>
    </nav>
  </div>`;
}

export function renderStaffManagement(level, grants = []) {
  const groups = accessibleManagementGroups(level, grants);
  return `<div class="management-workspace">
    <div class="management-main">
      <section class="management-pane" data-management-pane="management-denied" aria-label="Доступ к разделу" tabindex="-1" hidden>
        <div class="management-body" data-management-body><p class="notice-bar" role="status">Недостаточно прав для открытия раздела.</p></div>
      </section>
      ${groups.flatMap(({ sections }) => Object.entries(sections)).map(([id, label]) => `<section class="management-pane" data-management-pane="${id}" aria-label="${label}" tabindex="-1" hidden>
        <div class="management-body" data-management-body></div>
      </section>`).join("")}
    </div>
  </div>`;
}

const observedManagementMenus = new WeakSet();

function positionManagementIndicators(menu) {
  const {left,top} = menu.getBoundingClientRect();
  const active = [
    ["group",menu.querySelector(".is-current [data-management-group-link]")],
    ["section",menu.querySelector('[aria-current="page"]')],
  ];
  for (const [kind,link] of active) {
    const indicator = menu.querySelector(`[data-management-indicator="${kind}"]`);
    if (link) {
      const box = link.getBoundingClientRect();
      indicator.style.transform = `translate(${box.left-left}px,${box.top-top}px)`;
      indicator.style.width = `${box.width}px`;
      indicator.style.height = `${box.height}px`;
    }
    indicator.hidden = !link;
  }
}

export function showStaffManagementSection(workspace, navigation, section, mount, focus) {
  if (!workspace) return;
  const pane = workspace.querySelector(`[data-management-pane="${section}"]`);
  if (!pane) return;
  const body = pane.querySelector("[data-management-body]");
  workspace.querySelectorAll("[data-management-pane]").forEach(item => { item.hidden = item !== pane; });
  navigation.querySelectorAll("li [data-management-section]").forEach(link => {
    if (link.dataset.managementSection === section) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  navigation.querySelectorAll("[data-management-group]").forEach(group => {
    const links = group.querySelector("ul");
    const active = [...links.querySelectorAll("a")].some(link => link.dataset.managementSection === section);
    links.hidden = !active;
    group.classList.toggle("is-current", active);
    group.querySelector("[data-management-group-link]").setAttribute("aria-expanded", String(active));
  });
  const menu = navigation.querySelector(".management-navigation");
  positionManagementIndicators(menu);
  if (!observedManagementMenus.has(menu)) {
    observedManagementMenus.add(menu);
    const resize = new ResizeObserver(()=>{
      if (menu.isConnected) positionManagementIndicators(menu);
      else resize.disconnect();
    });
    resize.observe(menu);
  }
  if (!body.hasChildNodes()) mount(body, section);
  if (focus) pane.focus({ preventScroll: true });
}

export function renderManagementCourseAction(course, escape) {
  const archived = course.status === "archived";
  return `<button type="button" class="small-btn" data-action="staff-course-visibility" data-id="${escape(course.id)}"
    data-title="${escape(course.title)}" data-restore="${archived ? "1" : "0"}">${archived ? "Восстановить" : "Удалить"}</button>`;
}

export function confirmOrganizationMove(impact, escape) {
  const groups = [
    ["Роли, область которых теряет ветвь", impact.inheritedLosses],
    ["Роли, область которых получает ветвь", impact.inheritedGains],
    ["Правила отзовут назначения", impact.automaticLosses],
    ["Правила создадут назначения", impact.automaticGains],
  ];
  const permissionNames = {
    "learning.assign":"Назначение обучения", "results.read":"Результаты тестов", "reports.read":"Отчёты", "tasks.review":"Проверка заданий",
  };
  const dialog = document.createElement("dialog");
  dialog.className = "shop-dialog";
  dialog.setAttribute("aria-labelledby","org-move-title");
  dialog.innerHTML = `<h2 id="org-move-title">Предпросмотр переноса</h2>
    <p><strong>${escape(impact.unit)}</strong></p>
    <dl><dt>Текущий родитель</dt><dd>${escape(impact.from || "Верхний уровень")}</dd>
      <dt>Новый родитель</dt><dd>${escape(impact.to || "Верхний уровень")}</dd></dl>
    <p>Активных подразделений: ${impact.activeUnits}. Сотрудников в ветви: ${impact.activeEmployees}.</p>
    ${groups.every(([,group])=>!group.total) ? "<p>Изменений в областях ролей и автоназначениях нет.</p>" : `
      <p>Показаны изменения по отдельным ролям. Доступ сотрудника может также определяться другими назначенными ему ролями.</p>
      ${groups.filter(([,group])=>group.total).map(([name,{total,items}])=>`
        <details><summary>${name} · ${total}</summary>
          <ul>${items.map(row=>`<li><strong>${escape(row.employeeName)} · ${escape(row.employeeId)}</strong>
            <div>${escape(row.roleName)} · ${escape(row.scopeName)}</div>
            ${row.permissions ? `<small>${row.permissions.map(code=>escape(permissionNames[code])).join(", ")}</small>` : ""}</li>`).join("")}</ul>
          ${total>items.length ? `<p>Показано ${items.length} из ${total}.</p>` : ""}
        </details>`).join("")}`}
    <form method="dialog" class="form-actions">
      <button type="submit" value="cancel" class="small-btn" autofocus>Отмена</button>
      <button type="submit" value="move" class="btn">Подтвердить перенос</button>
    </form>`;
  document.body.append(dialog);
  return new Promise(resolve=>{
    dialog.addEventListener("close",()=>{
      const confirmed = dialog.returnValue === "move";
      dialog.remove();
      resolve(confirmed);
    },{once:true});
    dialog.showModal();
  });
}

const auditEventNames = {
  portal_session_issued: "Вход в портал", portal_session_revoked: "Выход из портала",
  portal_session_revoked_remote: "Завершены другие сеансы портала",
  telegram_phone_verified: "Подтверждён телефон",
  "portal.bootstrap_admin.created": "Создан первый администратор",
  "portal.role.assigned": "Назначена роль", "portal.role.revoked": "Отозвана роль",
  "portal.custom_role.saved": "Сохранена пользовательская роль",
  "scoped_role.assigned": "Назначена роль по правилу", "scoped_role.revoked": "Отозвана роль по правилу",
  "scoped_role.rule_saved": "Сохранено правило назначения роли",
  "profile.password.changed": "Изменён пароль", "password_recovery.issued": "Выдан код восстановления",
  "password_recovery.completed": "Восстановлен доступ",
  "employee.registration_approved": "Одобрена заявка на регистрацию",
  "employee.registration_rejected": "Отклонена заявка на регистрацию",
  "employee.registration_invite_created": "Создано приглашение", "employee.account_registered": "Зарегистрирован сотрудник",
  "employee.org_unit_changed": "Изменено подразделение сотрудника", "employee.archived": "Сотрудник отправлен в архив",
  "employee_registry.reference_exported": "Скачан справочник для кадрового импорта",
  "org_unit.created": "Создано подразделение", "org_unit.updated": "Изменено подразделение",
  "learning.assessment.attempt_submitted": "Сдана попытка теста",
  "learning.assessment.attempt_corrected": "Исправлена попытка теста",
  "learning.assessment.attempt_excluded": "Исключена попытка теста",
  "learning.course.published": "Опубликован курс", "learning.assignment.created": "Назначено обучение",
  "news.published": "Опубликована новость", "news.acknowledged": "Подтверждено ознакомление с новостью",
  "dashboard.policy.published": "Опубликованы правила главной",
  "dashboard.kpi.imported": "Загружены показатели товарооборота",
  "learning.cell.draft_saved": "Сохранён черновик учебной ячейки",
  "learning.cell.publish": "Опубликована учебная ячейка",
  "learning.cell.archive": "Учебная ячейка перенесена в архив",
  "learning.cell.restore": "Учебная ячейка восстановлена из архива",
  "portal.module_toggled": "Изменена доступность мотивации",
  "motivation.stock.receipt": "Оформлен приход награды", "motivation.stock.write_off": "Оформлено списание награды",
  "social.thanks.sent": "Отправлена благодарность", "social.thanks.hidden": "Благодарность скрыта",
  "social.thanks.private": "Благодарность переведена в личную", "social.thanks.settings_changed": "Изменены настройки благодарностей",
  "learning.certificate.issued": "Выдан учебный сертификат", "learning.certificate.revoked": "Отозван учебный сертификат",
  "learning.certificate.policy_changed": "Изменены условия выдачи сертификата",
  "employee.roster_returned": "Сотрудник возвращён из архива",
  "employee.profile_edited": "Изменены данные сотрудника",
  "payslip.uploaded": "Загружен расчётный лист", "payslip.revoked": "Отозван расчётный лист",
  "payslip.downloaded": "Скачан расчётный лист",
};

const auditSubjectNames = {
  session: "Сессия портала", account: "Учётная запись", employee: "Сотрудник",
  account_role_assignment: "Назначение роли", role: "Роль", scoped_role_rule: "Правило назначения роли",
  org_unit: "Подразделение", course: "Курс", route: "Маршрут", course_material: "Материал курса",
  assignment: "Назначение обучения", assessment_attempt: "Попытка теста", assessment: "Тест",
  news: "Новость", employee_payslip: "Расчётный лист", module: "Настройки модуля",
  dashboard: "Главная страница", reward_redemption: "Заявка на награду", reward: "Награда",
};

export function renderAdminAudit({ group = "" } = {}) {
  return `<section class="card settings-card">
    <form data-audit-filters>
      <div class="form-grid">
        <label class="form-field"><span>Кто выполнил действие</span><input class="field" name="actor" type="search" maxlength="160" placeholder="ФИО или ID сотрудника"></label>
        ${group ? "" : `<label class="form-field"><span>Тип событий</span><select class="select" name="group">
          <option value="">Все события</option><option value="access">Сотрудники и доступ</option>
          <option value="learning">Обучение</option><option value="communication">Коммуникации</option>
          <option value="motivation">Мотивация</option><option value="services">Кадровые сервисы</option>
        </select></label>`}
        <label class="form-field"><span>Дата с</span><input class="field" name="from" type="date"></label>
        <label class="form-field"><span>Дата по</span><input class="field" name="to" type="date"></label>
      </div>
      <div class="form-actions"><button type="submit" class="btn">Показать события</button><button type="reset" class="small-btn">Сбросить фильтры</button></div>
    </form>
    <p data-audit-status role="status"></p>
    <div class="table-wrap" data-audit-table hidden>
      <table class="data-table"><thead><tr><th scope="col">Дата и время (Алматы)</th><th scope="col">Кто выполнил</th>
        <th scope="col">Действие</th><th scope="col">К чему относится</th></tr></thead><tbody></tbody></table>
    </div>
    <div class="form-actions" data-audit-pages hidden>
      <button type="button" class="small-btn" data-audit-prev>Назад</button>
      <button type="button" class="small-btn" data-audit-next>Далее</button>
    </div>
  </section>`;
}

export function attachAdminAudit(host, api, escape, { group = "" } = {}) {
  const form = host.querySelector("[data-audit-filters]");
  const status = host.querySelector("[data-audit-status]");
  const table = host.querySelector("[data-audit-table]");
  const pages = host.querySelector("[data-audit-pages]");
  const prev = host.querySelector("[data-audit-prev]");
  const next = host.querySelector("[data-audit-next]");
  let applied = new URLSearchParams(), cursors = [""], nextCursor = null, request = 0;

  async function load(page) {
    const current = ++request;
    const query = new URLSearchParams(applied);
    if (group) query.set("group", group);
    if (cursors[page]) query.set("before", cursors[page]);
    status.textContent = "Загружаем журнал…";
    table.hidden = pages.hidden = true;
    try {
      const data = await api(`/api/portal/manage/audit?${query}`);
      if (current !== request || !host.isConnected) return;
      cursors.length = page + 1;
      nextCursor = data.next;
      const dates = new Intl.DateTimeFormat("ru-RU", {
        dateStyle: "short", timeStyle: "medium", timeZone: data.timeZone,
      });
      table.querySelector("tbody").innerHTML = data.items.map(item => {
        const actor = [item.actorName, item.actorId].filter(Boolean).join(" · ") || "Системное действие";
        const target = [item.subjectName, item.subjectId, item.roleName].filter(Boolean).join(" · ");
        const time = Date.parse(item.occurredAt);
        return `<tr><td>${Number.isFinite(time) ? dates.format(time) : "—"}</td><td>${escape(actor)}</td>
          <td>${escape(auditEventNames[item.action] || item.action)}${item.reason ? `<small>${escape(item.reason)}</small>` : ""}</td>
          <td>${escape(target || auditSubjectNames[item.subjectType] || item.subjectType)}</td></tr>`;
      }).join("");
      table.hidden = data.items.length === 0;
      pages.hidden = !page && !data.next;
      prev.disabled = !page;
      next.disabled = !data.next;
      status.textContent = data.items.length ? `Страница ${page + 1} · событий: ${data.items.length}` : "По выбранным фильтрам событий нет.";
    } catch (error) {
      if (current !== request || !host.isConnected) return;
      status.textContent = error.message;
      pages.hidden = page === 0;
      prev.disabled = page === 0;
      next.disabled = true;
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    applied = new URLSearchParams(new FormData(form));
    cursors = [""];
    void load(0);
  });
  form.addEventListener("reset", () => {
    applied = new URLSearchParams();
    cursors = [""];
    void load(0);
  });
  prev.addEventListener("click", () => {
    if (cursors.length > 1) void load(cursors.length - 2);
  });
  next.addEventListener("click", () => {
    if (!nextCursor) return;
    cursors.push(nextCursor);
    void load(cursors.length - 1);
  });
  void load(0);
}
