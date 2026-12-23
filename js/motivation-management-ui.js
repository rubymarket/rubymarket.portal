const sections = {
  "motivation-mechanics": "Механики мотивации",
  "motivation-ratings": "Рейтинги",
  "motivation-awards": "Цифровые награды",
  "motivation-gifts": "Подарки",
  "motivation-journal": "Журнал",
};

// The tool keys are also compatible with the existing management hashes.
const tools = {
  "motivation-rules": ["motivation-mechanics", "motivation.rules"],
  campaigns: ["motivation-mechanics", "motivation.campaigns"],
  competitions: ["motivation-ratings", "motivation.competitions"],
  "digital-achievements": ["motivation-awards"],
  certificates: ["motivation-awards", "certificates.manage"],
  rewards: ["motivation-gifts", "rewards.catalog"],
  auctions: ["motivation-gifts", "motivation.auctions"],
  redemptions: ["motivation-gifts", "rewards.orders"],
  "motivation-reconciliation": ["motivation-journal"],
  "motivation-operations": ["motivation-journal"],
  "motivation-events": ["motivation-journal", "motivation.rules"],
  "motivation-campaign-reports": ["motivation-journal", "motivation.campaigns"],
  "motivation-audit": ["motivation-journal"],
  "motivation-settings": ["motivation-mechanics"],
};

export function canUseMotivationTool(tool, level, grants) {
  if (!Object.hasOwn(tools, tool)) return false;
  const permission = tools[tool][1];
  return level === "admin" || Boolean(level && permission && (
    grants.includes(permission) || tool === "certificates" && level === "training"
  ));
}

export function motivationManagementSections(level, grants) {
  return Object.fromEntries(Object.entries(sections).filter(([section]) =>
    Object.entries(tools).some(([tool, [group]]) => group === section && canUseMotivationTool(tool, level, grants))
  ));
}

export function motivationManagementSection(route, level, grants) {
  if (Object.hasOwn(tools, route)) return canUseMotivationTool(route, level, grants) ? tools[route][0] : "management-denied";
  if (Object.hasOwn(sections, route)) {
    return Object.hasOwn(motivationManagementSections(level, grants), route) ? route : "management-denied";
  }
  return null;
}

export function motivationLink(route, text, params = {}) {
  const query = new URLSearchParams(params).toString();
  const target = query ? `${route}?${query.replaceAll("&", "&amp;")}` : route;
  return `<a class="small-btn" href="#management/${target}" data-management-section="${target}">${text}</a>`;
}

export function showMotivationWorkspace(body, section, route, query, { level, grants, api, escape, mount, focus }) {
  const allowed = tool => canUseMotivationTool(tool, level, grants);
  const tool = route !== section && route !== "motivation-settings" ? route : ({
    "motivation-ratings": "competitions",
    "motivation-awards": allowed("digital-achievements") ? "digital-achievements" : "certificates",
    "motivation-gifts": allowed("rewards") ? "rewards" : allowed("auctions") ? "auctions" : "redemptions",
    "motivation-journal": allowed("motivation-reconciliation") ? "motivation-reconciliation"
      : allowed("motivation-events") ? "motivation-events" : "motivation-campaign-reports",
  })[section] || "";
  const key = `${tool}?${query}`;
  if (body.dataset.motivationTool === key) return;
  body.dataset.motivationTool = key;

  let nav = "", tabs = [], lead = "";
  if (section === "motivation-awards") {
    const options = [["digital-achievements", "Награды"], ["certificates", "Сертификаты"]];
    tabs = options.filter(([id]) => allowed(id));
  } else if (section === "motivation-gifts") {
    const catalog = allowed("rewards") ? "rewards" : allowed("auctions") ? "auctions" : "";
    if (catalog) tabs.push([catalog, "Каталог"]);
    if (allowed("redemptions")) tabs.push(["redemptions", "Заявки"]);
    if (tool !== "redemptions" && allowed("rewards") && allowed("auctions")) {
      lead = tool === "auctions" ? motivationLink("rewards", "К каталогу")
        : motivationLink("auctions", "Управление аукционами");
    }
  } else if (section === "motivation-journal") {
    tabs = [
      ["motivation-reconciliation", "Сверка"], ["motivation-operations", "Операции"], ["motivation-events", "События"],
      ["motivation-campaign-reports", "Отчёты по акциям"], ["motivation-audit", "Аудит"],
    ].filter(([id]) => allowed(id));
  } else if (section === "motivation-mechanics" && tool) {
    lead = motivationLink(section, "К реестру механик");
  }

  if (tabs.length > 1) {
    nav = `<div class="motivation-workspace-tabs" role="tablist" aria-label="${sections[section]}">${tabs.map(([id, label]) => {
      const selected = tool === id || id === "rewards" && tool === "auctions";
      return `<a role="tab" id="motivation-tab-${id}" aria-selected="${selected}" aria-controls="motivation-panel-${section}"
        tabindex="${selected ? 0 : -1}" href="#management/${id}" data-management-section="${id}">${label}</a>`;
    }).join("")}</div>`;
  }
  body.innerHTML = `${nav}<div class="motivation-workspace-panel" id="motivation-panel-${section}"
    ${nav ? 'role="tabpanel"' : ""}>${lead ? `<div class="motivation-context-actions">${lead}</div>` : ""}
    <div data-motivation-content></div></div>`;
  const tablist = body.querySelector('[role="tablist"]');
  const currentTab = tablist?.querySelector('[aria-selected="true"]');
  if (currentTab) {
    body.querySelector('[role="tabpanel"]').setAttribute("aria-labelledby", currentTab.id);
    const items = [...tablist.querySelectorAll('[role="tab"]')];
    tablist.addEventListener("keydown", event => {
      const index = items.indexOf(event.target);
      if (index === -1) return;
      const next = { ArrowLeft: (index - 1 + items.length) % items.length,
        ArrowRight: (index + 1) % items.length, Home: 0, End: items.length - 1 }[event.key];
      if (next === undefined) {
        if (event.key === " ") { event.preventDefault(); event.target.click(); }
        return;
      }
      event.preventDefault();
      items[next].click();
    });
    if (focus) currentTab.focus({ preventScroll: true });
  }
  const content = body.querySelector("[data-motivation-content]");
  if (tool) mount(content, tool, query);
  else mountMechanicsRegistry(content, api, escape, allowed);
}

function mountMechanicsRegistry(host, api, escape, allowed) {
  const rules = allowed("motivation-rules"), campaigns = allowed("campaigns");
  const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeZone: "Asia/Almaty" });
  const period = (from, to) => from && to ? `${date.format(new Date(from))} — ${date.format(new Date(to))}` : "Бессрочно";
  const states = { draft: "Черновик", active: "Активна", paused: "На паузе", archived: "Архив",
    scheduled: "Запланирована", ended: "Завершена" };
  host.innerHTML = `<section class="card settings-card">
    <div class="management-toolbar"><h2>Механики мотивации</h2><div class="library-actions">
      ${rules ? motivationLink("motivation-rules", "Создать механику", { create: "1" }) : ""}
      ${campaigns ? motivationLink("campaigns", "Создать акцию", { create: "1" }) : ""}
      ${rules ? motivationLink("motivation-rules", "Управление правилами") : ""}
      ${campaigns ? motivationLink("campaigns", "Управление акциями") : ""}
    </div></div>
    <form class="motivation-registry-search" data-registry-search>
      <input class="field" type="search" name="name" maxlength="140" aria-label="Название механики" placeholder="Поиск по названию">
      <button class="small-btn" type="submit">Найти</button>
    </form>
    <p role="status" data-registry-status>Загружаем механики…</p><div data-registry-rows></div>
    <div class="form-actions" data-registry-pages hidden>
      <button type="button" class="small-btn" data-registry-page="previous">Предыдущие акции</button>
      <button type="button" class="small-btn" data-registry-page="next">Следующие акции</button>
    </div></section>`;
  const status = host.querySelector("[data-registry-status]");
  const rows = host.querySelector("[data-registry-rows]");
  const pages = host.querySelector("[data-registry-pages]");
  const search = host.querySelector("[data-registry-search]");
  let request = 0, campaignPage, query = "";
  async function load(offset) {
    const current = ++request;
    status.textContent = "Загружаем механики…";
    pages.hidden = true;
    const [ruleResult, campaignResult] = await Promise.allSettled([
      rules ? api("/api/admin/motivation/rules") : null,
      campaigns ? api(`/api/admin/motivation/campaigns?${new URLSearchParams({ offset, q: query })}`) : null,
    ]);
    if (current !== request || !host.isConnected) return;
    campaignPage = campaignResult.value;
    if (campaignPage) {
      pages.hidden = campaignPage.next == null && campaignPage.previous == null;
      for (const button of pages.querySelectorAll("button")) button.disabled = campaignPage[button.dataset.registryPage] == null;
    }
    const entries = [];
    for (const rule of ruleResult.value?.rules || []) {
      const config = rule.published || rule.draft?.configuration;
      if (query && !config?.name.toLocaleLowerCase("ru").includes(query)) continue;
      const campaign = ruleResult.value.campaigns.find(item => item.id === config?.conditions?.campaignId);
      entries.push([config?.name, "Правило", period(campaign?.startsAt, campaign?.endsAt),
        [config?.points ? `${config.points} Ruby` : "", config?.achievementId ? "Цифровая награда" : ""].filter(Boolean).join(" + "),
        states[rule.status], motivationLink("motivation-rules", rule.status === "archived" ? "История" : "Редактировать", { rule: rule.id })]);
    }
    for (const item of campaignPage?.campaigns || []) {
      entries.push([item.title, "Акция", period(item.startsAt, item.endsAt), item.rewardInfo, item.phase === "active" ? "Идёт" : states[item.phase],
        motivationLink("campaigns", "Открыть", { campaign: item.id })]);
    }
    const errors = [ruleResult, campaignResult].filter(result => result.status === "rejected");
    status.textContent = errors.length ? errors.map(result => result.reason.message).join(" ")
      : entries.length ? "" : query ? "Ничего не найдено." : "Механик пока нет.";
    rows.innerHTML = entries.length ? `<div class="table-wrap"><table class="data-table">
      <thead><tr><th>Название</th><th>Период</th><th>Вознаграждение</th><th>Статус</th><th>Действия</th></tr></thead>
      <tbody>${entries.map(([title, type, dates, award, state, action]) => `<tr><td>${escape(title)}<small>${type}</small></td>
        <td>${escape(dates)}</td><td>${escape(award || "—")}</td><td>${escape(state)}</td><td>${action}</td></tr>`).join("")}</tbody>
      </table></div>` : "";
  }
  search.addEventListener("submit", event => {
    event.preventDefault();
    query = search.elements.name.value.trim().toLocaleLowerCase("ru");
    void load(0);
  });
  pages.addEventListener("click", event => {
    const direction = event.target.closest("[data-registry-page]")?.dataset.registryPage;
    if (direction && campaignPage?.[direction] != null) void load(campaignPage[direction]);
  });
  void load(0);
}
