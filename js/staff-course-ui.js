import { renderCertificateLink } from "./learning-certificates-ui.js";

const courseEscape = value => String(value ?? "").replace(/[&<>"']/g, ch =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const courseDate = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", day: "numeric", month: "long", year: "numeric" });
const courseLabels = { assigned: "Назначено", in_progress: "В процессе", completed: "Завершено", overdue: "Просрочено", cancelled: "Закрыто" };

function courseAction(label, action, attributes) {
  return { label, action, attributes };
}

function courseActionMarkup(action, primary = false) {
  const classes = primary ? "btn" : "small-btn";
  if (action.href) return `<a class="${classes}" href="${courseEscape(action.href)}" data-course-library target="_blank" rel="noopener noreferrer">${action.label}</a>`;
  return `<button class="${classes}" type="button" data-action="${action.action}"
    ${Object.entries(action.attributes).map(([key, value]) => `data-${key}="${courseEscape(value)}"`).join(" ")}>${action.label}</button>`;
}

function courseTestItem(test, assignmentId, enabled) {
  const actions = enabled && !test.completed && test.attemptsUsed < test.maxAttempts
    ? [courseAction("Начать тест", "staff-start-test", { "assignment-id": assignmentId, "test-id": test.id })] : [];
  return { title: test.title, done: test.completed, required: test.required, actions,
    meta: `Проходной балл ${test.passScore}% · попыток ${test.attemptsUsed} из ${test.maxAttempts}`,
    unavailable: enabled && !test.completed && !actions.length ? "Доступные попытки использованы" : "" };
}

function courseMaterialItem(material, assignmentId, enabled) {
  const available = enabled && material.scan_status === "clean";
  const open = courseAction("Открыть материал", "staff-open-material", { "assignment-id": assignmentId, "material-id": material.id });
  const complete = courseAction("Отметить изученным", "staff-complete-material", { "assignment-id": assignmentId, "material-id": material.id });
  if (material.scorm_standard) {
    const results = material.scormResults, scores = results.filter(result => result.score !== null);
    const applicable = material.scorm_skipped ? ` · пропущено по маршруту ${material.scorm_skipped}` : "";
    const aggregate=material.scormPackageResult;
    const resultText=aggregate ? ` · ${aggregate.countedAt ? "пакет зачтён" : aggregate.successStatus==="failed"
      ? "пакет не пройден" : "итог пока не зачтён"}${aggregate.score===null ? "" : ` · итог ${aggregate.score}%`}` :
      `${scores.length===1 ? ` · ${scores[0].score}%` : ""}${results.some(result=>result.failed&&!result.completed) ? " · есть непройденный блок" : ""}`;
    return { title:material.name, done:Boolean(material.completed), required:true,
      actions:available ? [courseAction(material.completed ? "Просмотреть SCORM" : "Открыть SCORM", "staff-open-scorm",
        {"assignment-id":assignmentId,"material-id":material.id})] : [],
      meta:`SCORM ${material.scorm_standard} · ${material.scorm_done} из ${material.scorm_parts} блоков${applicable}${resultText}`,
      unavailable:!available && enabled ? "Пакет ожидает проверки" : "" };
  }
  return { title: material.name, done: Boolean(material.completed), required: material.scan_status === "clean",
    actions: available ? material.opened && !material.completed ? [complete, open] : [open] : [],
    unavailable: !available && enabled ? "Материал ожидает проверки" : "" };
}

function courseRouteItem(step, data, enabled) {
  const id = data.assignment.id;
  const actions = [];
  let done = step.completed;
  let unavailable = "";
  let meta = ({ library: "Библиотека", material: "Материал", course: "Вложенный курс", assessment: "Тест" })[step.step_type];
  if (step.step_type === "assessment") {
    const test = data.assessments.find(item => item.id === step.target_id);
    if (test) {
      const item = courseTestItem(test, id, enabled);
      return { ...item, meta: `Тест · ${item.meta}`, required: Boolean(step.required) };
    }
  }
  if (data.assignment.status !== "cancelled" && (step.step_type === "library" || step.step_type === "material")) {
    const material = data.materials.find(item => item.id === step.target_id);
    if (step.step_type === "library") {
      const context = new URLSearchParams({ assignmentId: id, step: String(step.step_number) });
      const href = step.library_item_id==="demo-material" ? new URL("../demo/order-reference.html",import.meta.url).href :
        `/api/library/items/${encodeURIComponent(step.library_item_id)}/versions/${step.library_version}/open?${context}`;
      const studyLabel = step.opened || step.completed ? "Открыть материал снова" : data.assignment.repeatStudy ? "Изучить заново" : "Изучить материал";
      actions.push(step.studyFormat ? courseAction(studyLabel,"staff-open-cell-material",{"study-href":href})
        : { label: "Открыть материал", href });
    } else if (material?.scan_status === "clean") {
      if (material.scorm_standard) return { ...courseMaterialItem(material,id,true), required:Boolean(step.required), done };
      actions.push(courseAction("Открыть материал", "staff-open-material", { "assignment-id": id, "material-id": step.target_id }));
    } else unavailable = "Материал ожидает проверки";
    if (enabled && step.canCreditCell) {
      actions.unshift(courseAction("Зачесть изученное", "staff-credit-cell", { "assignment-id": id, step: step.first_step }));
    }
    if (enabled && actions.length && step.required && step.opened && !step.completed) {
      if (step.studyFormat) meta += " · Готово к зачёту";
      actions.unshift(courseAction(step.studyFormat ? "Зачесть материал" : "Отметить изученным", "staff-complete-step", { "assignment-id": id, step: step.step_number }));
    }
  } else if (step.childAssignmentId && data.assignment.status !== "cancelled") {
    actions.push(courseAction("Открыть курс", "staff-open-assignment", { id: step.childAssignmentId }));
    if (step.completed && step.required && !step.confirmed && enabled) {
      done = false;
      meta += " · курс пройден";
      actions.unshift(courseAction("Завершить шаг", "staff-complete-step", { "assignment-id": id, step: step.step_number }));
    }
  }
  if (step.cellStudyCredited) meta += " · Зачтено из другого маршрута";
  return { title: step.title, done, required: Boolean(step.required), actions, unavailable, meta };
}

function courseSection(title, items, next) {
  if (!items.length) return "";
  return `<section class="card course-page-section"><h2>${title}</h2><ol>
    ${items.map(item => `<li>
      <div><strong>${courseEscape(item.title)}</strong>
        <div class="course-page-meta">${item.meta ? courseEscape(item.meta) + " · " : ""}${item.done ? "Пройдено" : item.required ? "Обязательно" : "Дополнительно"}${item === next ? " · Следующий шаг" : ""}</div>
        ${item.unavailable ? `<small class="course-page-meta">${courseEscape(item.unavailable)}</small>` : ""}
      </div>
      ${item.actions.length ? `<div class="course-page-actions">${item.actions.map(action => courseActionMarkup(action)).join("")}</div>` : ""}
    </li>`).join("")}</ol></section>`;
}

export function renderStaffCourse(data, returnView) {
  const { assignment, steps, assessments, materials } = data;
  const id = assignment.id;
  const cancelled = assignment.status === "cancelled";
  const active = !cancelled && assignment.status !== "completed";
  const routeItems = steps.map(step => courseRouteItem(step, data, active));
  const routedMaterials = new Set(steps.filter(step => step.step_type === "material").map(step => step.target_id));
  const materialItems = materials.filter(material => !routedMaterials.has(material.id)).map(material => {
    const item = courseMaterialItem(material, id, !cancelled);
    return active && assignment.courseType !== "route" ? item : { ...item, required: false,
      actions: item.actions.filter(action => action.action !== "staff-complete-material") };
  });
  const routedTests = new Set(steps.filter(step => step.step_type === "assessment").map(step => step.target_id));
  const testItems = assessments.filter(test => !routedTests.has(test.id)).map(test => courseTestItem(test, id, active));
  const items = [...routeItems, ...materialItems, ...testItems];
  const next = active ? items.find(item => item.required && !item.done) || items.find(item => !item.done && item.actions.length) : null;
  const attempts = assessments.flatMap(test => test.attempts.map(attempt => ({ title: test.title, ...attempt })));
  const due = assignment.dueAt ? new Date(assignment.dueAt) : null;
  const late = active && (assignment.status === "overdue" || (due && due.getTime() < Date.now()));
  const progress = Math.max(0, Math.min(100, Number(data.progress) || 0));
  const backLabels = {home:"На главную",library:"В библиотеку",learning:"Моё обучение"};
  const backView = Object.hasOwn(backLabels,returnView) ? returnView : "learning";
  const back = assignment.parentAssignmentId
    ? courseActionMarkup(courseAction("← К маршруту", "staff-course-parent", { id: assignment.parentAssignmentId }))
    : `<button class="small-btn" type="button" data-view="${backView}">← ${backLabels[backView]}</button>`;
  return `<div class="course-page-back">${back}</div>
    <section class="card course-page-overview" aria-labelledby="staff-course-title">
      <div class="course-page-meta"><span class="status ${late ? "warn" : assignment.status === "completed" ? "ok" : ""}">${late ? "Просрочено" : courseLabels[assignment.status] || "—"}</span> · Версия ${assignment.courseVersion}</div>
      <h1 id="staff-course-title" tabindex="-1">${courseEscape(assignment.title)}</h1>
      ${assignment.description ? `<p class="course-page-description">${courseEscape(assignment.description)}</p>` : ""}
      <p class="course-page-meta">${assignment.selfStarted ? "Самостоятельное обучение" : due && Number.isFinite(+due) ? `Срок: ${courseDate.format(due)}` : "Без срока"} · Выполнено ${progress}%</p>
      ${active && assignment.repeatStudy ? '<p class="hint">Это повторное обучение. Пройдите материалы заново, чтобы зачесть их в этом назначении.</p>' : ""}
      <progress value="${progress}" max="100" aria-label="Прогресс курса"></progress>
      ${assignment.certificateSerial ? `<div class="certificate-controls">${renderCertificateLink(assignment.certificateSerial)}</div>` : ""}
      ${next ? `<div class="course-page-next"><div><small>Следующий шаг</small><strong>${courseEscape(next.title)}</strong>
        ${next.unavailable ? `<span>${courseEscape(next.unavailable)}</span>` : ""}</div>${next.actions[0] ? courseActionMarkup(next.actions[0], true) : ""}</div>` : ""}
    </section>
    ${courseSection("Шаги маршрута", routeItems, next)}
    ${courseSection("Материалы", materialItems, next)}
    ${courseSection("Тесты", testItems, next)}
    ${attempts.length ? `<section class="card course-page-section"><h2>История попыток</h2><ol>
      ${attempts.map(row => `<li><div><strong>${courseEscape(row.title)}</strong><div class="course-page-meta">Попытка №${row.attempt_number} · ${row.score_percent}% · ${({ passed: "Сдан", failed: "Не сдан", voided: "Исключена" })[row.status] || "—"}</div></div>
        ${courseActionMarkup(courseAction("Посмотреть результат", "staff-view-attempt", { id: row.id }))}</li>`).join("")}
      </ol></section>` : ""}`;
}

export function renderStaffMobileNavigation(view, { reports, admin, motivation }, icon) {
  const entry = (id, label) => `<button type="button" data-view="${id}" ${view === id || (id === "learning" && view === "course") ? 'aria-current="page"' : ""}>
    ${icon(id)}<span>${label}</span></button>`;
  const more = [entry("tasks", "Задания"), reports && entry("reports", "Отчёты"),
    admin && entry("admin", "Управление")].filter(Boolean).join("");
  const moreActive = ["tasks", "reports", "admin"].includes(view);
  return `<nav class="staff-mobile-nav" aria-label="Быстрые переходы" data-mobile-items="${motivation ? 5 : 4}">
    <span class="staff-mobile-nav-indicator" aria-hidden="true" hidden></span>
    ${entry("home", "Главная")}${entry("learning", "Обучение")}${entry("library", "Библиотека")}
    ${motivation ? entry("motivation", "Мотивация") : ""}
    <details class="staff-mobile-more"><summary ${moreActive ? 'class="mobile-more-current"' : ""}>${icon("more")}<span>Ещё</span></summary>
      <div>${more}</div></details></nav>`;
}
