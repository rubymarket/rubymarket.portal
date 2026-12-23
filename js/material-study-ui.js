export function studyViewId() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(byte=>byte.toString(16).padStart(2,"0")).join("");
}
const maxPosition=86_400_000;

export function renderStudyMaterial({mediaType,url,name},escape) {
  const src = escape(url);
  let viewer = "";
  if (mediaType === "application/pdf" || mediaType === "text/plain") {
    viewer = `<iframe class="material-viewer-pdf" data-study-preview src="${src}" title="${escape(name)}"></iframe>`;
  } else if (["video/mp4","video/webm"].includes(mediaType)) {
    viewer = `<video class="material-viewer-video" data-study-preview controls playsinline preload="metadata" src="${src}"></video>`;
  } else if (["audio/mpeg","audio/wav"].includes(mediaType)) {
    viewer = `<audio class="material-viewer-audio" data-study-preview controls preload="metadata" src="${src}"></audio>`;
  } else if (["image/png","image/jpeg","image/webp"].includes(mediaType)) {
    viewer = `<img class="material-viewer-image" data-study-preview src="${src}" alt="${escape(name)}">`;
  }
  if (!viewer) return `<div class="material-download-card"><a class="btn" href="${src}" download>Скачать материал</a></div>`;
  return `<div class="material-viewer">${viewer}</div>
    <p class="material-viewer-meta"><a href="${src}" target="_blank" rel="noopener noreferrer">Открыть в отдельной вкладке</a></p>`;
}

export function trackStudyMaterial(host,endpoint,api) {
  const preview = host.querySelector("[data-study-preview]");
  const media = preview instanceof HTMLMediaElement;
  const events = new AbortController();
  const listen = {signal:events.signal};
  let ready = media ? !preview.paused && preview.readyState >= 3 : Boolean(preview?.complete && preview.naturalWidth);
  let runningSince = null, measured = 0, saved = 0, saving = false;

  function sample() {
    const now = performance.now();
    if (runningSince !== null) measured += now - runningSince;
    runningSince = ready && !document.hidden && host.isConnected ? now : null;
  }
  async function checkpoint(closed = false, keepalive = false) {
    sample();
    const seconds = Math.min(86_400,Math.floor(measured/1000));
    if (!closed && (seconds <= saved || saving && !keepalive)) return;
    if (!keepalive) saving = true;
    try {
      const position=closed && media && preview.readyState>=1
        ? Math.min(maxPosition,Math.round(preview.currentTime*1000)) : undefined;
      const result = await api(endpoint,{method:"POST",keepalive,body:JSON.stringify({seconds,closed,position})});
      saved = Math.max(saved,seconds);
      if (!result.active) stopTracking();
    } catch (error) {
      if ([401,403,404].includes(error.status)) stopTracking();
      if (closed && !keepalive) throw error;
    } finally {
      if (!keepalive) saving = false;
    }
  }
  function stopTracking() {
    clearInterval(interval);
    events.abort();
    runningSince = null;
    ready = false;
  }
  function changed(active) {
    ready = active;
    sample();
  }
  const interval = setInterval(() => { void checkpoint(); },15000);
  if (media) {
    preview.addEventListener("playing",() => changed(true),listen);
    for (const name of ["pause","waiting","seeking","ended","error","emptied"]) {
      preview.addEventListener(name,() => { changed(false); void checkpoint(); },listen);
    }
  } else if (preview) {
    preview.addEventListener("load",() => changed(true),listen);
    preview.addEventListener("error",() => changed(false),listen);
  }
  document.addEventListener("visibilitychange",() => { sample(); if (document.hidden) void checkpoint(false,true); },listen);
  window.addEventListener("pagehide",event => { void checkpoint(!event.persisted,true); },listen);
  sample();
  return async () => {
    if (events.signal.aborted) return;
    if (media) preview.pause();
    await checkpoint(true);
    stopTracking();
  };
}
