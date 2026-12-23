import { scormPrimaryResult } from "./scorm-objectives.mjs";

const conditions = {
  attempted: state=>state.attempted,
  completed: state=>state.completed,
  activityProgressKnown: state=>state.completed!==null,
  satisfied: state=>state.satisfied,
  objectiveStatusKnown: state=>state.satisfied!==null,
  objectiveMeasureKnown: state=>state.measure!==null,
};

function matches(rule,children) {
  if (!children.length) return false;
  const outcomes=children.map(state=>{
    const values=rule.conditions.map(condition=>{
      const value=conditions[condition.type](state);
      return value===null ? null : condition.negate ? !value : value;
    });
    if (rule.match==="all") return values.includes(false) ? false : values.includes(null) ? null : true;
    return values.includes(true) ? true : values.includes(null) ? null : false;
  });
  const count=outcomes.filter(value=>value===true).length;
  switch (rule.set) {
    case "all": return count===children.length;
    case "any": return count>0;
    case "none": return outcomes.every(value=>value===false);
    case "atLeastCount": return count>=rule.count;
    case "atLeastPercent": return count/children.length>=rule.percent;
    default: return false;
  }
}

function participates(child,action) {
  switch (child.policy?.requiredFor?.[action]) {
    case "ifAttempted": return child.attempted;
    case "ifNotSkipped": return !child.skipped;
    case "ifNotSuspended": return child.attempted && !child.suspended;
    default: return true;
  }
}

function aggregateStatus(rules,children,field,positive,negative) {
  const selected=rules.filter(rule=>rule.action===positive || rule.action===negative);
  const positiveChildren=children.filter(child=>participates(child,positive));
  const negativeChildren=children.filter(child=>participates(child,negative));
  if (selected.length) {
    if (selected.some(rule=>rule.action===negative && matches(rule,negativeChildren))) return false;
    return selected.some(rule=>rule.action===positive && matches(rule,positiveChildren)) ? true : null;
  }
  if (negativeChildren.every(child=>child[field]!==null) && negativeChildren.some(child=>child[field]===false)) return false;
  return positiveChildren.length && positiveChildren.every(child=>child[field]===true) ? true : null;
}

function weightedMeasure(children) {
  let total=0, weights=0;
  for (const child of children) {
    if (child.measure===null) continue;
    const weight=child.policy?.weight ?? 1;
    total+=child.measure*weight;
    weights+=weight;
  }
  return weights ? Math.min(1,Math.max(-1,total/weights)) : null;
}

export function scormActivityRollup(tree,rows,branch,shared,index=0,progressRows=rows) {
  function evaluate(index) {
    const {scoId,children,primary,policy}=tree[index];
    if (!children.length) {
      const skipped=Boolean(branch.get(scoId)?.has("skip"));
      if (skipped && !policy?.requiredFor) return null;
      const progress=progressRows.get(scoId);
      const row=rows.get(scoId);
      const data=row ? JSON.parse(row.data_json) : {};
      const completion=data["cmi.completion_status"];
      const completed=completion==="completed" ? true : ["incomplete","not attempted"].includes(completion) ? false : null;
      const objective=scormPrimaryResult(data,primary,shared);
      return {policy,skipped,attempted:Boolean(progress?.rollup_attempt_started || row),
        suspended:Boolean(progress?.rollup_attempt_suspended),completed,...objective,
        successRequired:Boolean(primary?.byMeasure || objective.satisfied===false),unsupported:Boolean(policy?.unsupported)};
    }
    const applicable=children.map(evaluate).filter(Boolean);
    if (!applicable.length && index!==0 && !policy?.requiredFor) return null;
    const rules=policy?.rules || [];
    const completion=applicable.filter(child=>child.policy?.includeCompletion!==false);
    const success=applicable.filter(child=>child.policy?.includeSuccess!==false);
    const attempted=applicable.some(child=>child.attempted);
    const suspended=applicable.some(child=>child.suspended);
    const skipped=applicable.every(child=>child.skipped);
    if (policy?.unsupported || applicable.some(child=>child.unsupported)) {
      return {policy,attempted,suspended,skipped,completed:null,satisfied:null,measure:null,unsupported:true};
    }
    const measure=weightedMeasure(applicable);
    const completed=aggregateStatus(rules,completion,"completed","completed","incomplete");
    const rolled=aggregateStatus(rules,success,"satisfied","satisfied","notSatisfied");
    const objective=scormPrimaryResult({
      "cmi.score.scaled":measure===null ? "" : String(measure),
      "cmi.success_status":rolled===null ? "unknown" : rolled ? "passed" : "failed",
    },primary,shared);
    const successRequired=Boolean(primary?.byMeasure || rules.some(rule=>rule.action==="satisfied" || rule.action==="notSatisfied") ||
      success.some(child=>child.successRequired && (participates(child,"satisfied") || participates(child,"notSatisfied"))));
    return {policy,attempted,suspended,skipped,completed,...objective,successRequired};
  }

  return evaluate(index);
}

export function evaluateScormRollup(tree,rows,branch,shared,progressRows=rows) {
  const state=scormActivityRollup(tree,rows,branch,shared,0,progressRows);
  if (!state?.attempted) return null;
  const completionStatus=state.completed===true ? "completed" : state.completed===false ? "incomplete" : "unknown";
  const successStatus=state.satisfied===true ? "passed" : state.satisfied===false ? "failed" : "unknown";
  return {completionStatus,successStatus,score:state.measure===null ? null : Math.round(Math.max(0,state.measure)*10000)/100,
    counted:state.completed===true && (state.satisfied===true || (state.satisfied===null && !state.successRequired))};
}

export function loadScormRollup(db,assignmentId,materialId) {
  return db.prepare(`SELECT completion_status AS completionStatus, success_status AS successStatus,
    score_percent AS score, counted_at AS countedAt FROM scorm_package_results WHERE assignment_id=? AND material_id=?`)
    .get(assignmentId,materialId) ?? null;
}

export function saveScormRollup(db,assignmentId,materialId,result,now) {
  db.prepare(`INSERT INTO scorm_package_results(assignment_id,material_id,completion_status,success_status,score_percent,updated_at,counted_at)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(assignment_id,material_id) DO UPDATE SET completion_status=excluded.completion_status,
    success_status=excluded.success_status,score_percent=excluded.score_percent,updated_at=excluded.updated_at,counted_at=excluded.counted_at
    WHERE scorm_package_results.counted_at IS NULL`)
    .run(assignmentId,materialId,result.completionStatus,result.successStatus,result.score,now,result.counted ? now : null);
}
