import { matchesCellPosition } from "./learning-goal-evidence.mjs";
import { cellAudienceMembership } from "./cell-distribution.mjs";

const registered = new WeakSet();
export function installLibraryReviewFunctions(db) {
  if (registered.has(db)) return;
  db.function("library_review_position",{deterministic:true},(positions,title)=>Number(matchesCellPosition(positions,title)));
  registered.add(db);
}

export function libraryReviewAudience(employeeTable) {
  return `audience(employee_id,id,parent_id) AS (
    SELECT e.id,u.id,u.parent_id FROM ${employeeTable} e JOIN org_units u ON u.id=e.org_unit_id
    WHERE e.employment_status='active' AND u.active=1
    UNION SELECT a.employee_id,u.id,u.parent_id FROM audience a JOIN org_units u ON u.id=a.parent_id WHERE u.active=1
  )`;
}

export const libraryReviewVisible = `e.employment_status='active' AND v.status='published' AND (i.visibility='company' OR
  i.visibility='org' AND EXISTS(SELECT 1 FROM audience a WHERE a.employee_id=e.id AND a.id=i.org_unit_id))
  AND (
    i.workspace_only=0 AND NOT EXISTS (
      SELECT 1 FROM library_cell_review_sources source WHERE source.employee_id=r.employee_id AND source.item_id=r.item_id AND source.item_version=r.item_version
    )
    OR i.status='published' AND EXISTS (
      SELECT 1 FROM learning_cell_materials pin JOIN learning_cells c ON c.id=pin.cell_id AND c.current_version=pin.cell_version
      JOIN learning_cell_versions version ON version.cell_id=c.id AND version.version=c.current_version
      WHERE pin.item_id=r.item_id AND pin.item_version=r.item_version AND version.published_at IS NOT NULL
        AND c.archived_at IS NULL AND v.scan_status='clean'
        AND (version.distribution_json IS NULL
          AND (version.org_unit_id IS NULL OR EXISTS(SELECT 1 FROM audience a WHERE a.employee_id=e.id AND a.id=version.org_unit_id))
          AND library_review_position(version.positions_json,e.position_title)=1
          OR version.distribution_json IS NOT NULL AND ${cellAudienceMembership("version","availability","e","SELECT id FROM audience WHERE employee_id=e.id")})
        AND (EXISTS (SELECT 1 FROM library_cell_review_sources source WHERE source.employee_id=r.employee_id
             AND source.item_id=r.item_id AND source.item_version=r.item_version AND source.cell_id=c.id)
          OR NOT EXISTS (SELECT 1 FROM library_cell_review_sources source WHERE source.employee_id=r.employee_id
             AND source.item_id=r.item_id AND source.item_version=r.item_version))
    )
  )`;

export function accessibleLibraryReview(db,employeeId,itemId,version) {
  installLibraryReviewFunctions(db);
  return db.prepare(`WITH RECURSIVE viewer AS (SELECT * FROM employees WHERE id=?), ${libraryReviewAudience("viewer")}
    SELECT r.acknowledged_at FROM viewer e JOIN library_read_requirements r ON r.employee_id=e.id
    JOIN library_versions v ON v.item_id=r.item_id AND v.version=r.item_version
    JOIN library_items i ON i.id=r.item_id
    WHERE r.item_id=? AND r.item_version=? AND ${libraryReviewVisible}`).get(employeeId,itemId,version);
}

export function pendingReviews(db, employeeId) {
  installLibraryReviewFunctions(db);
  return db.prepare(`WITH RECURSIVE viewer AS (SELECT * FROM employees WHERE id=?), ${libraryReviewAudience("viewer")}
    SELECT r.item_id,r.item_version,r.assigned_at,r.due_at,v.title FROM viewer e
    JOIN library_read_requirements r ON r.employee_id=e.id
    JOIN library_versions v ON v.item_id=r.item_id AND v.version=r.item_version
    JOIN library_items i ON i.id=r.item_id
    WHERE r.acknowledged_at IS NULL AND ${libraryReviewVisible}
    ORDER BY r.due_at IS NULL,r.due_at,r.assigned_at DESC,r.item_id,r.item_version DESC`).all(employeeId);
}
