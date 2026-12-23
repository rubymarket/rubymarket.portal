import { portalIcon } from "./staff-home-ui.js";

export const viewerIcon = (name, label, attributes = "") =>
  `<button class="icon-btn" type="button" aria-label="${label}" title="${label}" ${attributes}>${portalIcon(name)}</button>`;

export function cleanViewerTitle(title) {
  return String(title ?? "").trim().replace(/\.(?:pdf|pptx?|mp4|webm|zip|txt|docx?|html?|mp3|wav|png|jpe?g|webp)$/i,"") || "Учебный материал";
}

export function createContentViewer(title, {scorm=false,format="wide"} = {}) {
  const dialog=document.createElement("dialog");
  dialog.className=`shop-dialog content-viewer${scorm ? " scorm-dialog" : ""}`;
  dialog.dataset.format=format;
  dialog.setAttribute("aria-labelledby","content-viewer-title");
  dialog.innerHTML=`<div class="viewer-surface">
    <header class="viewer-header"><div class="viewer-heading">
      <h2 id="content-viewer-title"></h2>
      <div class="viewer-progress" hidden><progress max="100" aria-label="Прогресс изучения"></progress>
        <span data-viewer-percent></span><span data-viewer-check hidden aria-label="Изучено">${portalIcon("check")}</span></div>
      <span class="viewer-context" hidden></span>
    </div>
      <span class="viewer-saved" role="status"></span>
      ${viewerIcon("fullscreen","На весь экран","data-viewer-fullscreen")}
      ${viewerIcon("close","Закрыть","data-viewer-close autofocus")}
    </header>
    <div class="viewer-content"></div>
    ${["n","ne","e","se","s","sw","w","nw"].map(edge=>edge==="se"
      ? viewerIcon("resize","Изменить размер окна",'data-viewer-edge="se"')
      : `<span data-viewer-edge="${edge}" aria-hidden="true"></span>`).join("")}
  </div>`;
  const surface=dialog.querySelector(".viewer-surface"), header=dialog.querySelector(".viewer-header");
  const content=dialog.querySelector(".viewer-content"), saved=header.querySelector(".viewer-saved");
  const context=header.querySelector(".viewer-context");
  const progress=header.querySelector(".viewer-progress"), full=header.querySelector("[data-viewer-fullscreen]");
  const close=header.querySelector("[data-viewer-close]");
  const movable=matchMedia("(min-width: 761px) and (pointer: fine)");
  const lifetime=new AbortController(), listen={signal:lifetime.signal};
  let geometry, dragging, timer;

  function setTitle(value) {
    const heading=header.querySelector("h2");
    heading.textContent=heading.title=cleanViewerTitle(value);
  }
  function setContext(message) {
    context.textContent=context.title=message;
    context.hidden=!message;
  }
  function setProgress(percent,completed=false) {
    progress.hidden=!completed && !Number.isFinite(percent);
    const value=completed ? 100 : Math.max(0,Math.min(99,Math.floor(percent || 0)));
    progress.querySelector("progress").value=value;
    progress.querySelector("[data-viewer-percent]").textContent=`${value}%`;
    progress.querySelector("[data-viewer-check]").hidden=!completed;
    progress.classList.toggle("is-complete",completed);
  }
  function showSaved(message="") {
    clearTimeout(timer);
    saved.textContent=message;
    if (message) timer=setTimeout(()=>showSaved(),2200);
  }
  function choosePosition({canStartOver=true,detail="",preview} = {}) {
    const choice=document.createElement("section");
    choice.className="viewer-resume-choice";
    choice.setAttribute("role","group");
    choice.setAttribute("aria-label","Продолжить изучение");
    choice.innerHTML=`<p></p><div><button type="button" class="btn" value="resume">Продолжить</button>
      ${canStartOver ? '<button type="button" class="small-btn" value="start">Начать с начала</button>' : ""}</div>`;
    choice.querySelector("p").textContent=detail || "Есть сохранённый прогресс.";
    const image=preview && document.createElement("img");
    if (image) {
      content.classList.add("viewer-resume-with-preview");
      image.className="viewer-resume-preview";
      image.alt="";
      image.decoding="async";
      image.hidden=true;
      image.addEventListener("load",()=>{image.hidden=false;},{once:true});
      image.src=preview;
      content.append(image);
    }
    content.append(choice);
    return new Promise(resolve=>{
      const onClose=()=>finish(null);
      function finish(value) {
        dialog.removeEventListener("close",onClose);
        choice.remove();
        image?.remove();
        content.classList.remove("viewer-resume-with-preview");
        if (value) close.focus({preventScroll:true});
        resolve(value);
      }
      dialog.addEventListener("close",onClose,{once:true});
      for (const button of choice.querySelectorAll("button")) button.onclick=()=>finish(button.value);
      choice.querySelector("button").focus({preventScroll:true});
    });
  }
  const expanded=()=>document.fullscreenElement===surface || dialog.classList.contains("is-viewport");
  function syncFullscreen() {
    const active=expanded();
    const label=active ? "Выйти из полноэкранного режима" : "На весь экран";
    full.setAttribute("aria-label",label);
    full.title=label;
    full.innerHTML=portalIcon(active ? "exitFullscreen" : "fullscreen");
  }
  async function toggleFullscreen() {
    if (document.fullscreenElement===surface) await document.exitFullscreen();
    else if (!expanded() && document.fullscreenEnabled && surface.requestFullscreen) {
      try { await surface.requestFullscreen(); }
      catch { if (dialog.open) dialog.classList.add("is-viewport"); }
    } else dialog.classList.toggle("is-viewport");
    syncFullscreen();
  }

  function place({x,y,width,height}) {
    const maxWidth=document.documentElement.clientWidth, maxHeight=window.innerHeight;
    width=Math.min(maxWidth,Math.max(320,width));
    height=Math.min(maxHeight,Math.max(220,height));
    geometry={x:Math.max(0,Math.min(x,maxWidth-width)),y:Math.max(0,Math.min(y,maxHeight-height)),width,height};
    for (const [key,value] of Object.entries(geometry)) dialog.style.setProperty(`--viewer-${key}`,`${value}px`);
    dialog.classList.toggle("is-positioned",movable.matches);
  }
  function startDrag(event) {
    if (!movable.matches || expanded() || event.button!==0 || (event.currentTarget===header && event.target.closest("button,select"))) return;
    const target=event.currentTarget, rect=dialog.getBoundingClientRect();
    dragging={target,edge:target.dataset.viewerEdge || "",rect,x:event.clientX,y:event.clientY};
    target.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  function moveDrag(event) {
    if (dragging?.target!==event.currentTarget) return;
    const {edge,rect,x,y}=dragging, dx=event.clientX-x, dy=event.clientY-y;
    if (!edge) { place({x:rect.x+dx,y:rect.y+dy,width:rect.width,height:rect.height}); return; }
    const left=edge.includes("w") ? Math.max(0,Math.min(rect.right-320,rect.left+dx)) : rect.left;
    const top=edge.includes("n") ? Math.max(0,Math.min(rect.bottom-220,rect.top+dy)) : rect.top;
    const right=edge.includes("e") ? Math.min(innerWidth,Math.max(left+320,rect.right+dx)) : rect.right;
    const bottom=edge.includes("s") ? Math.min(innerHeight,Math.max(top+220,rect.bottom+dy)) : rect.bottom;
    place({x:left,y:top,width:right-left,height:bottom-top});
  }
  for (const target of [header,...dialog.querySelectorAll("[data-viewer-edge]")]) {
    target.addEventListener("pointerdown",startDrag);
    target.addEventListener("pointermove",moveDrag);
    target.addEventListener("lostpointercapture",()=>{dragging=null;});
  }
  dialog.querySelector('[data-viewer-edge="se"]').addEventListener("keydown",event=>{
    if (!movable.matches || expanded()) return;
    const adjust={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]}[event.key];
    if (!adjust) return;
    event.preventDefault();
    const {x,y,width,height}=dialog.getBoundingClientRect();
    place({x,y,width:width+adjust[0],height:height+adjust[1]});
  });
  window.addEventListener("resize",()=>{if (geometry && !expanded()) place(geometry);},listen);
  document.addEventListener("fullscreenchange",()=>{
    syncFullscreen();
    if (geometry && !expanded()) place(geometry);
  },listen);
  full.onclick=()=>void toggleFullscreen().catch(()=>{});
  let requestClose=()=>dialog.close();
  close.onclick=()=>void requestClose();
  dialog.addEventListener("cancel",event=>{
    event.preventDefault();
    if (expanded()) full.click();
    else void requestClose();
  });
  dialog.addEventListener("close",()=>{
    showSaved();
    lifetime.abort();
    dialog.remove();
  },{once:true});
  setTitle(title);
  return {dialog,content,close,setTitle,setContext,setProgress,showSaved,choosePosition,
    addHeaderControl(control) { full.before(control); },
    onClose(handler) { requestClose=handler; },
    show() {document.body.append(dialog);dialog.showModal();}};
}
