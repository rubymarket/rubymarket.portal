import { attachLibraryCellCatalog, renderLibraryCellCatalog } from "./library-cell-catalog-ui.js";

const libraryEscape = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const dateFormat = new Intl.DateTimeFormat("ru-RU",{timeZone:"Asia/Almaty",dateStyle:"short"});
const libraryDate = value => value ? dateFormat.format(new Date(value)) : "—";
const libraryId = encodeURIComponent;
const libraryPublic = "/api/library/items";
function libraryFileLink(id, version) {
  return `${libraryPublic}/${libraryId(id)}/versions/${version}/open`;
}

export function renderLibraryPanel() {
  return `<section class="library-module" id="library-employee">
    ${renderLibraryCellCatalog()}
  </section>`;
}

export function attachLibrary(host, api, {layoutAdmin=false,cellId="",materialId,materialVersion,focusCell=false,focusRequirement=null,searchField,notify,openAssignment}={}) {
  if (!host) return;
  const filterCatalog = attachLibraryCellCatalog(host.querySelector(".library-cell-catalog"),api,libraryEscape,{admin:layoutAdmin,cellId,materialId,materialVersion,focusCell,searchField,notify,openAssignment});
  const status = host.querySelector("[data-library-status]");

  function showStatus(message) {
    status.textContent = message;
    status.classList.toggle("notice-bar",Boolean(message));
  }

  async function load(keepMessage=false) {
    if (!keepMessage) showStatus("Загружаем ознакомления…");
    try {
      const data = await api("/api/library/requirements");
      if (!host.isConnected) return;
      if (!keepMessage) showStatus("");
      host.querySelector("[data-library-requirements]").innerHTML = data.requirements.length ? `<section class="card settings-card">
        <h3>Требуется ознакомление</h3>${data.requirements.map(row => `<article class="library-required" tabindex="-1">
        <div><b>${libraryEscape(row.title)}</b><small>Версия ${row.item_version} · назначено ${libraryDate(row.assigned_at)}
        ${row.due_at ? ` · срок по Алматы ${libraryDate(row.due_at)}` : ""}</small>
        ${row.due_at && Date.parse(row.due_at)<=Date.now() ? '<span class="status warn">Просрочено</span>' : ""}</div>
        <a class="small-btn" href="${libraryFileLink(row.item_id, row.item_version)}" target="_blank" rel="noopener noreferrer">Открыть</a>
        <button type="button" class="small-btn" data-library-action="acknowledge" data-id="${libraryEscape(row.item_id)}" data-version="${row.item_version}">Подтвердить</button></article>`).join("")}</section>` : "";
      if (focusRequirement) {
        const target = [...host.querySelectorAll('[data-library-action="acknowledge"]')].find(button =>
          button.dataset.id===focusRequirement.id && Number(button.dataset.version)===focusRequirement.version);
        focusRequirement = null;
        if (target) target.closest("article").focus();
        else showStatus("Для этого материала больше нет ожидающего подтверждения.");
      }
    } catch (error) { showStatus(error.message); }
  }

  host.addEventListener("click",async event=>{
    const button = event.target.closest('[data-library-action="acknowledge"]');
    if (!button || button.disabled) return;
    const {id,version} = button.dataset;
    button.disabled = true;
    try {
      await api(`${libraryPublic}/${libraryId(id)}/versions/${version}/acknowledge`,{method:"POST",body:"{}"});
      showStatus("Ознакомление подтверждено.");
      await load(true);
    } catch (error) { showStatus(error.message); }
    finally { button.disabled = false; }
  });
  void load();
  return filterCatalog;
}
