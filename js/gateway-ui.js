const gatewayLabels = { roster: "Кадровый реестр", leave: "Отпуска", assets: "Оборудование", "motivation.signal": "Сигналы мотивации",
  "sales.metrics": "Показатели продаж", "turnover.kpi": "Товарооборот подразделений" };
const gatewayOutcomes = {accepted:"Принят",rejected:"Отклонён",pending:"Ждёт решения",approved:"Ждёт повторной отправки",superseded:"Заменён более свежим списком"};
const gatewayTime = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short" });

const workerLabels = { auctions: "Аукционы", competitions: "Соревнования", campaigns: "Акции",
  "motivation-reconciliation": "Сверка баллов и наград",
  learning: "Автоназначения", "learning-weekly": "Недельные учебные пакеты", tasks: "Напоминания о заданиях",
  "learning-weekly-reminders": "Сроки недельного обучения", "learning-weekly-escalations": "Просроченное обучение команды",
  "library-review-reminders": "Сроки ознакомления с материалами",
  "learning-video": "Очередь перекодирования видео", "learning-video-cleanup": "Очистка потоковых копий",
  calendar: "Календарь", reports: "Отчёты по расписанию" };
const workerStates = { ok: "Работает", error: "Ошибка", late: "Задержка", waiting: "Ожидает запуска", paused: "На паузе" };
const formatWorkerTime = value => value ? gatewayTime.format(new Date(value)) : "—";
const formatDuration = ms => ms == null ? "—" : ms < 1000 ? `${ms} мс` : `${(ms / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} с`;

function formatStorage(bytes) {
  const units = ["Б","КБ","МБ","ГБ","ТБ"];
  let unit = 0, size = bytes;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${size.toLocaleString("ru-RU",{ maximumFractionDigits: 1 })} ${units[unit]}`;
}

function formatAge(seconds) {
  if (seconds < 60) return "меньше минуты назад";
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor(seconds / 3_600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  if (days) return `${days} дн. ${hours} ч назад`;
  return hours ? `${hours} ч ${minutes} мин назад` : `${minutes} мин назад`;
}

export function renderGatewayManagement() {
  return `<section class="card settings-card"><div class="section-title"><h3>Диагностика портала</h3>
    <button type="button" class="small-btn" data-runtime-refresh>Обновить диагностику</button></div>
    <p data-runtime-message role="status"></p><div data-runtime-content></div></section>
    <section class="card settings-card"><h3>Подключение источников</h3><div data-gateway-sources></div></section>
    <section class="card settings-card" aria-labelledby="gateway-deliveries-heading">
      <h3 id="gateway-deliveries-heading">Состояние обмена</h3><div data-gateway-streams><p>Загружаем…</p></div></section>
    <section class="card settings-card" aria-labelledby="gateway-roster-heading">
      <h3 id="gateway-roster-heading">Состояние кадрового реестра</h3><div data-gateway-roster><p role="status">Загружаем…</p></div></section>
    <section class="card settings-card"><h3 data-gateway-journal-heading tabindex="-1">Журнал входящих пакетов</h3><form class="form-grid" data-gateway-filters>
      <label class="form-field"><span>Источник</span><input class="field" name="source" type="search" maxlength="48" autocomplete="off"></label>
      <label class="form-field"><span>ID пакета</span><input class="field" name="messageId" type="search" maxlength="120" autocomplete="off"></label>
      <label class="form-field"><span id="gateway-dataset-label">Тип данных</span><select class="select" name="dataset" aria-labelledby="gateway-dataset-label">
        <option value="">Все типы</option>${Object.entries(gatewayLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
      <label class="form-field"><span id="gateway-state-label">Статус</span><select class="select" name="state" aria-labelledby="gateway-state-label">
        <option value="">Все статусы</option><option value="returns">Возвращения сотрудников</option><option value="accepted">Принятые</option><option value="rejected">Отклонённые</option></select></label>
      <button type="submit" class="small-btn">Обновить журнал</button>
    </form><p data-gateway-message role="status"></p><div data-gateway-journal></div><div data-gateway-pagination></div></section>
    <section class="card settings-card" data-gateway-returns hidden aria-labelledby="gateway-returns-heading">
      <h3 id="gateway-returns-heading" tabindex="-1">Возвращение сотрудников</h3><p data-gateway-return-message role="status"></p><div data-gateway-return-content></div>
    </section>`;
}

export function attachGatewayManagement(host, api, escape, {initialState} = {}) {
  const sources = host.querySelector("[data-gateway-sources]");
  const streams = host.querySelector("[data-gateway-streams]");
  const journal = host.querySelector("[data-gateway-journal]");
  const message = host.querySelector("[data-gateway-message]");
  const form = host.querySelector("[data-gateway-filters]");
  if (initialState==="returns") form.elements.state.value = "returns";
  if (initialState==="roster") form.elements.dataset.value = "roster";
  const roster = host.querySelector("[data-gateway-roster]");
  const pages = host.querySelector("[data-gateway-pagination]");
  const returns = host.querySelector("[data-gateway-returns]");
  const returnContent = returns.querySelector("[data-gateway-return-content]");
  const returnMessage = returns.querySelector("[data-gateway-return-message]");
  const returnHeading = returns.querySelector("h3");
  let returnQuery = 0;
  let query = 0;
  const runtimeButton = host.querySelector("[data-runtime-refresh]");
  const runtimeMessage = host.querySelector("[data-runtime-message]");
  const runtimeContent = host.querySelector("[data-runtime-content]");
  async function loadRuntime() {
    runtimeButton.disabled = true;
    runtimeMessage.textContent = "Загружаем диагностику…";
    try {
      const { storage, materials, schemaVersion, nodeVersion, workersEnabled, jobs, backup, learningViewers, learningViewerVersions, video } = await api("/api/admin/runtime");
      const backupLabel = backup?.state === "found" ? `${formatWorkerTime(backup.createdAt)} · ${formatAge(backup.ageSeconds)}`
        : ({ missing: "Готовых копий нет", unavailable: "Хранилище недоступно" })[backup?.state] || "Хранилище не настроено";
      const check = backup?.verification;
      const checkLabel = { verified:"Проверка пройдена", failed:"Копия не прошла проверку",
        "not-checked":"Результат ещё не записан", unknown:"Результат недоступен" }[check?.state];
      const freshness = backup?.freshness;
      const backupWarning = freshness?.state === "stale" ? `Достигнут порог возраста копии: ${freshness.hours} ч`
        : freshness?.state === "invalid-config" ? "Проверьте порог возраста копии в настройках сервера" : "";
      const materialsLabel = materials?.state === "found"
        ? `${formatStorage(materials.bytes)} · файлов — ${materials.files.toLocaleString("ru-RU")} · замер ${formatWorkerTime(materials.checkedAt)}`
        : "Хранилище недоступно";
      const viewerLabels = {ffmpeg:"Перекодирование видео",ffprobe:"Параметры исходного видео",pdfinfo:"Подсчёт страниц PDF",pdftoppm:"Просмотр PDF",soffice:"Презентации PPTX"};
      const viewerStates = {ready:"Доступно",missing:"Компонент отсутствует",error:"Компонент не запускается"};
      const viewers = Object.entries(learningViewers ?? {}).map(([name,state])=>
        `<li>${escape(viewerLabels[name] || name)} <span class="status ${state==="ready" ? "ok" : "warn"}">${escape(viewerStates[state] || "Не проверено")}</span>
          ${learningViewerVersions?.[name] ? `<small>${escape(learningViewerVersions[name])}</small>` : ""}</li>`).join("");
      runtimeContent.innerHTML = `<p>Node.js ${escape(nodeVersion)} · Схема БД ${escape(schemaVersion)}</p>
        <p>База данных — ${formatStorage(storage.databaseBytes)} · Журнал SQLite — ${formatStorage(storage.walBytes)} · Свободно на диске — ${formatStorage(storage.freeBytes)}</p>
        <p>Учебные файлы — ${escape(materialsLabel)}</p>
        ${video ? `<p>Обработка видео · ожидает ${video.waiting} · в работе ${video.processing} · готово ${video.ready} · ошибок ${video.error}</p>
          <p>Компактные видео · ${video.compactReady ?? 0} · потоковые копии · ${formatStorage(video.bytes)}</p>
          <p class="hint">Сервер · доступно ${video.cpu} логических ядер · ${formatStorage(video.memoryBytes)} ОЗУ · одновременных преобразований ${video.workers}</p>` : ""}
        ${viewers ? `<h3>Учебные просмотрщики</h3><ul class="service-items">${viewers}</ul>` : ""}
        <p>Последняя найденная копия — ${escape(backupLabel)} ${backupWarning ? `<span class="status warn">${escape(backupWarning)}</span>` : ""}</p>
        ${checkLabel ? `<p>Проверка копии от ${formatWorkerTime(check.backupCreatedAt)} · <span class="status ${check.state === "failed" ? "warn" : check.state === "verified" ? "ok" : ""}">${escape(checkLabel)}</span>
          ${check.checkedAt ? `<small>${formatWorkerTime(check.checkedAt)}</small>` : ""}</p>` : ""}
        ${workersEnabled ? `<div class="table-wrap"><table class="data-table"><thead><tr>
          <th>Задача</th><th>Состояние</th><th>Последний запуск</th><th>Последний успешный запуск</th><th>Последняя ошибка</th>
          <th>Длительность</th><th>Задержка запуска</th><th>Макс. задержка</th>
          </tr></thead><tbody>${jobs.map(job => `<tr><td>${escape(workerLabels[job.id] || job.id)}</td>
          <td>${escape(workerStates[job.status] || job.status)}${job.consecutiveFailures ? ` (${escape(job.consecutiveFailures)} подряд)` : ""}</td>
          <td>${formatWorkerTime(job.lastRunAt)}</td><td>${formatWorkerTime(job.lastSuccessAt)}</td>
          <td>${formatWorkerTime(job.lastFailureAt)}</td>
          <td>${formatDuration(job.lastDurationMs)}</td><td>${formatDuration(job.lastDelayMs)}</td>
          <td>${formatDuration(job.maxDelayMs)}</td></tr>`).join("")}</tbody></table></div>` : "<p>Фоновые задачи отключены.</p>"}`;
      runtimeMessage.textContent = "";
    } catch (error) {
      runtimeMessage.textContent = error.message;
    } finally {
      runtimeButton.disabled = false;
    }
  }
  runtimeButton.addEventListener("click", loadRuntime);
  void loadRuntime();

  function renderSources(data) {
    const text = { "not-configured": "Источники пока не настроены.", "invalid-config": "Проверьте конфигурацию источников на сервере.", configured: "Источники настроены на сервере." };
    sources.innerHTML = `<p>${text[data.state] || "Состояние источников недоступно."}</p>
      <p>Входящий адрес по HTTPS <code>${escape(data.endpoint)}</code></p>
      ${data.sources.length ? `<ul class="service-items">${data.sources.map(source => `<li><div><strong>${escape(source.id)}</strong>
        <small>${source.datasets.map(value => gatewayLabels[value]).join(" · ")}</small></div>
        ${source.signalCodes.length ? `<small>Коды сигналов: ${escape(source.signalCodes.join(", "))}</small>` : ""}
        ${source.salesMetricCodes?.length ? `<small>Коды показателей: ${escape(source.salesMetricCodes.join(", "))}</small>` : ""}</li>`).join("")}</ul>` : ""}`;
  }

  function renderRoster(data) {
    const {lastApplied,ageSeconds,thresholdHours,stale,lastAttempt,returns} = data;
    roster.innerHTML = `${lastApplied ? `<div class="result-summary">
      <div><small>Источник текущих данных</small><b>${lastApplied.snapshotAt ? escape(lastApplied.source.replace(/^gateway:/,"")) : "Ручной импорт"}</b></div>
      <div><small>${lastApplied.snapshotAt ? "Выгрузка сформирована" : "Возраст списка"}</small>
        <b>${lastApplied.snapshotAt ? formatWorkerTime(lastApplied.snapshotAt) : formatAge(ageSeconds)}</b></div>
      <div><small>Применён в портале</small><b>${formatWorkerTime(lastApplied.appliedAt)}</b></div>
      <div><small>Строк в полном списке</small><b>${escape(lastApplied.employees)}</b></div>
      </div>` : "<p>Полный кадровый список ещё не загружен.</p>"}
      ${stale ? `<p class="notice-bar" role="status">Кадровые данные старше ${escape(thresholdHours)} ч.</p>` : ""}
      ${lastAttempt ? `<p>Последняя попытка шлюза ${formatWorkerTime(lastAttempt.attemptedAt)} · ${escape(gatewayOutcomes[lastAttempt.state])}
        <small>${escape(lastAttempt.messageId)}</small></p>` : ""}
      ${returns.pending || returns.approved ? `<p>Ждут решения ${escape(returns.pending)} · ждут повторной отправки ${escape(returns.approved)}</p>` : ""}`;
  }

  function renderStreams(rows) {
    const showJournal = (source,dataset,messageId,label) => `<button type="button" class="small-btn" data-delivery-source="${escape(source)}"
      data-delivery-dataset="${escape(dataset)}" data-delivery-message="${escape(messageId)}">${label}</button>`;
    streams.innerHTML = rows.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Обмен по источникам и типам данных">
      <table class="data-table"><thead><tr><th scope="col">Источник и данные</th><th scope="col">Последняя попытка</th>
      <th scope="col">Подтверждённое применение</th><th scope="col">Последнее отклонение</th></tr></thead><tbody>
      ${rows.map(({source,dataset,lastAttempt,lastAccepted,lastRejected}) => `<tr>
        <td><strong>${escape(source)}</strong><small>${escape(gatewayLabels[dataset])}</small>
          ${showJournal(source,dataset,"","Открыть журнал")}</td>
        <td>${lastAttempt ? `${escape(gatewayOutcomes[lastAttempt.state])}<small>${formatWorkerTime(lastAttempt.attemptedAt)}</small>` : "Пакетов пока нет"}</td>
        <td>${lastAccepted ? `${lastAccepted.appliedAt ? formatWorkerTime(lastAccepted.appliedAt) : "Принят ранее · время отсутствует"}
          <small>${escape(lastAccepted.messageId)}</small>` : "Принятых пакетов нет"}</td>
        <td>${lastRejected ? `${formatWorkerTime(lastRejected.attemptedAt)} · HTTP ${escape(lastRejected.httpStatus)}
          <small>${escape(lastRejected.messageId)}</small>${showJournal(source,dataset,lastRejected.messageId,"Открыть пакет")}` : "Отклонений нет"}</td>
      </tr>`).join("")}</tbody></table></div>` : "<p>Подключите источник, чтобы видеть состояние его обмена.</p>";
  }

  async function load(offset = 0) {
    const current = ++query;
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(form)) if (value) params.set(key, value);
    if (offset) params.set("offset", String(offset));
    message.textContent = "Загружаем журнал…";
    try {
      const data = await api(`/api/portal/manage/integrations?${params}`);
      if (!host.isConnected || current !== query) return;
      renderSources(data);
      renderStreams(data.streams);
      renderRoster(data.roster);
      journal.innerHTML = data.rows.length ? `<div class="table-wrap"><table class="data-table" aria-label="Входящие пакеты">
        <thead><tr><th>Время Алматы</th><th>Источник и пакет</th><th>Тип данных</th><th>Итог</th><th>Попыток</th></tr></thead><tbody>
        ${data.rows.map(row => `<tr><td>${gatewayTime.format(new Date(row.last_attempt_at))}</td>
          <td>${escape(row.source)}<small>${escape(row.message_id)}</small></td><td>${gatewayLabels[row.dataset]}</td>
          <td><span class="status ${row.state === "accepted" ? "ok" : "warn"}">${row.returns?.decidedAt ? "Ждёт повторной отправки" : row.returns ? "Ждёт решения" : row.state === "accepted" ? "Принят" : "Отклонён"}</span>
          ${row.returns ? `<small>Возвращений: ${escape(row.returns.count)}</small><button type="button" class="small-btn"
            data-return-source="${escape(row.source)}" data-return-message="${escape(row.message_id)}">${row.returns.decidedAt ? "Посмотреть решение" : "Выбрать режим обучения"}</button>`
            : row.error ? `<small>${escape(row.dataset === "roster" ? row.error.replace(/^Строк(а|и) (?=\d)/u,"Строк$1 пакета ") : row.error)}</small>` : row.dataset === "roster" ? `<small>Новых: ${row.added} · обновлено: ${row.updated} · без изменений: ${row.unchanged} · доступ закрыт: ${row.deactivated}${row.reactivated ? ` · возвращено: ${row.reactivated} · с новым обучением: ${row.restarted}` : ""}${row.leaveRows ? ` · остатков отпуска: ${row.leaveRows}` : ""}</small>`
            : row.employees != null ? `<small>Сотрудников: ${row.employees} · строк: ${row.rows}</small>` : `<small>Начислено: ${row.points} баллов</small>`}
          </td><td>${row.attempts}</td></tr>`).join("")}</tbody></table></div>` : "<p>Пакетов нет.</p>";
      pages.innerHTML = `<div class="library-actions">${offset ? `<button type="button" class="small-btn" data-gateway-offset="${offset - 30}">Назад</button>` : ""}
        ${data.next != null ? `<button type="button" class="small-btn" data-gateway-offset="${data.next}">Далее</button>` : ""}</div>`;
      message.textContent = "";
    } catch (error) {
      if (current === query) {
        message.textContent = error.message;
        if (!streams.querySelector("table")) streams.textContent = "Сведения об обмене недоступны.";
        if (roster.querySelector('[role="status"]')?.textContent==="Загружаем…") {
          roster.textContent = "Сведения о кадровом реестре недоступны.";
        }
      }
    }
  }
  async function openReturns(button) {
    const current = ++returnQuery;
    const params = new URLSearchParams({source:button.dataset.returnSource,messageId:button.dataset.returnMessage});
    const path = `/api/portal/manage/integrations/returns?${params}`;
    returns.hidden = false;
    returnContent.replaceChildren();
    returnMessage.textContent = "Загружаем кадровое решение…";
    returnHeading.focus();
    try {
      const data = await api(path);
      if (!host.isConnected || current!==returnQuery) return;
      returnMessage.textContent = data.decidedAt ? "Решение сохранено. Пакет применится при повторной отправке мостом." :
        "Выберите режим для каждого сотрудника. Решение применится ко всему пакету при повторной отправке мостом.";
      const modes = {continue:"Продолжить обучение",restart:"Начать обучение с нуля"};
      const employee = review=>`<span>${escape(review.fullName)}</span><small>Дней в архиве: ${escape(review.days)} · ID ${escape(review.employeeId)}</small>`;
      if (data.decidedAt) {
        returnContent.innerHTML = `<ul class="service-items">${data.reviews.map(review=>
          `<li><div>${employee(review)}</div><strong>${modes[data.choices[review.employeeId]]}</strong></li>`).join("")}</ul>`;
        return;
      }
      returnContent.innerHTML = `<form><div class="form-grid">${data.reviews.map((review,index)=>
        `<label class="form-field">${employee(review)}<select class="select" name="return-${index}" required>
          <option value="">Выберите режим</option><option value="continue">${modes.continue}</option>
          <option value="restart">${modes.restart}</option></select></label>`).join("")}</div>
        <button type="submit" class="btn">Сохранить решение</button></form>`;
      const editor = returnContent.querySelector("form");
      editor.addEventListener("submit",async event=>{
        event.preventDefault();
        const submit = event.submitter;
        submit.disabled = true;
        const choices = Object.fromEntries(data.reviews.map((review,index)=>[review.employeeId,editor.elements[`return-${index}`].value]));
        try {
          await api(path,{method:"POST",body:JSON.stringify({revision:data.revision,choices})});
          if (current!==returnQuery) return;
          void load();
          void openReturns(button);
        } catch (error) {
          if (current===returnQuery) returnMessage.textContent = error.message;
          submit.disabled = false;
        }
      });
    } catch (error) {
      if (current===returnQuery) returnMessage.textContent = error.message;
    }
  }
  journal.addEventListener("click",event=>{
    const button = event.target.closest("[data-return-source]");
    if (button) void openReturns(button);
  });
  streams.addEventListener("click",event=>{
    const button = event.target.closest("[data-delivery-source]");
    if (!button) return;
    form.elements.source.value = button.dataset.deliverySource;
    form.elements.dataset.value = button.dataset.deliveryDataset;
    form.elements.messageId.value = button.dataset.deliveryMessage;
    form.elements.state.value = "";
    host.querySelector("[data-gateway-journal-heading]").focus();
    void load();
  });
  form.addEventListener("submit", event => { event.preventDefault(); void load(); });
  form.addEventListener("change", () => { void load(); });
  pages.addEventListener("click", event => {
    const button = event.target.closest("[data-gateway-offset]");
    if (button) void load(Number(button.dataset.gatewayOffset));
  });
  void load();
}
