const competitionFormats = { employee: "Сотрудники", store: "Магазины", team: "Команды" };
const competitionMetrics = { earned_points: "Заработанные баллы", course_completions: "Завершённые курсы", test_passes: "Успешно сданные тесты" };
const competitionStatus = { draft: "Черновик", scheduled: "Запланировано", running: "Идёт", settling: "Подводятся итоги", finished: "Завершено", cancelled: "Отменено" };
const competitionDate = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short" });
const competitionLocal = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short" });
const competitionEscape = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

export function renderCompetitionPanel(admin = false) {
  return `<details class="mechanic-section auction-admin" id="${admin ? "competitions-admin" : "competitions-staff"}">
    <summary>Соревнования и рейтинги</summary>
    <div class="library-actions"><button type="button" class="small-btn" data-competition="reload">Обновить</button>
    ${admin ? '<button type="button" class="btn" data-competition="new">Создать соревнование</button>' : ""}</div>
    <p role="status" data-competition-status></p><div data-competition-editor></div>
    <div data-competition-list></div><div data-competition-results></div>
  </details>`;
}

export function attachCompetitionPanel(host, api, admin = false) {
  if (!host) return;
  const base = `/api/${admin ? "admin/" : ""}motivation/competitions`;
  const message = host.querySelector("[data-competition-status]");
  const list = host.querySelector("[data-competition-list]");
  const editor = host.querySelector("[data-competition-editor]");
  const results = host.querySelector("[data-competition-results]");
  let data, editing, busy = false;
  const send = (suffix, method, body) => api(base + suffix, { method, body: JSON.stringify(body) });
  const button = (action, text, id) => `<button type="button" class="small-btn" data-competition="${action}" data-id="${competitionEscape(id)}">${text}</button>`;
  async function load() {
    data = await api(base);
    list.innerHTML = data.competitions.map(row => `<article class="card info-card"><h3>${competitionEscape(row.title)}</h3>
      ${row.description ? `<p>${competitionEscape(row.description)}</p>` : ""}
      <p>${competitionFormats[row.format]} · ${competitionMetrics[row.metric]} · ${competitionStatus[row.status]}</p>
      <p>${competitionDate.format(new Date(row.startsAt))} — ${competitionDate.format(new Date(row.endsAt))} (Алматы)</p>
      <div class="library-actions">${row.status === "draft" ? button("edit", "Изменить", row.id) + button("preview", "Проверить состав", row.id) + button("publish", "Опубликовать", row.id)
        : button("results", "Таблица лидеров", row.id)}
      ${admin && ["draft", "scheduled", "running"].includes(row.status) ? button("cancel", "Отменить", row.id) : ""}</div></article>`).join("") || "<p>Доступных соревнований пока нет.</p>";
  }
  function showEditor(row) {
    editing = row;
    const fields = row ?? {};
    const select = (name, title, items, selected) => `<label class="form-field"><span>${title}</span><select class="select" name="${name}">
      ${items.map(item => `<option value="${competitionEscape(item.id)}" ${item.id === selected ? "selected" : ""}>${competitionEscape(item.name)}</option>`).join("")}</select></label>`;
    const options = source => Object.entries(source).map(([id, name]) => ({ id, name }));
    editor.innerHTML = `<form class="form-grid motivation-reward-form">
      <label class="form-field"><span>Название</span><input class="field" name="title" maxlength="120" required value="${competitionEscape(fields.title)}"></label>
      <label class="form-field"><span>Описание</span><input class="field" name="description" maxlength="1000" value="${competitionEscape(fields.description)}"></label>
      ${select("format", "Участники", options(competitionFormats), fields.format)}
      ${select("metric", "Показатель", options(competitionMetrics), fields.metric)}
      ${select("scope", "Область", [{ id: "", name: "Вся компания" }, ...data.units], fields.scope)}
      ${select("course", "Курс", [{ id: "", name: "Все курсы" }, ...data.courses], fields.course)}
      ${select("rule", "Механика начисления", [{ id: "", name: "Все учебные бонусы и механики" }, ...data.rules], fields.rule)}
      <label class="form-field"><span>Начало по Алматы</span><input class="field" name="startsLocal" type="datetime-local" required value="${fields.startsLocal ?? competitionLocal.format(Date.now()).replace(" ", "T")}"></label>
      <label class="form-field"><span>Окончание по Алматы</span><input class="field" name="endsLocal" type="datetime-local" required value="${fields.endsLocal ?? competitionLocal.format(Date.now()+86400000).replace(" ", "T")}"></label>
      <label><input type="checkbox" name="showNames" ${fields.showNames ? "checked" : ""}> Показывать имена в личном рейтинге</label>
      <button class="btn" type="submit">Сохранить черновик</button></form>`;
    const form = editor.querySelector("form");
    const updateFields = () => {
      const points = form.elements.metric.value === "earned_points";
      form.elements.course.closest("label").hidden = points;
      form.elements.rule.closest("label").hidden = !points;
      form.elements.showNames.closest("label").hidden = form.elements.format.value !== "employee";
    };
    form.addEventListener("change", updateFields);
    updateFields();
  }
  async function run(work) {
    if (busy) return;
    busy = true;
    message.textContent = "";
    try { await work(); }
    catch (error) { message.textContent = error.message; }
    finally { busy = false; }
  }
  host.addEventListener("toggle", () => { if (host.open && !data) void run(load); });
  host.addEventListener("click", event => {
    const target = event.target.closest("[data-competition]");
    if (!target) return;
    void run(async () => {
      if (!data || target.dataset.competition === "reload") await load();
      const action = target.dataset.competition;
      const row = data.competitions.find(item => item.id === target.dataset.id);
      if (action === "new" || action === "edit") showEditor(row);
      if (action === "preview") {
        const preview = await api(`${base}/${row.id}/preview`);
        message.textContent = `Позиций в рейтинге: ${preview.entrants}. Сотрудников: ${preview.members}.`;
      }
      if (action === "results") {
        const response = await api(`${base}/${row.id}`);
        results.innerHTML = `<h3>${competitionEscape(response.competition.title)}</h3><div class="table-wrap">
          <table><thead><tr><th>Место</th><th>Участник</th><th>Результат</th></tr></thead><tbody>
          ${response.rows.map(item => `<tr><td>${item.place ?? "—"}</td><td>${competitionEscape(item.name)}${item.own ? " · Вы" : ""}</td><td>${item.score}</td></tr>`).join("")}
          </tbody></table></div>`;
      }
      if (action === "publish" || action === "cancel") {
        if (action === "publish" && !confirm("Опубликовать соревнование и закрепить текущий состав?")) return;
        const reason = action === "cancel" ? prompt("Укажите причину отмены") : null;
        if (action === "cancel" && !reason?.trim()) return;
        await send(`/${row.id}/${action}`, "POST", { revision: row.revision, reason });
        editor.replaceChildren();
        await load();
      }
    });
  });
  editor.addEventListener("submit", event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.target));
    void run(async () => {
      await send(editing ? `/${editing.id}` : "", editing ? "PUT" : "POST", {
        ...values, showNames: values.showNames === "on", revision: editing?.revision,
      });
      editor.replaceChildren();
      await load();
      message.textContent = "Черновик сохранён.";
    });
  });
}
