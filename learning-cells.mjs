import { randomUUID } from "node:crypto";
import { formatCompanyMinute } from "./company-calendar.mjs";
import { hasPermission } from "./portal-permissions.mjs";
import { cellGoalOptions, readCellGoals, saveCellGoals, validateCellGoals } from "./learning-cell-goals.mjs";
import { goalWorkspaceHistory, publishGoalWorkspace, readGoalWorkspace, validateGoalWorkspace, withGoalWorkspaceHistory, workspacePublishCheck } from "./learning-goal-workspace.mjs";
import { compareGoalImport } from "./learning-goal-import.mjs";
import { enqueueCellLaunch } from "./learning-weekly-launch.mjs";
import { assignUrgentCell } from "./learning-cell-launch.mjs";
import { canStartLearning, createAssignmentTree } from "./learning-api.mjs";
import { storeQuestionVersion, validateQuestions } from "./question-bank.mjs";
import { validMaterialHeader } from "./material-validation.mjs";
import { automaticMalwareScan } from "./malware-scan.mjs";
import { flaggedContentCells } from "./learning-content-quality.mjs";
import { workspaceCellMetrics } from "./learning-workspace-metrics.mjs";
import { assignLibraryReviews, audienceEmployees, libraryReviewDeadline, materialFile, materialFileAtKey, validateWorkspaceArchive } from "./library-api.mjs";
import { canOpenLibraryCellMaterial } from "./library-cell-catalog.mjs";
import { distributionDirectory, distributionPreview, distributionWarnings, editorDistribution, legacyDistribution, pinDistributionContent, validateDistribution } from "./cell-distribution.mjs";
import { categoryColor, categoryKey, categoryName, nextCategoryColor } from "./js/learning-cell-category.js";

const base = "/api/portal/manage/learning-cells";
const pageSize = 40;
const fail = (status,message) => Object.assign(new Error(message),{status});
const editable = "SELECT * FROM learning_cell_versions WHERE cell_id=? AND published_at IS NULL";
const registryViews = {
  all: "1", active: "archivedAt IS NULL", published: "archivedAt IS NULL AND currentVersion IS NOT NULL",
  drafts: "archivedAt IS NULL AND draftVersion IS NOT NULL", review: "needsReview=1",
  attention: "(missingMaterial=1 OR errorPercent IS NOT NULL)", archived: "archivedAt IS NOT NULL",
};
const registrySorts = {
  title: "learning_cell_fold(title)", category: "learning_cell_fold(category)", materials: "materials",
  questions: "questions", status: "status, displayVersion",
};

function storedMaterialAvailable(materialsDir,key,size) {
  try { materialFileAtKey(materialsDir,key,size); return true; }
  catch (error) {
    if (![404,"EACCES","EPERM","ENOTDIR","ELOOP"].includes(error.status ?? error.code)) throw error;
    return false;
  }
}

function listCells(db, params, today, now, canReadQuality, materialsDir) {
  const view = params.get("view") || "active";
  const status = params.get("status") || "all";
  const sort = params.get("sort") || "title";
  const direction = params.get("direction") || "asc";
  const offset = Number(params.get("offset") || 0);
  const query = (params.get("q") || "").trim().toLocaleLowerCase("ru");
  const category = params.get("category") || "";
  if (!Object.hasOwn(registryViews, view) || !["all","published","drafts","archived"].includes(status) ||
      !Object.hasOwn(registrySorts,sort) || !["asc","desc"].includes(direction) ||
      !Number.isSafeInteger(offset) || offset<0 || query.length>160 || category.length>100) {
    throw fail(400,"Проверьте параметры реестра.");
  }
  db.function("learning_cell_fold",{deterministic:true}, value=>categoryKey(String(value ?? "")));
  const fileStates = new Map();
  // Shared pinned files are checked once per request, including when counting flagged cells.
  db.function("learning_cell_file_available",(storageKey,size)=>{
    const key = JSON.stringify([storageKey,size]);
    if (!fileStates.has(key)) fileStates.set(key,Number(storedMaterialAvailable(materialsDir,storageKey,size)));
    return fileStates.get(key);
  });
  const flagged = JSON.stringify(canReadQuality ? flaggedContentCells(db,now) : []);
  const registry = `WITH flagged AS (SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.version') AS version,
    json_extract(value,'$.errorPercent') AS errorPercent FROM json_each(?)), versions AS (
    SELECT c.id,c.current_version AS currentVersion,c.archived_at AS archivedAt,
      COALESCE(p.title,d.title) AS title,COALESCE(p.category,d.category) AS category,
      d.version AS draftVersion,COALESCE(p.version,d.version) AS displayVersion,
      p.training_version AS trainingVersion,
      CASE WHEN p.version IS NULL THEN d.goal_workspace_json END AS draftWorkspace,
      p.review_due_on AS reviewDueOn,
      CASE WHEN c.archived_at IS NOT NULL THEN 'archived' WHEN p.version IS NOT NULL THEN 'published' ELSE 'drafts' END AS status,
      CASE WHEN c.archived_at IS NULL AND p.review_due_on<=? THEN 1 ELSE 0 END AS needsReview
    FROM learning_cells c
    LEFT JOIN learning_cell_versions d ON d.cell_id=c.id AND d.published_at IS NULL
    LEFT JOIN learning_cell_versions p ON p.cell_id=c.id AND p.version=c.current_version
  ), registry AS (
    SELECT v.*,
      (SELECT count(*) FROM learning_cell_materials m WHERE m.cell_id=v.id AND m.cell_version=v.displayVersion) AS materials,
      CASE WHEN v.draftWorkspace IS NULL THEN
        (SELECT count(*) FROM learning_cell_goal_questions q WHERE q.cell_id=v.id AND q.cell_version=v.displayVersion)
        ELSE (SELECT count(*) FROM json_each(v.draftWorkspace,'$.goals') g JOIN json_each(g.value,'$.questions') q
          WHERE NOT json_extract(g.value,'$.archived') AND NOT json_extract(q.value,'$.archived')) END AS questions,
      CASE WHEN v.status='published' AND EXISTS (
        SELECT 1 FROM learning_cell_materials m
        JOIN library_items i ON i.id=m.item_id JOIN library_versions p ON p.item_id=m.item_id AND p.version=m.item_version
        LEFT JOIN course_materials legacy ON legacy.id=p.legacy_material_id
        WHERE m.cell_id=v.id AND m.cell_version=v.displayVersion AND
          (i.status<>'published' OR i.visibility='private' OR p.status<>'published' OR p.scan_status<>'clean' OR
            CASE WHEN p.kind='file' THEN learning_cell_file_available(COALESCE(p.storage_key,legacy.storage_key),p.size_bytes)=0 ELSE 0 END)
      ) THEN 1 ELSE 0 END AS missingMaterial,
      CASE WHEN f.id IS NOT NULL THEN f.errorPercent END AS errorPercent
    FROM versions v LEFT JOIN flagged f ON f.id=v.id AND f.version=v.displayVersion AND v.status='published'
  )`;
  const where = `WHERE ${registryViews[view]} AND ${registryViews[status]} AND (?='' OR learning_cell_fold(category)=?)
    AND (?='' OR instr(learning_cell_fold(title),?))`;
  const args = [flagged,today,category,categoryKey(category),query,query];
  const total = db.prepare(registry+" SELECT count(*) AS n FROM registry "+where).get(...args).n;
  const pageOffset = Math.min(offset, Math.floor(Math.max(0,total-1)/pageSize)*pageSize);
  const order = registrySorts[sort].split(", ").map(column=>column+" "+direction).join(", ");
  const items = db.prepare(registry+" SELECT * FROM registry "+where+" ORDER BY "+order+", id LIMIT ? OFFSET ?")
    .all(...args,pageSize,pageOffset);
  const counts = db.prepare(registry+` SELECT count(*) AS "all", count(*) FILTER (WHERE ${registryViews.published}) AS published,
    count(*) FILTER (WHERE ${registryViews.drafts}) AS drafts, count(*) FILTER (WHERE needsReview=1) AS review,
    count(*) FILTER (WHERE ${registryViews.attention}) AS attention, count(*) FILTER (WHERE ${registryViews.archived}) AS archived
    FROM registry`).get(flagged,today);
  const metrics = workspaceCellMetrics(db,items.filter(item=>item.status==="published").map(item=>({id:item.id,version:item.displayVersion})),now);
  return {items:items.map(({draftWorkspace,...item})=>({...item,metrics:metrics.get(item.id) ?? null})),total,offset:pageOffset,counts,categories:cellCategories(db),
    next:pageOffset+pageSize<total ? pageOffset+pageSize : null};
}

function cellCategoryDirectory(db) {
  const used = new Map();
  for (const {category} of db.prepare(`SELECT DISTINCT v.category FROM learning_cells c
    JOIN learning_cell_versions v ON v.cell_id=c.id
    WHERE v.category<>'' AND (v.version=c.current_version OR v.published_at IS NULL) ORDER BY v.category`).iterate()) {
    const name = categoryName(category);
    if (name) used.set(categoryKey(name),name);
  }
  const directory = new Map([...used].map(([key,name])=>[key,{name,color:null,inUse:true}]));
  for (const {normalized,name,color} of db.prepare("SELECT normalized,name,color FROM learning_cell_categories").iterate()) {
    directory.set(normalized,{name,color,inUse:used.has(normalized)});
  }
  return [...directory.values()].sort((a,b)=>a.name.localeCompare(b.name,"ru"));
}

const cellCategories = db => cellCategoryDirectory(db).map(entry=>entry.name);
const unusedCategoryColor = db => nextCategoryColor(db.prepare("SELECT color FROM learning_cell_categories").all().map(row=>row.color));

function saveCellCategory(db,input,create,actor,now) {
  const name = categoryName(field(input?.name,100,"Категория",true));
  const key = categoryKey(name);
  const enteredColor = categoryColor(input?.color);
  if (!enteredColor && (!create || input.color!==undefined)) throw fail(400,"Введите HEX-код из шести цифр или букв A–F, например #5F051F.");
  db.exec("BEGIN IMMEDIATE");
  try {
    const before = cellCategoryDirectory(db).find(entry=>categoryKey(entry.name)===key);
    if (create && before) throw fail(409,"Категория с таким названием уже существует.");
    if (!create && !before) throw fail(404,"Категория больше недоступна.");
    const color = enteredColor ?? unusedCategoryColor(db);
    if (before?.color!==color) {
      const savedName = before?.name ?? name;
      db.prepare(`INSERT INTO learning_cell_categories(normalized,name,color) VALUES(?,?,?)
        ON CONFLICT(normalized) DO UPDATE SET color=excluded.color`).run(key,savedName,color);
      db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,after_json,occurred_at)
        VALUES(?,?,?,?,'learning_cell_category',?,?,?,?)`)
        .run(randomUUID(),actor.id,actor.employeeNumber,create ? "learning.cell.category_created" : "learning.cell.category_color_saved",
          key,before ? JSON.stringify({name:before.name,color:before.color}) : null,JSON.stringify({name:savedName,color}),now);
    }
    const categories = cellCategoryDirectory(db);
    db.exec("COMMIT");
    return categories;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function deleteCellCategory(db, value, actor, now) {
  const key = categoryKey(value);
  db.exec("BEGIN IMMEDIATE");
  try {
    const categories = cellCategoryDirectory(db);
    const category = categories.find(entry=>categoryKey(entry.name)===key);
    if (category?.inUse) throw fail(409,"Категория используется. Сначала измените её в связанных ячейках.");
    if (category) {
      db.prepare("DELETE FROM learning_cell_categories WHERE normalized=?").run(key);
      db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,occurred_at)
        VALUES(?,?,?,'learning.cell.category_deleted','learning_cell_category',?,?,?)`)
        .run(randomUUID(),actor.id,actor.employeeNumber,key,JSON.stringify({name:category.name}),now);
    }
    db.exec("COMMIT");
    return categories.filter(entry=>entry!==category);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function versionDetail(db,version,materialsDir,history) {
  if (!version) return null;
  const editorName = db.prepare("SELECT full_name FROM employees WHERE id=?").get(version.author_id)?.full_name;
  const { goal_workspace_json, distribution_json, ...fields } = version;
  const goals = readCellGoals(db,version.cell_id,version.version);
  const workspaceGoals = readGoalWorkspace(db,version,goals);
  const distribution = editorDistribution(version);
  const legacyCombined = Boolean(version.org_unit_id && JSON.parse(version.positions_json).length);
  return { ...fields, editorName, tags:JSON.parse(version.tags_json), positions:JSON.parse(version.positions_json), goals,distribution,
    legacyDistribution:distribution || legacyCombined ? null : legacyDistribution(db,version), legacyCombined,
    workspaceGoals:history ? withGoalWorkspaceHistory(workspaceGoals,history) : workspaceGoals,
    materials:db.prepare(`SELECT m.item_id AS itemId,m.item_version AS version,m.required,
    COALESCE(m.purpose,CASE m.required WHEN 1 THEN 'main' ELSE 'additional' END) AS purpose,
    i.status AS itemStatus,i.visibility,v.status AS versionStatus,v.scan_status AS scanStatus,
    COALESCE(v.storage_key,legacy.storage_key) AS storageKey,v.title,v.kind,v.media_type AS mediaType,v.size_bytes AS sizeBytes
    FROM learning_cell_materials m JOIN library_versions v ON v.item_id=m.item_id AND v.version=m.item_version
    JOIN library_items i ON i.id=m.item_id LEFT JOIN course_materials legacy ON legacy.id=v.legacy_material_id
    WHERE m.cell_id=? AND m.cell_version=? ORDER BY m.position`).all(version.cell_id,version.version)
    .map(({storageKey,visibility,versionStatus,scanStatus,...material})=>{
      const issue = material.itemStatus!=="published" || visibility==="private" || versionStatus!=="published" || scanStatus!=="clean"
        ? "unavailable" : material.kind==="file" && !storedMaterialAvailable(materialsDir,storageKey,material.sizeBytes) ? "file" : null;
      return {...material,issue};
    }) };
}

function detail(db,id,materialsDir,selectedVersion = null) {
  const cell = db.prepare("SELECT * FROM learning_cells WHERE id=?").get(id);
  if (!cell) throw fail(404,"Учебная ячейка не найдена.");
  const published = db.prepare("SELECT * FROM learning_cell_versions WHERE cell_id=? AND version=?").get(id,cell.current_version);
  const selected = selectedVersion===null ? null : db.prepare("SELECT * FROM learning_cell_versions WHERE cell_id=? AND version=? AND published_at IS NOT NULL").get(id,selectedVersion);
  if (selectedVersion!==null && !selected) throw fail(404,"Опубликованная версия не найдена.");
  const author = cell.created_by && db.prepare("SELECT full_name FROM employees WHERE id=?").get(cell.created_by)?.full_name;
  const usage = goalWorkspaceHistory(db,id);
  return { id, createdAt:cell.created_at, author, archivedAt:cell.archived_at, published:versionDetail(db,published,materialsDir,usage),
    draft:versionDetail(db,db.prepare(editable).get(id),materialsDir,usage), selected:versionDetail(db,selected,materialsDir,usage),
    history:db.prepare(`SELECT version,training_version AS trainingVersion,title,change_note AS changeNote,published_at AS publishedAt FROM learning_cell_versions
      WHERE cell_id=? AND published_at IS NOT NULL ORDER BY version DESC`).all(id) };
}

function field(value,max,label,required=false) {
  const text = typeof value==="string" ? value.trim() : "";
  if (text.length>max || required && !text) throw fail(400,`Проверьте поле «${label}».`);
  return text;
}

function calendarDay(value,label) {
  if (value==null || value==="") return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (typeof value!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(+date) ||
      date.toISOString().slice(0,10)!==value) throw fail(400,`Проверьте поле «${label}».`);
  return value;
}

function validateMaterial(db,itemId,version) {
  return db.prepare(`SELECT v.* FROM library_versions v JOIN library_items i ON i.id=v.item_id
    WHERE i.id=? AND v.version=? AND i.status='published' AND i.visibility<>'private'
    AND v.status='published' AND v.scan_status='clean'`).get(itemId,version);
}

function draftInput(db,input,today,retainedUnit=null) {
  const reviewMonths = input.reviewMonths ?? null;
  if (reviewMonths!==null && (!Number.isInteger(reviewMonths) || reviewMonths<1 || reviewMonths>120)) {
    throw fail(400,"Укажите срок актуальности от 1 до 120 месяцев.");
  }
  const title = field(input.title,160,"Название",reviewMonths===null);
  const cover = input.cover ?? null;
  if (cover!==null) {
    const image = typeof cover==="string" && /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(cover);
    if (!image || cover.length>365_000 || !validMaterialHeader(image[1],Buffer.from(image[2],"base64"))) {
      throw fail(400,"Выберите обложку JPG, PNG или WebP размером до 265 КБ.");
    }
  }
  const description = field(input?.description,3000,"Описание");
  const enteredCategory = categoryName(field(input?.category,100,"Категория"));
  const category = cellCategories(db).find(name=>categoryKey(name)===categoryKey(enteredCategory)) ?? enteredCategory;
  const subgroup = categoryName(field(input.subgroup,100,"Подгруппа"));
  const tags = input.tags ?? [];
  if (!Array.isArray(tags) || tags.length>12) throw fail(400,"Укажите до 12 тегов.");
  const tagNames = tags.map(value=>categoryName(field(value,40,"Тег",true)));
  const changeNote = field(input?.changeNote,500,"Описание изменений");
  const orgUnitId = input?.orgUnitId || null;
  const { importance,estimatedMinutes,repeatWeeks,novelty,launchRequested,urgentLaunch=false } = input;
  if (orgUnitId && (typeof orgUnitId!=="string" ||
      !db.prepare("SELECT 1 FROM org_units WHERE id=? AND (active=1 OR id=?)").get(orgUnitId,retainedUnit))) {
    throw fail(400,"Выберите активное подразделение.");
  }
  if (!["ordinary","critical"].includes(importance) || ![12,16].includes(repeatWeeks) ||
      !Number.isInteger(estimatedMinutes) || estimatedMinutes<1 || estimatedMinutes>480 ||
      typeof novelty!=="boolean" || typeof launchRequested!=="boolean" || typeof urgentLaunch!=="boolean" ||
      Number(novelty)+Number(launchRequested)+Number(urgentLaunch)>1) throw fail(400,"Проверьте параметры ячейки.");
  const reviewedOn = calendarDay(input.reviewedOn,"Дата актуализации");
  const reviewDueOn = calendarDay(input.reviewDueOn,"Дата пересмотра");
  if (reviewedOn && (reviewedOn>today || reviewDueOn && reviewDueOn<reviewedOn)) throw fail(400,"Проверьте порядок дат актуализации и пересмотра.");
  if (!Array.isArray(input.positions) || input.positions.length>50 || !Array.isArray(input.materials) || input.materials.length>30) {
    throw fail(400,"Можно добавить до 50 должностей и 30 материалов.");
  }
  const positions = [...new Set(input.positions.map(value=>field(value,180,"Должность",true)))];
  const ids = new Set();
  const materials = input.materials.map(material=>{
    const {itemId,version} = material ?? {};
    const purpose = material?.purpose ?? (material?.required === false ? "additional" : "main");
    const required = purpose==="main";
    if (typeof itemId!=="string" || !Number.isSafeInteger(version) || version<1 || typeof required!=="boolean" ||
        !["main","additional","reference"].includes(purpose) || material.purpose==null && typeof material.required!=="boolean" ||
        !validateMaterial(db,itemId,version)) throw fail(400,"Выберите опубликованные версии материалов из библиотеки.");
    if (ids.has(itemId)) throw fail(400,"Укажите одну версию каждого материала.");
    ids.add(itemId);
    return {itemId,version,required,purpose};
  });
  return {title,description,category,orgUnitId,positions,importance,estimatedMinutes,repeatWeeks,reviewedOn,reviewDueOn,
    novelty,launchRequested,urgentLaunch,changeNote,materials,reviewMonths,cover,subgroup,
    tags:[...new Map(tagNames.map(name=>[categoryKey(name),name])).values()]};
}

function saveDraft(db,id,cell,input,today,now,actor,prepared) {
  const saved = db.prepare(editable).get(id);
  if (saved ? (input.version!==saved.version || input.revision!==saved.revision) :
    (input.version!==cell.current_version || input.revision!==0)) throw fail(409,"Ячейка изменилась. Откройте её заново.");
  const original = saved ?? db.prepare("SELECT * FROM learning_cell_versions WHERE cell_id=? AND version=?").get(id,cell.current_version);
  const priorDistribution = original ? editorDistribution(original) : null;
  const distribution = input.distribution == null ? priorDistribution :
    validateDistribution(db,input.distribution,{actor,previous:priorDistribution});
  const content = prepared?.content ?? draftInput(db,{
    reviewMonths:original?.review_months,cover:original?.cover,subgroup:original?.subgroup,
    tags:original ? JSON.parse(original.tags_json) : [], urgentLaunch:Boolean(saved?.urgent_launch), ...input,
  },today,distribution ? original?.org_unit_id ?? null : null);
  const previous = prepared ? [] : readCellGoals(db,id,saved?.version ?? cell.current_version)
    .map(goal => saved ? goal : { ...goal, recheck:false });
  const workspace = !prepared && (input.workspaceGoals!==undefined || original?.goal_workspace_json!=null);
  const oldWorkspace = workspace && original ? readGoalWorkspace(db,original,previous) : [];
  const workspaceGoals = workspace ? validateGoalWorkspace(input.workspaceGoals ?? oldWorkspace,oldWorkspace,
    oldWorkspace.length ? goalWorkspaceHistory(db,id) : undefined) : null;
  const goals = workspace ? [] : prepared?.goals ?? validateCellGoals(db,input.goals ?? previous,previous,content.materials);
  const version = saved?.version ?? (cell.current_version ?? 0)+1;
  const revision = (saved?.revision ?? 0)+1;
  if (content.category) {
    const key = categoryKey(content.category);
    if (!db.prepare("SELECT color FROM learning_cell_categories WHERE normalized=?").get(key)?.color) {
      db.prepare(`INSERT INTO learning_cell_categories(normalized,name,color) VALUES(?,?,?)
        ON CONFLICT(normalized) DO UPDATE SET color=excluded.color WHERE color IS NULL`)
        .run(key,content.category,unusedCategoryColor(db));
    }
  }
  const values = [revision,content.title,content.description,content.category,content.orgUnitId,JSON.stringify(content.positions),
    content.importance,content.estimatedMinutes,content.repeatWeeks,content.reviewedOn,content.reviewDueOn,
    Number(content.novelty),Number(content.launchRequested),content.changeNote,actor.id,now];
  if (saved) {
    db.prepare(`UPDATE learning_cell_versions SET revision=?,title=?,description=?,category=?,org_unit_id=?,positions_json=?,
      importance=?,estimated_minutes=?,repeat_weeks=?,reviewed_on=?,review_due_on=?,novelty=?,launch_requested=?,change_note=?,author_id=?,
      updated_at=? WHERE cell_id=? AND version=?`).run(...values,id,version);
    db.prepare("DELETE FROM learning_cell_materials WHERE cell_id=? AND cell_version=?").run(id,version);
  } else {
    db.prepare(`INSERT INTO learning_cell_versions (cell_id,version,revision,title,description,category,org_unit_id,positions_json,
      importance,estimated_minutes,repeat_weeks,reviewed_on,review_due_on,novelty,launch_requested,change_note,author_id,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,version,...values);
  }
  db.prepare("UPDATE learning_cell_versions SET review_months=?,cover=?,subgroup=?,tags_json=?,goal_workspace_json=?,distribution_json=?,urgent_launch=? WHERE cell_id=? AND version=?")
    .run(content.reviewMonths,content.cover,content.subgroup,JSON.stringify(content.tags),
      workspaceGoals && JSON.stringify({goals:workspaceGoals}),distribution && JSON.stringify(distribution),Number(Boolean(content.urgentLaunch)),id,version);
  const add = db.prepare(`INSERT INTO learning_cell_materials
    (cell_id,cell_version,position,item_id,item_version,required,purpose) VALUES (?,?,?,?,?,?,?)`);
  content.materials.forEach((item,index)=>add.run(id,version,index,item.itemId,item.version,Number(item.required),item.purpose));
  saveCellGoals(db,id,version,goals);
}

function prepareStudioImport(db, document, today, actor) {
  const issues = [];
  const summary = null;
  if (document?.formatVersion !== 1 || !document.cell || typeof document.cell !== "object" || Array.isArray(document.cell)) {
    return { issues: ["Ожидается JSON Learning Studio с formatVersion 1 и объектом cell."], summary };
  }
  const cell = { positions: [], importance: "ordinary", estimatedMinutes: 15, repeatWeeks: 16,
    novelty: false, launchRequested: false, ...document.cell };
  const check = (label, action) => {
    try { return action(); }
    catch (error) {
      if (error.status !== 400) throw error;
      issues.push(`${label} — ${error.message}`);
      return null;
    }
  };
  const content = check("Параметры ячейки и материалы", () => draftInput(db,cell,today));
  if (content && !content.materials.length) issues.push("Добавьте хотя бы один опубликованный материал библиотеки.");
  if (!Array.isArray(cell.goals) || !cell.goals.length || cell.goals.length > 30) {
    issues.push("Укажите от 1 до 30 учебных целей.");
    return { issues, summary };
  }

  const questions = [];
  const goals = cell.goals.map((goal, goalIndex) => {
    const label = `Цель ${goalIndex + 1}`;
    if (!goal || !Array.isArray(goal.questions) || goal.questions.length > 30) {
      issues.push(`${label} — укажите список из не более 30 вопросов.`);
      return null;
    }
    const links = goal.questions.map((entry, index) => check(`${label}, вопрос ${index + 1}`, () => {
      if (!entry || Boolean(entry.newQuestion) === Boolean(entry.questionId)) {
        throw fail(400,"Укажите либо ссылку на версию вопроса банка, либо newQuestion.");
      }
      if (typeof entry.explanation !== "string" || !entry.explanation.trim() || !entry.materialId) {
        throw fail(400,"Добавьте пояснение и ссылку на материал ячейки.");
      }
      if (!entry.newQuestion) return entry;
      if (!hasPermission(actor,"tests.manage",{global:true})) {
        throw fail(400,"Для добавления новых вопросов нужен доступ к банку вопросов.");
      }
      if (typeof entry.newQuestion !== "object" || Array.isArray(entry.newQuestion)) throw fail(400,"Проверьте объект newQuestion.");
      const [question] = validateQuestions([entry.newQuestion]);
      const topic = field(entry.newQuestion.topic,100,"Тема вопроса");
      const questionId = `bank-${randomUUID()}`;
      questions.push({ questionId, question, topic });
      return { ...entry, questionId, version:1 };
    }));
    if (links.includes(null)) return null;
    if (goal.id) issues.push(`${label} — при импорте новой ячейки ID цели присваивает портал.`);
    return { ...goal, importance: goal.importance ?? "ordinary", cases: goal.cases ?? [], questions: links };
  });
  const proposed = new Map(questions.map(question => [question.questionId, 1]));
  const validated = content && !goals.includes(null)
    ? check("Связи учебной ячейки", () => validateCellGoals(db,goals,[],content.materials,proposed)) : null;
  if (issues.length) return { issues, summary };
  return { issues, content, goals: validated, questions, summary: {
    title:content.title, materials:content.materials.length, newQuestions:questions.length,
    goals: validated.map(goal => ({ title:goal.title, questions:goal.questions.length, cases:goal.cases.length })),
  } };
}

function updateReviewDate(db,id,version,today,months) {
  const [year,month,day] = today.split("-").map(Number);
  const target = new Date(Date.UTC(year,month-1+months,1));
  const last = new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();
  target.setUTCDate(Math.min(day,last));
  db.prepare("UPDATE learning_cell_versions SET reviewed_on=?,review_due_on=? WHERE cell_id=? AND version=?")
    .run(today,target.toISOString().slice(0,10),id,version);
}

function publishDraft(db,id,input,now,actor,today,materialsDir) {
  const draft = db.prepare(editable).get(id);
  if (!draft || input.version!==draft.version || input.revision!==draft.revision) {
    throw fail(409,"Сначала сохраните актуальный черновик.");
  }
  const distribution = editorDistribution(draft);
  if (!distribution && draft.org_unit_id && !db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1").get(draft.org_unit_id)) {
    throw fail(409,"Подразделение отключено. Обновите аудиторию черновика.");
  }
  const { materials, goals } = versionDetail(db,draft,materialsDir);
  if (draft.review_months!==null && (!draft.title || !draft.category || !draft.cover)) {
    throw fail(409,"Заполните название и категорию и добавьте обложку.");
  }
  if (!materials.length) throw Object.assign(fail(409,"Добавьте хотя бы один материал."),{publicationMaterial:{}});
  for (const item of materials) {
    const version = validateMaterial(db,item.itemId,item.version);
    const publicationMaterial = {itemId:item.itemId,version:item.version};
    if (!version || item.issue) {
      throw Object.assign(fail(409,`«${item.title}» недоступен. Обновите материалы черновика.`),{publicationMaterial});
    }
    try {
      validateWorkspaceArchive(version.media_type,()=>materialFile(db,version,materialsDir).file);
    } catch (error) {
      if (!error.status) throw error;
      throw Object.assign(fail(409,`«${item.title}». ${error.message}`),{publicationMaterial});
    }
  }
  const workspace = draft.goal_workspace_json!=null;
  const workspaceGoals = workspace ? readGoalWorkspace(db,draft,goals) : null;
  const check = workspaceGoals ? workspacePublishCheck(db,workspaceGoals,materials) : null;
  if (check?.errors.length) throw fail(409,check.errors.join("\n"));
  const warnings = [...(check?.warnings ?? []),...(distribution ? distributionWarnings(db,validateDistribution(db,distribution)) : [])];
  if (warnings.length && input.acceptWarnings!==true) return { warnings };
  if (!workspace && goals.some(goal => goal.questions.some(question => !question.explanation || !question.materialId))) {
    throw fail(409,"Перед публикацией добавьте пояснение и материал для повторения к каждому вопросу.");
  }
  const review = input.requireReview===true;
  const due = libraryReviewDeadline(input,review,now);
  const prior = db.prepare("SELECT current_version FROM learning_cells WHERE id=?").get(id).current_version;
  if (input.launchRequested!==undefined && typeof input.launchRequested!=="boolean") throw fail(400,"Проверьте способ публикации.");
  const urgent = Boolean(draft.urgent_launch);
  const launchRequested = !urgent && (input.launchRequested ?? Boolean(draft.launch_requested));
  const priorTraining = prior && db.prepare("SELECT training_version FROM learning_cell_versions WHERE cell_id=? AND version=?")
    .get(id,prior).training_version;
  const trainingVersion = prior ? (priorTraining ?? prior)+Number(launchRequested || urgent) : 1;
  const previous = prior && db.prepare("SELECT item_id,item_version FROM learning_cell_materials WHERE cell_id=? AND cell_version=?")
    .all(id,prior);
  const changed = previous && materials.filter(item=>item.required &&
    !previous.some(old=>old.item_id===item.itemId && old.item_version===item.version));
  if (review && !changed?.length) throw fail(409,"Для повторного ознакомления добавьте или замените основной материал.");
  if (workspace) publishGoalWorkspace(db,draft,workspaceGoals,check.checked,actor);
  if (distribution) pinDistributionContent(db,id,draft.version,prior,distribution);
  const published = {...draft,launch_requested:Number(launchRequested),novelty:launchRequested ? 0 : draft.novelty};
  db.prepare(`UPDATE learning_cell_versions SET published_at=?,training_version=?,launch_requested=?,novelty=?
    WHERE cell_id=? AND version=?`).run(now,trainingVersion,published.launch_requested,published.novelty,id,draft.version);
  if (draft.review_months!==null) updateReviewDate(db,id,draft.version,today,draft.review_months);
  db.prepare("UPDATE learning_cells SET current_version=? WHERE id=?").run(draft.version,id);
  const assignedUrgently = urgent ? assignUrgentCell(db,{id,...published},actor.id,now,{canStartLearning,createAssignmentTree}) : 0;
  if (!urgent) enqueueCellLaunch(db,id,published,actor.id,now);
  let assigned = 0;
  for (const material of review ? changed : []) {
    const item = db.prepare("SELECT * FROM library_items WHERE id=?").get(material.itemId);
    const employees = audienceEmployees(db,item).filter(employee=>canOpenLibraryCellMaterial(db,employee.id,id,item.id,material.version));
    assigned += assignLibraryReviews(db,item.id,material.version,employees,due,now,id);
  }
  return {assignedReviews:assigned,assignedUrgently};
}

export async function handleLearningCells({db,req,res,url,json,readJson,recheck,materialsDir}) {
  const authorized = () => {
    const employee = recheck()?.employee;
    if (!employee) throw fail(401,"Войдите в портал.");
    if (!hasPermission(employee,"library.manage",{global:true})) throw fail(403,"Требуется доступ к управлению библиотекой.");
    return employee;
  };
  const actor = authorized();
  const now = new Date().toISOString();
  const today = formatCompanyMinute(now).slice(0,10);
  const path = url.pathname;
  const studioPreview = req.method==="POST" && path===base+"/studio/preview";
  const studioCreate = req.method==="POST" && path===base+"/studio/draft";
  const goalImport = req.method==="POST" && /^\/api\/portal\/manage\/learning-cells(?:\/([0-9a-f-]{36}))?\/goals\/import$/.exec(path);
  const distributionAction = req.method==="POST" && /^\/api\/portal\/manage\/learning-cells\/distribution\/(directory|preview)$/.exec(path);
  if (req.method==="GET" && path===base) {
    return json(res,200,listCells(db,url.searchParams,today,now,hasPermission(actor,"tests.manage",{global:true}),materialsDir));
  }
  if (path===base+"/categories" && req.method==="GET") {
    return json(res,200,{categories:cellCategoryDirectory(db)});
  }
  if (path===base+"/categories" && ["POST","PUT"].includes(req.method)) {
    const input = await readJson(req,2048);
    const employee = authorized();
    if (employee.id!==actor.id) throw fail(403,"Доступ к категориям изменился.");
    const create = req.method==="POST";
    return json(res,create ? 201 : 200,{categories:saveCellCategory(db,input,create,employee,now)});
  }
  if (path===base+"/categories" && req.method==="DELETE") {
    const name = url.searchParams.get("name")?.trim();
    if (!name || name.length>100) throw fail(400,"Укажите название категории.");
    return json(res,200,{categories:deleteCellCategory(db,name,actor,now)});
  }
  if (req.method==="GET" && path===base+"/options") {
    const materials = db.prepare(`SELECT i.id,v.version,v.title,v.kind,v.media_type AS mediaType,v.size_bytes AS sizeBytes,v.external_url AS externalUrl
      FROM library_items i JOIN library_versions v ON v.item_id=i.id
      WHERE i.status='published' AND i.visibility<>'private' AND v.status='published' AND v.scan_status='clean'
      ORDER BY v.title,v.version DESC,i.id`).all();
    const subgroups = db.prepare("SELECT DISTINCT subgroup FROM learning_cell_versions WHERE subgroup<>'' ORDER BY subgroup").all().map(row=>row.subgroup);
    const categoryDirectory = cellCategoryDirectory(db);
    return json(res,200,{materials,categories:categoryDirectory.map(entry=>entry.name),categoryDirectory,subgroups,automaticMalwareScan,newCellId:randomUUID(),...cellGoalOptions(db),
      units:db.prepare("SELECT id,name FROM org_units WHERE active=1 ORDER BY name,id").all()});
  }
  const match = /^\/api\/portal\/manage\/learning-cells\/([0-9a-f-]{36})(?:\/(publish|archive|restore|delete|review))?$/.exec(path);
  if (req.method==="GET" && match && !match[2]) {
    const selected = url.searchParams.get("version");
    if (selected!==null && (!Number.isSafeInteger(Number(selected)) || Number(selected)<1)) throw fail(400,"Проверьте номер версии.");
    const cell = detail(db,match[1],materialsDir,selected===null ? null : Number(selected));
    const version = cell.selected?.version ?? cell.published?.version;
    const metrics = version && workspaceCellMetrics(db,[{id:cell.id,version}],now).get(cell.id);
    return json(res,200,{...cell,metrics:metrics ?? null});
  }
  const create = req.method==="POST" && path===base || studioCreate;
  const edit = req.method==="PUT" && match && !match[2];
  const action = req.method==="POST" && match?.[2];
  if (!create && !edit && !action && !studioPreview && !goalImport && !distributionAction) throw fail(404,"Действие не найдено.");
  const input = await readJson(req,goalImport ? 1024*1024 : 512*1024);
  if (!input || typeof input!=="object" || Array.isArray(input)) throw fail(400,"Заполните данные ячейки.");
  const editor = authorized();
  if (editor.id!==actor.id) throw fail(403,"Доступ к редактированию изменился.");
  if (distributionAction?.[1]==="directory") return json(res,200,distributionDirectory(db,input,editor));
  if (distributionAction?.[1]==="preview") {
    // Both counters and the requested page should observe the same roster snapshot.
    db.exec("BEGIN");
    try { return json(res,200,distributionPreview(db,input,editor)); }
    finally { db.exec("ROLLBACK"); }
  }
  if (goalImport) {
    const id = goalImport[1];
    const cell = id && db.prepare("SELECT * FROM learning_cells WHERE id=?").get(id);
    if (id && (!cell || cell.archived_at)) throw fail(404,"Ячейка недоступна для редактирования.");
    const draft = cell && db.prepare(editable).get(id);
    const saved = draft || (cell && db.prepare("SELECT * FROM learning_cell_versions WHERE cell_id=? AND version=?").get(id,cell.current_version));
    if ((saved?.version ?? null)!==input.version || (draft?.revision ?? 0)!==input.revision) {
      throw fail(409,"Ячейка изменилась. Откройте её заново.");
    }
    if (!Array.isArray(input.materialIds) || input.materialIds.length>30 ||
        input.materialIds.some(id=>typeof id!=="string" || id.length>180)) throw fail(400,"Проверьте список материалов ячейки.");
    const available = db.prepare("SELECT 1 FROM library_items WHERE id=? AND status='published' AND visibility<>'private'");
    if (input.materialIds.some(id=>!available.get(id))) throw fail(400,"В списке ячейки есть недоступный материал.");
    const previous = saved ? readGoalWorkspace(db,saved) : [];
    const history = saved ? goalWorkspaceHistory(db,id) : null;
    const goals = validateGoalWorkspace(input.goals,previous,history);
    const archivedQuestions = new Set(previous.flatMap(goal=>goal.questions.filter(question=>question.archived).map(question=>question.id)));
    goals.forEach((goal,index)=>{
      goal.id = input.goals[index].id;
      goal.questions.forEach((question,position)=>{
        question.id = input.goals[index].questions[position].id;
        question.savedArchived = archivedQuestions.has(question.id);
      });
    });
    return json(res,200,compareGoalImport(input.document,history ? withGoalWorkspaceHistory(goals,history) : goals,
      input.materialIds,input.decisions ?? {}));
  }
  if (studioPreview) {
    const { issues,summary } = prepareStudioImport(db,input,today,editor);
    return json(res,200,{issues,summary});
  }
  const suppliedId = create && !studioCreate ? input.id : undefined;
  if (suppliedId!==undefined && (typeof suppliedId!=="string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(suppliedId))) {
    throw fail(400,"Некорректный идентификатор новой ячейки.");
  }
  const id = create ? suppliedId ?? randomUUID() : match[1];
  db.exec("BEGIN IMMEDIATE");
  try {
    const imported = studioCreate ? prepareStudioImport(db,input,today,editor) : null;
    if (imported?.issues.length) throw fail(400,imported.issues.join("\n"));
    for (const { question,topic,questionId } of imported?.questions ?? []) storeQuestionVersion(db,editor,question,topic,questionId);
    if (create) {
      const inserted = db.prepare("INSERT INTO learning_cells (id,created_at,created_by) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING").run(id,now,actor.id);
      if (!inserted.changes) throw fail(409,"Ячейка уже сохранена. Откройте её в реестре.");
    }
    const cell = db.prepare("SELECT * FROM learning_cells WHERE id=?").get(id);
    if (!cell) throw fail(404,"Учебная ячейка не найдена.");
    if (Boolean(cell.archived_at)!==["restore","delete"].includes(action)) throw fail(409,"Состояние ячейки изменилось. Откройте её заново.");
    let assignedReviews, assignedUrgently;
    if (action==="delete") {
      const latest = db.prepare(editable).get(id) || db.prepare("SELECT * FROM learning_cell_versions WHERE cell_id=? AND version=?").get(id,cell.current_version);
      if (input.confirmed!==true || !latest || latest.revision!==input.revision || latest.version!==input.version) {
        throw fail(409,"Подтвердите удаление актуальной архивной ячейки.");
      }
      if (db.prepare(`SELECT 1 FROM learning_cell_materials m JOIN library_activity a
        ON a.item_id=m.item_id AND a.item_version=m.item_version WHERE m.cell_id=? LIMIT 1`).get(id)) {
        throw fail(409,"Сохранена история просмотра связанных материалов.");
      }
      try {
        db.prepare("UPDATE learning_cells SET current_version=NULL WHERE id=?").run(id);
        db.prepare("DELETE FROM learning_cell_materials WHERE cell_id=?").run(id);
        db.prepare("DELETE FROM learning_cell_versions WHERE cell_id=?").run(id);
        db.prepare("DELETE FROM learning_cells WHERE id=?").run(id);
      } catch (error) {
        if (error.errcode===787 || /FOREIGN KEY constraint failed/.test(error.message)) throw fail(409,"У ячейки есть связанные данные.");
        throw error;
      }
    }
    else if (action==="publish") {
      const publication = publishDraft(db,id,input,now,actor,today,materialsDir);
      if (publication?.warnings) {
        db.exec("ROLLBACK");
        return json(res,200,publication);
      }
      ({assignedReviews,assignedUrgently} = publication);
    }
    else if (action==="review") {
      if (db.prepare(editable).get(id) || cell.current_version!==input.version) {
        throw fail(409,"Подтвердить актуальность можно для текущей опубликованной версии без открытого черновика.");
      }
      const version = db.prepare("SELECT review_months,revision FROM learning_cell_versions WHERE cell_id=? AND version=?").get(id,input.version);
      if (!version || version.revision!==input.revision) throw fail(409,"Откройте актуальную версию ячейки.");
      updateReviewDate(db,id,input.version,today,version.review_months ?? 12);
    }
    else if (action==="archive" || action==="restore") {
      const latest = db.prepare(editable).get(id) || db.prepare("SELECT * FROM learning_cell_versions WHERE cell_id=? AND version=?").get(id,cell.current_version);
      if (!latest || input.version!==latest.version || input.revision!==latest.revision) throw fail(409,"Откройте актуальную версию ячейки.");
      db.prepare("UPDATE learning_cells SET archived_at=? WHERE id=?").run(action==="archive" ? now : null,id);
    } else saveDraft(db,id,cell,create ? {...input,version:null,revision:0} : input,today,now,actor,imported);
    const result = action==="delete" ? {id,deleted:true} : detail(db,id,materialsDir);
    if (assignedReviews!==undefined) result.assignedReviews = assignedReviews;
    if (assignedUrgently!==undefined) result.assignedUrgently = assignedUrgently;
    db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
      VALUES(?,?,?,?,'learning_cell',?,?,?)`).run(randomUUID(),actor.id,actor.employeeNumber,
      `learning.cell.${action || (studioCreate ? "studio_imported" : "draft_saved")}`,id,
      JSON.stringify({version:result.draft?.version ?? result.published?.version,...(assignedUrgently && {assignedUrgently})}),now);
    if (result.published && !result.archivedAt) {
      result.metrics = workspaceCellMetrics(db,[{id,version:result.published.version}],now).get(id) ?? null;
    }
    db.exec("COMMIT");
    return json(res,create ? 201 : 200,result);
  } catch (error) {
    db.exec("ROLLBACK");
    if (error.publicationMaterial) {
      return json(res,error.status,{error:error.message,publicationMaterial:error.publicationMaterial});
    }
    throw error;
  }
}
