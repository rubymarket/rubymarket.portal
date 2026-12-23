import { employeeScopeArguments, permissionScope, visibleEmployeesCte } from "./portal-permissions.mjs";
import { readCellGoals } from "./learning-cell-goals.mjs";

const invalid = message=>Object.assign(new Error(message),{status:400});
const forbidden = ()=>Object.assign(new Error("Для просмотра кадровых данных нужны права назначения обучения."),{status:403});
const dimensions = {departmentIds:["org_units","подразделение"],positionIds:["hr_positions","должность"],employeeIds:["employees","сотрудника"]};
const fold = value => String(value ?? "").trim().replace(/\s+/gu," ").toLocaleLowerCase("ru");
const installed = new WeakSet();

function installSearch(db) {
  if (installed.has(db)) return;
  db.function("cell_audience_fold",{deterministic:true},fold);
  installed.add(db);
}

const emptyRule = () => ({allEmployees:false,departmentIds:[],positionIds:[],employeeIds:[]});

function readRule(value) {
  if (typeof value?.allEmployees!=="boolean") throw invalid("Проверьте правило «Все сотрудники».");
  const rule = {allEmployees:value.allEmployees};
  for (const [key,[,label]] of Object.entries(dimensions)) {
    const ids = value[key];
    if (!Array.isArray(ids) || ids.some(id=>typeof id!=="string" || !id || id.length>180)) {
      throw invalid(`Проверьте выбор в поле «${label}».`);
    }
    rule[key] = [...new Set(ids)].sort();
  }
  return rule;
}

export function readDistribution(input) {
  if (typeof input?.synchronized!=="boolean") throw invalid("Проверьте настройку синхронизации аудиторий.");
  const assignment = readRule(input.assignment);
  const availability = input.availability==null && input.synchronized ? assignment : readRule(input.availability);
  if (input.synchronized && JSON.stringify(assignment)!==JSON.stringify(availability)) {
    throw invalid("При синхронизации правила доступности должны совпадать с правилами назначения.");
  }
  return {synchronized:input.synchronized,assignment,availability:input.synchronized ? null : availability};
}

export function editorDistribution(version) {
  return version.distribution_json ? readDistribution(JSON.parse(version.distribution_json)) : null;
}

function pinnedContent(db,cellId,version) {
  const passport = db.prepare(`SELECT title,description,category,subgroup,tags_json,cover,importance,repeat_weeks,
    estimated_minutes,org_unit_id,positions_json FROM learning_cell_versions WHERE cell_id=? AND version=?`).get(cellId,version);
  const materials = db.prepare(`SELECT item_id,item_version,required,purpose FROM learning_cell_materials
    WHERE cell_id=? AND cell_version=? ORDER BY position`).all(cellId,version);
  return JSON.stringify([passport,materials,readCellGoals(db,cellId,version)]);
}

export function pinDistributionContent(db,cellId,version,prior,rules) {
  if (!prior || pinnedContent(db,cellId,prior)!==pinnedContent(db,cellId,version)) return;
  const last = db.prepare(`SELECT json_extract(distribution_json,'$.routeContentVersion') AS anchor
    FROM learning_cell_versions WHERE cell_id=? AND version=?`).get(cellId,prior);
  db.prepare("UPDATE learning_cell_versions SET distribution_json=? WHERE cell_id=? AND version=?")
    .run(JSON.stringify({...rules,routeContentVersion:last.anchor ?? prior}),cellId,version);
}

export function legacyDistribution(db, version) {
  const assignment = emptyRule();
  const names = JSON.parse(version.positions_json);
  if (version.org_unit_id) assignment.departmentIds.push(version.org_unit_id);
  const positions = new Set(names.map(fold));
  if (positions.size) assignment.positionIds = db.prepare("SELECT id,name,source_key FROM hr_positions").all()
    .filter(row=>positions.has(fold(row.name)) || positions.has(fold(row.source_key))).map(row=>row.id).sort();
  assignment.allEmployees = !version.org_unit_id && !names.length;
  return {synchronized:true,assignment,availability:null};
}

const scope = actor => employeeScopeArguments(permissionScope(actor.roles,"learning.assign"));

export function validateDistribution(db, input, {actor,previous=null} = {}) {
  const rules = readDistribution(input);
  for (const key of Object.keys(dimensions)) {
    const [table,label] = dimensions[key];
    const ids = new Set([...rules.assignment[key],...(rules.availability?.[key] ?? [])]);
    if (!ids.size) continue;
    const found = db.prepare(`SELECT id FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify([...ids]));
    if (found.length!==ids.size) throw invalid(`В распределении выбрано неизвестное значение: ${label}.`);
    if (key==="employeeIds" && actor) {
      const old = new Set([...(previous?.assignment.employeeIds ?? []),...(previous?.availability?.employeeIds ?? [])]);
      const added = [...ids].filter(id=>!old.has(id));
      if (!added.length) continue;
      const allowed = scope(actor);
      if (!allowed || db.prepare(`${visibleEmployeesCte} SELECT COUNT(*) AS total FROM visible_employees
          WHERE employment_status='active' AND id IN (SELECT value FROM json_each(?))`)
        .get(...allowed,JSON.stringify(added)).total!==added.length) throw forbidden();
    }
  }
  return rules;
}

// Used with either precomputed ancestors of one employee or descendants of selected departments.
function matchRule(rule,employee,departmentMatch) {
  return `(${employee}.employment_status='active' AND (
    json_extract(${rule},'$.allEmployees')=1 OR ${departmentMatch}
    OR ${employee}.position_id IN (SELECT value FROM json_each(${rule},'$.positionIds'))
    OR ${employee}.id IN (SELECT value FROM json_each(${rule},'$.employeeIds'))
  ))`;
}

export function cellAudienceRule(version, kind) {
  const assignment = `json_extract(${version}.distribution_json,'$.assignment')`;
  return kind==="assignment" ? assignment : `CASE WHEN json_extract(${version}.distribution_json,'$.synchronized')=1
    THEN ${assignment} ELSE json_extract(${version}.distribution_json,'$.availability') END`;
}

// The caller supplies the same active parent chain it uses for existing library authorizations.
export const cellAudienceMembership = (version,kind,employee,ancestors) => {
  const rule = cellAudienceRule(version,kind);
  return matchRule(rule,employee,`EXISTS (SELECT 1 FROM json_each(${rule},'$.departmentIds') selected
    WHERE selected.value IN (${ancestors}))`);
};

function audienceCte(scoped) {
  return `${scoped ? visibleEmployeesCte+"," : "WITH RECURSIVE"}
    rule(value) AS (VALUES(?)),
    audience_units(id) AS (
      SELECT u.id FROM org_units u, rule WHERE u.active=1 AND u.id IN (SELECT value FROM json_each(rule.value,'$.departmentIds'))
      UNION SELECT u.id FROM org_units u JOIN audience_units parent ON u.parent_id=parent.id WHERE u.active=1
    ), audience AS (
      SELECT e.id,e.full_name AS name,e.org_unit_id,e.position_title AS position,u.name AS department
      FROM ${scoped ? "visible_employees" : "employees"} e CROSS JOIN rule LEFT JOIN org_units u ON u.id=e.org_unit_id
      WHERE ${matchRule("rule.value","e","e.org_unit_id IN (SELECT id FROM audience_units)")}
    )`;
}

export function distributionEmployees(db, rule) {
  return new Set(db.prepare(`${audienceCte(false)} SELECT id FROM audience`).all(JSON.stringify(rule)).map(row=>row.id));
}

// One snapshot per planning run. Each audience is resolved in one set query regardless of staff count.
export function assignmentAudience(db) {
  const cache = new Map();
  const rule = db.prepare(`SELECT ${cellAudienceRule("v","assignment")} AS value FROM learning_cell_versions v
    JOIN learning_cells c ON c.id=v.cell_id AND c.current_version=v.version WHERE c.id=? AND c.archived_at IS NULL`);
  return (cellId,employeeId)=>{
    if (!cache.has(cellId)) {
      const row = rule.get(cellId);
      cache.set(cellId,row ? row.value ? distributionEmployees(db,JSON.parse(row.value)) : null : new Set());
    }
    return cache.get(cellId)?.has(employeeId) ?? true;
  };
}

const pageSize = 25;
function pageInput(input) {
  return {q:fold(typeof input.q==="string" ? input.q.slice(0,120) : ""),
    offset:Number.isSafeInteger(input.offset) && input.offset>=0 ? Math.min(input.offset,1_000_000) : 0};
}

export function distributionPreview(db, input, actor) {
  const allowed = scope(actor);
  if (!allowed) throw forbidden();
  const rules = validateDistribution(db,input.distribution);
  const {q,offset} = pageInput(input);
  installSearch(db);
  const counts = new Map();
  function summary(rule) {
    const key = JSON.stringify(rule);
    if (!counts.has(key)) counts.set(key,db.prepare(`${audienceCte(true)} SELECT COUNT(*) AS total FROM audience`)
      .get(...allowed,key).total);
    return counts.get(key);
  }
  const availability = rules.availability ?? rules.assignment;
  const totals = {assignment:summary(rules.assignment),availability:summary(availability)};
  let page = null;
  if (input.side==="assignment" || input.side==="availability") {
    const rule = input.side==="assignment" ? rules.assignment : availability;
    const rows = db.prepare(`${audienceCte(true)} SELECT id,name,position,department FROM audience
      WHERE instr(cell_audience_fold(name || ' ' || coalesce(position,'') || ' ' || coalesce(department,'')),?)>0
      ORDER BY cell_audience_fold(name),id LIMIT ? OFFSET ?`).all(...allowed,JSON.stringify(rule),q,pageSize+1,offset);
    page = {rows:rows.slice(0,pageSize),offset,next:rows.length>pageSize ? offset+pageSize : null};
  }
  return {totals,page,limited:!allowed[1]};
}

export function distributionDirectory(db, input, actor) {
  const {kind} = input;
  if (!Object.hasOwn(dimensions,kind)) throw invalid("Выберите справочник.");
  const {q,offset} = pageInput(input);
  const selected = Array.isArray(input.selected) ? input.selected : [];
  if (selected.some(id=>typeof id!=="string" || id.length>180)) throw invalid("Проверьте список выбранных значений.");
  const employee = kind==="employeeIds";
  const allowed = employee ? scope(actor) : [];
  if (!allowed) throw forbidden();
  installSearch(db);
  const tables = {
    departmentIds:"SELECT id,name,active=1 AS active,NULL AS department,NULL AS position FROM org_units",
    positionIds:"SELECT id,name,1 AS active,NULL AS department,NULL AS position FROM hr_positions",
    employeeIds:`SELECT e.id,e.full_name AS name,e.employment_status='active' AS active,u.name AS department,e.position_title AS position
      FROM visible_employees e LEFT JOIN org_units u ON u.id=e.org_unit_id`,
  };
  const table = `${employee ? visibleEmployeesCte+"," : "WITH"} directory AS (${tables[kind]})`;
  const chosen = db.prepare(`${table} SELECT * FROM directory WHERE id IN (SELECT value FROM json_each(?))`)
    .all(...allowed,JSON.stringify(selected));
  const rows = input.labelsOnly ? [] : db.prepare(`${table} SELECT * FROM directory WHERE active=1
    AND instr(cell_audience_fold(name || ' ' || coalesce(department,'') || ' ' || coalesce(position,'')),?)>0
    ORDER BY cell_audience_fold(name),id LIMIT ? OFFSET ?`).all(...allowed,q,pageSize+1,offset);
  return {selected:chosen,rows:rows.slice(0,pageSize),offset,next:rows.length>pageSize ? offset+pageSize : null};
}

export function distributionWarnings(db, rules) {
  const sets = [rules.assignment,...(rules.availability ? [rules.availability] : [])];
  const empty = db.prepare(`${audienceCte(false)} SELECT NOT EXISTS(SELECT 1 FROM audience) AS empty`);
  return sets.flatMap((rule,index)=>empty.get(JSON.stringify(rule)).empty
    ? [`Распределение → ${rules.synchronized ? "Назначение и доступность" : index ? "Доступность" : "Назначение"}. Аудитория пуста.`] : []);
}
