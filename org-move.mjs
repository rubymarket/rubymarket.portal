import { createHash } from "node:crypto";
import { roleAllows } from "./portal-permissions.mjs";
import { previewScopedRoleChanges } from "./scoped-role-rules.mjs";

const previewLimit = 30;
const learningPermissions = ["learning.assign", "results.read", "reports.read", "tasks.review"];

function ancestorIds(units, id) {
  const chain = new Set();
  let unit = units.get(id);
  while (unit?.active && !chain.has(unit.id)) {
    chain.add(unit.id);
    unit = units.get(unit.parent_id);
  }
  return chain;
}

export function previewOrgMove(db, current, proposed, now) {
  const units = new Map(db.prepare("SELECT id,name,parent_id,active FROM org_units ORDER BY id").all().map(unit=>[unit.id,unit]));
  const oldAncestors = ancestorIds(units,current.parent_id);
  const newAncestors = ancestorIds(units,proposed.parentId);
  const loses = current.active ? [...oldAncestors].filter(id=>!proposed.active || !newAncestors.has(id)) : [];
  const gains = proposed.active ? [...newAncestors].filter(id=>!current.active || !oldAncestors.has(id)) : [];
  const unitRows = db.prepare(`WITH RECURSIVE branch(id) AS (
      SELECT :id UNION SELECT u.id FROM org_units u JOIN branch ON u.parent_id=branch.id WHERE u.active=1
    ) SELECT u.id,u.name,u.parent_id,u.active FROM branch JOIN org_units u USING(id) ORDER BY u.id`).all({id:current.id});
  const employees = db.prepare(`SELECT id,org_unit_id FROM employees
    WHERE employment_status='active' AND org_unit_id IN (SELECT value FROM json_each(?)) ORDER BY id`)
    .all(JSON.stringify(unitRows.map(unit=>unit.id)));
  const scopeRows = db.prepare(`SELECT DISTINCT e.id AS employeeId,e.full_name AS employeeName,e.employee_number AS employeeNumber,
      r.name AS roleName,r.code,grant.scope_org_unit_id,u.name AS scopeName,
      (SELECT json_group_array(p.code) FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id
       WHERE rp.role_id=r.id) AS permissionJson
    FROM account_role_assignments grant JOIN accounts a ON a.id=grant.account_id AND a.status='active'
    JOIN employees e ON e.id=a.employee_id AND e.employment_status='active'
    JOIN roles r ON r.id=grant.role_id AND r.active=1
    JOIN org_units u ON u.id=grant.scope_org_unit_id AND u.active=1
    LEFT JOIN custom_role_settings s ON s.role_id=r.id
    WHERE grant.valid_from<=? AND (grant.valid_to IS NULL OR grant.valid_to>?)
      AND (s.role_id IS NULL OR s.scope_type=u.unit_type)
      AND grant.scope_org_unit_id IN (SELECT value FROM json_each(?))
    ORDER BY e.id,r.code,u.id`).all(now,now,JSON.stringify([...loses,...gains]));
  const inheritance = scopeRows.flatMap(({permissionJson,code,...row})=>{
    const role = {code,scope_org_unit_id:row.scope_org_unit_id,permissions:JSON.parse(permissionJson)};
    const permissions = learningPermissions.filter(permission=>roleAllows(role,permission));
    if (!permissions.length) return [];
    const {scope_org_unit_id,...details} = row;
    return [{...details,scopeId:scope_org_unit_id,permissions,direction:loses.includes(scope_org_unit_id)?"loses":"gains"}];
  });
  const roleNames = new Map(db.prepare("SELECT id,name FROM roles").all().map(role=>[role.id,role.name]));
  const automatic = previewScopedRoleChanges(db,{...current,name:proposed.name,
    parent_id:proposed.parentId,active:proposed.active});
  const summarize = row => ({
    employeeId:row.employee_id, employeeName:row.full_name, employeeNumber:row.employee_number,
    roleName:roleNames.get(row.role_id), scopeId:row.scope_org_unit_id, scopeName:row.scope_name,
  });
  const automaticGains = automatic.gained.map(summarize);
  const automaticLosses = automatic.lost.map(summarize);
  const from = units.get(current.parent_id) || null, to = units.get(proposed.parentId) || null;
  const fingerprint = createHash("sha256").update(JSON.stringify([
    current.id,current.name,current.active,proposed,from,to,unitRows,employees,inheritance,automaticGains,automaticLosses,
  ])).digest("hex");
  function list(items) {
    return { total:items.length, items:items.slice(0,previewLimit) };
  }
  return {
    fingerprint, unit:current.name, from:from?.name||null, to:to?.name||null,
    activeUnits:unitRows.filter(unit=>unit.active).length, activeEmployees:employees.length,
    inheritedGains:list(inheritance.filter(row=>row.direction==="gains")),
    inheritedLosses:list(inheritance.filter(row=>row.direction==="loses")),
    automaticGains:list(automaticGains), automaticLosses:list(automaticLosses),
  };
}
