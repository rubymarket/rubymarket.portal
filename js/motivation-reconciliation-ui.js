const reportPath = "/api/admin/motivation/reconciliation";
const reportTime = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Almaty", dateStyle: "medium", timeStyle: "short",
});
const number = value => value === null ? "Нет записи" : value.toLocaleString("ru-RU");

export function renderMotivationReconciliation() {
  return `<section class="card settings-card" data-motivation-reconciliation>
    <p>Портал ежедневно сверяет кошельки с журналом баллов, а остатки и резервы наград — с движениями, заявками и аукционами.</p>
    <div class="management-toolbar">
      <label class="form-field"><span>Что показать</span><select class="select" data-reconciliation-kind>
        <option value="wallet">Кошельки Ruby</option><option value="reward">Награды</option>
      </select></label>
      <button type="button" class="small-btn" data-reconciliation-run>Проверить сейчас</button>
    </div>
    <p role="status" data-reconciliation-message></p>
    <div data-reconciliation-content></div>
    <div data-reconciliation-pagination hidden>
      <div class="management-toolbar">
        <button type="button" class="small-btn" data-reconciliation-back>Назад</button>
        <span data-reconciliation-range></span>
        <button type="button" class="small-btn" data-reconciliation-next>Далее</button>
      </div>
    </div>
  </section>`;
}

function renderRows(kind, rows, escape) {
  if (!rows.length) return "<p>Расхождений в этой категории нет.</p>";
  const isWallet = kind === "wallet";
  const headers = isWallet
    ? ["Сотрудник", "Баланс кошелька", "Баланс по журналу"]
    : ["Награда", "Остаток и резерв", "По журналу", "Резерв по заявкам и аукционам", "Ошибки в движениях и выдачах"];
  return `<div class="table-wrap"><table class="data-table">
    <thead><tr>${headers.map(header => `<th scope="col">${header}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(row => `<tr><td>${escape(row.label)}<small>${escape(row.id)}</small></td>
      ${isWallet ? `<td>${number(row.actual)}</td><td>${number(row.expected)}</td>`
        : `<td>${number(row.quantity)} / ${number(row.reserved)}</td>
           <td>${number(row.journalQuantity)} / ${number(row.journalReserved)}</td>
           <td>${number(row.commitments)}</td><td>${number(row.movementIssues)} / ${number(row.issueProblems)}</td>`}</tr>`).join("")}</tbody>
  </table></div>`;
}

export function attachMotivationReconciliation(host, api, escape) {
  const select = host.querySelector("[data-reconciliation-kind]");
  const run = host.querySelector("[data-reconciliation-run]");
  const message = host.querySelector("[data-reconciliation-message]");
  const content = host.querySelector("[data-reconciliation-content]");
  const pages = host.querySelector("[data-reconciliation-pagination]");
  const previous = host.querySelector("[data-reconciliation-back]");
  const range = host.querySelector("[data-reconciliation-range]");
  const next = host.querySelector("[data-reconciliation-next]");
  let current = { kind: select.value, offset: 0, previousOffset: null, nextOffset: null, revision: null };

  async function show(kind, offset = 0, runNow = false) {
    select.disabled = run.disabled = previous.disabled = next.disabled = true;
    message.textContent = runNow ? "Сверяем данные…" : "Загружаем последнюю сверку…";
    try {
      const query = new URLSearchParams({ kind, offset });
      if (offset && current.revision !== null) query.set("revision", current.revision);
      const data = runNow ? await api(`${reportPath}/run?${query}`, { method: "POST" })
        : await api(`${reportPath}?${query}`);
      const { report, items } = data;
      current = { kind, offset: data.offset, previousOffset: data.previousOffset,
        nextOffset: data.nextOffset, revision: report?.revision ?? null };
      content.innerHTML = report ? `<p>Последняя сверка — ${reportTime.format(new Date(report.checkedAt))}
        · ${report.trigger === "manual" ? "вручную" : "автоматически"}</p>
        <p>Проверено кошельков — ${number(report.walletsChecked)}, с расхождениями — ${number(report.counts.wallet)}.<br>
        Проверено наград — ${number(report.rewardsChecked)}, с расхождениями — ${number(report.counts.reward)}.</p>
        ${renderRows(kind, items, escape)}` : "<p>Первой сверки ещё не было.</p>";
      range.textContent = items.length ? `${current.offset + 1}–${current.offset + items.length} из ${report.counts[kind]}` : "";
      pages.hidden = !current.offset && current.nextOffset === null;
      message.textContent = runNow ? "Сверка завершена." : "";
    } catch (error) {
      select.value = current.kind;
      message.textContent = error.status && error.status < 500 ? error.message : "Сверка недоступна. Повторите попытку.";
    } finally {
      select.disabled = run.disabled = false;
      previous.disabled = current.previousOffset === null;
      next.disabled = current.nextOffset === null;
    }
  }

  select.addEventListener("change", () => void show(select.value));
  run.addEventListener("click", () => void show(select.value, 0, true));
  previous.addEventListener("click", () => void show(current.kind, current.previousOffset));
  next.addEventListener("click", () => void show(current.kind, current.nextOffset));
  void show(current.kind);
}
