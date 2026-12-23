export async function attachAdaptiveVideo(video,{original,stream,mountQuality,signal,status,report}) {
  if (stream?.state!=="ready" || !stream.url) {
    video.src = original;
    return;
  }
  let Hls;
  try { ({default:Hls} = await import("/vendor/hls-light.min.mjs")); }
  catch { /* The browser can still use native HLS or the original file. */ }
  if (signal.aborted) return;

  const listen = {signal};
  const fallback = () => {
    const position = video.currentTime, playing = !video.paused;
    stop();
    if (position>0 || playing) video.addEventListener("loadedmetadata",()=>{
      if (position>0 && Number.isFinite(video.duration)) video.currentTime = Math.min(position,video.duration);
      if (playing) void video.play().catch(()=>{});
    },{...listen,once:true});
    video.src = original;
  };
  let stop = ()=>{};
  let menu;
  let waiting;
  const autoHint = "Видео загружается. Выберите качество «Авто» при нестабильном соединении.";
  const clearWaiting = ()=>clearTimeout(waiting);
  video.addEventListener("waiting",()=>{
    clearWaiting();
    if (!video.paused) waiting = setTimeout(()=>{
      report("buffering");
      if (menu?.value && menu.value!=="-1" && !status.textContent) status.textContent = autoHint;
    },8000);
  },listen);
  for (const name of ["playing","seeking","pause","ended"]) video.addEventListener(name,clearWaiting,listen);
  video.addEventListener("playing",()=>{if (status.textContent===autoHint) status.textContent = "";},listen);
  signal.addEventListener("abort",()=>{clearWaiting();stop();},{once:true});

  if (!Hls?.isSupported()) {
    if (!video.canPlayType("application/vnd.apple.mpegurl")) { video.src = original; return; }
    video.addEventListener("error",()=>{report("error");fallback();},{...listen,once:true});
    video.src = stream.url;
    return;
  }

  let hls;
  try { hls = new Hls({capLevelToPlayerSize:true,startLevel:-1}); }
  catch { report("error"); fallback(); return; }
  const settings = document.createElement("label");
  settings.className = "viewer-video-quality";
  settings.hidden = true;
  menu = document.createElement("select");
  menu.setAttribute("aria-label","Качество видео");
  menu.title = "Качество видео";
  settings.append(menu);
  mountQuality(settings);
  stop = ()=>{settings.remove();hls.destroy();};
  const auto = new Option("Авто","-1");
  let fatalError = null;
  hls.on(Hls.Events.MANIFEST_PARSED,(_event,{levels})=>{
    menu.replaceChildren(auto,...levels.map((level,index)=>new Option(`${Math.min(level.width,level.height)}p`,index)));
    settings.hidden = levels.length<2;
  });
  hls.on(Hls.Events.LEVEL_SWITCHED,(_event,{level})=>{
    const current = hls.levels[level];
    if (current) auto.textContent = `Авто · ${Math.min(current.width,current.height)}p`;
  });
  menu.addEventListener("change",()=>{
    const quality = Number(menu.value);
    if (quality===-1 || fatalError) hls.loadLevel = quality;
    else hls.currentLevel = quality;
    if (menu.value==="-1" && status.textContent===autoHint) status.textContent = "";
    if (menu.value!=="-1" || !fatalError) return;
    const recoverMedia = fatalError===Hls.ErrorTypes.MEDIA_ERROR;
    fatalError = null;
    status.textContent = "";
    if (recoverMedia) hls.recoverMediaError();
    else hls.startLoad(video.currentTime);
  },listen);
  hls.on(Hls.Events.ERROR,(_event,error)=>{
    if (!error.fatal) return;
    report("error");
    if (Number(menu.value)>=0 && menu.value!=="" && !fatalError) {
      fatalError = error.type;
      status.textContent = "Видео остановилось. Выберите качество «Авто», чтобы продолжить.";
      return;
    }
    status.textContent = "Включено исходное видео.";
    fallback();
  });
  try {
    hls.attachMedia(video);
    hls.loadSource(stream.url);
  } catch { report("error"); fallback(); }
}
