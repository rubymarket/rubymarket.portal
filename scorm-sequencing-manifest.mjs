const conditions = new Set(["always","attempted","completed","activityProgressKnown","satisfied","objectiveStatusKnown",
  "objectiveMeasureKnown","objectiveMeasureGreaterThan","objectiveMeasureLessThan"]);
const actions = new Set(["skip","disabled","hiddenFromChoice","stopForwardTraversal"]);
const postActions = new Set(["retry","retryAll","continue","previous","exitParent","exitAll"]);
const rulePhases = {preConditionRule:"rules",postConditionRule:"post",exitConditionRule:"exit"};
const rollupConditions = new Set(["attempted","completed","activityProgressKnown","satisfied",
  "objectiveStatusKnown","objectiveMeasureKnown"]);
const rollupActions = new Set(["satisfied","notSatisfied","completed","incomplete"]);
const rollupSets = new Set(["all","any","none","atLeastCount","atLeastPercent"]);
const rollupParticipation = new Set(["always","ifAttempted","ifNotSkipped","ifNotSuspended"]);
const rollupParticipationAttributes = {
  requiredForSatisfied:"satisfied", requiredForNotSatisfied:"notSatisfied",
  requiredForCompleted:"completed", requiredForIncomplete:"incomplete",
};
const isTrue = value=>value==="true" || value==="1";
const isFalse = value=>value==="false" || value==="0";
const validId = id=>typeof id==="string" && /^[^\s]{1,200}$/u.test(id);

export function createSequencingReader() {
  const references = new Map();
  const warnings = new Set();
  const createActivity = parent=>({parent,rules:[],post:[],exit:[],objectives:[],ref:null,rollup:null});

  function open(node,parent,attrs) {
    const name = node.local;
    node.sequence = parent?.sequence;
    node.rule = parent?.rule;
    node.objective = parent?.objective;
    node.rollupRule = parent?.rollupRule;
    if (name==="sequencing") {
      node.sequence = parent?.local==="sequencingCollection" ? createActivity(null) :
        ["item","organization"].includes(parent?.local) ? node.activity : null;
      if (node.sequence) {
        if (validId(attrs.ID)) references.set(attrs.ID,node.sequence);
        if (validId(attrs.IDRef)) node.sequence.ref=attrs.IDRef;
      }
    }
    const sequence=node.sequence;
    if (!sequence) return;
    if (name==="limitConditions") warnings.add(name);
    if (parent.local==="sequencing" && (name==="rollupRules" || name==="rollupConsiderations" ||
        (name==="deliveryControls" && isFalse(attrs.tracked)))) {
      sequence.rollup ??= {rules:[]};
      if (name==="rollupRules") {
        const weight=Number(attrs.objectiveMeasureWeight ?? 1);
        const validWeight=weight>=0 && weight<=1 && String(attrs.objectiveMeasureWeight ?? 1).trim()!=="";
        if (!validWeight) warnings.add("objectiveMeasureWeight");
        Object.assign(sequence.rollup,{includeSuccess:!isFalse(attrs.rollupObjectiveSatisfied),
          includeCompletion:!isFalse(attrs.rollupProgressCompletion),weight:validWeight ? weight : 0,
          unsupported:!validWeight || sequence.rollup.unsupported});
      } else if (name==="rollupConsiderations") {
        const requiredFor={};
        let supported=attrs.measureSatisfactionIfActive===undefined || isTrue(attrs.measureSatisfactionIfActive.trim());
        for (const [attribute,action] of Object.entries(rollupParticipationAttributes)) {
          if (!Object.hasOwn(attrs,attribute)) continue;
          const value=attrs[attribute].trim();
          if (rollupParticipation.has(value)) requiredFor[action]=value;
          else supported=false;
        }
        sequence.rollup.requiredFor=requiredFor;
        if (!supported) {
          warnings.add(name);
          sequence.rollup.unsupported=true;
        }
      } else {
        warnings.add(name);
        sequence.rollup.unsupported=true;
      }
    }
    if (name==="rollupRule" && parent.local==="rollupRules" && sequence.rollup) {
      const set=attrs.childActivitySet ?? "all", count=Number(attrs.minimumCount ?? 0), percent=Number(attrs.minimumPercent ?? 0);
      const invalid=!rollupSets.has(set) || (set==="atLeastCount" && (!Number.isInteger(count) || count<0)) ||
        (set==="atLeastPercent" && !(percent>=0 && percent<=1));
      node.rollupRule={set,count,percent,invalid,match:"any",conditions:[],action:null};
      sequence.rollup.rules.push(node.rollupRule);
    }
    if (name==="rollupConditions" && parent.local==="rollupRule" && node.rollupRule) {
      node.rollupRule.match=attrs.conditionCombination==="all" ? "all" : "any";
    }
    if (name==="rollupCondition" && parent.local==="rollupConditions" && node.rollupRule) {
      const {condition,operator="noOp"} = attrs;
      if (!rollupConditions.has(condition) || !["not","noOp"].includes(operator)) node.rollupRule.invalid=true;
      node.rollupRule.conditions.push({type:condition,negate:operator==="not"});
    }
    if (name==="rollupAction" && parent.local==="rollupRule" && node.rollupRule) node.rollupRule.action=attrs.action;
    if (Object.hasOwn(rulePhases,name) && parent.local==="sequencingRules") {
      node.rule={match:"all",conditions:[],action:""};
      sequence[rulePhases[name]].push(node.rule);
    }
    if (name==="ruleConditions" && node.rule && Object.hasOwn(rulePhases,parent.local)) {
      node.rule.match=attrs.conditionCombination==="any" ? "any" : "all";
    }
    if (name==="ruleCondition" && node.rule && parent.local==="ruleConditions") {
      const threshold=Number(attrs.measureThreshold ?? 0);
      const supported=conditions.has(attrs.condition) && Number.isFinite(threshold)
        && (!attrs.referencedObjective || validId(attrs.referencedObjective));
      if (!supported) warnings.add("ruleCondition");
      node.rule.conditions.push({type:supported ? attrs.condition : "unsupported",
        objective:attrs.referencedObjective || null,negate:attrs.operator==="not",threshold:supported ? threshold : 0});
    }
    if (name==="ruleAction" && node.rule && Object.hasOwn(rulePhases,parent.local)) {
      const supported=parent.local==="preConditionRule" ? actions.has(attrs.action) :
        parent.local==="exitConditionRule" ? attrs.action==="exit" : postActions.has(attrs.action);
      if (supported) node.rule.action=attrs.action;
      else warnings.add(parent.local==="preConditionRule" ? "ruleAction" : parent.local);
    }
    if ((name==="primaryObjective" || name==="objective") && parent.local==="objectives") {
      const primary=name==="primaryObjective";
      if (!primary && !validId(attrs.objectiveID)) return;
      node.objective={id:validId(attrs.objectiveID) ? attrs.objectiveID : null,primary,
        byMeasure:isTrue(attrs.satisfiedByMeasure),minimum:1,maps:[]};
      sequence.objectives.push(node.objective);
    }
    if (name==="mapInfo" && node.objective && validId(attrs.targetObjectiveID) && ["primaryObjective","objective"].includes(parent.local)) {
      node.objective.maps.push({target:attrs.targetObjectiveID,readStatus:!isFalse(attrs.readSatisfiedStatus),
        readMeasure:!isFalse(attrs.readNormalizedMeasure),writeStatus:isTrue(attrs.writeSatisfiedStatus),
        writeMeasure:isTrue(attrs.writeNormalizedMeasure)});
    }
    if (name==="minNormalizedMeasure" && node.objective && ["primaryObjective","objective"].includes(parent.local)) node.measure="";
  }

  function close(node) {
    if (node?.local==="rollupRule" && node.rollupRule &&
        (node.rollupRule.invalid || !rollupActions.has(node.rollupRule.action) || !node.rollupRule.conditions.length)) {
      warnings.add("rollupRule");
      node.sequence.rollup.unsupported=true;
    }
    if (node?.measure===undefined) return;
    const value=Number(node.measure.trim());
    if (node.measure.trim() && Number.isFinite(value) && value>=-1 && value<=1) node.objective.minimum=value;
  }

  function resolve(activity,chain=new Set()) {
    const empty={rules:[],post:[],exit:[],objectives:[]};
    if (chain.has(activity) || chain.size>=20) { warnings.add("sequencingCollection"); return empty; }
    const target=references.get(activity.ref);
    if (activity.ref && !target) warnings.add("sequencingCollection");
    const inherited=target ? resolve(target,new Set([...chain,activity])) : empty;
    const objectives=new Map(inherited.objectives.map(item=>[item.primary ? null : item.id,item]));
    for (const item of activity.objectives) objectives.set(item.primary ? null : item.id,item);
    const rollup=activity.rollup ? {...inherited.rollup,...activity.rollup,
      rules:activity.rollup.rules.length ? activity.rollup.rules : inherited.rollup?.rules || [],
      requiredFor:activity.rollup.requiredFor || inherited.rollup?.requiredFor ?
        {...inherited.rollup?.requiredFor,...activity.rollup.requiredFor} : undefined,
      unsupported:activity.rollup.unsupported || inherited.rollup?.unsupported} : inherited.rollup;
    const rules=phase=>activity[phase].length ? activity[phase].filter(rule=>rule.action && rule.conditions.length) : inherited[phase];
    return {rules:rules("rules"),post:rules("post"),exit:rules("exit"),objectives:[...objectives.values()],rollup};
  }

  function compile(items) {
    const policies={}, memo=new Map(), paths={}, tree=[], terminationNodes=[];
    for (const {id,activity} of items) {
      const ancestors=[];
      for (let cursor=activity;cursor;cursor=cursor.parent) ancestors.unshift(cursor);
      const sequencePath=[];
      for (const entry of ancestors) {
        if (!memo.has(entry)) {
          const {rules,post,exit,objectives,rollup}=resolve(entry);
          const key=rules.length || objectives.length || post.length || exit.length ? String(memo.size+1) : null;
          if (key) policies[key]={rules,objectives};
          const node={scoId:null,children:[],primary:objectives.find(objective=>objective.primary) ?? null,
            policy:rollup || null};
          if (entry.parent) memo.get(entry.parent).node.children.push(tree.length);
          const index=tree.length;
          tree.push(node);
          terminationNodes.push({post,exit,key,parent:memo.get(entry.parent)?.index ?? null,first:id,last:id});
          memo.set(entry,{key,node,index});
        }
        if (memo.get(entry).key) sequencePath.push(memo.get(entry).key);
        terminationNodes[memo.get(entry).index].last=id;
      }
      memo.get(activity).node.scoId=id;
      paths[id]={ policies:sequencePath, own:memo.get(activity).key, activity:memo.get(activity).index };
    }
    const rollup=tree.some(node=>node.policy || (node.children.length && node.primary?.byMeasure)) ? tree : null;
    if (rollup && tree.some(node=>node.children.length && (node.scoId || node.primary?.maps.some(map=>map.writeStatus || map.writeMeasure)))) {
      warnings.add("rollupCluster");
      for (const node of tree) {
        if (node.children.length && (node.scoId || node.primary?.maps.some(map=>map.writeStatus || map.writeMeasure))) {
          node.policy={...node.policy,unsupported:true};
        }
      }
    }
    const termination=terminationNodes.some(node=>node.post.length || node.exit.length) ? terminationNodes : null;
    const trackRollupAttempts=tree.some(node=>Object.values(node.policy?.requiredFor || {})
      .some(requirement=>requirement==="ifAttempted" || requirement==="ifNotSuspended"));
    return Object.keys(policies).length || warnings.size || rollup
      ? {policies,paths,warnings:[...warnings],rollup,termination,retryScopes:true,rollupConsiderationsVersion:1,trackRollupAttempts} : null;
  }

  return {createActivity,open,close,compile};
}
