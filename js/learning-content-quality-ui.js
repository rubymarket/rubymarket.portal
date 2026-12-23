const endpoint = "/api/portal/manage/learning-content-quality";
const localDate = new Intl.DateTimeFormat("ru-RU",{dateStyle:"medium",timeZone:"UTC"});
const displayDate = day => localDate.format(new Date(`${day}T00:00:00Z`));

export function renderLearningContentQuality() {
  return `<section class="card settings-card">
    <form class="form-grid" data-quality-filters>
      <label class="form-field"><span>Отчёт</span><select class="select" name="kind">
        <option value="questions">Вопросы</option><option value="topics">Учебные темы</option></select></label>
      <label class="form-field"><span>Показать</span><select class="select" name="view">
        <option value="flagged">Требуют внимания</option><option value="all">С достаточной выборкой</option></select></label>
      <label class="form-field"><span>Дата с</span><input class="field" type="date" name="from"></label>
      <label class="form-field"><span>Дата по</span><input class="field" type="date" name="to"></label>
      <button type="submit" class="btn">Показать результаты</button>
    </form>
    <p class="hint" data-quality-hint></p>
    <p role="status" data-quality-status></p>
    <div data-quality-results></div>
    <div class="library-actions" data-quality-pages></div>
  </section>`;
}

export function attachLearningContentQuality(host, api, escape) {
  const form = host.querySelector("[data-quality-filters]");
  const hint = host.querySelector("[data-quality-hint]");
  const status = host.querySelector("[data-quality-status]");
  const results = host.querySelector("[data-quality-results]");
  const pages = host.querySelector("[data-quality-pages]");
  let query = 0;
  let applied = new URLSearchParams();
  const version = value => `версия ${escape(value)}`;

  async function load(filters, offset = 0, setDates = false) {
    const current = ++query;
    const params = new URLSearchParams(filters);
    if (offset) params.set("offset",offset);
    status.textContent = "Считаем результаты…";
    try {
      const data = await api(`${endpoint}?${params}`);
      if (!host.isConnected || query !== current) return;
      const isQuestions = data.kind === "questions";
      if (setDates) {
        if (!form.elements.from.value) form.elements.from.value = data.from;
        if (!form.elements.to.value) form.elements.to.value = data.to;
      }
      applied = new URLSearchParams({kind:data.kind,view:data.view,from:data.from,to:data.to});
      hint.textContent = `Сигнал появляется при выборке от ${data.thresholds.minPeople} человек и доле ошибок от ${data.thresholds.minErrorPercent}%. За выбранный период учитывается первый ответ сотрудника на версию вопроса в каждой версии ячейки. Для темы считаются сотрудники, у которых есть хотя бы одна ошибка.`;
      status.textContent = `${displayDate(data.from)} — ${displayDate(data.to)} · даты по Алматы`;
      if (!data.items.length) {
        results.textContent = data.view === "flagged" ? "За этот период сигналов нет." : "За этот период нет результатов с достаточной выборкой.";
      } else {
        results.innerHTML = `<div class="table-wrap"><table class="data-table" aria-label="Качество учебного контента"><thead><tr>
          <th scope="col">${isQuestions ? "Вопрос" : "Учебная тема"}</th>
          ${isQuestions ? '<th scope="col">Цель и материал</th>' : ""}
          <th scope="col">Участников</th><th scope="col">С ошибками</th><th scope="col">Доля ошибок</th><th scope="col">Сигнал</th>
          </tr></thead><tbody>${data.items.map(row=>`<tr>
            <td><strong>${escape(row.title)}</strong><small>${version(row.version)}</small></td>
            ${isQuestions ? `<td>${row.cellTitle ? `<strong>${escape(row.cellTitle)}</strong><small>${version(row.cellVersion)} · ${escape(row.goalTitle)}</small>` : "Вне учебной ячейки"}
              ${row.materialTitle ? `<small>${escape(row.materialTitle)} · ${version(row.materialVersion)}</small>` : ""}</td>` : ""}
            <td>${escape(row.participants)}</td><td>${escape(row.errors)}</td>
            <td>${escape(row.errorPercent.toLocaleString("ru-RU"))}%</td>
            <td>${row.flagged ? '<span class="status">Требует внимания</span>' : "—"}</td></tr>`).join("")}</tbody></table></div>`;
      }
      pages.innerHTML = [[data.previousOffset,"Назад"],[data.nextOffset,"Далее"]].filter(([page])=>page!==null)
        .map(([page,label])=>`<button type="button" class="small-btn" data-quality-page="${page}">${label}</button>`).join("");
    } catch (error) {
      if (host.isConnected && current === query) status.textContent = error.message;
    }
  }

  form.addEventListener("submit",event=>{
    event.preventDefault();
    void load(new URLSearchParams(new FormData(form)),0,true);
  });
  pages.addEventListener("click",event=>{
    const button = event.target.closest("[data-quality-page]");
    if (button) void load(applied,Number(button.dataset.qualityPage));
  });
  void load(new URLSearchParams(),0,true);
}
