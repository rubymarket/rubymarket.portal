const score = value => typeof value==="string" && value.trim() && Number.isFinite(Number(value)) &&
  Number(value)>=-1 && Number(value)<=1 ? Number(value) : null;
const success = value => value==="passed" ? true : value==="failed" ? false : null;
const objectiveField = /^cmi\.objectives\.(\d+)\.id$/;

function objectiveIndexes(data) {
  const indexes=new Map();
  for (const [key,value] of Object.entries(data)) {
    const match=objectiveField.exec(key);
    if (match && typeof value==="string" && !indexes.has(value)) indexes.set(value,match[1]);
  }
  return indexes;
}

function localValue(data,indexes,objective) {
  const prefix=objective?.primary===false ? `cmi.objectives.${indexes.get(objective.id)}` : "cmi";
  const measure=score(data[`${prefix}.score.scaled`]);
  return { satisfied:objective?.byMeasure ? measure===null ? null : measure>=objective.minimum : success(data[`${prefix}.success_status`]),measure };
}

function effectiveValue(data,indexes,objective,shared) {
  const local=localValue(data,indexes,objective);
  for (const map of objective?.maps || []) {
    const global=shared.get(map.target);
    if (map.readStatus && global?.satisfied!==null && global?.satisfied!==undefined) local.satisfied=global.satisfied;
    if (map.readMeasure && global?.measure!==null && global?.measure!==undefined) local.measure=global.measure;
  }
  if (objective?.byMeasure && local.measure!==null) local.satisfied=local.measure>=objective.minimum;
  return local;
}

export function scormPrimaryResult(data,objective,shared) {
  const value=effectiveValue(data,null,objective,shared);
  if (objective?.byMeasure && value.measure===null) value.satisfied=null;
  return value;
}

function ownObjectives(adaptive,scoId) {
  const key=adaptive?.paths[scoId]?.own;
  return adaptive?.policies[key]?.objectives || [];
}

export function readScormObjectives(db,assignmentId,materialId,adaptive) {
  if (!adaptive || !Object.keys(adaptive.policies).length) return new Map();
  return new Map(db.prepare(`SELECT objective_id,satisfied,measure FROM scorm_global_objectives
    WHERE assignment_id=? AND material_id=?`).all(assignmentId,materialId)
    .map(row=>[row.objective_id,{satisfied:row.satisfied===null ? null : Boolean(row.satisfied),measure:row.measure}]));
}

export function recordScormObjectives(db,assignmentId,materialId,adaptive,scoId,data,shared) {
  const objectives=ownObjectives(adaptive,scoId);
  if (!objectives.some(objective=>objective.maps.some(map=>map.writeStatus || map.writeMeasure))) return;
  const upsert=db.prepare(`INSERT INTO scorm_global_objectives(assignment_id,material_id,objective_id,satisfied,measure)
    VALUES(?,?,?,?,?) ON CONFLICT(assignment_id,material_id,objective_id) DO UPDATE SET
    satisfied=COALESCE(excluded.satisfied,scorm_global_objectives.satisfied),measure=COALESCE(excluded.measure,scorm_global_objectives.measure)`);
  const indexes=objectiveIndexes(data);
  for (const objective of objectives) {
    const local=localValue(data,indexes,objective);
    for (const map of objective.maps) {
      const satisfied=map.writeStatus ? local.satisfied : null, measure=map.writeMeasure ? local.measure : null;
      if (satisfied===null && measure===null) continue;
      upsert.run(assignmentId,materialId,map.target,satisfied===null ? null : Number(satisfied),measure);
      const prior=shared.get(map.target);
      shared.set(map.target,{satisfied:satisfied ?? prior?.satisfied ?? null,measure:measure ?? prior?.measure ?? null});
    }
  }
}

export function applyScormObjectives(data,adaptive,scoId,shared) {
  const indexes=objectiveIndexes(data);
  const used=new Set(indexes.values());
  let index=0;
  for (const objective of ownObjectives(adaptive,scoId)) {
    const value=effectiveValue(data,indexes,objective,shared);
    let prefix="cmi";
    if (objective.primary) {
      if (objective.byMeasure) data["cmi.scaled_passing_score"]=String(objective.minimum);
    } else {
      if (!indexes.has(objective.id)) {
        while (used.has(String(index))) index++;
        indexes.set(objective.id,String(index));
        used.add(String(index));
      }
      prefix=`cmi.objectives.${indexes.get(objective.id)}`;
      data[`${prefix}.id`]=objective.id;
    }
    if (value.satisfied!==null) data[`${prefix}.success_status`]=value.satisfied ? "passed" : "failed";
    if (value.measure!==null) data[`${prefix}.score.scaled`]=String(value.measure);
  }
  return data;
}

function expression(condition,policy,data,indexes,activity,shared) {
  const objective=condition.objective ? policy.objectives.find(item=>item.id===condition.objective) :
    policy.objectives.find(item=>item.primary);
  const value=condition.objective && !objective ? {satisfied:null,measure:null} :
    effectiveValue(data,indexes,objective,shared);
  let result;
  switch (condition.type) {
    case "always": result=true; break;
    case "attempted": result=activity.attempted; break;
    case "activityProgressKnown": result=activity.known; break;
    case "completed": result=activity.completed; break;
    case "satisfied": result=value.satisfied; break;
    case "objectiveStatusKnown": result=value.satisfied!==null; break;
    case "objectiveMeasureKnown": result=value.measure!==null; break;
    case "objectiveMeasureGreaterThan": result=value.measure===null ? null : value.measure>condition.threshold; break;
    case "objectiveMeasureLessThan": result=value.measure===null ? null : value.measure<condition.threshold; break;
    default: result=null;
  }
  return result===null ? null : condition.negate ? !result : result;
}

function matchesRule(rule,policy,data,indexes,activity,shared) {
  const matches=condition=>expression(condition,policy,data,indexes,activity,shared)===true;
  return rule.match==="any" ? rule.conditions.some(matches) : rule.conditions.every(matches);
}

export function scormRuleAction(rules,policy,data,activity,shared) {
  const indexes=objectiveIndexes(data);
  return rules.find(rule=>matchesRule(rule,policy,data,indexes,activity,shared))?.action;
}

function reviewActivity(members,states) {
  const records=members.map(id=>states.get(id));
  const known=records.some(state=>state?.row.completed || ["completed","incomplete","not attempted"].includes(state?.data["cmi.completion_status"]));
  const completed=records.every(state=>Boolean(state?.row.completed || state?.data["cmi.completion_status"]==="completed"));
  return {attempted:records.some(Boolean),known,completed:known ? completed : null};
}

export function scormBranchStates(scos,adaptive,rows,shared) {
  if (!adaptive || !Object.keys(adaptive.policies).length) return new Map();
  const states=new Map([...rows].filter(([,row])=>row.data_json!=="{}").map(([id,row])=>[id,{row,data:JSON.parse(row.data_json)}]));
  const members=new Map();
  for (const sco of scos) {
    for (const key of adaptive.paths[sco.id]?.policies || []) {
      if (!members.has(key)) members.set(key,[]);
      members.get(key).push(sco.id);
    }
  }
  const evaluations=new Map(), branch=new Map();
  for (const sco of scos) {
    const path=adaptive.paths[sco.id];
    const effects=new Set();
    for (const key of path?.policies || []) {
      if (!evaluations.has(key)) {
        const policy=adaptive.policies[key];
        const data=key===path.own ? states.get(sco.id)?.data || {} : {};
        const indexes=objectiveIndexes(data), activity=reviewActivity(members.get(key),states);
        const actions=new Set();
        for (const rule of policy.rules) {
          if (matchesRule(rule,policy,data,indexes,activity,shared)) actions.add(rule.action);
        }
        evaluations.set(key,actions);
      }
      for (const action of evaluations.get(key)) effects.add(action);
    }
    branch.set(sco.id,effects);
  }
  // No learner data leaves this evaluator. Navigation only needs the applicable actions.
  return branch;
}
