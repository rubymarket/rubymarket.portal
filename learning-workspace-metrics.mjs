import { validCellStudyAssignment } from "./learning-goal-evidence.mjs";
import { employeeKnowledge, summarizeKnowledgeCounts } from "./learning-knowledge.mjs";
import { sharedMaterialStudy } from "./learning-cell-material-study.mjs";
import { cellAudienceMembership } from "./cell-distribution.mjs";

export function workspaceCellMetrics(db,selected,now) {
  const summaries = new Map();
  if (!selected.length) return summaries;
  const wanted = JSON.stringify(selected.map(({id,version})=>({id,version})));
  const eligibility = `WITH RECURSIVE versions AS (
    SELECT v.* FROM json_each(?) target JOIN learning_cell_versions v
      ON v.cell_id=json_extract(target.value,'$.id') AND v.version=json_extract(target.value,'$.version')
    JOIN learning_cells c ON c.id=v.cell_id AND c.current_version=v.version AND c.archived_at IS NULL
    WHERE v.published_at IS NOT NULL
  ), staff AS (
    SELECT id,position_title,position_id,org_unit_id,employment_status FROM employees WHERE employment_status='active'
  ), parents(employee_id,id,parent_id) AS (
    SELECT e.id,u.id,u.parent_id FROM staff e JOIN org_units u ON u.id=e.org_unit_id AND u.active=1
    UNION SELECT p.employee_id,u.id,u.parent_id FROM parents p JOIN org_units u ON u.id=p.parent_id AND u.active=1
  ), eligible AS (
    SELECT v.cell_id,v.version,e.id AS employee_id
    FROM versions v CROSS JOIN staff e
    WHERE (v.org_unit_id IS NULL OR EXISTS(SELECT 1 FROM parents p WHERE p.employee_id=e.id AND p.id=v.org_unit_id))
      AND (json_array_length(v.positions_json)=0 OR EXISTS(SELECT 1 FROM json_each(v.positions_json)
        WHERE workspace_position(value)=workspace_position(e.position_title)))
  ), library_eligible AS (
    SELECT e.* FROM eligible e JOIN versions v ON v.cell_id=e.cell_id AND v.version=e.version WHERE v.distribution_json IS NULL
    UNION ALL
    SELECT v.cell_id,v.version,e.id AS employee_id FROM versions v CROSS JOIN staff e WHERE v.distribution_json IS NOT NULL
      AND ${cellAudienceMembership("v","availability","e","SELECT id FROM parents WHERE employee_id=e.id")}
  ), coverage_candidates AS (
    SELECT e.* FROM library_eligible e
    WHERE EXISTS(SELECT 1 FROM learning_cell_materials m WHERE m.cell_id=e.cell_id AND m.cell_version=e.version AND m.required=1)
      AND NOT EXISTS(SELECT 1 FROM learning_cell_materials m JOIN library_items i ON i.id=m.item_id
        JOIN library_versions f ON f.item_id=m.item_id AND f.version=m.item_version
        WHERE m.cell_id=e.cell_id AND m.cell_version=e.version AND m.required=1 AND
          (i.status<>'published' OR f.status<>'published' OR f.scan_status<>'clean' OR i.visibility='private' OR
           (i.visibility='org' AND NOT EXISTS(SELECT 1 FROM parents p WHERE p.employee_id=e.employee_id AND p.id=i.org_unit_id))))
  ), resets AS (
    SELECT object_id,MAX(occurred_at) AS since FROM audit_log WHERE object_type='employee' AND action='employee.roster_returned'
      AND json_extract(after_json,'$.mode')='restart' AND occurred_at<=? GROUP BY object_id
  )`;
  db.function("workspace_position",{deterministic:true},value=>String(value ?? "").trim().toLocaleLowerCase("ru"));
  const counts = db.prepare(`${eligibility}, covered AS (
    SELECT e.* FROM coverage_candidates e LEFT JOIN resets ON resets.object_id=e.employee_id WHERE EXISTS (
      SELECT 1 FROM learning_cell_study_events s JOIN learning_assignments a ON a.id=s.assignment_id
      WHERE a.employee_id=e.employee_id AND s.cell_id=e.cell_id AND s.cell_version=e.version AND ${validCellStudyAssignment("a")}
        AND s.completed_at>COALESCE(resets.since,'') AND s.completed_at<=?
    ) OR NOT EXISTS (
      SELECT 1 FROM learning_cell_materials m WHERE m.cell_id=e.cell_id AND m.cell_version=e.version AND m.required=1 AND NOT EXISTS(
        SELECT 1 FROM learning_cell_material_study s WHERE s.employee_id=e.employee_id AND s.cell_id=m.cell_id AND s.cell_version=m.cell_version
          AND s.item_id=m.item_id AND s.item_version=m.item_version AND ${sharedMaterialStudy("s")}
          AND s.completed_at>COALESCE(resets.since,'') AND s.completed_at<=?
      )
    )
  ) SELECT v.cell_id AS id,v.version,
    (SELECT count(*) FROM eligible e WHERE e.cell_id=v.cell_id AND e.version=v.version) AS audience,
    (SELECT count(*) FROM learning_cell_goals g WHERE g.cell_id=v.cell_id AND g.cell_version=v.version) AS goals,
    (SELECT count(*) FROM coverage_candidates e WHERE e.cell_id=v.cell_id AND e.version=v.version) AS coverageTotal,
    (SELECT count(*) FROM covered e WHERE e.cell_id=v.cell_id AND e.version=v.version) AS studied FROM versions v`)
    .all(wanted,now,now,now);

  for (const {id,goals,audience,coverageTotal,studied} of counts) {
    summaries.set(id,{audience,counts:{unassessed:goals*audience,needsPractice:0,practicing:0,retained:0},
      coverage:{value:coverageTotal ? Math.round(1000*studied/coverageTotal)/10 : null,studied,total:coverageTotal}});
  }
  if (counts.some(row=>row.goals && row.audience)) {
    const participants = db.prepare(`${eligibility} SELECT DISTINCT employee_id FROM eligible e WHERE
      EXISTS(SELECT 1 FROM assessment_attempts a JOIN learning_goal_assessment_evidence l ON l.attempt_id=a.id
        WHERE a.employee_id=e.employee_id AND l.cell_id=e.cell_id) OR
      EXISTS(SELECT 1 FROM learning_weekly_packages p JOIN learning_weekly_review_questions q ON q.package_id=p.id
        WHERE p.employee_id=e.employee_id AND q.cell_id=e.cell_id) OR
      EXISTS(SELECT 1 FROM learning_weekly_packages p JOIN learning_weekly_cases w ON w.package_id=p.id
        WHERE p.employee_id=e.employee_id AND w.cell_id=e.cell_id)`).all(wanted,now);
    for (const {employee_id} of participants) for (const goal of employeeKnowledge(db,employee_id,now).goals) {
      const summary = summaries.get(goal.cellId);
      if (summary && goal.state!=="unassessed") { summary.counts.unassessed--; summary.counts[goal.state]++; }
    }
  }
  return new Map([...summaries].map(([id,{counts:states,...summary}])=>[id,{...summary,knowledge:summarizeKnowledgeCounts(states)}]));
}
