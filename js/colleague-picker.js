export function renderColleaguePicker(id, label) {
  return `<div class="colleague-picker" data-colleague-picker>
    <label class="form-field"><span>${label}</span>
      <input class="field" type="search" data-colleague-input aria-controls="${id}" placeholder="Начните вводить ФИО" maxlength="140" autocomplete="off" required></label>
    <small class="colleague-selected" data-colleague-selected hidden></small>
    <div class="colleague-suggestions" data-colleague-suggestions hidden>
      <p data-colleague-status role="status"></p>
      <div id="${id}" class="colleague-matches" data-colleague-matches role="group" aria-label="Найденные сотрудники"></div>
    </div>
  </div>`;
}

export function colleagueDetails(recipient) {
  return [recipient.department,recipient.position,recipient.needsId ? `ID в портале: ${recipient.id}` : ""].filter(Boolean).join(" · ");
}

export function attachColleaguePicker(form, { api, endpoint, escape, onChange }) {
  const picker = form.querySelector("[data-colleague-picker]");
  const input = picker.querySelector("[data-colleague-input]");
  const suggestions = picker.querySelector("[data-colleague-suggestions]");
  const matches = picker.querySelector("[data-colleague-matches]");
  const status = picker.querySelector("[data-colleague-status]");
  const selected = picker.querySelector("[data-colleague-selected]");
  let recipient = null, items = [], request = 0, timer;

  function close() {
    ++request;
    clearTimeout(timer);
    suggestions.hidden = true;
  }

  function clear() {
    recipient = null;
    items = [];
    matches.replaceChildren();
    status.textContent = "";
    selected.textContent = "";
    selected.hidden = true;
    close();
    onChange(null);
  }

  form.addEventListener("reset", clear);
  picker.addEventListener("focusout", event => {
    if (!picker.contains(event.relatedTarget)) close();
  });
  picker.addEventListener("keydown", event => {
    if (suggestions.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      input.focus();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const buttons = [...matches.querySelectorAll("button")];
      if (!buttons.length) return;
      event.preventDefault();
      const current = buttons.indexOf(document.activeElement);
      const index = event.key === "ArrowDown" ? Math.min(current + 1, buttons.length - 1) : current - 1;
      (buttons[index] || input).focus();
    }
  });
  input.addEventListener("focus", () => {
    if (!recipient && (items.length || status.textContent)) suggestions.hidden = false;
  });
  input.addEventListener("input", () => {
    clear();
    const query = input.value.trim();
    if (query.length < 2) return;
    const search = request;
    timer = setTimeout(async () => {
      try {
        const data = await api(`${endpoint}?${new URLSearchParams({ q: query })}`);
        if (search !== request || !picker.isConnected) return;
        items = data.items;
        matches.innerHTML = items.map((item, index) => {
          const details = colleagueDetails(item);
          return `<button class="small-btn" type="button" data-colleague-index="${index}">
            <strong>${escape(item.name)}</strong>${details ? `<small>${escape(details)}</small>` : ""}</button>`;
        }).join("");
        status.textContent = items.length ? "Выберите коллегу из списка." : "Совпадений не найдено.";
        suggestions.hidden = false;
      } catch (error) {
        if (search !== request || !picker.isConnected) return;
        status.textContent = error.message;
        suggestions.hidden = false;
      }
    }, 180);
  });
  matches.addEventListener("click", event => {
    const button = event.target.closest("[data-colleague-index]");
    if (!button) return;
    recipient = items[Number(button.dataset.colleagueIndex)];
    input.value = recipient.name;
    selected.textContent = colleagueDetails(recipient);
    selected.hidden = !selected.textContent;
    items = [];
    matches.replaceChildren();
    status.textContent = "";
    close();
    onChange(recipient);
  });

  return { close, selected() {
    if (recipient) return recipient;
    input.focus();
    status.textContent = "Выберите коллегу из списка.";
    suggestions.hidden = false;
    return null;
  } };
}
