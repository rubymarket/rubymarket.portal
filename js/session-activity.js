const activityInterval = 15_000;
const activityEvents = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "input"];
const activityPath = "/api/portal/profile/sessions/activity";

export function watchPortalSession(api, initial, onExpired) {
  let expiryTimer, activityTimer, deadline, busy = false, stopped = false;
  let lastActivity = null, lastSent = 0;

  function scheduleExpiry(remainingMs) {
    deadline = Date.now() + remainingMs;
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => void synchronize(false), remainingMs + 20);
  }

  function queueActivity() {
    if (stopped || busy || activityTimer || lastActivity === null) return;
    activityTimer = setTimeout(() => {
      activityTimer = null;
      if (Date.now() >= deadline) void synchronize(false);
      else void synchronize(true);
    }, Math.max(0, lastSent + activityInterval - Date.now()));
  }

  async function synchronize(activity) {
    if (stopped || busy) return;
    const now = Date.now();
    const ageMs = lastActivity === null ? null : Math.max(0,now - lastActivity);
    if (activity) {
      lastActivity = null;
      if (ageMs === null || ageMs > 30_000) return;
      lastSent = now;
    }
    busy = true;
    try {
      const signal = AbortSignal.timeout(8000);
      const data = activity ? await api(activityPath, { method:"POST", body:JSON.stringify({ ageMs }), keepalive:true, signal })
        : await api("/api/auth/me", { signal });
      if (!stopped && Number.isFinite(data.sessionRemainingMs)) scheduleExpiry(data.sessionRemainingMs);
    } catch (error) {
      if (stopped) return;
      if (error.status === 401 || Date.now() >= deadline) {
        stop();
        onExpired();
      }
    } finally {
      busy = false;
      if (Date.now() < deadline) queueActivity();
    }
  }

  function markActivity(event) {
    if (event.isTrusted) recordActivity();
  }

  function recordActivity() {
    if (stopped || document.visibilityState !== "visible") return;
    lastActivity = Date.now();
    queueActivity();
  }

  function verifyOnReturn() {
    if (document.visibilityState === "visible" && Date.now() >= deadline) void synchronize(false);
  }

  function stop() {
    stopped = true;
    clearTimeout(expiryTimer);
    clearTimeout(activityTimer);
    for (const event of activityEvents) document.removeEventListener(event, markActivity, true);
    document.removeEventListener("visibilitychange", verifyOnReturn);
    window.removeEventListener("pageshow", verifyOnReturn);
  }

  scheduleExpiry(initial);
  for (const event of activityEvents) document.addEventListener(event, markActivity, { capture:true, passive:true });
  document.addEventListener("visibilitychange", verifyOnReturn);
  window.addEventListener("pageshow", verifyOnReturn);
  return { stop, recordActivity };
}
