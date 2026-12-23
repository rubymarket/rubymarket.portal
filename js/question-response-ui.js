export function renderQuestionResponse(question, name, escape, required = false) {
  const type = question.questionType ?? question.type;
  const options = question.options;
  if (type === "sequence" || type === "matching") {
    const matching = type === "matching";
    const choices = matching ? question.matches : options;
    const available = choices.map((value,index) => `<option value="${index}">${escape(value)}</option>`).join("");
    return `<p class="hint">${matching ? "Подберите пару для каждого пункта." : "Выберите действие для каждой позиции."}</p>
      <div class="form-grid">${options.map((option,index) => `<label class="form-field">
        <span id="${escape(name)}-label-${index}">${matching ? escape(option) : `Позиция ${index + 1}`}</span>
        <select class="select" name="${escape(name)}" aria-labelledby="${escape(name)}-label-${index}" data-question-choice ${required ? "required" : ""}>
          <option value="">Выберите вариант</option>${available}</select></label>`).join("")}</div>`;
  }
  const multiple = type === "multi_choice";
  return `${multiple ? '<p class="hint">Выберите все подходящие варианты.</p>' : ""}
    <div class="staff-test-options">${options.map((option,index) => `<label>
      <input type="${multiple ? "checkbox" : "radio"}" name="${escape(name)}" value="${index}" ${required && !multiple ? "required" : ""}>
      <span>${escape(option)}</span></label>`).join("")}</div>`;
}

export function readQuestionResponse(fieldset, type) {
  const picks = [...fieldset.querySelectorAll("[data-question-choice]")];
  if (picks.length) return picks.map(pick => pick.value === "" ? null : Number(pick.value));
  const checked = [...fieldset.querySelectorAll("input:checked")].map(input => Number(input.value));
  return type === "multi_choice" ? checked : checked[0];
}

export function questionResponseText(type, key, answer) {
  const picked = Array.isArray(answer) ? answer : [answer];
  const options = key.options || [];
  if (type === "matching") return picked.map((index,left) =>
    `${options[left] ?? "—"} → ${Number.isInteger(index) ? key.matches?.[index] ?? "—" : "—"}`).join(", ");
  return picked.map(index => Number.isInteger(index) ? options[index] ?? index : index ?? "—").join(type === "sequence" ? " → " : ", ");
}
