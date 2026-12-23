import { attachPeerThanksPanel, renderPeerThanksPanel } from "./peer-thanks-ui.js";
import { colleagueDisplayName } from "./colleague-name.js";
import { updateList } from "./list-motion.js";

const staffBirthdayPath = "/api/portal/calendar/birthdays";
const birthdayPolicyPath = "/api/portal/manage/calendar/birthdays";
const birthdayDate = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" });
let detachBirthdayRefresh = null;
const socialPreference = "rm-staff-social-collapsed";

export function detachStaffBirthdayPanel() {
  detachBirthdayRefresh?.();
}

export function renderStaffBirthdayPanel(icon) {
  const cake = `<span class="home-birthday-cake" aria-hidden="true">${icon("birthday-cake")}</span>`;
  return `<aside class="dashboard-social" aria-label="Коллеги" data-dashboard-social>
    <div class="social-toolbar">
      <h2 class="social-team-title">Коллеги</h2>
      <button type="button" class="small-btn social-toggle" data-social-toggle aria-controls="staff-social-content" aria-expanded="true" aria-label="Свернуть правую панель">
        <span aria-hidden="true">${icon("double-chevron")}</span></button>
    </div>
    <div class="social-body" id="staff-social-content">
      <div class="social-rail-slot"><div class="social-rail" inert>
        <button type="button" class="small-btn" data-social-open="birthdays" aria-label="Открыть дни рождения">${icon("birthday-cake")}<span data-social-birthday-count>0</span></button>
        <button type="button" class="small-btn" data-social-compose aria-label="Поблагодарить коллегу" disabled>${icon("thanks-heart")}</button>
        <button type="button" class="small-btn" data-social-open="thanks" aria-label="Открыть ленту благодарностей">${icon("thanks-feed")}<span data-social-thanks-count>0</span></button>
      </div></div>
      <div class="social-content-slot"><div class="social-content">
    <section class="card settings-card dashboard-social-card">
      <div class="dashboard-social-header"><h2>${cake}<span>Дни рождения</span></h2></div>
      <div class="mobile-birthday-row">
        ${cake}
        <div><h3>Дни рождения</h3><p data-mobile-birthday-next role="status">Загружаем список…</p></div>
        <button type="button" class="text-link" data-mobile-birthdays aria-label="Все дни рождения" aria-expanded="false" aria-controls="birthday-details" hidden>Все ›</button>
      </div>
      <div id="birthday-details" class="birthday-details"><div class="birthday-details-inner">
      <div class="social-segment" data-birthday-filter role="group" aria-label="Чьи дни рождения показывать" hidden>
        <button type="button" data-birthday-view="company" aria-pressed="false">Все</button>
        <button type="button" data-birthday-view="unit" aria-pressed="true">Своё подразделение</button>
      </div>
      <div class="staff-animated-list" data-birthday-results>
        <p data-birthday-panel-status role="status">Загружаем список…</p><div id="staff-birthday-list" data-birthday-panel-items></div>
        <button class="text-link birthday-all-link" data-birthday-page="0" data-birthday-expand type="button"
          aria-controls="staff-birthday-list" aria-expanded="false" hidden>Все дни рождения ${icon("next")}</button>
      </div>
      <span class="birthday-greet-feedback" data-birthday-greet-feedback role="status"></span>
      </div></div>
    </section>${renderPeerThanksPanel(icon)}</div></div></div>
  </aside>`;
}

export function attachStaffBirthdayPanel(host, api, escape, {focusThanks,employeeId,onBalance,icon}) {
  if (!host) return;
  detachBirthdayRefresh?.();
  const status = host.querySelector("[data-birthday-panel-status]");
  const items = host.querySelector("[data-birthday-panel-items]");
  const results = host.querySelector("[data-birthday-results]");
  const expand = host.querySelector("[data-birthday-expand]");
  const filter = host.querySelector("[data-birthday-filter]");
  const toggle = host.querySelector("[data-social-toggle]");
  const layout = host.closest(".staff-dashboard-layout");
  const compact = host.querySelector(".social-rail");
  const panels = host.querySelectorAll(".dashboard-social-card,.home-thanks-compose,.home-thanks-feed-card");
  const mobile = matchMedia("(max-width: 767px)");
  const mobileBirthdayButton = host.querySelector("[data-mobile-birthdays]");
  const mobileBirthdayNext = host.querySelector("[data-mobile-birthday-next]");
  let collapsed = false;
  const preference = `${socialPreference}:${employeeId}`;
  try { collapsed = localStorage.getItem(preference) === "true"; } catch {}
  function applyStaffSocialLayout() {
    const value = collapsed && !mobile.matches;
    layout.classList.toggle("social-collapsed",value);
    compact.inert = !value;
    for (const panel of panels) panel.inert = value;
    toggle.setAttribute("aria-expanded",String(!value));
    toggle.setAttribute("aria-label",value ? "Развернуть правую панель" : "Свернуть правую панель");
  }
  function setCollapsed(value) {
    collapsed = value;
    applyStaffSocialLayout();
    try { localStorage.setItem(preference,String(value)); } catch {}
  }
  mobile.addEventListener("change",applyStaffSocialLayout);
  setCollapsed(collapsed && !focusThanks);
  let view = "unit";
  const filterPreference = `rm-staff-birthday-filter:${employeeId}`;
  try { if (sessionStorage.getItem(filterPreference) === "company") view = "company"; } catch {}
  let request = 0, activeOffset = 0, showExpanded = false, lastLoad = 0;
  const greetingSent = "Поздравление отправлено";
  function updateFilter() {
    for (const button of filter.querySelectorAll("[data-birthday-view]")) {
      button.setAttribute("aria-pressed",String(button.dataset.birthdayView === view));
    }
  }
  function row(item) {
    const date = item.today ? "Сегодня" : birthdayDate.format(new Date(Date.UTC(2000,item.month - 1,item.day)));
    const name = colleagueDisplayName(item.name);
    const initials = name.split(" ").slice(0,2).map(part=>part[0]).join("");
    return `<li><span class="avatar birthday-avatar" aria-hidden="true">${escape(item.avatar || initials)}</span>
      <div><strong>${escape(name)}${item.self ? ' <span class="birthday-self">(вы)</span>' : ""}</strong><small class="birthday-date">${escape(date)}</small>
      ${item.department ? `<small class="birthday-meta">${escape(item.department)}</small>` : ""}
      ${item.position ? `<small class="birthday-meta">${escape(item.position)}</small>` : ""}
      </div>${item.today && (item.canGreet || item.greeted) ?
        `<button class="birthday-greet" type="button" data-birthday-greet="${escape(item.id)}" ${item.greeted ? 'aria-disabled="true"' : ""}
          aria-label="${item.greeted ? greetingSent : `Поздравить: ${escape(name)}`}">
          <span class="birthday-greet-icon" aria-hidden="true">${item.greeted ? icon("check") :
            '<img src="./birthday-popper.png" width="649" height="601" alt="" draggable="false">'}</span>
          <span class="birthday-greet-tooltip" aria-hidden="true">${item.greeted ? greetingSent : "Поздравить с днём рождения"}</span>
        </button>` : ""}</li>`;
  }
  async function load(offset = 0, expanded = false, animate = false, reuseOnReturn = false) {
    const id = ++request;
    lastLoad = Date.now();
    showExpanded = expanded;
    if (!items.firstElementChild) status.textContent = "Загружаем список…";
    try {
      const data = await api(`${staffBirthdayPath}?${new URLSearchParams({offset,view})}`,{reuseOnReturn});
      if (id !== request || !host.isConnected) return;
      if (offset && !data.items.length && data.enabled) { await load(0,true,animate); return; }
      const focusInItems = items.contains(document.activeElement);
      const focusOnExpand = document.activeElement === expand;
      activeOffset = offset;
      expand.setAttribute("aria-expanded",String(expanded && data.enabled));
      host.querySelector("[data-social-birthday-count]").textContent = data.total ?? 0;
      filter.hidden = !data.enabled || !data.companyAvailable;
      if (data.audience) view = data.audience;
      updateFilter();
      mobileBirthdayButton.hidden = !data.enabled;
      if (!data.enabled) {
        expand.hidden = true;
        items.innerHTML = "";
        mobileBirthdayNext.textContent = status.textContent = "Список скрыт настройками видимости.";
        return;
      }
      if (!offset) {
        const next = data.items[0];
        mobileBirthdayNext.textContent = !next ? "Ближайших дней рождения нет." : next.today
          ? "Есть именинники сегодня" : `Ближайший день рождения: ${birthdayDate.format(new Date(Date.UTC(2000,next.month-1,next.day)))}`;
      }
      const shown = expanded ? data.items : data.items.slice(0,3);
      const list = shown.length ? `<ul class="dashboard-birthdays">${shown.map(row).join("")}</ul>` : "";
      const controls = expanded ? `<div class="library-actions birthday-list-actions">
        <button class="small-btn" data-birthday-page="${offset ? Math.max(0,offset - 12) : "compact"}" type="button">${offset ? "Назад" : "Свернуть список"}</button>
        ${data.nextOffset !== null ? `<button class="small-btn" data-birthday-page="${data.nextOffset}" type="button">Дальше</button>` : ""}
        </div>` : "";
      updateList(results,()=>{
        expand.hidden = !data.items.length || expanded;
        status.textContent = shown.length ? "" : "Ближайших дней рождения нет.";
        items.innerHTML = list+controls;
      },animate);
      if (focusInItems || focusOnExpand) {
        const target = expanded ? items.querySelector("[data-birthday-page]") : expand;
        if (target && !target.hidden) target.focus({preventScroll:true});
      }
    } catch (error) { if (id === request) mobileBirthdayNext.textContent = status.textContent = error.message; }
  }
  host.addEventListener("click", async event => {
    if (event.target.closest("[data-mobile-birthdays]")) {
      const expanded = host.classList.toggle("mobile-birthdays-open");
      mobileBirthdayButton.setAttribute("aria-expanded",String(expanded));
      mobileBirthdayButton.setAttribute("aria-label",expanded ? "Свернуть дни рождения" : "Все дни рождения");
      mobileBirthdayButton.textContent = expanded ? "Свернуть" : "Все ›";
      await load(0,expanded,true);
      return;
    }
    if (event.target.closest("[data-social-toggle]")) {
      layout.classList.add("social-animate");
      setCollapsed(!collapsed);
      return;
    }
    if (event.target.closest("[data-social-compose]")) {
      host.querySelector("[data-thanks-compose]").click();
      return;
    }
    const destination = event.target.closest("[data-social-open]");
    if (destination) {
      layout.classList.add("social-animate");
      setCollapsed(false);
      const heading = host.querySelector(destination.dataset.socialOpen === "birthdays" ? ".dashboard-social-header h2" : "#dashboard-thanks-title");
      heading.tabIndex = -1;
      heading.focus();
      return;
    }
    const tab = event.target.closest("[data-birthday-view]");
    if (tab) {
      view = tab.dataset.birthdayView;
      updateFilter();
      try { sessionStorage.setItem(filterPreference,view); } catch {}
      await load(0,showExpanded,true);
      return;
    }
    const page = event.target.closest("[data-birthday-page]");
    if (page) {
      const target = page.dataset.birthdayPage;
      await load(target === "compact" ? 0 : Number(target), target !== "compact",true);
      return;
    }
    const button = event.target.closest("[data-birthday-greet]");
    if (!button || button.disabled || button.getAttribute("aria-disabled") === "true") return;
    button.disabled = true;
    try {
      await api(`${staffBirthdayPath}/greet`, { method:"POST", body:JSON.stringify({ recipientId:button.dataset.birthdayGreet }) });
      button.querySelector(".birthday-greet-icon").innerHTML = icon("check");
      button.querySelector(".birthday-greet-tooltip").textContent = greetingSent;
      button.setAttribute("aria-disabled","true");
      button.setAttribute("aria-label",greetingSent);
      host.querySelector("[data-birthday-greet-feedback]").textContent = greetingSent;
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
  host.querySelector("[data-thanks-dialog]").addEventListener("close",()=>{
    const compose = host.querySelector("[data-social-compose]");
    if (collapsed && !mobile.matches && !compose.disabled) compose.focus({preventScroll:true});
  });
  attachPeerThanksPanel(host.querySelector("[data-dashboard-thanks-card]"),api,escape,focusThanks,onBalance,employeeId);
  const refresh = () => {
    if (!host.isConnected) {
      detachBirthdayRefresh?.();
      return;
    }
    if (!document.hidden && !items.contains(document.activeElement) && !items.querySelector("[data-birthday-greet]:disabled") &&
        Date.now() - lastLoad >= 60_000) void load(activeOffset,showExpanded);
  };
  const timer = setInterval(refresh,5 * 60_000);
  document.addEventListener("visibilitychange",refresh);
  detachBirthdayRefresh = () => {
    clearInterval(timer);
    mobile.removeEventListener("change",applyStaffSocialLayout);
    document.removeEventListener("visibilitychange",refresh);
    detachBirthdayRefresh = null;
  };
  void load(0,false,false,true);
}

export function renderBirthdayPolicy() {
  return `<section class="card settings-card">
    <h3>Дни рождения на главной</h3><p>Показываются только сотрудники, которые разрешили публикацию в своих настройках.</p>
    <form class="form-grid" data-birthday-policy>
      <label class="check-field"><input type="checkbox" name="enabled"> Показывать дни рождения на главной</label>
      <label class="form-field"><span>Аудитория</span><select class="select" name="audience"><option value="unit">Своё подразделение</option><option value="company">Вся компания</option></select></label>
      <label class="form-field"><span>Дней в списке</span><input class="field" type="number" name="days" min="1" max="60" required></label>
      <button class="btn" type="submit" disabled>Сохранить настройки панели</button>
    </form><p role="status" data-birthday-policy-status>Загружаем настройки…</p>
  </section>`;
}

export function attachBirthdayPolicy(host, api) {
  const form = host.querySelector("[data-birthday-policy]");
  const message = host.querySelector("[data-birthday-policy-status]");
  const button = form.querySelector("button");
  let revision;
  const fill = settings => {
    revision = settings.revision;
    form.elements.enabled.checked = settings.enabled;
    form.elements.audience.value = settings.audience;
    form.elements.days.value = settings.days;
    button.disabled = false;
  };
  void api(birthdayPolicyPath).then(settings => { fill(settings); message.textContent = ""; })
    .catch(error => { message.textContent = error.message; });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      fill(await api(birthdayPolicyPath, { method:"PUT", body:JSON.stringify({ revision,
        enabled:form.elements.enabled.checked, audience:form.elements.audience.value, days:Number(form.elements.days.value) }) }));
      message.textContent = "Настройки панели сохранены.";
    } catch (error) { message.textContent = error.message; }
    finally { button.disabled = false; }
  });
}
