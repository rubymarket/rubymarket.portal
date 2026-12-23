import { libraryCellSearchRank, libraryMaterialHref, libraryMaterialSearchRank, normalizeLibraryQuery } from "./library-search.js";
import { openCellMaterial } from "./cell-material-player.js";
import { portalIcon } from "./staff-home-ui.js";
import { categoryColor } from "./learning-cell-category.js";

const catalogPath = "/api/library/cells";
const layoutPath = "/api/library/cell-layout";
const viewPath = "/api/library/cell-view";
const collator = new Intl.Collator("ru",{numeric:true});
const formatLabels = {link:"Ссылки",video:"Видео",audio:"Аудио",image:"Изображения",document:"Документы и файлы"};
const materialGroups = {main:"Основные материалы",additional:"Дополнительные материалы",reference:"Памятки"};
const studyLabels = {completed:"Изучено",in_progress:"В процессе"};
const materialIcons = {
  filter:'<path d="M4 6h16M7 12h10m-7 6h4"/>',
  layout:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m0-8h12"/>',
  shelves:'<rect x="4" y="5" width="16" height="4" rx="1"/><rect x="4" y="15" width="16" height="4" rx="1"/>',
  grid:'<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  book:'<path d="M12 6c-3-2-6-3-10-2v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-4-1-7 0-10 2v15"/>',
  link:'<path d="M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2"/>',
  video:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m10 8 6 4-6 4z"/>',
  presentation:'<rect x="3" y="3" width="18" height="13" rx="2"/><path d="M12 16v5m-4 0h8"/>',
  file:'<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
  image:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m4 17 5-5 4 4 3-3 5 4"/><circle cx="15" cy="9" r="1"/>',
  audio:'<path d="M3 14v-2a9 9 0 0 1 18 0v2M3 14h4v6H5a2 2 0 0 1-2-2zm18 0h-4v6h2a2 2 0 0 0 2-2z"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"
  stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${materialIcons[name]}</svg>`;
const plural = new Intl.PluralRules("ru");
const materialCount = count => `${count} ${{one:"материал",few:"материала"}[plural.select(count)] ?? "материалов"}`;

function studyStatus(status, showLabel = false) {
  const label = studyLabels[status];
  if (!label) return "";
  const marker = `<span class="library-study-marker" data-study-status="${status}" ${showLabel ? 'aria-hidden="true"' : `role="img" aria-label="${label}" title="${label}"`}>
    ${status==="completed" ? portalIcon("check") : ""}</span>`;
  return showLabel ? `<span class="library-material-status">${marker}${label}</span>` : marker;
}

function materialFormat(material) {
  if (material.kind === "link") return "link";
  const family = material.mediaType?.split("/")[0];
  return ["video","audio","image"].includes(family) ? family : "document";
}

function materialAppearance(material) {
  if (material.kind === "link") return ["link","Внешняя ссылка"];
  const format = material.studyFormat || "";
  const mime = material.mediaType || "";
  if (format === "scorm") return ["book","Интерактивный курс"];
  if (mime === "application/pdf") return ["file","PDF"];
  if (/presentation|powerpoint/.test(mime)) return ["presentation","Презентация"];
  if (mime.startsWith("text/")) return ["file","Статья"];
  const media = materialFormat(material);
  return {video:["video","Видео"],audio:["audio","Аудио"],image:["image","Изображение"]}[media] || ["file","Файл"];
}

export function renderLibraryCellCatalog() {
  return `<section class="library-cell-catalog" aria-label="Учебные ячейки">
    <form class="library-cell-filters" data-cell-filters>
      <div class="library-toolbar">
        <div class="library-filter-picker">
          <button class="icon-btn library-tool-icon" type="button" data-filter-toggle aria-label="Фильтры" title="Фильтры"
            aria-controls="library-filter-menu" aria-haspopup="dialog" aria-expanded="false">${icon("filter")}<span data-filter-count hidden></span></button>
          <div class="library-filter-menu" id="library-filter-menu" role="dialog" aria-label="Выбор фильтров" hidden>
            <label><input type="checkbox" data-filter-field="topic">Категория</label>
            <label><input type="checkbox" data-filter-field="format">Формат</label>
            <label><input type="checkbox" data-filter-field="tag">Тег</label>
          </div>
        </div>
        <button class="icon-btn library-tool-icon library-view-switch" type="button" aria-label="Показать сетку"
          title="Показать сетку" disabled>${icon("grid")}</button>
        <button class="icon-btn library-tool-icon" type="button" data-cell-layout-toggle aria-label="Настроить экран"
          title="Настроить экран" aria-pressed="false" hidden>${icon("layout")}</button>
      </div>
      <div class="library-filter-reveal" id="library-filter-row" inert>
        <div class="library-filter-clip"><div class="library-filter-row">
          <select class="select" name="topic" aria-label="Категория" hidden><option value="all">Все категории</option></select>
          <select class="select" name="format" aria-label="Формат" hidden>
            <option value="">Все форматы</option>${Object.entries(formatLabels).map(([value,label])=>`<option value="${value}">${label}</option>`).join("")}
          </select>
          <select class="select" name="tag" aria-label="Тег" hidden><option value="">Все теги</option></select>
          <button class="text-link" type="button" data-filter-clear hidden>Сбросить фильтры</button>
        </div></div>
      </div>
    </form>
    <div data-library-status role="status" aria-live="polite"></div>
    <div data-library-requirements></div>
    <p role="status" data-cell-catalog-status>Загружаем учебные ячейки…</p>
    <div data-cell-catalog-groups></div><div data-cell-layout-editor hidden></div>
    <dialog class="library-cell-dialog" aria-labelledby="library-cell-dialog-title">
      <div class="library-cell-dialog-close">
        <form method="dialog"><button class="icon-btn" type="submit" aria-label="Закрыть" title="Закрыть">${portalIcon("close")}</button></form>
      </div>
      <div class="library-cell-dialog-scroll">
        <p role="status" data-library-dialog-status></p>
        <div data-library-dialog-content></div>
      </div>
    </dialog>
  </section>`;
}

export function attachLibraryCellCatalog(host, api, escape, {admin = false, cellId = "", materialId, materialVersion, focusCell = false, searchField, notify, openAssignment} = {}) {
  if (!host) return;
  const controls = host.querySelector("[data-cell-filters]");
  const listing = host.querySelector("[data-cell-catalog-groups]");
  const message = host.querySelector("[data-cell-catalog-status]");
  const toggle = controls.querySelector("[data-cell-layout-toggle]");
  const viewSwitch = controls.querySelector(".library-view-switch");
  const editor = host.querySelector("[data-cell-layout-editor]");
  const dialog = host.querySelector(".library-cell-dialog");
  const dialogStatus = dialog.querySelector("[data-library-dialog-status]");
  const dialogContent = dialog.querySelector("[data-library-dialog-content]");
  let groups = [], draft = null, moving = null, busy = false;
  let viewMode = "shelves", fullCategory = false, savingView = false;
  let searchFrame, initial = true;
  const {topic,format,tag} = controls.elements;
  const filterPicker = controls.querySelector(".library-filter-picker");
  const filterToggle = filterPicker.querySelector("[data-filter-toggle]");
  const filterMenu = filterPicker.querySelector(".library-filter-menu");
  const filterRow = controls.querySelector(".library-filter-reveal");
  const filterCount = filterToggle.querySelector("[data-filter-count]");
  const clearFilters = controls.querySelector("[data-filter-clear]");
  let filterMenuEvents;
  toggle.hidden = !admin;
  controls.hidden = Boolean(cellId);

  const nextView = () => viewMode==="shelves" ? "grid" : "shelves";
  function paintViewSwitch() {
    const next = nextView();
    viewSwitch.title = next==="grid" ? "Показать сетку" : "Показать витрину";
    viewSwitch.setAttribute("aria-label",viewSwitch.title);
    viewSwitch.innerHTML = icon(next);
  }

  function cover(cell, statusId = "") {
    return `<span class="library-catalog-cover">${icon("book")}${cell.coverUrl
      ? `<img src="${escape(cell.coverUrl)}" alt="" loading="lazy" decoding="async">` : ""}
      <span class="library-cover-status"${statusId ? ` id="${statusId}"` : ""}>${studyStatus(cell.studyStatus)}</span></span>`;
  }

  function card(cell) {
    const id = escape(cell.id);
    const color = categoryColor(cell.categoryColor);
    const category = cell.type==="cell" ? `<div class="library-card-category">
      <button class="library-category-book" type="button" data-library-category-book aria-label="Категория"
        aria-describedby="library-category-${id}"${color ? ` style="--library-category-color:${color}"` : ""}>${portalIcon("library")}</button>
      <span class="library-category-tooltip" id="library-category-${id}" role="tooltip">${escape(cell.category || "Без темы")}</span>
    </div>` : "";
    return `<article class="card library-catalog-card" data-library-card data-cell-id="${id}">
      <a data-library-card-link aria-haspopup="dialog" aria-labelledby="library-title-${id}" aria-describedby="library-status-${id}"
        href="#library/cell/${encodeURIComponent(cell.id)}">${cover(cell,`library-status-${id}`)}
      <div class="library-catalog-card-body">
        <strong id="library-title-${id}">${escape(cell.title)}</strong>
        ${cell.description ? `<p>${escape(cell.description)}</p>` : ""}
        <div class="library-catalog-card-foot"><span${category ? ' class="library-category-count"' : ""}>
          ${category ? "" : icon("book")}${materialCount(cell.materials.length)}</span>${portalIcon("next")}</div>
      </div></a>${category}</article>`;
  }

  function renderCell(cell, inDialog = false) {
    const open = (material, title) => {
      const href = libraryMaterialHref(material.id,material.version,cell.id);
      const label = `Открыть материал ${escape(title)}`;
      return material.studyFormat
        ? `<button type="button" class="small-btn" aria-label="${label}" data-study-material="${escape(material.id)}"
          data-study-version="${material.version}" data-study-href="${escape(href)}&amp;cellVersion=${cell.version}"
          ${material.studyFormat === "scorm" ? `data-study-title="${escape(title)}"` : ""}>${material.studied ? "Открыть снова" : material.studyFormat === "scorm" ? "Запустить" : "Изучить"}</button>`
        : `<a class="small-btn" target="_blank" rel="noopener noreferrer" aria-label="${label}" href="${escape(href)}">Открыть</a>`;
    };
    const materials = Object.entries(materialGroups).map(([key,label])=>{
      const entries = cell.materials.filter(item=>(item.purpose || "main")===key);
      if (!entries.length) return "";
      return `<section class="library-material-group"><h3>${label} <span>${entries.length}</span></h3>
        <ul>${entries.map(material=>{
          const [symbol, type] = materialAppearance(material);
          const title = material.studyFormat === "scorm" && cell.materials.length === 1 && /\.zip$/i.test(material.title)
            ? cell.title : material.title;
          return `<li><span class="library-material-icon">${icon(symbol)}</span><div>
            <div class="library-material-heading"><strong>${escape(title)}</strong>${studyStatus(material.studyStatus,true)}</div>
            <small>${type}</small>
          </div>${open(material,title)}</li>`;
        }).join("")}</ul></section>`;
    }).join("");
    return `<article class="card library-catalog-detail" data-cell-id="${escape(cell.id)}">
      <header>${cover(cell)}<div><span class="hint">${escape(cell.category || "Без темы")}</span>
        <h2 tabindex="-1" ${inDialog ? 'id="library-cell-dialog-title"' : ""}>${escape(cell.title)}</h2>
        ${cell.description ? `<p>${escape(cell.description)}</p>` : ""}
        <small>${materialCount(cell.materials.length)}</small></div></header>${materials}
      ${cell.hasTest ? `<section class="library-material-group" aria-label="Тест по ячейке"><h3>Тест по ячейке</h3>
        <button type="button" class="btn" data-library-test>Пройти тест</button></section>` : ""}
    </article>`;
  }

  function findCell(id) {
    return groups.flatMap(group=>group.cells).find(cell=>cell.id===id);
  }

  function showDialogCell(id) {
    const cell = findCell(id);
    dialogStatus.textContent = "";
    dialogContent.innerHTML = cell ? renderCell(cell,true) :
      '<h2 id="library-cell-dialog-title">Учебная ячейка недоступна или находится в архиве.</h2>';
  }

  dialog.addEventListener("close",()=>{
    if (dialog.open) return;
    delete dialog.dataset.cellId;
    dialogContent.replaceChildren();
  });

  const railObserver = new ResizeObserver(entries=>{
    if (!host.isConnected) { railObserver.disconnect(); return; }
    for (const {target} of entries) updateRail(target);
  });

  function updateRail(rail) {
    const remaining = rail.scrollWidth - rail.clientWidth;
    const shelf = rail.parentElement;
    const previous = shelf.querySelector('[data-library-scroll="-1"]');
    const next = shelf.querySelector('[data-library-scroll="1"]');
    const focusedControl = [previous,next].find(button=>button===document.activeElement);
    previous.hidden = rail.scrollLeft <= 2;
    next.hidden = rail.scrollLeft >= remaining - 2;
    const all = shelf.closest(".library-cell-topic").querySelector("[data-library-topic]");
    const allFocused = all === document.activeElement;
    all.hidden = remaining <= 2;
    if (allFocused && all.hidden) rail.focus({preventScroll:true});
    else if (focusedControl?.hidden) {
      const alternative = focusedControl===previous ? next : previous;
      (alternative.hidden ? rail : alternative).focus({preventScroll:true});
    }
  }

  function scrollRail(rail,direction,page = true) {
    const [first,second] = rail.children;
    if (!second) return;
    const step = second.offsetLeft - first.offsetLeft;
    const current = rail.scrollLeft / step;
    const count = page ? Math.max(1,Math.floor(rail.clientWidth / step)) : 1;
    const from = direction > 0 ? Math.floor(current + .02) : Math.ceil(current - .02);
    rail.scrollTo({left:(from + direction * count) * step,
      behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
  }

  function showGroups() {
    railObserver.disconnect();
    if (cellId) {
      const cell = findCell(cellId);
      listing.innerHTML = `<a class="text-link library-catalog-back" href="#library" data-library-cell-link>← К библиотеке</a>${cell ? renderCell(cell) : ""}`;
      return;
    }
    const query = normalizeLibraryQuery(searchField.value);
    const selected = groups.find(group=>topic.value===`topic:${group.key}`);
    const filters = Number(Boolean(format.value)) + Number(Boolean(tag.value));
    const activeFilters = filters + Number(Boolean(selected));
    filterCount.textContent = activeFilters;
    filterCount.hidden = !activeFilters;
    clearFilters.hidden = !activeFilters;
    const visible = (selected ? [selected] : groups).map(group=>({...group,cells:group.cells.filter(cell=>{
      const titleMatch = libraryCellSearchRank(query,group,cell) !== null;
      return cell.materials.some(material=>
          (!format.value || materialFormat(material)===format.value) &&
          (!tag.value || cell.tags?.includes(tag.value) || material.tags.includes(tag.value)) &&
          (titleMatch || libraryMaterialSearchRank(query,material)!==null));
    })}));
    const matching = visible.flatMap(group=>group.cells);
    const categoryGrid = selected && fullCategory;
    const overview = !(categoryGrid || query || viewMode==="grid");
    const back = categoryGrid ? '<button class="text-link" type="button" data-library-topic="all">← Все темы</button>' : "";
    const heading = categoryGrid || query
      ? `<header class="library-results-heading">${back}<h2 tabindex="-1">${escape(selected?.title ?? "Результаты поиска")}</h2><p>Ячеек · ${matching.length}</p></header>` : "";
    const empty = !groups.length ? '<p class="empty">Вам пока недоступны учебные ячейки.</p>' :
      '<div class="empty"><p>Учебные ячейки не найдены.</p><button class="small-btn" type="button" data-library-reset>Сбросить фильтры</button></div>';
    if (!matching.length) listing.innerHTML = heading + empty;
    else if (!overview) listing.innerHTML = heading + `<div class="library-catalog-grid">${matching.map(card).join("")}</div>`;
    else listing.innerHTML = visible.map((group,index)=>`<section class="library-cell-topic">
      <header><h2 id="library-topic-${index}">${escape(group.title)}</h2>
        <button type="button" class="text-link library-topic-all" data-library-topic="topic:${escape(group.key)}" aria-label="Смотреть все · ${escape(group.title)}" hidden>Смотреть все</button>
      </header>
      <div class="library-shelf">
        <div class="library-catalog-rail" role="group" tabindex="0" aria-labelledby="library-topic-${index}" data-library-rail="topic:${escape(group.key)}">${group.cells.map(card).join("")}</div>
        <button class="icon-btn library-rail-button" type="button" data-library-scroll="-1" aria-label="Назад · ${escape(group.title)}" hidden>${portalIcon("previous")}</button>
        <button class="icon-btn library-rail-button" type="button" data-library-scroll="1" aria-label="Вперёд · ${escape(group.title)}" hidden>${portalIcon("next")}</button>
      </div>
    </section>`).join("");
    for (const rail of listing.querySelectorAll("[data-library-rail]")) {
      updateRail(rail);
      railObserver.observe(rail);
      rail.addEventListener("scroll",()=>updateRail(rail),{passive:true});
    }
  }

  async function load(dialogCellId = "") {
    try {
      const response = await api(catalogPath);
      if (!host.isConnected) return;
      const selected = topic.value;
      const savedTag = tag.value;
      groups = response.groups.map(group=>({...group,cells:group.cells.filter(cell=>cell.type==="cell")})).filter(group=>group.cells.length);
      if (initial && !savingView) {
        viewMode = response.viewMode==="grid" ? "grid" : "shelves";
        paintViewSwitch();
        viewSwitch.disabled = false;
      }
      if (dialogCellId) {
        const badge = listing.querySelector(`[data-library-card][data-cell-id="${CSS.escape(dialogCellId)}"] .library-cover-status`);
        if (badge) badge.innerHTML = studyStatus(findCell(dialogCellId)?.studyStatus);
        if (dialog.open && dialog.dataset.cellId===dialogCellId) showDialogCell(dialogCellId);
        return;
      }
      topic.replaceChildren(new Option("Все категории","all"),...groups.map(group=>new Option(group.title,`topic:${group.key}`)));
      topic.value = selected && [...topic.options].some(option=>option.value===selected) ? selected : "all";
      const tags = new Set(groups.flatMap(group=>group.cells.flatMap(cell=>[...(cell.tags || []),...cell.materials.flatMap(material=>material.tags)])));
      controls.elements.tag.replaceChildren(new Option("Все теги",""),...[...tags].sort(collator.compare).map(tag=>new Option(tag,tag)));
      controls.elements.tag.value = tags.has(savedTag) ? savedTag : "";
      showGroups();
      message.textContent = "";
      if (cellId && initial) {
        const target = listing.querySelector(".library-catalog-detail");
        if (target) {
          const material = materialId && [...target.querySelectorAll("[data-study-material]")].find(button=>
            button.dataset.studyMaterial===materialId && Number(button.dataset.studyVersion)===materialVersion);
          if (materialId && !material) message.textContent = "Эта версия материала недоступна. В ячейке показаны актуальные материалы.";
          if (focusCell) {
            const focusTarget = material || target.querySelector("h2");
            focusTarget.focus({preventScroll:true});
            focusTarget.scrollIntoView({block:"nearest"});
          }
        } else message.textContent = "Учебная ячейка недоступна или находится в архиве.";
      }
      initial = false;
    } catch (error) {
      if (host.isConnected) {
        if (dialogCellId) {
          if (dialog.open && dialog.dataset.cellId===dialogCellId) dialogStatus.textContent = error.message;
          return;
        }
        message.textContent = error.message;
        listing.innerHTML = '<button type="button" class="small-btn" data-library-retry>Повторить загрузку</button>';
      }
    }
  }

  function layoutView() {
    const moves = (target,position,length,label) => [[-1,"Выше"],[1,"Ниже"]].map(([step,name])=>
      `<button class="small-btn" type="button" data-layout-move="${step}" data-layout-kind="${target}"
        aria-label="${name} · ${escape(label)}" ${position+step<0 || position+step>=length ? "disabled" : ""}>${name}</button>`).join("");
    editor.innerHTML = `<div class="library-actions"><button class="btn" type="button" data-layout-save>Сохранить порядок</button>
      <button class="small-btn" type="button" data-layout-cancel>Отмена</button></div>
      <p class="hint">Перетаскивайте категории за маркер. Внутри категории можно менять порядок её ячеек.</p>
      ${draft.groups.map((group,g)=>`<section class="card library-layout-block" data-layout-group="${g}">
        <header data-drop-group><h2><span draggable="true" data-layout-drag="group" aria-hidden="true" title="Перетащить блок">⠿</span>${escape(group.title)}</h2>
          <div class="library-actions">${moves("group",g,draft.groups.length,group.title)}</div></header>
        <div class="library-cell-grid" data-drop-cells>${group.cells.map((cell,i)=>`<article class="card library-study-cell" data-layout-cell="${i}">
          <div><span draggable="true" data-layout-drag="cell" aria-hidden="true" title="Перетащить ячейку">⠿</span><strong>${escape(cell.title)}</strong></div>
          ${cell.type === "material" ? '<small class="hint">Отдельный материал</small>' : ""}
          <div class="library-actions">${moves("cell",i,group.cells.length,cell.title)}</div>
        </article>`).join("") || '<p class="hint">Перетащите ячейку сюда</p>'}</div>
      </section>`).join("")}`;
  }

  function place(from, to, focus = "") {
    const items = from.kind === "group" ? draft.groups : draft.groups[from.group].cells;
    const position = to.index - Number(!focus && to.index>from.index);
    if (from.index === position) return;
    const [item] = items.splice(from.index,1);
    items.splice(position,0,item);
    layoutView();
    if (focus) {
      const parent = from.kind === "group" ? editor.querySelector(`[data-layout-group="${position}"] header`) :
        editor.querySelector(`[data-layout-group="${from.group}"] [data-layout-cell="${position}"]`);
      (parent?.querySelector(focus) || parent?.querySelector("button:enabled"))?.focus();
    }
  }

  function exitEditor() {
    draft = null;
    editor.hidden = true;
    editor.replaceChildren();
    listing.hidden = false;
    viewSwitch.inert = false;
    toggle.setAttribute("aria-pressed","false");
    toggle.focus();
  }

  function scheduleFilters() {
    if (searchFrame) return;
    searchFrame = requestAnimationFrame(()=>{
      searchFrame = null;
      if (host.isConnected) showGroups();
    });
  }
  controls.addEventListener("submit",event=>{event.preventDefault(); scheduleFilters();});
  controls.addEventListener("input",event=>{
    if (event.target===topic) fullCategory = false;
    if (event.target.matches("select")) scheduleFilters();
  });
  viewSwitch.addEventListener("click",async()=>{
    if (savingView) return;
    const next = nextView();
    const previous = viewMode, wasCategory = fullCategory, previousTopic = topic.value;
    if (fullCategory) topic.value = "all";
    fullCategory = false;
    viewMode = next;
    const paint = () => {
      paintViewSwitch();
      showGroups();
    };
    paint();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      listing.getAnimations().forEach(animation=>animation.cancel());
      listing.animate([{opacity:.76,transform:"translateY(3px)"},{opacity:1,transform:"none"}],{duration:180,easing:"ease-out"});
    }
    savingView = true;
    try { await api(viewPath,{method:"PUT",body:JSON.stringify({viewMode:next})}); }
    catch (error) {
      viewMode = previous;
      fullCategory = wasCategory;
      if (wasCategory) topic.value = previousTopic;
      if (host.isConnected) { paint(); message.textContent = error.message; }
    } finally { savingView = false; }
  });
  function setFilterMenu(open) {
    filterMenuEvents?.abort();
    filterToggle.setAttribute("aria-expanded",String(open));
    filterMenu.hidden = !open;
    if (!open) return;
    filterMenuEvents = new AbortController();
    document.addEventListener("click",event=>{
      if (!filterPicker.contains(event.target)) setFilterMenu(false);
    },{signal:filterMenuEvents.signal});
    filterMenu.querySelector("input").focus({preventScroll:true});
  }
  function clearOptions() {
    topic.selectedIndex = format.selectedIndex = tag.selectedIndex = 0;
    fullCategory = false;
    scheduleFilters();
  }
  filterToggle.addEventListener("click",()=>setFilterMenu(filterMenu.hidden));
  filterPicker.addEventListener("keydown",event=>{
    if (filterMenu.hidden) return;
    if (event.key === "Escape") {
      filterToggle.focus();
      setFilterMenu(false);
    }
    if (event.key === "Tab") requestAnimationFrame(()=>{
      if (!filterPicker.contains(document.activeElement)) setFilterMenu(false);
    });
  });
  filterMenu.addEventListener("change",event=>{
    const checkbox = event.target;
    const field = controls.elements[checkbox.dataset.filterField];
    field.hidden = !checkbox.checked;
    if (field.hidden) {
      field.selectedIndex = 0;
      if (field===topic) fullCategory = false;
    }
    filterRow.inert = topic.hidden && format.hidden && tag.hidden;
    scheduleFilters();
  });
  clearFilters.addEventListener("click",()=>{
    clearOptions();
    filterRow.querySelector("select:not([hidden])")?.focus({preventScroll:true});
  });
  host.addEventListener("error",event=>{
    if (event.target.matches(".library-catalog-cover img")) event.target.remove();
  },true);
  listing.addEventListener("keydown",event=>{
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const book = event.target.closest("[data-library-category-book]");
    if (event.key==="Escape" && book) {
      book.removeAttribute("data-open");
      book.setAttribute("data-dismissed","");
      return;
    }
    const direction = {ArrowLeft:-1,ArrowRight:1}[event.key];
    const shelf = event.target.closest(".library-shelf");
    if (!direction || !shelf) return;
    const rail = shelf.querySelector("[data-library-rail]");
    const card = event.target.closest("[data-library-card]");
    event.preventDefault();
    if (card) (direction===1 ? card.nextElementSibling : card.previousElementSibling)
      ?.querySelector("[data-library-card-link]")?.focus();
    else scrollRail(rail,direction,false);
  });
  listing.addEventListener("focusout",event=>{
    const book = event.target.closest("[data-library-category-book]");
    book?.removeAttribute("data-open");
    book?.removeAttribute("data-dismissed");
  });
  listing.addEventListener("pointerover",event=>{
    const book = event.target.closest("[data-library-category-book]");
    if (book && !book.contains(event.relatedTarget)) book.removeAttribute("data-dismissed");
  });
  listing.addEventListener("click",event=>{
    const book = event.target.closest("[data-library-category-book]");
    if (book) {
      book.focus({preventScroll:true});
      const open = book.toggleAttribute("data-open");
      book.toggleAttribute("data-dismissed",!open);
      return;
    }
    const cardLink = event.target.closest("[data-library-card-link]");
    if (cardLink && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      dialog.dataset.cellId = cardLink.closest("[data-library-card]").dataset.cellId;
      showDialogCell(dialog.dataset.cellId);
      cardLink.focus({preventScroll:true});
      dialog.showModal();
      dialog.querySelector(".library-cell-dialog-scroll").scrollTop = 0;
      dialogContent.querySelector("h2")?.focus({preventScroll:true});
      return;
    }
    const action = event.target.closest("button");
    if (action?.hasAttribute("data-library-retry")) {
      message.textContent = "Загружаем учебные ячейки…";
      void load();
      return;
    }
    if (action?.hasAttribute("data-library-reset")) {
      searchField.value = "";
      clearOptions();
      (searchField.getClientRects().length ? searchField : filterToggle).focus();
      return;
    }
    if (action?.dataset.libraryTopic) {
      topic.value = action.dataset.libraryTopic;
      fullCategory = topic.value!=="all";
      showGroups();
      window.scrollTo({top:0,behavior:"instant"});
      (listing.querySelector(".library-results-heading h2") || filterToggle).focus({preventScroll:true});
      return;
    }
    if (action?.dataset.libraryScroll) {
      const rail = action.closest(".library-cell-topic").querySelector("[data-library-rail]");
      scrollRail(rail,Number(action.dataset.libraryScroll));
      return;
    }
  });
  host.addEventListener("click",async event=>{
    const test = event.target.closest("[data-library-test]");
    if (test && !test.disabled) {
      const cell = findCell(test.closest(".library-catalog-detail").dataset.cellId);
      if (!cell) return;
      const status = dialog.contains(test) ? dialogStatus : message;
      test.disabled = true;
      status.textContent = "";
      try {
        const result = await api(`/api/learning/library-cells/${encodeURIComponent(cell.id)}/test`,{
          method:"POST",body:JSON.stringify({version:cell.version}),
        });
        if (!test.isConnected) return;
        if (dialog.contains(test)) dialog.close();
        openAssignment(result);
      } catch (error) { status.textContent = error.message; }
      finally { test.disabled = false; }
      return;
    }
    const button = event.target.closest("[data-study-href]");
    if (!button || button.disabled) return;
    button.disabled = true;
    const href = button.dataset.studyHref;
    const dialogCellId = dialog.contains(button) ? dialog.dataset.cellId : "";
    const status = dialogCellId ? dialogStatus : message;
    try {
      await openCellMaterial({api,href,displayTitle:button.dataset.studyTitle,toast:error=>{ status.textContent=error; },refresh:async()=>{
        if (!host.isConnected) return;
        const active = document.activeElement;
        await load(dialogCellId);
        if (document.activeElement===document.body && (active===button || active===document.body)) {
          const detail = dialogCellId ? dialogContent : listing;
          [...detail.querySelectorAll("[data-study-href]")].find(control=>control.dataset.studyHref===href)?.focus({preventScroll:true});
        }
      }});
    }
    catch (error) { status.textContent=error.message; }
    finally { button.disabled=false; }
  });
  toggle.addEventListener("click",async()=>{
    if (busy) return;
    if (draft) { exitEditor(); return; }
    busy = true;
    try {
      const response = await api(layoutPath);
      if (!host.isConnected) return;
      draft = response;
      listing.hidden = true;
      viewSwitch.inert = true;
      editor.hidden = false;
      toggle.setAttribute("aria-pressed","true");
      layoutView();
      message.textContent = "";
    } catch (error) { message.textContent = error.message; }
    finally { busy = false; }
  });

  function dragLocation(element, kind) {
    const group = Number(element.closest("[data-layout-group]").dataset.layoutGroup);
    return { kind,group,index:kind === "group" ? group : Number(element.closest("[data-layout-cell]").dataset.layoutCell) };
  }
  editor.addEventListener("dragstart",event=>{
    const handle = event.target.closest("[data-layout-drag]");
    if (!handle || busy) return;
    moving = dragLocation(handle,handle.dataset.layoutDrag);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain","rubymarket-library");
  });
  editor.addEventListener("dragend",()=>{moving = null;});
  editor.addEventListener("dragover",event=>{
    const group = event.target.closest("[data-layout-group]");
    if (group && moving && (moving.kind === "group" || Number(group.dataset.layoutGroup)===moving.group)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    }
  });
  editor.addEventListener("drop",event=>{
    const group = event.target.closest("[data-layout-group]");
    if (!moving || !group || busy) return;
    event.preventDefault();
    const from = moving;
    moving = null;
    if (from.kind === "group") {
      const index = Number(group.dataset.layoutGroup);
      if (index !== from.index) place(from,{index:index+Number(index>from.index)});
    } else {
      const row = event.target.closest("[data-layout-cell]");
      const index = Number(group.dataset.layoutGroup);
      if (index !== from.group || Number(row?.dataset.layoutCell) === from.index) return;
      let position = draft.groups[index].cells.length;
      if (row) {
        const bounds = row.getBoundingClientRect();
        const multiColumn = getComputedStyle(row.parentElement).gridTemplateColumns.includes(" ");
        const after = multiColumn ? event.clientX > bounds.left + bounds.width/2 : event.clientY > bounds.top + bounds.height/2;
        position = Number(row.dataset.layoutCell) + Number(after);
      }
      place(from,{index:position});
    }
  });
  editor.addEventListener("click",async event=>{
    const button = event.target.closest("button");
    if (!button || busy) return;
    if (button.hasAttribute("data-layout-cancel")) { exitEditor(); return; }
    if (button.dataset.layoutMove) {
      const from = dragLocation(button,button.dataset.layoutKind);
      const step = button.dataset.layoutMove;
      place(from,{group:from.group,index:from.index+Number(step)},`[data-layout-move="${step}"]:enabled`);
    }
    if (!button.hasAttribute("data-layout-save")) return;
    busy = true;
    button.disabled = true;
    try {
      await api(layoutPath,{method:"PUT",body:JSON.stringify({revision:draft.revision,catalogRevision:draft.catalogRevision,
        groups:draft.groups.map(group=>({key:group.key,cellIds:group.cells.map(cell=>cell.id)}))})});
      if (!host.isConnected) return;
      exitEditor();
      notify("Порядок сохранён.");
      await load();
    } catch (error) { message.textContent = error.message; }
    finally { busy = false; button.disabled = false; }
  });
  void load();
  return scheduleFilters;
}
