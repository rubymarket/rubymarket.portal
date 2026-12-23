(() => {
  const embedded = document.getElementById("rm-scorm-config");
  if (!embedded) return;
  const { standard, data, token, navigation } = JSON.parse(embedded.textContent);
  const classic = standard === "1.2";
  const prefix = classic ? "cmi.core." : "cmi.";
  const locked = new Set([prefix+"entry", prefix+"credit", prefix+"total_time","cmi.launch_data","cmi.scaled_passing_score",
    classic ? "cmi.core.lesson_mode" : "cmi.mode", classic ? "cmi.core.student_id" : "cmi.learner_id",
    classic ? "cmi.core.student_name" : "cmi.learner_name"]);
  const statusOptions = {
    "cmi.core.lesson_status": ["passed","completed","failed","incomplete","browsed","not attempted"],
    "cmi.completion_status": ["completed","incomplete","not attempted","unknown"],
    "cmi.success_status": ["passed","failed","unknown"],
  };
  const errors = { 0:"No error",101:"General exception",201:"Invalid argument",301:"Not initialized",
    403:"Read only",404:"Read only",405:"Incorrect data type",406:"Incorrect data type" };
  const allowedNavigation = new Set(["_none_","continue","previous","suspendAll","exit","exitAll"]);
  const children = {
    "cmi.core": "student_id,student_name,lesson_location,credit,lesson_status,entry,score,total_time,lesson_mode,exit,session_time",
    "cmi.core.score":"raw,min,max", "cmi.score":"scaled,raw,min,max",
    "cmi.interactions":"id,type,objectives,timestamp,correct_responses,weighting,learner_response,result,latency,description",
    "cmi.objectives":"id,score,success_status,completion_status,progress_measure,description",
  };
  let active=false, ended=false, last=0, pending=false, timer=0, navigationRequest="_none_", validity=navigation;
  function result(ok, error=0) { last=error; return ok ? "true" : "false"; }
  function flush(request,terminated) {
    clearTimeout(timer);
    if (!pending) return;
    pending=false;
    parent.postMessage({ type:"rm-scorm-state",token,data,navigation:request,terminated },"*");
  }
  function initialize(arg) {
    if (arg !== "") return result(false,201);
    if (active || ended) return result(false,101);
    active=true; return result(true);
  }
  function getValue(key) {
    if (!active) { last=301; return ""; }
    if (typeof key !== "string") { last=201; return ""; }
    last=0;
    if (key.endsWith("._children")) return children[key.slice(0,-10)] || "";
    if (key.endsWith("._count")) {
      const base=key.slice(0,-6);
      const indexes=Object.keys(data).filter(field=>field.startsWith(base))
        .map(field=>/^(\d+)\./.exec(field.slice(base.length))?.[1]).filter(value=>value!==undefined);
      return indexes.length ? String(Math.max(...indexes.map(Number))+1) : "0";
    }
    if (!classic && key === "adl.nav.request") return navigationRequest;
    if (!classic && key.startsWith("adl.nav.request_valid.")) {
      const name = key.slice("adl.nav.request_valid.".length);
      if (validity && Object.hasOwn(validity,name)) return String(validity[name]);
      return /^(choice|jump)\.\{target=[^{}\s]+\}$/u.test(name) ? "false" : "unknown";
    }
    return Object.hasOwn(data,key) ? data[key] : "";
  }
  function setValue(key,value) {
    if (!active) return result(false,301);
    if (typeof key !== "string") return result(false,201);
    const text=String(value ?? "");
    if (!classic && key === "adl.nav.request") {
      if (!allowedNavigation.has(text) && !/^\{target=[^{}\s]{1,200}\}(choice|jump)$/u.test(text)) return result(false,406);
      navigationRequest=text;
      return result(true);
    }
    if (!classic && key.startsWith("adl.nav.request_valid.")) return result(false,404);
    if (!/^cmi\.[a-zA-Z0-9_.-]{1,135}$/.test(key)) return result(false,201);
    if (locked.has(key) || /\._(?:children|count)$/.test(key)) return result(false,classic ? 403 : 404);
    if (text.length > (key === "cmi.suspend_data" ? (classic ? 4096 : 64000) : 4096) ||
        statusOptions[key] && !statusOptions[key].includes(text) ||
        /\.score\.(?:raw|min|max|scaled)$/.test(key) && (!text.trim() || !Number.isFinite(Number(text)))) return result(false,405);
    data[key]=text; pending=true;
    clearTimeout(timer); timer=setTimeout(flush,1000);
    return result(true);
  }
  function commit(arg) {
    if (arg !== "") return result(false,201);
    if (!active) return result(false,301);
    pending=true;
    flush();
    return result(true);
  }
  function terminate(arg) {
    if (arg !== "") return result(false,201);
    if (!active) return result(false,301);
    active=false;
    ended=true;
    pending=true;
    flush(navigationRequest === "_none_" ? undefined : navigationRequest,classic ? undefined : true);
    return result(true);
  }
  const getError=()=>String(last);
  const describe=code=>errors[code] || "Unknown error";
  if (classic) window.API={ LMSInitialize:initialize,LMSGetValue:getValue,LMSSetValue:setValue,LMSCommit:commit,LMSFinish:terminate,
    LMSGetLastError:getError,LMSGetErrorString:describe,LMSGetDiagnostic:describe };
  else window.API_1484_11={ Initialize:initialize,GetValue:getValue,SetValue:setValue,Commit:commit,Terminate:terminate,
    GetLastError:getError,GetErrorString:describe,GetDiagnostic:describe };
  addEventListener("message", event => {
    if (event.source!==parent || event.data?.token!==token) return;
    if (event.data.type==="rm-scorm-navigation") validity=event.data.validity;
    if (event.data.type === "rm-scorm-flush") {
      if (!classic && event.data.finish && active) terminate("");
      else flush();
      parent.postMessage({ type:"rm-scorm-flushed",token },"*");
    }
  });
  addEventListener("pagehide",()=>flush());
  document.addEventListener("visibilitychange",()=>{ if (document.hidden) flush(); });
  let lastInteraction = -Infinity;
  function signalActivity(event) {
    const now = performance.now();
    if (!event.isTrusted || now - lastInteraction < 1000) return;
    lastInteraction = now;
    parent.postMessage({type:"rm-scorm-activity",token},"*");
  }
  for (const event of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "input"]) {
    addEventListener(event,signalActivity,{capture:true,passive:true});
  }
})();
