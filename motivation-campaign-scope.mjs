export const campaignLineage = `WITH RECURSIVE lineage(id,parent_id) AS (
  SELECT u.id,u.parent_id FROM employees e JOIN org_units u ON u.id=e.org_unit_id
  WHERE e.id=? AND e.employment_status='active' AND u.active=1
  UNION SELECT u.id,u.parent_id FROM org_units u JOIN lineage l ON l.parent_id=u.id WHERE u.active=1
)`;

export const campaignAudience = `(c.audience='company' OR EXISTS (
  SELECT 1 FROM motivation_campaign_units cu JOIN lineage l ON l.id=cu.unit_id WHERE cu.campaign_id=c.id
))`;

export function campaignForMotivationRule(db,campaignId,employeeId) {
  return db.prepare(`${campaignLineage}
    SELECT c.id,c.title,c.status,c.starts_at,c.ends_at,c.published_at,
      ${campaignAudience} AND EXISTS (
        SELECT 1 FROM employees e WHERE e.id=? AND e.employment_status='active'
      ) AS eligible
    FROM motivation_campaigns c WHERE c.id=?`).get(employeeId ?? null,employeeId ?? null,campaignId);
}
