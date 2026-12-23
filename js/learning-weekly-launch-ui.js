const endpoint = "/api/learning/manage/weekly/launches";
const blocked = {
  time_limit:"Маршрут превышает недельный лимит времени.",
  route_missing:"Нужен опубликованный маршрут для этой версии ячейки.",
  no_recipients:"В выбранной аудитории пока нет сотрудников для назначения на эту неделю.",
};
const launchDate = value => (value || "").split("-").reverse().join(".");

export async function attachWeeklyLaunchQueue(host,api,escape) {
  let data;
  try { data = await api(endpoint); }
  catch (error) {
    if (error.status !== 403 && host.isConnected) {
      host.hidden = false;
      host.textContent = error.message;
    }
    return;
  }
  if (!host.isConnected) return;
  host.hidden = false;
  host.innerHTML = `<details class="card settings-card"><summary>Массовый запуск тем</summary>
    <p>За неделю выпускается одна тема. В очередь попадают опубликованные версии с отметкой «Новинка» или «Запустить к изучению».</p>
    <p role="status"></p><div data-launch-entries></div></details>`;
  const list = host.querySelector("[data-launch-entries]");
  const status = host.querySelector("[role=status]");
  function render() {
    const unit = id=>data.units.find(item=>item.id===id);
    const options = selected => [
      '<option value="">Аудитория расписания</option>',
      ...data.units.map(item=>`<option value="${escape(item.id)}" ${item.id===selected ? "selected" : ""}>${escape(item.name)}</option>`),
      ...(selected && !unit(selected) ? [`<option value="${escape(selected)}" selected>Подразделение отключено</option>`] : []),
    ].join("");
    list.innerHTML = data.entries.length ? `<ul class="service-items">${data.entries.map(entry=>{
      const detail = entry.state==="launched" ? `Запущено ${launchDate(entry.launchedWeek)} · назначено: ${entry.launchedCount}`
        : entry.state==="cancelled" ? "Запуск снят с очереди" : blocked[entry.blockedReason] || "Ожидает запуска";
      return `<li><div><strong>${escape(entry.title)} · v${entry.version}</strong><p>${detail}</p>
        ${entry.state==="queued" ? `<form data-launch-edit="${escape(entry.id)}"><div class="form-grid">
          <label class="form-field"><span>Понедельник запуска</span><input class="field" type="date" name="targetWeek"
            min="${escape(data.earliestWeek)}" value="${escape(entry.targetWeek)}" required></label>
          <label class="form-field"><span>Подразделение и его филиалы</span><select class="select" name="orgUnitId">${options(entry.orgUnitId)}</select></label>
        </div><div class="form-actions"><button class="small-btn" type="submit">Сохранить</button>
        <button class="small-btn" type="submit" value="cancel" formnovalidate>Снять из очереди</button></div></form>` : ""}</div></li>`;
    }).join("")}</ul>` : "<p>В очереди пока нет тем.</p>";
  }
  let saving = false;
  list.addEventListener("submit",async event=>{
    const form = event.target;
    if (!form.matches("[data-launch-edit]")) return;
    event.preventDefault();
    if (saving) return;
    const button = event.submitter;
    const cancel = button?.value==="cancel";
    if (cancel && !window.confirm("Снять тему из очереди массового запуска?")) return;
    saving = true;
    if (button) button.disabled = true;
    status.textContent = "";
    try {
      const input = cancel ? {cancel:true} : { targetWeek:form.elements.targetWeek.value,orgUnitId:form.elements.orgUnitId.value || null };
      await api(`${endpoint}/${encodeURIComponent(form.dataset.launchEdit)}`,{method:"PUT",body:JSON.stringify(input)});
      data = await api(endpoint);
      render();
      status.textContent = cancel ? "Запуск снят с очереди." : "План запуска сохранён.";
    } catch (error) { status.textContent = error.message; }
    finally {
      saving = false;
      if (button) button.disabled = false;
    }
  });
  render();
}
