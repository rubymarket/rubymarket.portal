import { bindRecommendationStarts } from "./recommendations-ui.js";
import { loadProfileCertificates, renderProfileCertificates } from "./learning-certificates-ui.js";
import { attachProfileAchievements, renderProfileAchievements } from "./digital-achievements-ui.js";
import { attachStaffBirthdayPanel, detachStaffBirthdayPanel, renderStaffBirthdayPanel } from "./staff-birthday-panel-ui.js";
import { openWeeklyReview } from "./learning-weekly-ui.js";
import { attachProfileSessions } from "./profile-sessions-ui.js";
import { libraryMaterialHref } from "./library-search.js";
import { knowledgeLegend, knowledgeRing } from "./learning-personal-ui.js";
import { attachRubyCrystal } from "./ruby-crystal.js";
import { newsCards, bindNewsActions, attachNewsShowcase, openNewsArticle } from "./news-ui.js";
export { renderStaffNewsAdmin, attachStaffNewsAdmin } from "./news-editor-ui.js";

const staffPortalEscape = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const publicationDate = value => {
  if (!value) return "—";
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? time.toLocaleDateString("ru-RU", { timeZone: "Asia/Almaty" }) : value;
};
const dashboardRefreshInterval = 60_000;
let dashboardRefreshCleanup;
let newsShowcaseCleanup;

const portalIconPaths = {
  home:'<path d="m3 10 9-7 9 7v10h-6v-6H9v6H3z"/>',
  learning:'<path d="m2 9 10-5 10 5-10 5zm4 2v6c3 3 9 3 12 0v-6m4-2v6"/>',
  library:'<path d="M12 6c-3-2-6-3-10-2v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-4-1-7 0-10 2v15"/>',
  link:'<path d="M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2"/>',
  tasks:'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="m8 12 3 3 5-6"/>',
  reports:'<path d="M4 12h4v8H4zm6-4h4v12h-4zm6-5h4v17h-4z"/>',
  motivation:'<path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/>',
  admin:'<circle cx="12" cy="12" r="3"/><path d="m10 2-.6 2.7-1.6.9-2.6-.8-2 3.4 2 1.9v1.8l-2 1.9 2 3.4 2.6-.8 1.6.9.6 2.7h4l.6-2.7 1.6-.9 2.6.8 2-3.4-2-1.9v-1.8l2-1.9-2-3.4-2.6.8-1.6-.9L14 2z" transform="translate(0 1)"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  bell:'<path d="M9 20c1 2 5 2 6 0M4 17h16l-2-3v-4a6 6 0 1 0-12 0v4z"/>',
  chevron:'<path d="m6 9 6 6 6-6"/>',
  calendar:'<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4m8-4v4"/>',
  "birthday-cake":'<path d="M2 21.5h20M3.5 21.5V12a2.5 2.5 0 0 1 2.5-2.5h12a2.5 2.5 0 0 1 2.5 2.5v9.5M3.5 14q2.8 4 5.7 0 2.8 4 5.6 0 2.9 4 5.7 0M7 9.5V6.7M12 9.5V6M17 9.5V6.7M7 3.7q-.5-.7.3-1.5M12 3q-.5-.7.3-1.5M17 3.7q-.5-.7.3-1.5"/>',
  "thanks-feed":'<path d="M7 3h10a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5h-6l-5.5 4v-4.25A5 5 0 0 1 2 13V8a5 5 0 0 1 5-5Z"/><path d="M7.5 10.5h.2m4.2 0h.2m4.2 0h.2"/>',
  "double-chevron":'<path d="m5 6 6 6-6 6m8-12 6 6-6 6"/>',
  play:'<path d="m7 4 13 8-13 8z"/>',
  ruby:'<path d="M6 4h12l4 6-10 11L2 10zm-4 6h20M8 4l-2 6 6 11 6-11-2-6"/>',
  person:'<circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
  identity:'<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="9" r="1.7"/><path d="M9 16a3 3 0 0 1 6 0"/>',
  sliders:'<path d="M3 7h8m4 0h6M3 17h3m4 0h11"/><circle cx="13" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  shield:'<path d="m12 3 7 3v5c0 4-3 8-7 10-4-2-7-6-7-10V6zM9 12l2 2 4-4"/>',
  logout:'<path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5m5-12 4 4-4 4m4-4H9"/>',
  more:'<circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/>',
  heart:'<path d="M20.8 4.6a5 5 0 0 0-7.1 0L12 6.3l-1.7-1.7a5 5 0 0 0-7.1 7.1L12 21l8.8-9.3a5 5 0 0 0 0-7.1z"/>',
  "thanks-heart":'<path d="M11 18.5C9.6 15.8 2.1 14.1 2.1 8.8c0-3.1 2.3-5.5 5.1-5.5 2.4 0 4.2 1.5 5 3.9 1-3 3.2-4.8 5.8-4.8 2.9 0 4.7 2.4 4.7 5.1 0 5-8.6 8.1-11.4 14.8"/>',
  send:'<path d="m22 2-7 20-4-9-9-4zM22 2 11 13"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
  trash:'<path d="M3 6h18M9 6V4h6v2m4 0-1 14H6L5 6m5 4v6m4-6v6"/>',
  fullscreen:'<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  exitFullscreen:'<path d="M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5"/>',
  check:'<path d="m5 12 4 4 10-10"/>',
  resize:'<path d="m5 19 14-14M12 19l7-7"/>',
  next:'<path d="m9 6 6 6-6 6"/>',
  previous:'<path d="m15 6-6 6 6 6"/>',
};

export function portalIcon(name) {
  return `<svg class="portal-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"
    stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${portalIconPaths[name] || ""}</svg>`;
}

export function detachStaffDashboardRefresh() {
  detachStaffBirthdayPanel();
  dashboardRefreshCleanup?.();
  dashboardRefreshCleanup = null;
  newsShowcaseCleanup?.();
  newsShowcaseCleanup = null;
}

export function staffAvatarText(employee) {
  return employee.avatar?.symbol || employee.fullName.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("");
}

export function renderStaffDashboard(employee) {
  const parts=employee?.fullName?.trim().split(/\s+/) ?? [];
  const firstName=parts[parts.length>=3 ? 1 : 0] || "";
  return `<div class="staff-dashboard-layout"><div id="staff-dashboard-data">
    <section class="home-masthead">
      <h1 tabindex="-1">Здравствуйте${firstName ? `, ${staffPortalEscape(firstName)}` : ""}</h1>
      <time class="home-today" data-home-today></time>
    </section>
    <section class="home-kpi-overview" aria-label="Мои показатели">
      <div class="staff-dashboard-stats">${renderDashboardStats(null)}</div>
    </section>
    <div data-home-content aria-busy="true"><div class="home-skeleton" aria-hidden="true"></div>
      <div class="home-skeleton home-skeleton-short" aria-hidden="true"></div><p class="home-loading" role="status">Загружаем сводку…</p></div>
    </div>
    ${renderStaffBirthdayPanel(portalIcon)}<div class="home-insights" data-home-insights></div></div>`;
}

export function renderStaffSearch() {
  return `<div class="staff-global-search" data-staff-search>
      <button class="icon-btn staff-mobile-search" type="button" data-mobile-search aria-label="Поиск по порталу"
        aria-controls="staff-search-form" aria-expanded="false">${portalIcon("search")}</button>
      <form class="home-search" id="staff-search-form" data-home-search role="search" aria-label="Поиск по порталу">
        <div class="home-search-frame">
          <div class="home-search-field">
            <label><span aria-hidden="true">${portalIcon("search")}</span><input type="search" name="query" maxlength="150"
              aria-label="Найти инструкцию, курс или новость" placeholder="Найти инструкцию, курс, новость…"
              aria-controls="home-search-results" aria-keyshortcuts="Alt+K" autocomplete="off"></label>
            <kbd aria-hidden="true">Alt + K</kbd>
          </div>
          <section id="home-search-results" class="home-search-results" aria-label="Результаты поиска" inert>
            <div class="home-search-results-clip"><div class="home-search-results-content">
              <p role="status" data-home-search-status></p><div data-home-search-items></div>
            </div></div>
          </section>
        </div>
      </form>
  </div>`;
}

export function attachStaffSearch(host,api) {
  const form=host.querySelector("[data-home-search]"), field=form.elements.query;
  const panel=host.querySelector("#home-search-results"), items=panel.querySelector("[data-home-search-items]");
  const status=panel.querySelector("[data-home-search-status]");
  let request, searchTimer;
  let searchLibrary;
  const mobileToggle = host.querySelector("[data-mobile-search]");
  function cancelSearch() {
    clearTimeout(searchTimer);
    request?.abort();
  }
  function clearSearch() {
    cancelSearch();
    field.value = "";
    panel.inert = true;
  }
  function setMobileSearch(open) {
    host.classList.toggle("mobile-search-open",open);
    mobileToggle.setAttribute("aria-expanded",String(open));
    if (open) field.focus();
    else {
      if (!searchLibrary) clearSearch();
      mobileToggle.focus();
    }
  }
  mobileToggle.addEventListener("click",()=>setMobileSearch(!host.classList.contains("mobile-search-open")));
  bindNewsActions(host,api,()=>document.querySelector("#staff-dashboard-data")?.dispatchEvent(new Event("staff-news-confirmed")));
  items.addEventListener("click",event=>{
    if (!event.target.closest("a,[data-action='staff-open-assignment']") ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (host.classList.contains("mobile-search-open")) setMobileSearch(false);
    else {
      clearSearch();
      field.focus({preventScroll:true});
    }
  });
  host.addEventListener("keydown",event=>{
    if (event.key !== "Escape") return;
    if (!searchLibrary && field.value) {
      event.preventDefault();
      clearSearch();
      field.focus();
    } else if (host.classList.contains("mobile-search-open")) {
      event.preventDefault();
      setMobileSearch(false);
    }
  });
  function searchOnInput() {
    if (searchLibrary) {
      searchLibrary();
      return;
    }
    cancelSearch();
    const query = field.value.trim();
    if (query.length < 2) {
      panel.inert = true;
      return;
    }
    items.inert = true;
    searchTimer = setTimeout(()=>void searchPortal(query),180);
  }
  field.addEventListener("input",event=>{ if (!event.isComposing) searchOnInput(); });
  field.addEventListener("compositionend",searchOnInput);
  form.addEventListener("submit",event=>{
    event.preventDefault();
    if (searchLibrary) {
      searchLibrary();
      if (host.classList.contains("mobile-search-open")) setMobileSearch(false);
    }
  });
  async function searchPortal(query) {
    if (!host.isConnected) return;
    const active=new AbortController();
    request=active;
    try {
      const {learning,library,news}=await api(`/api/portal/search?${new URLSearchParams({q:query})}`,{signal:active.signal});
      if (!host.isConnected || active.signal.aborted) return;
      const esc=staffPortalEscape;
      const courseList=learning.map(row=>`<li><button type="button" class="text-link" data-action="staff-open-assignment" data-id="${esc(row.id)}">${esc(row.title)}</button></li>`).join("");
      const libraryList=library.map(row=>{
        const cell=row.type==="cell";
        const url=cell ? `#library/cell/${encodeURIComponent(row.id)}` : row.studyFormat
          ? `#library/cell/${encodeURIComponent(row.cellId)}/material/${encodeURIComponent(row.id)}/${row.version}`
          : libraryMaterialHref(row.id,row.version,row.cellId);
        const label=cell ? "Учебная ячейка" : `Материал · версия ${row.version}`;
        return `<li><a class="text-link" href="${esc(url)}" ${cell || row.studyFormat ? 'data-library-cell-link' : 'target="_blank" rel="noopener noreferrer"'}>${esc(row.title)}</a>
          <small class="hint">${esc(label)} · ${esc(row.topic)}</small></li>`;
      }).join("");
      items.innerHTML=`${courseList ? `<section><h3>Моё обучение</h3><ul>${courseList}</ul></section>` : ""}
        ${libraryList ? `<section><h3>Библиотека</h3><ul class="home-search-library-results">${libraryList}</ul></section>` : ""}
        ${news.length ? `<section><h3>Новости и объявления</h3><div class="news-search-grid">${newsCards(news)}</div></section>` : ""}`;
      const count=learning.length+library.length+news.length;
      panel.inert=false;
      items.inert=false;
      status.textContent=count ? "" : "Ничего не найдено";
    } catch (error) {
      if (!active.signal.aborted && host.isConnected) {
        items.replaceChildren();
        items.inert=false;
        panel.inert=false;
        status.textContent=error.status === 401 ? "Сеанс завершился. Войдите снова." : "Не удалось выполнить поиск.";
      }
    }
  }
  function reset() {
    clearSearch();
    host.classList.remove("mobile-search-open");
    mobileToggle.setAttribute("aria-expanded","false");
  }
  return {field,reset,setLibrarySearch(handler) {
    const library = Boolean(handler);
    if (library !== Boolean(searchLibrary)) reset();
    searchLibrary = handler;
    host.dataset.searchScope = library ? "library" : "portal";
    const label = library ? "Поиск в библиотеке" : "Поиск по порталу";
    form.setAttribute("aria-label",label);
    mobileToggle.setAttribute("aria-label",label);
    field.setAttribute("aria-label",library ? "Найти ячейку или материал" : "Найти инструкцию, курс или новость");
    field.placeholder = library ? "Найти ячейку или материал…" : "Найти инструкцию, курс, новость…";
    field.setAttribute("aria-controls",library ? "staff-workspace" : "home-search-results");
  }};
}

const serviceDays = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

function serviceDate(value) { return value ? publicationDate(`${value}T12:00:00Z`) : ""; }

function serviceOverview(services) {
  if (!services?.leave && !services?.assets) return "";
  return `<section class="card settings-card"><div class="section-title"><h2>Кадровые сервисы</h2><button type="button" class="text-link" data-view="profile">Мой профиль →</button></div>
    <div class="staff-service-summary">
      ${services.leave ? `<div><small>Доступно дней отпуска</small><b>${serviceDays.format(services.leave.days)}</b><small>На ${serviceDate(services.leave.asOf)}</small></div>` : ""}
      ${services.assets ? `<div><small>Закреплено оборудования</small><b>${services.assets.count}</b><small>На ${serviceDate(services.assets.asOf)}</small></div>` : ""}
    </div></section>`;
}

function renderProfileServices({ leave, assets }) {
  const items = assets?.items || [];
  return `<section class="card settings-card"><h2>Отпуск</h2>${leave ? `<div class="staff-service-summary"><div>
    <small>Доступно дней</small><b>${serviceDays.format(leave.days)}</b><small>По данным на ${serviceDate(leave.asOf)}</small>
    </div></div>` : "<p>Остаток появится после загрузки кадровой выгрузки.</p>"}</section>
    <section class="card settings-card"><h2>Моё оборудование</h2>${assets ? `<p>По данным на ${serviceDate(assets.asOf)}</p>` : ""}
    ${items.length ? `<ul class="service-items">${items.map(item => `<li><div><strong>${staffPortalEscape(item.name)}</strong>
      <small>${staffPortalEscape(item.inventoryNumber)}${item.model ? ` · ${staffPortalEscape(item.model)}` : ""}</small></div>
      ${item.assignedOn ? `<small>Закреплено ${serviceDate(item.assignedOn)}</small>` : ""}</li>`).join("")}</ul>`
      : `<p>${assets ? "За вами не числится оборудование." : "Данные появятся после загрузки выгрузки по оборудованию."}</p>`}</section>`;
}

function renderStaffCalendar(calendar) {
  if (!calendar?.holidays.length) return "";
  const holidays = calendar.holidays.map(event => `<article class="card info-card calendar-event-card">
    <time datetime="${staffPortalEscape(event.day)}">${staffPortalEscape(publicationDate(`${event.day}T12:00:00Z`))}</time>
    <h3>${staffPortalEscape(event.title)}</h3><p>${staffPortalEscape(event.message)}</p></article>`).join("");
  return `<section class="staff-calendar"><div class="section-title"><h2>Календарь</h2></div>
    <div class="grid grid-3">${holidays}</div></section>`;
}

export async function attachStaffDashboard(host, api, openAssignment, { focusNews = false, focusThanks = false, employeeId, invalidateBalance = () => {} } = {}) {
  if (!host) return;
  let updatedBalance;
  let refreshDashboard;
  const content=host.querySelector("[data-home-content]");
  const insights=host.parentElement.querySelector("[data-home-insights]");
  const kpis=host.querySelector(".staff-dashboard-stats");
  attachKpiHelp(kpis);
  updateDashboardDate(host);
  host.addEventListener("staff-news-confirmed",()=>refreshDashboard?.());
  bindNewsActions(host,api,()=>refreshDashboard?.());
  attachStaffBirthdayPanel(host.parentElement.querySelector("[data-dashboard-social]"), api, staffPortalEscape, {
    focusThanks, employeeId, icon:portalIcon, onBalance: balance => {
      updatedBalance = balance;
      updateDashboardBalance(host,balance);
      invalidateBalance();
      refreshDashboard?.();
    },
  });
  try {
    const data = await api("/api/portal/dashboard",{reuseOnReturn:true});
    const { motivation, team, admin, calendar, services, feed } = data;
    if (!host.isConnected) return;
    const stats = renderDashboardStats(data);
    kpis.innerHTML = stats;
    updateDashboardBalance(host,updatedBalance ?? motivation?.balance);
    updateDashboardDate(host,data);
    content.innerHTML = `<p data-news-feedback role="status" tabindex="-1"></p><p data-dashboard-refresh-status role="status"></p>
      ${admin ? `<div data-admin-decisions>${renderAdminDecisions(admin)}</div>` : ""}
      <section class="home-my-day" aria-labelledby="home-my-day-title">
        <h2 class="home-section-heading" id="home-my-day-title" tabindex="-1">Мой день</h2>
        <div data-home-priority>${renderMyDay(data)}</div>
      </section>
      <section class="home-news-archive" aria-labelledby="home-event-feed-title">
        <div class="section-title"><h2 class="home-section-heading" id="home-event-feed-title" tabindex="-1" data-staff-news-heading>Лента событий</h2>
          <button class="text-link" type="button" data-news-archive>Все публикации ${portalIcon("next")}</button>
        </div>
        <div class="news-showcase">
          <div class="news-strip" data-home-news-current aria-label="Витрина публикаций" tabindex="0">${newsCards(data.newsShowcase ?? data.news,{showcase:true})}</div>
          <button class="news-rail-button" type="button" data-news-scroll="-1" aria-label="Предыдущие публикации" hidden>${portalIcon("previous")}</button>
          <button class="news-rail-button" type="button" data-news-scroll="1" aria-label="Следующие публикации" hidden>${portalIcon("next")}</button>
        </div>
      </section>
      <div class="dashboard-feed" data-dashboard-groups>${renderDashboardGroups(feed)}</div>
      ${renderStaffCalendar(calendar)}`;
    insights.innerHTML=`${serviceOverview(services)}
      ${team?.employees ? `<section class="card settings-card"><div class="section-title"><h2>Обучение моей команды</h2><button class="text-link" data-view="reports">Отчёты →</button></div><div class="result-summary">
        <div><small>Сотрудников</small><b>${team.employees}</b></div><div><small>Назначений</small><b>${team.assignments}</b></div>
        <div><small>Завершено</small><b>${team.completed}</b></div><div><small>Просрочено</small><b>${team.overdue}</b></div>
      </div></section>` : ""}`;
    bindRecommendationStarts(host, api, openAssignment);
    newsShowcaseCleanup?.();
    newsShowcaseCleanup = attachNewsShowcase(host.querySelector(".home-news-archive"),api,()=>refreshDashboard?.());
    refreshDashboard = watchDashboard(host,api,stats);
    host.addEventListener("click",event=>{
      if (event.target.closest("[data-home-thanks]")) {
        host.parentElement.querySelector("[data-thanks-compose]")?.click();
      }
      const newsId = event.target.closest("[data-home-open-news]")?.dataset.homeOpenNews;
      if (newsId) {
        const trigger = [...host.querySelectorAll("[data-home-news-current] [data-news-open]")]
          .find(item=>item.dataset.newsOpen===newsId);
        if (trigger) trigger.click();
        else void openNewsArticle(newsId,"Публикация",api,()=>refreshDashboard?.());
      }
      const review = event.target.closest("[data-weekly-review]");
      if (!review) return;
      void openWeeklyReview(host,review,api,staffPortalEscape,{
        onCompleted:()=>refreshDashboard?.(),onStale:()=>refreshDashboard?.(),
        focusFallback:()=>host.querySelector(".home-masthead h1"),
      });
    });
    host.addEventListener("change",event=>{
      if (event.target.matches("[data-kpi-unit]")) {
        refreshDashboard?.(event.target.value);
      }
    });
    if (focusNews && host.isConnected) host.querySelector("[data-staff-news-heading]")?.focus();
  } catch {
    kpis.innerHTML = renderDashboardStats(null,"Не удалось загрузить");
    content.textContent = "Не удалось загрузить сводку. Обновите страницу и попробуйте снова.";
  }
  finally { content.setAttribute("aria-busy","false"); }
}

function renderAdminDecisions(admin) {
  const {registrations=0,redemptions=0,rosterReturns={},rosterStale=false} = admin ?? {};
  const {pending=0,approved=0} = rosterReturns;
  if (!registrations && !redemptions && !pending && !approved && !rosterStale) return "";
  return `<section class="card settings-card"><h2>${registrations || redemptions || pending || rosterStale ? "Требуется решение" : "Кадровый обмен"}</h2>
    <div class="library-actions">
      ${rosterStale ? `<button type="button" class="btn btn-outline" data-view="admin" data-management-section="integrations"
        data-gateway-state="roster">Кадровый список требует обновления</button>` : ""}
      ${pending || approved ? `<button type="button" class="btn btn-outline" data-view="admin" data-management-section="integrations" data-gateway-state="returns">
        ${pending ? `Кадровые пакеты ждут решения: ${pending}` : `Кадровые пакеты ждут повторной отправки: ${approved}`}</button>` : ""}
      ${registrations ? `<button type="button" class="btn btn-outline" data-view="admin" data-management-section="registrations">Заявки на регистрацию: ${registrations}</button>` : ""}
      ${redemptions ? `<button type="button" class="btn btn-outline" data-view="admin" data-management-section="redemptions">Заявки на награды: ${redemptions}</button>` : ""}
    </div></section>`;
}

function updateDashboardBalance(host,balance) {
  for (const value of host.parentElement.querySelectorAll("[data-dashboard-balance]")) {
    const formatted = balance==null ? "" : balance.toLocaleString("ru-RU");
    const changed = value.textContent && value.textContent !== formatted && formatted;
    value.textContent = formatted;
    value.style.setProperty("--balance-length",String(Math.max(1,formatted.length)));
    if (changed) animateDashboardBalance(value);
  }
}

function animateDashboardBalance(value) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  value.closest(".home-ruby")?.animate([{filter:"brightness(1.19)"},{filter:"brightness(1)"}], {duration:420,easing:"ease-out"});
  value.animate([{opacity:.65,transform:"translateY(2px)"},{opacity:1,transform:"translateY(0)"}], {duration:350,easing:"ease-out"});
}

function updateDashboardDate(host,{ asOf = new Date(), timeZone = "Asia/Almaty" } = {}) {
  const time = host.querySelector("[data-home-today]");
  const date = new Date(asOf);
  const label = new Intl.DateTimeFormat("ru-RU",{timeZone,weekday:"long",day:"numeric",month:"long"}).format(date);
  time.dateTime = new Intl.DateTimeFormat("sv-SE",{timeZone,dateStyle:"short"}).format(date);
  time.textContent = label[0].toLocaleUpperCase("ru-RU")+label.slice(1);
}

function attachKpiHelp(stats) {
  stats.addEventListener("pointerover",event=>{
    if (event.pointerType !== "mouse") return;
    const trigger = event.target.closest("[data-kpi-help] summary");
    if (trigger) trigger.parentElement.open = true;
  });
  stats.addEventListener("pointerout",event=>{
    if (event.pointerType !== "mouse") return;
    const help = event.target.closest("[data-kpi-help]");
    if (help && !help.contains(event.relatedTarget) && !help.querySelector(".home-kpi-hint").contains(document.activeElement)) {
      help.open = false;
    }
  });
  stats.addEventListener("click",event=>{
    const trigger = event.target.closest("[data-kpi-help] summary");
    if (trigger && event.pointerType === "mouse" && event.detail > 0) {
      event.preventDefault();
      trigger.parentElement.open = true;
    }
  });
  stats.addEventListener("focusout",event=>{
    const help = event.target.closest("[data-kpi-help]");
    if (help && !help.contains(event.relatedTarget) && !help.matches(":hover")) help.open = false;
  });
  stats.addEventListener("keydown",event=>{
    const help = stats.querySelector("[data-kpi-help][open]");
    if (event.key === "Escape" && help) {
      if (help.contains(document.activeElement)) help.querySelector("summary").focus();
      help.open = false;
      event.preventDefault();
    }
  });
}

function kpiHelp(title, text, extra = "") {
  return `<details name="dashboard-kpi-help" data-kpi-help><summary aria-label="О показателе «${title}»">?</summary>
    <div class="home-kpi-hint"><div><p>${text}</p>${extra}</div></div></details>`;
}

const taskPlural = new Intl.PluralRules("ru-RU");
function weeklyProgress({completed,total}) {
  const left = total-completed;
  const form = taskPlural.select(left);
  const task = {one:"задание",few:"задания",many:"заданий"}[form];
  const caption = left ? `Осталось ${left}&nbsp;${task}` : "Всё выполнено";
  return `<strong class="learning-kpi-progress">${completed} из ${total}</strong>
    <div class="learning-week-segments" role="progressbar" aria-label="Выполнено заданий за неделю"
      aria-valuenow="${completed}" aria-valuemin="0" aria-valuemax="${total}" aria-valuetext="${completed} из ${total}">
      ${Array.from({length:total},(_,index)=>`<span${index < completed ? ' class="is-complete"' : ""}></span>`).join("")}
    </div>
    <small>${caption}</small>`;
}

function renderDashboardStats(data, pending = "Загружается…") {
  const { weeklyLearning, motivation, salesKpi, knowledge, coverage } = data || {};
  const esc = staffPortalEscape;
  const format = value => value.toLocaleString("ru-RU");
  const discipline = weeklyLearning?.discipline?.value;
  const disciplineLabel = Number.isFinite(discipline) ? `${format(discipline)}%` : "—";
  const weekStatus = weeklyLearning?.paused ? "Учебная пауза" : weeklyLearning?.hasCarried ? "Есть задания с продлённым сроком"
    : weeklyLearning?.hasPendingMain ? "Осталась предыдущая тема" : "Активных блоков нет";
  const units = data?.salesKpiUnits || [];
  const hasSales = Number.isFinite(salesKpi?.completionPct);
  const splitRing = knowledge?.total && Object.values(knowledge.counts).filter(Boolean).length > 1;
  const learning = `<article class="stat-card home-kpi home-kpi-learning" data-kpi="learning">
    ${data ? '<button class="home-kpi-target" type="button" data-view="learning" aria-label="Моё обучение"></button>' : ""}
    <div class="home-learning-overview">
      <div class="learning-kpi-discipline">
        <div class="home-kpi-header"><span>${portalIcon("learning")}</span><h3>Обучение</h3></div>
        <strong${Number.isFinite(discipline) ? "" : ' class="is-empty"'}>${portalIcon("shield")}${disciplineLabel}</strong>
        <small>Индекс дисциплины</small>
      </div>
      <div class="home-knowledge${splitRing ? " has-segments" : ""}">${knowledgeRing(knowledge)}</div>
      <div class="learning-kpi-week">
        <small>Текущая неделя</small>
        ${weeklyLearning?.total ? weeklyProgress(weeklyLearning) :
          `<strong class="learning-kpi-week-status">${data ? weekStatus : pending}</strong>`}
      </div>
    </div>
    ${kpiHelp("Обучение","KI показывает закрепление актуальных учебных целей. DI отражает своевременность обязательного обучения за 12 недель.",
      knowledgeLegend(knowledge) + (coverage?.total ? `<p>Покрытие учебной базы · ${format(coverage.value)}% (${coverage.studied} из ${coverage.total}).</p>` : ""))}
    </article>`;
  const salesDate = hasSales ? esc(serviceDate(salesKpi.asOf)) : "";
  const salesDateLabel = salesKpi?.status === "stale" ? "Устарели · на" : "На";
  const salesDetails = `${salesDate ? `<p class="home-kpi-mobile-details">${salesDateLabel} ${salesDate}</p>` : ""}
    ${units.length ? `<select class="select home-kpi-unit" data-kpi-unit aria-label="Подразделение для показателя товарооборота">
      <option value="">Моё подразделение</option>${units.map(unit=>`<option value="${esc(unit.id)}" ${unit.id===data.salesKpiSelected ? "selected" : ""}>${esc(unit.name)}</option>`).join("")}</select>` : ""}`;
  const sales = hasSales || units.length ? `<article class="stat-card home-kpi home-kpi-sales" data-kpi="sales">
    <div class="home-kpi-header"><span>${portalIcon("reports")}</span><h3>
      <span class="home-kpi-sales-title">План по товарообороту</span><span class="home-kpi-sales-compact">План продаж</span>
      <span class="home-kpi-sales-narrow">Продажи</span></h3></div>
    ${hasSales ? `<div class="home-kpi-sales-value"><p class="stat-value">${format(salesKpi.completionPct)}%</p>
      <progress value="${Math.min(100,salesKpi.completionPct)}" max="100" aria-label="Выполнение плана по товарообороту"></progress></div>
      <div class="home-kpi-sales-summary">
        ${Number.isFinite(salesKpi.runRatePct) ? `<p>Прогноз <strong>${format(salesKpi.runRatePct)}%</strong></p>` : ""}
        <p class="home-kpi-sales-date">${salesDateLabel} ${salesDate}</p>
      </div>`
      : '<p class="home-kpi-summary">Нет данных</p>'}
    ${kpiHelp("План по товарообороту","Выполнение плана показывает текущий результат. Run Rate даёт прогноз к концу периода.",salesDetails)}
    </article>` : "";
  const ruby = motivation ? `<article class="stat-card home-kpi home-ruby" data-kpi="ruby">
    <button class="home-kpi-target" type="button" data-view="motivation" aria-label="Мотивация"></button>
    <div class="home-ruby-gem" aria-hidden="true"><canvas></canvas></div>
    <div class="home-kpi-header home-ruby-mobile-title"><h3>Баланс Ruby</h3></div>
    <p class="home-ruby-amount" aria-live="polite"><span data-dashboard-balance></span> <span>Ruby</span></p>
    <p class="home-ruby-week">${data.weeklyRubyEarned > 0 ? "+" : ""}${format(data.weeklyRubyEarned ?? 0)} за&nbsp;неделю</p>
    ${kpiHelp("Баланс Ruby","Ruby можно использовать в разделе «Мотивация». Недельная сумма учитывает начисленные награды.")}
  </article>` : "";
  return learning+sales+ruby;
}

function dashboardAction(item) {
  const esc = staffPortalEscape, action = item.action;
  const started = item.status === "in_progress" || item.progress > 0 || item.completed > 0;
  if (action.packageId) return `<button class="small-btn" type="button" data-view="learning" data-learning-weekly="${esc(action.packageId)}">${started ? "Продолжить" : "Открыть"}</button>`;
  if (action.newsId) return `<button class="small-btn" type="button" data-home-open-news="${esc(action.newsId)}">Ознакомиться</button>`;
  if (action.reviewId) return `<button type="button" class="small-btn" data-weekly-review="${esc(action.reviewId)}"
    data-review-kind="${esc(action.reviewKind)}">Начать</button>`;
  if (action.view === "learning" && action.assignmentId) return `<button class="small-btn" type="button" data-action="staff-open-assignment"
    data-id="${esc(action.assignmentId)}">${started ? "Продолжить" : "Начать"}</button>`;
  if (action.recommendationId) return `<button class="small-btn" type="button" data-start-recommendation="${esc(action.recommendationId)}"
    data-rule-version="${action.version}" data-course-version="${action.courseVersion}">Начать обучение</button>`;
  if (action.view === "tasks") return `<button class="small-btn" type="button" data-view="tasks" data-dashboard-task="${esc(action.assignmentId)}">Открыть</button>`;
  if (action.materialId && item.required) return `<button class="small-btn" type="button" data-view="library"
    data-dashboard-material="${esc(action.materialId)}" data-dashboard-version="${Number(action.materialVersion)}">Ознакомиться</button>`;
  if (action.materialId) return `<a class="small-btn" target="_blank" rel="noopener noreferrer"
    href="/api/library/items/${encodeURIComponent(action.materialId)}/versions/${Number(action.materialVersion)}/open">Открыть материал</a>`;
  if (action.campaignId) return `<button class="small-btn" type="button" data-view="motivation" data-motivation-section="campaigns"
    data-campaign-id="${esc(action.campaignId)}">${item.requiresAck ? "К ознакомлению" : "Условия акции"}</button>`;
  return `<button class="small-btn" type="button" data-view="${esc(action.view)}"
    ${action.section ? `data-motivation-section="${esc(action.section)}"` : ""}>Открыть</button>`;
}

function myDayCard(item) {
  const esc = staffPortalEscape;
  const compact = item.group !== "learning" || Boolean(item.action.reviewId);
  const labels = { learning:["learning",item.onboarding ? "Адаптация" : "Обучение"],
    tasks:["tasks","Задание"], library:["library","Материал"], news:["bell","Объявление"] };
  const [icon,kind] = labels[item.group];
  const details = [
    item.urgent ? "Срочно" : "",
    item.timing === "overdue" ? "Просрочено" : item.timing === "today" ? "Сегодня" : "",
    item.dueAt ? `до ${publicationDate(item.dueAt)}` : "",
    item.periodStart ? `${serviceDate(item.periodStart)} – ${serviceDate(item.periodThrough)}` : "",
    item.status === "returned" ? "На доработке" : "",
    item.questionCount && !item.action.packageId ? `Вопросов: ${item.questionCount}` : "",
  ].filter(Boolean);
  const progress = item.total ? Math.round(100*item.completed/item.total) : item.progress;
  const hasProgress = !compact && Number.isFinite(progress);
  return `<li class="home-day-item ${compact ? "home-day-row" : "home-day-card"}" data-timing="${item.timing}" data-kind="${item.group}">
    <span class="day-symbol" aria-hidden="true">${portalIcon(icon)}</span>
    <div class="home-day-copy">
      <small class="home-day-kind">${kind}</small>
      <strong>${esc(item.title)}</strong>
      ${details.length ? `<small class="home-day-details">${esc(details.join(" · "))}</small>` : ""}
      ${hasProgress ? `<div class="home-day-progress">
        <progress max="100" value="${progress}" aria-label="Прогресс"></progress>
        <small>${item.total ? `${item.completed} из ${item.total}` : `${progress}%`}</small></div>` : ""}
    </div>${dashboardAction(item)}</li>`;
}

function renderMyDay(data) {
  const actions = data.feed.myDay;
  if (!actions.length) return `<div class="home-day-empty card">
    <h3>${portalIcon("check")} На сегодня всё</h3><div class="library-actions">
      ${data.hasLibraryContent ? '<button type="button" class="small-btn" data-view="library">Материалы библиотеки</button>' : ""}
      ${data.feed.groups.some(group=>group.items.some(item=>item.type==="achievement")) ?
        '<button type="button" class="small-btn" data-view="profile" data-open-profile-awards>Мои достижения</button>' : ""}
      <button type="button" class="small-btn" data-home-thanks>Поблагодарить коллегу</button>
    </div></div>`;
  const render = rows=>`<ul class="home-day-items">${rows.map(myDayCard).join("")}</ul>`;
  return `${render(actions.slice(0,3))}
    ${actions.length > 3 ? `<details class="home-day-more" data-home-more-learning>
      <summary>Показать ещё · ${actions.length-3}</summary>${render(actions.slice(3))}</details>` : ""}`;
}

function renderDashboardGroups(feed) {
  const headings = { library:["Библиотека","library"],development:["Развитие и достижения","profile"],
    notifications:["Уведомления","notifications"],motivation:["Мотивация","motivation"] };
  return feed.groups.map(group=>{
    if (!Object.hasOwn(headings,group.id)) return "";
    const items = group.items.filter(item=>!item.required && item.type!=="motivation");
    if (!items.length) return "";
    const [title,view] = headings[group.id];
    return `<section class="card settings-card dashboard-feed-group" data-dashboard-group="${group.id}">
      <div class="section-title"><h2>${title}</h2>
        ${group.total > group.items.length ? `<button class="text-link" data-view="${view}">Смотреть все</button>` : ""}</div>
      <ul class="dashboard-feed-items">${items.map(item=>`<li><div><strong>${staffPortalEscape(item.title)}</strong></div>${dashboardAction(item)}</li>`).join("")}</ul>
      ${group.id === "development" ? '<p data-recommendation-status role="status"></p>' : ""}</section>`;
  }).join("");
}

function watchDashboard(host, api, statsMarkup) {
  const news = host.querySelector("[data-home-news-current]");
  const groups = host.querySelector("[data-dashboard-groups]");
  const priority = host.querySelector("[data-home-priority]");
  const decisions = host.querySelector("[data-admin-decisions]");
  const stats = host.querySelector(".staff-dashboard-stats");
  const status = host.querySelector("[data-dashboard-refresh-status]");
  const controller = new AbortController();
  const markup = new Map([news,groups,priority,decisions].filter(Boolean).map(section=>[section,section.innerHTML]));
  let detachCrystal = attachRubyCrystal(stats.querySelector(".home-ruby"));
  let pending, inFlight, localRevision = 0, queued = false, lastRequest = Date.now(), kpiUnit = "";

  function applyPending() {
    if (!pending) return;
    const { data, sections, statsHtml } = pending;
    let waiting = false;
    for (const [section,html] of sections) {
      if (!section || markup.get(section) === html) continue;
      const active=section.contains(document.activeElement) ? document.activeElement : null;
      const openNews=active?.dataset.homeOpenNews;
      if (section!==news && active && !openNews || section===news && document.querySelector(".news-viewer[open]")) {
        waiting = true; continue;
      }
      const newsId=active?.dataset.newsOpen ?? active?.dataset.newsReaction;
      const expanded = section.querySelector("[data-home-more-learning]")?.open;
      section.innerHTML = html;
      if (openNews) {
        const match=[...section.querySelectorAll("[data-home-open-news]")].find(button=>button.dataset.homeOpenNews===openNews);
        (match ?? host.querySelector("#home-my-day-title"))?.focus({preventScroll:true});
      } else if (active && active!==section) {
        const match=[...section.querySelectorAll("[data-news-open],[data-news-reaction]")]
          .find(button=>newsId && (active.dataset.newsOpen ? button.dataset.newsOpen : button.dataset.newsReaction)===newsId);
        (match ?? section).focus({preventScroll:true});
      }
      const more = section.querySelector("[data-home-more-learning]");
      if (more && expanded) more.open = true;
      markup.set(section,html);
    }
    const unitFocused = stats.contains(document.activeElement) && document.activeElement.matches("[data-kpi-unit]");
    if (statsMarkup !== statsHtml && (!stats.contains(document.activeElement) || unitFocused)) {
      const expanded = stats.querySelector("[data-kpi-help][open]")?.closest("[data-kpi]").dataset.kpi;
      const oldBalance = stats.querySelector("[data-dashboard-balance]")?.textContent;
      detachCrystal?.();
      stats.innerHTML = statsHtml;
      detachCrystal = attachRubyCrystal(stats.querySelector(".home-ruby"));
      const balance = stats.querySelector("[data-dashboard-balance]");
      if (balance && oldBalance) balance.textContent = oldBalance;
      if (expanded) {
        const hint = stats.querySelector(`[data-kpi="${expanded}"] [data-kpi-help]`);
        if (hint) hint.open = true;
      }
      if (unitFocused) (stats.querySelector("[data-kpi-unit]") || host.querySelector(".home-masthead h1")).focus({preventScroll:true});
      statsMarkup = statsHtml;
    }
    updateDashboardBalance(host,data.motivation?.balance);
    if (!waiting && statsMarkup === statsHtml) pending = null;
  }

  async function refresh() {
    if (!host.isConnected || document.hidden || controller.signal.aborted || inFlight) return;
    const revision = localRevision;
    const request = new AbortController();
    inFlight = request;
    const deadline = setTimeout(() => request.abort(),12000);
    lastRequest = Date.now();
    try {
      const path = "/api/portal/dashboard" + (kpiUnit ? "?" + new URLSearchParams({kpiUnit}) : "");
      const data = await api(path, { signal:request.signal });
      if (!host.isConnected || controller.signal.aborted || revision !== localRevision) return;
      updateDashboardDate(host,data);
      pending = { data, statsHtml:renderDashboardStats(data), sections:[
        [priority,renderMyDay(data)], [news,newsCards(data.newsShowcase ?? data.news,{showcase:true})],
        [groups,renderDashboardGroups(data.feed)], [decisions,renderAdminDecisions(data.admin)],
      ] };
      applyPending();
      status.textContent = "";
    } catch (error) {
      if (!controller.signal.aborted) status.textContent = "Не удалось обновить сводку. Повторим автоматически.";
      if (kpiUnit && error.status===404) { kpiUnit = ""; queued = true; }
    } finally {
      clearTimeout(deadline);
      inFlight = undefined;
      if (queued) { queued = false; void refresh(); }
    }
  }

  const foreground = () => {
    if (Date.now() - lastRequest >= 5000) void refresh();
  };
  const afterInteraction = () => queueMicrotask(() => {
    if (!controller.signal.aborted) applyPending();
  });
  const timer = setInterval(refresh,dashboardRefreshInterval);
  document.addEventListener("visibilitychange",foreground,{signal:controller.signal});
  window.addEventListener("focus",foreground,{signal:controller.signal});
  host.addEventListener("focusout",afterInteraction,{signal:controller.signal});
  host.addEventListener("toggle",afterInteraction,{signal:controller.signal,capture:true});
  dashboardRefreshCleanup = () => { detachCrystal?.(); controller.abort(); inFlight?.abort(); clearInterval(timer); };
  return selected => {
    if (typeof selected === "string") kpiUnit = selected;
    localRevision++;
    pending = null;
    if (inFlight) queued = true;
    else void refresh();
  };
}

function staffTenure(dateValue) {
  if (!dateValue) return null;
  const local = /^(\d{2})[./](\d{2})[./](\d{4})$/.exec(dateValue);
  const iso = local ? `${local[3]}-${local[2]}-${local[1]}` : dateValue;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now()) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty" }).formatToParts(new Date());
  const component = type => Number(today.find(part => part.type === type)?.value);
  let months = (component("year") - date.getUTCFullYear()) * 12 + component("month") - date.getUTCMonth() - 1;
  if (component("day") < date.getUTCDate()) months--;
  return `${Math.max(0, months)} мес.`;
}

function profileInfo(profile) {
  const { employee, email, login } = profile;
  const rows = [
    ["Должность", employee.positionTitle],
    ["Магазин / подразделение", employee.orgUnitName], ["Дата рождения", publicationDate(employee.birthDate)],
    ["Стаж в компании", staffTenure(employee.hireDate)], ["Почта", email], ["Логин", login],
    ["Роли", employee.roles.map(role => role.name).join(", ")],
  ];
  return rows.map(([label, value]) => `<div><small>${label}</small><b>${staffPortalEscape(value || "Не указано")}</b></div>`).join("");
}

function profileSectionSummary(icon, title, description) {
  return `<summary class="profile-panel-row">${portalIcon(icon)}<span><strong>${title}</strong><small>${description}</small></span>${portalIcon("chevron")}</summary>`;
}

export async function attachStaffProfile(host, api, changed, { focusAwards = false } = {}) {
  if (!host) return;
  try {
    const profile = await api("/api/portal/profile");
    const { employee, avatars, achievements, title } = profile;
    host.innerHTML = `
      <section class="card profile-panel" aria-labelledby="staff-profile-title"><div class="profile-panel-header">
        <span class="avatar profile-panel-avatar" data-profile-avatar aria-hidden="true">${employee.avatar ? staffPortalEscape(staffAvatarText(employee)) : portalIcon("person")}</span>
        <div><h1 id="staff-profile-title">${staffPortalEscape(employee.fullName)}</h1>
        <p>${staffPortalEscape(employee.roles.map(role=>role.name).join(", ") || employee.positionTitle || "Сотрудник RubyMarket")}</p>
        <p class="status ok" data-profile-earned-title ${title ? "" : "hidden"}>${title ? staffPortalEscape(`${title.symbol} ${title.name}`) : ""}</p></div>
      </div>
      <details class="profile-panel-section">${profileSectionSummary("identity","Мои данные","Должность, подразделение, контакты")}
        <div class="profile-panel-body">
          <div class="card staff-profile-summary">${profileInfo(profile)}</div>
          ${renderProfileAchievements(achievements || [], title, staffPortalEscape)}
          ${renderProfileCertificates()}
          <div class="profile-employee-services" data-profile-services aria-live="polite"><p>Загружаем кадровые данные…</p></div>
        </div></details>
      <details class="profile-panel-section">${profileSectionSummary("sliders","Настройки","Аватар и уведомления")}<div class="profile-panel-body">
      <details class="staff-avatar-selector"><summary>Изменить аватар</summary><div class="avatar-options">
        ${avatars.map(avatar => `<button type="button" class="avatar-option" aria-pressed="${employee.avatar?.id === avatar.id}" data-avatar-id="${staffPortalEscape(avatar.id)}">
          <span aria-hidden="true">${staffPortalEscape(avatar.symbol)}</span><b>${staffPortalEscape(avatar.label)}</b>${avatar.earned ? "<small>Получен в награду</small>" : ""}</button>`).join("")}</div>
        <p role="status" data-profile-avatar-result></p></details>
        <button class="small-btn" type="button" data-view="notifications">Настройки уведомлений</button>
      </div></details>
      <details class="profile-panel-section" data-profile-security>${profileSectionSummary("shield","Безопасность","Пароль и доступ к учётной записи")}<div class="profile-panel-body">
        ${profile.canChangePassword ? `<form id="staff-profile-password" class="form-grid">
          <label class="form-field"><span>Текущий пароль</span><input class="field" name="currentPassword" type="password" autocomplete="current-password" required maxlength="4096"></label>
          <label class="form-field"><span>Новый пароль</span><input class="field" name="newPassword" type="password" autocomplete="new-password" required minlength="12" maxlength="256"></label>
          <label class="form-field"><span>Повторите новый пароль</span><input class="field" name="confirmation" type="password" autocomplete="new-password" required minlength="12" maxlength="256"></label>
          <p class="hint">После смены пароля другие сеансы завершатся.</p>
          <button class="btn" type="submit">Сохранить пароль</button><p role="status" data-profile-password-result></p></form>`
          : "<p>У этой учётной записи нет локального пароля.</p>"}
        <section class="profile-sessions" aria-labelledby="profile-sessions-title">
          <h2 id="profile-sessions-title">Активные сеансы</h2>
          <p class="hint">Портал завершает сеанс после 60 минут без действий.</p>
          <ul data-profile-sessions></ul>
          <p role="status" data-session-status></p>
          <button class="small-btn" type="button" data-revoke-session="others" hidden>Завершить все остальные сеансы</button>
        </section></div></details>
      <button type="button" class="profile-panel-logout" data-action="staff-logout">${portalIcon("logout")} Выйти из учётной записи</button>
      </section>`;
    attachProfileAchievements(host, api);
    if (focusAwards) {
      const heading = host.querySelector("[data-profile-achievements] h2");
      heading.closest("details").open = true;
      heading.tabIndex = -1;
      heading.focus();
    }
    const refreshSessions = attachProfileSessions(host.querySelector("[data-profile-security]"), api, staffPortalEscape);
    void loadProfileCertificates(host.querySelector("[data-profile-certificates]"), api, staffPortalEscape);
    const services = host.querySelector("[data-profile-services]");
    void api("/api/portal/profile/services").then(data => { services.innerHTML = renderProfileServices(data); })
      .catch(error => { services.textContent = error.message; });
    host.addEventListener("click", async event => {
      const button = event.target.closest("[data-avatar-id]");
      if (!button || !host.contains(button)) return;
      const options = [...host.querySelectorAll("[data-avatar-id]")];
      for (const option of options) option.disabled = true;
      const result = host.querySelector("[data-profile-avatar-result]");
      try {
        const { avatar } = await api("/api/portal/profile/avatar", { method: "PUT", body: JSON.stringify({ avatarId: button.dataset.avatarId }) });
        host.querySelector("[data-profile-avatar]").textContent = avatar.symbol;
        for (const option of options) option.setAttribute("aria-pressed", String(option.dataset.avatarId === avatar.id));
        changed(avatar);
        result.textContent = "Аватар сохранён.";
      } catch (error) { result.textContent = error.message; }
      finally { for (const option of options) option.disabled = false; }
    });
    host.querySelector("#staff-profile-password")?.addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.target;
      const values = new FormData(form);
      const result = form.querySelector("[data-profile-password-result]");
      if (values.get("newPassword") !== values.get("confirmation")) { result.textContent = "Новые пароли не совпадают."; return; }
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        await api("/api/portal/profile/password", { method: "POST", body: JSON.stringify({
          currentPassword: values.get("currentPassword"), newPassword: values.get("newPassword"),
        }) });
        form.reset();
        result.textContent = "Пароль обновлён. Остальные сеансы завершены.";
        await refreshSessions();
      } catch (error) { result.textContent = error.message; }
      finally { button.disabled = false; }
    });
  } catch (error) { host.textContent = error.message; }
}

