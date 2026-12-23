import { categoryColor, categoryKey, categoryName, defaultCategoryColor } from "./learning-cell-category.js";
import { portalIcon } from "./staff-home-ui.js";

export function attachCellCategoryPicker(picker,escape,onCommit) {
  const field = picker.querySelector("[name=category]");
  const list = picker.querySelector("[role=listbox]");
  const toggle = picker.querySelector("[data-category-toggle]");
  let entries = [], choices = [], value = field.value, query = "", active = -1;

  function move(index) {
    active = index;
    for (const [position,option] of Array.from(list.children).entries()) {
      option.toggleAttribute("data-active",position===active);
    }
    const selected = list.children[index];
    if (selected) {
      field.setAttribute("aria-activedescendant",selected.id);
      selected.scrollIntoView({block:"nearest"});
    } else field.removeAttribute("aria-activedescendant");
  }

  function render() {
    const match = categoryKey(query);
    const selected = categoryKey(value);
    choices = entries.filter(entry=>!match || categoryKey(entry.name).includes(match));
    if (match && !choices.some(entry=>categoryKey(entry.name)===match)) {
      choices.push({name:categoryName(query),create:true});
    }
    list.innerHTML = choices.map(({name,color,create},index)=>{
      const checked = categoryKey(name)===selected && !create;
      return `<li id="cell-category-option-${index}" role="option" aria-selected="${checked}" data-category-option="${index}">
        <span class="cell-category-option-book" style="color:${categoryColor(color) ?? defaultCategoryColor}">${portalIcon("library")}</span>
        <span>${create ? `Создать «${escape(name)}»` : escape(name)}</span>
        ${checked ? portalIcon("check") : ""}</li>`;
    }).join("") || '<li role="presentation">Категорий пока нет</li>';
    active = -1;
    field.removeAttribute("aria-activedescendant");
  }

  function open() {
    if (!list.hidden) return;
    query = "";
    list.hidden = false;
    field.setAttribute("aria-expanded","true");
    toggle.setAttribute("aria-expanded","true");
    render();
  }

  function close() {
    if (list.hidden) return;
    list.hidden = true;
    field.value = value;
    field.setAttribute("aria-expanded","false");
    toggle.setAttribute("aria-expanded","false");
    field.removeAttribute("aria-activedescendant");
  }

  function choose(index) {
    if (!choices[index]) return;
    value = choices[index].name;
    close();
    field.focus({preventScroll:true});
    onCommit(field);
  }

  field.addEventListener("click",()=>{
    if (list.hidden) field.select();
    open();
  });
  field.addEventListener("input",()=>{
    open();
    query = field.value;
    render();
  });
  field.addEventListener("keydown",event=>{
    if (event.isComposing) return;
    if (["ArrowDown","ArrowUp"].includes(event.key)) {
      event.preventDefault();
      open();
      if (!choices.length) return;
      const direction = event.key==="ArrowDown" ? 1 : -1;
      const start = active<0 && direction<0 ? 0 : active;
      move((start+direction+choices.length)%choices.length);
    } else if (!list.hidden && event.key==="Enter") {
      event.preventDefault();
      const match = choices.findIndex(entry=>categoryKey(entry.name)===categoryKey(field.value));
      choose(active>=0 ? active : match>=0 ? match : 0);
    } else if (!list.hidden && event.key==="Escape") {
      event.preventDefault();
      close();
    }
  });
  toggle.addEventListener("mousedown",event=>event.preventDefault());
  toggle.addEventListener("click",()=>{
    field.focus({preventScroll:true});
    if (list.hidden) { field.select(); open(); }
    else close();
  });
  list.addEventListener("mousedown",event=>event.preventDefault());
  list.addEventListener("click",event=>{
    const option = event.target.closest("[data-category-option]");
    if (option) choose(Number(option.dataset.categoryOption));
  });
  picker.addEventListener("focusout",event=>{
    if (!picker.contains(event.relatedTarget)) close();
  });

  return {
    update(categories) {
      entries = categories;
      if (!list.hidden) render();
    },
    clear() {
      value = field.value = "";
      close();
    },
  };
}
