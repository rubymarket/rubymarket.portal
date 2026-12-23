import { motivationLink } from "./motivation-management-ui.js";

const mechanicBase = "/api/admin/motivation";
const mechanicEvents = {
  "learning.course.completed": "Завершение курса или программы",
  "learning.test.passed": "Успешная сдача теста",
  "motivation.competition.placement": "Призовое место в соревновании",
  "learning.task.accepted": "Принятое практическое задание",
  manual: "Ручное событие",
  "integration.signal": "Сигнал из внешней системы",
};
const mechanicStates = { draft: "Черновик", active: "Работает", paused: "На паузе", archived: "Архив" };
const mechanicReasons = {
  match: "Условия выполнены", other_course: "Курс не соответствует правилу", other_test: "Тест не соответствует правилу",
  score: "Результат ниже порога", first_attempt: "Требуется первая попытка", code: "Код события отличается",
  metric: "Показатель отсутствует или ниже порога", total_limit: "Общий лимит исчерпан", month_limit: "Месячный лимит исчерпан",
  other_competition: "Соревнование не соответствует правилу", outside_places: "Место вне призовых",
  other_task: "Задание не соответствует правилу",
  campaign_period: "Акция в указанное время закрыта",
  campaign_audience: "Сотрудник вне аудитории акции",
  campaign_employee_required: "Укажите ID сотрудника для проверки аудитории акции",
};
const mechanicAudit = {
  "motivation.rule.draft_saved": "Сохранён черновик", "motivation.rule.published": "Опубликована версия",
  "motivation.rule.pause": "Пауза", "motivation.rule.resume": "Возобновление", "motivation.rule.archive": "Архивирование",
};
const mechanicDate = value => !value ? "—" : new Date(value).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" });
const mechanicEscape = value => String(value ?? "").replace(/[&<>"']/g, character =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const mechanicOptions = (options, selected) => Object.entries(options).map(([key, label]) =>
  `<option value="${mechanicEscape(key)}" ${selected === key ? "selected" : ""}>${mechanicEscape(label)}</option>`).join("");

export function renderMotivationRules({ eventsOnly = false } = {}) {
  return `<div data-motivation-rules class="motivation-rules">
    ${eventsOnly ? "" : `<details class="mechanic-section" data-mechanic-rule-panel><summary>Конструктор начислений</summary>
      <div class="section-title"><h3>Баллы и цифровые награды</h3><button type="button" class="btn btn-outline" data-mechanic-action="create">Новая механика</button></div>
      <p class="hint">Механика может выдавать баллы, цифровую награду или оба вознаграждения за будущее событие. Бонус из настроек теста или задания начисляется отдельно.</p>
      <p data-mechanic-status role="status"></p><div data-mechanic-list></div><div data-mechanic-editor></div><div data-mechanic-history></div>
    </details>`}
    ${eventsOnly ? '<div class="motivation-context-actions">' + motivationLink("motivation-rules", "Ручные события и сигналы", { event: "1" }) + "</div>"
      : '<div class="motivation-context-actions">' + motivationLink("motivation-events", "Журнал событий") + "</div>"}
    ${eventsOnly ? "" : `<details class="mechanic-section" data-mechanic-manual><summary>Ручные события и сигналы</summary>
      <p class="hint">Для внешнего сигнала укажите код и номер записи в системе-источнике. Повтор с тем же номером и данными возвращает первый результат.</p>
      <form data-mechanic-form="event" class="form-grid motivation-reward-form">
        <label class="form-field"><span>Источник</span><select name="eventType" class="select"><option value="manual">Ручное событие</option><option value="integration.signal">Сигнал из внешней системы</option></select></label>
        <label class="form-field"><span>ID сотрудника в портале</span><input name="employeeId" class="field" maxlength="180" required></label>
        <label class="form-field"><span>Код события</span><input name="code" class="field" maxlength="64" placeholder="stock-audit" required></label>
        <label class="form-field"><span>Номер операции</span><input name="reference" class="field" maxlength="140" required></label>
        <label class="form-field"><span>Значение показателя</span><input name="value" class="field" type="number" step="any"></label>
        <label class="form-field"><span>Основание</span><input name="reason" class="field" maxlength="500" required></label>
        <button type="submit" class="btn">Записать событие</button><p role="status" data-event-result></p>
      </form>
    </details>`}
    ${eventsOnly ? `<details class="mechanic-section" data-mechanic-journal><summary>Журнал событий мотивации</summary>
      <div class="section-title"><h3>События и начисления</h3><button type="button" class="small-btn" data-mechanic-action="journal">Обновить</button></div>
      <div data-mechanic-events aria-live="polite"></div>
    </details>` : ""}</div>`;
}

function mechanicEditor(rule, catalog) {
  const config = rule?.draft?.configuration || rule?.published || { eventType: "learning.course.completed", points: 10, conditions: {}, limits: {} };
  const filter = config.conditions;
  const awardKey = config.achievementId ? `${config.achievementId}:${config.achievementVersion}` : "";
  const awardOptions = { "": "Без цифровой награды", ...Object.fromEntries(catalog.achievements.map(award =>
    [`${award.id}:${award.version}`, `${award.symbol} ${award.name} · версия ${award.version}`])) };
  if (awardKey && !Object.hasOwn(awardOptions, awardKey)) awardOptions[awardKey] = `Сохранённая награда · версия ${config.achievementVersion}`;
  const choices = (items, selected, label) => {
    const options = { "": label, ...Object.fromEntries(items.map(item => [item.id, item.title])) };
    if (selected && !Object.hasOwn(options, selected)) options[selected] = "Сохранённый объект (архив)";
    return mechanicOptions(options, selected || "");
  };
  const campaigns=catalog.campaigns.filter(item=>item.id===filter.campaignId ||
    item.status==="published" && Date.parse(item.endsAt)>Date.now());
  return `<form data-mechanic-form="rule" class="form-grid motivation-reward-form">
    <label class="form-field"><span>Название</span><input name="name" class="field" required maxlength="160" value="${mechanicEscape(config.name)}"></label>
    <label class="form-field"><span>Событие</span><select name="eventType" class="select">${mechanicOptions(mechanicEvents, config.eventType)}</select></label>
    <label class="form-field"><span>Баллы за событие</span><input name="points" class="field" type="number" min="0" max="100000" required value="${config.points}"></label>
    <label class="form-field"><span>Цифровая награда</span><select name="achievement" class="select">${mechanicOptions(awardOptions, awardKey)}</select></label>
    <label class="form-field"><span>Акция</span><select name="campaignId" class="select">${choices(campaigns.map(item=>({
      ...item,title:`${item.title} · до ${mechanicDate(item.endsAt)}`,
    })),filter.campaignId,"Без привязки к акции")}</select><small>Период и аудитория берутся из опубликованной акции.</small></label>
    <label class="form-field" data-mechanic-field="learning"><span>Курс / программа</span><select name="courseId" class="select">${choices(catalog.courses, filter.courseId, "Любой курс")}</select></label>
    <label class="form-field" data-mechanic-field="test"><span>Тест</span><select name="assessmentId" class="select">${choices(catalog.tests, filter.assessmentId, "Любой тест")}</select></label>
    <label class="form-field" data-mechanic-field="test"><span>Минимальный результат, %</span><input name="minScore" class="field" type="number" min="0" max="100" value="${filter.minScore ?? 0}"></label>
    <label class="staff-scan-confirm" data-mechanic-field="test"><input name="firstAttempt" type="checkbox" ${filter.firstAttempt ? "checked" : ""}>Только первая попытка</label>
    <label class="form-field" data-mechanic-field="placement"><span>Соревнование</span><select name="competitionId" class="select">${choices(catalog.competitions, filter.competitionId, "Любое соревнование")}</select></label>
    <label class="form-field" data-mechanic-field="task"><span>Практическое задание</span><select name="taskId" class="select">${choices(catalog.tasks, filter.taskId, "Любое задание")}</select></label>
    <label class="form-field" data-mechanic-field="placement"><span>Награждать до места включительно</span><input name="maxPlace" class="field" type="number" min="1" max="1000" value="${filter.maxPlace ?? 1}" required></label>
    <label class="form-field" data-mechanic-field="manual"><span>Код события</span><input name="code" class="field" required maxlength="64" value="${mechanicEscape(filter.code)}"></label>
    <label class="form-field" data-mechanic-field="manual"><span>Минимальное значение показателя</span><input name="minValue" class="field" type="number" step="any" value="${filter.minValue ?? ""}"></label>
    <label class="form-field"><span>Лимит начислений за месяц</span><input name="perMonth" class="field" type="number" min="0" max="100000" value="${config.limits.perMonth ?? 0}"><small>0 — без лимита</small></label>
    <label class="form-field"><span>Лимит за всё время</span><input name="perEmployee" class="field" type="number" min="0" max="100000" value="${config.limits.perEmployee ?? 0}"><small>0 — без лимита</small></label>
    <div class="library-actions mechanic-editor-actions"><button type="submit" class="btn">Сохранить черновик</button>
      <button type="button" class="small-btn" data-mechanic-action="cancel">Закрыть редактор</button></div>
    <details class="mechanic-preview"><summary>Проверить начисление на примере</summary>
      <div class="form-grid" data-mechanic-sample>
        <label class="form-field"><span>ID сотрудника для проверки</span><input name="sampleEmployee" class="field" maxlength="180"></label>
        <label class="form-field" data-mechanic-field="campaign"><span>Время события для проверки · Алматы</span>
          <input name="sampleOccurredLocal" class="field" type="datetime-local"><small>Пустое поле использует текущее время.</small></label>
        <label class="form-field" data-mechanic-field="learning"><span>Курс события</span><select name="sampleCourse" class="select">${choices(catalog.courses, filter.courseId, "Любой")}</select></label>
        <label class="form-field" data-mechanic-field="test"><span>Тест события</span><select name="sampleTest" class="select">${choices(catalog.tests, filter.assessmentId, "Любой")}</select></label>
        <label class="form-field" data-mechanic-field="test"><span>Результат, %</span><input name="sampleScore" class="field" type="number" min="0" max="100" value="100"></label>
        <label class="staff-scan-confirm" data-mechanic-field="test"><input name="sampleFirst" type="checkbox" checked>Первая попытка</label>
        <label class="form-field" data-mechanic-field="placement"><span>Соревнование события</span><select name="sampleCompetition" class="select">${choices(catalog.competitions, filter.competitionId, "Любое соревнование")}</select></label>
        <label class="form-field" data-mechanic-field="task"><span>Задание события</span><select name="sampleTask" class="select">${choices(catalog.tasks, filter.taskId, "Любое задание")}</select></label>
        <label class="form-field" data-mechanic-field="placement"><span>Место в рейтинге</span><input name="samplePlace" class="field" type="number" min="1" max="1000" value="1"></label>
        <label class="form-field" data-mechanic-field="manual"><span>Значение показателя</span><input name="sampleValue" class="field" type="number" step="any" value="${filter.minValue ?? ""}"></label>
      </div>
      <button type="button" class="small-btn" data-mechanic-action="preview">Рассчитать</button><p data-mechanic-preview-output role="status"></p>
    </details></form>`;
}

function mechanicRuleInput(form) {
  const f = form.elements;
  const [achievementId, achievementVersion] = f.achievement.value.split(":");
  return { name: f.name.value, eventType: f.eventType.value, points: Number(f.points.value),
    ...(achievementId ? { achievementId, achievementVersion: Number(achievementVersion) } : {}), conditions: {
    courseId: f.courseId.value, assessmentId: f.assessmentId.value, minScore: Number(f.minScore.value), firstAttempt: f.firstAttempt.checked,
    competitionId: f.competitionId.value, maxPlace: Number(f.maxPlace.value), taskId: f.taskId.value, campaignId:f.campaignId.value,
    code: f.code.value.trim(), minValue: f.minValue.value === "" ? null : Number(f.minValue.value),
  }, limits: { perMonth: Number(f.perMonth.value), perEmployee: Number(f.perEmployee.value) } };
}

function mechanicEditorFields(form) {
  const mode = form.elements.eventType.value;
  const shown = { learning: mode === "learning.course.completed" || mode === "learning.test.passed", test: mode === "learning.test.passed",
    placement: mode === "motivation.competition.placement", task: mode === "learning.task.accepted",
    manual: mode === "manual" || mode === "integration.signal", campaign:Boolean(form.elements.campaignId.value) };
  for (const field of form.querySelectorAll("[data-mechanic-field]")) {
    field.hidden = !shown[field.dataset.mechanicField];
    for (const input of field.querySelectorAll("input,select")) input.disabled = field.hidden;
  }
}

function mechanicRows(rules, campaigns, canOpenAward) {
  return rules.map(rule => {
    const config = rule.published || rule.draft?.configuration;
    const button = (action, label) => `<button type="button" class="small-btn" data-mechanic-action="${action}" data-rule-id="${mechanicEscape(rule.id)}">${label}</button>`;
    const campaign=campaigns.find(item=>item.id===config?.conditions.campaignId);
    return `<tr><td><b>${mechanicEscape(config?.name || "Механика")}</b><small>${mechanicEscape(mechanicEvents[config?.eventType] || "—")}</small>
      ${campaign ? `<small>${mechanicEscape(campaign.title)}</small>` : ""}</td>
      <td>${config?.points ?? "—"} баллов${config?.achievementId ? `<small>Цифровая награда · версия ${config.achievementVersion}</small>
        ${canOpenAward ? motivationLink("digital-achievements", "Открыть награду", { award: config.achievementId }) : ""}` : ""}</td><td>${mechanicStates[rule.status]}${rule.version ? ` · v${rule.version}` : ""}${rule.draft && rule.version ? "<small>Есть черновик</small>" : ""}</td>
      <td class="library-actions">${rule.status === "archived" ? "" : `${button("edit", "Редактировать")}${rule.draft ? button("publish", "Опубликовать") : ""}
        ${rule.status === "active" ? button("pause", "Приостановить") : rule.status === "paused" ? button("resume", "Включить") : ""}${button("archive", "В архив")}`}
        ${button("history", "История")}</td></tr>`;
  }).join("");
}

export function attachMotivationRules(host, api, options = {}) {
  if (!host) return;
  const editor = host.querySelector("[data-mechanic-editor]");
  const list = host.querySelector("[data-mechanic-list]");
  const message = host.querySelector("[data-mechanic-status]");
  const constructor = host.querySelector("[data-mechanic-rule-panel]");
  const journal = host.querySelector("[data-mechanic-journal]");
  const events = host.querySelector("[data-mechanic-events]");
  const history = host.querySelector("[data-mechanic-history]");
  if (options.event) host.querySelector("[data-mechanic-manual]").open = true;
  let catalog, editing, busy = false;

  const send = (path, body, method = "POST") => api(`${mechanicBase}${path}`, { method, body: JSON.stringify(body) });
  async function loadRules() {
    catalog = await api(`${mechanicBase}/rules`);
    list.innerHTML = catalog.rules.length ? `<div class="table-wrap"><table><thead><tr><th>Механика</th><th>Вознаграждение</th><th>Статус</th><th>Действия</th></tr></thead><tbody>
      ${mechanicRows(catalog.rules, catalog.campaigns, options.canOpenAward)}</tbody></table></div>` : `<p>Механик пока нет.</p>`;
  }

  function showEditor(rule) {
    editing = rule;
    history.replaceChildren();
    editor.innerHTML = mechanicEditor(rule, catalog);
    const form = editor.querySelector("form");
    mechanicEditorFields(form);
    form.elements.eventType.addEventListener("change", () => mechanicEditorFields(form));
    form.elements.campaignId.addEventListener("change", () => mechanicEditorFields(form));
    form.elements.name.focus();
  }

  async function loadHistory(rule) {
    const { versions, changes } = await api(`${mechanicBase}/rules/${rule.id}/history`);
    history.innerHTML = `<section><h3>История механики</h3>${versions.length ? `<ul>${versions.map(version =>
      `<li>Версия ${version.version} · ${mechanicEscape(version.name)} · ${version.points} баллов · ${mechanicDate(version.effectiveFrom)}
        ${options.canOpenAward && version.achievementId ? motivationLink("digital-achievements", "Открыть награду", { award: version.achievementId }) : ""}</li>`).join("")}</ul>` : "<p>Публикаций пока нет.</p>"}
      <ul>${changes.map(change => `<li>${mechanicDate(change.occurred_at)} · ${mechanicEscape(mechanicAudit[change.action] || change.action)} · ${mechanicEscape(change.actorName || change.actorId || "Системное действие")}</li>`).join("")}</ul></section>`;
  }

  async function loadEvents(before = "") {
    const page = await api(`${mechanicBase}/events${before ? `?before=${encodeURIComponent(before)}` : ""}`);
    events.innerHTML = page.events.length ? `<div class="table-wrap"><table><thead><tr><th>Дата</th><th>Сотрудник</th><th>Событие</th><th>Вознаграждение</th></tr></thead><tbody>
      ${page.events.map(event => `<tr><td>${mechanicDate(event.recorded_at)}</td><td>${mechanicEscape(event.full_name)}<small>${mechanicEscape(event.employee_id)}</small></td>
        <td>${mechanicEscape(mechanicEvents[event.event_type])}<small>${mechanicEscape(event.context.code || "")} ${mechanicEscape(event.context.reference || "")}</small></td>
        <td>${event.points} баллов${event.module_enabled ? "" : `<small>Блок был отключён</small>`}${event.awards.map(award =>
          `<small>${mechanicEscape(award.description)} · v${award.version} · +${award.points}</small>`).join("")}
          ${event.achievements.map(award => `<small>${mechanicEscape(award.symbol)} ${mechanicEscape(award.name)} · версия ${award.version}</small>`).join("")}</td></tr>`).join("")}</tbody></table></div>
      ${page.next ? `<button type="button" class="small-btn" data-mechanic-action="journal" data-before="${mechanicEscape(page.next)}">Более ранние события</button>` : ""}` : `<p>Событий пока нет.</p>`;
  }

  async function preview(button) {
    const form = button.closest("form");
    if (!form.reportValidity()) return;
    const output = form.querySelector("[data-mechanic-preview-output]");
    const f = form.elements;
    try {
      const result = await send("/rules/preview", { ruleId: editing?.id, configuration: mechanicRuleInput(form), sample: {
        courseId: f.sampleCourse.value, assessmentId: f.sampleTest.value, employeeId: f.sampleEmployee.value,
        score: Number(f.sampleScore.value), firstAttempt: f.sampleFirst.checked, value: f.sampleValue.value === "" ? null : Number(f.sampleValue.value),
        competitionId: f.sampleCompetition.value, place: Number(f.samplePlace.value), taskId: f.sampleTask.value,
        occurredLocal:f.sampleOccurredLocal.disabled ? "" : f.sampleOccurredLocal.value,
      } });
      output.textContent = `${mechanicReasons[result.code]}. ${result.points} баллов.${result.achievement ? ` Награда: ${result.achievement.name}.` : ""}${result.alreadyEarned ? " Эта награда уже получена." : ""}${result.moduleEnabled ? "" : " Блок отключён."}${result.checkedLimits ? "" : " Лимиты сотрудника не проверялись."}`;
    } catch (error) { output.textContent = error.message; }
  }

  host.addEventListener("click", async event => {
    const button = event.target.closest("[data-mechanic-action]");
    if (!button || busy) return;
    const action = button.dataset.mechanicAction;
    if (message) message.textContent = "";
    busy = true;
    try {
      if (action === "journal") await loadEvents(button.dataset.before);
      else if (action === "preview") await preview(button);
      else if (action === "cancel") { editor.replaceChildren(); editing = null; }
      else {
        if (!catalog || action === "create" || action === "edit") await loadRules();
        const rule = catalog.rules.find(item => item.id === button.dataset.ruleId);
        if (action === "create" || action === "edit") showEditor(rule);
        else if (action === "history") await loadHistory(rule);
        else if (action !== "archive" || confirm("Перенести механику в архив?")) {
          await send(`/rules/${rule.id}/${action}`, { draftRevision: rule.draft?.revision, version: rule.version, status: rule.status });
          if (editing?.id === rule.id) { editor.replaceChildren(); editing = null; }
          await loadRules();
          message.textContent = action === "publish" ? "Версия опубликована." : "Состояние механики обновлено.";
        }
      }
    } catch (error) { (action === "journal" ? events : message).textContent = error.message; }
    finally { busy = false; }
  });

  host.addEventListener("submit", async event => {
    const form = event.target;
    const kind = form.dataset.mechanicForm;
    if (!kind) return;
    event.preventDefault();
    if (busy) return;
    const output = kind === "event" ? form.querySelector("[data-event-result]") : message;
    const submit = form.querySelector('button[type="submit"]');
    busy = submit.disabled = true;
    try {
      if (kind === "rule") {
        const { rule } = await send(editing ? `/rules/${editing.id}` : "/rules", { configuration: mechanicRuleInput(form),
          baseVersion: editing?.version, draftRevision: editing?.draft?.revision }, editing ? "PUT" : "POST");
        await loadRules();
        showEditor(rule);
        output.textContent = "Черновик сохранён. Опубликуйте его в списке механик.";
      } else {
        const values = Object.fromEntries(new FormData(form));
        const result = await send("/events", { ...values, code: values.code.trim(), value: values.value === "" ? null : Number(values.value) });
        output.textContent = `${result.replay ? "Событие уже было сохранено" : "Событие записано"}. Начисление: ${result.points} баллов.${result.achievements.length ? ` Награды: ${result.achievements.map(award => award.name).join(", ")}.` : ""}${result.moduleEnabled ? "" : " Блок был отключён."}`;
        if (journal?.open) await loadEvents();
      }
    } catch (error) { output.textContent = error.message; }
    finally { submit.disabled = busy = false; }
  });

  journal?.addEventListener("toggle", () => {
    if (journal.open && !events.textContent) void loadEvents().catch(error => { events.textContent = error.message; });
  });
  if (constructor) {
    busy = true;
    message.textContent = "Загружаем правила…";
    void loadRules().then(async () => {
      if (!host.isConnected) return;
      message.textContent = "";
      const rule = catalog.rules.find(item => item.id === options.rule);
      if (rule?.status === "archived") await loadHistory(rule);
      else if (rule || options.create) showEditor(rule);
      else if (options.rule) message.textContent = "Механика не найдена.";
    }).catch(error => { message.textContent = error.message; }).finally(() => { busy = false; });
  }
}
