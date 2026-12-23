import { learningGoalEditor } from "./learning-cell-goals-ui.js";
import { attachDistribution, distributionMarkup } from "./cell-distribution-ui.js";
import { portalIcon } from "./staff-home-ui.js";
import { categoryColor, categoryKey, categoryPalette, defaultCategoryColor } from "./learning-cell-category.js";
import { attachCellCategoryPicker } from "./learning-cell-category-picker.js";

const learningCellsPath = "/api/portal/manage/learning-cells";
const registryViews = {
  all:"Все ячейки",published:"Опубликовано",drafts:"Черновики",review:"На пересмотр",attention:"Требуют внимания",archived:"Архив",
};
const registryColumns = {title:"Обучающая ячейка",category:"Категория",materials:"Материалы",questions:"Вопросы",status:"Статус и версия"};
const tabs = {passport:"Паспорт",material:"Материал",distribution:"Распределение",goals:"Цели и проверка",versions:"Версии",analytics:"Аналитика"};
const materialGroups = {main:"Основные материалы",additional:"Дополнительные материалы",reference:"Памятки"};
const isVideoUpload = file => /\.(mp4|webm)$/iu.test(file.name);
const materialHints = {
  main:"Обязательные инструкции, уроки и регламенты. В маршруте основные материалы обязательны, а связанные с ними учебные цели участвуют в индексе знаний.",
  additional:"Примеры, разборы и пояснения для углубления темы. Изучаются по желанию. Связь только с дополнительными материалами не включает цель в индекс знаний.",
  reference:"Чек-листы, шпаргалки и справочные материалы для быстрого обращения в работе. Не обязательны для прохождения и сами по себе не включают цель в индекс знаний.",
};
const materialIcons = {
  open:'<circle cx="12" cy="12" r="3"/><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/>',
  remove:'<path d="M3 6h18M9 6V4h6v2m4 0-1 14H6L5 6m5 4v6m4-6v6"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
};
const materialIcon = name => `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${materialIcons[name]}</svg>`;

function contrastOnWhite(color) {
  const [red,green,blue] = [1,3,5].map(index=>{
    const channel = parseInt(color.slice(index,index+2),16)/255;
    return channel<=.04045 ? channel/12.92 : ((channel+.055)/1.055)**2.4;
  });
  return 1.05/(.2126*red+.7152*green+.0722*blue+.05);
}
function youtubeEmbedUrl(url) {
  const path = url.pathname.split("/").filter(Boolean);
  const host = url.hostname.replace(/^www\./,"");
  const id = host==="youtu.be" ? path[0] :
    ["youtube.com","m.youtube.com","youtube-nocookie.com"].includes(host) ?
      (path[0]==="watch" ? url.searchParams.get("v") : ["shorts","live","embed"].includes(path[0]) ? path[1] : null) : null;
  return /^[\w-]{11}$/.test(id ?? "") ? `https://www.youtube-nocookie.com/embed/${id}` : null;
}

function materialLink(value) {
  const text = value.trim();
  if (!text.startsWith("<")) return text;
  const invalid = () => new Error("Вставьте HTTPS-ссылку или код встраивания видео YouTube.");
  const template = document.createElement("template");
  template.innerHTML = text;
  const frame = template.content.firstElementChild;
  if (template.content.children.length!==1 || frame.tagName!=="IFRAME") throw invalid();
  let url;
  try { url = new URL(frame.getAttribute("src")); } catch { throw invalid(); }
  const embed = url.protocol==="https:" && !url.username && !url.password && youtubeEmbedUrl(url);
  if (!embed) throw invalid();
  return `https://www.youtube.com/watch?v=${embed.split("/").at(-1)}`;
}
const percentage = value => value==null ? "—" : `${value.toLocaleString("ru-RU")}%`;
const hasUnsavedCell = () => Boolean(document.querySelector("[data-learning-cells][data-editor-dirty]:not([hidden])")?.getClientRects().length);
export const confirmLearningCellLeave = () => !hasUnsavedCell() || window.confirm("Закрыть несохранённые изменения?");
window.addEventListener("beforeunload",event=>{
  if (!hasUnsavedCell()) return;
  event.preventDefault();
  event.returnValue = "";
});

export function renderLearningCells() {
  return `<section data-learning-cells>
    <div class="card settings-card" data-cell-registry>
    <div class="cell-registry-header">
    <div class="cell-registry-stats" aria-label="Быстрые фильтры">${Object.entries(registryViews).map(([key,label])=>
      `<button type="button" class="small-btn" data-cell-view="${key}" aria-pressed="${key==="all"}"><strong data-cell-count>—</strong>${label}</button>`).join("")}</div>
    <div class="cell-registry-toolbar">
      <button type="button" class="btn" data-cell-new>+ Создать ячейку</button>
      <form class="management-toolbar cell-registry-filters" data-cell-filters>
        <input class="field" type="search" name="q" aria-label="Поиск по названию" placeholder="Название ячейки" maxlength="160">
        <select class="select" name="category" aria-label="Категория"><option value="">Все категории</option></select>
        <select class="select" name="status" aria-label="Статус">
          <option value="all">Все статусы</option><option value="published">Опубликовано</option>
          <option value="drafts">Черновики</option><option value="archived">Архив</option>
        </select>
        <button type="submit" class="small-btn">Найти</button><button type="reset" class="small-btn">Сбросить</button>
      </form>
    </div>
    </div>
    <p data-cell-message role="status">Загружаем каталог…</p><div data-cell-list></div></div>
    <div data-cell-editor></div>
  </section>`;
}

export function attachLearningCells(host,api,escape,onPublishedChange=()=>{}) {
  const list = host.querySelector("[data-cell-list]");
  const editor = host.querySelector("[data-cell-editor]");
  const registry = host.querySelector("[data-cell-registry]");
  const filters = host.querySelector("[data-cell-filters]");
  const message = host.querySelector("[data-cell-message]");
  const catalogActions = host.querySelectorAll("[data-cell-new]");
  let offset = 0, active = null, options, goalEditor, busy = false, dirty = false;
  let view = "all", sort = "title", direction = "asc", listRequest = 0, scrollBeforeEditor = 0, openedFrom = null;
  let activeTab = "passport";
  let cover = null;
  let coverRequest = 0;
  let publishLaunch = false;
  let distributionEditor;
  let pendingGoalImport = null;
  let categoryPicker;
  const markDirty = value => {
    dirty = value;
    host.toggleAttribute("data-editor-dirty",value);
    const indicator = editor.querySelector("[data-cell-unsaved]");
    if (indicator) indicator.hidden = !value;
  };
  const withPath = path => learningCellsPath + path;
  const send = (path,method,body) => api(withPath(path),{method,body:JSON.stringify(body)});
  const versionText = value => value ? `Версия ${value}` : "Черновик без публикации";

  async function run(action, notice = message) {
    if (busy) return;
    busy = true;
    host.setAttribute("aria-busy","true");
    catalogActions.forEach(button=>{ button.disabled = true; });
    notice.textContent = "";
    try { await action(); }
    catch (error) {
      if (error.publicationMaterial && notice.matches("[data-cell-editor-message]")) {
        showMaterialPublicationError(notice.closest("form"),error.message,error.publicationMaterial);
        return;
      }
      const lines = error.message.split("\n");
      if (notice.matches("[data-cell-editor-message]") && lines.some(line=>line.startsWith("Цели и проверка → Цель "))) {
        notice.replaceChildren(...lines.map(line=>{
          const target = /^Цели и проверка → Цель (\d+)(?: → Вопрос (\d+))?/.exec(line);
          const item = document.createElement("div");
          if (target) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "small-btn";
            button.dataset.goalPublicationIssue = target[1];
            button.dataset.questionNumber = target[2] || "";
            button.textContent = line;
            item.append(button);
          } else item.textContent = line;
          return item;
        }));
      } else notice.textContent = error.message;
    }
    finally {
      busy = false;
      host.removeAttribute("aria-busy");
      catalogActions.forEach(button=>{ button.disabled = false; });
    }
  }

  function updateCategoryChoices(categories) {
    const field = filters.elements.category;
    const selected = field.value;
    field.replaceChildren(new Option("Все категории",""),...categories.map(name=>new Option(name,name)));
    field.value = categories.includes(selected) ? selected : "";
  }

  async function load(next = offset) {
    const request = ++listRequest;
    const data = new URLSearchParams(new FormData(filters));
    for (const [key,value] of Object.entries({view,sort,direction,offset:next})) data.set(key,value);
    try {
      const {items,next:after,total,offset:pageStart,counts,categories} = await api(withPath("?" + data));
      if (request!==listRequest || !host.isConnected) return;
      offset = pageStart;
      updateCategoryChoices(categories);
      for (const button of host.querySelectorAll("[data-cell-view]")) {
        button.querySelector("[data-cell-count]").textContent = counts[button.dataset.cellView];
        button.setAttribute("aria-pressed",String(button.dataset.cellView===view));
      }
      list.innerHTML = `<div class="table-wrap"><table class="data-table cell-registry-table">
        <thead><tr>${Object.entries(registryColumns).map(([key,label])=>
          `<th scope="col" ${sort===key ? `aria-sort="${direction==="asc" ? "ascending" : "descending"}"` : ""}>
          <button type="button" data-cell-sort="${key}">${label}${sort===key ? direction==="asc" ? " ↑" : " ↓" : ""}</button></th>`).join("")}
          <th scope="col">Охват</th><th scope="col">KI</th><th scope="col">Действия</th></tr></thead>
        <tbody>${items.map(item=>`<tr><td><button type="button" class="cell-registry-name" data-cell-open="${escape(item.id)}">${escape(item.title || "Без названия")}</button>
          <small>${escape(item.id)}</small></td>
          <td>${escape(item.category || "—")}</td><td>${item.materials}</td><td>${item.questions}</td>
          <td><span class="status ${item.status==="published" ? "ok" : ""}">${{archived:"Архив",drafts:"Черновик",published:"Опубликовано"}[item.status]}</span>
            <small>${item.currentVersion ? versionText(item.trainingVersion ?? item.currentVersion) : "Без публикации"}${item.draftVersion && item.currentVersion ? " · Есть черновик" : ""}</small>
            ${item.needsReview ? '<small>На пересмотр</small>' : ""}${item.missingMaterial ? '<small>Материал недоступен</small>' : ""}
            ${item.errorPercent!=null ? `<small>Ошибки в проверках · ${percentage(item.errorPercent)}</small>` : ""}</td>
          <td>${percentage(item.metrics?.coverage.value)}</td><td>${percentage(item.metrics?.knowledge.value)}</td>
          <td><div class="cell-row-actions">
            <button type="button" class="small-btn" data-cell-open="${escape(item.id)}">${item.archivedAt ? "Открыть" : "Редактировать"}</button>
            ${item.archivedAt ? "" : `<button type="button" class="small-btn" data-cell-registry-archive="${escape(item.id)}">В архив</button>`}
          </div></td></tr>`).join("") || '<tr><td colspan="8">Ячейки не найдены.</td></tr>'}</tbody></table></div>
        <div class="library-actions">
          ${offset ? `<button type="button" class="small-btn" data-cell-page="${Math.max(0,offset-40)}">Назад</button>` : ""}
          <small>${items.length ? `${offset+1}–${offset+items.length} из ${total}` : "0 ячеек"}</small>
          ${after!=null ? `<button type="button" class="small-btn" data-cell-page="${after}">Дальше</button>` : ""}
        </div>`;
      message.textContent = "";
    } catch (error) {
      if (request===listRequest) message.textContent = error.message;
    }
  }

  function showEditor() {
    if (!registry.hidden) {
      scrollBeforeEditor = window.scrollY;
      openedFrom = document.activeElement;
      registry.hidden = true;
      editor.scrollIntoView({block:"start",behavior:"instant"});
    }
  }

  function openTab(key, fromNavigation = false) {
    const form = editor.querySelector("[data-cell-form]");
    if (fromNavigation && key!==activeTab) {
      const header = form.querySelector(".cell-editor-header");
      const style = getComputedStyle(header);
      const formTop = form.getBoundingClientRect().top;
      const stickyTop = parseFloat(style.top);
      if (style.position==="sticky" && formTop<stickyTop) {
        window.scrollBy({top:formTop-stickyTop,behavior:"instant"});
      }
      // A shorter panel must keep enough page height for the tab bar to stay in view.
      editor.style.setProperty("--cell-panel-screen-start",`${editor.getBoundingClientRect().top}px`);
    }
    for (const button of form.querySelectorAll("[data-cell-tab]")) {
      const selected = button.dataset.cellTab===key;
      button.setAttribute("aria-selected",String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    for (const panel of form.querySelectorAll("[data-cell-panel]")) panel.hidden = panel.dataset.cellPanel!==key;
    activeTab = key;
    if (key==="distribution") distributionEditor?.wake();
  }

  function materialRow(source,readOnly=false) {
    const option = options.materials.find(item=>item.id===source.itemId && item.version===source.version);
    const item = option ?? source;
    const issue = source.issue ?? (!option && "version");
    const format = item.kind==="link" ? "Внешняя ссылка" : item.mediaType?.startsWith("video/") ? "Видео"
      : item.mediaType==="application/pdf" ? "PDF" : item.mediaType?.endsWith("presentation") || item.mediaType?.includes("presentationml")
        ? "Презентация" : item.mediaType==="text/plain" ? "Текст" : item.mediaType==="application/zip" ? "ZIP" : "Файл";
    const label = escape(item.title);
    return `<li class="cell-material-row" data-cell-material>
      <select name="material" hidden aria-hidden="true"><option value="${escape(source.itemId)}:${source.version}">${label}</option></select>
      <div class="cell-material-actions">
        ${issue ? "" : `<button type="button" class="small-btn" data-cell-open-material="${escape(source.itemId)}:${source.version}"
          title="Предпросмотр" aria-label="Предпросмотр: ${label}">${materialIcon("open")}</button>`}
        ${readOnly ? "" : `<button type="button" class="small-btn" data-cell-remove-material title="Убрать из ячейки"
          aria-label="Убрать из ячейки: ${label}">${materialIcon("remove")}</button>`}
      </div>
      <div class="cell-material-name"><strong>${label}</strong><small>${format}${item.sizeBytes ? ` · ${Math.ceil(item.sizeBytes/1024)} КБ` : ""}</small>
        ${issue ? `<small class="status warn">${issue==="file" ? "Файл недоступен или изменился его размер" : "Версия недоступна для публикации"}</small>` : ""}
      </div>
    </li>`;
  }

  function renderEditor(cell) {
    showEditor();
    editor.style.removeProperty("--cell-panel-screen-start");
    active = cell;
    markDirty(false);
    pendingGoalImport = null;
    const version = cell?.selected || cell?.draft || cell?.published || {};
    const readOnly = Boolean(cell?.archivedAt || cell?.selected);
    const publishedVersion = cell?.selected || cell?.published;
    cover = version.cover || null;
    const goals = version.workspaceGoals || [];
    const value = name => escape(version[name] || "");
    const legacyScope = [options.units.find(unit=>unit.id===version.org_unit_id)?.name,...(version.positions ?? [])].filter(Boolean).join(" · ");
    const history = cell?.history?.length ? `<details open><summary>История публикаций</summary><ul class="service-items">
      ${cell.history.map(item=>`<li><div><strong>Версия ${item.trainingVersion ?? item.version} · ${escape(item.title)}</strong>
      <small>Редакция ${item.version} · ${escape(item.publishedAt.slice(0,10))} ${escape(item.changeNote)}</small></div>
      <button class="small-btn" type="button" data-cell-version="${item.version}">Посмотреть версию</button></li>`).join("")}
      </ul></details>` : "";
    editor.innerHTML = `<section class="card settings-card">
      <form data-cell-form>
      <div class="cell-editor-header">
        <div class="cell-editor-topline">
          <div class="cell-editor-heading">
            <h3 tabindex="-1">${cell ? escape(version.title || "Без названия") : "Новая обучающая ячейка"}</h3>
            <p class="cell-editor-meta">${cell ? `${cell.selected ? `Версия ${version.training_version ?? version.version} · Редакция ${version.version}` : cell.archivedAt ? "В архиве" :
              cell.draft ? "Черновик" : versionText(version.training_version ?? version.version)} · ID ${escape(cell.id)}
              ${cell.draft && cell.published ? `· Опубликована версия ${cell.published.training_version ?? cell.published.version}` : ""}` : `Новый черновик · ID ${escape(options.newCellId)}`}
              <span data-cell-unsaved hidden> · Есть несохранённые изменения</span>
            </p>
          </div>
          <div class="cell-editor-actions">
            ${readOnly ? "" : '<button type="submit" class="btn">Сохранить</button>'}
            <button type="button" class="small-btn" data-cell-preview aria-label="Предпросмотр ячейки">Предпросмотр</button>
            ${cell?.draft && !readOnly ? '<button type="button" class="small-btn" data-cell-action="publish" aria-label="Опубликовать черновик">Опубликовать</button>' : ""}
            <button type="button" class="small-btn" data-cell-close>К реестру</button>
          </div>
        </div>
        <p role="status" data-cell-editor-message tabindex="-1"></p>
        <div class="cell-workspace-tabs" role="tablist" aria-label="Разделы обучающей ячейки">
          ${Object.entries(tabs).map(([key,label])=>`<button type="button" data-cell-tab="${key}" id="cell-tab-${key}"
            role="tab" aria-controls="cell-panel-${key}" aria-selected="false" tabindex="-1"><span>${label}</span></button>`).join("")}
        </div>
        </div>
        <div role="tabpanel" id="cell-panel-passport" aria-labelledby="cell-tab-passport" data-cell-panel="passport">
        <div class="cell-stage-card">
        <fieldset class="form-grid" ${readOnly ? "disabled" : ""}>
          <legend>Основная информация</legend>
          <div class="cell-cover-field">
            <div class="cell-cover-preview" data-cell-cover-frame ${cover ? "" : "hidden"}>
              <img data-cell-cover-preview alt="Обложка ячейки" ${cover ? `src="${escape(cover)}"` : ""}>
              ${readOnly ? "" : `<button type="button" class="small-btn cell-cover-remove" data-cell-cover-remove
                aria-label="Удалить обложку" title="Удалить обложку">
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M3 6h18M9 6V4h6v2m4 0-1 14H6L5 6m5 4v6m4-6v6"/>
                </svg></button>`}
            </div>
            ${readOnly ? "" : `<label class="form-field"><span>Обложка JPG, PNG или WebP</span>
              <input class="field" type="file" data-cell-cover accept="image/jpeg,image/png,image/webp" aria-describedby="cell-cover-message"></label>
              <p class="cell-cover-error" id="cell-cover-message" role="alert"></p>`}
          </div>
          <div><label class="form-field"><span>Название</span><input class="field" name="title" maxlength="160"
            aria-describedby="cell-title-message" value="${value("title")}"></label>
            <p class="cell-publish-field-error" id="cell-title-message" role="alert"></p></div>
          <div><div class="cell-category-field"><div class="form-field">
            <label for="cell-category-input">Категория</label>
            <div class="cell-category-picker" data-cell-category-picker>
              <input id="cell-category-input" class="field" name="category" maxlength="100" autocomplete="off" aria-describedby="cell-category-message"
                ${readOnly ? "readonly" : 'role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="cell-category-options"'}
                value="${value("category")}">
              ${readOnly ? "" : `<button type="button" data-category-toggle aria-label="Показать категории" aria-expanded="false"
                aria-controls="cell-category-options">${portalIcon("chevron")}</button>
              <ul id="cell-category-options" role="listbox" aria-label="Категории" hidden></ul>`}
            </div>
            </div>
            ${readOnly ? "" : `${categoryButton(null,true)}<button class="icon-btn" type="button" data-cell-manage-categories aria-haspopup="dialog"
              title="Управление категориями" aria-label="Управление категориями">${portalIcon("admin")}</button>`}</div>
            <p class="cell-publish-field-error" id="cell-category-message" role="alert"></p></div>
          <label class="form-field"><span>Подгруппа</span><input class="field" name="subgroup" maxlength="100" list="cell-subgroups" value="${value("subgroup")}"></label>
          <datalist id="cell-subgroups">${options.subgroups.map(name=>`<option value="${escape(name)}"></option>`).join("")}</datalist>
          <label class="form-field"><span>Теги через запятую</span><input class="field" name="tags" maxlength="492" value="${escape(version.tags?.join(", ") || "")}"></label>
          <label class="form-field"><span>Описание</span><textarea class="field" name="description" maxlength="3000" rows="3">${value("description")}</textarea></label>
          <label class="form-field"><span>Период актуальности, месяцев</span><input class="field" type="number" name="reviewMonths" min="1" max="120" value="${version.review_months ?? 12}" required></label>
          <p class="hint">Следующий пересмотр: ${value("review_due_on") || "После публикации"}</p>
          ${cell?.published && !cell.draft && !readOnly ? '<div><button type="button" class="small-btn" data-cell-action="review">Подтвердить актуальность</button></div>' : ""}
          ${cell ? `<p class="hint">Создана ${escape(cell.createdAt?.slice(0,10) || "—")} · Автор ${escape(cell.author || "—")}<br>Последнее изменение ${escape(version.updated_at?.slice(0,10) || "—")} · ${escape(version.editorName || "—")}</p>` : ""}
        </fieldset></div>
        <div class="cell-stage-card">
        <fieldset class="form-grid" ${readOnly ? "disabled" : ""}><legend>Параметры обучения</legend>
          <label class="form-field"><span>Значимость</span><select class="select" name="importance"><option value="ordinary">Обычная</option>
            <option value="critical" ${version.importance==="critical" ? "selected" : ""}>Критически важная</option></select></label>
          <label class="form-field"><span>Время изучения, минут</span><input class="field" type="number" name="estimatedMinutes" min="1" max="480" value="${version.estimated_minutes || 15}" required></label>
          <label class="form-field"><span>Интервал полного повторения</span><select class="select" name="repeatWeeks">
            <option value="16">16 недель</option><option value="12" ${version.repeat_weeks===12 ? "selected" : ""}>12 недель</option></select></label>
        </fieldset></div></div>
        <div role="tabpanel" id="cell-panel-distribution" aria-labelledby="cell-tab-distribution" data-cell-panel="distribution">
          ${distributionMarkup({legacy:Boolean(cell && !version.distribution),legacyCombined:version.legacyCombined,legacyScope,locked:readOnly,escape})}
        </div>
        <div role="tabpanel" id="cell-panel-material" aria-labelledby="cell-tab-material" data-cell-panel="material">
        ${Object.entries(materialGroups).map(([key,label])=>`<div class="cell-stage-card">
        <fieldset data-cell-purpose="${key}" tabindex="-1" ${readOnly ? "disabled" : ""}>
          <legend><span class="cell-material-heading">${label}
            <span class="cell-material-help"><span tabindex="0" aria-label="О разделе «${label}»"
              aria-describedby="cell-material-help-${key}">${materialIcon("info")}</span>
              <span id="cell-material-help-${key}" role="tooltip">${materialHints[key]}</span></span></span></legend>
          <p class="cell-publish-field-error" id="cell-material-error-${key}" role="alert" data-material-publication-error></p>
          <ol class="cell-material-list" data-cell-materials>${(version.materials || []).filter(item=>item.purpose===key).map(item=>materialRow(item,readOnly)).join("")}</ol>
          ${readOnly ? "" : `<div class="library-actions">
            <button type="button" class="small-btn" data-workspace-upload>Добавить материал</button>
          </div>`}
        </fieldset></div>`).join("")}
        <div class="cell-stage-card">
        <fieldset ${readOnly ? "disabled" : ""}><legend>Параметры запуска</legend>
          <label><input type="checkbox" name="novelty" ${(readOnly || cell?.draft) && version.novelty ? "checked" : ""}> Новинка</label>
          <p class="hint">«Новинка» добавляет тему в очередь еженедельного обучения после публикации.</p>
          <label><input type="checkbox" name="urgentLaunch" ${(readOnly || cell?.draft) && version.urgent_launch ? "checked" : ""}> Срочно</label>
          <p class="hint">После публикации сотрудники из аудитории назначения сразу получат ячейку в «Моём обучении».</p>
        </fieldset></div>
        </div>
        <div role="tabpanel" id="cell-panel-goals" aria-labelledby="cell-tab-goals" data-cell-panel="goals">${goalEditor.render(readOnly)}</div>
        <div role="tabpanel" id="cell-panel-versions" aria-labelledby="cell-tab-versions" data-cell-panel="versions">
          <label class="form-field"><span>Описание изменений</span><input class="field" name="changeNote" maxlength="500" value="${value("change_note")}" ${readOnly ? "disabled" : ""}></label>
          ${history || "<p>История появится после публикации первой версии.</p>"}
          ${publishedVersion?.materials.length ? `<details><summary>Ознакомление с материалами редакции ${publishedVersion.version}</summary>
            <ul class="service-items">${publishedVersion.materials.map(item=>`<li><span>${escape(item.title)}</span>
              <button type="button" class="small-btn" data-cell-review-item="${escape(item.itemId)}" data-item-version="${item.version}">Подтверждения</button></li>`).join("")}</ul>
            <div aria-live="polite" data-cell-review-results></div></details>` : ""}
        </div>
        <div role="tabpanel" id="cell-panel-analytics" aria-labelledby="cell-tab-analytics" data-cell-panel="analytics">
          ${cell?.metrics ? `<p>Охват <strong>${percentage(cell.metrics.coverage.value)}</strong></p>
            <p>${cell.metrics.coverage.studied} из ${cell.metrics.coverage.total} сотрудников, которым доступны основные материалы.</p>
            <p>Индекс знаний <strong>${percentage(cell.metrics.knowledge.value)}</strong></p>
            <p>Применимых учебных целей с учётом аудитории · ${cell.metrics.knowledge.total}</p>`
            : "<p>Показатели доступны для действующей опубликованной версии.</p>"}
        </div>
        <div class="library-actions">
          ${cell?.selected ? '<button type="button" class="small-btn" data-cell-current>Вернуться к ячейке</button>' : ""}
          ${cell?.archivedAt && !cell.selected ? `<button type="button" class="small-btn" data-cell-action="restore">Восстановить</button>
            <button type="button" class="small-btn" data-cell-action="delete">Удалить окончательно</button>` : ""}
        </div>
      </form>
      ${readOnly ? "" : `<dialog class="shop-dialog cell-category-dialog" data-cell-category-dialog aria-labelledby="cell-category-heading">
        <div class="shop-dialog-head"><h4 id="cell-category-heading">Категории</h4>
          <button class="icon-btn" type="button" data-goal-dialog-close aria-label="Закрыть" title="Закрыть">${portalIcon("close")}</button></div>
        <div data-cell-category-directory>
          <button class="small-btn" type="button" data-cell-add-category disabled>Добавить категорию</button>
          <ul class="service-items" data-cell-category-list></ul>
        </div>
        <form data-cell-category-form hidden>
          <label class="form-field"><span>Название категории</span><input class="field" name="name" maxlength="100" required></label>
          <fieldset class="cell-category-colors" aria-describedby="cell-category-color-help">
            <legend>Цвет категории</legend>
            <div class="cell-category-palette" role="group" aria-label="Готовая палитра">
              ${Object.entries(categoryPalette).map(([label,color])=>
                `<button type="button" data-category-swatch="${color}" style="--category-swatch:${color}" aria-pressed="false"
                  aria-label="${label} ${color}" title="${label} ${color}">${portalIcon("check")}</button>`).join("")}
            </div>
            <div class="cell-category-color-fields">
              <label class="form-field"><span>Произвольный цвет</span><input type="color" name="picker" value="${defaultCategoryColor}"></label>
              <label class="form-field"><span>HEX-код</span><input class="field" name="color" value="${defaultCategoryColor}"
                maxlength="7" spellcheck="false" required aria-describedby="cell-category-color-warning"></label>
              <span class="cell-category-preview" role="img" aria-label="Предпросмотр иконки книги">${portalIcon("library")}</span>
            </div>
            <p class="hint" id="cell-category-color-warning" role="status"></p>
          </fieldset>
          <p class="hint" id="cell-category-color-help">Изменение цвета применяется ко всем обучающим ячейкам данной категории.</p>
          <div class="library-actions">
            <button class="btn" type="submit">Сохранить категорию</button>
            <button class="small-btn" type="button" data-cell-category-back>Отмена</button>
          </div>
        </form>
        <p class="hint" role="status" data-cell-category-status></p>
      </dialog>`}
      <dialog class="shop-dialog goal-import-dialog" data-goal-import-dialog aria-labelledby="goal-import-heading">
        <h4 id="goal-import-heading">Импорт учебных целей и вопросов</h4>
        <details><summary>ID материалов этой ячейки</summary><ul data-goal-import-materials></ul></details>
        <label class="form-field"><span>Файл JSON</span><input class="field" type="file" accept=".json,application/json" data-goal-import-file></label>
        <p role="status" data-goal-import-status></p><div data-goal-import-results></div>
        <div class="library-actions"><button type="button" class="small-btn" data-goal-import-preview>Сравнить</button>
          <button type="button" class="btn" data-goal-import-apply disabled>Добавить в черновик</button>
          <button type="button" class="small-btn" data-goal-dialog-close>Закрыть</button></div>
      </dialog>
      <dialog class="shop-dialog goal-import-dialog" data-case-import-dialog aria-labelledby="case-import-heading">
        <h4 id="case-import-heading">Импорт связей с практическими кейсами</h4>
        <p>Файл связывает сохранённые цели с опубликованными редакциями кейсов.</p>
        <details><summary>Формат JSON и идентификаторы</summary>
          <p><code>{"formatVersion":1,"links":[{"goalId":"…","taskId":"…","revision":1}]}</code></p>
          <ul data-case-import-goals></ul><ul data-case-import-options></ul>
        </details>
        <label class="form-field"><span>Файл JSON</span><input class="field" type="file" accept=".json,application/json" data-case-import-file></label>
        <p role="status" data-case-import-status></p>
        <div class="library-actions"><button type="button" class="btn" data-case-import-apply>Добавить в черновик</button>
          <button type="button" class="small-btn" data-goal-dialog-close>Закрыть</button></div>
      </dialog>
      <dialog class="shop-dialog" data-goal-warning-dialog aria-labelledby="goal-warning-heading">
        <h4 id="goal-warning-heading">Предупреждения при публикации</h4><ul data-goal-warnings></ul>
        <div class="library-actions"><button type="button" class="btn" data-goal-publish-confirm>Опубликовать</button>
          <button type="button" class="small-btn" data-goal-dialog-close>К редактированию</button></div>
      </dialog>
      <dialog class="shop-dialog" data-cell-preview-dialog aria-label="Предпросмотр ячейки"></dialog>
      <dialog class="shop-dialog cell-file-preview" data-cell-file-preview aria-labelledby="cell-file-preview-title">
        <div class="shop-dialog-head"><h4 id="cell-file-preview-title"></h4>
          <button class="small-btn" type="button" data-goal-dialog-close autofocus>Закрыть</button></div>
        <div data-cell-file-content></div>
      </dialog>
      <dialog class="shop-dialog" data-cell-publish-dialog aria-labelledby="cell-publish-title" aria-describedby="cell-publish-hint">
        <h4 id="cell-publish-title">Публикация ячейки</h4>
        ${cell?.draft?.urgent_launch ? '<p id="cell-publish-hint">Сотрудники из аудитории назначения получат ячейку сразу после публикации.</p>' :
        cell?.published ? `<p id="cell-publish-hint">Отметьте, если сотрудникам нужно заново изучить тему. Например, изменился регламент, порядок работы или требования к знаниям.</p>
        <label class="cell-publish-option">
          <span class="cell-publish-check">
            <input type="checkbox" data-cell-publish-launch aria-describedby="cell-publish-hint cell-publish-effect" ${cell?.draft?.launch_requested ? "checked" : ""}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="m4.5 12 5 5L20 6.5"/>
            </svg>
          </span>
          <span>Обновить версию ячейки</span>
        </label>
        <p class="hint" id="cell-publish-effect">Новая версия попадёт в очередь еженедельного обучения. Опечатки, оформление и уточнения без изменения смысла можно опубликовать с текущим номером версии.</p>
        ${cell.draft?.novelty ? '<p class="hint">Отметка «Новинка» добавляет тему в очередь без повышения версии.</p>' : ""}`
        : '<p id="cell-publish-hint">После публикации ячейка получит версию 1 и автоматически попадёт в очередь еженедельного обучения.</p>'}
        <div class="library-actions"><button type="button" class="btn" data-cell-publish-submit>Опубликовать</button>
          <button type="button" class="small-btn" data-goal-dialog-close>Отмена</button></div>
      </dialog>
      ${readOnly ? "" : `<dialog class="shop-dialog" data-cell-upload-dialog aria-labelledby="workspace-upload-label">
        <h4 id="workspace-upload-label">Добавить материал</h4>
        <form data-cell-upload-form>
          <label class="form-field"><span>Источник</span><select class="select" name="source">
            <option value="files">Файлы</option><option value="link">Внешняя ссылка</option>
          </select></label>
          <label class="form-field" data-cell-upload-files><span>Файлы</span><input class="field" type="file" multiple name="files"></label>
          <label class="form-field" data-cell-video-profile hidden><span>Профиль видео</span>
            <select class="select" name="videoProfile" disabled>
              <option value="auto">Обычное видео</option>
              <option value="detail">Запись экрана и мелкий текст</option>
            </select>
            <small class="hint">Портал подготовит компактную копию после загрузки.</small>
          </label>
          <label class="form-field" data-cell-upload-url><span>Ссылка или код YouTube</span>
            <textarea class="field" rows="2" name="url" maxlength="4096" placeholder="https:// или код встраивания"></textarea></label>
          <label class="form-field"><span>Название (необязательно)</span><input class="field" name="title" maxlength="160"></label>
          <p role="status" data-cell-upload-status></p>
          <div class="library-actions"><button class="btn" type="submit">Добавить</button><button class="small-btn" type="button" data-cell-upload-cancel>Закрыть</button></div>
        </form>
      </dialog>`}
    </section>`;
    const form = editor.querySelector("form");
    categoryPicker = readOnly ? null : attachCellCategoryPicker(form.querySelector("[data-cell-category-picker]"),escape,field=>{
      if (field.hasAttribute("aria-invalid")) publishFieldMessage(field,"");
      paintPassportCategory();
      markDirty(true);
    });
    categoryPicker?.update(options.categoryDirectory);
    paintPassportCategory();
    const header = form.querySelector(".cell-editor-header");
    const observer = new ResizeObserver(entries=>{
      if (!header.isConnected) {
        observer.disconnect();
        return;
      }
      form.style.setProperty("--cell-editor-header-size",`${entries[0].borderBoxSize[0].blockSize}px`);
    });
    observer.observe(header);
    goalEditor.mount(form,goals);
    distributionEditor = attachDistribution(form.querySelector("[data-cell-distribution]"),{
      version:cell ? version : null,locked:readOnly,send,escape,modified:()=>markDirty(true),
    });
    openTab(activeTab);
    if (matchMedia("(max-width: 767px)").matches) editor.scrollIntoView({block:"start",behavior:"instant"});
    editor.querySelector("h3").focus({preventScroll:true});
  }

  async function open(id,version) {
    options = await api(withPath("/options"));
    goalEditor = learningGoalEditor(options,escape);
    const suffix = version ? `?version=${version}` : "";
    renderEditor(id ? await api(withPath("/"+encodeURIComponent(id)+suffix)) : null);
  }

  const categoryIndicatorLabel = name=>`Изменить цвет категории «${name}»`;

  function categoryButton(entry,passport=false) {
    const color = categoryColor(entry?.color) ?? defaultCategoryColor;
    const label = entry ? categoryIndicatorLabel(entry.name) : "Изменить цвет категории";
    return `<button type="button" class="icon-btn cell-category-color-button" style="--category-swatch:${color}"
      ${passport ? "data-cell-passport-category" : `data-cell-edit-category="${escape(entry.name)}" data-category-color="${color}"`}
      ${entry ? "" : "disabled"} title="${escape(entry ? `${label} · ${color}` : label)}" aria-label="${escape(label)}"
      aria-haspopup="dialog"><span></span></button>`;
  }

  function passportCategory() {
    const field = editor.querySelector("[data-cell-form] [name=category]");
    return field && options.categoryDirectory.find(entry=>categoryKey(entry.name)===categoryKey(field.value));
  }

  function paintPassportCategory() {
    const button = editor.querySelector("[data-cell-passport-category]");
    if (!button) return;
    const entry = passportCategory();
    const color = categoryColor(entry?.color) ?? defaultCategoryColor;
    button.disabled = !entry;
    button.style.setProperty("--category-swatch",color);
    const label = entry ? categoryIndicatorLabel(entry.name) : "Изменить цвет категории";
    button.title = entry ? `${label} · ${color}` : label;
    button.setAttribute("aria-label",label);
  }

  function showCategoryDirectory(dialog,categories) {
    dialog.querySelector("[data-cell-add-category]").disabled = false;
    dialog.querySelector("[data-cell-category-list]").innerHTML = categories.map(entry=>`<li>
      <span>${escape(entry.name)}</span>${categoryButton(entry)}<div class="cell-category-actions">
        ${entry.inUse ? '<small class="hint">Используется</small>' :
        `<button type="button" class="icon-btn" data-cell-delete-category="${escape(entry.name)}" title="Удалить категорию"
          aria-label="Удалить категорию «${escape(entry.name)}»">${materialIcon("remove")}</button>`}</div></li>`).join("") || '<li>Категорий пока нет.</li>';
  }

  function syncCategoryDirectory(dialog,categories) {
    options.categoryDirectory = categories;
    updateCategoryChoices(categories.map(entry=>entry.name));
    categoryPicker?.update(categories);
    paintPassportCategory();
    showCategoryDirectory(dialog,categories);
  }

  function updateCategoryColor(form) {
    const {color:field,picker} = form.elements;
    const color = categoryColor(field.value);
    const error = color ? "" : "Введите HEX-код в формате #5F051F.";
    field.setCustomValidity(error);
    if (error) field.setAttribute("aria-invalid","true");
    else field.removeAttribute("aria-invalid");
    if (color) picker.value = color.toLowerCase();
    form.querySelector(".cell-category-preview").style.color = color ?? picker.value;
    for (const swatch of form.querySelectorAll("[data-category-swatch]")) {
      swatch.setAttribute("aria-pressed",String(swatch.dataset.categorySwatch===color));
    }
    form.querySelector("#cell-category-color-warning").textContent = error ||
      (contrastOnWhite(color)<3 ? "Низкий контраст на белом фоне. Иконку может быть трудно заметить." : "");
  }

  function openCategoryForm(dialog,name="",color=defaultCategoryColor) {
    const form = dialog.querySelector("[data-cell-category-form]");
    form.elements.name.value = name;
    form.elements.name.readOnly = Boolean(name);
    form.elements.color.value = color;
    form.querySelector("fieldset").hidden = !name;
    form.querySelector("fieldset").disabled = !name;
    form.querySelector("#cell-category-color-help").hidden = !name;
    updateCategoryColor(form);
    dialog.querySelector("[data-cell-category-directory]").hidden = true;
    dialog.querySelector("[data-cell-category-status]").textContent = "";
    form.hidden = false;
    (name ? form.querySelector("[aria-pressed=true]") ?? form.elements.color : form.elements.name).focus();
  }

  function closeCategoryForm(dialog,name="") {
    dialog.querySelector("[data-cell-category-form]").hidden = true;
    dialog.querySelector("[data-cell-category-directory]").hidden = false;
    const edit = name && Array.from(dialog.querySelectorAll("[data-cell-edit-category]"))
      .find(button=>categoryKey(button.dataset.cellEditCategory)===categoryKey(name));
    if (dialog.open) (edit || dialog.querySelector("[data-cell-add-category]")).focus({preventScroll:true});
  }

  async function saveCategory(form) {
    const dialog = form.closest("dialog");
    const name = form.elements.name.value;
    const editing = form.elements.name.readOnly;
    const {categories} = await send("/categories",editing ? "PUT" : "POST",
      editing ? {name,color:form.elements.color.value} : {name});
    syncCategoryDirectory(dialog,categories);
    if (dialog.dataset.entry==="passport") { dialog.close(); return; }
    closeCategoryForm(dialog,name);
    dialog.querySelector("[data-cell-category-status]").textContent = "Категория сохранена.";
  }

  async function deleteCategory(dialog,name) {
    const {categories} = await api(withPath("/categories?"+new URLSearchParams({name})),{method:"DELETE"});
    const input = editor.querySelector('[name="category"]');
    if (categoryKey(input.value)===categoryKey(name)) {
      categoryPicker?.clear();
      markDirty(true);
    }
    const selected = filters.elements.category.value;
    syncCategoryDirectory(dialog,categories);
    if (dialog.open) dialog.querySelector("[data-goal-dialog-close]").focus({preventScroll:true});
    dialog.querySelector("[data-cell-category-status]").textContent = `Категория «${name}» удалена.`;
    if (selected && !filters.elements.category.value) await load(0);
  }

  function describeDraft(form) {
    const data = new FormData(form);
    const version = active?.draft || active?.published;
    return {
      id:active ? undefined : options.newCellId,version:version?.version ?? null, revision:active?.draft?.revision ?? 0,
      title:data.get("title"), category:data.get("category"), description:data.get("description"),
      subgroup:data.get("subgroup"),tags:data.get("tags").split(",").map(tag=>tag.trim()).filter(Boolean),
      positions:version?.positions ?? [], orgUnitId:version?.org_unit_id ?? null,distribution:distributionEditor.read(),
      importance:data.get("importance"), estimatedMinutes:Number(data.get("estimatedMinutes")), repeatWeeks:Number(data.get("repeatWeeks")),
      reviewedOn:version?.reviewed_on, reviewDueOn:version?.review_due_on, reviewMonths:Number(data.get("reviewMonths")),
      cover, changeNote:data.get("changeNote"),
      novelty:data.has("novelty"), launchRequested:false, urgentLaunch:data.has("urgentLaunch"),
      workspaceGoals:goalEditor.read(form),
      materials:[...form.querySelectorAll("[data-cell-material]")].map(row=>{
        const selection = row.querySelector("select").value, colon = selection.lastIndexOf(":");
        return {itemId:selection.slice(0,colon),version:Number(selection.slice(colon+1)),purpose:row.closest("[data-cell-purpose]").dataset.cellPurpose};
      }),
    };
  }

  function openUpload(button) {
    const dialog = editor.querySelector("[data-cell-upload-dialog]");
    const form = dialog.querySelector("form");
    form.reset();
    dialog.dataset.purpose = button.closest("[data-cell-purpose]").dataset.cellPurpose;
    dialog.querySelector("h4").textContent = `Добавить материал · ${materialGroups[dialog.dataset.purpose]}`;
    updateMaterialSource(form);
    dialog.showModal();
  }

  function updateMaterialSource(form) {
    const source = form.elements.source.value;
    const sources = {files:"files",url:"link"};
    for (const name of ["files","url"]) {
      const input = form.elements[name];
      if (!input) continue;
      const enabled = source===sources[name];
      input.closest("label").hidden = !enabled;
      input.disabled = !enabled;
      input.required = enabled;
    }
    const videos = source==="files" && Array.from(form.elements.files.files).some(isVideoUpload);
    form.querySelector("[data-cell-video-profile]").hidden = !videos;
    form.elements.videoProfile.disabled = !videos;
    form.querySelector("[data-cell-upload-status]").textContent = "";
  }

  function previewCell() {
    const form = editor.querySelector("[data-cell-form]");
    const dialog = editor.querySelector("[data-cell-preview-dialog]");
    dialog.innerHTML = `<div class="shop-dialog-head"><h3>${escape(form.elements.title.value || "Без названия")}</h3>
        <form method="dialog"><button type="submit" class="small-btn">Закрыть</button></form></div>
      ${cover ? `<img class="library-cell-cover" src="${escape(cover)}" alt="">` : ""}
      <p>${escape(form.elements.description.value)}</p>
      ${Object.entries(materialGroups).map(([key,label])=>{
        const rows = [...form.querySelectorAll(`[data-cell-purpose="${key}"] [name="material"]`)].filter(select=>select.value);
        return rows.length ? `<h4>${label}</h4><ul class="service-items">${rows.map(select=>
          `<li>${escape(select.selectedOptions[0].textContent)}${select.closest("[data-cell-material]").querySelector("[data-cell-open-material]")
            ? ` <button type="button" class="small-btn" data-cell-open-material="${escape(select.value)}">Открыть</button>` : ""}</li>`).join("")}</ul>` : "";
      }).join("")}`;
    dialog.showModal();
  }

  async function previewMaterial(selection) {
    const item = options.materials.find(entry=>`${entry.id}:${entry.version}`===selection);
    if (!item) return;
    const dialog = editor.querySelector("[data-cell-file-preview]");
    const content = dialog.querySelector("[data-cell-file-content]");
    const endpoint = `/api/library/items/${encodeURIComponent(item.id)}/versions/${item.version}`;
    const url = endpoint+"/open?preview=1";
    dialog.querySelector("h4").textContent = item.title;
    content.replaceChildren();
    dialog.showModal();
    const lifetime = new AbortController();
    let objectUrl;
    dialog.addEventListener("close",()=>{
      lifetime.abort();
      content.replaceChildren();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    },{once:true});
    const note = text=>{
      const line = document.createElement("p");
      line.textContent = text;
      content.replaceChildren(line);
      return line;
    };
    const type = item.mediaType || "";
    if (item.kind==="link") {
      let external;
      try { external = new URL(item.externalUrl); } catch {}
      if (external?.protocol!=="https:" || external.username || external.password) {
        note("Ссылка недоступна для предпросмотра.");
        return;
      }
      const frame = document.createElement("iframe");
      frame.title = item.title;
      const embed = youtubeEmbedUrl(external);
      frame.setAttribute("sandbox",embed ? "allow-scripts allow-same-origin allow-presentation" : "allow-scripts");
      frame.referrerPolicy = "strict-origin";
      frame.allow = "fullscreen; picture-in-picture; encrypted-media";
      frame.src = embed ?? external.href;
      const fallback = document.createElement("small");
      fallback.textContent = "Если сайт запрещает встроенный просмотр, ";
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "откройте его в новой вкладке";
      fallback.append(link,".");
      content.append(frame,fallback);
      return;
    }
    if (/^(image\/(png|jpeg|webp)|video\/(mp4|webm)|audio\/(mpeg|wav))$/.test(type)) {
      const media = document.createElement(type.startsWith("image/") ? "img" : type.split("/")[0]);
      if (media instanceof HTMLImageElement) media.alt = item.title;
      else media.controls = true;
      media.addEventListener("error",()=>note("Не удалось открыть или воспроизвести файл."));
      media.src = url;
      content.append(media);
      return;
    }
    const textFile = type==="text/plain" || /\.(csv|tsv|json|md|log)$/i.test(item.title);
    const officeDocument = /^application\/vnd\.openxmlformats-officedocument\.(presentationml\.presentation|wordprocessingml\.document|spreadsheetml\.sheet)$/.test(type);
    if (!textFile && !officeDocument && type!=="application/pdf") {
      note("Встроенный просмотр этого формата пока недоступен.");
      return;
    }
    note("Загружаем предпросмотр…");
    try {
      if (officeDocument) {
        const pagesUrl = endpoint+"/preview-page";
        const {pages} = await api(pagesUrl,{signal:lifetime.signal});
        if (lifetime.signal.aborted) return;
        const image = document.createElement("img");
        const navigation = document.createElement("div");
        navigation.className = "library-actions";
        const previous = document.createElement("button"), next = document.createElement("button"), count = document.createElement("span");
        previous.className = next.className = "small-btn";
        previous.textContent = "Назад";
        next.textContent = "Далее";
        navigation.append(previous,count,next);
        let page = 1;
        const show = ()=>{
          image.alt = `Страница ${page}`;
          image.src = pagesUrl+"?page="+page;
          count.textContent = `${page} из ${pages}`;
          previous.disabled = page===1;
          next.disabled = page===pages;
        };
        image.addEventListener("error",()=>note("Не удалось показать страницу."));
        previous.addEventListener("click",()=>{page--; show();});
        next.addEventListener("click",()=>{page++; show();});
        content.replaceChildren(navigation,image);
        show();
        return;
      }
      const response = await fetch(url,{signal:lifetime.signal,redirect:"error",
        ...(textFile && {headers:{Range:"bytes=0-262143"}})});
      if (!response.ok) throw new Error();
      if (textFile) {
        const text = await response.text();
        if (lifetime.signal.aborted) return;
        const pre = document.createElement("pre");
        pre.textContent = text;
        content.replaceChildren(pre);
        if (item.sizeBytes>262144) content.append("Показано начало файла.");
        return;
      }
      const pdf = await response.blob();
      if (lifetime.signal.aborted) return;
      if (pdf.type!=="application/pdf") throw new Error();
      objectUrl = URL.createObjectURL(pdf);
      const frame = document.createElement("iframe");
      frame.title = item.title;
      frame.src = objectUrl+"#toolbar=0";
      content.replaceChildren(frame);
    } catch {
      if (!lifetime.signal.aborted) note("Не удалось загрузить предпросмотр.");
    }
  }

  async function uploadMaterials(form) {
    const dialog = form.closest("dialog");
    const list = editor.querySelector(`[data-cell-purpose="${dialog.dataset.purpose}"] [data-cell-materials]`);
    const status = form.querySelector("[data-cell-upload-status]");
    const fileInput = form.elements.files;
    const files = Array.from(fileInput.files);
    const source = form.elements.source.value;
    if (editor.querySelectorAll("[data-cell-material]").length + (source==="files" ? files.length : 1) > 30) {
      status.textContent = "В ячейке может быть до 30 материалов.";
      return;
    }
    const path = "/api/library/manage/workspace-materials";
    const title = form.elements.title.value.trim();
    const attach = entry => {
      list.insertAdjacentHTML("beforeend",materialRow({itemId:entry.id,version:entry.version}));
      clearMaterialPublicationError(editor);
      goalEditor.syncMaterials(editor.querySelector("[data-cell-form]"));
      markDirty(true);
    };
    const controls = [...form.querySelectorAll("button"),form.elements.source];
    controls.forEach(button=>{button.disabled=true;});
    try {
      if (source==="link") {
        const entry = await api(path+"?kind=link",{method:"POST",body:JSON.stringify({title,url:materialLink(form.elements.url.value)})});
        options.materials.push({...entry,kind:"link"});
        attach(entry);
      } else {
        for (const [index,file] of files.entries()) {
          status.textContent = `Загружаем ${index+1} из ${files.length}`;
          const params = new URLSearchParams({name:file.name});
          if (files.length===1 && title) params.set("title",title);
          if (isVideoUpload(file)) params.set("videoProfile",form.elements.videoProfile.value);
          const entry = await api(`${path}?${params}`,{method:"POST",body:file,headers:{"Content-Type":"application/octet-stream"}});
          options.materials.push(entry);
          attach(entry);
          const remaining = new DataTransfer();
          files.slice(index+1).forEach(pending=>remaining.items.add(pending));
          fileInput.files = remaining.files;
        }
      }
      dialog.close();
    } finally { controls.forEach(button=>{button.disabled=false;}); }
  }

  const allowLeave = () => !dirty || window.confirm("Закрыть несохранённые изменения?");
  const editorStatus = text => {
    const status = editor.querySelector("[data-cell-editor-message]");
    status.textContent = text;
  };

  function publishFieldMessage(input,text) {
    if (text) input.setAttribute("aria-invalid","true");
    else input.removeAttribute("aria-invalid");
    const messageId = input.getAttribute("aria-describedby");
    input.form.querySelector(`#${messageId}`).textContent = text;
  }

  function validatePublicationPassport(form) {
    if (active.draft?.review_months == null) return true;
    const {title,category} = form.elements;
    const fields = [
      [title,title.value.trim() ? "" : "Введите название ячейки."],
      [category,category.value.trim() ? "" : "Укажите категорию, в которой ячейка появится в библиотеке."],
      [form.querySelector("[data-cell-cover]"),cover ? "" : "Добавьте обложку перед публикацией."],
    ];
    const missing = fields.find(([,text])=>text);
    if (!missing) return true;
    openTab("passport");
    for (const [field,text] of fields) {
      if (text) publishFieldMessage(field,text);
    }
    missing[0].focus();
    return false;
  }

  function clearMaterialPublicationError(container) {
    const group = container.querySelector("[data-cell-purpose][aria-invalid]");
    if (!group) return;
    group.removeAttribute("aria-invalid");
    group.removeAttribute("aria-describedby");
    group.querySelector("[data-material-publication-error]").textContent = "";
  }

  function showMaterialPublicationError(form,text,{itemId,version} = {}) {
    clearMaterialPublicationError(form);
    const material = itemId && [...form.querySelectorAll('select[name="material"]')]
      .find(input=>input.value===`${itemId}:${version}`);
    const group = material?.closest("[data-cell-purpose]") || form.querySelector('[data-cell-purpose="main"]');
    const notice = group.querySelector("[data-material-publication-error]");
    openTab("material");
    group.setAttribute("aria-invalid","true");
    group.setAttribute("aria-describedby",notice.id);
    notice.textContent = text;
    group.focus();
  }

  function updateCover(input,value) {
    const frame = input.form.querySelector("[data-cell-cover-frame]");
    const image = frame.querySelector("img");
    if (value) image.src = value;
    else image.removeAttribute("src");
    frame.hidden = !value;
    cover = value;
    markDirty(true);
  }

  function coverLoading(input,loading) {
    input.toggleAttribute("data-cover-loading",loading);
    input.form.querySelectorAll('button[type="submit"],[data-cell-action="publish"]').forEach(button=>{
      button.disabled = loading;
    });
  }

  function chooseCover(input) {
    const request = ++coverRequest;
    const file = input.files[0];
    const stillCurrent = () => input.isConnected && request===coverRequest;
    publishFieldMessage(input,"");
    coverLoading(input,false);
    if (!file) return;
    const failCover = message=>{
      input.value = "";
      publishFieldMessage(input,message);
    };
    if (!["image/jpeg","image/png","image/webp"].includes(file.type)) {
      failCover("Этот формат не поддерживается. Выберите JPG, PNG или WebP.");
      return;
    }
    if (file.size>265*1024) {
      failCover("Файл больше 265 КБ. Выберите изображение меньшего размера.");
      return;
    }
    coverLoading(input,true);
    const reader = new FileReader();
    reader.addEventListener("load",async()=>{
      if (!stillCurrent()) return;
      const image = new Image();
      image.src = reader.result;
      try {
        await image.decode();
        if (stillCurrent()) updateCover(input,reader.result);
      } catch {
        if (stillCurrent()) failCover("Не удалось открыть изображение. Выберите другой файл.");
      } finally {
        if (stillCurrent()) coverLoading(input,false);
      }
    });
    reader.addEventListener("error",()=>{
      if (!stillCurrent()) return;
      failCover("Не удалось прочитать файл. Выберите его снова.");
      coverLoading(input,false);
    });
    reader.readAsDataURL(file);
  }
  function importResults(dialog, result) {
    const labels = {new:"Новые элементы",exact:"Точные совпадения",possible:"Возможные дубликаты"};
    const summary = question=>`<small>${escape(question.level || "—")} · Варианты: ${question.options.map(escape).join(" / ")}<br>
      Правильный ответ: ${question.answers.map(escape).join(" / ") || "—"}<br>${escape(question.explanation || "Без объяснения")}</small>`;
    dialog.querySelector("[data-goal-import-results]").innerHTML = result.issues.length
      ? `<h5>Ошибки</h5><ul>${result.issues.map(issue=>`<li>${escape(issue)}</li>`).join("")}</ul>`
      : Object.entries(labels).map(([status,label])=>{
        const rows = result.rows.filter(row=>row.status===status);
        return rows.length ? `<details open><summary>${label} · ${rows.length}</summary><ul>${rows.map(row=>`<li>
          <strong>${row.kind==="goal" ? "Цель" : "Вопрос"}</strong> ${escape(row.label)}
          ${row.related.length ? `<small>${row.related.map(escape).join("<br>")}</small>` : ""}
          ${row.comparison.filter(item=>row.status==="possible" || JSON.stringify(item.existing)!==JSON.stringify(item.incoming))
            .map(item=>`<details><summary>Сравнить содержимое</summary><strong>В ячейке</strong>${summary(item.existing)}
              <strong>В файле</strong>${summary(item.incoming)}</details>`).join("")}
          <select class="select" data-import-choice="${row.key}" aria-label="Действие для элемента">
            ${row.options.map(option=>`<option value="${escape(option.value)}" ${option.value===row.chosen ? "selected" : ""}>${escape(option.label)}</option>`).join("")}
          </select></li>`).join("")}</ul></details>` : "";
      }).join("");
    dialog.querySelector("[data-goal-import-apply]").disabled = Boolean(result.issues.length);
  }

  async function previewGoalImport(dialog, apply) {
    const form = editor.querySelector("[data-cell-form]");
    const file = dialog.querySelector("[data-goal-import-file]").files[0];
    const status = dialog.querySelector("[data-goal-import-status]");
    if (!file) throw new Error("Выберите файл JSON.");
    if (file.size>512*1024) throw new Error("Выберите файл JSON размером до 512 КБ.");
    let document;
    try { document = JSON.parse((await file.text()).replace(/^\uFEFF/,"")); }
    catch { throw new Error("В файле некорректный JSON."); }
    const draft = describeDraft(form);
    const decisions = Object.fromEntries([...dialog.querySelectorAll("[data-import-choice]")].map(field=>[field.dataset.importChoice,field.value]));
    const path = (active ? "/"+encodeURIComponent(active.id) : "")+"/goals/import";
    const result = await send(path,"POST",{document,decisions,version:draft.version,revision:draft.revision,
      goals:draft.workspaceGoals,materialIds:draft.materials.map(material=>material.itemId).filter(Boolean)});
    const sameChoices = result.rows && result.rows.every(row=>decisions[row.key]===row.chosen) &&
      Object.keys(decisions).length===result.rows.length;
    importResults(dialog,result);
    if (result.issues.length) {
      pendingGoalImport = null;
      status.textContent = "Исправьте ошибки в файле и повторите сравнение.";
    } else if (!apply || pendingGoalImport!==file || !sameChoices) {
      pendingGoalImport = file;
      status.textContent = "Проверьте сопоставление. Затем добавьте изменения в черновик.";
    } else {
      goalEditor.replace(form,result.goals);
      pendingGoalImport = null;
      markDirty(true);
      dialog.close();
      await saveEditor(form);
    }
  }

  async function saveEditor(form) {
    const result = await send(active ? "/"+encodeURIComponent(active.id) : "",active ? "PUT" : "POST",describeDraft(form));
    renderEditor(result);
    await load();
    editorStatus("Черновик сохранён.");
  }

  function openCaseImport(form) {
    const dialog = editor.querySelector("[data-case-import-dialog]");
    const goals = goalEditor.read(form).filter(goal=>goal.id && !goal.archived);
    const cases = options.cases || [];
    dialog.querySelector("[data-case-import-goals]").innerHTML = goals.map(goal=>
      `<li>${escape(goal.title || "Цель без названия")} <code>${escape(goal.id)}</code></li>`).join("");
    dialog.querySelector("[data-case-import-options]").innerHTML = cases.map(item=>
      `<li>${escape(item.title)} <code>${escape(item.id)}</code> · ред. ${item.revision}</li>`).join("");
    dialog.querySelector("[data-case-import-file]").value = "";
    dialog.querySelector("[data-case-import-apply]").disabled = !goals.length || !cases.length;
    dialog.querySelector("[data-case-import-status]").textContent = !goals.length ? "Сначала сохраните хотя бы одну цель." :
      !cases.length ? "Нет опубликованных практических кейсов для привязки." : "";
    dialog.showModal();
  }

  async function importCaseLinks(form,dialog) {
    const file = dialog.querySelector("[data-case-import-file]").files[0];
    if (!file || file.size>512*1024) throw new Error("Выберите файл JSON размером до 512 КБ.");
    let document;
    try { document = JSON.parse((await file.text()).replace(/^\uFEFF/,"")); }
    catch { throw new Error("В файле некорректный JSON."); }
    if (!dialog.open || !form.isConnected || dialog.querySelector("[data-case-import-file]").files[0]!==file) return;
    if (document?.formatVersion!==1 || !Array.isArray(document.links) || !document.links.length) {
      throw new Error("Ожидается JSON с formatVersion: 1 и непустым списком links.");
    }
    const goals = goalEditor.read(form);
    const availableGoals = new Map(goals.filter(goal=>goal.id && !goal.archived).map(goal=>[goal.id,goal]));
    const availableCases = new Map((options.cases || []).map(item=>[item.id,item.revision]));
    let added = 0;
    for (const [index,link] of document.links.entries()) {
      const goal = availableGoals.get(link?.goalId);
      const {taskId,revision} = link || {};
      if (!goal || !availableCases.has(taskId) || availableCases.get(taskId)!==revision) {
        throw new Error(`Связь ${index+1}. Укажите сохранённую цель и опубликованную редакцию кейса.`);
      }
      const previous = goal.cases.find(entry=>entry.taskId===taskId);
      if (previous?.revision===revision) continue;
      if (previous) throw new Error(`Связь ${index+1}. Другая редакция уже привязана к этой цели.`);
      if (goal.cases.length>=20) throw new Error(`Связь ${index+1}. К цели можно привязать до 20 кейсов.`);
      goal.cases.push({taskId,revision});
      added++;
    }
    if (!added) {
      dialog.querySelector("[data-case-import-status]").textContent = "Все связи из файла уже есть в черновике.";
      return;
    }
    goalEditor.replace(form,goals);
    markDirty(true);
    dialog.close();
    editorStatus("Связи с кейсами добавлены. Сохраните черновик.");
  }

  host.addEventListener("input",event=>{
    if (!event.target.closest("[data-cell-form]")) return;
    if (event.target.matches("#cell-category-input")) return;
    if (event.target.matches('input:is([name="title"],[name="category"])[aria-invalid]')) publishFieldMessage(event.target,"");
    if (event.target.matches("[data-cell-cover],[data-case-import-file]")) return;
    if (event.target.closest("[data-cell-distribution]")) return;
    if (!event.target.closest("[data-goal-workspace]") || goalEditor.input(event)) markDirty(true);
  });
  host.addEventListener("change",event=>{
    const toggle = event.target;
    if (toggle.checked && ["novelty","urgentLaunch"].includes(toggle.name) && toggle.form?.matches("[data-cell-form]")) {
      const other = toggle.form.elements.namedItem(toggle.name==="novelty" ? "urgentLaunch" : "novelty");
      if (other) other.checked = false;
    }
    if (event.target.matches("[data-goal-import-file]")) {
      const dialog = event.target.closest("dialog");
      pendingGoalImport = null;
      dialog.querySelector("[data-goal-import-apply]").disabled = true;
      dialog.querySelector("[data-goal-import-results]").replaceChildren();
    }
    if (event.target.matches("[data-import-choice]")) {
      const dialog = event.target.closest("dialog");
      void run(()=>previewGoalImport(dialog,false),dialog.querySelector("[data-goal-import-status]"));
    }
    if (event.target.matches('[data-cell-upload-form] :is([name="source"],[name="files"])')) updateMaterialSource(event.target.form);
    if (event.target.matches("[data-cell-cover]")) chooseCover(event.target);
  });
  filters.addEventListener("submit",event=>{event.preventDefault(); void load(0);});
  filters.addEventListener("change",event=>{
    if (event.target.name==="status") view = "all";
    void load(0);
  });
  filters.addEventListener("reset",()=>{view="all"; queueMicrotask(()=>void load(0));});
  editor.addEventListener("invalid",event=>{
    const panel = event.target.closest("[data-cell-panel]");
    if (panel?.hidden) openTab(panel.dataset.cellPanel);
  },true);
  editor.addEventListener("keydown",event=>{
    if (!event.target.matches("[data-cell-tab],[data-select-area]")) return;
    const buttons = Array.from(event.target.parentElement.children);
    const index = buttons.indexOf(event.target);
    const next = {ArrowLeft:(index+buttons.length-1)%buttons.length,ArrowRight:(index+1)%buttons.length,Home:0,End:buttons.length-1}[event.key];
    if (next===undefined) return;
    event.preventDefault();
    const tab = buttons[next];
    if (tab.hasAttribute("data-cell-tab")) openTab(tab.dataset.cellTab,true);
    else goalEditor.act(tab,tab.form);
    tab.focus();
  });
  host.addEventListener("submit",event=>{
    if (event.target.matches("[data-cell-category-form]")) {
      event.preventDefault();
      void run(()=>saveCategory(event.target),event.target.closest("dialog").querySelector("[data-cell-category-status]"));
      return;
    }
    if (event.target.matches("[data-cell-upload-form]")) {
      event.preventDefault();
      void run(()=>uploadMaterials(event.target),event.target.querySelector("[data-cell-upload-status]"));
      return;
    }
    if (!event.target.matches("[data-cell-form]")) return;
    event.preventDefault();
    if (event.target.querySelector("[data-cover-loading]")) return;
    void run(()=>saveEditor(event.target),editor.querySelector("[data-cell-editor-message]"));
  });
  editor.addEventListener("input",event=>{
    const form = event.target.closest("[data-cell-category-form]");
    if (!form || !["color","picker"].includes(event.target.name)) return;
    if (event.target.name==="picker") form.elements.color.value = event.target.value.toUpperCase();
    updateCategoryColor(form);
  });
  host.addEventListener("click",event=>{
    const button = event.target.closest("button");
    if (!button || busy) return;
    if (button.dataset.cellReviewItem) {
      const {cellReviewItem:id,itemVersion:version,offset="0"} = button.dataset;
      const results = editor.querySelector("[data-cell-review-results]");
      const path = `/api/library/manage/items/${encodeURIComponent(id)}/versions/${Number(version)}/reviews?offset=${Number(offset)}`;
      void run(async()=>{
        const page = await api(path);
        results.innerHTML = page.rows.length ? `<ul class="service-items">${page.rows.map(row=>`<li>
          <span>${escape(row.name)}</span><small>${row.acknowledgedAt ? "Подтверждено · "+escape(new Date(row.acknowledgedAt).toLocaleDateString("ru-RU")) : "Ожидает подтверждения"}</small>
        </li>`).join("")}</ul>
          ${[...(page.offset ? [["Назад",page.offset-50]] : []),...(page.hasMore ? [["Далее",page.offset+50]] : [])].map(([label,next])=>
            `<button type="button" class="small-btn" data-cell-review-item="${escape(id)}" data-item-version="${Number(version)}" data-offset="${next}">${label}</button>`).join("")}`
          : "Назначений на ознакомление для этого материала нет.";
      },results);
    } else if (button.dataset.cellView) {
      view = button.dataset.cellView;
      filters.elements.status.value = "all";
      void load(0);
    } else if (button.dataset.cellSort) {
      direction = sort===button.dataset.cellSort && direction==="asc" ? "desc" : "asc";
      sort = button.dataset.cellSort;
      void load(0);
    } else if (button.hasAttribute("data-cell-manage-categories")) {
      const dialog = editor.querySelector("[data-cell-category-dialog]");
      delete dialog.dataset.entry;
      dialog.querySelector("[data-cell-category-list]").replaceChildren();
      dialog.querySelector("[data-cell-add-category]").disabled = true;
      closeCategoryForm(dialog);
      dialog.showModal();
      void run(async()=>{
        const {categories} = await api(withPath("/categories"));
        syncCategoryDirectory(dialog,categories);
      },dialog.querySelector("[data-cell-category-status]"));
    } else if (button.hasAttribute("data-cell-passport-category")) {
      const entry = passportCategory();
      if (!entry) return;
      const dialog = editor.querySelector("[data-cell-category-dialog]");
      dialog.dataset.entry = "passport";
      dialog.showModal();
      openCategoryForm(dialog,entry.name,categoryColor(entry.color) ?? defaultCategoryColor);
    } else if (button.matches("[data-cell-add-category],[data-cell-edit-category]")) {
      openCategoryForm(button.closest("dialog"),button.dataset.cellEditCategory,button.dataset.categoryColor);
    } else if (button.hasAttribute("data-cell-category-back")) {
      const dialog = button.closest("dialog");
      if (dialog.dataset.entry==="passport") { dialog.close(); return; }
      const name = button.form.elements.name;
      closeCategoryForm(dialog,name.readOnly ? name.value : "");
      dialog.querySelector("[data-cell-category-status]").textContent = "";
    } else if (button.dataset.categorySwatch) {
      button.form.elements.color.value = button.dataset.categorySwatch;
      updateCategoryColor(button.form);
    } else if (button.dataset.cellDeleteCategory) {
      const name = button.dataset.cellDeleteCategory;
      if (!window.confirm(`Удалить категорию «${name}» из списка?`)) return;
      const dialog = button.closest("dialog");
      void run(()=>deleteCategory(dialog,name),dialog.querySelector("[data-cell-category-status]"));
    } else if (button.hasAttribute("data-workspace-upload")) {
      openUpload(button);
    } else if (button.hasAttribute("data-cell-upload-cancel")) {
      button.closest("dialog").close();
    } else if (button.hasAttribute("data-cell-cover-remove")) {
      const input = button.form.querySelector("[data-cell-cover]");
      ++coverRequest;
      input.value = "";
      coverLoading(input,false);
      publishFieldMessage(input,"");
      updateCover(input,null);
      input.focus({preventScroll:true});
    } else if (button.dataset.cellOpenMaterial) {
      void previewMaterial(button.dataset.cellOpenMaterial);
    } else if (button.hasAttribute("data-cell-preview")) {
      previewCell();
    } else if (button.dataset.cellTab) {
      openTab(button.dataset.cellTab,true);
    } else if (button.hasAttribute("data-goal-publication-issue")) {
      openTab("goals");
      goalEditor.reveal(editor.querySelector("[data-cell-form]"),Number(button.dataset.goalPublicationIssue),Number(button.dataset.questionNumber));
    } else if (button.hasAttribute("data-goal-import")) {
      if (button.dataset.goalImport==="cases") {
        openCaseImport(button.form);
        return;
      }
      const dialog = editor.querySelector("[data-goal-import-dialog]");
      const materials = describeDraft(editor.querySelector("[data-cell-form]")).materials.filter(material=>material.itemId);
      dialog.querySelector("[data-goal-import-materials]").innerHTML = materials.length ?
        materials.map(material=>{
          const name = options.materials.find(item=>item.id===material.itemId && item.version===material.version)?.title ?? material.itemId;
          return `<li>${escape(name)} <code>${escape(material.itemId)}</code></li>`;
        }).join("") : "<li>Сначала добавьте материалы во вкладке «Материал».</li>";
      dialog.showModal();
    } else if (button.matches("[data-goal-import-preview],[data-goal-import-apply]")) {
      const dialog = button.closest("dialog");
      void run(()=>previewGoalImport(dialog,button.hasAttribute("data-goal-import-apply")),
        dialog.querySelector("[data-goal-import-status]"));
    } else if (button.hasAttribute("data-case-import-apply")) {
      const dialog = button.closest("dialog");
      const form = editor.querySelector("[data-cell-form]");
      void run(()=>importCaseLinks(form,dialog),dialog.querySelector("[data-case-import-status]"));
    } else if (button.hasAttribute("data-goal-dialog-close")) {
      button.closest("dialog").close();
    } else if (button.dataset.goalAction) {
      if (goalEditor.act(button,button.form)) markDirty(true);
    } else if (button.matches("[data-cell-remove-material]")) {
      const form = button.form;
      const row = button.closest("[data-cell-material]");
      const group = row.closest("[data-cell-purpose]");
      row.remove();
      clearMaterialPublicationError(form);
      goalEditor.syncMaterials(form);
      group.querySelector("[data-workspace-upload]").focus();
      markDirty(true);
    } else if (button.dataset.cellRegistryArchive) {
      if (!window.confirm("Перенести учебную ячейку в архив?")) return;
      void run(async()=>{
        const path = "/"+encodeURIComponent(button.dataset.cellRegistryArchive);
        const cell = await api(withPath(path));
        const {version,revision} = cell.draft || cell.published;
        await send(path+"/archive","POST",{version,revision});
        onPublishedChange();
        await load();
        message.textContent = "Ячейка перенесена в архив.";
        (list.querySelector(`[data-cell-open="${CSS.escape(cell.id)}"]`) || filters.elements.status).focus();
      });
    } else if (button.matches("[data-cell-new],[data-cell-open],[data-cell-version],[data-cell-current]")) {
      if (allowLeave()) {
        activeTab = button.dataset.cellVersion ? "versions" : "passport";
        void run(()=>open(button.dataset.cellOpen || (button.matches("[data-cell-new]") ? null : active.id),button.dataset.cellVersion));
      }
    } else if (button.matches("[data-cell-close]")) {
      if (allowLeave()) {
        editor.replaceChildren();
        registry.hidden = false;
        (openedFrom?.isConnected ? openedFrom : registry.querySelector("[data-cell-new]")).focus({preventScroll:true});
        window.scrollTo(0,scrollBeforeEditor);
        markDirty(false);
      }
    } else if (button.dataset.cellPage!=null) void run(()=>load(Number(button.dataset.cellPage)));
    else if (button.dataset.cellAction || button.matches("[data-goal-publish-confirm],[data-cell-publish-submit]")) {
      const confirmedWarnings = button.hasAttribute("data-goal-publish-confirm");
      const confirmedPublish = button.hasAttribute("data-cell-publish-submit");
      const action = confirmedWarnings || confirmedPublish ? "publish" : button.dataset.cellAction;
      if (confirmedPublish) {
        publishLaunch = !active.draft?.urgent_launch &&
          (!active.published || Boolean(button.closest("dialog").querySelector("[data-cell-publish-launch]")?.checked));
      }
      if (confirmedWarnings || confirmedPublish) button.closest("dialog").close();
      if (action==="publish" && dirty) { editorStatus("Сохраните черновик перед публикацией."); return; }
      if (action==="review" && dirty) { editorStatus("Сохраните изменения или заново откройте опубликованную версию."); return; }
      if (action==="delete" && !window.confirm("Удалить архивную ячейку окончательно?")) return;
      const form = editor.querySelector("[data-cell-form]");
      if (action==="publish" && !validatePublicationPassport(form)) return;
      if (action==="publish" && !form.querySelector("[data-cell-material]")) {
        showMaterialPublicationError(form,"Добавьте хотя бы один материал.");
        return;
      }
      if (action==="publish" && !confirmedWarnings && !confirmedPublish) {
        editor.querySelector("[data-cell-publish-dialog]").showModal();
        return;
      }
      void run(async()=>{
        const {version,revision} = active.draft || active.published;
        const cell = await send("/"+encodeURIComponent(active.id)+"/"+action,"POST",
          {version,revision,confirmed:action==="delete",acceptWarnings:confirmedWarnings,
            ...(action==="publish" && {launchRequested:publishLaunch})});
        if (cell.warnings) {
          const dialog = editor.querySelector("[data-goal-warning-dialog]");
          dialog.querySelector("[data-goal-warnings]").innerHTML = cell.warnings.map(warning=>`<li>${escape(warning)}</li>`).join("");
          dialog.showModal();
          return;
        }
        if (["publish","restore","delete"].includes(action)) onPublishedChange();
        if (cell.deleted) {
          editor.replaceChildren();
          registry.hidden = false;
          await load();
          message.textContent = "Архивная ячейка удалена.";
          registry.querySelector("[data-cell-new]").focus();
          return;
        }
        renderEditor(cell);
        await load();
        editorStatus({publish:cell.assignedUrgently ? `Версия опубликована. Срочных назначений: ${cell.assignedUrgently}.` : "Версия опубликована.",
          restore:"Ячейка восстановлена.",review:"Актуальность подтверждена."}[action]);
      },editor.querySelector("[data-cell-editor-message]"));
    }
  });
  void run(()=>load());
}
