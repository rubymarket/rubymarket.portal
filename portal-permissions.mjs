import { randomUUID } from "node:crypto";

const scopedPermissions = new Set(["learning.assign", "results.read", "reports.read"]);
const trainingPermissions = new Set([
  "courses.manage", "tests.manage", "learning.assign", "learning.automation", "results.read", "results.correct",
  "reports.read", "library.manage", "tasks.manage", "certificates.manage", "news.manage", "calendar.manage",
]);
export const scopedManagementRoles = new Set(["store_manager", "area_manager", "regional_manager"]);
const unitTypes = new Set(["company", "region", "area", "store", "department", "team"]);

export function roleAllows(role, permission) {
  if (role.code === "portal_admin") return true;
  if (role.code === "training_manager") return trainingPermissions.has(permission);
  if (scopedManagementRoles.has(role.code)) return Boolean(role.scope_org_unit_id) && (scopedPermissions.has(permission) || permission === "tasks.review");
  return role.permissions?.includes(permission) && (!role.scope_org_unit_id || scopedPermissions.has(permission));
}

export function permissionScope(roles, permission) {
  const matches = roles.filter(role => roleAllows(role, permission));
  return {
    global: matches.some(role => !role.scope_org_unit_id),
    orgUnits: [...new Set(matches.map(role => role.scope_org_unit_id).filter(Boolean))],
  };
}

export const visibleEmployeesCte = `WITH RECURSIVE permitted_units(id) AS (
  SELECT id FROM org_units WHERE active=1 AND id IN (SELECT value FROM json_each(?))
  UNION SELECT child.id FROM org_units child JOIN permitted_units parent ON child.parent_id=parent.id WHERE child.active=1
), visible_employees AS (
  SELECT * FROM employees e WHERE ?=1 OR (e.employment_status='active' AND e.org_unit_id IN (SELECT id FROM permitted_units))
)`;

export function employeeScopeArguments({ global, orgUnits }) {
  return global || orgUnits.length ? [JSON.stringify(orgUnits), Number(global)] : null;
}

export function hasPermission(employee, permission, { global = false } = {}) {
  return employee?.roles?.some(role => (!global || !role.scope_org_unit_id) && roleAllows(role, permission)) || false;
}

export function customRoleDefinitions(db, includeArchived = false) {
  return db.prepare(`SELECT r.id,r.code,r.name,r.description,r.active,s.scope_type AS scopeType,s.revision,
      (SELECT json_group_array(p.code) FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.role_id=r.id) AS permission_codes
    FROM roles r JOIN custom_role_settings s ON s.role_id=r.id WHERE (? OR r.active=1) ORDER BY r.name,r.id`)
    .all(Number(includeArchived)).map(({ permission_codes, ...row }) => ({
      ...row, active: Boolean(row.active), permissions: JSON.parse(permission_codes).sort(),
    }));
}

const fail = (status, message) => Object.assign(new Error(message), { status });

export async function handleCustomRoles({ db, req, res, url, json, readJson, getAdmin }) {
  if (!getAdmin()) throw fail(403, "Требуются права администратора портала.");
  const root = "/api/admin/access/custom-roles";
  const definitions = db.prepare("SELECT code,description FROM permissions ORDER BY description").all()
    .map(row => ({ ...row, scoped: scopedPermissions.has(row.code) }));
  if (req.method === "GET" && url.pathname === root) return json(res, 200, {
    roles: customRoleDefinitions(db, true), permissions: definitions, scopeTypes: [...unitTypes],
  });
  const id = /^\/api\/admin\/access\/custom-roles\/([a-f0-9-]{36})$/.exec(url.pathname)?.[1];
  const create = req.method === "POST" && url.pathname === root;
  if (!create && !(id && req.method === "PUT")) throw fail(404, "Действие с ролью не найдено.");
  const body = await readJson(req, 8192);
  const actor = getAdmin();
  if (!actor) throw fail(403, "Доступ к управлению ролями отозван.");
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const scopeType = body?.scopeType || null;
  const known = new Map(definitions.map(row => [row.code, row]));
  if (!name || name.length > 100 || description.length > 500 || (scopeType && !unitTypes.has(scopeType)) ||
      typeof body?.active !== "boolean" || !Array.isArray(body?.permissions) || !body.permissions.length ||
      body.permissions.some(code => !known.has(code) || scopeType && !known.get(code).scoped)) {
    throw fail(400, "Укажите название, права и допустимую область роли.");
  }
  const permissions = [...new Set(body.permissions)].sort();
  if (permissions.includes("results.correct") && !permissions.includes("results.read")) {
    throw fail(400, "Добавьте право просмотра результатов для корректировки попыток.");
  }
  const now = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    const before = id ? customRoleDefinitions(db, true).find(role => role.id === id) : null;
    if (id && !before) throw fail(404, "Пользовательская роль не найдена.");
    if (before && before.revision !== body.revision) throw fail(409, "Роль уже изменилась. Обновите список.");
    if (before && before.scopeType !== scopeType && db.prepare("SELECT 1 FROM account_role_assignments WHERE role_id=? AND valid_to IS NULL").get(id)) {
      throw fail(409, "Перед сменой области отзовите назначения роли и приостановите её автоназначение.");
    }
    if (before && before.scopeType !== scopeType && db.prepare("SELECT 1 FROM scoped_role_rules WHERE role_code=? AND enabled=1").get(before.code)) {
      throw fail(409, "Перед сменой области приостановите правила автоназначения роли.");
    }
    const roleId = id || randomUUID(), code = before?.code || `custom_${roleId}`;
    const revision = (before?.revision ?? 0) + 1;
    db.prepare(`INSERT INTO roles(id,code,name,description,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,active=excluded.active,updated_at=excluded.updated_at`)
      .run(roleId, code, name, description, Number(body.active), now, now);
    db.prepare(`INSERT INTO custom_role_settings(role_id,scope_type,revision) VALUES(?,?,?)
      ON CONFLICT(role_id) DO UPDATE SET scope_type=excluded.scope_type,revision=excluded.revision`).run(roleId, scopeType, revision);
    db.prepare("DELETE FROM role_permissions WHERE role_id=?").run(roleId);
    const grant = db.prepare("INSERT INTO role_permissions(role_id,permission_id) SELECT ?,id FROM permissions WHERE code=?");
    for (const permission of permissions) grant.run(roleId, permission);
    if (!body.active) {
      db.prepare("UPDATE scoped_role_rules SET enabled=0,revision=revision+1,updated_at=? WHERE role_code=? AND enabled=1").run(now, code);
      db.prepare("UPDATE account_role_assignments SET valid_to=? WHERE role_id=? AND valid_to IS NULL").run(now, roleId);
    }
    const after = { id: roleId, code, name, description, scopeType, permissions, active: body.active, revision };
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,after_json,occurred_at)
      VALUES(?,?,?,'portal.custom_role.saved','role',?,?,?,?)`)
      .run(randomUUID(), actor.id, actor.employeeNumber, roleId, before ? JSON.stringify(before) : null, JSON.stringify(after), now);
    db.exec("COMMIT");
    return json(res, create ? 201 : 200, { role: after });
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}
