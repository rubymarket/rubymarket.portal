import { openScormPlayer } from "./scorm-player-ui.js";
import { createContentViewer, viewerIcon } from "./content-viewer-ui.js";
import { attachAdaptiveVideo } from "./adaptive-video-ui.js";

export function cellMaterialStudyUrl(href) {
  const url = new URL(href,location.origin);
  url.pathname = url.pathname.replace(/\/open$/,"/study");
  return url.pathname+url.search;
}

export async function openCellMaterial({api,href,displayTitle,refresh=async()=>{},toast=()=>{},recordActivity=()=>{}}) {
  const endpoint = cellMaterialStudyUrl(href);
  const {format,title,dimension,pages,watched,completed,opened,position:bookmark,inlineText,stream} = await api(endpoint);
  if (format==="scorm") return openScormPlayer({api,endpoint,displayTitle:displayTitle || title,refresh,toast,recordActivity});
  const initialPosition=bookmark ?? (format==="video" ? null : pages?.at(-1));
  const detail=format==="video" && initialPosition!=null
    ? `Позиция ${Math.floor(initialPosition/60000)}:${String(Math.floor(initialPosition/1000)%60).padStart(2,"0")}`
    : initialPosition!=null && dimension ? `${format==="slides" ? "Слайд" : "Страница"} ${initialPosition} из ${dimension}` : "";
  const viewer=createContentViewer(displayTitle || title,{format});
  const {dialog,content,close}=viewer;
  const wasStarted=opened || initialPosition!=null || watched>0;
  const initialPercent=dimension ? (format==="video" ? watched : pages.length)*100/dimension : null;
  viewer.setProgress(initialPercent,completed);
  viewer.setContext(completed ? "Изучено" : wasStarted ? "В процессе" : "");
  viewer.show();
  const preview = format==="video" && new URL(endpoint,location.origin);
  if (preview) preview.pathname += "/poster";
  const choice=initialPosition!=null ? await viewer.choosePosition({detail,preview:preview?.href}) : "start";
  if (!choice || !dialog.open) return;
  const post = (data,keepalive=false)=>api(endpoint,{method:"POST",keepalive,body:JSON.stringify(data)});
  const status=document.createElement("p");
  status.className="viewer-feedback hint";
  status.setAttribute("role","status");
  content.before(status);
  const controls = new AbortController();
  let changed = false, finish = async()=>{}, closing=false;
  const update = (isComplete,percent=null,started=true)=>{
    changed ||= !completed && (isComplete || started && !wasStarted);
    viewer.setProgress(percent,completed || isComplete);
    viewer.setContext(completed || isComplete ? "Изучено" : started ? "В процессе" : "");
  };
  viewer.onClose(async()=>{
    if (closing) return;
    closing=close.disabled=true;
    try { await finish(); }
    catch (error) {
      status.textContent=error.message;
      if (!confirm("Не удалось сохранить позицию или прогресс. Закрыть материал?")) {
        closing=close.disabled=false;
        return;
      }
    }
    dialog.close();
  });
  dialog.addEventListener("close",async()=>{
    controls.abort();
    if (changed) await refresh().catch(error=>toast(error.message));
  },{once:true});
  if (format==="confirm") {
    content.innerHTML = `<div class="viewer-article-tools">${inlineText ? "" : '<a class="small-btn" target="_blank" rel="noopener noreferrer">Открыть материал</a>'}
      ${viewerIcon("check","Подтвердить изучение")}</div>`;
    if (inlineText) {
      const article=document.createElement("pre");
      article.className="viewer-article";
      content.append(article);
      let ready=false;
      const savePosition=()=>ready && post({action:"position",position:Math.round(article.scrollTop)},true);
      finish=async()=>{await savePosition();};
      window.addEventListener("pagehide",()=>{void Promise.resolve(savePosition()).catch(()=>{});},{signal:controls.signal});
      void fetch(href,{signal:controls.signal}).then(async response=>{
        if (!response.ok) throw new Error("Не удалось открыть статью.");
        article.textContent=await response.text();
        ready=true;
        if (choice==="resume") article.scrollTop=initialPosition;
        update(completed);
      }).catch(error=>{ if (!controls.signal.aborted) status.textContent=error.message; });
    } else {
      const link=content.querySelector("a");
      link.href=href;
      link.addEventListener("click",()=>update(completed));
    }
    const acknowledge = content.querySelector("button");
    acknowledge.disabled = completed;
    acknowledge.onclick = async()=>{
      acknowledge.disabled = true;
      try { await post({action:"confirm"}); update(true); }
      catch (error) { status.textContent=error.message; acknowledge.disabled=false; }
    };
    update(completed,null,wasStarted);
    return;
  }
  if (format==="video") {
    const video = document.createElement("video");
    video.controls = true;
    video.playsInline = true;
    video.preload = "metadata";
    content.append(video);
    const listen={signal:controls.signal};
    video.addEventListener("loadedmetadata",()=>{
      if (video.videoHeight>video.videoWidth) dialog.dataset.format="portrait";
      if (choice==="resume" && initialPosition) video.currentTime=Math.min(initialPosition/1000,video.duration);
    },{...listen,once:true});
    update(completed,watched*100/dimension);
    let session, sample=null, buffer=null, latest=watched, done=completed, sending;
    const pending=[];
    async function send() {
      if (buffer) {pending.push(buffer);buffer=null;}
      if (!session || done) return;
      if (!sending) {
        sending=(async()=>{
          while (pending.length && !done) {
            const result=await post({session,...pending[0]},true);
            pending.shift();
            latest=Math.max(latest,result.watched);
            done ||= result.completed;
            update(done,latest*100/dimension);
          }
        })().finally(()=>{sending=null;});
      }
      await sending;
    }
    const report=()=>void send().catch(error=>{status.textContent=error.message;});
    const savePosition=()=>video.readyState>=1 && post({action:"position",position:Math.min(dimension,Math.round(video.currentTime*1000))},true);
    finish=async()=>{measure();video.pause();await send();await savePosition();};
    if (!completed) {
      try { ({session} = await post({action:"start"})); }
      catch (error) { status.textContent=error.message; }
    }
    if (!dialog.open) return;
    function measure() {
      if (!session || done || document.hidden || video.seeking || video.readyState<2) { sample=null; return; }
      const rate=video.playbackRate, position=Math.round(video.currentTime*1000), clock=performance.now();
      if (sample && rate===sample.rate && rate>=0.25 && rate<=2 && position>sample.position &&
          position-sample.position<=(clock-sample.clock)*rate+150 && clock-sample.clock<1500) {
        if (buffer && buffer.end!==sample.position) report();
        buffer = {start:buffer?.start ?? sample.position,end:position,rate};
        if (buffer.end-buffer.start>=4000) report();
      }
      sample = video.paused ? null : {rate,position,clock};
    }
    video.addEventListener("timeupdate",measure,listen);
    video.addEventListener("playing",measure,listen);
    for (const event of ["pause","seeking","ratechange","waiting","ended"]) video.addEventListener(event,()=>{
      if (event==="pause" || event==="ended") measure();
      sample=null;
      report();
    },listen);
    document.addEventListener("visibilitychange",()=>{ sample=null; if (document.hidden) report(); },listen);
    window.addEventListener("pagehide",()=>{report();void Promise.resolve(savePosition()).catch(()=>{});},listen);
    controls.signal.addEventListener("abort",()=>{video.pause();},{once:true});
    const diagnostics = new URL(endpoint,location.origin);
    diagnostics.pathname += "/hls/diagnostics";
    const source = new URL(href,window.location.href);
    if (stream?.sourceDigest) source.searchParams.set("videoFile",stream.sourceDigest);
    await attachAdaptiveVideo(video,{original:source.href,stream,mountQuality:viewer.addHeaderControl,signal:controls.signal,status,report:event=>{
      void api(diagnostics.pathname+diagnostics.search,{method:"POST",body:JSON.stringify({event}),keepalive:true}).catch(()=>{});
    }});
    return;
  }

  content.innerHTML = `<div class="cell-study-pages">${viewerIcon("previous","Назад","data-page-prev")}
    <label><span></span><input class="field" type="number" min="1" step="1" aria-label="Номер страницы"></label>
    ${viewerIcon("next","Дальше","data-page-next")}</div><div class="cell-study-page-image"></div>`;
  const prev = content.querySelector("[data-page-prev]"), next = content.querySelector("[data-page-next]");
  const position = content.querySelector("input"), canvas = content.querySelector(".cell-study-page-image");
  position.max = String(dimension);
  content.querySelector("label span").textContent = `${format==="slides" ? "Слайд" : "Страница"} из ${dimension}`;
  const viewed = new Set(pages);
  let page = 1, shown, fetching, pictureUrl, credit=Promise.resolve();
  async function show(index) {
    if (!Number.isSafeInteger(index) || index<1 || index>dimension) { position.value=page; return; }
    fetching?.abort();
    const request = new AbortController();
    fetching = request;
    page=index;
    position.value=page;
    prev.disabled=page===1;
    next.disabled=page===dimension;
    if (pictureUrl) URL.revokeObjectURL(pictureUrl);
    canvas.replaceChildren();
    try {
      const url = new URL(endpoint,location.origin);
      url.pathname += "/page";
      url.searchParams.set("page",index);
      const response = await fetch(url,{signal:request.signal});
      if (!response.ok) throw new Error("Не удалось показать страницу.");
      const bytes = await response.blob();
      if (request.signal.aborted) return;
      const image = document.createElement("img");
      image.alt = `${format==="slides" ? "Слайд" : "Страница"} ${index}`;
      pictureUrl = URL.createObjectURL(bytes);
      image.src = pictureUrl;
      await image.decode();
      if (request.signal.aborted) return;
      canvas.replaceChildren(image);
      shown=index;
      if (viewed.has(index)) return;
      const observer = new IntersectionObserver(async entries=>{
        if (document.hidden || !entries.some(entry=>entry.isIntersecting)) return;
        observer.disconnect();
        credit=credit.catch(()=>{}).then(async()=>{
          const result = await post({receipt:response.headers.get("X-Study-Receipt")});
          result.pages.forEach(number=>viewed.add(number));
          update(result.completed,viewed.size*100/dimension);
        });
        void credit.catch(error=>{status.textContent=error.message;});
      },{threshold:0.25});
      request.signal.addEventListener("abort",()=>observer.disconnect(),{once:true});
      document.addEventListener("visibilitychange",()=>{ if (!document.hidden) { observer.unobserve(image); observer.observe(image); } },
        {signal:request.signal});
      observer.observe(image);
    } catch (error) { if (!request.signal.aborted) status.textContent=error.message; }
  }
  prev.onclick = ()=>void show(page-1);
  next.onclick = ()=>void show(page+1);
  position.onchange = ()=>void show(position.valueAsNumber);
  const savePosition=()=>shown && post({action:"position",position:shown},true);
  finish=async()=>{await savePosition();await credit;};
  window.addEventListener("pagehide",()=>{void Promise.resolve(savePosition()).catch(()=>{});},{signal:controls.signal});
  dialog.addEventListener("close",()=>{fetching?.abort();if (pictureUrl) URL.revokeObjectURL(pictureUrl);},{once:true});
  update(completed,viewed.size*100/dimension);
  void show(choice==="resume" ? initialPosition ?? 1 : 1);
}
