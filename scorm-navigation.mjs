const fallbackMode = { choice:true, flow:true, forwardOnly:false };
const closesPlayer = new Set(["exit","exitAll","suspendAll"]);
const denied = { kind:"blocked",message:"Пакет не разрешает этот переход." };

export function scormPostTransition(scos,mode,branch,action,node) {
  if (action==="exitAll") return {kind:"close"};
  const anchor=action==="continue" ? node.last : node.first;
  const options=scormNavigationOptions(scos,mode,anchor,branch);
  if (action==="continue" && !options.next) {
    const position=scos.findIndex(item=>item.id===anchor);
    if ((mode ?? fallbackMode).flow && !scos.slice(position+1).some(item=>branch.get(item.id)?.has("stopForwardTraversal"))) {
      return {kind:"close"};
    }
  }
  return resolveScormRequest(scos,options,action);
}

function flowTarget(scos, branch, current, direction) {
  for (let index=current+direction;index>=0 && index<scos.length;index+=direction) {
    const item=scos[index], effects=branch.get(item.id);
    if (direction>0 && effects?.has("stopForwardTraversal")) return null;
    if (!effects?.has("skip") && !effects?.has("disabled")) return item.id;
  }
  return null;
}

export function scormRetryTarget(scos,branch) {
  return flowTarget(scos,branch,-1,1);
}

export function scormNavigationOptions(scos, mode, scoId, branch=new Map()) {
  const position = scos.findIndex(item=>item.id===scoId);
  const settings = mode ?? fallbackMode;
  const previous = settings.flow && !settings.forwardOnly && position>0 ? flowTarget(scos,branch,position,-1) : null;
  const next = settings.flow && position>=0 ? flowTarget(scos,branch,position,1) : null;
  const stop = scos.findIndex((item,index)=>index>position && branch.get(item.id)?.has("stopForwardTraversal"));
  const jumps=new Set(scos.filter((item,index)=>!branch.get(item.id)?.has("disabled") && (stop<0 || index<stop)).map(item=>item.id));
  const choices = new Set(scos.filter((item,index)=>settings.choice && item.visible!==false && jumps.has(item.id)
    && !branch.get(item.id)?.has("hiddenFromChoice") && (!settings.forwardOnly || index>=position)).map(item=>item.id));
  return { previous,next,choices,jumps };
}

export function scormRequestValidity(scos, options) {
  const values = { continue:Boolean(options.next),previous:Boolean(options.previous) };
  for (const item of scos) {
    if (!item.identifier) continue;
    values[`choice.{target=${item.identifier}}`] = options.choices.has(item.id);
    values[`jump.{target=${item.identifier}}`] = options.jumps.has(item.id);
  }
  return values;
}

export function resolveScormRequest(scos, options, request) {
  if (closesPlayer.has(request)) return { kind:"close" };
  if (request === "continue" || request === "previous") {
    const scoId = request === "continue" ? options.next : options.previous;
    return scoId ? {kind:"launch",scoId} : denied;
  }
  const match = /^\{target=([^{}\s]{1,200})\}(choice|jump)$/u.exec(request);
  if (!match) return denied;
  const target = scos.find(item=>item.identifier===match[1]);
  const allowed = match[2]==="choice" ? options.choices : options.jumps;
  if (!target || !allowed.has(target.id)) return denied;
  return { kind:"launch",scoId:target.id };
}
