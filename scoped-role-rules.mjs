import { randomUUID } from "node:crypto";
import { customRoleDefinitions } from "./portal-permissions.mjs";

export const scopedRoleRulesPath = "/api/admin/access/role-rules";
export const scopedRoleDefinitions = [
  { code: "store_manager", name: "Управляющий магазином", scopeType: "store" },
  { code: "area_manager", name: "Региональный управляющий", scopeType: "area" },
  { code: "regional_manager", name: "Руководитель региона", scopeType: "region" },
];
function scopeDefinitions(db, includeArchived = false) {
  return [...scopedRoleDefinitions, ...customRoleDefinitions(db, includeArchived).filter(role => role.scopeType)];
}
const fail = (status, message) => Object.assign(new Error(message), { status });
const clean = input => typeof input === "string" ? input.trim() : "";
const positionKey = title => clean(title).normalize("NFKC").replace(/\s+/gu, " ").toLocaleLowerCase("ru");
const grantKey = row => JSON.stringify([row.account_id, row.role_id, row.scope_org_unit_id]);

function transact(db, operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function officeData(db, changedUnit = null) {
  const units = new Map(db.prepare("SELECT id,name,unit_type,parent_id FROM org_units WHERE active=1").all().map(row => [row.id, row]));
  if (changedUnit) {
    const { active, ...unit } = changedUnit;
    if (active) units.set(unit.id,unit);
    else units.delete(unit.id);
  }
  const employees = db.prepare(`SELECT a.id AS account_id,e.id AS employee_id,e.full_name,e.employee_number,e.org_unit_id,e.position_title
    FROM accounts a JOIN employees e ON e.id=a.employee_id WHERE a.status='active' AND e.employment_status='active' ORDER BY e.full_name,e.id`).all();
  const roles = new Map(db.prepare("SELECT id,code FROM roles WHERE active=1").all().map(row => [row.code, row.id]));
  const byPosition = new Map();
  for (const employee of employees) {
    const position = positionKey(employee.position_title);
    if (!position) continue;
    if (!byPosition.has(position)) byPosition.set(position, []);
    byPosition.get(position).push(employee);
  }
  const paths = new Map();
  function orgPath(id) {
    if (paths.has(id)) return paths.get(id);
    const chain = [], seen = new Set();
    let current = units.get(id);
    while (current && !seen.has(current.id)) {
      chain.push(current);
      seen.add(current.id);
      current = units.get(current.parent_id);
    }
    paths.set(id, chain);
    return chain;
  }
  return { byPosition, roles, orgPath, definitions: new Map(scopeDefinitions(db).map(role => [role.code, role])) };
}

function matches(office, rule) {
  const role = office.definitions.get(rule.role_code);
  const roleId = office.roles.get(rule.role_code);
  if (!role || !roleId) return [];
  const chosen = positionKey(rule.position_title);
  const rows = [];
  for (const employee of office.byPosition.get(chosen) || []) {
    const chain = office.orgPath(employee.org_unit_id);
    const boundary = rule.org_unit_id ? chain.findIndex(unit => unit.id === rule.org_unit_id) : chain.length - 1;
    const scopeIndex = chain.findIndex(unit => unit.unit_type === role.scopeType);
    if (scopeIndex < 0 || scopeIndex > boundary) continue;
    const scope = chain[scopeIndex];
    rows.push({ ...employee, role_id: roleId, scope_org_unit_id: scope.id, scope_name: scope.name });
  }
  return rows;
}

function audit(db, actor, action, type, id, details, now) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(randomUUID(), actor?.id ?? null, actor?.employeeNumber ?? "system", action, type, id, JSON.stringify(details), now);
}

function plannedGrants(db, changedUnit) {
  const rules = db.prepare("SELECT * FROM scoped_role_rules WHERE enabled=1 ORDER BY id").all();
  const next = new Map();
  if (rules.length) {
    const office = officeData(db,changedUnit);
    for (const rule of rules) {
      for (const row of matches(office, rule)) {
        const key = grantKey(row);
        if (!next.has(key)) next.set(key, { ...row, ruleIds: [] });
        next.get(key).ruleIds.push(rule.id);
      }
    }
  }
  return next;
}

export function previewScopedRoleChanges(db, changedUnit) {
  const current = plannedGrants(db);
  const next = plannedGrants(db,changedUnit);
  const gained = [...next].filter(([key])=>!current.has(key)).map(([,row])=>row);
  const lost = [...current].filter(([key])=>!next.has(key)).map(([,row])=>row);
  return { gained, lost };
}

// The write transaction covers the grant diff and the dirty flag.
function reconcile(db, now, actor = null) {
  const existing = db.prepare(`SELECT id,account_id,role_id,scope_org_unit_id FROM account_role_assignments
    WHERE automation_managed=1 AND valid_to IS NULL`).all();
  const next = plannedGrants(db);
  const close = db.prepare("UPDATE account_role_assignments SET valid_to=? WHERE id=? AND valid_to IS NULL");
  const insert = db.prepare(`INSERT INTO account_role_assignments
    (id,account_id,role_id,scope_org_unit_id,assignment_source,assigned_by,valid_from,created_at,automation_managed)
    VALUES(?,?,?,?,'rule',?,?,?,1)`);
  let revoked = 0, assigned = 0;
  for (const entry of existing) {
    const key = grantKey(entry);
    if (next.delete(key)) continue;
    close.run(now, entry.id);
    audit(db, actor, "scoped_role.revoked", "account_role_assignment", entry.id, entry, now);
    revoked += 1;
  }
  for (const row of next.values()) {
    const id = randomUUID();
    insert.run(id, row.account_id, row.role_id, row.scope_org_unit_id, actor?.id ?? "scoped-role-rules", now, now);
    audit(db, actor, "scoped_role.assigned", "account_role_assignment", id,
      { employeeId: row.employee_id, scopeOrgUnitId: row.scope_org_unit_id, roleId: row.role_id, ruleIds: row.ruleIds }, now);
    assigned += 1;
  }
  db.prepare("UPDATE scoped_role_reconciliation SET dirty=0 WHERE id=1").run();
  return { assigned, revoked };
}

export function reconcileScopedRolesIfDirty(db, now) {
  if (db.prepare("SELECT dirty FROM scoped_role_reconciliation WHERE id=1").get().dirty) {
    transact(db, () => reconcile(db, now));
  }
}

function ruleFields(db, input) {
  const title = clean(input?.title);
  const position = clean(input?.positionTitle);
  const role = clean(input?.roleCode);
  const orgId = clean(input?.orgUnitId) || null;
  if (!title || title.length > 120 || !position || position.length > 180 || !scopeDefinitions(db, !input?.enabled).some(item => item.code === role) ||
      typeof input.enabled !== "boolean") {
    throw fail(400, "Укажите название правила, точную должность и роль руководителя.");
  }
  if (orgId && !db.prepare("SELECT 1 FROM org_units WHERE id=? AND (active=1 OR ?=0)").get(orgId, Number(input.enabled))) {
    throw fail(400, "Выберите действующее подразделение.");
  }
  return { title, position_title: position, role_code: role, org_unit_id: orgId, enabled: Number(input.enabled) };
}

function saveRule(db, actor, id, input) {
  return transact(db, () => {
    const rule = ruleFields(db, input);
    const current = id ? db.prepare("SELECT * FROM scoped_role_rules WHERE id=?").get(id) : null;
    if (id && !current) throw fail(404, "Правило не найдено.");
    if (current && current.revision !== input.revision) throw fail(409, "Правило уже изменилось. Обновите список.");
    const ruleId = current?.id || randomUUID();
    const revision = (current?.revision || 0) + 1;
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO scoped_role_rules(id,title,role_code,position_title,org_unit_id,enabled,revision,updated_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,role_code=excluded.role_code,
      position_title=excluded.position_title,org_unit_id=excluded.org_unit_id,enabled=excluded.enabled,revision=excluded.revision,updated_at=excluded.updated_at`)
      .run(ruleId, rule.title, rule.role_code, rule.position_title, rule.org_unit_id, rule.enabled, revision, now);
    audit(db, actor, "scoped_role.rule_saved", "scoped_role_rule", ruleId, { ...rule, revision }, now);
    return { id: ruleId, revision, ...reconcile(db, now, actor) };
  });
}

export async function handleScopedRoleRules({ db, req, res, url, json, readJson, getAdmin, expectedOrigin }) {
  if (!getAdmin()) throw fail(403, "Требуются права администратора портала.");
  if (req.method !== "GET" && req.headers.origin && req.headers.origin !== expectedOrigin) throw fail(403, "Запрос отправлен с другого адреса.");
  if (url.pathname === scopedRoleRulesPath && req.method === "GET") {
    const rules = db.prepare(`SELECT r.*,u.name AS org_name,u.active AS org_active FROM scoped_role_rules r LEFT JOIN org_units u ON u.id=r.org_unit_id
      ORDER BY r.title,r.id`).all();
    const units = db.prepare("SELECT id,name,unit_type FROM org_units WHERE active=1 ORDER BY name,id").all();
    const positions = db.prepare("SELECT DISTINCT trim(position_title) AS title FROM employees WHERE employment_status='active' AND trim(position_title)<>'' ORDER BY title")
      .all().map(row => row.title);
    return json(res, 200, { rules, roles: scopeDefinitions(db, true), units, positions });
  }
  const id = /^\/api\/admin\/access\/role-rules\/([a-f0-9-]+)$/.exec(url.pathname)?.[1];
  const preview = url.pathname === `${scopedRoleRulesPath}/preview` && req.method === "POST";
  const create = url.pathname === scopedRoleRulesPath && req.method === "POST";
  if (!preview && !create && !(id && req.method === "PUT")) throw fail(404, "Действие с правилами ролей не найдено.");
  const body = await readJson(req, 8192);
  const actor = getAdmin();
  if (!actor) throw fail(403, "Требуются права администратора портала.");
  if (preview) {
    const candidates = matches(officeData(db), ruleFields(db, { ...body, enabled: true }));
    const items = candidates.slice(0, 50).map(row => ({
      employeeId: row.employee_id, fullName: row.full_name, employeeNumber: row.employee_number, scopeName: row.scope_name, scopeId: row.scope_org_unit_id,
    }));
    return json(res, 200, { count: candidates.length, items });
  }
  return json(res, create ? 201 : 200, saveRule(db, actor, id, body));
}
