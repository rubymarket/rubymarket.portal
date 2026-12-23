const certificateEmployeePath = "/api/learning/certificates";
const certificateManagerPath = "/api/learning/manage/certificates";
const certificateDateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "Asia/Almaty" });
const certificateDate = value => value ? certificateDateFormat.format(new Date(value)) : "—";
const certificatePrintPath = serial => `${certificateEmployeePath}/${encodeURIComponent(serial)}/print`;

export function renderCertificateLink(serial) {
  return /^RM-[0-9A-F]{24}$/.test(serial || "")
    ? `<a class="small-btn" href="${certificatePrintPath(serial)}" target="_blank" rel="noopener">Открыть сертификат</a>` : "";
}

export function renderProfileCertificates() {
  return `<section class="card settings-card" data-profile-certificates><h2>Сертификаты</h2>
    <p role="status" data-certificate-feedback></p><div data-certificate-entries></div></section>`;
}

export async function loadProfileCertificates(host, api, escape, offset = 0) {
  const feedback = host.querySelector("[data-certificate-feedback]");
  const entries = host.querySelector("[data-certificate-entries]");
  feedback.textContent = "Загружаем сертификаты…";
  entries.inert = true;
  try {
    const data = await api(`${certificateEmployeePath}?offset=${offset}`);
    if (!host.isConnected) return;
    entries.innerHTML = data.entries.length ? `<ul class="certificate-profile-list">${data.entries.map(row => `<li>
      <div><strong>${escape(row.course_title)}</strong><small>${certificateDate(row.completed_at)} · версия ${row.course_version} · ${escape(row.serial)}</small></div>
      ${row.revoked_at ? '<span class="status warn">Отозван</span>' : renderCertificateLink(row.serial)}</li>`).join("")}</ul>
      ${certificatePageButtons(offset, data.nextOffset)}` : "<p>Выданных сертификатов пока нет.</p>";
    feedback.textContent = "";
    const pager = entries.querySelector("[data-certificate-pager]");
    if (pager) pager.addEventListener("click", event => {
      const button = event.target.closest("[data-certificate-offset]");
      if (button) void loadProfileCertificates(host, api, escape, Number(button.dataset.certificateOffset));
    });
  } catch (error) { feedback.textContent = error.message; }
  finally { entries.inert = false; }
}

function certificatePageButtons(offset, nextOffset) {
  if (!offset && nextOffset === null) return "";
  return `<div class="certificate-controls" data-certificate-pager aria-label="Страницы сертификатов">
    ${offset ? `<button class="small-btn" type="button" data-certificate-offset="${Math.max(0, offset - 30)}">Назад</button>` : ""}
    ${nextOffset !== null ? `<button class="small-btn" type="button" data-certificate-offset="${nextOffset}">Дальше</button>` : ""}
  </div>`;
}

export function renderCertificateManagement() {
  return `<section class="card settings-card">
    <p>Настройте автоматическую выдачу за будущие завершения выбранной версии. За уже завершённое обучение выдайте сертификат вручную.</p>
    <label class="form-field"><span>Курс или маршрут и версия</span><select class="select" data-certificate-version disabled>
      <option value="">Загрузка опубликованных версий…</option></select></label>
    <div data-certificate-policy></div><p role="status" data-certificate-feedback></p>
  </section>
  <section class="card settings-card" data-certificate-results hidden>
    <h3>Выданные сертификаты и завершения</h3>
    <form class="certificate-controls" data-certificate-search>
      <label class="form-field"><span>Поиск по ФИО, ID сотрудника или номеру сертификата</span>
        <input class="field" name="query" type="search" maxlength="140"></label>
      <button class="small-btn">Найти</button>
    </form>
    <p role="status" data-certificate-results-feedback></p><div data-certificate-entries></div>
  </section>`;
}

export async function attachCertificateManagement(host, api, escape) {
  const select = host.querySelector("[data-certificate-version]");
  const feedback = host.querySelector("[data-certificate-feedback]");
  const policy = host.querySelector("[data-certificate-policy]");
  const results = host.querySelector("[data-certificate-results]");
  const search = results.querySelector("[data-certificate-search]");
  const resultFeedback = results.querySelector("[data-certificate-results-feedback]");
  const entries = results.querySelector("[data-certificate-entries]");
  let versions = [];
  let resultNumber = 0;
  let pageOffset = 0;
  let query = "";
  const selected = () => select.value === "" ? null : versions[Number(select.value)];

  async function loadResults(offset, message = "") {
    const version = selected();
    if (!version) return;
    const number = ++resultNumber;
    const params = new URLSearchParams({ courseId: version.course_id, version: version.version, offset, q: query });
    entries.inert = true;
    resultFeedback.textContent = message || "Загружаем результаты…";
    try {
      const data = await api(`${certificateManagerPath}/results?${params}`);
      if (number !== resultNumber || !host.isConnected) return;
      pageOffset = offset;
      entries.innerHTML = data.entries.length ? `<div class="table-wrap"><table><thead><tr>
        <th>Сотрудник</th><th>Дата завершения</th><th>Сертификат</th><th>Действие</th></tr></thead><tbody>
        ${data.entries.map(row => `<tr><td>${escape(row.full_name)}<small>${escape(row.employee_id)}</small></td>
          <td>${certificateDate(row.completed_at)}</td>
          <td>${row.serial ? `<span class="status ${row.revoked_at ? "warn" : "ok"}">${row.revoked_at ? "Отозван" : "Выдан"}</span>
            <small>${escape(row.serial)}</small>` : "Ожидает выдачи"}</td>
          <td>${row.serial && !row.revoked_at ? `<details><summary>Отозвать</summary>
            <form class="certificate-revoke-form" data-certificate-revoke="${escape(row.serial)}"><label class="form-field">
              <span>Причина отзыва</span><textarea class="field" name="reason" maxlength="500" required rows="2"></textarea></label>
              <button class="small-btn">Подтвердить отзыв</button></form></details>` :
            row.eligible ? `<button class="small-btn" data-certificate-issue="${escape(row.id)}" type="button">${row.serial ? "Выдать заново" : "Выдать"}</button>` : "Обучение не завершено"}</td></tr>`).join("")}
          </tbody></table></div>${certificatePageButtons(offset, data.nextOffset)}` : "<p>Подходящих завершений пока нет.</p>";
      resultFeedback.textContent = message;
    } catch (error) {
      if (number === resultNumber) { entries.innerHTML = ""; resultFeedback.textContent = error.message; }
    } finally { if (number === resultNumber) entries.inert = false; }
  }

  function showSelection() {
    const version = selected();
    results.hidden = !version;
    policy.innerHTML = version ? `<form class="certificate-controls" data-certificate-policy-form>
      <label class="check-field"><input type="checkbox" name="enabled" ${version.enabled ? "checked" : ""}> Выдавать автоматически при завершении</label>
      <button class="small-btn">Сохранить настройку</button></form>` : "";
    search.reset();
    query = "";
    entries.innerHTML = "";
    if (version) void loadResults(0);
  }

  select.addEventListener("change", () => { feedback.textContent = ""; showSelection(); });
  policy.addEventListener("submit", async event => {
    event.preventDefault();
    const version = selected();
    const form = event.target;
    const button = form.querySelector("button");
    select.disabled = button.disabled = true;
    feedback.textContent = "Сохраняем настройку…";
    try {
      Object.assign(version, await api(`${certificateManagerPath}/policy`, { method: "PUT", body: JSON.stringify({
        courseId: version.course_id, courseVersion: version.version, enabled: form.elements.enabled.checked, revision: version.revision,
      }) }));
      feedback.textContent = version.enabled ? "Автоматическая выдача включена." : "Автоматическая выдача отключена.";
    } catch (error) {
      form.elements.enabled.checked = Boolean(version.enabled);
      feedback.textContent = error.message;
    } finally { select.disabled = button.disabled = false; }
  });

  search.addEventListener("submit", event => {
    event.preventDefault();
    query = search.elements.query.value.trim();
    void loadResults(0);
  });
  async function changeCertificate(action, body, button) {
    select.disabled = button.disabled = true;
    search.inert = entries.inert = true;
    resultFeedback.textContent = action === "issue" ? "Выдаём сертификат…" : "Отзываем сертификат…";
    try {
      await api(`${certificateManagerPath}/${action}`, { method: "POST", body: JSON.stringify(body) });
      await loadResults(pageOffset, action === "issue" ? "Сертификат выдан." : "Сертификат отозван.");
    } catch (error) { resultFeedback.textContent = error.message; }
    finally { select.disabled = button.disabled = search.inert = entries.inert = false; }
  }
  entries.addEventListener("click", event => {
    const page = event.target.closest("[data-certificate-offset]");
    if (page) { void loadResults(Number(page.dataset.certificateOffset)); return; }
    const button = event.target.closest("[data-certificate-issue]");
    if (button) void changeCertificate("issue", { assignmentId: button.dataset.certificateIssue }, button);
  });
  entries.addEventListener("submit", event => {
    event.preventDefault();
    const form = event.target;
    void changeCertificate("revoke", { serial: form.dataset.certificateRevoke, reason: form.elements.reason.value }, form.querySelector("button"));
  });

  try {
    ({ versions } = await api(certificateManagerPath));
    if (!host.isConnected) return;
    select.innerHTML = versions.length ? versions.map((item, index) => `<option value="${index}">${escape(item.title)}
      · ${item.course_type === "route" ? "маршрут" : "курс"} · версия ${item.version}${item.status === "archived" ? " · архив" : ""}</option>`).join("")
      : '<option value="">Опубликованных курсов и маршрутов пока нет</option>';
    select.disabled = !versions.length;
    showSelection();
  } catch (error) { feedback.textContent = error.message; }
}
