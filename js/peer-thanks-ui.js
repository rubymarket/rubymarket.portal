import { attachColleaguePicker, colleagueDetails, renderColleaguePicker } from "./colleague-picker.js";
import { colleagueDisplayName } from "./colleague-name.js";
import { updateList } from "./list-motion.js";

const thanksPath = "/api/portal/thanks";
const thanksAdminPath = "/api/portal/manage/thanks";
const thanksDate = new Intl.DateTimeFormat("ru-RU", { dateStyle:"medium", timeZone:"Asia/Almaty" });

export function renderPeerThanksPanel(icon) {
  return `<section class="dashboard-thanks-card" data-dashboard-thanks-card aria-labelledby="dashboard-thanks-title">
    <div class="home-thanks-compose"><span class="home-thanks-heart" aria-hidden="true">${icon("thanks-heart")}</span><div><h3>Сказать спасибо</h3>
      <p>Отметьте вклад коллеги в общее дело</p></div>
      <button class="btn" type="button" data-thanks-compose disabled aria-label="Поблагодарить коллегу">
        <span class="thanks-label-desktop">Поблагодарить коллегу</span><span class="thanks-label-mobile">${icon("send")} Сказать спасибо</span></button></div>
    <div class="home-thanks-feed-card"><h3 id="dashboard-thanks-title" tabindex="-1">Лента благодарностей</h3>
    <button class="text-link mobile-thanks-expand" type="button" data-mobile-thanks aria-controls="staff-thanks-feed" aria-expanded="false">Вся лента →</button>
    <div class="staff-animated-list" data-thanks-results>
    <div class="social-segment thanks-filter" role="group" aria-label="Лента благодарностей">
      <button type="button" data-thanks-view="team" aria-pressed="true">Все</button>
      <button type="button" data-thanks-view="mine" aria-pressed="false">Мои</button>
    </div>
    <p data-thanks-status role="status"></p>
    <ol class="thanks-feed" id="staff-thanks-feed" data-thanks-feed></ol>
    <button class="small-btn" type="button" data-thanks-next hidden>Показать ещё</button></div></div>
    <dialog class="thanks-dialog" aria-labelledby="thanks-dialog-title" data-thanks-dialog>
      <div class="section-title"><h2 id="thanks-dialog-title">Сказать спасибо</h2>
        <button type="button" class="small-btn" data-thanks-close>Закрыть</button></div>
      <form data-thanks-form>
        ${renderColleaguePicker("thanks-suggestions", "ФИО коллеги")}
        <label class="form-field"><span>За что вы благодарите коллегу?</span>
          <textarea class="field" name="message" required maxlength="500" rows="4"></textarea></label>
        <label class="form-field" data-thanks-points hidden><span>Баллы Ruby</span>
          <input class="field" name="points" type="number" min="0" step="1" value="0"></label>
        <label data-thanks-visibility hidden><input type="checkbox" name="team"> Опубликовать в ленте подразделения</label>
        <button class="btn" type="submit">Проверить</button>
      </form>
      <div data-thanks-preview hidden></div>
      <p data-thanks-dialog-status role="status"></p>
    </dialog></section>`;
}

function thanksEntry(item, escape, {fullNames = false} = {}) {
  const sender = fullNames ? item.sender : colleagueDisplayName(item.sender);
  const recipient = fullNames ? item.recipient : colleagueDisplayName(item.recipient);
  const initials = sender.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase();
  return `<div class="home-thanks-entry"><span class="home-thanks-initials" aria-hidden="true">${escape(initials)}</span>
    <div><p class="thanks-people"><strong>${escape(sender)}</strong> → ${escape(recipient)}</p>
    ${item.message ? `<p class="thanks-message">${escape(item.message)}</p>` : ""}
    <time datetime="${escape(item.createdAt)}">${thanksDate.format(new Date(item.createdAt))}</time></div></div>`;
}

export function attachPeerThanksPanel(host, api, escape, focusHistory, onBalance, employeeId) {
  if (!host) return;
  const find = selector => host.querySelector(selector);
  const status = find("[data-thanks-status]");
  const feed = find("[data-thanks-feed]");
  const results = find("[data-thanks-results]");
  const compose = find("[data-thanks-compose]");
  const nextButton = find("[data-thanks-next]");
  const teamButton = find('[data-thanks-view="team"]');
  const mineButton = find('[data-thanks-view="mine"]');
  const dialog = find("[data-thanks-dialog]");
  const form = find("[data-thanks-form]");
  const formStatus = find("[data-thanks-dialog-status]");
  const previewHost = find("[data-thanks-preview]");
  let sameUnit = false, teamEnabled = false;
  let view = focusHistory ? "mine" : "team", next = null, request = 0;
  const filterPreference = `rm-staff-thanks-filter:${employeeId}`;
  try { if (sessionStorage.getItem(filterPreference) === "mine") view = "mine"; } catch {}
  let loading = false, posting = false, preview = null;
  function updateFilter() {
    teamButton.setAttribute("aria-pressed", String(view === "team"));
    mineButton.setAttribute("aria-pressed", String(view === "mine"));
  }

  async function load(append = false, message = "", animate = false, reuseOnReturn = false) {
    const id = ++request;
    loading = true;
    nextButton.disabled = true;
    try {
      const params = new URLSearchParams({ view });
      if (append && next) params.set("before", next);
      const data = await api(`${thanksPath}?${params}`,{reuseOnReturn});
      if (id !== request || !host.isConnected) return;
      if (!data.teamEnabled && view === "team") {
        view = "mine";
        return await load(false,message,animate);
      }
      compose.disabled = !data.enabled;
      const social = host.closest("[data-dashboard-social]");
      if (social) {
        social.querySelector("[data-social-compose]").disabled = !data.enabled;
        if (!append) social.querySelector("[data-social-thanks-count]").textContent = data.total ?? 0;
      }
      teamButton.hidden = !data.teamEnabled;
      updateFilter();
      find("[data-thanks-points]").hidden = !data.transferEnabled;
      teamEnabled = data.teamEnabled;
      find("[data-thanks-visibility]").hidden = !teamEnabled || !sameUnit;
      next = data.next;
      const rows = data.items.map(item => `<li>${thanksEntry(item,escape)}
        ${view === "mine" ? `<small>${item.visibility === "unit" && !item.hiddenAt ? "В ленте команды" : "Личная благодарность"}${item.points ? ` · ${escape(item.points)} балл(ов) Ruby` : ""}</small>
          ${item.visibility === "unit" && !item.hiddenAt ? `<button class="text-link" type="button" data-thanks-private="${escape(item.id)}">Убрать из ленты</button>` : ""}` : ""}</li>`).join("");
      updateList(results,()=>{
        nextButton.hidden = !next;
        if (append) feed.insertAdjacentHTML("beforeend", rows);
        else feed.innerHTML = rows;
        status.textContent = message || (!data.enabled ? "Отправка благодарностей приостановлена."
          : feed.children.length ? "" : view === "team" ? "В подразделении пока нет публикаций." : "У вас пока нет благодарностей.");
      },animate);
    } catch (error) {
      if (id === request && host.isConnected) {
        if (append && error.status === 404) return await load(false,"Лента обновлена.");
        status.textContent = error.message;
      }
    } finally {
      if (id === request) { loading = false; nextButton.disabled = false; }
    }
  }

  function resetPreview() {
    preview = null;
    previewHost.hidden = true;
    previewHost.replaceChildren();
    form.hidden = false;
  }
  const picker = attachColleaguePicker(form, {
    api, endpoint: thanksPath + "/colleagues", escape,
    onChange(recipient) {
      sameUnit = Boolean(recipient?.sameUnit);
      find("[data-thanks-visibility]").hidden = !teamEnabled || !sameUnit;
      if (!sameUnit) form.elements.team.checked = false;
      if (recipient) form.elements.message.focus();
    },
  });
  compose.addEventListener("click", () => {
    form.reset();
    formStatus.textContent = "";
    resetPreview();
    dialog.showModal();
  });
  find("[data-thanks-close]").addEventListener("click", () => { if (!posting) dialog.close(); });
  dialog.addEventListener("cancel", event => { if (posting) event.preventDefault(); });
  dialog.addEventListener("close", picker.close);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (posting) return;
    const selected = picker.selected();
    if (!selected) return;
    posting = true;
    formStatus.textContent = "";
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const {message,points,team} = form.elements;
      preview = await api(`${thanksPath}/preview`, { method:"POST", body:JSON.stringify({
        recipientId:selected.id, message:message.value, points:find("[data-thanks-points]").hidden ? 0 : Number(points.value),
        visibility:team.checked && !find("[data-thanks-visibility]").hidden ? "unit" : "private",
      }) });
      const details = colleagueDetails({...selected,department:preview.department,position:preview.position});
      previewHost.innerHTML = `<p><strong>${escape(preview.name)}</strong>${details ? `<br><small>${escape(details)}</small>` : ""}</p>
        <p class="thanks-message">${escape(preview.message)}</p>
        <p>${preview.visibility === "unit" ? "Публикация в подразделении" : "Личная благодарность"}</p>
        ${preview.points ? `<p>К переводу ${escape(preview.points)} балл(ов). После перевода останется ${escape(preview.balanceAfter)}.</p>` : ""}
        <div class="library-actions"><button class="btn" type="button" data-thanks-send>Отправить</button>
        <button class="small-btn" type="button" data-thanks-edit>Изменить</button></div>`;
      previewHost.hidden = false;
      form.hidden = true;
      previewHost.querySelector("[data-thanks-send]").focus();
    } catch (error) { formStatus.textContent = error.message; }
    finally { posting = false; button.disabled = false; }
  });
  previewHost.addEventListener("click", async event => {
    if (posting || !preview) return;
    if (event.target.closest("[data-thanks-edit]")) {
      resetPreview();
      form.elements.message.focus();
      return;
    }
    const button = event.target.closest("[data-thanks-send]");
    if (!button) return;
    posting = true;
    button.disabled = true;
    formStatus.textContent = "";
    try {
      const result = await api(`${thanksPath}/confirm`, { method:"POST", body:JSON.stringify({id:preview.id}) });
      if (!host.isConnected) return;
      if (Number.isSafeInteger(result.balance)) onBalance(result.balance);
      dialog.close();
      view = "mine";
      await load(false,"Благодарность отправлена.");
    } catch (error) {
      formStatus.textContent = error.message;
      if ([400,403,404,409].includes(error.status)) resetPreview();
    } finally { posting = false; button.disabled = false; }
  });
  feed.addEventListener("click", async event => {
    const button = event.target.closest("[data-thanks-private]");
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
      await api(`${thanksPath}/${button.dataset.thanksPrivate}/privatize`, { method:"POST", body:"{}" });
      await load(false,"Благодарность убрана из ленты.");
      mineButton.focus({preventScroll:true});
    } catch (error) { status.textContent = error.message; button.disabled = false; }
  });
  for (const button of [teamButton,mineButton]) button.addEventListener("click", () => {
    if (view === button.dataset.thanksView && !status.textContent) return;
    view = button.dataset.thanksView;
    updateFilter();
    try { sessionStorage.setItem(filterPreference,view); } catch {}
    void load(false,"",true);
  });
  nextButton.addEventListener("click", () => { if (!loading) void load(true,"",true); });
  const mobileFeed = find("[data-mobile-thanks]");
  mobileFeed.addEventListener("click",()=>{
    let expanded;
    updateList(results,()=>{ expanded = host.classList.toggle("mobile-thanks-open"); },true);
    mobileFeed.setAttribute("aria-expanded",String(expanded));
    mobileFeed.textContent = expanded ? "Свернуть" : "Вся лента →";
  });
  if (focusHistory) {
    host.classList.add("mobile-thanks-open");
    mobileFeed.setAttribute("aria-expanded","true");
    mobileFeed.textContent = "Свернуть";
  }
  void load(false,"",false,true);
  if (focusHistory) find("#dashboard-thanks-title").focus();
}

export function renderPeerThanksManagement({ readOnly = false } = {}) {
  return `<section class="card settings-card" data-manage-thanks>
    ${readOnly ? "" : `<form class="thanks-settings" data-thanks-settings hidden>
      <label class="toggle-row"><strong>Разрешить отправку благодарностей</strong><input type="checkbox" name="enabled"></label>
      <label class="toggle-row"><strong>Показывать ленту подразделения</strong><input type="checkbox" name="teamEnabled"></label>
      <label class="form-field"><span>Лимит благодарностей на сотрудника в день</span>
        <input class="field" name="maxPerDay" type="number" min="1" max="100" required></label>
      <button class="btn" type="submit">Сохранить настройки</button>
    </form>`}
    <p data-thanks-management-status role="status">Загружаем благодарности…</p>
    <h3>Журнал благодарностей</h3>
    ${readOnly ? "" : "<p>Скрытие публикации сохраняет историю участников и проведённый перевод баллов.</p>"}
    <form class="form-grid" data-thanks-filter><label class="form-field"><span>ФИО, ID сотрудника или номер перевода</span>
      <input class="field" name="query" type="search" maxlength="140"></label><div><button class="small-btn" type="submit">Найти</button></div></form>
    <ol class="thanks-feed" data-thanks-log></ol>
    <button class="small-btn" data-thanks-more type="button" hidden>Показать ещё</button>
  </section>`;
}

export function attachPeerThanksManagement(host, api, escape) {
  if (!host) return;
  const form = host.querySelector("[data-thanks-settings]");
  const filter = host.querySelector("[data-thanks-filter]");
  const status = host.querySelector("[data-thanks-management-status]");
  const log = host.querySelector("[data-thanks-log]");
  const more = host.querySelector("[data-thanks-more]");
  let revision, next, query = "", request = 0, loading = false;
  async function load(append = false, message = "") {
    const id = ++request;
    loading = true;
    try {
      const params = new URLSearchParams({q:query});
      if (append && next) params.set("before",next);
      const data = await api(`${thanksAdminPath}?${params}`);
      if (id !== request || !host.isConnected) return;
      if (form && revision === undefined) {
        revision = data.settings.revision;
        form.elements.enabled.checked = data.settings.enabled;
        form.elements.teamEnabled.checked = data.settings.teamEnabled;
        form.elements.maxPerDay.value = data.settings.maxPerDay;
        form.hidden = false;
      }
      next = data.next;
      more.hidden = !next;
      const rows = data.items.map(item => `<li>${thanksEntry(item,escape,{fullNames:true})}
        <small>${item.visibility === "private" ? "Личная" : item.hiddenAt ? "Скрыта из ленты" : "В ленте подразделения"}</small>
        ${item.transferId ? `<small>Перевод ${escape(item.transferId)}</small>` : ""}
        ${item.hiddenReason ? `<small>Причина: ${escape(item.hiddenReason)}</small>` : ""}
        ${form && item.visibility === "unit" && !item.hiddenAt ? `<details><summary>Скрыть из ленты</summary>
          <form data-thanks-hide="${escape(item.id)}"><label class="form-field"><span>Причина скрытия</span>
          <textarea class="field" name="reason" required maxlength="400" rows="2"></textarea></label>
          <button class="small-btn" type="submit">Подтвердить скрытие</button></form></details>` : ""}</li>`).join("");
      if (append) log.insertAdjacentHTML("beforeend",rows);
      else log.innerHTML = rows;
      status.textContent = message || (log.children.length ? "" : "Благодарности не найдены.");
    } catch (error) { if (id === request) status.textContent = error.message; }
    finally { if (id === request) loading = false; }
  }
  form?.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    if (button.disabled) return;
    button.disabled = true;
    try {
      const {enabled,teamEnabled,maxPerDay} = form.elements;
      const result = await api(`${thanksAdminPath}/settings`, { method:"PUT", body:JSON.stringify({
        enabled:enabled.checked, teamEnabled:teamEnabled.checked, maxPerDay:Number(maxPerDay.value), revision,
      }) });
      revision = result.settings.revision;
      status.textContent = "Настройки благодарностей сохранены.";
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
  filter.addEventListener("submit", event => {
    event.preventDefault();
    query = filter.elements.query.value.trim();
    void load();
  });
  more.addEventListener("click", () => { if (!loading) void load(true); });
  log.addEventListener("submit", async event => {
    const moderation = event.target.closest("[data-thanks-hide]");
    if (!moderation) return;
    event.preventDefault();
    const button = moderation.querySelector("button");
    button.disabled = true;
    try {
      await api(`${thanksAdminPath}/${moderation.dataset.thanksHide}/hide`, {
        method:"POST", body:JSON.stringify({reason:moderation.elements.reason.value}),
      });
      await load(false,"Публикация скрыта.");
      status.tabIndex = -1;
      status.focus({preventScroll:true});
    } catch (error) { status.textContent = error.message; button.disabled = false; }
  });
  void load();
}
