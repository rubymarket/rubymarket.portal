import { practicalTaskStates } from "./practical-tasks-ui.js";
import { attachWeeklyLaunchQueue } from "./learning-weekly-launch-ui.js";
import { readQuestionResponse, renderQuestionResponse } from "./question-response-ui.js";
import { updateList } from "./list-motion.js";

const labels = { main:"Основная тема", review:"Повторение", quarterly:"Квартальный контроль" };
const management = "/api/learning/manage/weekly";
const weekLabel = pack => `${pack.localStart.split("-").reverse().join(".")} — ${pack.localThrough.split("-").reverse().join(".")}`;
const weeklyDeadline = new Intl.DateTimeFormat("ru-RU",{ timeZone:"Asia/Almaty",dateStyle:"short" });
const extendedDeadline = pack => pack.effectiveUntil>pack.until
  ? `<p>Срок продлён до ${weeklyDeadline.format(new Date(Date.parse(pack.effectiveUntil)-1))} включительно.</p>` : "";
const submit = (api,url,body) => api(url,{ method:"POST",body:JSON.stringify(body) });
const reviewTitle = kind => kind==="quarterly" ? "Квартальный контроль" : "Интервальная проверка";
const mainReasons = {unseen:"Новая для сотрудника тема",repeat_due:"Пришёл срок повторения",
  gap_repeat:"Повторение по результатам проверок",mass_launch:"Массовый запуск темы"};
const reviewReasons = { no_study:"пока нет изученных целей для этой проверки", not_due:"по изученным целям сейчас нет планового повторения",
  due_goals:"мало целей со сроком повторения", question_bank:"недостаточно доступных вопросов в банке", weekly_limit:"лимит времени недели" };
const reviewReasonText = explanation => explanation?.reasons.map(reason=>reviewReasons[reason]).filter(Boolean).join(", ");

function omittedReview(explanation, legacyReason) {
  const why = reviewReasonText(explanation);
  if (why) return `<p>${explanation.kind === "quarterly" ? "Квартальный контроль не назначен" : "Интервальная проверка не назначена"} · ${why}.</p>`;
  return ({time:"<p>Квартальный контроль не вместился в лимит недели.</p>",
    bank:"<p>Пока нет подходящих вопросов для квартального контроля.</p>"})[legacyReason] || "";
}

function scheduledNote(pack) {
  const reason = pack.selectionReason;
  if (!reason) return "";
  if (reason.kind === "interval_only" || reason.kind === "quarterly_only") {
    const note = pack.pendingMain ? "Предыдущая основная тема доступна для завершения." : "На эту неделю основная тема не назначена.";
    return `<p>${note}</p>`;
  }
  const type = mainReasons[reason.kind] || mainReasons.unseen;
  const limit = reason.questionCount < 5 ? ` · В проверке доступно ${reason.questionCount} из 5 вопросов` : "";
  return `<p>${type} · около ${reason.totalMinutes} мин.${limit}</p>`;
}

function reviewNote(review, explanation) {
  const size = review.questionCount;
  const target = explanation?.target ?? (review.kind==="quarterly" ? 30 : 5);
  if (size >= target) return `Вопросов: ${size}`;
  const why = reviewReasonText(explanation);
  if (why) return `Вопросов: ${size} из ${target} · ${why}`;
  const limit = review.questionLimit;
  const reasons = [];
  if (limit && limit<target) reasons.push(`лимит времени · ${limit}`);
  if (!limit || size<Math.min(limit,target)) reasons.push("банк изученных тем");
  return `Вопросов: ${size} из ${target}${reasons.length ? " · "+reasons.join(", ") : ""}`;
}

export async function openWeeklyReview(host,button,api,escape,{onCompleted,refreshAfterClose,onStale,focusFallback}={}) {
  if (host.querySelector(".weekly-review-dialog[open]")) return;
  const path = `/api/learning/weekly/reviews/${encodeURIComponent(button.dataset.weeklyReview)}`;
  const dialog = document.createElement("dialog");
  dialog.className = "weekly-review-dialog";
  const title = reviewTitle(button.dataset.reviewKind);
  dialog.setAttribute("aria-label",title);
  dialog.innerHTML = `<h2>${title}</h2><p role="status">Загружаем вопросы…</p><div data-review-body></div><form method="dialog"><button class="small-btn">Закрыть</button></form>`;
  host.append(dialog);
  let changed = false;
  const moveFocusFromClosedReview = () => {
    if (!dialog.open && host.isConnected && document.activeElement?.dataset.weeklyReview===button.dataset.weeklyReview) {
      focusFallback?.()?.focus({preventScroll:true});
    }
  };
  const refreshStale = () => {
    if (!onStale) return;
    changed = true;
    moveFocusFromClosedReview();
    onStale();
  };
  dialog.addEventListener("close",async ()=>{
    dialog.remove();
    if (changed && host.isConnected) await refreshAfterClose?.();
    const updated = [...host.querySelectorAll("[data-weekly-review]")].find(trigger=>trigger.dataset.weeklyReview===button.dataset.weeklyReview);
    const origin = button.isConnected ? button : updated;
    const target = changed && focusFallback ? focusFallback() : origin || focusFallback?.();
    target?.focus({preventScroll:true});
  },{once:true});
  dialog.showModal();
  const body = dialog.querySelector("[data-review-body]");
  const status = dialog.querySelector("[role=status]");
  const render = data => {
    if (data.completed) {
      status.textContent = `Верных ответов: ${data.questions.filter(question=>question.correct).length} из ${data.questions.length}.`;
      body.innerHTML = `<ol class="service-items">${data.questions.map(question=>`<li><div><strong>${escape(question.prompt)}</strong>
        <small>${question.correct ? "Верно" : "Требует закрепления"}</small>
        ${question.explanation ? `<p>${escape(question.explanation)}</p>` : ""}
        ${question.material ? `<a class="text-link" href="${escape(question.material.href)}" target="_blank" rel="noopener noreferrer">Открыть «${escape(question.material.title)}» · версия ${escape(question.material.version)}</a>` : ""}
        </div></li>`).join("")}</ol>`;
      return;
    }
    status.textContent = "";
    body.innerHTML = `<form data-weekly-answers>${data.questions.map(question=>`<fieldset data-question-type="${escape(question.type)}">
      <legend>${question.position}. ${escape(question.prompt)}</legend>
      ${renderQuestionResponse(question,`q${question.position}`,escape,true)}</fieldset>`).join("")}
      <button class="btn">Отправить ответы</button></form>`;
    body.querySelector("form").addEventListener("submit",async event=>{
      event.preventDefault();
      const form = event.target;
      const answers = Array.from(form.querySelectorAll("[data-question-type]"), field => readQuestionResponse(field,field.dataset.questionType));
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        const saved = await submit(api,path,{answers});
        changed = true;
        onCompleted?.();
        if (dialog.open) render(saved);
        else if (host.isConnected) {
          moveFocusFromClosedReview();
          await refreshAfterClose?.();
        }
      } catch (error) {
        status.textContent = error.message;
        if (error.status===404 || error.status===409) refreshStale();
      }
      finally { button.disabled = false; }
    });
  };
  try {
    const data = await api(path);
    if (dialog.open) render(data);
    if (data.completed) refreshStale();
  } catch (error) {
    status.textContent = error.message;
    if (error.status===404 || error.status===409) refreshStale();
  }
}

function renderWeeklyContents({blocks,review,practice,selectionReason},escape,closed=false) {
  return `${review ? "" : omittedReview(selectionReason?.reviewExplanation,selectionReason?.quarterlyUnavailable)}
    <ul class="service-items">${blocks.map(block=>`<li><div><strong>${labels[block.kind]} · ${escape(block.title)}</strong>
    <small>${block.exclusionReason ? "Исключено из пакета" : ({ completed:"Завершено", cancelled:"Закрыто" })[block.status] || "К выполнению"}</small></div>
    ${block.exclusionReason || block.status === "cancelled" ? "" : `<button type="button" class="small-btn"
      data-action="staff-open-assignment" data-id="${escape(block.assignmentId)}">Открыть</button>`}</li>`).join("")}
    ${review ? `<li><div><strong>${reviewTitle(review.kind)}</strong><small>${review.excludedAt ? "Исключено из пакета" :
      closed && !review.submittedAt ? "Срок истёк, ответы не отправлены" : reviewNote(review,selectionReason?.reviewExplanation)}</small></div>
      ${review.excludedAt || closed && !review.submittedAt ? "" : `<button type="button" class="small-btn" data-weekly-review="${escape(review.id)}"
        data-review-kind="${escape(review.kind)}">${review.submittedAt ? "Результат" : "Начать"}</button>`}</li>` : ""}
    ${practice ? `<li><div><strong>Практический кейс · ${escape(practice.title)}</strong>
      <small>${practice.exclusionReason ? "Исключён из пакета" : `${practicalTaskStates[practice.status]} · около ${practice.minutes} мин.`}</small></div>
      ${practice.exclusionReason ? "" : `<button type="button" class="small-btn" data-view="tasks" data-dashboard-task="${escape(practice.id)}">Открыть кейс</button>`}</li>` : ""}</ul>`;
}

function attachWeeklyHistory(host,api,escape,reviewOptions) {
  const history = host.querySelector("[data-weekly-history]");
  const results = history.querySelector("[data-history-results]");
  const list = results.parentElement;
  const status = history.querySelector("[role=status]");
  const more = history.querySelector("[data-history-more]");
  let before = null;
  let started = false;

  async function load(moveFocus = false) {
    if (more.disabled) return;
    more.disabled = true;
    status.textContent = "Загружаем историю…";
    try {
      const params = before ? `?${new URLSearchParams({before})}` : "";
      const data = await api(`/api/learning/weekly/history${params}`);
      if (!history.isConnected) return;
      const previousCount = results.children.length;
      const markup = data.packages.map(pack=>`<details>
        <summary><strong>${weekLabel(pack)}</strong>
          <span>${pack.total ? `Выполнено ${pack.completed} из ${pack.total}` : "Нет активных блоков"}</span>
          <small>${pack.required ? `В срок ${pack.onTime} из ${pack.required} обязательных` : "Без обязательных блоков"}</small></summary>
        ${pack.countedInDiscipline ? "<p>Учтено в текущем индексе дисциплины.</p>" : ""}
        ${extendedDeadline(pack)}${renderWeeklyContents(pack,escape,true)}</details>`).join("");
      updateList(list,()=>{
        results.insertAdjacentHTML("beforeend",markup);
        before = data.nextBefore;
        more.hidden = !before;
        more.textContent = "Показать ещё";
        status.textContent = results.children.length ? "" : "Прошлых пакетов пока нет.";
      },history.open);
      if (moveFocus) results.children[previousCount]?.querySelector("summary")?.focus();
    } catch (error) {
      if (!history.isConnected) return;
      status.textContent = error.message;
      more.textContent = "Повторить";
      more.hidden = false;
    } finally { more.disabled = false; }
  }

  history.addEventListener("toggle",()=>{
    if (history.open && !started) {
      started = true;
      void load();
    }
  });
  history.addEventListener("click",event=>{
    const review = event.target.closest("[data-weekly-review]");
    if (review) void openWeeklyReview(host,review,api,escape,reviewOptions);
  });
  more.addEventListener("click",()=>void load(true));
}

export async function attachWeeklyLearning(host,api,escape,onCompleted=()=>{}, { packageId, focus = true } = {}) {
  try {
    const params = packageId ? `?${new URLSearchParams({packageId})}` : "";
    const { week,discipline,requestedPackage } = await api(`/api/learning/weekly${params}`);
    if (!host.isConnected) return;
    const value = discipline.value === null ? "Нет данных" : `${discipline.value.toLocaleString("ru-RU")}%`;
    const pending = week.pendingMain;
    const carried = week.carried || [];
    const empty = week.paused ? "На этой неделе действует учебная пауза." : week.hasCarried ? "Доступны задания с продлённым сроком."
      : pending ? "Завершите предыдущую основную тему." : "На эту неделю активных блоков нет.";
    const shown = new Set(carried.flatMap(pack=>pack.blocks.map(block=>block.assignmentId)));
    const heading = pack => pack.id === packageId && packageId ? " data-weekly-target" : "";
    host.innerHTML = `<h2 tabindex="-1"${heading(week)}>Текущая неделя</h2><p>${weekLabel(week)} · Индекс дисциплины: ${value}</p>
      ${week.total ? `<p>Выполнено: ${week.completed} из ${week.total}</p>` : `<p>${empty}</p>`}
      ${scheduledNote(week)}${extendedDeadline(week)}${renderWeeklyContents(week,escape)}
      ${pending && !shown.has(pending.assignmentId) ? `<button type="button" class="small-btn" data-action="staff-open-assignment"
        data-id="${escape(pending.assignmentId)}">Продолжить: ${escape(pending.title)}</button>` : ""}
      ${carried.map(pack=>`<section><h3 tabindex="-1"${heading(pack)}>Пакет за ${weekLabel(pack)}</h3>${extendedDeadline(pack)}${renderWeeklyContents(pack,escape)}</section>`).join("")}
      ${requestedPackage ? `<section><h3 tabindex="-1"${heading(requestedPackage)}>Пакет за ${weekLabel(requestedPackage)}</h3>
        ${requestedPackage.closed ? "<p>Срок пакета истёк.</p>" : ""}${extendedDeadline(requestedPackage)}
        ${renderWeeklyContents(requestedPackage,escape,requestedPackage.closed)}</section>` : ""}
      ${requestedPackage === null ? '<p role="status">Учебный пакет недоступен.</p>' : ""}
      <details class="weekly-history" data-weekly-history><summary>История недельных пакетов</summary>
        <div class="staff-animated-list"><div data-history-results></div><p role="status"></p>
        <button type="button" class="small-btn" data-history-more hidden>Показать ещё</button></div></details>`;
    const reviewOptions = {onCompleted,refreshAfterClose:()=>attachWeeklyLearning(host,api,escape,onCompleted,{ packageId, focus:false })};
    for (const trigger of host.querySelectorAll("[data-weekly-review]")) {
      trigger.addEventListener("click",()=>void openWeeklyReview(host,trigger,api,escape,reviewOptions));
    }
    attachWeeklyHistory(host,api,escape,reviewOptions);
    if (focus) host.querySelector("[data-weekly-target]")?.focus();
  } catch (error) {
    if (host.isConnected) {
      host.innerHTML = '<h2 tabindex="-1">Текущая неделя</h2><p role="status"></p>';
      host.querySelector("[role=status]").textContent = error.message;
    }
  }
}

export const renderWeeklyManagement = () => '<div data-weekly-schedule hidden></div><div data-weekly-launches hidden></div><section class="card settings-card" data-weekly-management><p role="status">Загружаем…</p></section>';

function renderSchedulePreview(data,escape) {
  const states = {
    disabled:"Публикация по расписанию выключена. Чтобы проверить подбор, отметьте её в форме расписания.",
    inactive:"Сотрудник сейчас не в активном списке.",outside:"Сотрудник вне выбранного подразделения.",
    pause:"На эту неделю запланирована учебная пауза.",absence:"На эту неделю у сотрудника согласованное отсутствие.",
    no_routes:"Обычный подбор выключен. Для сотрудника на эту неделю нет массового запуска или квартального контроля.",
    carried:"Сотрудник ещё может завершить проверку или кейс из продлённого пакета.",
    debt:"Сотруднику нужно завершить предыдущую основную тему.",
    no_content:"Пакет на эту неделю не сформирован.",
    published:`Пакет уже опубликован. Выполнено ${data.completed} из ${data.total} блоков.`,
  };
  const {main,review,practice,reviewExplanation} = data;
  const reviewDetails = review ? `<strong>${reviewTitle(review.kind)}</strong> · ${escape(reviewNote({kind:review.kind,
    questionCount:review.questions,questionLimit:review.limit},reviewExplanation))}` : "";
  const missing = review ? "" : omittedReview(reviewExplanation,data.quarterlyUnavailable);
  if (data.state !== "planned") return `<p><strong>${weekLabel(data.week)}</strong> · ${escape(states[data.state])}</p>
    ${reviewDetails ? `<p>${reviewDetails}</p>` : missing}`;
  const time = new Intl.DateTimeFormat("ru-RU",{timeZone:"Asia/Almaty",timeStyle:"short"}).format(new Date(data.startsAt));
  return `<p><strong>${weekLabel(data.week)}</strong> · запуск в ${escape(time)} по Алматы</p>
    <ul class="service-items">
      ${main ? `<li><strong>Основная тема</strong> · ${escape(main.title)} · версия ${main.version} · вопросов ${main.questions} · ${main.minutes} мин.<br>${escape(mainReasons[data.reason])}</li>` : ""}
      ${reviewDetails ? `<li>${reviewDetails}</li>` : ""}
      ${practice ? `<li><strong>Практический кейс</strong> · ${escape(practice.title)} · редакция ${practice.revision} · ${practice.minutes} мин.</li>` : ""}
    </ul><p>Нагрузка по расчёту — ${data.totalMinutes} из ${data.minutes} мин.</p>
    ${data.previousMainPending ? `<p>Предыдущая основная тема остаётся доступной для завершения.</p>` : ""}${missing}`;
}

async function attachWeeklySchedule(host,api,escape) {
  const path = management+"/schedule";
  let data;
  try { data = await api(path); }
  catch (error) {
    if (error.status !== 403 && host.isConnected) {
      host.hidden = false;
      host.textContent = error.message;
    }
    return;
  }
  if (!host.isConnected) return;
  let current = data.schedule;
  const pauseRow = (range={}) => `<li data-weekly-pause class="form-grid">
    <label class="form-field"><span>Начало паузы</span><input type="date" class="field" name="from" value="${escape(range.from || "")}" required></label>
    <label class="form-field"><span>Окончание паузы</span><input type="date" class="field" name="to" value="${escape(range.to || "")}" required></label>
    <button type="button" class="small-btn" data-remove-weekly-pause>Убрать период</button></li>`;
  const quarterRow = (date="") => `<li data-quarterly-week class="form-grid">
    <label class="form-field"><span>Понедельник контрольной недели</span><input type="date" class="field" name="quarterlyWeek" value="${escape(date)}" required></label>
    <button type="button" class="small-btn" data-remove-quarterly-week>Убрать неделю</button></li>`;
  const employees = data.employees || [];
  const absenceRow = (range={}) => `<li class="form-grid" data-weekly-absence>
    <label class="form-field"><span>Сотрудник</span><select class="select" name="employeeId" required>
      <option value="">Выберите сотрудника</option>
      ${employees.map(employee=>`<option value="${escape(employee.id)}" ${employee.id===range.employeeId ? "selected" : ""}>${escape(employee.name)}</option>`).join("")}
      ${range.employeeId && !employees.some(employee=>employee.id===range.employeeId) ? `<option selected value="${escape(range.employeeId)}">Архивная запись</option>` : ""}
    </select></label>
    <label class="form-field"><span>Начало отсутствия</span><input type="date" class="field" name="from" value="${escape(range.from || "")}" required></label>
    <label class="form-field"><span>Окончание отсутствия</span><input type="date" class="field" name="to" value="${escape(range.to || "")}" required></label>
    <button type="button" class="small-btn" data-remove-weekly-absence>Убрать период</button></li>`;
  const routeIds = new Set(data.routes.map(route=>route.id));
  const unavailable = current.courses.filter(id=>!routeIds.has(id));
  host.hidden = false;
  host.innerHTML = `<details class="card settings-card weekly-schedule-panel"><summary>Расписание недельных пакетов</summary>
    <form><div class="form-grid">
      <label class="form-field"><span>Время запуска в понедельник по Алматы</span><input type="time" class="field" name="startTime" value="${escape(current.startTime)}" required></label>
      <label class="form-field"><span>Недельный лимит в минутах</span><input type="number" class="field" name="maxMinutes" min="1" max="480" value="${current.maxMinutes}" required></label>
      <label class="form-field"><span>Подразделение и его филиалы</span><select class="select" name="orgUnitId"><option value="">Вся компания</option>
        ${data.units.map(unit=>`<option value="${escape(unit.id)}" ${unit.id===current.orgUnitId ? "selected" : ""}>${escape(unit.name)}</option>`).join("")}
        ${current.orgUnitId && !data.units.some(unit=>unit.id===current.orgUnitId) ? `<option value="${escape(current.orgUnitId)}" selected>Подразделение отключено</option>` : ""}</select></label>
      <label class="staff-route-required"><input type="checkbox" name="enabled" ${current.enabled ? "checked" : ""}> Публиковать пакеты по расписанию</label>
    </div><fieldset><legend>Маршруты для подбора</legend>
      <p>Добавьте в каждый маршрут одну актуальную учебную ячейку и обязательную проверку по её целям. При включённом подборе интервальная проверка может выйти отдельным пакетом. Пустой список маршрутов включает массовые запуски и контрольные недели из календаря.</p>
      ${data.routes.map(route=>`<label class="staff-route-required"><input type="checkbox" name="course" value="${escape(route.id)}"
        ${current.courses.includes(route.id) ? "checked" : ""}> ${escape(route.title)} · около ${route.studyMinutes+route.questionCount} мин.</label>`).join("")}
    ${unavailable.length ? `<p>Ранее выбранных маршрутов, требующих обновления: ${unavailable.length}.</p>` : ""}
    </fieldset><fieldset><legend>Адресное полное повторение</legend>
      <label class="staff-route-required"><input type="checkbox" name="gapRepeatsEnabled" ${current.gapRepeatsEnabled ? "checked" : ""}> Назначать повторение при устойчивом пробеле</label>
      <p class="hint">Учитываются последовательные ошибки по одной цели с интервалом от недели после последнего изучения темы. Активная неделя содержит хотя бы один действующий обязательный блок.</p>
      <div class="form-grid">
        <label class="form-field"><span>Минимум недель после изучения темы</span><input class="field" type="number" name="gapRepeatMinWeeks" min="1" max="52" value="${escape(current.gapRepeatMinWeeks)}" required></label>
        <label class="form-field"><span>Интервал между повторами, активных недель</span><input class="field" type="number" name="gapRepeatActiveWeeks" min="1" max="52" value="${escape(current.gapRepeatActiveWeeks)}" required></label>
      </div>
    </fieldset><fieldset><legend>Напоминание о сроке</legend>
      <label class="form-field"><span>За сколько часов до срока</span>
        <input class="field" type="number" name="reminderHours" min="0" max="168" value="${escape(current.reminderHours)}" required>
      </label>
      <p class="hint">Ноль отключает напоминание. Например, 24 — за сутки. Уведомление появляется в портале, если остались обязательные материалы или проверки.</p>
      <label class="form-field"><span>Через сколько часов после срока сообщить руководителю</span>
        <input class="field" type="number" name="escalationHours" min="0" max="168" value="${escape(current.escalationHours)}" required>
      </label>
      <p class="hint">Ноль отключает оповещения руководителей. Ближайший руководитель по оргструктуре получит уведомление в портале, если в пакете осталось обязательное обучение.</p>
    </fieldset><fieldset><legend>Учебные паузы</legend>
      <p>Публикация пропускает затронутые недели, а открытые сроки продлеваются на время паузы.</p>
      <ul class="service-items" data-weekly-pauses>${current.pauses.map(pauseRow).join("")}</ul>
      <button type="button" class="small-btn" data-add-weekly-pause>Добавить период</button>
    </fieldset><fieldset><legend>Согласованные отсутствия</legend>
      <ul class="service-items" data-weekly-absences>${(current.absences || []).map(absenceRow).join("")}</ul>
      <button type="button" class="small-btn" data-add-weekly-absence>Добавить отсутствие</button>
    </fieldset><fieldset><legend>Квартальный контроль</legend>
      <p>В выбранные недели планировщик подбирает до 30 вопросов из изученных тем.</p>
      <label class="form-field"><span>Лимит контрольной недели в минутах</span><input type="number" class="field" name="quarterlyMaxMinutes" min="1" max="480" value="${current.quarterlyMaxMinutes}" required></label>
      <ul class="service-items" data-quarterly-weeks>${current.quarterlyWeeks.map(quarterRow).join("")}</ul>
      <button type="button" class="small-btn" data-add-quarterly-week>Добавить неделю</button>
    </fieldset><button type="submit" class="btn">Сохранить расписание</button>
    <p role="status"></p></form>
    <form data-weekly-plan-preview><fieldset><legend>Предпросмотр пакета</legend>
      <p>Расчёт использует текущие учебные данные и настройки из формы выше. Он не сохраняет расписание и не создаёт назначений.</p>
      <div class="form-grid"><label class="form-field"><span>Сотрудник для предпросмотра</span><select class="select" name="employeeId" required>
        <option value="">Выберите сотрудника</option>${employees.map(employee=>`<option value="${escape(employee.id)}">${escape(employee.name)}</option>`).join("")}</select></label>
        <label class="form-field"><span>Понедельник для предпросмотра</span><input type="date" class="field" name="week" min="${escape(data.week)}" value="${escape(data.week)}" required></label></div>
      <button type="submit" class="small-btn">Рассчитать пакет</button>
      <div role="status" data-plan-result></div></fieldset></form></details>`;
  const form = host.querySelector("form");
  const pauseList = form.querySelector("[data-weekly-pauses]");
  const quarterList = form.querySelector("[data-quarterly-weeks]");
  const absenceList = form.querySelector("[data-weekly-absences]");
  const status = form.querySelector("[role=status]");
  const previewForm = host.querySelector("[data-weekly-plan-preview]");
  const previewResult = previewForm.querySelector("[data-plan-result]");
  let previewRevision = 0;
  function clearPreview() {
    previewRevision++;
    previewResult.replaceChildren();
  }
  form.addEventListener("input",clearPreview);
  previewForm.addEventListener("input",clearPreview);
  form.addEventListener("click",event=>{
    if (event.target.closest('button[type="button"]')) clearPreview();
    if (event.target.closest("[data-add-weekly-pause]") && pauseList.children.length < 24) {
      pauseList.insertAdjacentHTML("beforeend",pauseRow());
      pauseList.lastElementChild.querySelector("input").focus();
    }
    if (event.target.closest("[data-remove-weekly-pause]")) event.target.closest("[data-weekly-pause]").remove();
    if (event.target.closest("[data-add-quarterly-week]") && quarterList.children.length < 24) {
      quarterList.insertAdjacentHTML("beforeend",quarterRow());
      quarterList.lastElementChild.querySelector("input").focus();
    }
    if (event.target.closest("[data-remove-quarterly-week]")) event.target.closest("[data-quarterly-week]").remove();
    if (event.target.closest("[data-add-weekly-absence]") && absenceList.children.length < 100) {
      absenceList.insertAdjacentHTML("beforeend",absenceRow());
      absenceList.lastElementChild.querySelector("select").focus();
    }
    if (event.target.closest("[data-remove-weekly-absence]")) event.target.closest("[data-weekly-absence]").remove();
  });
  function draftSchedule() {
    const values = new FormData(form);
    return {
      revision:current.revision,enabled:values.has("enabled"),startTime:values.get("startTime"),
      maxMinutes:Number(values.get("maxMinutes")),orgUnitId:values.get("orgUnitId") || null,
      gapRepeatsEnabled:values.has("gapRepeatsEnabled"),gapRepeatMinWeeks:Number(values.get("gapRepeatMinWeeks")),
      gapRepeatActiveWeeks:Number(values.get("gapRepeatActiveWeeks")),reminderHours:Number(values.get("reminderHours")),
      escalationHours:Number(values.get("escalationHours")),
      quarterlyMaxMinutes:Number(values.get("quarterlyMaxMinutes")),quarterlyWeeks:values.getAll("quarterlyWeek"),
      courses:values.getAll("course"),
      pauses:[...pauseList.children].map(row=>({from:row.querySelector('[name="from"]').value,to:row.querySelector('[name="to"]').value})),
      absences:[...absenceList.children].map(row=>({employeeId:row.querySelector('[name="employeeId"]').value,
        from:row.querySelector('[name="from"]').value,to:row.querySelector('[name="to"]').value})),
    };
  }
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const button = event.submitter;
    if (button) button.disabled = true;
    try {
      ({ schedule:current } = await api(path,{ method:"PUT",body:JSON.stringify(draftSchedule()) }));
      clearPreview();
      status.textContent = current.enabled ? "Расписание включено." : "Расписание выключено.";
    } catch (error) { status.textContent = error.message; }
    finally { if (button) button.disabled = false; }
  });
  previewForm.addEventListener("submit",async event=>{
    event.preventDefault();
    if (!form.reportValidity()) return;
    const values = new FormData(previewForm);
    const button = previewForm.querySelector('button[type="submit"]');
    const revision = ++previewRevision;
    button.disabled = true;
    previewResult.textContent = "Рассчитываем пакет…";
    try {
      const data = await submit(api,path+"/preview",{schedule:draftSchedule(),employeeId:values.get("employeeId"),week:values.get("week")});
      if (revision===previewRevision) previewResult.innerHTML = renderSchedulePreview(data,escape);
    } catch (error) { if (revision===previewRevision) previewResult.textContent = error.message; }
    finally { button.disabled = false; }
  });
}

export async function attachWeeklyManagement(host,api,escape) {
  void attachWeeklySchedule(host.querySelector("[data-weekly-schedule]"),api,escape);
  void attachWeeklyLaunchQueue(host.querySelector("[data-weekly-launches]"),api,escape);
  const panel = host.querySelector("[data-weekly-management]");
  let options, pack;
  try {
    const [{ week,routes },{ employees }] = await Promise.all([api(management+"/options"),api("/api/learning/people")]);
    if (!panel.isConnected) return;
    options = { week,routes,employees };
  } catch (error) {
    if (panel.isConnected) panel.querySelector("[role=status]").textContent = error.message;
    return;
  }
  const routeOptions = options.routes.map(route=>`<option value="${escape(route.id)}">${escape(route.title)} · v${route.version}</option>`).join("");
  panel.innerHTML = `<form data-weekly-form><div class="form-grid">
    <label class="form-field"><span>Сотрудник</span><select class="select" name="employeeId" required>
      <option value="">Выберите сотрудника</option>${options.employees.map(person=>`<option value="${escape(person.id)}">${escape(person.full_name)}${person.position_title ? " · "+escape(person.position_title) : ""}</option>`).join("")}</select></label>
    <label class="form-field"><span>Понедельник учебной недели</span><input type="date" class="field" name="week" value="${options.week.localStart}" max="${options.week.localStart}" required></label>
  </div><div data-weekly-editor><div class="form-grid">
    <label class="form-field"><span>Основная тема</span><select class="select" name="main" required><option value="">Выберите маршрут</option>${routeOptions}</select></label>
    <label class="form-field"><span>Маршрут проверки</span><select class="select" name="review"><option value="">Без проверки</option>${routeOptions}</select></label>
    <label class="form-field"><span>Тип проверки</span><select class="select" name="kind"><option value="review">Повторение</option><option value="quarterly">Квартальный контроль</option></select></label>
    <label class="staff-route-required"><input type="checkbox" name="reviewRequired" checked> Обязательная проверка</label>
  </div><button type="submit" class="btn" disabled>Опубликовать пакет</button></div></form>
  <p role="status" data-weekly-status></p><div data-weekly-package></div>`;
  const form = panel.querySelector("form");
  const status = panel.querySelector("[data-weekly-status]");
  const published = panel.querySelector("[data-weekly-package]");
  const editor = panel.querySelector("[data-weekly-editor]");
  const publish = form.querySelector('[type="submit"]');
  let request = 0;
  const exclusion = (id,kind) => `<form data-weekly-exclude="${escape(id)}" data-weekly-kind="${kind}"><label class="form-field">
    <span>Причина исключения</span><input class="field" name="reason" maxlength="500" required></label>
    <button type="submit" class="small-btn">Исключить из пакета</button></form>`;
  function renderPackage(current) {
    pack = current;
    editor.hidden = Boolean(current.id) || current.localStart !== options.week.localStart;
    publish.disabled = editor.hidden || !options.routes.length;
    const reason = current.selectionReason;
    published.innerHTML = current.id ? `<h3>Опубликованный пакет</h3>${scheduledNote(current)}${extendedDeadline(current)}
      ${current.review ? "" : omittedReview(reason?.reviewExplanation,reason?.quarterlyUnavailable)}<ul class="service-items">${current.blocks.map(block=>`<li>
      <div><strong>${labels[block.kind]} · ${escape(block.title)} · v${block.version}</strong>
      <small>${block.exclusionReason ? "Исключено · "+escape(block.exclusionReason) : block.required ? "Обязательный блок" : "Добровольный блок"}</small></div>
      ${block.exclusionReason ? "" : exclusion(block.assignmentId,"assignment")}</li>`).join("")}
      ${current.review ? `<li><div><strong>${reviewTitle(current.review.kind)}</strong><small>${current.review.excludedAt
        ? "Исключена из пакета"+(current.review.exclusionReason ? " · "+escape(current.review.exclusionReason) : "") : reviewNote(current.review,reason?.reviewExplanation)}</small></div>
        ${current.review.excludedAt ? "" : exclusion(current.review.id,"review")}</li>` : ""}
      ${current.practice ? `<li><div><strong>Практический кейс · ${escape(current.practice.title)}</strong>
        <small>${current.practice.exclusionReason ? "Исключён · "+escape(current.practice.exclusionReason)
          : practicalTaskStates[current.practice.status]}</small></div>
        ${current.practice.exclusionReason ? "" : exclusion(current.practice.id,"case")}</li>` : ""}</ul>` : "";
  }
  async function selectPackage() {
    const current = ++request;
    const { employeeId,week } = form.elements;
    pack = null;
    publish.disabled = true;
    published.innerHTML = "";
    status.textContent = "";
    if (!employeeId.value || !week.value) return;
    try {
      const result = await api(management+"?"+new URLSearchParams({employeeId:employeeId.value,week:week.value}));
      if (current === request) renderPackage(result);
    } catch (error) { if (current === request) status.textContent = error.message; }
  }
  form.addEventListener("change",event=>{
    if (["employeeId","week"].includes(event.target.name)) void selectPackage();
  });
  panel.addEventListener("submit",async event=>{
    event.preventDefault();
    if (!pack) return;
    const current = request;
    const button = event.submitter;
    if (button) button.disabled = true;
    try {
      if (event.target === form) {
        const { employeeId,week,main,review,kind,reviewRequired } = form.elements;
        const selection = (input,type,required)=>({ kind:type,courseId:input.value,
          version:options.routes.find(route=>route.id === input.value)?.version,required });
        const blocks = [selection(main,"main",true)];
        if (review.value) blocks.push(selection(review,kind.value,reviewRequired.checked));
        const saved = await submit(api,management,{employeeId:employeeId.value,week:week.value,blocks});
        if (current === request) {
          renderPackage(saved);
          status.textContent = "Пакет опубликован.";
        }
      } else if (event.target.matches("[data-weekly-exclude]")) {
        const key = { review:"reviewId",case:"caseId",assignment:"assignmentId" }[event.target.dataset.weeklyKind];
        await submit(api,management+"/exclude",{[key]:event.target.dataset.weeklyExclude,reason:event.target.elements.reason.value});
        if (current === request) await selectPackage();
      }
    } catch (error) {
      if (current === request) status.textContent = error.message;
    } finally { if (button?.isConnected && (button !== publish || !editor.hidden && current === request)) button.disabled = false; }
  });
}
