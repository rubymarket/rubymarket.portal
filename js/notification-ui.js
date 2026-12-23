const notificationCategories = { learning: "Назначения на обучение", tasks: "Назначения, сроки и результаты заданий", competition: "Итоги соревнований", auction: "Победы в аукционах", reward: "Заявки на привилегии", campaign: "Новые акции", point_transfer: "Полученные переводы баллов",
  library_review: "Обязательные ознакомления и их сроки",
  achievement: "Полученные цифровые награды",
  learning_report: "Готовые отчёты по обучению", learning_overdue: "Просроченное обучение команды",
  peer_thanks: "Благодарности от коллег", birthday_personal: "Личная открытка в мой день рождения", birthday_team: "Дни рождения коллег", birthday_greeting: "Поздравления от коллег", holiday: "Праздники компании", payroll: "Новые расчётные листы" };
const notificationEscape = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const notificationDate = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "short", timeStyle: "short" });
const notificationPath = "/api/portal/notifications";
let watcher;
let stopNotificationViews;

function showBirthdayCelebration() {
  const overlay = document.createElement("div");
  overlay.className = "birthday-celebration";
  overlay.setAttribute("aria-hidden","true");
  const colors = ["#8d2247","#ff9621","#ed7598","#f3c060","#6576bd"];
  for (const [burst,center] of [28,50,72].entries()) {
    for (let index=0;index<10;index++) {
      const particle = document.createElement("span");
      const angle = (index+burst/2)*Math.PI/5;
      const distance = 7+(index%3)*2;
      particle.style.cssText = `--origin:${center}%;--rise:${28+burst%2*9}%;--dx:${Math.cos(angle)*distance}vmin;--dy:${Math.sin(angle)*distance}vmin;--delay:${burst*120}ms;--color:${colors[index%colors.length]}`;
      overlay.append(particle);
    }
  }
  document.body.append(overlay);
  setTimeout(()=>overlay.remove(),2000);
  return overlay;
}

export function watchStaffNotifications(employeeId, api, dot) {
  if (watcher?.employeeId === employeeId) {
    watcher?.attach(dot);
    return;
  }
  watcher?.stop();
  watcher = null;
  if (!employeeId) return;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let unread = 0, busy = false, overlay, cancelled = false, revision = 0, unreadRevision = 0;
  const attach = element => {
    dot = element;
    if (dot) dot.hidden = !unread;
  };
  const setUnread = value => {
    unreadRevision++;
    unread = value;
    attach(dot);
  };
  async function refresh() {
    if (cancelled || document.hidden || busy) return;
    busy = true;
    const run = revision;
    const unreadRun = unreadRevision;
    try {
      const summary = await api(`${notificationPath}/summary`);
      if (cancelled || run !== revision) return;
      if (unreadRun === unreadRevision) setUnread(summary.unread);
      if (!summary.birthdayPending || motion.matches || document.hidden) return;
      const { celebrate } = await api(`${notificationPath}/birthday-celebration`, { method:"POST" });
      if (celebrate && !cancelled && run === revision && !motion.matches && !document.hidden) {
        overlay?.remove();
        overlay = showBirthdayCelebration();
      }
    } catch {
      // Retry at the next poll or when the employee returns to the tab.
    } finally { busy = false; }
  }
  const clearCelebration = () => { revision++; overlay?.remove(); };
  const motionChanged = () => { if (motion.matches) clearCelebration(); else void refresh(); };
  const timer = setInterval(refresh,20_000);
  document.addEventListener("visibilitychange",refresh);
  window.addEventListener("focus",refresh);
  motion.addEventListener("change",motionChanged);
  watcher = { employeeId, attach, refresh, setUnread, clearCelebration, stop() {
    cancelled = true;
    clearCelebration();
    clearInterval(timer);
    document.removeEventListener("visibilitychange",refresh);
    window.removeEventListener("focus",refresh);
    motion.removeEventListener("change",motionChanged);
  } };
  void refresh();
}

export function renderNotificationPanel() {
  return `<section id="notification-panel" class="card settings-card">
    <div class="library-actions"><button type="button" class="small-btn" data-notification-action="refresh">Обновить</button></div>
    <p data-notification-unread></p>
    <p role="status" data-notification-message></p>
    <div data-notification-items></div>
    <details class="mechanic-section"><summary>Настройки внутри портала</summary><form data-notification-preferences></form></details>
  </section>`;
}

export function detachNotificationPanel() {
  stopNotificationViews?.();
  stopNotificationViews = null;
}

function trackNotificationViews(items, markViewed) {
  const pending = new Set();
  const visible = new Map();
  let observer, flushTimer, saving = false, stopped = false;

  function scheduleFlush(delay = 70) {
    if (!stopped && !document.hidden && pending.size && !saving && !flushTimer) flushTimer = setTimeout(flush,delay);
  }

  async function flush() {
    clearTimeout(flushTimer);
    flushTimer = null;
    if (stopped || saving || !pending.size) return;
    const ids = [...pending].slice(0,30);
    saving = true;
    let delay = 70;
    try {
      await markViewed(ids);
      for (const id of ids) pending.delete(id);
    } catch (error) {
      if (error.status === 401 || error.status === 403) pending.clear();
      delay = 2500;
    } finally {
      saving = false;
      scheduleFlush(delay);
    }
  }

  function clearVisibility() {
    observer?.disconnect();
    for (const timer of visible.values()) clearTimeout(timer);
    visible.clear();
  }

  function queue(heading) {
    const { unreadId } = heading.dataset;
    if (!unreadId) return;
    observer?.unobserve(heading);
    pending.add(unreadId);
    scheduleFlush();
  }

  function observe() {
    clearVisibility();
    if (document.hidden || !items.isConnected) return;
    const shell = items.closest(".staff-shell");
    const top = Math.ceil(shell.querySelector(".staff-header").getBoundingClientRect().height);
    // Leave room below the title for the start of the message.
    const bottom = 32 + Math.ceil(shell.querySelector(".staff-mobile-nav")?.getBoundingClientRect().height || 0);
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const heading = entry.target;
        clearTimeout(visible.get(heading));
        visible.delete(heading);
        if (!entry.isIntersecting || entry.intersectionRatio < .75) continue;
        visible.set(heading,setTimeout(() => {
          visible.delete(heading);
          const { y, height } = heading.getBoundingClientRect();
          const shownHeight = Math.min(y + height,document.documentElement.clientHeight - bottom) - Math.max(y,top);
          if (!document.hidden && heading.isConnected && height > 0 && shownHeight >= .75 * height) queue(heading);
        },650));
      }
    },{ rootMargin:`-${top}px 0px -${bottom}px 0px`,threshold:.75 });
    for (const heading of items.querySelectorAll("[data-unread-id]")) {
      if (!pending.has(heading.dataset.unreadId)) observer.observe(heading);
    }
    scheduleFlush();
  }

  function openNotice(event) {
    const heading = event.target.closest("button[data-view]")?.closest("article")?.querySelector("[data-unread-id]");
    if (!heading || document.hidden) return;
    queue(heading);
    void flush();
  }

  items.addEventListener("click",openNotice);
  document.addEventListener("visibilitychange",observe);
  window.addEventListener("resize",observe);
  stopNotificationViews = () => {
    clearVisibility();
    void flush();
    stopped = true;
    items.removeEventListener("click",openNotice);
    document.removeEventListener("visibilitychange",observe);
    window.removeEventListener("resize",observe);
  };
  return observe;
}

export function attachNotificationPanel(host, api, motivationAvailable, reportsAvailable) {
  if (!host) return;
  const base = notificationPath;
  const message = host.querySelector("[data-notification-message]");
  const unread = host.querySelector("[data-notification-unread]");
  const items = host.querySelector("[data-notification-items]");
  const preferences = host.querySelector("[data-notification-preferences]");
  const panelWatcher = watcher;
  const viewed = new Set();
  let readRevision = 0;
  let offset = 0, busy = false;
  function updateUnread(count) {
    unread.textContent = `Непрочитанных: ${count}`;
    if (watcher === panelWatcher) panelWatcher?.setUnread(count);
  }
  const observe = trackNotificationViews(items,async ids => {
    const data = await api(`${base}/read`,{method:"POST",body:JSON.stringify({ids}),keepalive:true});
    for (const id of ids) viewed.add(id);
    readRevision++;
    for (const heading of items.querySelectorAll("[data-unread-id]")) {
      if (!viewed.has(heading.dataset.unreadId)) continue;
      delete heading.dataset.unreadId;
      heading.closest("article").querySelector("[data-notification-new]").hidden = true;
    }
    updateUnread(data.unread);
  });
  async function load() {
    const revision = readRevision;
    const data = await api(`${base}?offset=${offset}`);
    if (!host.isConnected) return;
    if (revision === readRevision) updateUnread(data.unread);
    message.textContent = "";
    items.innerHTML = data.items.map(item => {
      const isNew = !item.read_at && !viewed.has(item.id);
      return `<article class="card info-card${item.category === "birthday_personal" ? " birthday-card" : ""}">
      <h3${isNew ? ` data-unread-id="${notificationEscape(item.id)}"` : ""}>${notificationEscape(item.title)}</h3><p>${notificationEscape(item.body)}</p>
      <small>${notificationDate.format(new Date(item.delivered_at))}<span data-notification-new ${isNew ? "" : "hidden"}> · Новое</span></small>
      <div class="library-actions">
        ${item.view === "point-transfers" && motivationAvailable ? '<button type="button" class="small-btn" data-view="motivation" data-motivation-section="transfers">Открыть переводы</button>' : ""}
        ${item.view === "reward-orders" && motivationAvailable ? '<button type="button" class="small-btn" data-view="motivation" data-motivation-section="orders">Мои заявки</button>' : ""}
        ${item.view === "motivation-campaign" && motivationAvailable ? `<button type="button" class="small-btn" data-view="motivation"
          data-motivation-section="campaigns" data-campaign-id="${notificationEscape(item.campaignId)}">Открыть акцию</button>` : ""}
        ${item.view === "thanks" ? '<button type="button" class="small-btn" data-view="home" data-dashboard-thanks>Открыть благодарности</button>' : ""}
        ${item.view === "scheduled-reports" && reportsAvailable ? `<button type="button" class="small-btn" data-view="reports" data-report-section="scheduled"
          ${item.reportRunId ? `data-report-run="${notificationEscape(item.reportRunId)}"` : ""}>${item.reportRunId ? "Открыть отчёт" : "Открыть выпуски"}</button>` : ""}
        ${item.view === "weekly-overdue" && reportsAvailable ? '<button type="button" class="small-btn" data-view="reports" data-report-section="weekly-overdue">Открыть просроченные пакеты</button>' : ""}
        ${item.view === "library" && item.libraryItemId ? `<button type="button" class="small-btn" data-view="library"
          data-dashboard-material="${notificationEscape(item.libraryItemId)}" data-dashboard-version="${Number(item.libraryItemVersion)}">К ознакомлению</button>` : ""}
        ${item.view === "tasks" && item.taskAssignmentId ? `<button type="button" class="small-btn" data-view="tasks"
          data-dashboard-task="${notificationEscape(item.taskAssignmentId)}">Открыть задание</button>` :
          item.view === "learning" && item.weeklyPackageId ? `<button type="button" class="small-btn" data-view="learning"
            data-learning-weekly="${notificationEscape(item.weeklyPackageId)}">Открыть недельный пакет</button>` :
          item.view === "learning" && item.learningAssignmentId ? `<button type="button" class="small-btn" data-view="learning"
            data-learning-assignment="${notificationEscape(item.learningAssignmentId)}">Открыть обучение</button>` :
          ["learning", "news", "profile", "tasks"].includes(item.view) || (item.view === "motivation" && motivationAvailable)
            ? `<button type="button" class="small-btn" data-view="${item.view}">${({ news: "Новости и календарь", profile: "Мой профиль", tasks: "Задания" })[item.view] || "Открыть раздел"}</button>` : ""}
      </div></article>`;
    }).join("") || "<p>Уведомлений пока нет.</p>";
    if (offset) items.insertAdjacentHTML("beforeend", '<button type="button" class="small-btn" data-notification-action="page" data-offset="0">К новым</button>');
    if (data.next != null) items.insertAdjacentHTML("beforeend", `<button type="button" class="small-btn" data-notification-action="page" data-offset="${data.next}">Ранее</button>`);
    if (!preferences.elements.length) preferences.innerHTML = Object.entries(notificationCategories).filter(([category]) =>
      Object.hasOwn(data.preferences, category) && (category !== "learning_overdue" || reportsAvailable)).map(([category, label]) =>
      `<label class="toggle-row"><span>${label}</span><input type="checkbox" name="${category}" ${data.preferences[category] ? "checked" : ""}></label>`
    ).join("") + `<label class="toggle-row"><span><b>Показывать коллегам мой день рождения</b><small>В день рождения коллеги увидят ваше имя. Год рождения и возраст скрыты.</small></span>
      <input type="checkbox" name="birthday_share" ${data.preferences.birthday_share ? "checked" : ""}></label>
      ${Object.hasOwn(data.preferences,"birthday_animation") ? `<label class="toggle-row"><span><b>Показывать салют при поздравлении</b>
        <small>Текст поздравления остаётся в уведомлениях.</small></span>
        <input type="checkbox" name="birthday_animation" ${data.preferences.birthday_animation ? "checked" : ""}></label>` : ""}
      <button type="submit" class="btn">Сохранить настройки</button>`;
    observe();
  }
  async function run(work) {
    if (busy) return;
    busy = true;
    try { await work(); }
    catch (error) { message.textContent = error.message; }
    finally { busy = false; }
  }
  host.addEventListener("click", event => {
    const button = event.target.closest("[data-notification-action]");
    if (!button) return;
    void run(async () => {
      const action = button.dataset.notificationAction;
      if (action === "page") offset = Number(button.dataset.offset);
      await load();
      if (action === "page" && host.isConnected) window.scrollTo(0,0);
    });
  });
  preferences.addEventListener("submit", event => {
    event.preventDefault();
    void run(async () => {
      const body = Object.fromEntries([...preferences.querySelectorAll('input[type="checkbox"][name]')]
        .map(input => [input.name, input.checked]));
      await api(`${base}/preferences`, { method: "PUT", body: JSON.stringify(body) });
      if (body.birthday_animation === false) watcher?.clearCelebration();
      void watcher?.refresh();
      message.textContent = "Настройки сохранены.";
    });
  });
  void run(load);
}
