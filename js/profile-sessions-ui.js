const endpoint = "/api/portal/profile/sessions";
const moment = new Intl.DateTimeFormat("ru-RU", { timeZone:"Asia/Almaty", dateStyle:"medium", timeStyle:"short" });

export function attachProfileSessions(section, api, escape) {
  const list = section.querySelector("[data-profile-sessions]");
  const status = section.querySelector("[data-session-status]");
  const closeOthers = section.querySelector('[data-revoke-session="others"]');
  let busy = false;

  async function load(message = "") {
    const { sessions } = await api(endpoint);
    if (!section.isConnected) return;
    list.innerHTML = sessions.map(session => `<li>
      <div><strong>${escape(session.clientLabel || "Сеанс портала")}</strong>
        ${session.current ? '<span class="status ok">Текущий сеанс</span>' : ""}
        <small>Вход ${escape(moment.format(new Date(session.signedInAt)))}</small>
        <small>Последняя активность ${escape(moment.format(new Date(session.lastSeenAt)))}</small></div>
      ${session.current ? "" : `<button class="small-btn" type="button" data-revoke-session="${escape(session.id)}"
        aria-label="Завершить сеанс · ${escape(session.clientLabel || "Сеанс портала")} · ${escape(moment.format(new Date(session.signedInAt)))}">Завершить</button>`}
    </li>`).join("");
    closeOthers.hidden = sessions.every(session => session.current);
    status.textContent = message;
  }

  async function refresh() {
    if (!section.open || busy) return;
    busy = true;
    status.textContent = "Загружаем сеансы…";
    try { await load(); }
    catch (error) { status.textContent = error.message; }
    finally { busy = false; }
  }
  section.addEventListener("toggle", refresh);

  section.addEventListener("click", async event => {
    const button = event.target.closest("[data-revoke-session]");
    if (!button || busy) return;
    const { revokeSession } = button.dataset;
    if (revokeSession === "others" && !confirm("Завершить все другие сеансы портала?")) return;
    busy = true;
    button.disabled = true;
    try {
      const { revoked } = await api(`${endpoint}/${encodeURIComponent(revokeSession)}`, { method:"DELETE" });
      await load(revoked ? "Сеансы завершены." : "Сеанс уже завершён.");
      if (section.isConnected) (closeOthers.hidden ? section.querySelector("summary") : closeOthers).focus();
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; busy = false; }
  });
  return refresh;
}
