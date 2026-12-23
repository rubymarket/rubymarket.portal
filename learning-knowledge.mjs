import { matchesCellPosition } from "./learning-goal-evidence.mjs";
import { prepareLearningMetric } from "./learning-metric-queries.mjs";

const weekMs = 7 * 24 * 60 * 60 * 1000;
const weights = { unassessed:0, needsPractice:0.25, practicing:0.5, retained:1 };

export function summarizeKnowledge(states) {
  const counts = { unassessed:0, needsPractice:0, practicing:0, retained:0 };
  for (const state of states) counts[state]++;
  return summarizeKnowledgeCounts(counts);
}

export function summarizeKnowledgeCounts(counts) {
  let total = 0, sum = 0;
  for (const [state,weight] of Object.entries(weights)) {
    total += counts[state];
    sum += counts[state]*weight;
  }
  return {formulaVersion:1,total,counts,value:total ? Math.round(sum/total*1000)/10 : null};
}

export function knowledgeState(evidence) {
  let stage = 0;
  let due = null;
  for (const { correct, occurredAt } of evidence) {
    const at = Date.parse(occurredAt);
    if (!correct || stage === 0) {
      stage = 1;
      due = at + weekMs;
    } else if (at >= due) {
      stage = Math.min(stage + 1, 5);
      due = at + [0, 0, 2, 3, 6, 12][stage] * weekMs;
    }
  }
  return { state: ["unassessed", "needsPractice", "practicing", "retained", "retained", "retained"][stage],
    nextCheckAt: due === null ? null : new Date(due).toISOString() };
}

function knowledgeGoalEvidence(db,employeeId,now,{preserveVersions=false} = {}) {
  const goals = prepareLearningMetric(db, `WITH RECURSIVE units(id,parent_id) AS (
    SELECT u.id,u.parent_id FROM org_units u JOIN employees e ON e.org_unit_id=u.id WHERE e.id=? AND u.active=1
    UNION SELECT u.id,u.parent_id FROM org_units u JOIN units child ON child.parent_id=u.id WHERE u.active=1
  )
  SELECT g.cell_id AS cellId,g.goal_id AS goalId,g.title,v.title AS cellTitle,v.category,v.positions_json AS positions,
    g.cell_version AS cellVersion,
    (SELECT COALESCE(MAX(old.cell_version),1) FROM learning_cell_goals old
      JOIN learning_cell_versions published ON published.cell_id=old.cell_id AND published.version=old.cell_version
      WHERE old.cell_id=g.cell_id AND old.goal_id=g.goal_id AND old.cell_version<=g.cell_version
        AND old.recheck=1 AND published.published_at IS NOT NULL) AS minimumVersion,
    e.position_title AS position
  FROM learning_cells c JOIN learning_cell_versions v ON v.cell_id=c.id AND v.version=c.current_version
  JOIN learning_cell_goals g ON g.cell_id=v.cell_id AND g.cell_version=v.version
  JOIN employees e ON e.id=? AND e.employment_status='active'
  WHERE c.archived_at IS NULL AND v.published_at<=? AND (v.org_unit_id IS NULL OR v.org_unit_id IN (SELECT id FROM units))
    AND (g.uses_goal_materials=0 OR EXISTS (
      SELECT 1 FROM learning_cell_goal_materials gm JOIN learning_cell_materials m USING (cell_id,cell_version,item_id)
      WHERE gm.cell_id=g.cell_id AND gm.cell_version=g.cell_version AND gm.goal_id=g.goal_id AND m.required=1
    ))
  ORDER BY v.title,c.id,g.position`).all(employeeId,employeeId,now).filter(goal=>matchesCellPosition(goal.positions,goal.position));

  const byGoal = new Map(goals.map(goal => [JSON.stringify([goal.cellId,goal.goalId]), { goal, evidence:[] }]));
  if (goals.length) {
    const evidence = prepareLearningMetric(db, `WITH period AS (
      SELECT ? AS employee_id,? AS until,COALESCE((SELECT MAX(occurred_at) FROM audit_log
        WHERE object_type='employee' AND object_id=? AND action='employee.roster_returned'
          AND occurred_at<=? AND json_extract(after_json,'$.mode')='restart'),'') AS reset_at
    )
    SELECT a.id AS attemptId,link.cell_id AS cellId,link.goal_id AS goalId,link.cell_version AS cellVersion,
      a.submitted_at AS occurredAt,MIN(answer.is_correct) AS correct,0 AS source,a.rowid AS sequence
    FROM period JOIN assessment_attempts a ON a.employee_id=period.employee_id
    JOIN learning_goal_assessment_evidence link ON link.attempt_id=a.id
    JOIN assessment_answers answer ON answer.attempt_id=link.attempt_id AND answer.question_id=link.question_id
    WHERE a.status<>'voided' AND a.submitted_at<=period.until AND a.submitted_at>period.reset_at
    GROUP BY a.id,link.cell_id,link.goal_id,link.cell_version
    UNION ALL
    SELECT 'review:'||r.package_id,q.cell_id,q.goal_id,q.cell_version,r.submitted_at,MIN(q.correct),1,r.rowid
    FROM period JOIN learning_weekly_packages p ON p.employee_id=period.employee_id
    JOIN learning_weekly_reviews r ON r.package_id=p.id
    JOIN learning_weekly_review_questions q ON q.package_id=r.package_id
    WHERE r.excluded_at IS NULL AND r.submitted_at<=period.until AND r.submitted_at>period.reset_at
    GROUP BY r.package_id,q.cell_id,q.goal_id,q.cell_version
    UNION ALL
    SELECT 'case:'||s.id,w.cell_id,link.goal_id,w.cell_version,s.reviewed_at,1,2,s.rowid
    FROM period JOIN learning_weekly_packages p ON p.employee_id=period.employee_id
    JOIN learning_weekly_cases w ON w.package_id=p.id
    JOIN practical_task_assignments a ON a.id=w.assignment_id AND a.employee_id=period.employee_id
    JOIN practical_task_submissions s ON s.id=a.current_submission_id AND s.assignment_id=a.id
    JOIN learning_cell_goal_cases link ON link.cell_id=w.cell_id AND link.cell_version=w.cell_version
      AND link.task_id=a.task_id AND link.task_revision=w.task_revision
    WHERE w.excluded_at IS NULL AND s.review_status='approved'
      AND s.reviewed_at<=period.until AND s.reviewed_at>period.reset_at
    ORDER BY occurredAt,source,sequence`).all(employeeId,now,employeeId,now);
    for (const event of evidence) {
      const entry = byGoal.get(JSON.stringify([event.cellId,event.goalId]));
      if (!entry || event.cellVersion < entry.goal.minimumVersion || event.cellVersion > entry.goal.cellVersion) continue;
      const previous = entry.evidence.at(-1);
      if (previous?.attemptId===event.attemptId && (!preserveVersions || previous.cellVersion===event.cellVersion)) {
        previous.correct = Math.min(previous.correct,event.correct);
      } else entry.evidence.push(event);
    }
  }
  return [...byGoal.values()];
}

export function employeeKnowledge(db, employeeId, now = new Date().toISOString(), {categories=false} = {}) {
  const results = knowledgeGoalEvidence(db,employeeId,now).map(({goal,evidence})=>({
    cellId:goal.cellId,cellVersion:goal.cellVersion,goalId:goal.goalId,title:goal.title,cellTitle:goal.cellTitle,
    ...(categories && {category:goal.category}),
    ...knowledgeState(evidence),
  }));
  return { ...summarizeKnowledge(results.map(goal => goal.state)), goals:results };
}

export function repeatedLearningGaps(db,employeeId,now,studiedCells) {
  const gaps = new Map();
  for (const {goal,evidence} of knowledgeGoalEvidence(db,employeeId,now,{preserveVersions:true})) {
    const lastStudied = studiedCells.get(goal.cellId);
    if (!lastStudied) continue;
    let firstError = null, lastError = null;
    for (const event of evidence) {
      if (event.cellVersion!==goal.cellVersion || event.occurredAt<lastStudied) continue;
      if (event.correct===1) firstError = lastError = null;
      else if (event.correct===0) {
        firstError ??= event.occurredAt;
        lastError = event.occurredAt;
      }
    }
    if (firstError && Date.parse(lastError)-Date.parse(firstError)>=weekMs) {
      gaps.set(goal.cellId,(gaps.get(goal.cellId) || 0)+1);
    }
  }
  return gaps;
}

