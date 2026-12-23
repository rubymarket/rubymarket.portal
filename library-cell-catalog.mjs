import { createHash, randomUUID } from "node:crypto";
import { matchesCellPosition } from "./learning-goal-evidence.mjs";
import { libraryCellIdPattern, libraryCellSearchRank, libraryMaterialSearchRank, normalizeLibraryQuery } from "./js/library-search.js";
import { cellStudyFormat } from "./learning-cell-formats.mjs";
import { materialStudyCycle } from "./learning-cell-material-study.mjs";
import { cellAudienceMembership } from "./cell-distribution.mjs";
import { categoryKey } from "./js/learning-cell-category.js";
import { autoQuestionKindsSql } from "./assessment-score.mjs";

export const libraryCellsPath = "/api/library/cells";
export const libraryLayoutPath = "/api/library/cell-layout";
export const libraryViewPath = "/api/library/cell-view";
const settingKey = "library.cell_layout";
const fail = (status,message) => Object.assign(new Error(message),{status});
const collator = new Intl.Collator("ru",{numeric:true});
const isAdmin = auth => auth?.employee.roles.some(role=>role.code==="portal_admin");

const publishedCells = `SELECT c.id,v.version,v.title,v.description,v.category,v.subgroup,v.tags_json AS cellTags,
    v.cover IS NOT NULL AS hasCover,v.positions_json,v.org_unit_id,v.review_months,v.distribution_json,v.author_id,
    EXISTS(SELECT 1 FROM learning_cell_goal_questions q JOIN bank_question_versions b
      ON b.question_id=q.question_id AND b.version=q.question_version
      WHERE q.cell_id=c.id AND q.cell_version=v.version AND b.question_type IN (${autoQuestionKindsSql})) AS hasTest
  FROM learning_cells c JOIN learning_cell_versions v ON v.cell_id=c.id AND v.version=c.current_version
  WHERE c.archived_at IS NULL AND v.published_at IS NOT NULL`;
const publishedMaterials = `SELECT i.id,i.title,i.description,i.category,i.visibility,i.org_unit_id,i.tags_json,
  v.version,v.title AS materialTitle,v.kind,v.media_type AS mediaType
  FROM library_items i JOIN library_versions v ON v.item_id=i.id AND v.version=i.current_version
  WHERE i.status='published' AND i.workspace_only=0 AND v.status='published' AND v.scan_status='clean'`;

const materialVisible = `(visibility='company' OR visibility='org' AND org_unit_id IN (SELECT value FROM json_each(?)))`;
const materialDto = (row,id,version) => ({id,version,title:row.materialTitle,kind:row.kind,mediaType:row.mediaType,
  description:row.materialDescription ?? row.description,category:row.materialCategory ?? row.category,tags:JSON.parse(row.tags_json)});

function viewerScope(db, employeeId) {
  const employee = db.prepare("SELECT position_title,org_unit_id FROM employees WHERE id=? AND employment_status='active'").get(employeeId);
  if (!employee) throw fail(401,"Войдите в портал.");
  const units = db.prepare(`WITH RECURSIVE parents(id,parent_id) AS (
    SELECT id,parent_id FROM org_units WHERE id=? AND active=1
    UNION SELECT u.id,u.parent_id FROM org_units u JOIN parents p ON p.parent_id=u.id WHERE u.active=1
  ) SELECT id FROM parents`).all(employee.org_unit_id);
  return { employeeId,position:employee.position_title, units:new Set(units.map(row=>row.id)) };
}

function* visibleCellRows(db, {employeeId,position,units}, selected = null) {
  const rows = db.prepare(`WITH cells AS (${publishedCells}${selected ? " AND c.id=:cellId" : ""})
    SELECT c.*,m.item_id AS itemId,m.item_version AS itemVersion,v.title AS materialTitle,v.kind,v.media_type AS mediaType,i.tags_json,
      COALESCE(m.purpose,CASE m.required WHEN 1 THEN 'main' ELSE 'additional' END) AS purpose,
      i.description AS materialDescription,i.category AS materialCategory
    FROM cells c CROSS JOIN employees viewer JOIN learning_cell_materials m ON m.cell_id=c.id AND m.cell_version=c.version
    JOIN library_items i ON i.id=m.item_id AND i.status='published'
    JOIN library_versions v ON v.item_id=m.item_id AND v.version=m.item_version AND v.status='published' AND v.scan_status='clean'
    WHERE viewer.id=:employeeId AND (i.visibility='company' OR i.visibility='org' AND i.org_unit_id IN (SELECT value FROM json_each(:units)))
      AND (c.distribution_json IS NULL OR ${cellAudienceMembership("c","availability","viewer","SELECT value FROM json_each(:units)")})
    ORDER BY c.id,CASE COALESCE(m.purpose,CASE m.required WHEN 1 THEN 'main' ELSE 'additional' END)
      WHEN 'main' THEN 1 WHEN 'additional' THEN 2 ELSE 3 END,m.position`).iterate({employeeId,units:JSON.stringify([...units]),...(selected && {cellId:selected})});
  for (const row of rows) {
    if (!row.distribution_json && (row.org_unit_id !== null && !units.has(row.org_unit_id) || !matchesCellPosition(row.positions_json,position))) continue;
    yield row;
  }
}

function visibleCellMaterials(db, scope, selected = null) {
  const cells = new Map();
  for (const row of visibleCellRows(db,scope,selected)) {
    if (!cells.has(row.id)) {
      cells.set(row.id,{id:row.id,type:"cell",version:row.version,title:row.title,description:row.description,category:row.category,
        subgroup:row.subgroup,tags:JSON.parse(row.cellTags),hasTest:Boolean(row.hasTest),
        coverUrl:row.hasCover ? `/api/library/cells/${row.id}/cover?v=${row.version}` : null,
        materials:[]});
    }
    cells.get(row.id).materials.push({...materialDto(row,row.itemId,row.itemVersion),purpose:row.purpose,
      studyFormat:row.review_months==null ? null : cellStudyFormat({kind:row.kind,media_type:row.mediaType})});
  }
  return [...cells.values()];
}

export function visibleLibraryCellForTest(db,employeeId,cellId) {
  for (const row of visibleCellRows(db,viewerScope(db,employeeId),cellId)) {
    if (!row.hasTest) break;
    return {id:row.id,version:row.version,title:row.title,description:row.description,authorId:row.author_id};
  }
  return null;
}

export function serveLibraryCellCover(db,employeeId,id,res) {
  const [cell] = visibleCellMaterials(db,viewerScope(db,employeeId),id);
  const cover = cell && db.prepare("SELECT cover FROM learning_cell_versions WHERE cell_id=? AND version=?").get(id,cell.version)?.cover;
  if (!cover) throw fail(404,"Обложка недоступна.");
  const [type,image] = cover.slice(5).split(";base64,");
  const bytes = Buffer.from(image,"base64");
  res.writeHead(200,{"Content-Type":type,"Content-Length":bytes.length,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"});
  res.end(bytes);
}

export function canOpenLibraryCellMaterial(db, employeeId, cellId, itemId, version) {
  return typeof cellId === "string" && libraryCellIdPattern.test(cellId) &&
    Boolean(visibleCellMaterials(db,viewerScope(db,employeeId),cellId)[0]?.materials.some(material=>material.id===itemId && material.version===version));
}

function readLayout(db) {
  const row = db.prepare("SELECT setting_value FROM portal_settings WHERE setting_key=?").get(settingKey);
  return row ? JSON.parse(row.setting_value) : {revision:0,groups:[]};
}

function arrange(all, visible, layout, keepEmpty = false) {
  const visibleById = new Map(visible.map(cell=>[cell.id,cell]));
  const titles = new Map(), ordered = new Map(), used = new Set();
  const keys = new Map(all.map(cell=>[cell.id,categoryKey(cell.category)]));
  for (const cell of [...all].sort((a,b)=>collator.compare(a.category,b.category) || collator.compare(a.title,b.title) || a.id.localeCompare(b.id))) {
    const key = keys.get(cell.id);
    if (!titles.has(key)) titles.set(key,cell.category || "Без темы");
  }
  for (const {key,cells} of layout.groups) {
    if (!titles.has(key)) continue;
    ordered.set(key,[]);
    for (const {id,category} of cells) {
      if (category!==key || !visibleById.has(id) || keys.get(id)!==key || used.has(id)) continue;
      ordered.get(key).push(visibleById.get(id));
      used.add(id);
    }
  }
  for (const [key] of titles) if (!ordered.has(key)) ordered.set(key,[]);
  const byName = [...visible].sort((a,b)=>collator.compare(a.title,b.title) || a.id.localeCompare(b.id));
  for (const cell of byName) if (!used.has(cell.id)) ordered.get(keys.get(cell.id)).push(cell);
  return [...ordered].filter(([,cells])=>keepEmpty || cells.length)
    .map(([key,cells])=>({key,title:titles.get(key),cells}));
}

function layoutOptions(db) {
  return db.prepare(`SELECT id,title,category,'cell' AS type FROM (${publishedCells})
    UNION ALL SELECT 'material:' || id,title,category,'material' FROM (${publishedMaterials}) ORDER BY id`).all();
}

const catalogRevision = options => createHash("sha256").update(JSON.stringify(options)).digest("hex");

export function hasVisibleLibraryContent(db,employeeId) {
  const scope = viewerScope(db,employeeId);
  const material = db.prepare(`SELECT 1 FROM (${publishedMaterials}) WHERE ${materialVisible} LIMIT 1`)
    .get(JSON.stringify([...scope.units]));
  if (material) return true;
  for (const row of visibleCellRows(db,scope)) return Boolean(row);
  return false;
}

function libraryCatalog(db,employeeId,{studyStatus=false}={}) {
  const scope = viewerScope(db,employeeId);
  const cells = visibleCellMaterials(db,scope);
  if (studyStatus) {
    const colors = new Map(db.prepare("SELECT normalized,color FROM learning_cell_categories WHERE color IS NOT NULL")
      .all().map(({normalized,color})=>[normalized,color]));
    const key = (cellId,cellVersion,itemId,itemVersion)=>JSON.stringify([cellId,cellVersion,itemId,itemVersion]);
    const statuses = new Map();
    for (const row of db.prepare(`SELECT s.cell_id,s.cell_version,s.item_id,s.item_version,
      CASE WHEN s.completed_at IS NOT NULL THEN 'completed'
        WHEN s.opened_at IS NOT NULL OR s.viewer_position IS NOT NULL OR s.pages<>'[]' OR s.video_ranges<>'[]'
          OR video.study_id IS NOT NULL OR launch.assignment_id IS NOT NULL THEN 'in_progress' END AS status
      FROM learning_cell_material_study s
      JOIN learning_cells c ON c.id=s.cell_id AND c.current_version=s.cell_version AND c.archived_at IS NULL
      LEFT JOIN learning_cell_video_sessions video ON video.study_id=s.id
      LEFT JOIN learning_cell_scorm_assignments scorm ON scorm.study_id=s.id
      LEFT JOIN scorm_launches launch ON launch.assignment_id=scorm.assignment_id
      WHERE s.employee_id=? AND s.cycle=?`).iterate(employeeId,materialStudyCycle(db,employeeId))) {
      statuses.set(key(row.cell_id,row.cell_version,row.item_id,row.item_version),row.status);
    }
    for (const cell of cells) {
      cell.categoryColor = colors.get(categoryKey(cell.category)) ?? null;
      for (const material of cell.materials) {
        if (!material.studyFormat) continue;
        material.studyStatus = statuses.get(key(cell.id,cell.version,material.id,material.version)) ?? null;
        material.studied = material.studyStatus==="completed";
      }
      const main = cell.materials.filter(material=>material.purpose==="main");
      cell.studyStatus = main.length && main.every(material=>material.studied) ? "completed" :
        main.some(material=>material.studyStatus) ? "in_progress" : null;
    }
  }
  const pins = new Set(cells.flatMap(cell=>cell.materials.map(material=>`${material.id}@${material.version}`)));
  for (const row of db.prepare(`SELECT * FROM (${publishedMaterials}) WHERE ${materialVisible}`).iterate(JSON.stringify([...scope.units]))) {
    if (pins.has(`${row.id}@${row.version}`)) continue;
    const material = materialDto(row,row.id,row.version);
    cells.push({id:`material:${row.id}`,title:row.title,description:row.description,category:row.category,type:"material",materials:[material]});
  }
  return arrange(layoutOptions(db),cells,readLayout(db));
}

export function searchLibrary(db, employeeId, text, limit = 5) {
  const query = normalizeLibraryQuery(text);
  const results = [];
  const seen = new Set();
  for (const group of libraryCatalog(db,employeeId)) {
    for (const cell of group.cells) {
      const cellRank = libraryCellSearchRank(query,group,cell);
      if (cell.type !== "material" && cellRank !== null) {
        results.push({rank:cellRank,type:"cell",id:cell.id,title:cell.title,topic:group.title});
      }
      for (const material of cell.materials) {
        const direct = cell.type === "material";
        const rank = direct && cellRank !== null ? cellRank : libraryMaterialSearchRank(query,material);
        const key = material.studyFormat ? `${cell.id}/${material.id}@${material.version}` : `${material.id}@${material.version}`;
        if (rank === null || seen.has(key)) continue;
        seen.add(key);
        results.push({rank,type:"material",id:material.id,title:direct ? cell.title : material.title,version:material.version,
          cellId:direct ? undefined : cell.id,topic:group.title,studyFormat:material.studyFormat ?? null});
      }
    }
  }
  return results.sort((a,b)=>a.rank-b.rank || Number(b.type==="cell")-Number(a.type==="cell") ||
    collator.compare(a.title,b.title) || (b.version ?? 0)-(a.version ?? 0))
    .slice(0,limit).map(({rank,...entry})=>entry);
}

export async function handleLibraryCellCatalog({ db, req, res, url, json, auth, readJson, recheck }) {
  const preferenceKey = `library.view:${auth.employee.id}`;
  if (url.pathname === libraryCellsPath && req.method === "GET") {
    const selected = db.prepare("SELECT setting_value FROM portal_settings WHERE setting_key=?").get(preferenceKey)?.setting_value;
    return json(res,200,{viewMode:selected==="grid" ? "grid" : "shelves",groups:libraryCatalog(db,auth.employee.id,{studyStatus:true})});
  }
  if (url.pathname === libraryViewPath && req.method === "PUT") {
    const input = await readJson(req,1024);
    if (recheck()?.employee.id!==auth.employee.id) throw fail(401,"Войдите в портал.");
    if (!["shelves","grid"].includes(input?.viewMode)) throw fail(400,"Выберите режим библиотеки.");
    db.prepare(`INSERT INTO portal_settings(setting_key,setting_value,updated_at) VALUES(?,?,?)
      ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at`)
      .run(preferenceKey,input.viewMode,new Date().toISOString());
    return json(res,200,{viewMode:input.viewMode});
  }
  if (url.pathname !== libraryLayoutPath || !["GET","PUT"].includes(req.method)) throw fail(404,"Раздел библиотеки не найден.");
  if (!isAdmin(auth)) throw fail(403,"Настройка экрана доступна администратору портала.");
  if (req.method === "GET") {
    const layout = readLayout(db), options = layoutOptions(db);
    return json(res,200,{revision:layout.revision,catalogRevision:catalogRevision(options),groups:arrange(options,options,layout,true)});
  }
  const input = await readJson(req,512*1024);
  const actor = recheck();
  if (!isAdmin(actor) || actor.employee.id !== auth.employee.id) throw fail(403,"Доступ к настройке экрана изменился.");
  if (!Number.isSafeInteger(input?.revision) || !Array.isArray(input.groups)) throw fail(400,"Проверьте настройки экрана библиотеки.");
  db.exec("BEGIN IMMEDIATE");
  try {
    const layout = readLayout(db), options = layoutOptions(db);
    const keys = new Set(options.map(cell=>categoryKey(cell.category)));
    const cells = new Map(options.map(cell=>[cell.id,categoryKey(cell.category)]));
    if (input.revision !== layout.revision || input.catalogRevision !== catalogRevision(options) || input.groups.length !== keys.size) {
      throw fail(409,"Экран или состав библиотеки изменился. Откройте настройку заново.");
    }
    const groups = input.groups.map(group=>{
      if (!keys.delete(group?.key) || !Array.isArray(group?.cellIds)) throw fail(409,"Темы библиотеки изменились. Откройте настройку заново.");
      return {key:group.key,cells:group.cellIds.map(id=>{
        if (!cells.has(id)) throw fail(409,"Состав библиотеки изменился. Откройте настройку заново.");
        const category = cells.get(id);
        if (category !== group.key) throw fail(409,"Ячейку можно переставлять только внутри её категории.");
        cells.delete(id);
        return {id,category};
      })};
    });
    if (cells.size) throw fail(409,"Состав библиотеки изменился. Откройте настройку заново.");
    const revision = layout.revision+1;
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO portal_settings(setting_key,setting_value,updated_at) VALUES(?,?,?)
      ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at`)
      .run(settingKey,JSON.stringify({revision,groups}),now);
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
      VALUES(?,?,?,'library.layout_saved','portal_setting',?,?,?)`)
      .run(randomUUID(),actor.employee.id,actor.employee.employeeNumber,settingKey,JSON.stringify({revision}),now);
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  return json(res,200,{saved:true});
}
