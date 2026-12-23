import { scormRuleAction } from "./scorm-objectives.mjs";
import { scormActivityRollup } from "./scorm-rollup.mjs";
import { scormPostTransition } from "./scorm-navigation.mjs";

const completionFrom = status=>status==="completed" ? true : ["incomplete","not attempted"].includes(status) ? false : null;

export function latestScormAttempt(db,assignmentId,materialId,scoId) {
  return db.prepare(`SELECT score_percent,total_seconds FROM scorm_retry_attempts
    WHERE assignment_id=? AND material_id=? AND sco_id=? ORDER BY attempt_number DESC LIMIT 1`)
    .get(assignmentId,materialId,scoId);
}

export function scormTerminationTransition({scos,mode,adaptive,scoId,rows,branch,shared}) {
  const nodes=adaptive.termination;
  const original=adaptive.paths[scoId].activity;
  const tree=adaptive.rollup || nodes.map(node=>({scoId:node.first===node.last ? node.first : null,
    children:[],primary:null,policy:null}));
  if (!adaptive.rollup) {
    for (const [index,node] of nodes.entries()) {
      if (node.parent!==null) tree[node.parent].children.push(index);
      tree[index].primary=adaptive.policies[node.key]?.objectives.find(objective=>objective.primary) ?? null;
    }
  }
  const outcomes=new Map();
  const endedRows=new Map([...rows].filter(([,row])=>row.attempt_ended));
  function actionFor(index,phase) {
    const node=nodes[index];
    if (!node[phase].length) return undefined;
    if (!outcomes.has(index)) {
      if (index===original) {
        const record=rows.get(scoId);
        const data=record ? JSON.parse(record.data_json) : {};
        const completed=completionFrom(data["cmi.completion_status"]);
        outcomes.set(index,{data,activity:{attempted:Boolean(record),completed,known:completed!==null}});
      } else {
        const state=scormActivityRollup(tree,endedRows,branch,shared,index,rows);
        const completed=state?.completed ?? null;
        const data={
          "cmi.success_status":state?.satisfied===true ? "passed" : state?.satisfied===false ? "failed" : "unknown",
          "cmi.score.scaled":state?.measure==null ? "" : String(state.measure),
        };
        outcomes.set(index,{data,activity:{attempted:Boolean(state?.attempted),completed,known:completed!==null}});
      }
    }
    const {data,activity}=outcomes.get(index);
    return scormRuleAction(node[phase],adaptive.policies[node.key],data,activity,shared);
  }

  let current=original;
  for (let index=original;index!==null;index=nodes[index].parent) {
    if (actionFor(index,"exit")==="exit") current=index;
  }
  while (current!==null) {
    const node=nodes[current], action=actionFor(current,"post");
    if (action==="exitParent") { current=node.parent; continue; }
    if (action==="retry" || action==="retryAll") {
      const scope=action==="retryAll" ? 0 : current;
      const {first,last}=nodes[scope];
      return {kind:"retry",first,last,scope:scope===0 ? "package" : tree[scope].children.length ? "group" : "block"};
    }
    if (action) return scormPostTransition(scos,mode,branch,action,node);
    return current===original ? undefined : {kind:"close"};
  }
  return {kind:"close"};
}

export function restartScormAttempts(db,launch,scoIds,now) {
  const archive=db.prepare(`INSERT INTO scorm_retry_attempts(assignment_id,material_id,sco_id,attempt_number,data_json,completed,score_percent,total_seconds,ended_at)
    SELECT p.assignment_id,p.material_id,p.sco_id,1+COALESCE((
      SELECT max(old.attempt_number) FROM scorm_retry_attempts old
      WHERE old.assignment_id=p.assignment_id AND old.material_id=p.material_id AND old.sco_id=p.sco_id
    ),0),p.data_json,p.completed,p.score_percent,p.total_seconds,?
    FROM scorm_progress p WHERE p.assignment_id=? AND p.material_id=? AND p.sco_id=? AND p.data_json<>'{}'`);
  const reset=db.prepare(`UPDATE scorm_progress SET data_json='{}',completed=0,score_percent=NULL,attempt_ended=0,
    rollup_attempt_started=0,rollup_attempt_suspended=0
    WHERE assignment_id=? AND material_id=? AND sco_id=?`);
  for (const id of scoIds) {
    archive.run(now,launch.assignment_id,launch.material_id,id);
    reset.run(launch.assignment_id,launch.material_id,id);
  }
}
