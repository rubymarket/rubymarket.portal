import { attachCustomRoles, renderCustomRoles } from "./custom-roles-ui.js";
import { openScormPlayer } from "./scorm-player-ui.js";
import { openCellMaterial } from "./cell-material-player.js";
import { createContentViewer } from "./content-viewer-ui.js";
import { attachCampaignsManagement, attachStaffCampaigns, renderCampaignsManagement, renderStaffCampaigns } from "./campaigns-ui.js";
import { attachScopedRoleRules, renderScopedRoleRules } from "./scoped-role-rules-ui.js";
import { attachCertificateManagement, renderCertificateManagement } from "./learning-certificates-ui.js";
import { attachAchievementCatalog, renderAchievementCatalog } from "./digital-achievements-ui.js";
import { attachDashboardPolicy, renderDashboardPolicy, attachTurnoverImport, renderTurnoverImport } from "./dashboard-policy-ui.js";
import { attachLearningCells, confirmLearningCellLeave, renderLearningCells } from "./learning-cells-ui.js";
import { attachLearningAssignmentBatch, renderLearningAssignmentBatch } from "./learning-batch-assignments-ui.js";
import { attachWeeklyLearning, attachWeeklyManagement, renderWeeklyManagement } from "./learning-weekly-ui.js";
import { attachPersonalLearning, renderPersonalLearning } from "./learning-personal-ui.js";
import { attachPointTransferManagement, attachPointTransfers, renderPointTransferManagement, renderPointTransfers } from "./point-transfers-ui.js";
import { attachPeerThanksManagement, renderPeerThanksManagement } from "./peer-thanks-ui.js";
import { attachRewardShop, attachRewardShopManagement, openRewardDetails, renderRewardLedger, renderRewardOrders, renderRewardShop,
  attachRewardRedemptionsManagement, renderRewardRedemptionsManagement, renderRewardShopManagement } from "./reward-shop-ui.js";
import { attachPasswordRecoveryAdministration, renderPasswordRecoveryAdministration, renderPasswordRecoveryForm } from "./password-recovery-ui.js";
import { attachPracticalTaskManagement, attachPracticalTaskPanel, renderPracticalTaskManagement, renderPracticalTaskPanel } from "./practical-tasks-ui.js";
import { attachStaffDirectory, attachRosterImportHistory, attachRosterPreviewChanges, previewStaffRoster, renderRosterImportPreview, rosterImportSummary } from "./staff-directory-ui.js";
import { renderStaffCourse, renderStaffMobileNavigation } from "./staff-course-ui.js";
import { renderLearningAutomation, attachLearningAutomation } from "./learning-automation-ui.js";
import { renderLearningRecommendationsManagement, attachLearningRecommendationsManagement } from "./recommendations-ui.js";
import { renderCalendarManagement, attachCalendarManagement } from "./calendar-management-ui.js";
import { renderEmployeeServicesImport, attachEmployeeServicesImport } from "./employee-services-ui.js";
import { renderGatewayManagement, attachGatewayManagement } from "./gateway-ui.js";
import { questionResponseText, readQuestionResponse, renderQuestionResponse } from "./question-response-ui.js";
import { attachLearningContentQuality, renderLearningContentQuality } from "./learning-content-quality-ui.js";
import { renderMotivationReconciliation, attachMotivationReconciliation } from "./motivation-reconciliation-ui.js";
import { allowedManagementSection, renderStaffManagement, renderStaffManagementNavigation, showStaffManagementSection,
  renderManagementCourseAction, confirmOrganizationMove, renderAdminAudit, attachAdminAudit } from "./staff-management-ui.js";
import { changeStaffSection } from "./staff-section-motion.js";
import { renderNotificationPanel, attachNotificationPanel, detachNotificationPanel, watchStaffNotifications } from "./notification-ui.js";
import { renderCompetitionPanel, attachCompetitionPanel } from "./competition-ui.js";
import { adapters } from "./adapters.js";
import { watchPortalSession } from "./session-activity.js";
import { renderLibraryPanel, attachLibrary } from "./library-ui.js";
import { renderStudyMaterial, studyViewId, trackStudyMaterial } from "./material-study-ui.js";
import { portalIcon, renderStaffSearch, attachStaffSearch, staffAvatarText, renderStaffDashboard, attachStaffDashboard, attachStaffProfile, detachStaffDashboardRefresh,
  renderStaffNewsAdmin, attachStaffNewsAdmin } from "./staff-home-ui.js";
import { renderLearningReports, attachLearningReports } from "./learning-reports-ui.js";
import { renderMotivationRules, attachMotivationRules } from "./motivation-ui.js";
import { canUseMotivationTool, motivationLink, motivationManagementSection, showMotivationWorkspace } from "./motivation-management-ui.js";
import { renderAuctionAdmin, renderStaffAuctions, attachAuctionAdmin, attachStaffAuctions } from "./auction-ui.js";

const state = { view: "home" };
const staffBrandText = '<span class="staff-brand-text"><strong>Ruby<span>Market</span></strong><small>Пространство развития</small></span>';
let telegramRegistrationConfig = { enabled: false, botUsername: null };
let registrationPollTimer = null;
let portalModules = { motivationEnabled: true };
let portalRelease = null;
let authScreen = "login";
let loginNotice = "";
const sessionEndNoticeKey = "rm-staff-session-ended";
try {
  if (sessionStorage.getItem(sessionEndNoticeKey)) loginNotice = "Сеанс завершён. Войдите снова.";
  sessionStorage.removeItem(sessionEndNoticeKey);
} catch {}
let registrationStage = "contact";
let registrationRequestToken = "";
let verifiedRegistrationCode = "";
const registrationStorageKey = "rm-staff-registration-request";
try { registrationRequestToken = sessionStorage.getItem(registrationStorageKey) || ""; } catch {}
let signedInEmployee = null;
let sessionWatch;
let focusStaffLibraryCell = false;
let staffLibraryTestAssignment = "";
let staffDashboardMaterial = null;
let adminOrgUnits = [];
const staffManagementLearningSections = ["routes", "results"];
let staffLearningData = { assignments: [], courses: [], attempts: [], attemptsLoaded: false, attemptsTruncated: false, attemptOffset: 0, attemptSearch: "", attemptFilters: { from: "", to: "", assessmentId: "" }, routeCatalog: { courses: [], assessments: [] }, loading: false, error: "" };
let staffLearningView = "completed";
let personalLearning;
let managementLearningLoaded = false;
let focusStaffCourse = false;
let staffCourseLibraryPending = "";
const staffCourseRequests = new WeakMap();
let staffMotivationData = { loaded:false,loading:false,error:"",balance:0,ledger:[],rewards:[] };
let staffMotivationSection = "shop";
let staffCampaignFocus = "";
let staffReportMode;
let detachReports;
let staffReportRun = "";
let staffDashboardTask = "";
let staffThanksView = false;
let staffProfileAwards = false;
const staffRewardFilters = { search: "", category: "", sort: "name", affordable: false };
let staffMaterialContext = null;
const app = document.querySelector("#app");
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
function toast(message) {
  document.querySelector(".toast")?.remove();
  const el = document.createElement("div"); el.className = "toast"; el.setAttribute("role","status"); document.body.append(el);
  el.textContent = message;
  setTimeout(() => el.remove(), 3000);
}
function modal(title, body, actions = "") {
  if(document.querySelector(".modal-backdrop")){document.querySelector(".modal-backdrop").remove(); void finishStaffMaterialActivity();}
  const holder = document.createElement("div"); holder.className = "modal-backdrop";
  holder.innerHTML = `<section class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><h2>${esc(title)}</h2><button class="close-btn" data-action="close-modal" aria-label="Закрыть">×</button></div><div class="modal-content">${body}</div>${actions ? `<div class="form-actions">${actions}</div>` : ""}</section>`;
  holder.addEventListener("click", (e) => { if (e.target === holder) { holder.remove(); void finishStaffMaterialActivity(); } });
  document.body.append(holder);
}
function render() {
  document.body.classList.add("staff-theme");
  personalLearning?.detach();
  personalLearning = null;
  detachReports?.();
  detachReports = null;
  detachStaffDashboardRefresh();
  detachNotificationPanel();
  if (signedInEmployee) {
    const previous = app.querySelector(".staff-header")?.dataset.viewName;
    if (previous && previous!==state.view) changeStaffSection(app.querySelector("#staff-workspace"),renderStaffPreview);
    else renderStaffPreview();
  }
  else {
    watchStaffNotifications(null);
    renderLogin();
  }
}

function renderLogin() {
  const personalAccessEnabled = telegramRegistrationConfig.sessionsEnabled && telegramRegistrationConfig.sessionTransportReady;
  const logo = `<div class="brand"><span class="brand-gem">${portalIcon("ruby")}</span>${staffBrandText}</div>`;
  const signIn = `<h1>Вход в портал</h1><p class="hint">Демо-версия. Логин и пароль — Test.</p>
    <form id="password-login-form">
      <label class="form-field"><span>Логин, телефон или email</span><input class="field" name="identifier" autocomplete="username" maxlength="254" required></label>
      <div class="form-field"><label for="staff-login-password">Пароль</label><div class="login-password-row">
        <input class="field" id="staff-login-password" name="password" type="password" autocomplete="current-password" maxlength="4096" required>
        <button type="button" class="small-btn" data-action="toggle-login-password" aria-controls="staff-login-password" aria-label="Показать пароль" aria-pressed="false">Показать</button>
      </div></div>
      <button class="btn sso-button" type="submit" ${personalAccessEnabled ? "" : "disabled"}>Войти</button>
    </form>
    ${personalAccessEnabled ? "" : '<div class="notice-bar">Вход временно недоступен. Обратитесь к администратору портала.</div>'}
    <div id="password-login-result" class="login-registration-result" role="status">${esc(loginNotice)}</div>`;
  const authMarkup = authScreen === "register" ? registrationMarkup(personalAccessEnabled) :
    authScreen === "recovery" ? renderPasswordRecoveryForm(personalAccessEnabled) : signIn;
  const card = app.querySelector(".staff-login-screen > .login-card");
  if (card) {
    card.innerHTML = logo + authMarkup;
    return;
  }
  app.innerHTML = `<main class="login-screen staff-login-screen"><section class="login-card">${logo}${authMarkup}</section>
    <div class="staff-login-artwork"><div class="staff-login-visual"><span class="staff-learning-emblem">
      <img src="./rubymarket-learning.jpg" width="2048" height="2048" alt="RubyMarket Learning" fetchpriority="high">
    </span></div></div></main>`;
}

function registrationMarkup(enabled) {
  const contact=`<label class="form-field"><span>Телефон или email</span><input class="field" name="contact" autocomplete="username" maxlength="254" required placeholder="Например, +7 700 000-00-00 или name@company.kz"></label>`;
  const form=registrationStage==="contact"?`<p>Введите контакт из кадрового списка. Администратор рассмотрит запрос и сообщит вам код.</p><form id="registration-request-form">${contact}<button class="btn sso-button" ${enabled?"":"disabled"}>Отправить запрос</button></form>`
    :registrationStage==="waiting"?`<p>Запрос отправлен. После одобрения администратором вернитесь сюда и проверьте статус.</p><button class="btn btn-outline" data-action="registration-check-status">Проверить статус</button>`
    :registrationStage==="code"?`<p>Запрос одобрен. Введите код, который сообщил администратор.</p><form id="registration-verify-form"><label class="form-field"><span>Код администратора</span><input class="field" name="code" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" required></label><button class="btn sso-button">Проверить код</button></form>`
    :`<p>Код подтверждён. Создайте пароль для входа.</p><form id="registration-complete-form"><label class="form-field"><span>Придумайте пароль</span><input class="field" name="password" type="password" minlength="12" autocomplete="new-password" required></label><label class="form-field"><span>Повторите пароль</span><input class="field" name="passwordRepeat" type="password" minlength="12" autocomplete="new-password" required></label><button class="btn sso-button">Завершить регистрацию</button></form>`;
  return `<div class="eyebrow">Новый пользователь</div><h1>Регистрация</h1>${form}<div id="email-registration-result" class="login-registration-result" aria-live="polite"></div><button class="text-link" type="button" data-action="show-login">Вернуться ко входу</button>`;
}

function rememberRegistrationRequest(token) {
  registrationRequestToken = token;
  try {
    if (token) sessionStorage.setItem(registrationStorageKey,token);
    else sessionStorage.removeItem(registrationStorageKey);
  } catch {}
}

function registrationFeedback(message) {
  const host = app.querySelector("#email-registration-result");
  if (host) host.textContent = message;
}

async function checkStaffRegistration() {
  const token = registrationRequestToken;
  if (!token) return;
  let message = "";
  let next = "contact";
  try {
    const { status } = await staffApi("/api/auth/registration-requests/status",{
      method:"POST",body:JSON.stringify({requestToken:token}),
    });
    if (status === "pending") {
      next = "waiting";
      message = "Заявка ожидает решения администратора.";
    } else if (["approved","verified"].includes(status)) {
      next = "code";
    } else if (status === "completed") {
      message = "Регистрация завершена. Вернитесь ко входу.";
    } else if (status === "rejected") {
      message = "Заявка закрыта. Уточните причину у администратора или подайте новую заявку.";
    } else {
      message = "Заявка истекла. Подайте новую заявку.";
    }
  } catch (error) {
    if (error.status !== 404) {
      registrationFeedback(error.message);
      return;
    }
    message = error.message;
  }
  if (authScreen !== "register" || token !== registrationRequestToken) return;
  if (next === "contact") rememberRegistrationRequest("");
  verifiedRegistrationCode = "";
  registrationStage = next;
  renderLogin();
  registrationFeedback(message);
}

const staffSidebarPreference = employeeId => `rm-staff-sidebar-collapsed:${employeeId}`;
const compactSidebar = matchMedia("(min-width: 768px) and (max-width: 1050px)");
const desktopManagement = matchMedia("(min-width: 981px)");
let staffSidebarCollapsed;
let staffSidebarModeOverride;
const staffSidebarThemeOverrides = new Map();
let staffSearch;

function staffSidebarUsesDarkTheme(employeeId) {
  if (staffSidebarThemeOverrides.has(employeeId)) return staffSidebarThemeOverrides.get(employeeId);
  try { return localStorage.getItem(`rm-staff-sidebar-dark:${employeeId}`) === "true"; }
  catch { return false; }
}

function staffSidebarIsCollapsed() {
  return (desktopManagement.matches ? staffSidebarModeOverride : undefined) ?? staffSidebarCollapsed ?? compactSidebar.matches;
}

function updateStaffSidebar(shell) {
  const collapsed = staffSidebarIsCollapsed();
  shell.classList.toggle("staff-sidebar-collapsed", collapsed);
  const button = shell.querySelector("[data-action='staff-sidebar-toggle']");
  const label = collapsed ? "Развернуть главное меню" : "Свернуть главное меню";
  button.setAttribute("aria-expanded", String(!collapsed));
  button.setAttribute("aria-label", label);
  button.title = label;
}

function updateStaffNavigation(shell,view,title,subtitle) {
  const header = shell.querySelector(".staff-header");
  header.dataset.viewName = view;
  const heading = header.querySelector(".staff-section-heading");
  const tag = ["home","course","profile"].includes(view) ? "div" : "h1";
  if (heading.firstElementChild.localName!==tag) {
    const label = document.createElement(tag);
    heading.firstElementChild.replaceWith(label);
  }
  heading.firstElementChild.textContent = title;
  heading.lastElementChild.textContent = subtitle;
  const current = view === "course" ? "learning" : view;
  const nav = shell.querySelector("#staff-primary-nav");
  for (const button of shell.querySelectorAll("#staff-primary-nav [data-view], .staff-mobile-nav [data-view]")) {
    const active = button.dataset.view === current;
    if (active) button.setAttribute("aria-current","page");
    else button.removeAttribute("aria-current");
    if (nav.contains(button)) button.classList.toggle("active",active);
  }
  positionStaffNavIndicators(shell);
}

function positionStaffNavIndicators(shell) {
  const nav = shell.querySelector("#staff-primary-nav");
  const active = nav.querySelector("[aria-current='page']");
  const indicator = nav.querySelector(".staff-nav-indicator");
  indicator.hidden = !active;
  if (active) {
    indicator.style.setProperty("--staff-nav-offset",`${active.offsetTop}px`);
    indicator.style.setProperty("--staff-nav-height",`${active.offsetHeight}px`);
  }
  const mobile = shell.querySelector(".staff-mobile-nav");
  const more = mobile.querySelector(".staff-mobile-more");
  const moreActive = Boolean(more.querySelector("[aria-current='page']"));
  more.querySelector("summary").classList.toggle("mobile-more-current", moreActive);
  const mobileActive = moreActive ? more : mobile.querySelector(":scope > [aria-current='page']");
  const mobileIndicator = mobile.querySelector(".staff-mobile-nav-indicator");
  mobileIndicator.hidden = !mobileActive || !mobileActive.offsetWidth;
  if (!mobileIndicator.hidden) {
    mobileIndicator.style.setProperty("--mobile-nav-offset", `${mobileActive.offsetLeft}px`);
    mobileIndicator.style.setProperty("--mobile-nav-width", `${mobileActive.offsetWidth}px`);
  }
}

function renderStaffWorkspace(employee,{storeManager,managementLevel,grants}) {
  if (state.view === "home") return renderStaffDashboard(employee);
  if (state.view === "course") return '<div id="staff-course-page"><p role="status">Загружаем обучение…</p></div>';
  if (state.view === "profile") return '<div id="staff-profile"><p role="status">Загружаем профиль…</p></div>';
  switch (state.view) {
    case "notifications": return renderNotificationPanel();
    case "tasks": return renderPracticalTaskPanel();
    case "reports": return renderLearningReports({storeManager});
    case "library": return renderLibraryPanel();
    case "admin": return renderStaffManagement(managementLevel,grants);
    case "motivation": return renderStaffMotivation();
    case "learning":
      if (staffLearningData.loading) return '<div class="card info-card">Загружаем ваши учебные данные…</div>';
      if (staffLearningData.error) return `<div class="notice-bar">${esc(staffLearningData.error)}</div>`;
      return renderStaffAssignments();
    default: return "";
  }
}

window.addEventListener("resize",()=>{
  const shell = app.querySelector(".staff-shell");
  if (shell) positionStaffNavIndicators(shell);
});
compactSidebar.addEventListener("change",()=>{
  const shell = app.querySelector(".staff-shell");
  if (shell) updateStaffSidebar(shell);
});
desktopManagement.addEventListener("change",()=>{
  const shell = app.querySelector(".staff-shell");
  if (shell) updateStaffSidebar(shell);
});

// Measure visible space independently of the picker’s CSS anchor after scrolling.
if (CSS.supports("appearance", "base-select") && CSS.supports("selector(select::picker(select))")) {
  const visualViewport = window.visualViewport;
  const updatePickerSpace = select => {
    const {top, bottom} = select.getBoundingClientRect();
    const viewportTop = visualViewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (visualViewport?.height ?? window.innerHeight);
    const above = top - viewportTop;
    const below = viewportBottom - bottom;
    const minSpace = Math.min(select.options.length, 2) * 32 + 18;
    const opensAbove = below < minSpace && above > below;
    select.toggleAttribute("data-picker-above", opensAbove);
    select.style.setProperty("--portal-picker-space", `${Math.max(0, (opensAbove ? above : below) - 8)}px`);
  };
  const preparePicker = event => {
    if (!(event.target instanceof Element)) return;
    const select = event.target.closest("select") ?? event.target.closest("label")?.control;
    if (select?.matches(".staff-theme select:not(:open)") && getComputedStyle(select).appearance === "base-select") {
      updatePickerSpace(select);
    }
  };
  document.addEventListener("pointerdown", preparePicker, true);
  document.addEventListener("keydown", preparePicker, true);
  (visualViewport ?? window).addEventListener("resize", () => {
    const openPicker = document.querySelector(".staff-theme select:open");
    if (openPicker) updatePickerSpace(openPicker);
  });
}

function renderStaffPreview() {
  const employee = signedInEmployee;
  const previousLibrary = app.querySelector("#library-employee");
  const darkSidebar = staffSidebarUsesDarkTheme(employee.id);
  const focusNews = state.view === "news";
  if (focusNews) state.view = "home";
  if (state.view === "course" && !staffCourseId()) state.view = "learning";
  if (!portalModules.motivationEnabled && state.view === "motivation") state.view = "home";
  const roles = (employee.roles || []).map(role => esc(role.name)).join(", ") || "Сотрудник";
  const managementLevel = staffManagementLevel();
  const grants = staffCustomPermissions();
  const manager = Boolean(allowedManagementSection("", managementLevel, grants));
  if (state.view === "admin" && !manager) state.view = "home";
  const canViewReports = staffPermission("reports.read");
  const storeManager = employee.roles.some(role=>role.code==="store_manager" && role.scope_org_unit_id);
  if (state.view === "reports" && !canViewReports) state.view = "home";
  const navItem = (view, label) => {
    const active = state.view === view || (view === "learning" && state.view === "course");
    return `<button type="button" class="nav-button ${active ? "active" : ""}" data-view="${view}" aria-label="${label}" title="${label}" ${active ? 'aria-current="page"' : ""}>
      <span class="ico" aria-hidden="true">${portalIcon(view)}</span><span class="staff-nav-label">${label}</span></button>`;
  };
  const title = ({ profile: "Мой профиль", notifications: "Уведомления", tasks: "Задания", news: "Новости", library: "Библиотека", learning: "Моё обучение", course: "Учебный курс", reports: storeManager ? "Аналитика" : "Отчёты по обучению", motivation: "Мотивация", admin: "Центр управления" })[state.view] || "Главная";
  const subtitle = ({ profile: "Личные данные и безопасность", tasks: "Практика и обратная связь", news: "Объявления RubyMarket", library: "Ответы и рабочие материалы",
    learning: "Мои знания и развитие", reports: storeManager ? "Обучение команды" : "Назначения, тесты и материалы", motivation: "Ваш баланс и история начислений",
    admin: "Персонал и сервисы", notifications: "Сообщения и напоминания",
    course: "Материалы и задания курса" })[state.view] || "Задачи и события";
  let shell = app.querySelector(".staff-shell");
  const inManagement = state.view === "admin";
  if (inManagement !== Boolean(shell?.classList.contains("staff-management-mode"))) {
    staffSidebarModeOverride = inManagement;
  }
  const shellKey = JSON.stringify([employee.id,portalModules.motivationEnabled,canViewReports,managementLevel,grants]);
  if (shell?.dataset.shellKey !== shellKey) {
    app.innerHTML = `<div class="shell staff-shell"><aside class="sidebar${darkSidebar ? " staff-sidebar-dark" : ""}" id="sidebar"><div class="brand"><button type="button" class="staff-sidebar-toggle" data-action="staff-sidebar-toggle" aria-controls="staff-primary-nav">
    <span class="brand-gem">${portalIcon("ruby")}</span><span class="staff-sidebar-chevron" aria-hidden="true"></span></button>
    <span class="brand-gem staff-brand-static">${portalIcon("ruby")}</span>
    ${staffBrandText}</div>
    <nav id="staff-primary-nav" class="nav" aria-label="Основная навигация">
    <span class="staff-nav-indicator" aria-hidden="true" hidden></span>
    ${navItem("home", "Главная")}${navItem("learning", "Моё обучение")}${navItem("library", "Библиотека")}${navItem("tasks", "Задания")}
    ${portalModules.motivationEnabled ? navItem("motivation", "Мотивация") : ""}${canViewReports ? navItem("reports", "Аналитика") : ""}
    ${manager ? navItem("admin", "Управление") : ""}</nav>
    <div class="sidebar-bottom staff-sidebar-footer">
      <button class="staff-sidebar-theme" type="button" data-action="staff-sidebar-theme" role="switch"
        aria-checked="${darkSidebar}" aria-label="Цвет панели — тёмная тема" title="Переключить цвет боковой панели">
        <span class="staff-sidebar-theme-track" aria-hidden="true"></span>
        <span class="staff-sidebar-theme-label" aria-hidden="true">
          Цвет панели
          <small class="staff-sidebar-theme-light">Светлая</small>
          <small class="staff-sidebar-theme-dark">Тёмная</small>
        </span>
      </button>
    </div>
    </aside><main class="main"><header class="topbar staff-header" data-view-name="${state.view}">
      <div class="staff-header-context">
        <button type="button" class="staff-mobile-brand" data-view="home" aria-label="RubyMarket, главная"><span class="brand-gem">${portalIcon("ruby")}</span></button>
        <div class="staff-section-heading"><div></div><p></p></div>
      </div>
      ${renderStaffSearch()}
      <div class="top-actions">
        <button class="icon-btn staff-notice-button" type="button" data-view="notifications" aria-label="Уведомления" title="Уведомления">${portalIcon("bell")}<span class="dot" data-staff-notice-dot hidden></span></button>
        <button class="user-menu" type="button" data-view="profile" aria-label="Мой профиль">
          <span class="avatar" data-staff-avatar>${esc(staffAvatarText(employee))}</span><span><strong>${esc(employee.fullName)}</strong><small>${roles}</small></span>
          ${portalIcon("chevron")}
        </button>
      </div></header>${manager ? renderStaffManagementNavigation(managementLevel,grants,portalIcon) : ""}
      <section class="content" id="staff-workspace" tabindex="-1"></section></main>${renderStaffMobileNavigation(state.view, { reports: canViewReports, admin: manager, motivation: portalModules.motivationEnabled }, portalIcon)}</div>`;
    shell = app.querySelector(".staff-shell");
    shell.dataset.shellKey = shellKey;
    staffSearch = attachStaffSearch(shell.querySelector("[data-staff-search]"),staffApi);
  }
  shell.classList.toggle("staff-management-mode", inManagement);
  const managementRail = shell.querySelector(".management-rail");
  if (managementRail) managementRail.inert = !inManagement;
  updateStaffSidebar(shell);
  const changingView = shell.querySelector(".staff-header").dataset.viewName !== state.view;
  if (changingView) {
    const more = shell.querySelector(".staff-mobile-more");
    if (more.contains(document.activeElement)) more.querySelector("summary").focus({preventScroll:true});
    staffSearch.reset();
    more.open = false;
  }
  updateStaffNavigation(shell,state.view,title,subtitle);
  const workspace = shell.querySelector("#staff-workspace");
  const wasFocused = workspace.contains(document.activeElement);
  workspace.innerHTML = renderStaffWorkspace(employee,{storeManager,managementLevel,grants});
  if (wasFocused && document.activeElement === document.body) workspace.focus({preventScroll:true});
  watchStaffNotifications(employee.id,staffApi,app.querySelector("[data-staff-notice-dot]"));
  if (state.view === "course") void loadStaffCoursePage();
  if(state.view==="motivation"&&!staffMotivationData.loaded&&!staffMotivationData.loading) void loadStaffMotivation();
  if (state.view === "notifications") attachNotificationPanel(app.querySelector("#notification-panel"), staffApi, portalModules.motivationEnabled, canViewReports);
  if (state.view === "motivation" && staffMotivationSection === "rating") attachCompetitionPanel(app.querySelector("#competitions-staff"), staffApi);
  if (state.view === "motivation" && staffMotivationSection === "auctions") attachStaffAuctions(app.querySelector("#staff-auctions"), staffApi, employee.id, staffMotivationData.balance, refreshStaffMotivation, toast);
  const pointTransfers = app.querySelector("[data-staff-point-transfers]");
  if (pointTransfers) attachPointTransfers(pointTransfers, staffApi, esc, message => {
    toast(message);
    void refreshStaffMotivation();
  });
  const rewardShop = app.querySelector("#staff-reward-shop");
  if (rewardShop) attachRewardShop(rewardShop, staffMotivationData, esc, staffRewardFilters);
  const campaigns = app.querySelector("#staff-campaigns");
  if (campaigns) {
    attachStaffCampaigns(campaigns,staffApi,esc,staffCampaignFocus);
    staffCampaignFocus = "";
  }
  if (state.view !== "library") staffSearch.setLibrarySearch(null);
  if (state.view === "library") {
    const library = app.querySelector("#library-employee");
    const cellId = staffLibraryCellId();
    const libraryRoute = cellId && location.hash;
    library.dataset.routeCell = libraryRoute;
    const [,materialId,materialVersion] = location.hash.match(/\/material\/([A-Za-z0-9_-]{1,140})\/([1-9]\d{0,8})$/) || [];
    const filterCatalog = attachLibrary(library,staffApi,{cellId,materialId,materialVersion:Number(materialVersion), searchField:staffSearch.field,
      focusCell:focusStaffLibraryCell || previousLibrary?.dataset.routeCell!==libraryRoute,
      focusRequirement:staffDashboardMaterial,layoutAdmin:isStaffPortalAdmin(),notify:toast,
      openAssignment:({assignmentId,selfStarted})=>{
        staffLibraryTestAssignment = selfStarted ? assignmentId : "";
        openStaffAssignment(assignmentId);
      }});
    staffSearch.setLibrarySearch(cellId ? ()=>{
      if (!staffSearch.field.value.trim()) return;
      rememberStaffPage();
      history.pushState({rmStaffView:"library"},"","#library");
      render();
      window.scrollTo({top:0,left:0,behavior:"instant"});
    } : filterCatalog);
    focusStaffLibraryCell = false;
    staffDashboardMaterial = null;
  }
  if (state.view === "profile") {
    void attachStaffProfile(app.querySelector("#staff-profile"), staffApi, avatar => {
      if (signedInEmployee?.id !== employee.id) return;
      signedInEmployee.avatar = avatar;
      const header = app.querySelector("[data-staff-avatar]");
      if (header) header.textContent = avatar.symbol;
    }, { focusAwards:staffProfileAwards });
    staffProfileAwards = false;
  }
  if (state.view === "tasks") attachPracticalTaskPanel(app.querySelector("#staff-tasks"), staffApi, esc, staffDashboardTask);
  if (state.view === "reports") {
    detachReports = attachLearningReports(app.querySelector("#learning-reports"), staffApi, {
      mode: staffReportMode, initialRun: staffReportRun, onModeChanged: value => { staffReportMode = value; },
    });
    staffReportRun = "";
  }
  if (state.view === "home") {
    void attachStaffDashboard(app.querySelector("#staff-dashboard-data"), staffApi, openStaffAssignment, {
      focusNews, focusThanks:staffThanksView, employeeId:employee.id, invalidateBalance:() => { staffMotivationData.loaded = false; },
    });
    staffThanksView = false;
  }
  if (state.view === "learning") {
    const content = app.querySelector(".content");
    const weeklyHost = document.createElement("section");
    weeklyHost.id = "learning-current-week";
    weeklyHost.className = "card info-card learning-knowledge";
    weeklyHost.innerHTML = '<h2 tabindex="-1">Текущая неделя</h2><p role="status">Загружаем…</p>';
    content.insertAdjacentHTML("afterbegin",renderPersonalLearning());
    const profile = content.querySelector("[data-personal-learning]");
    profile.after(weeklyHost);
    personalLearning = attachPersonalLearning(profile,staffApi,esc);
    void attachWeeklyLearning(weeklyHost,staffApi,esc,personalLearning.refresh,{packageId:staffWeeklyPackageId()});
  }
  if (state.view === "admin") showManagementSection();
}

function isStaffPortalAdmin() {
  return signedInEmployee?.roles?.some(role => role.code === "portal_admin");
}

function staffCustomPermissions() {
  return [...new Set((signedInEmployee?.roles || []).flatMap(role => role.permissions || []))];
}

function staffPermission(permission) {
  const roles = signedInEmployee?.roles || [];
  if (roles.some(role => ["portal_admin", "training_manager"].includes(role.code))) return true;
  if (["reports.read", "learning.assign", "results.read"].includes(permission) && staffManagementLevel() === "scoped") return true;
  return staffCustomPermissions().includes(permission);
}

function staffManagementLevel() {
  if (isStaffPortalAdmin()) return "admin";
  const roles = signedInEmployee?.roles || [];
  if (roles.some(role => role.code === "training_manager")) return "training";
  if (roles.some(role => ["store_manager", "area_manager", "regional_manager"].includes(role.code) && role.scope_org_unit_id)) return "scoped";
  return staffCustomPermissions().length ? "custom" : null;
}

function staffManagementRoute() {
  return location.hash.match(/^#management\/([a-z-]+)(?:\?.*)?$/)?.[1] || "";
}

function staffLocationView() {
  if (staffCourseId()) return "course";
  if (staffWeeklyPackageId()) return "learning";
  if (staffLibraryCellId() || location.hash === "#library") return "library";
  return staffManagementRoute() ? "admin" : "home";
}

function showManagementSection(focus = false) {
  const workspace = app.querySelector(".management-workspace");
  const navigation = app.querySelector("#staff-management-nav");
  const requested = staffManagementRoute();
  const level = staffManagementLevel(), grants = staffCustomPermissions();
  const section = allowedManagementSection(requested, level, grants);
  const current = workspace?.querySelector("[data-management-pane]:not([hidden])");
  const change = () => {
    showStaffManagementSection(workspace,navigation,section,mountManagementSection,focus);
    if (!section?.startsWith("motivation-") || !workspace) return;
    const body = workspace.querySelector(`[data-management-pane="${section}"] [data-management-body]`);
    const query = new URLSearchParams(location.hash.split("?")[1]);
    showMotivationWorkspace(body, section, requested || section, query, {
      level, grants, api: staffApi, escape: esc, mount: mountMotivationTool, focus,
    });
    if (requested === "motivation-settings" && isStaffPortalAdmin()) openMotivationSettings();
  };
  if (focus && current && current.dataset.managementPane!==section) changeStaffSection(workspace.querySelector(".management-main"),change);
  else change();
  if (requested === "roster-import" && section === "employees") {
    const controls = workspace?.querySelector("[data-directory-import]");
    if (controls) controls.open = true;
  }
  if (requested === "point-transfers" && section === "peer-thanks") {
    const controls = workspace?.querySelector("[data-point-transfer-controls]");
    if (controls) controls.open = true;
  }
}

function openManagementSection(requested, {gatewayState} = {}) {
  const level = staffManagementLevel();
  if (!level) return;
  const [path] = requested.split("?");
  const motivation = motivationManagementSection(path, level, staffCustomPermissions());
  const section = motivation || allowedManagementSection(path, level, staffCustomPermissions());
  if (!section) return;
  const route = motivation || path === "roster-import" && section === "employees" ? requested : section;
  if (location.hash !== `#management/${route}`) {
    if (!confirmLearningCellLeave()) return;
    rememberStaffPage();
    history.pushState({rmStaffView:"admin",...(section==="integrations" && ["returns","roster"].includes(gatewayState) ? {rmGatewayState:gatewayState} : {})},
      "",`#management/${route}`);
  }
  state.view = "admin";
  const currentPane = app.querySelector("[data-management-pane]:not([hidden])");
  if (!app.querySelector(".management-workspace")) render();
  if (!motivation || currentPane?.dataset.managementPane !== section) window.scrollTo(0, 0);
  showManagementSection(true);
}

function mountManagementSection(body, section) {
  if (staffManagementLearningSections.includes(section)) {
    if (staffLearningData.loading) { body.innerHTML = '<p role="status">Загружаем учебные данные…</p>'; return; }
    if (staffLearningData.error) {
      body.innerHTML = `<div class="notice-bar" role="alert">${esc(staffLearningData.error)}</div><button class="small-btn" data-action="staff-refresh-learning">Повторить</button>`;
      return;
    }
    if (!managementLearningLoaded) {
      body.innerHTML = '<p role="status">Загружаем учебные данные…</p>';
      void refreshStaffLearning();
      return;
    }
  }
  const refreshCatalog = () => {
    const workspace = body.closest(".management-workspace");
    void staffApi("/api/learning/manage/catalog").then(catalog => {
      if (!workspace?.isConnected) return;
      staffLearningData.routeCatalog = catalog;
      const createRoute = workspace.querySelector('[data-action="staff-route-new"]');
      if (createRoute) createRoute.disabled = !(catalog.assessments.length + (catalog.cells?.length || 0));
    }).catch(error => toast(error.message));
  };
  const learning = {
    "weekly-learning": [renderWeeklyManagement, () => attachWeeklyManagement(body,staffApi,esc)],
    automation: [renderLearningAutomation, () => attachLearningAutomation(body, staffApi, esc)],
    recommendations: [renderLearningRecommendationsManagement, () => attachLearningRecommendationsManagement(body, staffApi, esc)],
    tasks: [renderPracticalTaskManagement, () => attachPracticalTaskManagement(body, staffApi, esc)],
    routes: [renderStaffRouteAdminPanel, () => {
      if (staffPermission("learning.assign")) {
        attachLearningAssignmentBatch(body, staffApi, esc, () => void refreshStaffLearning({refreshManagement:false}));
      }
    }],
    results: [renderStaffAttemptsPanel, () => {
      if (!staffLearningData.attemptsLoaded) void loadStaffAttempts(false, body);
    }],
    "learning-cells": [renderLearningCells, () => attachLearningCells(body.querySelector("[data-learning-cells]"),staffApi,esc,refreshCatalog)],
    "content-quality": [renderLearningContentQuality, () => attachLearningContentQuality(body,staffApi,esc)],
    news: [renderStaffNewsAdmin, () => attachStaffNewsAdmin(body.querySelector(".staff-news-management"), staffApi)],
    calendar: [renderCalendarManagement, () => attachCalendarManagement(body, staffApi, esc)],
  };
  const admin = {
    employees: () => {
      const controls = body.querySelector("[data-directory-import]");
      controls.addEventListener("toggle", () => { if (controls.open) void refreshRosterImportHistory(); });
      return refreshStaffDirectory();
    },
    registrations: refreshRegistrationRequests,
    recovery: () => attachPasswordRecoveryAdministration(body.querySelector("[data-password-recovery-admin]"), staffApi),
    "custom-roles": () => attachCustomRoles(body.querySelector("[data-custom-roles]"), staffApi, esc, () => {
      app.querySelectorAll('[data-management-pane="roles"] [data-management-body], [data-management-pane="role-rules"] [data-management-body]')
        .forEach(pane => pane.replaceChildren());
    }),
    roles: refreshAdminRoles, "role-rules": () => attachScopedRoleRules(body.querySelector("[data-scoped-role-rules]"), staffApi, esc, refreshAdminRoles),
    organization: refreshAdminOrgUnits,
    audit: () => attachAdminAudit(body, staffApi, esc),
    "dashboard-policy": () => attachDashboardPolicy(body, staffApi, esc),
    "turnover-kpi": () => attachTurnoverImport(body, staffApi, esc),
    "service-import": () => attachEmployeeServicesImport(body, staffApi, esc),
    integrations: () => attachGatewayManagement(body,staffApi,esc,{initialState:history.state?.rmGatewayState}),
    "peer-thanks": () => {
      attachPeerThanksManagement(body.querySelector("[data-manage-thanks]"),staffApi,esc);
      attachPointTransferManagement(body.querySelector("[data-manage-point-transfers]"),staffApi,esc);
    },
  };
  const [markup, attach] = learning[section] || [];
  const html = markup?.() || (isStaffPortalAdmin() && renderStaffAccessSection(section));
  if (!html) return;
  body.innerHTML = html;
  void (attach || admin[section])?.();
}

function renderStaffAccessSection(section) {
  switch (section) {
    case "audit": return renderAdminAudit();
    case "recovery": return renderPasswordRecoveryAdministration();
    case "service-import": return renderEmployeeServicesImport();
    case "dashboard-policy": return renderDashboardPolicy();
    case "turnover-kpi": return renderTurnoverImport();
    case "peer-thanks": return `<details class="management-disclosure" data-point-transfer-controls>
      <summary>Переводы баллов</summary>${renderPointTransferManagement()}</details>${renderPeerThanksManagement()}`;
    case "integrations": return `<section class="card settings-card"><h2>Версия портала</h2><p>${portalRelease ? esc(portalRelease) : "Номер сборки отсутствует"}</p></section>${renderGatewayManagement()}`;
    case "employees": return `${renderDirectoryImport()}
      <section class="card settings-card"><div class="management-toolbar"><button class="small-btn" type="button" data-action="staff-list-refresh">Обновить реестр</button></div><p>Зарегистрированные сотрудники отмечены отдельно. Редактирование меняет профиль; удаление архивирует запись и сохраняет учебную историю.</p><div id="staff-directory-list">Загрузка списка…</div></section>`;
    case "role-rules": return renderScopedRoleRules();
    case "custom-roles": return renderCustomRoles();
    case "roles": return `<section class="card settings-card"><div class="management-toolbar"><button class="small-btn" type="button" data-action="access-role-refresh">Обновить роли</button><a class="small-btn" href="#management/custom-roles" data-management-section="custom-roles">Пользовательские роли</a><a class="small-btn" href="#management/role-rules" data-management-section="role-rules">Правила назначения</a></div><p>Назначайте сотрудникам роли портала. Для управляющих выбирается подразделение, к которому будет ограничен доступ.</p><form id="admin-access-role-form" class="form-grid"><label class="form-field"><span>Сотрудник с активной учётной записью</span><select class="select" name="employeeId" required><option value="">Загрузка списка…</option></select></label><label class="form-field"><span>Роль</span><select class="select" name="roleCode" required><option value="">Выберите роль</option></select></label><label class="form-field" id="access-role-scope-field" hidden><span>Область доступа</span><select class="select" name="scopeOrgUnitId"><option value="">Выберите подразделение</option></select></label><button class="btn" type="submit">Назначить роль</button></form><div id="access-role-assignments">Загрузка назначений…</div></section>`;
    case "organization": return `<section class="card settings-card"><div class="management-toolbar"><button class="small-btn" type="button" data-action="org-unit-refresh">Обновить структуру</button></div><p>Создавайте уровни компании и связывайте их родительскими подразделениями. Магазины из кадрового импорта можно переместить под регион или область; сотрудники и роли останутся привязаны к ID узла.</p><form id="admin-org-unit-form" class="form-grid"><label class="form-field"><span>Название подразделения</span><input class="field" name="name" required maxlength="160" placeholder="Например, Регион Алматы"></label><label class="form-field"><span>Тип узла</span><select class="select" name="unitType" required><option value="">Выберите тип</option><option value="company">Компания</option><option value="region">Регион</option><option value="area">Область / кластер</option><option value="store">Магазин</option><option value="department">Подразделение</option><option value="team">Команда</option></select></label><label class="form-field" id="org-parent-field" hidden><span>Родительский узел</span><select class="select" name="parentId"><option value="">Без родителя</option></select></label><button class="btn" type="submit">Создать узел</button></form><div id="admin-org-units">Загрузка структуры…</div></section>`;
    case "registrations": return `<section class="card settings-card"><div class="management-toolbar"><button class="small-btn" type="button" data-action="registration-requests-refresh">Обновить заявки</button></div><div id="registration-requests-list">Загрузка заявок…</div><div id="admin-registration-result" class="login-registration-result" aria-live="polite"></div></section>`;
  }
}

function renderDirectoryImport() {
  return `<details class="card settings-card roster-import-panel" data-directory-import>
    <summary>Импорт кадрового списка</summary>
    <p>Загрузите полный актуальный список сотрудников. До подтверждения портал покажет, какие записи изменятся.</p>
    <p>Укажите ФИО и, если есть, телефон или email. При первой загрузке портал присвоит сотруднику ID. При совпадении ФИО у нескольких сотрудников или смене ФИО укажите <code>portal_id</code> существующей карточки. Для остатков отпуска добавьте <code>available_days</code> и при необходимости <code>leave_as_of</code> (ГГГГ-ММ-ДД).</p>
    <p>Для сверки с порталом скачайте ID сотрудников и коды подразделений. Перенесите их в столбцы <code>portal_id</code> и <code>org_unit_code</code> полного кадрового файла.</p>
    <div class="management-toolbar">
      <a class="small-btn" href="/api/admin/registration/reference/employees.csv">Скачать ID сотрудников</a>
      <a class="small-btn" href="/api/admin/registration/reference/units.csv">Скачать коды подразделений</a>
    </div>
    <form id="admin-registry-import-form" class="form-grid roster-import-fields">
      <label class="form-field"><span>Файл CSV</span><input class="field" name="roster" type="file" accept=".csv,text/csv" required></label>
      <button class="btn" type="submit">Проверить список</button>
    </form>
    <div id="admin-roster-preview" class="login-registration-result" aria-live="polite"></div>
    <div class="roster-import-history" data-roster-import-history></div>
  </details>`;
}

async function refreshAdminRoles(){const host=document.querySelector("#access-role-assignments"),form=document.querySelector("#admin-access-role-form");if(!host||!form)return;try{const data=await staffApi("/api/admin/access/roles"),employeeSelect=form.elements.employeeId,roleSelect=form.elements.roleCode,scopeSelect=form.elements.scopeOrgUnitId;employeeSelect.innerHTML=`<option value="">Выберите сотрудника</option>${data.employees.map(e=>`<option value="${esc(e.id)}" ${e.account_status!=="active"?"disabled":""}>${esc(e.full_name)} · ${esc(e.id)}${e.account_status!=="active"?" · учётная запись не активна":""}</option>`).join("")}`;roleSelect.innerHTML=`<option value="">Выберите роль</option>${data.roles.map(r=>`<option value="${esc(r.code)}" data-scope-type="${esc(r.scopeType||"")}">${esc(r.name)}</option>`).join("")}`;scopeSelect.innerHTML=`<option value="">Выберите подразделение</option>${data.units.map(u=>`<option value="${esc(u.id)}" data-unit-type="${esc(u.unit_type)}">${esc(u.name)} · ${u.unit_type}</option>`).join("")}`;const assignmentHost=document.querySelector("#access-role-assignments");assignmentHost.innerHTML=data.assignments.length?`<div class="table-wrap"><table><thead><tr><th>Сотрудник</th><th>Роль</th><th>Область доступа</th><th>Источник</th><th></th></tr></thead><tbody>${data.assignments.map(a=>`<tr><td>${esc(a.full_name)}<small>${esc(a.employee_id)}</small></td><td>${esc(a.role_name)}</td><td>${esc(a.scope_name||"Весь портал")}</td><td>${a.assignment_source==="manual"?"Назначена вручную":a.assignment_source==="import"?"Импортирована":"По правилу"}</td><td>${a.automation_managed ? `<a class="small-btn" href="#management/role-rules" data-management-section="role-rules">Открыть правила</a>` : `<button class="small-btn" data-action="access-role-revoke" data-id="${esc(a.id)}" data-name="${esc(a.full_name)}" data-role="${esc(a.role_name)}">Отозвать</button>`}</td></tr>`).join("")}</tbody></table></div>`:"Назначенных ролей нет.";updateAccessRoleScope();}catch(error){host.textContent=error.message;}}

function updateAccessRoleScope() {
  const form = document.querySelector("#admin-access-role-form");
  if (!form) return;
  const scopeType = form.elements.roleCode.selectedOptions[0]?.dataset.scopeType || "";
  const scopeSelect = form.elements.scopeOrgUnitId;
  form.querySelector("#access-role-scope-field").hidden = !scopeType;
  scopeSelect.disabled = !scopeType;
  scopeSelect.required = Boolean(scopeType);
  for (const option of scopeSelect.options) {
    if (option.value) option.disabled = option.hidden = option.dataset.unitType !== scopeType;
  }
  if (scopeSelect.selectedOptions[0]?.disabled) scopeSelect.value = "";
}

const orgTypeNames = { company: "Компания", region: "Регион", area: "Область / кластер", store: "Магазин", department: "Подразделение", team: "Команда" };
const orgAllowedParents = { company: [], region: ["company"], area: ["region"], store: ["area", "region"], department: ["company", "region", "area", "store"], team: ["department", "store"] };

function orgUnitLabel(unit) {
  return esc(`${unit.name} · ${orgTypeNames[unit.unit_type] || unit.unit_type}${unit.parent_name ? ` · ${unit.parent_name}` : ""}`);
}

function parentOptionMarkup(unitType, currentUnitId = "", selectedId = "") {
  const allowed = orgAllowedParents[unitType] || [];
  const options = adminOrgUnits.filter(unit =>
    unit.id !== currentUnitId && (unit.id === selectedId || (unit.active && allowed.includes(unit.unit_type))));
  const placeholder = unitType === "store" || unitType === "company" ? "Без родителя" : "Выберите родителя";
  return `<option value="">${placeholder}</option>${options.map(unit =>
    `<option value="${esc(unit.id)}"${unit.id === selectedId ? " selected" : ""}>${orgUnitLabel(unit)}</option>`).join("")}`;
}

function updateOrgParentOptions() {
  const form = document.querySelector("#admin-org-unit-form");
  if (!form) return;
  const type = form.elements.unitType.value;
  const select = form.elements.parentId;
  const current = adminOrgUnits.some(unit => unit.id === select.value && unit.active && orgAllowedParents[type]?.includes(unit.unit_type))
    ? select.value : "";
  const needsParentField = Boolean(type && type !== "company");
  form.querySelector("#org-parent-field").hidden = !needsParentField;
  select.disabled = !needsParentField;
  select.required = needsParentField && type !== "store";
  select.innerHTML = parentOptionMarkup(type, "", current);
  if (!needsParentField) select.value = "";
}

function orderedOrgUnits(units) {
  const children = new Map();
  for (const unit of units) {
    const parent = unit.parent_id || "";
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(unit);
  }
  for (const group of children.values()) group.sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const visited = new Set();
  const ordered = [];
  function visit(unit, depth) {
    if (visited.has(unit.id)) return;
    visited.add(unit.id);
    ordered.push({ unit, depth });
    for (const child of children.get(unit.id) || []) visit(child, depth + 1);
  }
  for (const root of children.get("") || []) visit(root, 0);
  for (const unit of units) visit(unit, 0);
  return ordered;
}

function orgUnitRow({ unit, depth }) {
  return `<tr><td><span class="org-tree-name" style="--org-depth:${Math.min(depth, 6)}">${esc(unit.name)}</span><small>${esc(orgTypeNames[unit.unit_type] || unit.unit_type)}</small><small>Код для CSV: ${esc(unit.external_id || unit.id)}</small></td>
    <td>${esc(unit.parent_name || "Верхний уровень")}</td><td>${unit.active_employees}</td><td>${unit.active ? "Активно" : "Отключено"}</td>
    <td><details class="org-unit-edit"><summary>Настроить</summary>
    <form class="org-unit-edit-form" data-id="${esc(unit.id)}">
      <label class="form-field"><span>Название</span><input class="field" name="name" required maxlength="160" value="${esc(unit.name)}"></label>
      <label class="form-field"><span>Родитель</span><select class="select" name="parentId" ${unit.unit_type === "company" ? "disabled" : ""}>${parentOptionMarkup(unit.unit_type, unit.id, unit.parent_id || "")}</select></label>
      <div class="org-unit-actions"><button class="small-btn" type="submit">Сохранить</button>
      <button type="button" class="small-btn" data-action="org-unit-toggle" data-id="${esc(unit.id)}">${unit.active ? "Отключить" : "Включить"}</button></div>
    </form></details></td></tr>`;
}

function renderEmployeeOrgForm(employees) {
  const active = employees.filter(employee => employee.employment_status === "active");
  if (!active.length || !adminOrgUnits.some(unit => unit.active)) return "";
  return `<h3>Подразделение сотрудника</h3>
    <form id="admin-org-employee-form" class="form-grid">
      <label class="form-field"><span>Сотрудник</span><select class="select" name="employeeId" required>
        <option value="">Выберите сотрудника</option>
        ${active.map(employee => `<option value="${esc(employee.id)}" data-unit="${esc(employee.org_unit_id || "")}">${esc(employee.full_name)} · ${esc(employee.id)}</option>`).join("")}
      </select></label>
      <label class="form-field"><span>Подразделение</span><select class="select" name="unitId">
        <option value="">Без привязки к узлу</option>
        ${adminOrgUnits.filter(unit => unit.active).map(unit => `<option value="${esc(unit.id)}">${orgUnitLabel(unit)}</option>`).join("")}
      </select></label>
      <div class="form-actions"><button class="btn btn-outline" type="submit">Сохранить подразделение</button></div>
    </form>`;
}

async function refreshAdminOrgUnits() {
  const host = document.querySelector("#admin-org-units");
  if (!host) return;
  try {
    const [tree, directory] = await Promise.all([
      staffApi("/api/admin/org-units"), staffApi("/api/admin/employees"),
    ]);
    adminOrgUnits = tree.units;
    updateOrgParentOptions();
    const rows = orderedOrgUnits(adminOrgUnits).map(orgUnitRow).join("");
    const table = rows ? `<div class="table-wrap"><table><thead><tr><th>Подразделение</th><th>Родитель</th><th>Активных сотрудников</th><th>Статус</th><th>Управление</th></tr></thead><tbody>${rows}</tbody></table></div>` : "Подразделений пока нет.";
    host.innerHTML = table + renderEmployeeOrgForm(directory.employees);
  } catch (error) {
    host.textContent = error.message;
  }
}

async function saveOrgUnit(form) {
  const values = new FormData(form);
  const unit = adminOrgUnits.find(item => item.id === form.dataset.id);
  if (form.dataset.id && !unit) return;
  const parentId = String(values.get("parentId") || "");
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const data = { name: String(values.get("name") || ""), parentId };
    if (unit) data.active = Boolean(unit.active);
    else data.unitType = String(values.get("unitType") || "");
    const route = unit ? `/api/admin/org-units/${encodeURIComponent(unit.id)}` : "/api/admin/org-units";
    if (unit && (unit.parent_id || "") !== parentId) {
      const { impact } = await staffApi(`${route}/preview`,{method:"POST",body:JSON.stringify(data)});
      if (!form.isConnected || !(await confirmOrganizationMove(impact,esc))) return;
      data.previewFingerprint = impact.fingerprint;
    }
    await staffApi(route, {
      method: unit ? "PUT" : "POST", body: JSON.stringify(data),
    });
    if (!unit) form.reset();
    await Promise.all([refreshAdminOrgUnits(), refreshAdminRoles(), refreshStaffDirectory()]);
    toast(unit ? "Подразделение обновлено" : "Подразделение создано");
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
}

async function toggleOrgUnit(button) {
  const unit = adminOrgUnits.find(item => item.id === button.dataset.id);
  if (!unit) return;
  const active = !unit.active;
  if (!active && !confirm(`Отключить подразделение «${unit.name}»?`)) return;
  button.disabled = true;
  try {
    await staffApi(`/api/admin/org-units/${encodeURIComponent(unit.id)}`, {
      method: "PUT", body: JSON.stringify({ name: unit.name, parentId: unit.parent_id || "", active }),
    });
    await Promise.all([refreshAdminOrgUnits(), refreshAdminRoles(), refreshStaffDirectory()]);
    toast(active ? "Подразделение включено" : "Подразделение отключено");
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
}

async function saveEmployeeOrgUnit(form) {
  const values = new FormData(form);
  const employeeId = values.get("employeeId");
  const unitId = values.get("unitId") || null;
  if (!employeeId || !confirm("Изменить подразделение сотрудника? Это может изменить, кто видит его данные обучения.")) return;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await staffApi(`/api/admin/employees/${encodeURIComponent(employeeId)}/org-unit`, {
      method: "PUT", body: JSON.stringify({ unitId }),
    });
    await Promise.all([refreshAdminOrgUnits(), refreshStaffDirectory()]);
    toast("Подразделение сотрудника изменено");
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
}

function mountMotivationTool(body, tool, query) {
  const allowed = id => canUseMotivationTool(id, staffManagementLevel(), staffCustomPermissions());
  if (!allowed(tool)) return;
  const pick = selector => body.querySelector(selector);
  const options = { create: query.get("create") === "1", event: query.get("event") === "1",
    rule: query.get("rule"), award: query.get("award"), campaign: query.get("campaign") };
  const auditOptions = { group: "motivation-workspace" };
  const panels = {
    "motivation-rules": [renderMotivationRules, () => attachMotivationRules(pick("[data-motivation-rules]"), staffApi,
      { ...options, canOpenAward: allowed("digital-achievements") })],
    "motivation-events": [() => renderMotivationRules({ eventsOnly: true }),
      () => attachMotivationRules(pick("[data-motivation-rules]"), staffApi)],
    campaigns: [renderCampaignsManagement, () => attachCampaignsManagement(pick("[data-campaigns-management]"), staffApi, esc, options)],
    "motivation-campaign-reports": [() => renderCampaignsManagement({ reportsOnly: true }),
      () => attachCampaignsManagement(pick("[data-campaigns-management]"), staffApi, esc, { reportsOnly: true })],
    competitions: [() => renderCompetitionPanel(true), () => attachCompetitionPanel(pick("#competitions-admin"), staffApi, true)],
    "digital-achievements": [renderAchievementCatalog, () => attachAchievementCatalog(pick("[data-achievement-catalog]"), staffApi, esc, options)],
    certificates: [renderCertificateManagement, () => attachCertificateManagement(body, staffApi, esc)],
    rewards: [renderRewardShopManagement, () => attachRewardShopManagement(pick("#reward-catalog-admin"), staffApi, esc)],
    redemptions: [renderRewardRedemptionsManagement, () => attachRewardRedemptionsManagement(pick("#reward-redemptions-admin"), staffApi, esc)],
    auctions: [renderAuctionAdmin, () => attachAuctionAdmin(pick("#auction-admin"), staffApi)],
    "motivation-reconciliation": [renderMotivationReconciliation, () => attachMotivationReconciliation(body, staffApi, esc)],
    "motivation-operations": [() => `<div class="motivation-context-actions">
      ${motivationLink("redemptions", "История заявок")}${motivationLink("certificates", "Учебные сертификаты")}
      </div>${renderPointTransferManagement({ readOnly:true })}${renderPeerThanksManagement({ readOnly:true })}`, () => {
      attachPointTransferManagement(pick("[data-manage-point-transfers]"), staffApi, esc);
      attachPeerThanksManagement(pick("[data-manage-thanks]"), staffApi, esc);
    }],
    "motivation-audit": [() => renderAdminAudit(auditOptions), () => attachAdminAudit(body, staffApi, esc, auditOptions)],
  };
  const [renderTool, attach] = panels[tool];
  body.innerHTML = renderTool();
  void attach();
  const expanded = pick("#auction-admin, #competitions-admin, [data-mechanic-rule-panel], [data-mechanic-journal]");
  if (expanded) expanded.open = true;
}

function openMotivationSettings(trigger = document.activeElement) {
  if (!isStaffPortalAdmin() || document.querySelector("[data-motivation-settings-dialog]")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "shop-dialog";
  dialog.dataset.motivationSettingsDialog = "";
  dialog.setAttribute("aria-labelledby", "motivation-settings-title");
  dialog.innerHTML = `<div class="shop-dialog-head"><h2 id="motivation-settings-title">Общие настройки мотивации</h2>
    <form method="dialog"><button class="small-btn" autofocus>Закрыть</button></form></div>
    <div class="motivation-module-toggle"><div><b>Мотивация для сотрудников</b>
    <small>${portalModules.motivationEnabled ? "Включена" : "Отключена"}</small></div>
    <button type="button" class="small-btn" data-action="motivation-toggle">${portalModules.motivationEnabled ? "Отключить блок" : "Включить блок"}</button></div>`;
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

function refreshStaffDirectory() {
  return attachStaffDirectory(document.querySelector('#staff-directory-list'), staffApi, toast);
}

function refreshRosterImportHistory() {
  return attachRosterImportHistory(document.querySelector("[data-roster-import-history]"),staffApi);
}

async function refreshRegistrationRequests() {
  const host=document.querySelector("#registration-requests-list"); if(!host) return;
  const labels = { pending:"Ожидает решения", approved:"Код выдан", verified:"Код проверен" };
  try { const data=await staffApi("/api/admin/registration/requests");
    host.innerHTML=data.requests.length?`<div class="table-wrap"><table><thead><tr><th>Сотрудник</th><th>Канал</th><th>Статус</th><th>Действия</th></tr></thead>
      <tbody>${data.requests.map(r=>`<tr><td>${esc(r.full_name)}</td>
        <td>${r.contact_type==="phone"?"Телефон":"Email"}</td><td>${labels[r.status]}</td>
        <td><div class="library-actions">
          ${r.status==="pending"?`<button type="button" class="small-btn" data-action="registration-request-approve" data-id="${esc(r.id)}">Принять и показать код</button>`:""}
          <button type="button" class="small-btn" data-action="registration-request-reject" data-id="${esc(r.id)}" data-name="${esc(r.full_name)}">
            ${r.status==="pending"?"Отклонить":"Отозвать код"}</button>
        </div></td></tr>`).join("")}</tbody></table></div>`:"Открытых заявок нет.";
  } catch(error) { host.textContent=error.message; }
}

function openRegistrationRejection(button) {
  const dialog = document.createElement("dialog");
  dialog.className = "shop-dialog";
  dialog.setAttribute("aria-labelledby","registration-rejection-title");
  dialog.innerHTML = `<h2 id="registration-rejection-title">${esc(button.textContent.trim())}</h2>
    <p>${esc(button.dataset.name)}</p>
    <form><label class="form-field"><span>Причина для журнала действий</span>
      <textarea class="field" name="reason" maxlength="300" rows="3" required></textarea></label>
      <p role="status" data-rejection-status></p>
      <div class="form-actions"><button class="small-btn" type="submit" formmethod="dialog" formnovalidate>Отмена</button>
        <button class="btn" type="submit" data-reject-confirm>Подтвердить</button></div>
    </form>`;
  const form = dialog.querySelector("form");
  form.addEventListener("submit",async event=>{
    if (!event.submitter?.hasAttribute("data-reject-confirm")) return;
    event.preventDefault();
    const submit = event.submitter;
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await staffApi("/api/admin/registration/requests/reject",{
        method:"POST",body:JSON.stringify({requestId:button.dataset.id,reason:form.elements.reason.value}),
      });
      dialog.close();
      document.querySelector("#admin-registration-result")?.replaceChildren();
      await refreshRegistrationRequests();
      toast("Заявка закрыта.");
    } catch (error) { dialog.querySelector("[data-rejection-status]").textContent = error.message; }
    finally { submit.disabled = false; }
  });
  dialog.addEventListener("close",()=>dialog.remove(),{once:true});
  document.body.append(dialog);
  dialog.showModal();
}

function renderStaffMotivation(){
  if(!staffMotivationData.loaded)return `<section class="card info-card" role="status">Загружаем ваш баланс и историю…</section>`;
  if(staffMotivationData.error)return `<section class="card info-card"><div class="notice-bar">${esc(staffMotivationData.error)}</div><button class="btn btn-outline" data-action="motivation-refresh">Повторить</button></section>`;
  const sections = {
    shop: "Магазин подарков", auctions: "Аукционы", orders: "Мои заявки", rating: "Соревнования", points: "История баллов",
    campaigns: "Акции",
    ...(staffMotivationData.showPointTransfers ? { transfers: "Переводы" } : {}),
  };
  const views = {
    shop: () => renderRewardShop(staffMotivationData, esc),
    auctions: renderStaffAuctions,
    orders: () => renderRewardOrders(staffMotivationData.redemptions || [], esc),
    rating: renderCompetitionPanel,
    campaigns: renderStaffCampaigns,
    points: () => renderRewardLedger(staffMotivationData.ledger, esc),
    transfers: renderPointTransfers,
  };
  const section = Object.hasOwn(sections, staffMotivationSection) ? staffMotivationSection : "shop";
  return `<section class="card shop-balance" aria-label="Баланс RubyMarket"><div><small>Ваш баланс</small>
    <strong>${staffMotivationData.balance.toLocaleString("ru-RU")} баллов</strong></div>
    <button type="button" class="small-btn" data-action="motivation-refresh">Обновить</button></section>
    <nav class="shop-navigation" aria-label="Разделы мотивации">
      ${Object.entries(sections).map(([id, label]) => `<button type="button" class="small-btn" data-action="staff-motivation-section"
        data-section="${id}" aria-pressed="${section === id}">${label}</button>`).join("")}</nav>
    ${views[section]()}`;
}

async function loadStaffMotivation(){
  staffMotivationData.loading=true;
  try{const data=await staffApi("/api/motivation/summary");staffMotivationData={...data,loaded:true,loading:false,error:""};}
  catch(error){staffMotivationData={...staffMotivationData,loaded:true,loading:false,error:error.message};}
  if(state.view==="motivation")render();
}

async function refreshStaffMotivation(){staffMotivationData.loaded=false;await loadStaffMotivation();}

function renderStaffAssignments() {
  const rows = staffLearningData.assignments;
  const urgent = rows.filter(item=>item.urgent && !["completed","cancelled"].includes(item.status));
  return `${urgent.length ? `<section class="card settings-card learning-knowledge" aria-labelledby="staff-urgent-learning">
    <h2 id="staff-urgent-learning">Срочные назначения</h2>
    <ul class="service-items">${urgent.map(item=>`<li><strong>${esc(item.title)}</strong>
      <button type="button" class="small-btn" data-action="staff-open-assignment" data-id="${esc(item.id)}">Открыть</button></li>`).join("")}</ul>
  </section>` : ""}
  <details class="card settings-card learning-knowledge" data-staff-learning-history>
    <summary>История обучения и индивидуальный маршрут</summary><div data-staff-learning-records>${renderLearningRecords(rows)}</div></details>`;
}

function renderLearningRecords(rows) {
  if (!rows.length) return "<p>Назначений пока нет.</p>";
  const groups = {
    active: rows.filter(item => item.status !== "completed" && item.status !== "cancelled"),
    completed: rows.filter(item => item.status === "completed"),
    closed: rows.filter(item => item.status === "cancelled"),
  };
  if (staffLearningView === "closed" && !groups.closed.length) staffLearningView = "completed";
  const labels = { active: "Активные", completed: "Завершённые", ...(groups.closed.length && { closed: "Закрытые" }) };
  const visible = groups[staffLearningView];
  return `<div class="filter-chips" role="group" aria-label="Статусы обучения">${Object.entries(labels).map(([id, label]) =>
    `<button class="chip ${id === staffLearningView ? "active" : ""}" type="button" data-action="staff-learning-section" data-id="${id}"
      aria-pressed="${id === staffLearningView}">${label} · ${groups[id].length}</button>`).join("")}</div>
    ${visible.length ? `<section class="grid grid-2">${visible.map(staffAssignmentCard).join("")}</section>` : `<section class="card info-card"><p>В этой группе пока нет назначений.</p></section>`}`;
}

function staffAssignmentCard(item) {
  const progress = Math.max(0, Math.min(100, Number(item.progress_percent || 0)));
  const courseTypeLabel = item.urgent ? "Срочно" : item.self_started ? "Самостоятельно" :
    (({ standalone: "Курс", route: "Маршрут", mandatory: "Обязательное обучение", library: "Библиотека" })[item.course_type] || "Обучение");
  const dueAt = item.due_at ? new Date(item.due_at) : null;
  const due = dueAt && Number.isFinite(+dueAt) ? new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", day: "numeric", month: "long", year: "numeric" }).format(dueAt) : "Без срока";
  const overdue = !["completed", "cancelled"].includes(item.status) && (item.status === "overdue" || (dueAt && +dueAt < Date.now()));
  const label = overdue ? "Просрочено" : ({ completed: "Завершено", in_progress: "В процессе", cancelled: "Закрыто" })[item.status] || "Назначено";
  return `<article class="card course-card staff-assignment"><div class="course-cover wine"><span class="course-type">${courseTypeLabel} · v${item.course_version}</span><span class="cover-mark">✦</span></div><div class="course-body"><div class="course-foot"><span class="status ${item.status === "completed" ? "ok" : overdue ? "warn" : ""}">${label}</span><span>${esc(due)}</span></div><h3>${esc(item.title)}</h3><p>${esc(item.description || "Учебный курс RubyMarket")}</p><div class="progress" aria-label="Прогресс ${progress}%"><span style="width:${progress}%"></span></div><div class="course-foot"><span>${progress}% выполнено</span><span>${(item.assessments || []).length} тестов</span></div>${item.status === "cancelled" ? "" : `<div style="margin-top:13px"><button class="small-btn" data-action="staff-open-assignment" data-id="${esc(item.id)}">Открыть обучение →</button></div>`}</div></article>`;
}

function renderStaffRouteAdminPanel() {
  const canEdit = staffPermission("courses.manage");
  const canAssign = staffPermission("learning.assign");
  const routes = staffLearningData.courses.filter(course => course.course_type === "route");
  const archived = routes.filter(course => course.status === "archived");
  const active = routes.filter(course => course.status !== "archived");
  const selectableCount = staffLearningData.routeCatalog.assessments.length + (staffLearningData.routeCatalog.cells?.length || 0);
  const card = course => {
    const status = { archived: "В архиве", draft: "Черновик", published: "Опубликован" }[course.status];
    return `<article class="card info-card"><span class="status ${course.status === "published" ? "ok" : ""}">${status} · версия ${course.current_version}</span>
      <h3>${esc(course.title)}</h3><p>${esc(course.description || "Учебный маршрут")}</p>
      ${course.status === "draft" && course.published_version ? `<p class="hint">Для назначений доступна v${course.published_version}</p>` : ""}
      <div class="form-actions">
      ${canAssign && course.status !== "archived" && course.published_version ? `<button type="button" class="small-btn" data-assign-route="${esc(course.id)}">Назначить</button>` : ""}
      ${canEdit && course.status !== "archived" ? `<button class="small-btn" data-action="staff-route-edit" data-id="${esc(course.id)}">${course.status === "published" ? "Создать новую версию" : "Настроить маршрут"}</button>
        ${course.published_version > 1 ? `<button class="small-btn" data-action="staff-route-transfer" data-id="${esc(course.id)}">Перенести назначения</button>` : ""}` : ""}
      ${canEdit ? renderManagementCourseAction(course, esc) : ""}</div></article>`;
  };
  return `${canEdit ? `<div class="section-title"><button class="btn" data-action="staff-route-new" ${selectableCount ? "" : "disabled"}>Создать маршрут</button></div>` : ""}
    <section class="grid grid-2">${active.map(card).join("") || `<div class="card info-card">Активных маршрутов пока нет.</div>`}</section>
    ${canAssign ? renderLearningAssignmentBatch(portalIcon) : ""}
    ${archived.length ? `<details class="management-disclosure"><summary>Архив маршрутов (${archived.length})</summary><div class="grid grid-2">${archived.map(card).join("")}</div></details>` : ""}`;
}

function renderStaffAttemptsPanel() {
  const assessments = [...staffLearningData.routeCatalog.assessments, ...(staffLearningData.routeCatalog.archivedAssessments || [])];
  const attempts = staffLearningData.attempts || [];
  const filters = staffLearningData.attemptFilters || {};
  const rows = visibleStaffAttempts().map(renderStaffAttemptRow).join("");
  return `<section class="card settings-card"><form id="staff-attempt-filter-form"><div class="form-grid">
    <label class="form-field"><span>С даты</span><input class="field" type="date" name="from" value="${esc(filters.from || "")}"></label>
    <label class="form-field"><span>По дату</span><input class="field" type="date" name="to" value="${esc(filters.to || "")}"></label>
    <label class="form-field"><span>Тест</span><select class="select" name="assessmentId"><option value="">Все тесты</option>
      ${assessments.map(item => `<option value="${esc(item.id)}" ${filters.assessmentId === item.id ? "selected" : ""}>${esc(item.title)} · ${esc(item.course_title)}</option>`).join("")}
    </select></label>
    <label class="form-field"><span>Поиск по сотруднику или тесту</span><input class="field" type="search" id="staff-attempt-search" value="${esc(staffLearningData.attemptSearch || "")}" placeholder="ФИО, ID сотрудника или название"></label>
    </div><div class="form-actions"><button type="submit" class="btn btn-outline">Показать результаты</button>
    <button class="small-btn" type="button" data-action="staff-attempt-export" ${attempts.length ? "" : "disabled"}>Выгрузить CSV</button></div></form>
    <p class="hint" data-attempt-status role="status">${staffLearningData.attemptsLoaded ? `Загружено попыток: ${attempts.length}` : "Загружаем результаты…"}</p>
    <div class="table-wrap"><table class="data-table" aria-label="Результаты тестов"><thead><tr><th>Сотрудник</th><th>Тест</th><th>Попытка</th><th>Результат</th><th>Дата</th><th>Зачёт</th><th>Действия</th></tr></thead>
    <tbody id="staff-attempt-rows">${rows || `<tr><td colspan="7" class="empty">${staffLearningData.attemptsLoaded ? "Попыток за выбранный период нет." : "Ожидание данных"}</td></tr>`}</tbody></table></div>
    ${staffLearningData.attemptsTruncated ? '<div class="form-actions"><button type="button" class="small-btn" data-action="staff-attempt-more">Загрузить следующие результаты</button></div>' : ""}
  </section>`;
}

function renderStaffAttemptRow(attempt) {
  const status = attempt.status === "passed" ? "Сдан" : attempt.status === "voided" ? "Исключён" : "Не сдан";
  const date = attempt.submitted_at ? new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(attempt.submitted_at)) : "—";
  return `<tr><td class="primary">${esc(attempt.full_name)}<small>${esc(attempt.employee_id)} · ${esc(attempt.position_title || "")}</small></td><td>${esc(attempt.assessment_title)}<small>${esc(attempt.course_title || "")}</small></td><td>№ ${attempt.attempt_number} · v${attempt.version}</td><td><span class="status ${attempt.status === "passed" ? "ok" : attempt.status === "voided" ? "warn" : ""}">${attempt.score_percent}% · ${status}</span></td><td>${date}</td><td>${attempt.counted ? "Да" : "Нет"}${attempt.bonus_points_awarded ? `<small>+${attempt.bonus_points_awarded} баллов</small>` : ""}</td><td><div class="actions"><button class="small-btn" data-action="staff-attempt-review" data-id="${esc(attempt.id)}">Результат</button>${staffPermission("results.correct") && attempt.status !== "voided" ? `<button class="small-btn" data-action="staff-attempt-correct" data-id="${esc(attempt.id)}">Изменить</button><button class="small-btn" data-action="staff-attempt-exclude-open" data-id="${esc(attempt.id)}">Исключить</button>` : ""}</div></td></tr>`;
}

function visibleStaffAttempts() {
  const query = String(document.querySelector("#staff-attempt-search")?.value ?? staffLearningData.attemptSearch ?? "").toLocaleLowerCase("ru").trim();
  return staffLearningData.attempts.filter(attempt => !query || `${attempt.full_name} ${attempt.employee_id} ${attempt.assessment_title} ${attempt.course_title}`.toLocaleLowerCase("ru").includes(query));
}

async function loadStaffAttempts(append = false, host = app.querySelector('[data-management-pane="results"] [data-management-body]')) {
  const form = host?.querySelector("#staff-attempt-filter-form");
  if (!form || host.getAttribute("aria-busy") === "true") return;
  const values = new FormData(form);
  const filters = append ? staffLearningData.attemptFilters : {
    from: String(values.get("from") || ""), to: String(values.get("to") || ""), assessmentId: String(values.get("assessmentId") || ""),
  };
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  query.set("limit", "1000");
  const offset = append ? staffLearningData.attemptOffset : 0;
  query.set("offset", String(offset));
  host.setAttribute("aria-busy", "true");
  const status = host.querySelector("[data-attempt-status]");
  const active = document.activeElement;
  status.textContent = "Загружаем результаты…";
  try {
    const result = await staffApi(`/api/learning/manage/attempts?${query.toString()}`);
    if (!form.isConnected) return;
    staffLearningData.attemptFilters = filters;
    staffLearningData.attempts = append ? [...staffLearningData.attempts, ...(result.attempts || [])] : (result.attempts || []);
    staffLearningData.attemptOffset = result.nextOffset ?? staffLearningData.attempts.length;
    staffLearningData.attemptsTruncated = Boolean(result.truncated);
    staffLearningData.attemptsLoaded = true;
    const restoreFocus = host.contains(active) && document.activeElement === active;
    host.removeAttribute("aria-busy");
    host.innerHTML = renderStaffAttemptsPanel();
    if (restoreFocus) {
      const replacement = active.id ? document.getElementById(active.id) : [...host.querySelectorAll("button, input, select")].find(control =>
        (active.name && control.name === active.name) || (active.type === "submit" && control.type === "submit") ||
        (active.dataset.action && control.dataset.action === active.dataset.action));
      (replacement || host.querySelector("#staff-attempt-search"))?.focus({ preventScroll: true });
    }
  } catch (error) {
    status.textContent = `Не удалось загрузить результаты. ${error.message}`;
  } finally {
    if (form.isConnected) host.removeAttribute("aria-busy");
  }
}

async function exportStaffAttempts() {
  const all = [];
  let offset = 0;
  let truncated = true;
  try {
    while (truncated && offset <= 100000) {
      const query = new URLSearchParams({ limit: "5000", offset: String(offset) });
      for (const [key, value] of Object.entries(staffLearningData.attemptFilters || {})) if (value) query.set(key, value);
      const page = await staffApi(`/api/learning/manage/attempts?${query.toString()}`);
      all.push(...(page.attempts || []));
      offset = page.nextOffset ?? offset + (page.attempts || []).length;
      truncated = Boolean(page.truncated) && Boolean(page.attempts?.length);
    }
    const needle = String(staffLearningData.attemptSearch || "").toLocaleLowerCase("ru").trim();
    const selected = all.filter(attempt => !needle || `${attempt.full_name} ${attempt.employee_id} ${attempt.assessment_title} ${attempt.course_title}`.toLocaleLowerCase("ru").includes(needle));
    const rows = [["Сотрудник", "ID сотрудника в портале", "Должность", "Курс", "Тест", "Попытка", "Версия", "Дата", "Результат %", "Статус", "В зачёте", "Баллы", "Бонус", "Время, сек", "Корректировка"]];
    for (const attempt of selected) rows.push([attempt.full_name, attempt.employee_id, attempt.position_title, attempt.course_title, attempt.assessment_title, attempt.attempt_number, attempt.version, attempt.submitted_at, attempt.score_percent, attempt.status, attempt.counted ? "Да" : "Нет", attempt.earned_points, attempt.bonus_points_awarded, attempt.duration_seconds, attempt.correction_reason]);
    makeCSV(rows, "rezultaty-obucheniya-rubymarket.csv");
    toast(`В CSV выгружено попыток: ${selected.length}${truncated ? " · выгрузка достигла предельного диапазона" : ""}`);
  } catch (error) { toast(`Не удалось подготовить CSV: ${error.message}`); }
}

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return [minutes && `${minutes} мин`, remainder && `${remainder} сек`].filter(Boolean).join(" ") || "0 сек";
}

async function reviewStaffAttempt(id, editable = true) {
  try {
    const data = await staffApi(`/api/learning/attempts/${encodeURIComponent(id)}`);
    const attempt = data.attempt;
    const answers = data.answers.map((item, index) => {
      const key = item.answerKey || {};
      const correct = key.correctOrder ?? key.correctMatches ?? key.correctIndices;
      const format = value => questionResponseText(item.questionType,key,value);
      return `<div class="answer-row"><b>${index + 1}. ${esc(item.prompt)}${item.questionVersion ? ` · v${item.questionVersion}` : ""}</b><span>Ответ: ${esc(format(item.answer))} · ${item.correct ? "верно" : "ошибка"}<br>Правильный ответ: ${esc(correct ? format(correct) : "—")} · ${item.earnedPoints ?? 0}/${item.points}</span></div>`;
    }).join("");
    modal(`Результат · ${attempt.employeeName}`, `<div class="result-summary"><div><small>ID сотрудника</small><b>${esc(attempt.employeeId)}</b></div><div><small>Тест / версия</small><b>${esc(attempt.title)} · v${attempt.version}</b></div><div><small>Попытка и дата</small><b>№ ${attempt.attempt} · ${esc(attempt.submittedAt || "")}</b></div><div><small>Результат</small><b>${attempt.scorePercent}% · ${attempt.status === "passed" ? "сдан" : attempt.status === "voided" ? "исключён" : "не сдан"}</b></div><div><small>В зачёте</small><b>${attempt.counted ? "Да" : "Нет"}</b></div><div><small>Время</small><b>${formatDuration(attempt.durationSeconds || 0)}</b></div><div><small>Начислено по тесту</small><b>${attempt.bonusPoints} баллов</b></div></div><h3 style="font:700 13px Manrope;margin:18px 0 7px">Ответы сотрудника</h3>${answers || `<p>Ответы не сохранены для этой попытки.</p>`}${attempt.correctionReason ? `<div class="notice-bar">Основание последнего изменения: ${esc(attempt.correctionReason)}</div>` : ""}`, `<button class="btn btn-outline" data-action="close-modal">Закрыть</button>${editable && attempt.status !== "voided" ? `<button class="btn btn-outline" data-action="staff-attempt-correct" data-id="${esc(attempt.id)}">Изменить результат</button>` : ""}`);
  } catch (error) { toast(error.message); }
}

async function openStaffAttemptCorrection(id) {
  try {
    const data = await staffApi(`/api/learning/attempts/${encodeURIComponent(id)}`);
    const attempt = data.attempt;
    modal("Корректировка результата", `<form id="staff-attempt-correction-form"><input type="hidden" name="id" value="${esc(id)}"><div class="form-grid"><div class="form-field"><label>Итоговый результат, %</label><input class="field" name="scorePercent" type="number" min="0" max="100" value="${attempt.scorePercent}" required></div><label class="staff-route-required"><input type="checkbox" name="counted" ${attempt.counted ? "checked" : ""}> Учитывать результат</label></div><div class="form-field"><label>Причина корректировки</label><textarea class="field" name="reason" rows="3" maxlength="1000" required></textarea></div></form><p class="hint">Сервер пересчитает статус и бонус по правилам зафиксированной версии теста. Изменение будет записано в аудит.</p>`, `<button class="btn btn-outline" data-action="close-modal">Отмена</button><button class="btn" data-action="staff-attempt-correction-save">Сохранить</button>`);
  } catch (error) { toast(error.message); }
}

function openStaffAttemptExclude(id) {
  modal("Исключить попытку из зачёта?", `<form id="staff-attempt-exclusion-form"><input type="hidden" name="id" value="${esc(id)}"><div class="form-field"><label>Основание исключения</label><textarea class="field" name="reason" rows="3" maxlength="1000" required placeholder="Укажите причину. Запись останется в истории и аудите."></textarea></div></form>`, `<button class="btn btn-outline" data-action="close-modal">Отмена</button><button class="btn" data-action="staff-attempt-exclude-confirm">Исключить попытку</button>`);
}

async function saveStaffAttemptCorrection() {
  const form = document.querySelector("#staff-attempt-correction-form");
  if (!form?.reportValidity()) return;
  const values = new FormData(form);
  try {
    await staffApi(`/api/learning/attempts/${encodeURIComponent(values.get("id"))}/correction`, { method: "POST", body: JSON.stringify({ scorePercent: Number(values.get("scorePercent")), counted: values.get("counted") === "on", reason: String(values.get("reason") || "").trim() }) });
    document.querySelector(".modal-backdrop")?.remove();
    toast("Результат исправлен; причина сохранена в аудите");
    await refreshStaffLearning();
  } catch (error) { toast(error.message); }
}

async function excludeStaffAttempt() {
  const form = document.querySelector("#staff-attempt-exclusion-form");
  if (!form?.reportValidity()) return;
  const values = new FormData(form);
  try {
    await staffApi(`/api/learning/attempts/${encodeURIComponent(values.get("id"))}/exclude`, { method: "POST", body: JSON.stringify({ reason: String(values.get("reason") || "").trim() }) });
    document.querySelector(".modal-backdrop")?.remove();
    toast("Попытка исключена из зачёта; запись сохранена");
    await refreshStaffLearning();
  } catch (error) { toast(error.message); }
}

function routeStepTargetOptions(stepType, selectedId = "", savedTitle = "", savedVersion = null) {
  const catalog = stepType === "assessment" ? staffLearningData.routeCatalog.assessments
    : stepType === "library" ? staffLearningData.routeCatalog.library || []
    : stepType === "cell" ? staffLearningData.routeCatalog.cells || []
    : stepType === "course" ? staffLearningData.routeCatalog.courses : [];
  const options = catalog.map(item => {
    let label = item.title;
    if (stepType === "assessment") label = `${item.title} · ${item.course_title || "самостоятельный тест"}`;
    else if (stepType === "cell" && item.id === selectedId && savedVersion) label = `${savedTitle || item.title} · версия ${savedVersion}`;
    else if (["library","cell"].includes(stepType)) label = `${item.title} · версия ${item.version}`;
    return `<option value="${esc(item.id)}" ${item.id === selectedId ? "selected" : ""}>${esc(label)}</option>`;
  }).join("");
  const savedOption = stepType === "material" ? `<option value="${esc(selectedId)}" selected>${esc(savedTitle || "Материал текущего маршрута")}</option>` : "";
  const missing = ["library","cell"].includes(stepType) && selectedId && !catalog.some(item => item.id === selectedId);
  const placeholder = missing ? `${stepType === "cell" ? "Ячейка недоступна" : "Материал недоступен"}. Выберите замену.` : "Выберите содержание";
  return `<option value="">${placeholder}</option>${savedOption}${options}`;
}

function staffRouteStepRow(step = {}) {
  const stepType = ["course", "assessment", "material", "library", "cell"].includes(step.step_type) ? step.step_type : "cell";
  const targetId = String(step.target_id || "");
  const types = {cell:"Учебная ячейка"};
  if (stepType === "assessment" || staffLearningData.routeCatalog.assessments.length) types.assessment = "Опубликованный тест";
  const previousLabel = {course:"Вложенное обучение",library:"Материал библиотеки",material:"Материал маршрута"}[stepType];
  if (previousLabel) types[stepType] = previousLabel;
  return `<div class="staff-route-step" data-route-step data-pinned-id="${esc(targetId)}" data-pinned-type="${stepType}" data-pinned-version="${esc(step.target_version || "")}"><div class="staff-route-step-index" aria-hidden="true">↕</div><div class="form-field"><label>Тип шага</label><select class="select" name="stepType">${Object.entries(types).map(([key,label])=>`<option value="${key}" ${key===stepType ? "selected" : ""}>${label}</option>`).join("")}</select></div><div class="form-field"><label>Содержание</label><select class="select" name="targetId" required>${routeStepTargetOptions(stepType, targetId, step.title, step.target_version)}</select>${step.target_version ? `<small class="hint">Закреплена v${step.target_version}</small>` : ""}</div><label class="staff-route-required"><input type="checkbox" name="required" ${step.required === 0 ? "" : "checked"}> Обязательный</label><div class="staff-route-step-actions"><button type="button" class="small-btn" data-action="staff-route-up" aria-label="Переместить шаг вверх">↑</button><button type="button" class="small-btn" data-action="staff-route-down" aria-label="Переместить шаг вниз">↓</button><button type="button" class="small-btn" data-action="staff-route-remove" aria-label="Удалить шаг">Удалить</button></div></div>`;
}

function openNewStaffRoute() {
  if (!staffLearningData.routeCatalog.assessments.length && !staffLearningData.routeCatalog.cells?.length) {
    toast("Сначала опубликуйте учебную ячейку или тест");
    return;
  }
  showStaffRouteEditor({ id: "", title: "", description: "", steps: [] });
}

async function openStaffRouteEditor(courseId) {
  try {
    const data = await staffApi(`/api/learning/manage/courses/${encodeURIComponent(courseId)}/route`);
    showStaffRouteEditor({ ...data.course, steps: data.steps || [] });
  } catch (error) { toast(error.message); }
}

async function openRouteTransfer(courseId) {
  try {
    const data = await staffApi(`/api/learning/manage/courses/${encodeURIComponent(courseId)}/route-transfer`);
    if (!data.sources.length) { toast("У этого маршрута нет предыдущих опубликованных версий."); return; }
    modal("Перенос назначений", `<div id="staff-route-transfer" data-id="${esc(courseId)}">
      <p>Целевая версия: v${data.targetVersion}. Переносятся только назначения без активности. Их сроки сохраняются.</p>
      <label class="form-field"><span>Из какой версии переносить</span><select class="select" name="sourceVersion">
      ${data.sources.map(source => `<option value="${source.version}">v${source.version} · ${esc(source.title)} · ${source.count} назначений</option>`).join("")}
      </select></label>
      <p role="status" data-transfer-status></p><div data-transfer-preview></div></div>`,
    '<button class="btn btn-outline" data-action="close-modal">Закрыть</button><button class="btn" data-action="staff-transfer-preview">Посмотреть список</button>');
    const form = document.querySelector("#staff-route-transfer");
    form?.querySelector("select").addEventListener("change", () => {
      form.querySelector("[data-transfer-preview]").textContent = "";
      form.querySelector("[data-transfer-status]").textContent = "";
    });
  } catch (error) { toast(error.message); }
}

async function processRouteTransfer(action, button) {
  const form = document.querySelector("#staff-route-transfer");
  if (!form) return;
  const selector = form.querySelector("select");
  const sourceVersion = Number(selector.value);
  const preview = form.querySelector("[data-transfer-preview]");
  const status = form.querySelector("[data-transfer-status]");
  const previewButton = document.querySelector('[data-action="staff-transfer-preview"]');
  const apply = action === "apply";
  if (apply && !confirm("Создать назначения на новой версии для сотрудников из списка «Будет перенесено»?")) return;
  if (!apply) preview.textContent = "";
  status.textContent = apply ? "Выполняем перенос…" : "Проверяем назначения…";
  button.disabled = true;
  if (previewButton) previewButton.disabled = true;
  selector.disabled = true;
  try {
    const path = `/api/learning/manage/courses/${encodeURIComponent(form.dataset.id)}/route-transfer/${action}`;
    const result = await staffApi(path, { method: "POST", body: JSON.stringify({ sourceVersion, ...(apply ? { digest: button.dataset.digest } : {}) }) });
    if (apply) {
      preview.textContent = "";
      status.textContent = `Перенесено на v${result.targetVersion}: ${result.transferred}.`;
      return;
    }
    const reasons = { completed: "Уже завершено", inactive: "Сотрудник неактивен", started: "Обучение уже начато",
      already_assigned: "Новая версия уже назначена", duplicate_source: "Несколько открытых назначений",
      weekly_pinned: "Версия закреплена в недельном пакете", content_unavailable: "Материал в архиве или сотруднику недоступен" };
    status.textContent = `В v${result.targetVersion} будет перенесено: ${result.eligibleCount}. Останется на прежней версии: ${result.rows.length - result.eligibleCount}.`;
    preview.innerHTML = result.rows.length ? `<div class="table-wrap"><table><thead><tr><th>Сотрудник</th><th>Срок</th><th>Решение</th></tr></thead><tbody>
      ${result.rows.map(row => `<tr><td>${esc(row.name)}</td><td>${esc(row.dueAt ? new Date(row.dueAt).toLocaleDateString("ru-RU") : "Без срока")}</td>
      <td>${esc(row.reason ? reasons[row.reason] : "Будет перенесено")}</td></tr>`).join("")}</tbody></table></div>
      ${result.eligibleCount ? `<button class="btn" data-action="staff-transfer-apply" data-digest="${esc(result.digest)}">Подтвердить перенос</button>` : ""}`
      : "<p>На этой версии нет открытых или завершённых назначений.</p>";
  } catch (error) {
    preview.textContent = "";
    status.textContent = error.message;
  } finally {
    button.disabled = false;
    if (previewButton) previewButton.disabled = false;
    selector.disabled = false;
  }
}

function showStaffRouteEditor(route) {
  const firstType = staffLearningData.routeCatalog.cells?.length ? "cell" : "assessment";
  const steps = route.steps.length ? route.steps : [{ step_type: firstType, required: 1 }];
  const body = `<form id="staff-route-form">
    <input type="hidden" name="routeId" value="${esc(route.id || "")}">
    <div class="form-grid"><div class="form-field"><label>Название маршрута</label><input class="field" name="title" maxlength="160" required value="${esc(route.title || "")}" placeholder="Например: Адаптация продавца"></div>
    <div class="form-field"><label>Код (необязательно)</label><input class="field" name="code" maxlength="40" value="${esc(route.code || "")}" placeholder="ONBOARD-SELLER" ${route.id ? "disabled" : ""}></div></div>
    <div class="form-field"><label>Описание</label><textarea class="field" name="description" rows="2" maxlength="5000">${esc(route.description || "")}</textarea></div>
    <div class="section-title"><h3>Последовательность обучения</h3><button type="button" class="small-btn" data-action="staff-route-add-step">＋ Добавить шаг</button></div>
    <div class="hint">Добавьте учебные ячейки в порядке прохождения. Маршрут закрепит их версии и материалы. Необязательные шаги не блокируют завершение маршрута.</div>
    <label class="form-field"><span><input type="checkbox" name="useLatest"> Обновить версии выбранных материалов, курсов, тестов и ячеек</span></label>
    <div id="staff-route-steps">${steps.map(staffRouteStepRow).join("")}</div></form>`;
  modal(route.id ? `Настроить маршрут · ${route.title}` : "Создать учебный маршрут", body, `<button class="btn btn-outline" data-action="close-modal">Отмена</button><button class="btn" data-action="staff-route-save">Сохранить и опубликовать</button>`);
}

async function saveStaffRoute() {
  const form = document.querySelector("#staff-route-form");
  if (!form?.reportValidity()) return;
  const values = new FormData(form);
  const rows = [...form.querySelectorAll("[data-route-step]")];
  if (!rows.length) { toast("Добавьте в маршрут хотя бы один шаг"); return; }
  const steps = rows.map(row => {
    const stepType = row.querySelector('[name="stepType"]').value;
    const targetId = row.querySelector('[name="targetId"]').value;
    const pin = Number(row.dataset.pinnedVersion);
    const retain = !values.has("useLatest") && stepType === row.dataset.pinnedType && targetId === row.dataset.pinnedId && pin > 0;
    return { stepType, targetId, required: row.querySelector('[name="required"]').checked,
      ...(retain ? { targetVersion: pin } : {}) };
  });
  if (steps.some(step => !step.targetId)) { toast("Выберите содержание для каждого шага"); return; }
  const button = document.querySelector('[data-action="staff-route-save"]');
  if (button) button.disabled = true;
  let routeId = String(values.get("routeId") || "");
  const title = String(values.get("title") || "").trim();
  const description = String(values.get("description") || "").trim();
  const code = String(values.get("code") || "").trim();
  try {
    if (!routeId) {
      const created = await staffApi("/api/learning/courses", { method: "POST", body: JSON.stringify({ title, description, code: code || undefined, courseType: "route" }) });
      routeId = created.id;
    } else {
      await staffApi(`/api/learning/courses/${encodeURIComponent(routeId)}/versions`, { method: "POST", body: JSON.stringify({ title, description }) });
    }
    await staffApi(`/api/learning/courses/${encodeURIComponent(routeId)}/routes`, { method: "PUT", body: JSON.stringify({ steps }) });
    await staffApi(`/api/learning/courses/${encodeURIComponent(routeId)}/publish`, { method: "POST", body: "{}" });
    document.querySelector(".modal-backdrop")?.remove();
    toast("Маршрут опубликован; существующие назначения сохраняют прежнюю версию");
    await refreshStaffLearning();
  } catch (error) {
    toast(`Маршрут сохранён как черновик или не изменён: ${error.message}`);
    if (button) button.disabled = false;
    await refreshStaffLearning();
  }
}

const recentHomeReads = new Map();
const homeReadWindow = 2200;

function staffApi(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const invalidatesHome = method !== "GET" && path !== "/api/portal/profile/sessions/activity";
  if (invalidatesHome) recentHomeReads.clear();
  if (!options.reuseOnReturn || !signedInEmployee) {
    return requestStaffApi(path,options).finally(()=>{
      if (invalidatesHome) recentHomeReads.clear();
    });
  }
  let entry = recentHomeReads.get(path);
  if (!entry || performance.now()-entry.startedAt >= homeReadWindow) {
    entry = {startedAt:performance.now(),response:requestStaffApi(path,options)};
    recentHomeReads.set(path,entry);
    entry.response.catch(()=>{ if (recentHomeReads.get(path)===entry) recentHomeReads.delete(path); });
  }
  return entry.response.then(data=>structuredClone(data));
}

async function requestStaffApi(path, {reuseOnReturn, ...options}) {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...options,
    headers: { ...(options.body && !(options.body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || `Сервер ответил ${response.status}`), {
    status: response.status, publicationMaterial: body.publicationMaterial,
  });
  return body;
}

function setStaffSession(session) {
  sessionWatch?.stop();
  sessionWatch = null;
  const employee = session?.employee || null;
  if (signedInEmployee?.id !== employee?.id) {
    recentHomeReads.clear();
    staffSidebarCollapsed = undefined;
    staffSidebarModeOverride = undefined;
    try {
      const preference = employee && localStorage.getItem(staffSidebarPreference(employee.id));
      if (preference === "true" || preference === "false") staffSidebarCollapsed = preference === "true";
    } catch {}
  }
  signedInEmployee = employee;
  if (signedInEmployee && Number.isFinite(session.sessionRemainingMs)) {
    sessionWatch = watchPortalSession(staffApi, session.sessionRemainingMs, () => {
      try { sessionStorage.setItem(sessionEndNoticeKey, "true"); } catch {}
      if (staffCourseId() || staffWeeklyPackageId() || staffLibraryCellId() || staffManagementRoute()) history.replaceState(null, "", location.pathname + location.search);
      window.location.reload();
    });
  }
}

async function refreshStaffLearning({refreshManagement = true} = {}) {
  if (!signedInEmployee) return;
  const includeManagement = refreshManagement && state.view === "admin";
  staffLearningData = { ...staffLearningData, loading: true, error: "", attemptsLoaded: false, attempts: [], attemptsTruncated: false, attemptOffset: 0 };
  if (!app.querySelector(".staff-shell") || state.view === "learning") render();
  const workspace = app.querySelector(".management-workspace");
  try {
    const assignments = await staffApi("/api/learning/assignments");
    staffLearningData.assignments = assignments.assignments || [];
    if (!includeManagement) return;
    const managesCourses = staffPermission("courses.manage");
    const [courses, routeCatalog] = await Promise.all([
      managesCourses ? staffApi("/api/learning/manage/courses") : staffPermission("learning.assign") ? staffApi("/api/learning/catalog") : {},
      managesCourses || staffPermission("tests.manage") || staffPermission("results.read") ? staffApi("/api/learning/manage/catalog") : {},
    ]);
    staffLearningData.automaticMalwareScan = Boolean(courses.automaticMalwareScan);
    staffLearningData.courses = (courses.courses || []).map(course => managesCourses ? course : { ...course, status: "published", published_version: course.current_version });
    staffLearningData.routeCatalog = { courses: routeCatalog.courses || [], assessments: routeCatalog.assessments || [], library: routeCatalog.library || [], cells: routeCatalog.cells || [], archivedAssessments: routeCatalog.archivedAssessments || [] };
    managementLearningLoaded = true;
  } catch (error) {
    staffLearningData.error = error.message || "Не удалось загрузить учебные данные";
  } finally {
    staffLearningData.loading = false;
    if (state.view === "course" && app.querySelector("#staff-course-page")) await loadStaffCoursePage();
    else if (refreshManagement && state.view === "admin" && workspace?.isConnected) {
      for (const section of staffManagementLearningSections) {
        const body = workspace.querySelector(`[data-management-pane="${section}"] [data-management-body]`);
        body?.removeAttribute("aria-busy");
        body?.replaceChildren();
      }
      showManagementSection();
    }
    else if (state.view === "learning" || refreshManagement && state.view === "admin") render();
  }
}

function staffCourseId() {
  return location.hash.match(/^#learning\/([A-Za-z0-9_-]{1,140})$/)?.[1] || "";
}

function staffWeeklyPackageId() {
  return location.hash.match(/^#learning\/week\/([A-Za-z0-9_-]{1,140})$/)?.[1] || "";
}

function staffLibraryCellId(hash = location.hash) {
  return hash.match(/^#library\/cell\/([A-Za-z0-9_-]{1,140})(?:\/material\/[A-Za-z0-9_-]{1,140}\/[1-9]\d{0,8})?$/)?.[1] || "";
}

function rememberStaffPage() {
  history.replaceState({...history.state,rmStaffView:state.view,rmStaffScroll:window.scrollY},"");
}

function openStaffAssignment(assignmentId, replacingParent = false) {
  if (!/^[A-Za-z0-9_-]{1,140}$/.test(assignmentId)) return;
  const previousCourse = staffCourseId();
  if (replacingParent && history.state?.rmParent === assignmentId) {
    history.back();
    return;
  }
  const returnView = previousCourse ? history.state?.rmCourseReturn : ["home","library"].includes(state.view) ? state.view : "learning";
  if (assignmentId !== previousCourse) {
    rememberStaffPage();
    history[replacingParent ? "replaceState" : "pushState"]({ rmStaffView: "course", rmCourseReturn: returnView, rmParent: previousCourse }, "", `#learning/${assignmentId}`);
  }
  state.view = "course";
  focusStaffCourse = true;
  window.scrollTo(0, 0);
  render();
}

async function loadStaffCoursePage() {
  const host = app.querySelector("#staff-course-page");
  const id = staffCourseId();
  if (!host || !id) return;
  const request = Symbol();
  staffCourseRequests.set(host, request);
  try {
    const data = await staffApi(`/api/learning/assignments/${encodeURIComponent(id)}`);
    if (!host.isConnected || staffCourseRequests.get(host) !== request) return;
    const focused = document.activeElement;
    const restoreAction = host.contains(focused) ? focused.dataset.action : null;
    const restoreMaterial = host.contains(focused) ? focused.dataset.materialId : undefined;
    host.innerHTML = renderStaffCourse(data, history.state?.rmCourseReturn);
    if (focusStaffCourse) host.querySelector("h1")?.focus({ preventScroll: true });
    else if (restoreAction) {
      const match = [...host.querySelectorAll("[data-action]")].find(button => button.dataset.action === restoreAction && button.dataset.materialId === restoreMaterial);
      match?.focus({ preventScroll: true });
    }
    focusStaffCourse = false;
    if (staffLibraryTestAssignment===id) {
      staffLibraryTestAssignment = "";
      const button = host.querySelector('[data-action="staff-start-test"]');
      if (button) void startStaffTest(id,button.dataset.testId,()=>host.isConnected && staffCourseId()===id);
    }
  } catch (error) {
    if (!host.isConnected || staffCourseRequests.get(host) !== request) return;
    host.innerHTML = `<section class="card info-card"><h1>Не удалось открыть обучение</h1><p>${esc(error.status === 404 ? "Назначение недоступно для этой учётной записи." : error.message)}</p>
      <div class="library-actions"><button class="small-btn" data-action="staff-course-retry">Повторить</button><button class="small-btn" data-view="learning">Моё обучение</button></div></section>`;
  }
}

window.addEventListener("popstate", () => {
  if (!signedInEmployee) return;
  if (staffManagementRoute()!=="learning-cells" && !confirmLearningCellLeave()) {
    history.pushState({rmStaffView:"admin"},"","#management/learning-cells");
    return;
  }
  document.querySelector(".modal-backdrop")?.remove();
  document.querySelector("[data-motivation-settings-dialog][open]")?.close();
  app.querySelector("[data-motivation-content] dialog[open]")?.close();
  void finishStaffMaterialActivity();
  if (staffManagementRoute() && state.view === "admin" && app.querySelector(".management-workspace")) {
    const section = motivationManagementSection(staffManagementRoute(), staffManagementLevel(), staffCustomPermissions());
    if (!section || app.querySelector("[data-management-pane]:not([hidden])")?.dataset.managementPane !== section) window.scrollTo(0, 0);
    showManagementSection(true);
    return;
  }
  if (staffCourseId()) {
    state.view = "course";
    focusStaffCourse = true;
  } else if (staffWeeklyPackageId()) state.view = "learning";
  else if (staffLibraryCellId() || location.hash === "#library") state.view = "library";
  else if (staffManagementRoute()) state.view = "admin";
  else if (history.state?.rmStaffView && !["course", "admin"].includes(history.state.rmStaffView)) state.view = history.state.rmStaffView;
  else if (state.view === "course") state.view = "learning";
  else if (state.view === "admin") state.view = "home";
  else return;
  render();
  if (Number.isFinite(history.state?.rmStaffScroll)) {
    window.scrollTo({top:history.state.rmStaffScroll,left:0,behavior:"instant"});
  }
});

window.addEventListener("focus", () => {
  if (staffCourseLibraryPending && staffCourseLibraryPending === staffCourseId() && state.view === "course") {
    staffCourseLibraryPending = "";
    void loadStaffCoursePage();
  }
});

async function openStaffMaterial(assignmentId, materialId) {
  const previous = document.querySelector(".modal-backdrop");
  if (previous) { previous.remove(); await finishStaffMaterialActivity(); }
  let viewer;
  try {
    const endpoint = `/api/learning/assignments/${encodeURIComponent(assignmentId)}/materials/${encodeURIComponent(materialId)}/views`;
    const saved=await staffApi(endpoint);
    if (staffCourseId() !== assignmentId || state.view !== "course") return;
    viewer=createContentViewer(saved.name);
    const {dialog,content,close}=viewer;
    viewer.setProgress(null,saved.completed);
    viewer.setContext(saved.completed ? "Изучено" : saved.position!=null ? "В процессе" : "");
    viewer.show();
    const choice=saved.position!=null ? await viewer.choosePosition() : "start";
    if (!choice || !dialog.open) return;
    if (staffCourseId() !== assignmentId || state.view !== "course") { dialog.close(); return; }
    const data = await staffApi(endpoint,{method:"POST",body:JSON.stringify({viewId:studyViewId()})});
    if (!dialog.open) return;
    if (staffCourseId() !== assignmentId || state.view !== "course") { dialog.close(); return; }
    viewer.setTitle(data.name);
    viewer.setContext(saved.completed ? "Изучено" : "В процессе");
    content.innerHTML=renderStudyMaterial(data,esc);
    const video=content.querySelector("video");
    video?.addEventListener("loadedmetadata",()=>{
      if (video.videoHeight>video.videoWidth) dialog.dataset.format="portrait";
      if (choice==="resume") video.currentTime=Math.min(saved.position/1000,video.duration);
    },{once:true});
    const finish=trackStudyMaterial(dialog,`${endpoint}/${data.id}`,staffApi);
    staffMaterialContext={assignmentId,finish:async()=>{try {await finish();} finally {dialog.close();}}};
    viewer.onClose(async()=>{
      close.disabled=true;
      try { await finish(); }
      catch (error) {
        toast(error.message);
        if (!confirm("Не удалось сохранить просмотр. Закрыть материал?")) {close.disabled=false;return;}
      }
      dialog.close();
      await finishStaffMaterialActivity(true);
    });
  } catch (error) {
    if (viewer && !viewer.dialog.open) return;
    viewer?.dialog.close();
    toast(error.message);
  }
}

async function finishStaffMaterialActivity(saved = false) {
  const context = staffMaterialContext;
  if (!context) return;
  staffMaterialContext = null;
  if (!saved) await context.finish().catch(error=>toast(error.message));
  if (state.view === "course" && staffCourseId() === context.assignmentId) {
    await loadStaffCoursePage();
    if (document.activeElement === document.body) {
      const nextControl = app.querySelector(".course-page-next button") || app.querySelector("#staff-course-title");
      nextControl?.focus({ preventScroll: true });
    }
  }
}

async function startStaffTest(assignmentId, testId, isCurrent=()=>true) {
  try {
    const data = await staffApi(`/api/learning/assignments/${encodeURIComponent(assignmentId)}/assessments/${encodeURIComponent(testId)}/start`, { method: "POST", body: "{}" });
    if (!isCurrent()) return;
    const questions = data.questions.map(question => `<fieldset class="staff-test-question" data-test-question="${esc(question.id)}" data-question-type="${esc(question.questionType)}">
      <legend>${question.ordinal}. ${esc(question.prompt)}${question.required ? " *" : ""}</legend>
      ${renderQuestionResponse(question,`question-${question.id}`,esc)}</fieldset>`).join("");
    modal(data.assessment.title, `<form id="staff-test-submit-form" data-assignment-id="${esc(assignmentId)}" data-test-id="${esc(testId)}" data-session-id="${esc(data.sessionId)}"><div class="notice-bar">Попытка №${data.attempt}. Результат сохраняется в этом браузере.</div>${questions}<div class="form-actions"><button class="btn" type="submit">Завершить тест</button></div></form>`);
  } catch (error) { toast(error.message); }
}

async function submitStaffTest(form) {
  const answers = {};
  for (const question of form.querySelectorAll("[data-test-question]")) {
    const answer = readQuestionResponse(question,question.dataset.questionType);
    if (answer !== undefined && (!Array.isArray(answer) || answer.some(value=>value!==null))) {
      answers[question.dataset.testQuestion] = answer;
    }
  }
  const assignmentId = form.dataset.assignmentId;
  try {
    const result = await staffApi(`/api/learning/assignments/${encodeURIComponent(assignmentId)}/assessments/${encodeURIComponent(form.dataset.testId)}/submit`, {
      method: "POST", body: JSON.stringify({ sessionId: form.dataset.sessionId, answers }),
    });
    const details = result.answers.map((answer, index) => `<div class="staff-answer-review"><b>${index + 1}. ${answer.correct ? "Верно" : "Неверно"}</b><small>Начислено ${answer.pointsEarned} баллов за вопрос</small></div>`).join("");
    const motivationPoints = result.bonusPoints + (result.mechanicPoints || 0);
    if (motivationPoints) staffMotivationData.loaded = false;
    modal("Результат теста", `<div class="result-summary"><div><small>Результат</small><b>${result.scorePercent}%</b></div><div><small>Статус</small><b>${result.passed ? "Тест сдан" : "Нужно повторить"}</b></div>${motivationPoints ? `<div><small>Начислено на баланс</small><b>+${motivationPoints} баллов</b></div>` : ""}</div>${details}`);
    await refreshStaffLearning();
  } catch (error) { toast(error.message); }
}

async function viewStaffAttempt(attemptId) {
  try {
    const data = await staffApi(`/api/learning/attempts/${encodeURIComponent(attemptId)}`);
    modal(`Результат · ${data.attempt.title}`, `<div class="result-summary"><div><small>Попытка</small><b>№${data.attempt.attempt}</b></div><div><small>Результат</small><b>${data.attempt.scorePercent}%</b></div><div><small>Статус</small><b>${data.attempt.status === "passed" ? "Сдан" : data.attempt.status === "failed" ? "Не сдан" : "Исключён"}</b></div></div>${data.answers.map((answer,index)=>`<div class="staff-answer-review"><b>${index+1}. ${esc(answer.prompt)}</b><small>${answer.correct ? "Ответ верный" : "Ответ неверный"} · ${answer.earnedPoints}/${answer.points} баллов</small></div>`).join("")}`);
  } catch (error) { toast(error.message); }
}

function makeCSV(rows, filename) {
  const data = "\ufeff" + rows.map(r=>r.map(v=>`"${String(v ?? "").replaceAll('"','""')}"`).join(";")).join("\r\n");
  const blob = new Blob([data], { type: "text/csv;charset=utf-8" }); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href=url; a.download=filename; a.click(); URL.revokeObjectURL(url);
}
document.addEventListener("click", async (event) => {
  if (event.target.closest("[data-course-library]")) staffCourseLibraryPending = staffCourseId();
  const libraryLink = event.target.closest("a[data-library-cell-link]");
  if (libraryLink && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey &&
      (staffLibraryCellId(libraryLink.hash) || libraryLink.hash === "#library")) {
    event.preventDefault();
    if (libraryLink.hash !== location.hash) {
      rememberStaffPage();
      history.pushState({ rmStaffView:"library" }, "", libraryLink.hash);
    }
    state.view = "library";
    focusStaffLibraryCell = true;
    render();
    window.scrollTo({top:0,left:0,behavior:"instant"});
    return;
  }
  const viewLink = event.target.closest("[data-view]");
  if (viewLink) {
    const nextView = viewLink.dataset.view;
    const changingStaffPage = nextView !== state.view;
    if (changingStaffPage && nextView!=="admin" && !confirmLearningCellLeave()) {
      event.preventDefault();
      return;
    }
    if (nextView === "admin") {
      openManagementSection(viewLink.dataset.managementSection || staffManagementRoute(),{gatewayState:viewLink.dataset.gatewayState});
      return;
    }
    if (nextView === "reports" && ["scheduled","weekly-overdue"].includes(viewLink.dataset.reportSection)) {
      staffReportMode = viewLink.dataset.reportSection;
      staffReportRun = viewLink.dataset.reportRun || "";
    } else if (nextView === "reports" && changingStaffPage) {
      staffReportMode = undefined;
      staffReportRun = "";
    }
    if (nextView === "learning" && viewLink.dataset.learningAssignment) {
      openStaffAssignment(viewLink.dataset.learningAssignment);
      return;
    }
    if (nextView === "tasks") staffDashboardTask = viewLink.dataset.dashboardTask || "";
    if (nextView === "library" && viewLink.dataset.dashboardMaterial) {
      staffDashboardMaterial = {id:viewLink.dataset.dashboardMaterial,version:Number(viewLink.dataset.dashboardVersion)};
    }
    if (nextView === "home" && viewLink.hasAttribute("data-dashboard-thanks")) staffThanksView = true;
    if (nextView === "profile") staffProfileAwards = viewLink.hasAttribute("data-open-profile-awards");
    if (nextView === "motivation" && ["rating","auctions","shop","points","campaigns"].includes(viewLink.dataset.motivationSection)) {
      staffMotivationSection = viewLink.dataset.motivationSection;
      staffCampaignFocus = staffMotivationSection === "campaigns" ? viewLink.dataset.campaignId || "" : "";
    }
    if (nextView === "motivation" && ["transfers","orders"].includes(viewLink.dataset.motivationSection)) {
      staffMotivationSection = viewLink.dataset.motivationSection;
      staffMotivationData.loaded = false;
    }
    const packageId = viewLink.dataset.learningWeekly;
    if (nextView === "learning" && packageId && /^[A-Za-z0-9_-]{1,140}$/.test(packageId)) {
      if (staffWeeklyPackageId() !== packageId) {
        rememberStaffPage();
        history.pushState({ rmStaffView:"learning" }, "", `#learning/week/${packageId}`);
      }
    } else if (changingStaffPage || staffCourseId() || staffWeeklyPackageId() || staffLibraryCellId() || staffManagementRoute()) {
      rememberStaffPage();
      history.pushState({ rmStaffView: nextView }, "", location.pathname + location.search);
    }
    state.view = nextView;
    render();
    if (changingStaffPage) window.scrollTo({top:0,left:0,behavior:"instant"});
    return;
  }
  const managementLink = event.target.closest("a[data-management-section]");
  if (managementLink && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    openManagementSection(managementLink.dataset.managementSection);
    return;
  }
  const button = event.target.closest("[data-action]"); if (!button) return;
  const { action } = button.dataset;
  if (action === "show-register") {
    authScreen = "register";
    registrationStage = registrationRequestToken ? "waiting" : "contact";
    render();
    if (registrationRequestToken) await checkStaffRegistration();
  }
  else if (action === "show-password-recovery") {
    authScreen = "recovery";
    loginNotice = "";
    render();
    app.querySelector("#password-recovery-form input")?.focus({preventScroll:true});
  }
  else if (action === "show-login") { authScreen = "login"; render(); }
  else if (action === "toggle-login-password") {
    const field = button.form.elements.password;
    const visible = field.type === "password";
    field.type = visible ? "text" : "password";
    button.textContent = visible ? "Скрыть" : "Показать";
    button.setAttribute("aria-label", visible ? "Скрыть пароль" : "Показать пароль");
    button.setAttribute("aria-pressed", String(visible));
  }
  else if (action === "registration-requests-refresh") await refreshRegistrationRequests();
  else if(action==="motivation-refresh") await refreshStaffMotivation();
  else if (action === "staff-motivation-section") {
    staffMotivationSection = button.dataset.section;
    render();
    app.querySelector('[data-action="staff-motivation-section"][aria-pressed="true"]')?.focus({ preventScroll: true });
  }
  else if (action === "staff-reward-details") {
    const reward = staffMotivationData.rewards.find(item => item.id === button.dataset.id);
    const dialog = app.querySelector("[data-shop-details]");
    if (reward && dialog) openRewardDetails(dialog, reward, staffMotivationData.balance, esc);
  }
  else if (action === "motivation-redeem") {
    const reward = staffMotivationData.rewards.find(item => item.id === button.dataset.id);
    const dialog = button.closest("dialog");
    if (!reward || !dialog || button.disabled) return;
    const message = dialog.querySelector("[data-shop-exchange-message]");
    button.disabled = true;
    message.textContent = "Оформляем заявку…";
    const operation = `rm-redemption:${signedInEmployee.id}:${reward.id}`;
    try {
      const requestKey = sessionStorage.getItem(operation) || [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, "0")).join("");
      sessionStorage.setItem(operation, requestKey);
      const result = await staffApi("/api/motivation/redeem", { method: "POST", body: JSON.stringify({
        rewardId: reward.id, requestKey, offerRevision: Number(button.dataset.offerRevision),
      }) });
      sessionStorage.removeItem(operation);
      dialog.close();
      if (state.view === "motivation") {
        staffMotivationSection = "orders";
        await refreshStaffMotivation();
        app.querySelector('[data-action="staff-motivation-section"][aria-pressed="true"]')?.focus({ preventScroll: true });
      } else staffMotivationData.loaded = false;
      toast(result.replay ? "Заявка уже была отправлена" : "Заявка отправлена");
    } catch (error) {
      if (error.status >= 400 && error.status < 500) sessionStorage.removeItem(operation);
      if ([404, 409].includes(error.status) && state.view === "motivation" && staffMotivationSection === "shop") {
        await refreshStaffMotivation();
        const updated = staffMotivationData.rewards.find(item => item.id === reward.id);
        const currentDialog = app.querySelector("[data-shop-details]");
        if (updated && currentDialog) {
          openRewardDetails(currentDialog, updated, staffMotivationData.balance, esc);
          currentDialog.querySelector("[data-shop-exchange-message]").textContent = error.message;
        } else toast(error.message);
        return;
      }
      message.textContent = error.message;
      button.disabled = false;
    }
  }
  else if(action==="motivation-settings") openMotivationSettings(button);
  else if(action==="motivation-toggle") {
    if (!isStaffPortalAdmin() || !confirm(portalModules.motivationEnabled
      ? "Отключить мотивацию для сотрудников?" : "Включить мотивацию для сотрудников?")) return;
    button.disabled=true;
    try {
      const result = await staffApi("/api/admin/modules/motivation", { method:"PUT", body:JSON.stringify({ enabled:!portalModules.motivationEnabled }) });
      portalModules.motivationEnabled = result.motivationEnabled;
      button.closest("dialog")?.close();
      if (staffManagementRoute() === "motivation-settings") history.replaceState(history.state, "", "#management/motivation-mechanics");
      render();
      toast(portalModules.motivationEnabled ? "Блок мотивации включён" : "Блок мотивации отключён для сотрудников");
    }
    catch(error){toast(error.message);button.disabled=false;}
  }
  else if(action==="access-role-refresh") await refreshAdminRoles();
  else if(action==="org-unit-refresh") await refreshAdminOrgUnits();
  else if(action==="org-unit-toggle") await toggleOrgUnit(button);
  else if(action==="access-role-revoke") {if(!confirm(`Отозвать роль «${button.dataset.role}» у сотрудника ${button.dataset.name}?`))return;try{await staffApi(`/api/admin/access/roles/${encodeURIComponent(button.dataset.id)}`,{method:"DELETE"});await refreshAdminRoles();toast("Роль отозвана");}catch(error){toast(error.message);}}
  else if(action==="staff-list-refresh") await refreshStaffDirectory();
  else if (action === "registration-check-status") {
    button.disabled = true;
    try { await checkStaffRegistration(); } finally { button.disabled = false; }
  }
  else if (action === "registration-request-reject") openRegistrationRejection(button);
  else if (action === "registration-request-approve") {
    button.disabled=true;
    try { const answer=await staffApi("/api/admin/registration/requests/approve",{method:"POST",body:JSON.stringify({requestId:button.dataset.id})});
      const host=document.querySelector("#admin-registration-result"); if(host) host.innerHTML=`<div class="notice-bar">Заявка ${esc(answer.employeeName)} принята. Сообщите сотруднику код <strong>${esc(answer.code)}</strong> по ${answer.contactType==="phone"?"телефону":"email"}. Код действует 24 часа и одноразовый.</div>`;
      await refreshRegistrationRequests();
    } catch(error) { toast(error.message); } finally { button.disabled=false; }
  }
  else if(action==="roster-review-columns" || action==="roster-import-confirm") {
    const host = document.querySelector("#admin-roster-preview");
    const selections = [...host.querySelectorAll("[data-return-employee]")];
    const confirm = host.querySelector("[data-action=roster-import-confirm]");
    const fields = host.querySelector("[data-roster-column-options]");
    const review = fields?.querySelector("[data-action=roster-review-columns]");
    const status = host.querySelector("[data-roster-review-status]");
    const refreshing = action === "roster-review-columns";
    const missing = refreshing ? null : selections.find(select => !select.value);
    if (missing) { missing.reportValidity(); return; }
    const returnChoices = Object.fromEntries(selections.map(select => [select.dataset.returnEmployee, select.value]));
    const additionalColumns = [...host.querySelectorAll("[data-roster-column]:checked")].map(input => input.value);
    confirm.disabled = true;
    if (fields) fields.disabled = true;
    status.textContent = refreshing ? "Пересчитываем итог…" : "Применяем кадровый список…";
    try {
      const details = refreshing ? { preview: true } : { returnChoices };
      const result = await staffApi("/api/admin/registration/import", { method: "POST",
        body: JSON.stringify({ ...details, previewToken: confirm.dataset.token, additionalColumns }) });
      if (result.signInAgain) {
        setStaffSession(null);
        authScreen = "login";
        loginNotice = "Кадровый список обновлён. Войдите с актуальным контактом и вашим паролем.";
        render();
        return;
      }
      if (!confirm.isConnected) return;
      if (refreshing) {
        host.innerHTML = renderRosterImportPreview(result, returnChoices);
        attachRosterPreviewChanges(host,staffApi,result.previewToken);
        host.querySelector("[data-roster-review-status]").textContent = "Итог обновлён.";
        host.querySelector("[data-action=roster-import-confirm]").focus();
        return;
      }
      host.innerHTML = `<div class="notice-bar">Список обновлён. ${esc(rosterImportSummary(result))}.${result.restarted ? ` Начали заново: ${esc(result.restarted)}. Новых назначений: ${esc(result.restartedAssignments)}.` : ""}</div>`;
      await Promise.all([refreshStaffDirectory(),refreshAdminOrgUnits(),refreshAdminRoles(),refreshRegistrationRequests(),refreshRosterImportHistory()]);
    } catch (error) {
      status.textContent = error.message;
      if (fields) fields.disabled = false;
      if (review) review.disabled = !refreshing;
      confirm.disabled = refreshing;
    }
  }
  else if (action === "staff-logout") { await adapters.identity.signOut(); setStaffSession(null); if (staffCourseId() || staffWeeklyPackageId() || staffLibraryCellId() || staffManagementRoute()) history.replaceState(null, "", location.pathname + location.search); window.location.reload(); }
  else if (action === "admin-create-invite") {
    button.disabled = true;
    try {
      const invite = await staffApi("/api/admin/registration/invites", { method: "POST", body: JSON.stringify({ employeeId: button.dataset.employeeId, contactType: button.dataset.contactType }) });
      const result = document.querySelector("#admin-registration-result");
      if (result) result.innerHTML = `<div class="notice-bar">Код для ${esc(invite.employeeName)} (${invite.contactType === "phone" ? "телефон из CSV" : esc(invite.email)}): <strong style="font-size:1.3em;letter-spacing:.12em">${esc(invite.code)}</strong><br>Передайте код сотруднику вручную. Код действует 30 минут и одноразовый.</div>`;
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  }
  else if (action === "staff-open-assignment") openStaffAssignment(button.dataset.id);
  else if (action === "staff-course-parent") openStaffAssignment(button.dataset.id, true);
  else if (action === "staff-course-retry") await loadStaffCoursePage();
  else if (action === "staff-learning-section") {
    staffLearningView = button.dataset.id;
    const records = button.closest("[data-staff-learning-records]");
    if (!records) return;
    records.innerHTML = renderLearningRecords(staffLearningData.assignments);
    records.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
  }
  else if (action === "staff-start-test") await startStaffTest(button.dataset.assignmentId, button.dataset.testId);
  else if (action === "staff-open-cell-material" && !button.disabled) {
    button.disabled = true;
    try { await openCellMaterial({api:staffApi,href:button.dataset.studyHref,toast,refresh:refreshStaffLearning,
      recordActivity:()=>sessionWatch?.recordActivity()}); }
    catch (error) { toast(error.message); }
    finally { button.disabled=false; }
  }
  else if (action === "staff-open-scorm" && !button.disabled) {
    button.disabled = true;
    try {
      await openScormPlayer({api:staffApi,assignmentId:button.dataset.assignmentId,materialId:button.dataset.materialId,toast,
        recordActivity:()=>sessionWatch?.recordActivity(),
        refresh:async()=>{ staffMotivationData.loaded=false; await refreshStaffLearning(); }});
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  }
  else if (action === "staff-open-material" && !button.disabled) {
    button.disabled = true;
    try { await openStaffMaterial(button.dataset.assignmentId,button.dataset.materialId); }
    finally { button.disabled = false; }
  }
  else if (action === "staff-complete-step" || action === "staff-credit-cell") {
    const credit = action === "staff-credit-cell";
    const operation = credit ? "credit" : "complete";
    button.disabled = true;
    try {
      const result = await staffApi(`/api/learning/assignments/${encodeURIComponent(button.dataset.assignmentId)}/steps/${encodeURIComponent(button.dataset.step)}/${operation}`, { method: "POST", body: "{}" });
      if (result.mechanicPoints) staffMotivationData.loaded = false;
      toast(result.mechanicPoints ? `Курс завершён. Начислено ${result.mechanicPoints} баллов` : credit ? "Материалы зачтены" : "Шаг курса завершён");
      await refreshStaffLearning();
    }
    catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  }
  else if (action === "staff-complete-material") {
    try {
      const result = await staffApi(`/api/learning/assignments/${encodeURIComponent(button.dataset.assignmentId)}/materials/${encodeURIComponent(button.dataset.materialId)}/complete`, { method: "POST", body: "{}" });
      if (result.mechanicPoints) staffMotivationData.loaded = false;
      toast(result.mechanicPoints ? `Курс завершён. Начислено ${result.mechanicPoints} баллов` : "Материал отмечен как изученный");
      await refreshStaffLearning();
    }
    catch (error) { toast(error.message); }
  }
  else if (action === "staff-view-attempt") await viewStaffAttempt(button.dataset.id);
  else if (action === "staff-refresh-learning") await refreshStaffLearning();
  else if (action === "staff-course-visibility") {
    const restore = button.dataset.restore === "1";
    if (!restore && !confirm(`Удалить «${button.dataset.title}» из активного обучения? Материал переместится в архив. Выданные назначения и результаты сохранятся.`)) return;
    button.disabled = true;
    try {
      const path = `/api/learning/courses/${encodeURIComponent(button.dataset.id)}`;
      await staffApi(restore ? `${path}/restore` : path, { method: restore ? "POST" : "DELETE" });
      await refreshStaffLearning();
      toast(restore ? "Обучение восстановлено" : "Обучение перемещено в архив");
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  }
  else if (action === "staff-route-new") openNewStaffRoute();
  else if (action === "staff-route-edit") await openStaffRouteEditor(button.dataset.id);
  else if (action === "staff-route-transfer") await openRouteTransfer(button.dataset.id);
  else if (action === "staff-transfer-preview" || action === "staff-transfer-apply") await processRouteTransfer(action.endsWith("apply") ? "apply" : "preview", button);
  else if (action === "staff-route-save") await saveStaffRoute();
  else if (action === "staff-route-add-step") {
    const host = document.querySelector("#staff-route-steps");
    const type = staffLearningData.routeCatalog.cells?.length ? "cell" : "assessment";
    host?.insertAdjacentHTML("beforeend", staffRouteStepRow({ step_type: type, required: 1 }));
  }
  else if (action === "staff-route-remove") button.closest("[data-route-step]")?.remove();
  else if (action === "staff-route-up") { const row = button.closest("[data-route-step]"); if (row?.previousElementSibling) row.parentElement.insertBefore(row, row.previousElementSibling); }
  else if (action === "staff-route-down") { const row = button.closest("[data-route-step]"); if (row?.nextElementSibling) row.parentElement.insertBefore(row.nextElementSibling, row); }
  else if (action === "staff-attempt-more") await loadStaffAttempts(true);
  else if (action === "staff-attempt-export") await exportStaffAttempts();
  else if (action === "staff-attempt-review") await reviewStaffAttempt(button.dataset.id, !button.hasAttribute("data-report-readonly"));
  else if (action === "staff-attempt-correct") await openStaffAttemptCorrection(button.dataset.id);
  else if (action === "staff-attempt-correction-save") await saveStaffAttemptCorrection();
  else if (action === "staff-attempt-exclude-open") openStaffAttemptExclude(button.dataset.id);
  else if (action === "staff-attempt-exclude-confirm") await excludeStaffAttempt();
  else if (action === "staff-sidebar-toggle") {
    const shell = button.closest(".staff-shell");
    const collapsed = !staffSidebarIsCollapsed();
    if (desktopManagement.matches && shell.classList.contains("staff-management-mode")) staffSidebarModeOverride = collapsed;
    else {
      if (desktopManagement.matches) staffSidebarModeOverride = undefined;
      staffSidebarCollapsed = collapsed;
      try { localStorage.setItem(staffSidebarPreference(signedInEmployee.id), String(collapsed)); } catch {}
    }
    updateStaffSidebar(shell);
  }
  else if (action === "staff-sidebar-theme") {
    const employeeId = signedInEmployee.id;
    const darkSidebar = button.closest(".sidebar").classList.toggle("staff-sidebar-dark");
    button.setAttribute("aria-checked", String(darkSidebar));
    staffSidebarThemeOverrides.set(employeeId, darkSidebar);
    try { localStorage.setItem(`rm-staff-sidebar-dark:${employeeId}`, String(darkSidebar)); }
    catch {}
  }
  else if (action === "close-modal") { document.querySelector(".modal-backdrop")?.remove(); void finishStaffMaterialActivity(); }
});

app.addEventListener("change", (event) => {
  if (event.target.matches("#admin-registry-import-form [name=roster]")) {
    document.querySelector("#admin-roster-preview")?.replaceChildren();
  }
  const columnOptions = event.target.closest?.("[data-roster-column-options]");
  if (columnOptions && event.target.matches("[data-roster-column]")) {
    const changed = [...columnOptions.querySelectorAll("[data-roster-column]")].some(input => input.checked !== input.defaultChecked);
    columnOptions.querySelector("[data-action=roster-review-columns]").disabled = !changed;
    columnOptions.closest("#admin-roster-preview").querySelector("[data-action=roster-import-confirm]").disabled = changed;
  }
  if (event.target.matches("#admin-org-unit-form [name=unitType]")) updateOrgParentOptions();
  if (event.target.matches("#admin-org-employee-form [name=employeeId]")) {
    const select = event.target.form.elements.unitId;
    const unitId = event.target.selectedOptions[0]?.dataset.unit || "";
    select.value = [...select.options].some(option => option.value === unitId) ? unitId : "";
  }
  if(event.target.matches("#admin-access-role-form [name=roleCode]")) updateAccessRoleScope();

});

document.addEventListener("submit", (event) => {
  if (event.target?.id === "staff-attempt-filter-form") {
    event.preventDefault(); void loadStaffAttempts();
  } else if (event.target?.id === "staff-test-submit-form") {
    event.preventDefault(); void submitStaffTest(event.target);
  }

});

document.addEventListener("change", event => {
  const select = event.target;

  if (select?.matches?.('#staff-route-form select[name="stepType"]')) {
    const row = select.closest("[data-route-step]");
    const target = row?.querySelector('[name="targetId"]');
    if (!target) return;
    target.innerHTML = routeStepTargetOptions(select.value);
    target.value = "";
  }
});

document.addEventListener("input", event => {
  if (event.target?.id === "staff-attempt-search") {
    staffLearningData.attemptSearch = String(event.target.value || "");
    const host = document.querySelector("#staff-attempt-rows");
    if (host) host.innerHTML = visibleStaffAttempts().map(renderStaffAttemptRow).join("") || `<tr><td colspan="7" class="empty">Ничего не найдено.</td></tr>`;
  }
});

app.addEventListener("submit", async (event) => {
  if (event.target.matches("#admin-org-unit-form, .org-unit-edit-form")) {
    event.preventDefault();
    await saveOrgUnit(event.target);
    return;
  }
  if (event.target.id === "admin-org-employee-form") {
    event.preventDefault();
    await saveEmployeeOrgUnit(event.target);
    return;
  }
  if(event.target?.id==="admin-access-role-form") {event.preventDefault();const form=event.target,fd=new FormData(form),button=form.querySelector("button[type=submit]");button.disabled=true;try{await staffApi("/api/admin/access/roles",{method:"POST",body:JSON.stringify({employeeId:String(fd.get("employeeId")||""),roleCode:String(fd.get("roleCode")||""),scopeOrgUnitId:String(fd.get("scopeOrgUnitId")||"")})});form.reset();updateAccessRoleScope();await refreshAdminRoles();toast("Роль назначена");}catch(error){toast(error.message);}finally{button.disabled=false;}return;}
  if(event.target?.id==="registration-request-form") { event.preventDefault();
    const form = event.target, submit = form.querySelector("button");
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const { requestToken }=await staffApi("/api/auth/registration-requests",{method:"POST",body:JSON.stringify({contact:form.elements.contact.value.trim()})});
      rememberRegistrationRequest(requestToken);
      registrationStage="waiting";
      if (authScreen === "register") renderLogin();
    } catch (error) { registrationFeedback(error.message); }
    finally { submit.disabled = false; }
    return;
  }
  if(event.target?.id==="registration-verify-form") { event.preventDefault(); const code=String(new FormData(event.target).get("code")||"").trim();
    const submit=event.target.querySelector("button");
    if (submit.disabled) return;
    submit.disabled=true;
    try {
      await staffApi("/api/auth/registration-requests/verify",{method:"POST",body:JSON.stringify({requestToken:registrationRequestToken,code})});
      verifiedRegistrationCode=code;
      registrationStage="password";
      if (authScreen === "register") renderLogin();
    } catch(error) {
      if (error.status === 410) await checkStaffRegistration();
      else registrationFeedback(error.message);
    } finally { submit.disabled=false; }
    return;
  }
  if(event.target?.id==="registration-complete-form") { event.preventDefault(); const f=new FormData(event.target),password=String(f.get("password")||"");
    const submit = event.target.querySelector("button");
    if (submit.disabled) return;
    if (password!==String(f.get("passwordRepeat")||"")) { registrationFeedback("Пароли не совпадают."); return; }
    submit.disabled=true;
    try {
      const session=await staffApi("/api/auth/register",{method:"POST",body:JSON.stringify({requestToken:registrationRequestToken,code:verifiedRegistrationCode,password})});
      setStaffSession(session);
      rememberRegistrationRequest("");
      verifiedRegistrationCode="";
      state.view="home";
      await refreshStaffLearning();
      render();
    } catch(error) {
      if (error.status === 410) await checkStaffRegistration();
      else registrationFeedback(error.message);
    } finally { submit.disabled=false; }
    return;
  }
  if (event.target?.id === "password-login-form") {
    event.preventDefault();
    await signInWithPassword(event.target);
    return;
  }
  if (event.target?.id === "password-recovery-form") {
    event.preventDefault();
    await submitPasswordRecovery(event.target);
    return;
  }
  if (event.target?.id === "email-registration-form") {
    event.preventDefault();
    await completeEmailRegistration(event.target);
    return;
  }
  if (event.target?.id === "admin-registry-import-form") {
    event.preventDefault();
    const form = event.target;
    const result = document.querySelector("#admin-roster-preview");
    const input = form.elements.roster;
    const file = input.files[0];
    const submit = form.querySelector('button[type="submit"]');
    if (!file || !result || submit.disabled) return;
    submit.disabled=true;
    input.disabled=true;
    result.textContent="Проверяем список…";
    try {
      const preview = await previewStaffRoster(file, staffApi, message => { result.textContent = message; });
      result.innerHTML = renderRosterImportPreview(preview);
      attachRosterPreviewChanges(result,staffApi,preview.previewToken);
      form.reset();
    } catch (error) { result.innerHTML = `<div class="notice-bar">${esc(error.message)}</div>`; }
    finally { input.disabled=false; submit.disabled=false; }
    return;
  }
  if (event.target?.id !== "telegram-registration-form") return;
  event.preventDefault();
  await startTelegramRegistration(event.target);
});

async function completeEmailRegistration(form) {
  const result = document.querySelector("#email-registration-result");
  const button = form.querySelector("button[type=submit]");
  const values = new FormData(form);
  if (!result) return;
  button.disabled = true;
  result.innerHTML = `<span class="status">Проверяем код и создаём учётную запись…</span>`;
  try {
    const response = await fetch("/api/auth/register", { method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        contact: String(values.get("contact") || "").trim(),
        code: String(values.get("code") || "").trim(),
        password: String(values.get("password") || ""),
      }) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "Не удалось зарегистрироваться");
    setStaffSession(body);
    state.view = "home";
    await refreshStaffLearning();
    render();
  } catch (error) { result.innerHTML = `<div class="notice-bar">${esc(error.message || "Не удалось зарегистрироваться")}</div>`; }
  finally { button.disabled = false; }
}

async function signInWithPassword(form) {
  const result = document.querySelector("#password-login-result");
  const button = form.querySelector("button[type=submit]");
  const fields = new FormData(form);
  const identifier = String(fields.get("identifier") || "").trim().toLowerCase();
  const password = String(fields.get("password") || "");
  if (!result || !identifier || !password) return;
  button.disabled = true;
  loginNotice = "";
  result.removeAttribute("data-error");
  result.textContent = "Проверяем учётную запись…";
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier, password }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "Не удалось войти");
    setStaffSession(body);
    state.view = staffLocationView();
    await refreshStaffLearning();
  } catch (error) {
    result.setAttribute("data-error","");
    result.textContent = error.message || "Не удалось войти";
  } finally {
    button.disabled = false;
  }
}

async function submitPasswordRecovery(form) {
  const result = app.querySelector("#password-recovery-result");
  const button = form.querySelector("button[type=submit]");
  if (button.disabled) return;
  const { identifier, code, password, passwordRepeat } = Object.fromEntries(new FormData(form));
  if (password !== passwordRepeat) {
    result.textContent = "Пароли не совпадают.";
    form.elements.passwordRepeat.focus();
    return;
  }
  button.disabled = true;
  result.textContent = "Проверяем код…";
  try {
    await staffApi("/api/auth/password-recovery", { method: "POST", body: JSON.stringify({ identifier, code, password }) });
    if (!form.isConnected) return;
    loginNotice = "Пароль изменён. Войдите с новым паролем.";
    authScreen = "login";
    renderLogin();
    const login = app.querySelector("#password-login-form");
    login.elements.identifier.value = identifier;
    login.elements.password.focus();
  } catch (error) { result.textContent = error.message; }
  finally { button.disabled = false; }
}

async function startTelegramRegistration(form) {
  const result = document.querySelector("#telegram-registration-result");
  const button = form.querySelector("button[type=submit]");
  const employeeNumber = String(new FormData(form).get("employeeNumber") || "").trim();
  if (!employeeNumber || !result || !telegramRegistrationConfig.enabled) return;
  button.disabled = true;
  result.innerHTML = `<span class="status">Создаём защищённую ссылку…</span>`;
  try {
    const body = await adapters.identity.beginTelegramVerification(employeeNumber);
    result.innerHTML = `<div class="notice-bar">Откройте Telegram и отправьте боту свой номер кнопкой «Поделиться моим номером». Ссылка действует 10 минут.</div><a class="btn" href="${esc(body.deepLink)}" target="_blank" rel="noopener noreferrer">Открыть Telegram ↗</a><p class="login-registration-status">Ожидаем подтверждение…</p>`;
    if (registrationPollTimer) clearInterval(registrationPollTimer);
    const token = body.token;
    let checks = 0;
    registrationPollTimer = setInterval(async () => {
      checks += 1;
      if (checks > 200) { clearInterval(registrationPollTimer); registrationPollTimer = null; return; }
      try {
        const statusBody = await adapters.identity.getTelegramVerificationStatus(token);
        const status = document.querySelector(".login-registration-status");
        if (!status) { clearInterval(registrationPollTimer); registrationPollTimer = null; return; }
        if (statusBody.status === "verified") {
          clearInterval(registrationPollTimer); registrationPollTimer = null;
          if (telegramRegistrationConfig.sessionsEnabled) {
            try {
              const session = await adapters.identity.createPortalSession(token);
              setStaffSession(session);
              render();
            } catch (error) {
              status.textContent = `Телефон проверен, но личная сессия не открыта: ${error.message}. Обновите страницу и начните вход заново.`;
            }
          } else {
            status.textContent = "Телефон подтверждён и совпал с активной кадровой записью. Персональный вход не включён в этой конфигурации.";
          }
        } else if (["rejected", "expired", "unknown"].includes(statusBody.status)) {
          clearInterval(registrationPollTimer); registrationPollTimer = null;
          status.textContent = "Проверка не завершена. Начните заново или обратитесь в HR для проверки данных в кадровом реестре.";
        }
      } catch { /* temporary connectivity loss; retry on next interval */ }
    }, 3000);
  } catch (error) {
    result.innerHTML = `<div class="notice-bar">${esc(error.message || "Не удалось начать проверку")}</div>`;
  } finally {
    button.disabled = false;
  }
}

async function connectPortal() {
  app.innerHTML = '<main class="login-screen"><p role="status">Подключаемся к порталу…</p></main>';
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    if (!response.ok) throw new Error("Portal unavailable");
    const health = await response.json();
    if (health.mode !== "staff-preview") throw new Error("Portal unavailable");
    portalRelease = health.release;
    const [current, config, modules] = await Promise.all([
      adapters.identity.getCurrentUser(),
      adapters.identity.getTelegramRegistrationConfig(),
      fetch("/api/modules", { cache: "no-store" }).then(result => {
        if (!result.ok) throw new Error("Modules unavailable");
        return result.json();
      }),
    ]);
    telegramRegistrationConfig = config;
    portalModules = modules;
    setStaffSession(current);
    if (signedInEmployee) {
      state.view = staffLocationView();
      await refreshStaffLearning();
    } else render();
  } catch (error) {
    console.error("Portal unavailable", error);
    app.innerHTML = '<main class="login-screen"><section class="login-card"><h1>Портал временно недоступен</h1><button type="button" class="btn">Повторить</button></section></main>';
    app.querySelector("button").addEventListener("click", connectPortal, { once: true });
  }
}

connectPortal();

document.addEventListener("keydown", event => {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat ||
      event.code !== "KeyK" || document.querySelector("dialog[open]")) return;
  const search = app.querySelector("[data-staff-search] input[type=search]");
  if (!search) return;
  event.preventDefault();
  if (search.getClientRects().length) search.focus();
  else app.querySelector("[data-mobile-search]")?.click();
});
