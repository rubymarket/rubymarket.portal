import { matchesCellPosition, validCellStudyAssignment } from "./learning-goal-evidence.mjs";
import { prepareLearningMetric } from "./learning-metric-queries.mjs";
import { sharedMaterialStudy } from "./learning-cell-material-study.mjs";
import { cellAudienceMembership } from "./cell-distribution.mjs";

export function employeeLearningCoverage(db,employeeId,now=new Date().toISOString(),{details=false}={}) {
  const rows = prepareLearningMetric(db, `WITH RECURSIVE staff AS (
    SELECT id,org_unit_id,position_title,position_id,employment_status FROM employees WHERE id=:id AND employment_status='active'
  ), units(id,parent_id) AS (
    SELECT u.id,u.parent_id FROM org_units u JOIN staff e ON e.org_unit_id=u.id WHERE u.active=1
    UNION SELECT u.id,u.parent_id FROM org_units u JOIN units child ON child.parent_id=u.id WHERE u.active=1
  ), restart AS (
    SELECT COALESCE(MAX(occurred_at),'') AS since FROM audit_log WHERE object_type='employee' AND object_id=:id
    AND action='employee.roster_returned' AND occurred_at<=:now AND json_extract(after_json,'$.mode')='restart'
  ), route_study AS (
    SELECT s.cell_id,s.cell_version,MAX(s.completed_at) AS last_studied
    FROM learning_assignments a JOIN learning_cell_study_events s ON s.assignment_id=a.id CROSS JOIN restart
    WHERE a.employee_id=:id AND ${validCellStudyAssignment("a")}
      AND s.completed_at>restart.since AND s.completed_at<=:now
    GROUP BY s.cell_id,s.cell_version
  ), material_study AS (
    SELECT s.cell_id,s.cell_version,MAX(s.completed_at) AS last_studied
    FROM learning_cell_material_study s CROSS JOIN restart
    JOIN learning_cell_materials m ON m.cell_id=s.cell_id AND m.cell_version=s.cell_version
      AND m.item_id=s.item_id AND m.item_version=s.item_version AND m.required=1
    WHERE s.employee_id=:id AND ${sharedMaterialStudy("s")} AND s.completed_at>restart.since AND s.completed_at<=:now
    GROUP BY s.cell_id,s.cell_version
    HAVING COUNT(DISTINCT m.position)=(SELECT COUNT(*) FROM learning_cell_materials required
      WHERE required.cell_id=s.cell_id AND required.cell_version=s.cell_version AND required.required=1)
  )
  SELECT c.id,v.title,v.version,v.positions_json,v.distribution_json,e.position_title AS position,
    NULLIF(MAX(COALESCE(r.last_studied,''),COALESCE(s.last_studied,'')),'') AS studiedAt
  FROM learning_cells c JOIN learning_cell_versions v ON v.cell_id=c.id AND v.version=c.current_version
  CROSS JOIN staff e LEFT JOIN route_study r ON r.cell_id=c.id AND r.cell_version=v.version
  LEFT JOIN material_study s ON s.cell_id=c.id AND s.cell_version=v.version
  WHERE c.archived_at IS NULL AND v.published_at<=:now
    AND ((v.distribution_json IS NULL AND (v.org_unit_id IS NULL OR v.org_unit_id IN (SELECT id FROM units)))
      OR (v.distribution_json IS NOT NULL AND ${cellAudienceMembership("v","availability","e","SELECT id FROM units")}))
    AND EXISTS(SELECT 1 FROM learning_cell_materials m WHERE m.cell_id=c.id AND m.cell_version=v.version AND m.required=1)
    AND NOT EXISTS(SELECT 1 FROM learning_cell_materials m
      JOIN library_items i ON i.id=m.item_id JOIN library_versions f ON f.item_id=m.item_id AND f.version=m.item_version
      WHERE m.cell_id=c.id AND m.cell_version=v.version AND m.required=1 AND (
        i.status<>'published' OR f.status<>'published' OR f.scan_status<>'clean' OR
        NOT (i.visibility='company' OR i.visibility='org' AND i.org_unit_id IN (SELECT id FROM units))
      ))`).all({id:employeeId,now}).filter(row=>row.distribution_json || matchesCellPosition(row.positions_json,row.position));
  const total = rows.length;
  const studied = rows.filter(row=>row.studiedAt).length;
  const summary = {total,studied,value:total ? Math.round(studied*1000/total)/10 : null};
  if (!details) return summary;
  return { ...summary, topics:rows
    .map(({id,title,version,studiedAt})=>({id,title,version,studiedAt}))
    .sort((a,b)=>Number(Boolean(a.studiedAt))-Number(Boolean(b.studiedAt)) || a.title.localeCompare(b.title,"ru") || a.id.localeCompare(b.id)) };
}
