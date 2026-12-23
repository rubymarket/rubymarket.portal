import { createContentViewer, viewerIcon } from "./content-viewer-ui.js";

export async function openScormPlayer({ api, assignmentId, materialId, refresh, toast, recordActivity, endpoint, displayTitle }) {
  const base = endpoint || `/api/learning/assignments/${encodeURIComponent(assignmentId)}/materials/${encodeURIComponent(materialId)}/scorm`;
  const [path,query] = base.split("?");
  const url = action => `${path}/${action}${query ? `?${query}` : ""}`;
  const send = (action, payload) => api(url(action), {method:"POST",body:JSON.stringify(payload)});
  const initial = await api(url("status"));
  const viewer = createContentViewer(displayTitle || initial.title,{scorm:true});
  const {dialog,content,close:closeButton,showSaved} = viewer;
  viewer.setProgress(initial.percent,initial.completed);
  viewer.setContext(initial.completed ? "Изучено" : initial.canResume ? "В процессе" : "");
  viewer.show();
  const mode = initial.canResume ? await viewer.choosePosition({canStartOver:initial.canStartOver}) : "resume";
  if (!mode || !dialog.open) return;
  let launch;
  try { launch = await send("launch",mode==="start" ? {fromStart:true} : {}); }
  catch (error) {
    if (!dialog.open) return;
    dialog.close();
    throw error;
  }
  if (!dialog.open) return;
  content.innerHTML = `<div class="scorm-navigation">
      ${viewerIcon("previous","Предыдущий блок",'data-scorm-direction="previous"')}
      <select class="select" data-scorm-part aria-label="Учебный блок"></select>
      ${viewerIcon("next","Следующий блок",'data-scorm-direction="continue"')}
    </div>
    <div class="scorm-feedback">
      <p class="hint" role="status" data-scorm-status></p>
      <button type="button" class="small-btn" data-scorm-retry hidden>Повторить сохранение</button>
    </div>
    <iframe title="Интерактивный курс" sandbox="allow-scripts" referrerpolicy="no-referrer" allowfullscreen></iframe>`;
  const frame=dialog.querySelector("iframe"), parts=dialog.querySelector("[data-scorm-part]");
  const status=dialog.querySelector("[data-scorm-status]"), retry=dialog.querySelector("[data-scorm-retry]");
  const navigation=dialog.querySelector(".scorm-navigation");
  const previous=dialog.querySelector('[data-scorm-direction="previous"]'), next=dialog.querySelector('[data-scorm-direction="continue"]');
  let inflight=null, latest=null, sequence=0, switching=false, changed=!initial.canResume, waitForFlush=null, recoverLaunch=false, acceptedNavigation=null;

  function updateProgress(progress) {
    viewer.setProgress(progress.percent,progress.completed);
    viewer.setContext(progress.completed ? (launch.readOnly ? "Просмотр завершённого блока" : "Изучено") : "В процессе");
  }

  function syncControls() {
    previous.disabled=switching || !launch.previousId;
    next.disabled=switching || !launch.nextId;
    closeButton.disabled=switching;
    parts.disabled=switching || !launch.scos.some(sco=>sco.selectable && sco.id!==launch.scoId);
  }

  function paintNavigation() {
    parts.replaceChildren(...launch.scos.map(sco=>{
      const option=new Option(sco.title+(sco.completed ? " · завершён" : ""),sco.id);
      option.disabled=!sco.selectable && sco.id!==launch.scoId;
      return option;
    }));
    parts.value=launch.scoId;
    navigation.hidden=launch.scos.length===1 && !launch.previousId && !launch.nextId;
    syncControls();
  }

  function paint() {
    const title=displayTitle || launch.title;
    viewer.setTitle(title);
    frame.title=title;
    updateProgress(launch.viewerProgress || initial);
    showSaved();
    paintNavigation();
    const restartMessage=({group:"Началась новая попытка для группы блоков",package:"Началась новая попытка для всего пакета"})[launch.retryScope];
    status.textContent=!launch.readOnly && launch.restarted ? restartMessage || "Началась новая попытка" : "";
    frame.src=launch.launchUrl;
  }

  async function save() {
    if (inflight) return inflight;
    inflight=(async () => {
      while (latest) {
        const pending=latest;
        latest=null;
        retry.hidden=true;
        try {
          const result=await send("commit",pending);
          status.textContent="";
          if (result.viewerProgress) updateProgress(result.viewerProgress);
          showSaved(result.completed ? "" : "Прогресс сохранён");
          if (!launch.readOnly) changed=true;
          if (result.controls) {
            Object.assign(launch,result.controls);
            paintNavigation();
            frame.contentWindow.postMessage({type:"rm-scorm-navigation",token:launch.token,validity:result.controls.requestValidity},"*");
          } else if (result.completed) {
            const part=launch.scos.find(sco=>sco.id===launch.scoId);
            part.completed=true;
            const option=Array.from(parts.options).find(item=>item.value===part.id);
            option.textContent=part.title+" · завершён";
          }
          if (result.navigation) acceptedNavigation=result.navigation;
        } catch (error) {
          latest ||= pending;
          showSaved();
          status.textContent=error.message;
          retry.textContent="Повторить сохранение";
          retry.hidden=false;
          return false;
        }
      }
      return true;
    })();
    let saved=false;
    try { saved=await inflight; }
    finally { inflight=null; }
    if (saved && acceptedNavigation && !switching) {
      const transition=acceptedNavigation;
      acceptedNavigation=null;
      if (transition.kind==="blocked") status.textContent=transition.message;
      if (transition.kind==="launch") void changePart({navigationToken:launch.token}, {flush:false});
      if (transition.kind==="close") dialog.close();
    }
    return saved;
  }

  function onMessage(event) {
    if (event.source!==frame.contentWindow || event.origin!=="null" || event.data?.token!==launch.token) return;
    if (event.data.type==="rm-scorm-activity") recordActivity();
    if (event.data.type==="rm-scorm-state" && (!launch.readOnly || event.data.navigation)) {
      const payload=JSON.stringify(event.data.data);
      if (new TextEncoder().encode(payload).length>310*1024) {
        status.textContent="Данные этого учебного блока превышают лимит сохранения.";
      } else {
        latest={ token:launch.token, sequence:++sequence, data:event.data.data, navigation:event.data.navigation,
          terminated:event.data.terminated };
        void save();
      }
    }
    if (event.data.type==="rm-scorm-flushed") waitForFlush?.();
  }

  async function flushAndSave(finish) {
    await new Promise(resolve=>{
      const timer=setTimeout(resolve,350);
      waitForFlush=()=>{ clearTimeout(timer); resolve(); };
      frame.contentWindow.postMessage({ type:"rm-scorm-flush",token:launch.token,finish },"*");
    });
    waitForFlush=null;
    if (inflight) await inflight;
    return !latest || save();
  }

  async function changePart(request, {close=false,flush=true}={}) {
    if (switching) return;
    switching=true;
    syncControls();
    try {
      const saved=!flush || await flushAndSave(!close && launch.termination && !launch.readOnly);
      if (!saved && (!close || !confirm("Последние изменения не сохранены. Закрыть учебный блок?"))) return;
      const transition=acceptedNavigation;
      acceptedNavigation=null;
      if (!close && transition?.kind==="blocked") { status.textContent=transition.message; return; }
      if (close || transition?.kind==="close") dialog.close();
      else {
        if (transition?.kind==="launch") request={navigationToken:launch.token};
        launch=await send("launch",request);
        sequence=0;
        latest=null;
        recoverLaunch=false;
        retry.hidden=true;
        paint();
      }
    } catch (error) {
      status.textContent=error.message;
      // If the launch reply was lost, the server still holds the last accepted block.
      recoverLaunch=true;
      retry.textContent="Восстановить блок";
      retry.hidden=false;
    } finally { switching=false; syncControls(); parts.value=launch.scoId; }
  }

  retry.addEventListener("click",()=>{ if (recoverLaunch) void changePart({}, {flush:false}); else void save(); });
  viewer.onClose(()=>changePart(null,{close:true}));
  parts.addEventListener("change",()=>void changePart({scoId:parts.value}));
  for (const button of [previous,next]) button.addEventListener("click",()=>void changePart({direction:button.dataset.scormDirection,token:launch.token}));
  dialog.addEventListener("close",()=>{
    removeEventListener("message",onMessage);
    dialog.remove();
    if (changed) void refresh().catch(error=>toast(error.message));
  },{ once:true });
  addEventListener("message",onMessage);
  paint();
}
