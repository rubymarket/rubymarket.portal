import { motivationLink } from "./motivation-management-ui.js";

const achievementAdminPath = "/api/admin/motivation/achievements";
const achievementKinds = { badge: "Значок", sticker: "Стикер", title: "Звание", avatar: "Аватар" };
const achievementDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "Asia/Almaty" });

export function renderAchievementCatalog() {
  return `<section class="card settings-card" data-achievement-catalog>
    <p>Создайте награду и выберите её в правилах начисления. Опубликованная механика использует сохранённую версию карточки.</p>
    <div class="library-actions"><button class="btn" type="button" data-new-achievement>Создать награду</button>
      ${motivationLink("motivation-mechanics", "К реестру механик")}</div>
    <p data-achievement-catalog-message role="status">Загружаем каталог…</p>
    <div data-achievement-catalog-list></div>
    <dialog class="shop-dialog" data-achievement-editor aria-labelledby="achievement-editor-title"></dialog>
  </section>`;
}

export function attachAchievementCatalog(host, api, escape, { award: initialAward } = {}) {
  const message = host.querySelector("[data-achievement-catalog-message]");
  const list = host.querySelector("[data-achievement-catalog-list]");
  const dialog = host.querySelector("[data-achievement-editor]");
  const create = host.querySelector("[data-new-achievement]");
  let catalog = null, editing = null;
  create.disabled = true;

  async function load() {
    catalog = await api(achievementAdminPath);
    if (!host.isConnected) return;
    create.disabled = false;
    list.innerHTML = catalog.awards.length ? `<ul class="service-items">${catalog.awards.map(award => `<li>
      <div><strong>${escape(award.symbol)} ${escape(award.name)}</strong><small>${achievementKinds[award.kind]} · версия ${award.version}
      · ${award.active ? "Доступна для выдачи" : "Выдача приостановлена"}</small></div>
      <button class="small-btn" type="button" data-edit-achievement="${escape(award.id)}">Редактировать</button></li>`).join("")}</ul>`
      : "<p>Цифровых наград пока нет.</p>";
  }

  function openEditor(award) {
    editing = award;
    dialog.innerHTML = `<div class="shop-dialog-head"><h2 id="achievement-editor-title">${award ? "Редактировать награду" : "Новая награда"}</h2>
      <form method="dialog"><button class="small-btn" type="submit">Закрыть</button></form></div>
      <form data-achievement-form class="achievement-editor-fields">
        <label class="form-field"><span>Тип награды</span><select class="select" name="kind" ${award ? "disabled" : ""}>
          ${Object.entries(achievementKinds).map(([id,label]) => `<option value="${id}" ${award?.kind === id ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <label class="form-field"><span>Название</span><input class="field" name="name" maxlength="100" required value="${escape(award?.name || "")}"></label>
        <label class="form-field"><span>Символ</span><select class="select" name="symbol">
          ${catalog.symbols.map(symbol => `<option ${award?.symbol === symbol ? "selected" : ""}>${escape(symbol)}</option>`).join("")}</select></label>
        <label class="form-field"><span>Описание</span><textarea class="field" name="description" maxlength="400" rows="3">${escape(award?.description || "")}</textarea></label>
        <label class="check-field"><input type="checkbox" name="active" ${award ? award.active ? "checked" : "" : "checked"}> Разрешить выдачу</label>
        <p role="status" data-achievement-editor-message></p><button class="btn" type="submit">Сохранить награду</button>
      </form>${award ? '<section class="achievement-mechanics"><h3>Связанные механики</h3><div role="status" data-award-mechanics>Загружаем связи…</div></section>' : ""}`;
    dialog.showModal();
    dialog.querySelector('[name="name"]').focus();
    if (award) void loadMechanics(award, dialog.querySelector("[data-award-mechanics]"));
  }

  async function loadMechanics(award, target) {
    try {
      const { rules } = await api("/api/admin/motivation/rules");
      if (!target.isConnected) return;
      const linked = rules.flatMap(rule => {
        const published = rule.published?.achievementId === award.id ? rule.published : null;
        const draft = rule.draft?.configuration.achievementId === award.id ? rule.draft.configuration : null;
        if (!published && !draft) return [];
        const versions = [published && `Награда v${published.achievementVersion} в версии правила ${rule.version}`,
          draft && `Награда v${draft.achievementVersion} в черновике`].filter(Boolean).join(" · ");
        return [`<li><div><strong>${escape(draft?.name || published.name)}</strong><small>${escape(versions)}</small></div>
          ${motivationLink("motivation-rules", rule.status === "archived" ? "История" : "Редактировать правило", { rule: rule.id })}</li>`];
      });
      target.innerHTML = linked.length ? `<ul class="service-items">${linked.join("")}</ul>` : "<p>Связанных механик пока нет.</p>";
    } catch (error) { target.textContent = error.message; }
  }

  create.addEventListener("click", () => openEditor(null));
  list.addEventListener("click", event => {
    const button = event.target.closest("[data-edit-achievement]");
    const award = button && catalog.awards.find(item => item.id === button.dataset.editAchievement);
    if (award) openEditor(award);
  });
  dialog.addEventListener("click", event => {
    if (event.target.closest("[data-award-mechanics] a") && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) dialog.close();
  });
  dialog.addEventListener("submit", async event => {
    const form = event.target;
    if (!form.matches("[data-achievement-form]")) return;
    event.preventDefault();
    const button = form.querySelector("button");
    const feedback = form.querySelector("[data-achievement-editor-message]");
    const fields = form.elements;
    button.disabled = true;
    try {
      const path = editing ? `${achievementAdminPath}/${encodeURIComponent(editing.id)}` : achievementAdminPath;
      await api(path, { method: editing ? "PUT" : "POST", body: JSON.stringify({
        kind: fields.kind.value, name: fields.name.value, description: fields.description.value,
        symbol: fields.symbol.value, active: fields.active.checked, revision: editing?.revision,
      }) });
      dialog.close();
      await load();
      message.textContent = "Награда сохранена.";
    } catch (error) {
      (dialog.open ? feedback : message).textContent = error.message;
    } finally { button.disabled = false; }
  });
  void load().then(() => {
    if (!host.isConnected) return;
    message.textContent = "";
    if (!initialAward) return;
    const award = catalog.awards.find(item => item.id === initialAward);
    if (award) openEditor(award);
    else message.textContent = "Цифровая награда не найдена.";
  }).catch(error => { message.textContent = error.message; });
}

export function renderProfileAchievements(achievements, title, escape) {
  const titles = achievements.filter(award => award.kind === "title");
  return `<section class="card settings-card" data-profile-achievements><h2>Мои награды</h2>
    ${titles.length ? `<form class="achievement-title-form" data-profile-title-form>
      <label class="form-field"><span>Звание в профиле</span><select class="select" name="titleId">
        <option value="">Не показывать</option>${titles.map(award => `<option value="${escape(award.id)}" ${title?.id === award.id ? "selected" : ""}>
          ${escape(award.symbol)} ${escape(award.name)}</option>`).join("")}</select></label>
      <button class="small-btn" type="submit">Сохранить звание</button><p role="status" data-profile-title-message></p></form>` : ""}
    ${achievements.length ? `<ul class="achievement-gallery">${achievements.map(award => `<li>
      <span class="achievement-symbol" aria-hidden="true">${escape(award.symbol)}</span>
      <div><small>${achievementKinds[award.kind]} · ${achievementDate.format(new Date(award.earnedAt))}</small>
        <strong>${escape(award.name)}</strong>${award.description ? `<p>${escape(award.description)}</p>` : ""}</div></li>`).join("")}</ul>`
      : "<p>Полученные значки, стикеры, звания и аватары появятся здесь.</p>"}
  </section>`;
}

export function attachProfileAchievements(host, api) {
  const form = host.querySelector("[data-profile-title-form]");
  if (!form) return;
  const titleHost = host.querySelector("[data-profile-earned-title]");
  const status = form.querySelector("[data-profile-title-message]");
  const button = form.querySelector("button");
  form.addEventListener("submit", async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      const { title } = await api("/api/portal/profile/title", { method: "PUT", body: JSON.stringify({ titleId: form.elements.titleId.value || null }) });
      titleHost.textContent = title ? `${title.symbol} ${title.name}` : "";
      titleHost.hidden = !title;
      status.textContent = "Звание сохранено.";
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
}
