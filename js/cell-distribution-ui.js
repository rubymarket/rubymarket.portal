import { portalIcon } from "./staff-home-ui.js";

const sides = {assignment:["Назначение","Обязательное обучение"],availability:["Доступность","Самостоятельное изучение в библиотеке"]};
const fields = {departmentIds:"Подразделения",positionIds:"Должности",employeeIds:"Сотрудники"};
const emptyRule = () => ({allEmployees:false,departmentIds:[],positionIds:[],employeeIds:[]});
const initial = () => ({synchronized:true,assignment:emptyRule(),availability:null});
const clone = value => structuredClone(value);
const same = (left,right) => left.allEmployees===right.allEmployees && Object.keys(fields)
  .every(key=>[...left[key]].sort().join("\u0000")===[...right[key]].sort().join("\u0000"));
const count = value => value==null ? "—" : new Intl.NumberFormat("ru-RU").format(value);

export function distributionMarkup({legacy,legacyCombined,legacyScope,locked,escape}) {
  const header = (side,[title,description]) => `<header class="cell-audience-heading" data-audience-heading="${side}">
    ${portalIcon(side==="assignment" ? "learning" : "library")}<div><h4 id="cell-audience-${side}">${title}</h4><p class="hint">${description}</p></div>
    ${side==="availability" ? `<div class="cell-sync-controls" data-audience-sync-label ${legacy ? "hidden" : ""}>
      <span class="cell-material-help cell-sync-help"><span tabindex="0" aria-label="О синхронизации"
        aria-describedby="cell-sync-note">${portalIcon("link")}</span>
        <span id="cell-sync-note" role="tooltip"><strong>Синхронизация распределения</strong>
          <span data-audience-sync-note></span></span></span>
      <input class="cell-sync-switch" type="checkbox" role="switch" aria-label="Синхронизировать назначение и доступность"
        aria-describedby="cell-sync-note" data-audience-sync ${locked ? "disabled" : ""}>
    </div>` : ""}
  </header>`;
  const column = side => `<section class="cell-audience-card" data-audience-side="${side}" aria-labelledby="cell-audience-${side}">
    <fieldset data-audience-edit ${locked ? "disabled" : ""}>
      <label class="cell-audience-all"><input type="checkbox" data-audience-all> Все сотрудники</label>
      ${Object.entries(fields).map(([name,label])=>`<div class="cell-audience-field" data-audience-kind="${name}">
        <strong>${label}</strong>
        <div class="cell-audience-select">
          <div class="cell-audience-tags" data-audience-tags></div>
          <details data-audience-picker><summary aria-label="Выбрать: ${label}"><span aria-hidden="true" class="cell-audience-chevron"></span></summary>
            <div class="cell-audience-options">
              <input type="search" class="field" data-audience-search aria-label="Поиск: ${label}" placeholder="Найти">
              <div class="cell-audience-results" data-audience-results role="group" aria-label="${label}"></div>
              <div class="cell-audience-page" data-audience-directory-page></div>
            </div>
          </details>
        </div>
      </div>`).join("")}
    </fieldset>
    <footer class="cell-audience-footer"><div><strong data-audience-total>—</strong><span>Уникальных сотрудников</span></div>
      <button type="button" class="small-btn" data-audience-preview ${legacy ? "hidden" : ""}>Просмотреть список</button>
    </footer>
  </section>`;
  return `<div data-cell-distribution>
    <div data-audience-legacy ${legacy ? "" : "hidden"}>
      <p>Ячейка использует прежние настройки аудитории.${legacyCombined ? " Подразделение и должность применяются вместе." : ""}
        ${legacyScope ? `<small class="hint">${escape(legacyScope)}</small>` : ""}</p>
      ${locked ? "" : '<button type="button" class="small-btn" data-audience-upgrade>Изменить распределение</button>'}
    </div>
    <div class="cell-audience-rows" data-audience-rows ${legacyCombined ? "hidden" : ""}>
      ${Object.entries(sides).map(([side,labels])=>header(side,labels)+column(side)).join("")}
      <span class="cell-audience-arrow" aria-hidden="true">→</span>
    </div>
    <p class="hint" data-audience-status role="status"></p>
    <dialog class="shop-dialog cell-audience-dialog" data-audience-preview-dialog aria-labelledby="cell-audience-preview-title">
      <div class="section-title"><h4 id="cell-audience-preview-title"></h4><button type="button" class="small-btn" data-audience-close>Закрыть</button></div>
      <p data-audience-preview-count></p>
      <input type="search" class="field" aria-label="Поиск по аудитории" placeholder="Найти сотрудника" data-audience-preview-search>
      <p role="status" data-audience-preview-status></p>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th scope="col">Сотрудник</th><th scope="col">Подразделение</th><th scope="col">Должность</th></tr></thead>
        <tbody data-audience-preview-entries></tbody>
      </table></div>
      <div class="cell-audience-page" data-audience-preview-page></div>
    </dialog>
    <dialog class="shop-dialog" data-audience-sync-dialog aria-labelledby="cell-audience-sync-title">
      <h4 id="cell-audience-sync-title">Включить синхронизацию?</h4>
      <p>Текущие настройки доступности отличаются от настроек назначения. При включении синхронизации настройки доступности будут заменены настройками назначения.</p>
      <p data-audience-sync-counts></p>
      <div class="library-actions"><button type="button" class="small-btn" data-audience-close>Отмена</button>
        <button type="button" class="btn" data-audience-confirm-sync>Включить синхронизацию</button></div>
    </dialog>
  </div>`;
}

export function attachDistribution(root,{version,locked,send,escape,modified}) {
  let legacy = Boolean(version && !version.distribution);
  let state = clone(version?.distribution ?? version?.legacyDistribution ?? initial());
  let totals = null, countRequest = 0, countTimer, previewRequest = 0, previewTimer, previewSide;
  const names = Object.fromEntries(Object.keys(fields).map(key=>[key,new Map()]));
  const pickerRequests = new WeakMap(), pickerTimers = new WeakMap();
  const find = selector => root.querySelector(selector);
  const sync = find("[data-audience-sync]");
  const dialog = find("[data-audience-preview-dialog]");
  const status = find("[data-audience-status]");
  const current = side => side==="availability" && !state.synchronized ? state.availability : state.assignment;
  const sideOf = node => node.closest("[data-audience-side]").dataset.audienceSide;
  const kindOf = node => node.closest("[data-audience-kind]").dataset.audienceKind;
  const body = () => clone(state);
  const label = row => [row.name,row.department,row.position].filter(Boolean).join(" · ");
  const details = row => [row.department,row.position].filter(Boolean).join(" · ");

  function tags(field) {
    const side = sideOf(field), kind = kindOf(field);
    const editing = !(locked || legacy || side==="availability" && state.synchronized || current(side).allEmployees);
    const ids = current(side)[kind];
    const lookup = names[kind];
    field.querySelector("[data-audience-tags]").innerHTML = ids.length ? ids.map(id=>{
      const row = lookup.get(id);
      const name = row ? label(row)+(row.active ? "" : " · В архиве") : "Выбранная запись";
      return `<span class="cell-audience-tag"><span>${escape(name)}</span>${editing ? `<button type="button"
        data-audience-remove="${escape(id)}" aria-label="Убрать: ${escape(name)}">×</button>` : ""}</span>`;
    }).join("")+(editing && ids.length>1 ? '<button type="button" class="small-btn" data-audience-clear>Очистить</button>' : "")
      : '<span class="hint">Ничего не выбрано</span>';
    const picker = field.querySelector("details");
    picker.hidden = !editing;
    if (!editing) picker.open = false;
    picker.querySelectorAll("[data-audience-pick]").forEach(button=>{
      const chosen = current(side)[kind].includes(button.dataset.audiencePick);
      button.setAttribute("aria-pressed",String(chosen));
    });
  }

  function paint() {
    sync.checked = state.synchronized;
    root.toggleAttribute("data-audience-synchronized", !legacy && state.synchronized);
    sync.title = state.synchronized ? "Отключить синхронизацию" : "Включить синхронизацию";
    find("[data-audience-sync-note]").textContent = state.synchronized ?
      "Включена. Доступность повторяет назначение, список сотрудников можно открыть в обеих колонках. При отключении текущая аудитория библиотеки сохранится и станет редактируемой." :
      "Отключена. Аудитории настраиваются независимо. При включении доступность повторит назначение. Если правила различаются, портал запросит подтверждение.";
    for (const column of root.querySelectorAll("[data-audience-side]")) {
      const side = column.dataset.audienceSide;
      column.toggleAttribute("data-audience-linked",side==="availability" && state.synchronized);
      column.querySelector("[data-audience-all]").checked = current(side).allEmployees;
      column.querySelector("[data-audience-edit]").disabled = locked || legacy || side==="availability" && state.synchronized;
    }
    root.querySelectorAll("[data-audience-kind]").forEach(tags);
  }

  function showCounts() {
    for (const column of root.querySelectorAll("[data-audience-side]")) {
      column.querySelector("[data-audience-total]").textContent = count(totals?.[column.dataset.audienceSide]);
    }
  }

  async function loadCounts() {
    if (!root.isConnected || legacy) return;
    const ticket = ++countRequest;
    try {
      const data = await send("/distribution/preview","POST",{distribution:body()});
      if (!root.isConnected || ticket!==countRequest) return;
      totals = data.totals;
      showCounts();
      status.textContent = data.limited ? "Количество и список показаны в пределах ваших прав просмотра." : "";
      root.querySelectorAll("[data-audience-preview]").forEach(button=>{ button.disabled=false; });
    } catch (error) {
      if (!root.isConnected || ticket!==countRequest) return;
      totals = null;
      showCounts();
      status.textContent = error.message;
      root.querySelectorAll("[data-audience-preview]").forEach(button=>{ button.disabled=error.status===403; });
    }
  }

  function change() {
    modified();
    paint();
    totals = null;
    ++countRequest;
    showCounts();
    clearTimeout(countTimer);
    countTimer = setTimeout(loadCounts,180);
  }

  async function labels() {
    await Promise.all(Object.keys(fields).map(async kind=>{
      const selected = [...new Set([...current("assignment")[kind],...current("availability")[kind]])];
      if (!selected.length) return;
      try {
        const data = await send("/distribution/directory","POST",{kind,selected,labelsOnly:true});
        data.selected.forEach(row=>names[kind].set(row.id,row));
      } catch { /* Unavailable labels can still be removed by an authorized editor. */ }
    }));
    if (root.isConnected) paint();
  }

  const paging = (dataset,page) => [
    ...(page.offset ? [[Math.max(0,page.offset-25),"Назад"]] : []),
    ...(page.next!=null ? [[page.next,"Далее"]] : []),
  ].map(([offset,text])=>`<button type="button" class="small-btn" ${dataset}="${offset}">${text}</button>`).join("");

  async function directory(picker,offset=0) {
    if (!picker.open || !root.isConnected) return;
    const request = (pickerRequests.get(picker) ?? 0)+1;
    pickerRequests.set(picker,request);
    const side = sideOf(picker), kind = kindOf(picker);
    const results = picker.querySelector("[data-audience-results]");
    const nav = picker.querySelector("[data-audience-directory-page]");
    results.textContent = "Загрузка…";
    nav.replaceChildren();
    try {
      const q = picker.querySelector("[data-audience-search]").value;
      const page = await send("/distribution/directory","POST",{kind,q,offset});
      if (!picker.open || pickerRequests.get(picker)!==request || !root.isConnected) return;
      for (const row of page.rows) names[kind].set(row.id,row);
      results.innerHTML = page.rows.length ? page.rows.map(row=>`<button type="button" class="cell-audience-option"
        data-audience-pick="${escape(row.id)}" aria-pressed="${current(side)[kind].includes(row.id)}"><span>${escape(row.name)}
        ${details(row) ? `<small>${escape(details(row))}</small>` : ""}</span><span aria-hidden="true" class="cell-audience-check"></span></button>`).join("")
        : '<p class="hint">Совпадений нет.</p>';
      nav.innerHTML = paging("data-audience-directory-offset",page);
    } catch (error) {
      if (pickerRequests.get(picker)===request) results.textContent = error.message;
    }
  }

  async function preview(offset=0) {
    const ticket = ++previewRequest;
    const message = dialog.querySelector("[data-audience-preview-status]");
    const rowHolder = dialog.querySelector("[data-audience-preview-entries]");
    const pages = dialog.querySelector("[data-audience-preview-page]");
    const q = dialog.querySelector("[data-audience-preview-search]").value;
    message.textContent = "Загрузка…";
    try {
      const data = await send("/distribution/preview","POST",{distribution:body(),side:previewSide,q,offset});
      if (!dialog.open || ticket!==previewRequest || !root.isConnected) return;
      const page = data.page;
      totals = data.totals;
      showCounts();
      dialog.querySelector("[data-audience-preview-count]").textContent = `${count(totals[previewSide])} в аудитории${data.limited ? " в пределах прав просмотра" : ""}`;
      rowHolder.innerHTML = page.rows.map(row=>`<tr><td>${escape(row.name)}</td><td>${escape(row.department || "—")}</td>
        <td>${escape(row.position || "—")}</td></tr>`).join("");
      pages.innerHTML = paging("data-audience-preview-offset",page);
      message.textContent = page.rows.length ? "" : "Совпадений нет.";
    } catch (error) {
      if (ticket!==previewRequest) return;
      rowHolder.replaceChildren();
      pages.replaceChildren();
      message.textContent = error.message;
    }
  }

  function enableSync() {
    state.synchronized = true;
    state.availability = null;
    change();
  }

  root.addEventListener("change",event=>{
    const target = event.target;
    if (target===sync) {
      if (!sync.checked) {
        state.availability = clone(state.assignment);
        state.synchronized = false;
        change();
      } else if (same(state.assignment,state.availability)) enableSync();
      else {
        sync.checked = false;
        find("[data-audience-sync-counts]").textContent = totals ?
          `Аудитория библиотеки: ${count(totals.availability)} → ${count(totals.assignment)}` : "";
        find("[data-audience-sync-dialog]").showModal();
      }
    } else if (target.matches("[data-audience-all]")) {
      current(sideOf(target)).allEmployees = target.checked;
      change();
    }
  });

  root.addEventListener("toggle",event=>{
    const picker = event.target;
    if (picker.matches("[data-audience-picker]") && picker.open) {
      root.querySelectorAll("[data-audience-picker][open]").forEach(other=>{ if (other!==picker) other.open=false; });
      void directory(picker);
    }
  },true);

  root.addEventListener("input",event=>{
    const target = event.target;
    if (target.matches("[data-audience-search]")) {
      const picker = target.closest("details");
      pickerRequests.set(picker,(pickerRequests.get(picker) ?? 0)+1);
      clearTimeout(pickerTimers.get(picker));
      pickerTimers.set(picker,setTimeout(()=>void directory(picker),180));
    }
    if (target.matches("[data-audience-preview-search]")) {
      ++previewRequest;
      clearTimeout(previewTimer);
      previewTimer = setTimeout(()=>void preview(),180);
    }
  });

  root.addEventListener("keydown",event=>{
    if (event.key==="Enter" && event.target.matches('input[type="search"]')) event.preventDefault();
  });

  root.addEventListener("click",event=>{
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-audience-upgrade")) {
      legacy = false;
      find("[data-audience-legacy]").hidden = true;
      find("[data-audience-sync-label]").hidden = false;
      find("[data-audience-rows]").hidden = false;
      root.querySelectorAll("[data-audience-preview]").forEach(button=>{ button.hidden = false; });
      change();
    } else if (button.hasAttribute("data-audience-close")) {
      button.closest("dialog").close();
    } else if (button.hasAttribute("data-audience-confirm-sync")) {
      button.closest("dialog").close();
      enableSync();
    } else if (button.hasAttribute("data-audience-preview")) {
      previewSide = sideOf(button);
      dialog.querySelector("h4").textContent = `Аудитория · ${sides[previewSide][0]}`;
      dialog.querySelector("[data-audience-preview-search]").value = "";
      dialog.querySelector("[data-audience-preview-entries]").replaceChildren();
      dialog.querySelector("[data-audience-preview-page]").replaceChildren();
      dialog.querySelector("[data-audience-preview-count]").textContent = "";
      dialog.showModal();
      void preview();
    } else if (button.hasAttribute("data-audience-preview-offset")) {
      void preview(Number(button.dataset.audiencePreviewOffset));
    } else if (button.hasAttribute("data-audience-directory-offset")) {
      void directory(button.closest("details"),Number(button.dataset.audienceDirectoryOffset));
    } else if (button.matches("[data-audience-pick],[data-audience-remove],[data-audience-clear]")) {
      const kind = kindOf(button), rule = current(sideOf(button));
      const id = button.dataset.audiencePick ?? button.dataset.audienceRemove;
      if (button.hasAttribute("data-audience-clear")) rule[kind] = [];
      else if (rule[kind].includes(id)) rule[kind] = rule[kind].filter(entry=>entry!==id);
      else rule[kind] = [...rule[kind],id];
      const field = button.closest("[data-audience-kind]");
      change();
      if (!button.isConnected) field.querySelector("summary")?.focus({preventScroll:true});
    }
  });
  paint();
  return {
    read:()=>legacy ? undefined : body(),
    wake() { void labels(); void loadCounts(); },
  };
}
