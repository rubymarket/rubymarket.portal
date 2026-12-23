const auctionAdminPath = "/api/admin/motivation/auctions";
const auctionEmployeePath = "/api/motivation/auctions";
const auctionLabels = {
  draft: "Черновик", scheduled: "Приём ставок ещё не открыт", open: "Приём ставок открыт", settling: "Подводим итоги",
  closed: "Завершён", cancelled: "Отменён",
};
const auctionRedemptionLabels = { requested: "Ожидает рассмотрения", approved: "Готовится к выдаче", issued: "Выдана", rejected: "Отклонена", cancelled: "Отменена" };
const auctionDate = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short" });
const auctionLocal = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short" });
const auctionPoints = new Intl.NumberFormat("ru-RU");
const auctionEscape = value => String(value ?? "").replace(/[&<>"']/g, character =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", '"': "&#39;" })[character]);

export function renderAuctionAdmin() {
  return `<details class="mechanic-section auction-admin" id="auction-admin"><summary>Аукционы</summary>
    <div class="section-title"><h3>Аукционы за баллы</h3><div class="library-actions"><button type="button" class="small-btn" data-auction-admin="reload">Обновить</button>
      <button type="button" class="btn" data-auction-admin="new">Создать аукцион</button></div></div>
    <p class="hint">При публикации резервируется одна награда из каталога. При перебитой ставке баллы возвращаются предыдущему лидеру.</p>
    <p data-auction-message role="status"></p><div data-auction-form></div><div data-auction-list></div><div data-auction-history></div>
  </details>`;
}

export function renderStaffAuctions() {
  return `<section id="staff-auctions" class="staff-auctions"><div class="section-title"><h2>Аукционы</h2>
    <button type="button" class="small-btn" data-auction-reload>Обновить ставки</button></div>
    <p role="status" data-auction-message></p><div data-auction-list></div></section>`;
}

function auctionEditor(auction, rewards) {
  const starts = auction?.startsLocal || auctionLocal.format(Date.now()).replace(" ", "T");
  const ends = auction?.endsLocal || auctionLocal.format(Date.now() + 86_400_000).replace(" ", "T");
  const options = rewards.map(reward => `<option value="${auctionEscape(reward.id)}" ${reward.id === auction?.rewardId ? "selected" : ""}>
    ${auctionEscape(reward.title)} · свободно ${reward.available}</option>`).join("");
  return `<form data-auction-editor class="form-grid motivation-reward-form">
    <label class="form-field"><span>Название аукциона</span><input class="field" name="title" maxlength="120" value="${auctionEscape(auction?.title)}" required></label>
    <label class="form-field"><span>Награда</span><select class="select" name="rewardId" required><option value="">Выберите из каталога</option>${options}</select></label>
    <label class="form-field"><span>Начало по Алматы</span><input class="field" name="startsLocal" type="datetime-local" value="${auctionEscape(starts)}" required></label>
    <label class="form-field"><span>Окончание по Алматы</span><input class="field" name="endsLocal" type="datetime-local" value="${auctionEscape(ends)}" required></label>
    <label class="form-field"><span>Стартовая ставка, баллов</span><input class="field" name="openingBid" type="number" min="1" max="100000000" value="${auction?.openingBid || 10}" required></label>
    <label class="form-field"><span>Шаг ставки, баллов</span><input class="field" name="minimumStep" type="number" min="1" max="100000000" value="${auction?.minimumStep || 5}" required></label>
    <button type="submit" class="btn">Сохранить черновик</button><button type="button" class="small-btn" data-auction-admin="close-form">Закрыть</button>
  </form>`;
}

function auctionAdminTable(auctions, offset, next) {
  const rows = auctions.map(auction => {
    const btn = (action, label) => `<button class="small-btn" type="button" data-auction-admin="${action}" data-id="${auctionEscape(auction.id)}">${label}</button>`;
    return `<tr><td><b>${auctionEscape(auction.title)}</b><small>${auctionEscape(auction.rewardTitle)}</small></td>
       <td>${auctionDate.format(new Date(auction.startsAt))}<small>до ${auctionDate.format(new Date(auction.endsAt))}</small></td>
       <td>${auctionLabels[auction.phase]}${auction.closedReason ? `<small>${auctionEscape(auction.closedReason)}</small>` : ""}</td>
       <td>${auction.leadingAmount == null ? "—" : auctionPoints.format(auction.leadingAmount)}
       ${auction.leaderName ? `<small>${auctionEscape(auction.leaderName)}</small>` : ""}
       ${auction.redemptionStatus ? `<small>${auctionRedemptionLabels[auction.redemptionStatus]}</small>` : ""}</td>
       <td>${auction.phase === "draft" ? `${btn("edit", "Изменить")}${btn("publish", "Опубликовать")}` : btn("history", "Ставки")}
       ${["open", "scheduled", "draft"].includes(auction.phase) ? btn("cancel", "Отменить") : ""}
       ${auction.phase === "settling" ? btn("settle", "Подвести итоги") : ""}</td></tr>`;
  }).join("");
  return `${rows ? `<div class="table-wrap"><table><thead><tr><th>Аукцион</th><th>Период, Алматы</th><th>Статус</th><th>Лидирующая ставка</th><th>Действия</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p>Аукционов пока нет.</p>`}
    <div class="library-actions">${offset ? `<button type="button" class="small-btn" data-auction-admin="reload" data-offset="0">На первую страницу</button>` : ""}
    ${next != null ? `<button type="button" class="small-btn" data-auction-admin="reload" data-offset="${next}">Далее</button>` : ""}</div>`;
}

export function attachAuctionAdmin(host, api) {
  if (!host) return;
  const list = host.querySelector("[data-auction-list]");
  const formHost = host.querySelector("[data-auction-form]");
  const history = host.querySelector("[data-auction-history]");
  const message = host.querySelector("[data-auction-message]");
  let data, editing, busy = false;

  async function load(offset = 0) {
    data = await api(`${auctionAdminPath}?offset=${offset}`);
    list.innerHTML = auctionAdminTable(data.auctions, offset, data.next);
  }

  async function showBids(auction, offset = 0) {
    const page = await api(`${auctionAdminPath}/${auction.id}/bids?offset=${offset}`);
    history.innerHTML = `<h3>Ставки · ${auctionEscape(auction.title)}</h3>${page.bids.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Дата, Алматы</th><th>Сотрудник</th><th>Сумма</th></tr></thead><tbody>${page.bids.map(bid => `<tr>
      <td>${auctionDate.format(new Date(bid.placed_at))}</td><td>${auctionEscape(bid.full_name)}<small>${auctionEscape(bid.employee_id)}</small></td>
      <td>${auctionPoints.format(bid.points_amount)}${bid.is_leader ? " · последняя лидирующая" : ""}</td></tr>`).join("")}</tbody></table></div>` : "<p>Ставок пока нет.</p>"}
      ${page.next != null ? `<button type="button" class="small-btn" data-auction-admin="history" data-id="${auction.id}" data-offset="${page.next}">Более ранние ставки</button>` : ""}`;
  }

  const send = (url, payload, method = "POST") => api(url, { method, body: JSON.stringify(payload) });
  const clearForm = () => { formHost.replaceChildren(); editing = null; };
  host.addEventListener("click", async event => {
    const button = event.target.closest("[data-auction-admin]");
    if (!button || busy) return;
    busy = true;
    const action = button.dataset.auctionAdmin;
    const offset = Number(button.dataset.offset || 0);
    message.textContent = "";
    try {
      if (action === "close-form") clearForm();
      else if (action === "reload") { history.replaceChildren(); await load(offset); }
      else {
        if (!data || action === "new") await load();
        const auction = data.auctions.find(item => item.id === button.dataset.id);
        if (action === "new" || action === "edit") {
          editing = auction;
          formHost.innerHTML = auctionEditor(auction, data.rewards);
          formHost.querySelector("input").focus();
        } else if (action === "history") await showBids(auction, offset);
        else if (action === "cancel") {
          editing = auction;
          formHost.innerHTML = `<form data-auction-cancel class="form-grid motivation-reward-form"><p>Отмена «${auctionEscape(auction.title)}» возвращает ставку лидеру и освобождает приз.</p>
          <label class="form-field"><span>Причина отмены</span><input name="reason" class="field" maxlength="500" required></label>
          <button type="submit" class="btn">Подтвердить отмену</button><button type="button" class="small-btn" data-auction-admin="close-form">Закрыть</button></form>`;
          formHost.querySelector("input").focus();
        } else {
          if (action === "publish" && !confirm(`Опубликовать «${auction.title}» и зарезервировать награду?`)) return;
          await send(`${auctionAdminPath}/${auction.id}/${action}`, { revision: auction.revision });
          clearForm();
          await load();
          message.textContent = action === "publish" ? "Аукцион опубликован." : "Итоги подведены.";
        }
      }
    } catch (error) { message.textContent = error.message; }
    finally { busy = false; }
  });

  host.addEventListener("submit", async event => {
    const form = event.target;
    if (!form.matches("[data-auction-editor],[data-auction-cancel]")) return;
    event.preventDefault();
    if (busy) return;
    busy = true;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    message.textContent = "";
    const values = Object.fromEntries(new FormData(form));
    try {
      if (form.hasAttribute("data-auction-cancel")) {
        await send(`${auctionAdminPath}/${editing.id}/cancel`, { reason: values.reason, revision: editing.revision });
        message.textContent = "Аукцион отменён.";
      } else {
        await send(editing ? `${auctionAdminPath}/${editing.id}` : auctionAdminPath, {
          ...values, openingBid: Number(values.openingBid), minimumStep: Number(values.minimumStep), revision: editing?.revision,
        }, editing ? "PUT" : "POST");
        message.textContent = "Черновик сохранён. Опубликуйте его в списке аукционов.";
      }
      clearForm();
      await load();
    } catch (error) { message.textContent = error.message; }
    finally { submit.disabled = busy = false; }
  });

  host.addEventListener("toggle", () => {
    if (host.open && !data) void load().catch(error => { message.textContent = error.message; });
  });
}

function auctionCards(auctions, next, offset) {
  const cards = auctions.map(auction => {
    const status = auction.won ? "Вы выиграли" : auction.isLeader ? "Ваша ставка лидирует"
      : auction.phase === "open" && auction.ownHighest ? "Вашу ставку перебили. Баллы возвращены" : auctionLabels[auction.phase];
    return `<article class="card auction-card"><span class="status">${status}</span><h3>${auctionEscape(auction.title)}</h3>
      <p>${auctionEscape(auction.rewardTitle)}</p><p>Начало ${auctionDate.format(new Date(auction.startsAt))} · окончание ${auctionDate.format(new Date(auction.endsAt))} по Алматы</p>
      <p>${auction.leadingAmount == null ? "Стартовая ставка" : "Лидирующая ставка"} <b>${auctionPoints.format(auction.leadingAmount ?? auction.openingBid)} баллов</b></p>
      ${auction.redemptionStatus ? `<p>Награда · ${auctionRedemptionLabels[auction.redemptionStatus]}</p>` : ""}
      ${auction.phase === "open" && !auction.isLeader && auction.minimumBid <= 100_000_000 ? `<form class="auction-bid-form" data-bid-for="${auctionEscape(auction.id)}">
        <label class="form-field"><span>Ставка, от ${auctionPoints.format(auction.minimumBid)} баллов</span>
        <input class="field" name="amount" type="number" inputmode="numeric" min="${auction.minimumBid}" max="100000000" value="${auction.minimumBid}" required></label>
        <button class="btn" type="submit">Сделать ставку</button></form>` : ""}</article>`;
  }).join("");
  return `${cards ? `<div class="grid grid-3">${cards}</div>` : "<p>Доступных аукционов пока нет.</p>"}
    <div class="library-actions">${offset ? `<button type="button" class="small-btn" data-auction-page="0">На первую страницу</button>` : ""}
    ${next != null ? `<button type="button" class="small-btn" data-auction-page="${next}">Далее</button>` : ""}</div>`;
}

export function attachStaffAuctions(host, api, employeeId, initialBalance, afterBid, notify) {
  if (!host) return;
  const list = host.querySelector("[data-auction-list]");
  const message = host.querySelector("[data-auction-message]");
  let offset = 0, busy = false, updating = false, hasLive = false;

  async function load(page = offset, background = false) {
    if (updating) return;
    updating = true;
    try {
      const { auctions, next, balance } = await api(`${auctionEmployeePath}?offset=${page}`);
      if (!host.isConnected || busy) return;
      if (background && list.contains(document.activeElement)) return;
      if (balance !== initialBalance) { await afterBid(); return; }
      offset = page;
      hasLive = auctions.some(auction => auction.status === "active");
      list.innerHTML = auctionCards(auctions, next, offset);
    } finally { updating = false; }
  }

  host.addEventListener("click", event => {
    const button = event.target.closest("[data-auction-reload],[data-auction-page]");
    if (!button || busy) return;
    message.textContent = "";
    void load(button.dataset.auctionPage == null ? offset : Number(button.dataset.auctionPage)).catch(error => { message.textContent = error.message; });
  });

  host.addEventListener("submit", async event => {
    const form = event.target;
    if (!form.matches("[data-bid-for]")) return;
    event.preventDefault();
    if (busy) return;
    const amount = Number(form.elements.amount.value);
    if (!confirm(`Зарезервировать ${auctionPoints.format(amount)} баллов для ставки?`)) return;
    const button = form.querySelector('button[type="submit"]');
    busy = button.disabled = true;
    const id = form.dataset.bidFor;
    const storageKey = `rm-auction:${employeeId}:${id}:${amount}`;
    try {
      const requestKey = sessionStorage.getItem(storageKey) || [...crypto.getRandomValues(new Uint8Array(16))]
        .map(byte => byte.toString(16).padStart(2, "0")).join("");
      sessionStorage.setItem(storageKey, requestKey);
      const response = await api(`${auctionEmployeePath}/${id}/bids`, { method: "POST", body: JSON.stringify({ requestKey, amount }) });
      sessionStorage.removeItem(storageKey);
      notify(response.replay ? "Эта ставка уже принята" : "Ставка принята. Баллы зарезервированы");
      await afterBid();
    } catch (error) {
      if (error.status >= 400 && error.status < 500) sessionStorage.removeItem(storageKey);
      message.textContent = error.message;
      if (error.status === 409) setTimeout(() => void load().catch(() => {}), 0);
    } finally { button.disabled = busy = false; }
  });

  void load().catch(error => { message.textContent = error.message; });
  const timer = setInterval(() => {
    if (!host.isConnected) clearInterval(timer);
    else if (hasLive && !busy && !document.hidden && !list.contains(document.activeElement)) void load(offset, true).catch(() => {});
  }, 10_000);
}
