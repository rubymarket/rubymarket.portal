const recommendationAdminEndpoint = "/api/portal/manage/recommendations";
const recommendationEmployeeEndpoint = "/api/portal/recommendations";

export function renderRecommendations(items, escape, overview = false) {
  if (!items.length) return "";
  return `<section aria-label="Рекомендованное обучение">
    <div class="section-title"><h2>Рекомендованное обучение</h2>
      ${overview ? '<button type="button" class="text-link" data-view="learning">Моё обучение →</button>' : ""}</div>
    <div class="grid grid-3">${items.map(item => `<article class="card info-card">
      <small>${escape(item.reason)}</small><h3>${escape(item.title)}</h3>
      ${item.description ? `<p>${escape(item.description)}</p>` : ""}
      <button type="button" class="small-btn" data-start-recommendation="${escape(item.id)}"
        data-rule-version="${item.version}" data-course-version="${item.courseVersion}">Начать обучение</button>
    </article>`).join("")}</div>
    <p data-recommendation-status role="status"></p>
  </section>`;
}

export function bindRecommendationStarts(host, api, openAssignment) {
  host.addEventListener("click", async event => {
    const button = event.target.closest("[data-start-recommendation]");
    if (!button || button.disabled) return;
    const status = button.closest("section").querySelector("[data-recommendation-status]");
    button.disabled = true;
    status.textContent = "Открываем обучение…";
    try {
      const { assignmentId } = await api(`${recommendationEmployeeEndpoint}/${encodeURIComponent(button.dataset.startRecommendation)}/start`, {
        method: "POST", body: JSON.stringify({ version: Number(button.dataset.ruleVersion), courseVersion: Number(button.dataset.courseVersion) }),
      });
      if (host.isConnected) openAssignment(assignmentId);
    } catch (error) {
      status.textContent = error.message;
      button.disabled = false;
    }
  });
}

export function renderLearningRecommendationsManagement() {
  return `<section class="card settings-card" data-recommendation-editor>
    <h3 data-recommendation-heading>Новое правило</h3>
    <p>Портал сравнивает с порогом результат последней зачтённой попытки и последний показатель продаж за выбранный период.
      При двух условиях должны выполниться оба. Рекомендация появится на главной.</p>
    <form data-recommendation-form>
      <div class="form-grid">
        <label class="form-field"><span>Название правила</span><input class="field" name="title" maxlength="120" required></label>
        <label class="form-field"><span>Курс или маршрут</span><select class="select" name="courseId" required></select></label>
        <label class="form-field"><span>Подразделение</span><select class="select" name="orgId"></select></label>
        <label class="form-field"><span>Глубина проверки, дней</span><input class="field" type="number" name="lookbackDays" min="1" max="365" value="30" required></label>
      </div>
      <div class="form-grid">
        <label class="form-field"><span>Зачтённый тест</span><select class="select" name="assessmentId"></select></label>
        <label class="form-field"><span>Результат ниже, %</span><input class="field" type="number" name="scoreBelow" min="1" max="100" value="80"></label>
        <label class="form-field"><span>Показатель продаж</span><select class="select" name="metric"></select></label>
        <label class="form-field"><span>Значение ниже</span><input class="field" type="number" step="any" name="salesBelow"></label>
      </div>
      <label class="check-field"><input type="checkbox" name="enabled"> Включить правило</label>
      <div class="library-actions">
        <button type="submit" class="small-btn" value="preview" disabled>Предварительный просмотр</button>
        <button type="submit" class="btn" value="save" disabled>Сохранить правило</button>
        <button type="button" class="small-btn" data-recommendation-reset hidden>Новое правило</button>
      </div>
    </form>
    <p data-recommendation-message role="status"></p>
  </section><section class="card settings-card"><h3>Сохранённые правила</h3><div data-recommendation-rules></div></section>`;
}

export function attachLearningRecommendationsManagement(host, api, escape) {
  const form = host.querySelector("[data-recommendation-form]");
  const { elements } = form;
  const list = host.querySelector("[data-recommendation-rules]");
  const message = host.querySelector("[data-recommendation-message]");
  const heading = host.querySelector("[data-recommendation-heading]");
  const reset = host.querySelector("[data-recommendation-reset]");
  const buttons = [...form.querySelectorAll("button[type='submit']")];
  const encodeMetric = (source, code) => source && code ? `${source}/${code}` : "";
  const option = (value, label) => `<option value="${escape(value)}">${escape(label)}</option>`;
  let rules = [];
  let editing = null;
  let catalog;

  function selectRule(rule) {
    editing = rule;
    form.reset();
    heading.textContent = rule ? `Редактирование правила «${rule.title}»` : "Новое правило";
    reset.hidden = !rule;
    elements.courseId.innerHTML = option("", "Выберите курс или маршрут") + catalog.courses.filter(course =>
      course.status !== "archived" || course.id === rule?.course_id).map(course =>
      option(course.id, course.title + (course.status === "archived" ? " · архив" : ""))).join("");
    elements.orgId.innerHTML = option("", "Вся компания") + catalog.units.filter(unit => unit.active || unit.id === rule?.org_unit_id)
      .map(unit => option(unit.id, `${unit.name} · ${unit.id}`)).join("");
    elements.assessmentId.innerHTML = option("", "Без условия по тесту") + catalog.tests.map(test => option(test.id, test.title)).join("");
    const metrics = catalog.metrics.map(metric => encodeMetric(metric.source, metric.code));
    const metric = encodeMetric(rule?.sales_source, rule?.sales_code);
    elements.metric.innerHTML = option("", metrics.length ? "Без условия по продажам" : "Шлюз продаж не настроен") +
      metrics.map(key => option(key, key)).join("") + (metric && !metrics.includes(metric) ? option(metric, `${metric} · источник недоступен`) : "");
    if (rule) {
      elements.title.value = rule.title;
      elements.courseId.value = rule.course_id;
      elements.orgId.value = rule.org_unit_id ?? "";
      elements.lookbackDays.value = rule.lookback_days;
      elements.assessmentId.value = rule.assessment_id ?? "";
      elements.scoreBelow.value = rule.score_below ?? 80;
      elements.metric.value = metric;
      elements.salesBelow.value = rule.sales_below ?? "";
      elements.enabled.checked = Boolean(rule.enabled);
    }
    setConditionFields();
  }

  function setConditionFields() {
    elements.scoreBelow.disabled = !elements.assessmentId.value;
    elements.scoreBelow.required = Boolean(elements.assessmentId.value);
    elements.salesBelow.disabled = !elements.metric.value;
    elements.salesBelow.required = Boolean(elements.metric.value);
  }

  async function reload(selected = "") {
    catalog = await api(recommendationAdminEndpoint);
    rules = catalog.rules;
    const titles = new Map(catalog.courses.map(course => [course.id, course.title]));
    list.innerHTML = rules.length ? `<ul class="service-items">${rules.map(rule => `<li>
      <div><strong>${escape(rule.title)}</strong><small>${escape(titles.get(rule.course_id))} · версия ${rule.version}
        · ${rule.enabled ? "Включено" : "Выключено"}</small></div>
      <button type="button" class="small-btn" data-edit-recommendation="${escape(rule.rule_id)}">Редактировать</button></li>`).join("")}</ul>`
      : "<p>Созданных правил пока нет.</p>";
    selectRule(rules.find(rule => rule.rule_id === selected) || null);
    buttons.forEach(button => { button.disabled = false; });
  }

  list.addEventListener("click", event => {
    const button = event.target.closest("[data-edit-recommendation]");
    if (!button || buttons.some(action => action.disabled)) return;
    selectRule(rules.find(rule => rule.rule_id === button.dataset.editRecommendation));
    message.textContent = "";
    elements.title.focus();
  });
  reset.addEventListener("click", () => {
    selectRule(null);
    message.textContent = "";
    elements.title.focus();
  });
  form.addEventListener("change", setConditionFields);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const preview = event.submitter?.value === "preview";
    const [salesSource, salesCode] = elements.metric.value.split("/");
    const values = {
      title: elements.title.value, courseId: elements.courseId.value, orgId: elements.orgId.value,
      lookbackDays: elements.lookbackDays.valueAsNumber, assessmentId: elements.assessmentId.value,
      scoreBelow: elements.scoreBelow.valueAsNumber, salesSource, salesCode, salesBelow: elements.salesBelow.valueAsNumber,
      enabled: elements.enabled.checked, expectedVersion: editing?.version,
    };
    const base = recommendationAdminEndpoint;
    const path = preview ? `${base}/preview` : editing ? `${base}/${encodeURIComponent(editing.rule_id)}` : base;
    buttons.forEach(button => { button.disabled = true; });
    reset.disabled = true;
    message.textContent = preview ? "Проверяем условия…" : "Сохраняем правило…";
    try {
      const result = await api(path, { method: editing && !preview ? "PUT" : "POST", body: JSON.stringify(values) });
      if (preview) message.textContent = `Сотрудников, которым сейчас подойдёт рекомендация: ${result.count}.`;
      else {
        await reload(result.id);
        message.textContent = `Сохранена версия ${result.version}.`;
      }
    } catch (error) { message.textContent = error.message; }
    finally {
      reset.disabled = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  });
  void reload().catch(error => { message.textContent = error.message; });
}
