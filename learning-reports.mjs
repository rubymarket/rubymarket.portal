import { setImmediate as yieldToRequests } from "node:timers/promises";
import { companyDateRange, companyTimeZone, formatCompanyMinute } from "./company-calendar.mjs";
import { writeCsvDownload } from "./staff-csv.mjs";
import { employeeScopeArguments, permissionScope, visibleEmployeesCte as employeeScope } from "./portal-permissions.mjs";
import { employeeKnowledge } from "./learning-knowledge.mjs";
import { employeeLearningCoverage } from "./learning-cell-coverage.mjs";
import { employeeDiscipline, learningWeek, weeklyPackage } from "./learning-weekly-metrics.mjs";
import { iterateWeeklyOverdueReport, weeklyOverdueFilters, weeklyOverdueReport } from "./learning-weekly-overdue.mjs";
import { installLibraryReviewFunctions, libraryReviewAudience, libraryReviewVisible } from "./library-review-access.mjs";

const PAGE_SIZE = 50;
const invalid = message => Object.assign(new Error(message), { status: 400 });
const reportUnitKey = `COALESCE('unit:'||(CASE WHEN s.record_id IS NULL THEN e.org_unit_id ELSE s.org_unit_id END),'unassigned')`;

const identity = `e.full_name,e.employment_status,
  CASE WHEN s.record_id IS NULL THEN e.position_title ELSE s.position_title END AS position_title,
  CASE WHEN s.record_id IS NULL THEN current_org.name ELSE s.org_name END AS org_name,
  s.record_id IS NOT NULL AS historical_org`;

const reports = {
  assignments: {
    records: `SELECT a.id,'assignment' AS record_type,a.employee_id,a.assigned_at AS occurred_at,
      a.course_id,a.id AS assignment_id,v.title,a.course_version AS version,a.due_at,a.completed_at,
      CASE WHEN a.status IN ('assigned','in_progress') AND a.due_at <= ? THEN 'overdue' ELSE a.status END AS status,
      CASE WHEN a.status='completed' THEN 100 ELSE COALESCE(p.progress_percent,0) END AS progress
      FROM visible_employees e JOIN learning_assignments a ON a.employee_id=e.id
      JOIN course_versions v ON v.course_id=a.course_id AND v.version=a.course_version
      LEFT JOIN learning_progress p ON p.assignment_id=a.id AND p.employee_id=e.id
      WHERE a.parent_assignment_id IS NULL AND a.id NOT GLOB 'cell-player-*'`,
    aggregates: `count(*) AS total,
      count(*) FILTER (WHERE status <> 'cancelled') AS assigned,
      count(*) FILTER (WHERE status = 'completed') AS completed,
      count(*) FILTER (WHERE status = 'overdue') AS overdue,
      count(*) FILTER (WHERE status = 'completed' AND due_at IS NOT NULL AND completed_at<=due_at) AS onTime,
      count(*) FILTER (WHERE status='completed' AND due_at IS NOT NULL AND completed_at IS NOT NULL) AS completedWithDeadline`,
    groupColumns: {assigned:"Назначений",completed:"Завершено",overdue:"Просрочено",onTime:"Завершено в срок",completedWithDeadline:"Завершено со сроком"},
    groupOrder: "overdue DESC,total DESC",
    status: { assigned: "Назначено", in_progress: "В процессе", completed: "Завершено", overdue: "Просрочено", cancelled: "Закрыто" },
    columns: { occurred_at: "Назначено (UTC)", title: "Курс / программа", version: "Версия", status: "Статус", progress: "Прогресс, %",
      due_at: "Срок (UTC)", completed_at: "Завершено (UTC)" },
  },
  attempts: {
    records: `SELECT t.id,'attempt' AS record_type,t.employee_id,t.submitted_at AS occurred_at,
      COALESCE(a.course_id,d.course_id) AS course_id,t.assignment_id,v.title,t.version,
      t.status,t.attempt_number,t.score_percent,t.counted,t.duration_seconds,t.bonus_points_awarded
      FROM visible_employees e JOIN assessment_attempts t ON t.employee_id=e.id
      JOIN assessment_versions v ON v.assessment_id=t.assessment_id AND v.version=t.version
      JOIN assessments d ON d.id=t.assessment_id LEFT JOIN learning_assignments a ON a.id=t.assignment_id`,
    aggregates: `count(*) AS total,count(*) FILTER (WHERE status <> 'voided') AS submitted,
      count(*) FILTER (WHERE status = 'passed') AS passed,
      round(avg(score_percent) FILTER (WHERE counted=1 AND status <> 'voided'),1) AS averageScore,
      COALESCE(sum(duration_seconds) FILTER (WHERE status <> 'voided'),0) AS durationSeconds`,
    groupColumns: {submitted:"Попыток",passed:"Успешных",averageScore:"Средний результат, %",durationSeconds:"Время тестов, секунд"},
    groupOrder: "total DESC",
    status: { passed: "Сдан", failed: "Не сдан", voided: "Исключена" },
    columns: { occurred_at: "Сдано (UTC)", title: "Тест", version: "Версия", attempt_number: "Попытка", status: "Статус",
      score_percent: "Результат, %", counted: "В зачёте", duration_seconds: "Время, секунд", bonus_points_awarded: "Бонус, баллов" },
  },
  materials: {
    records: `SELECT m.id,'course_material' AS record_type,m.employee_id,m.occurred_at,
      COALESCE(a.course_id,cm.course_id) AS course_id,m.assignment_id,COALESCE(cm.name,'Материал курса') AS title,
      COALESCE(cm.course_version,a.course_version) AS version,m.activity_type AS status,m.duration_seconds,NULL AS score_percent
      FROM visible_employees e JOIN learning_activity m ON m.employee_id=e.id
      LEFT JOIN course_materials cm ON cm.id=m.material_id LEFT JOIN learning_assignments a ON a.id=m.assignment_id
      WHERE m.material_id IS NOT NULL
      UNION ALL
      SELECT CAST(m.id AS TEXT),'library_material',m.employee_id,m.occurred_at,a.course_id,m.assignment_id,v.title,
        m.item_version,CASE m.event_type WHEN 'opened' THEN 'open' ELSE 'complete' END,NULL,NULL
      FROM visible_employees e JOIN library_activity m ON m.employee_id=e.id
      JOIN library_versions v ON v.item_id=m.item_id AND v.version=m.item_version
      LEFT JOIN learning_assignments a ON a.id=m.assignment_id
      UNION ALL
      SELECT s.id,'cell_material_study',s.employee_id,s.completed_at,NULL,NULL,
        v.title||' · '||cell.title,s.item_version,'studied',NULL,NULL
      FROM visible_employees e JOIN learning_cell_material_study s ON s.employee_id=e.id
      JOIN library_versions v ON v.item_id=s.item_id AND v.version=s.item_version
      JOIN learning_cell_versions cell ON cell.cell_id=s.cell_id AND cell.version=s.cell_version
      WHERE s.completed_at IS NOT NULL
      UNION ALL
      SELECT a.id||':'||p.material_id||':'||p.sco_id,'scorm',a.employee_id,p.updated_at,a.course_id,a.id,
        m.name||' · '||COALESCE(json_extract(s.sco_json,'$['||(CAST(p.sco_id AS INTEGER)-1)||'].title'),'SCORM'),
        a.course_version,CASE WHEN p.completed=1 THEN 'scorm_completed'
          WHEN json_extract(p.data_json,'$."cmi.core.lesson_status"')='failed' OR json_extract(p.data_json,'$."cmi.success_status"')='failed' THEN 'scorm_failed'
          ELSE 'scorm_in_progress' END,
        CAST(max(0,p.total_seconds-COALESCE((SELECT old.total_seconds FROM scorm_retry_attempts old
          WHERE old.assignment_id=p.assignment_id AND old.material_id=p.material_id AND old.sco_id=p.sco_id
          ORDER BY old.attempt_number DESC LIMIT 1),0)) AS INTEGER),p.score_percent
      FROM visible_employees e JOIN learning_assignments a ON a.employee_id=e.id
      JOIN scorm_progress p ON p.assignment_id=a.id JOIN scorm_packages s ON s.material_id=p.material_id
      JOIN course_materials m ON m.id=p.material_id
      WHERE p.data_json<>'{}'
      UNION ALL
      SELECT a.id||':'||p.material_id||':'||p.sco_id||':'||p.attempt_number,'scorm_attempt',
        a.employee_id,p.ended_at,a.course_id,a.id,m.name||' · '||
        COALESCE(json_extract(s.sco_json,'$['||(CAST(p.sco_id AS INTEGER)-1)||'].title'),'SCORM')||' · Попытка №'||p.attempt_number,
        a.course_version,'scorm_attempt_retried',CAST(max(0,p.total_seconds-COALESCE(previous.total_seconds,0)) AS INTEGER),p.score_percent
      FROM visible_employees e JOIN learning_assignments a ON a.employee_id=e.id
      JOIN scorm_retry_attempts p ON p.assignment_id=a.id JOIN scorm_packages s ON s.material_id=p.material_id
      JOIN course_materials m ON m.id=p.material_id
      LEFT JOIN scorm_retry_attempts previous ON previous.assignment_id=p.assignment_id AND previous.material_id=p.material_id
        AND previous.sco_id=p.sco_id AND previous.attempt_number=p.attempt_number-1
      UNION ALL
      SELECT a.id||':'||p.material_id,'scorm_package',a.employee_id,p.updated_at,a.course_id,a.id,m.name||' · Итог SCORM',
        a.course_version,CASE WHEN p.counted_at IS NOT NULL THEN 'scorm_package_completed'
          WHEN p.success_status='failed' THEN 'scorm_package_failed'
          ELSE 'scorm_package_in_progress' END,NULL,p.score_percent
      FROM visible_employees e JOIN learning_assignments a ON a.employee_id=e.id
      JOIN scorm_package_results p ON p.assignment_id=a.id JOIN course_materials m ON m.id=p.material_id`,
    aggregates: `count(*) AS total,count(*) FILTER (WHERE status='open') AS views,
      count(*) FILTER (WHERE status='complete') AS completed,count(*) FILTER (WHERE status='studied') AS studied,
      COALESCE(sum(duration_seconds) FILTER (WHERE status='progress'),0) AS durationSeconds`,
    groupColumns: {views:"Открытия",completed:"Ознакомления",studied:"Изучено",durationSeconds:"Время просмотров, секунд"},
    groupOrder: "total DESC",
    status: { open: "Открытие", progress: "Время в окне просмотра", complete: "Ознакомление", studied:"Изучено", download: "Скачивание",
      scorm_completed: "SCORM завершён", scorm_in_progress: "SCORM в процессе", scorm_failed: "SCORM не пройден",
      scorm_package_completed: "Пакет SCORM зачтён", scorm_package_in_progress: "Пакет SCORM в процессе",
      scorm_package_failed: "Пакет SCORM не пройден", scorm_attempt_retried:"SCORM · назначена новая попытка" },
    columns: { occurred_at: "Событие (UTC)", title: "Материал", version: "Версия", status: "Действие", duration_seconds: "Время, секунд", score_percent: "Результат SCORM, %" },
  },
  "library-reviews": {
    records: `WITH RECURSIVE ${libraryReviewAudience("visible_employees")}
    SELECT json_array(r.employee_id,r.item_id,r.item_version) AS id,'library_review' AS record_type,
      r.employee_id,r.assigned_at AS occurred_at,v.title,r.item_version AS version,r.acknowledged_at,r.due_at,
      CASE WHEN r.acknowledged_at IS NOT NULL THEN 'confirmed'
        WHEN ${libraryReviewVisible} THEN CASE WHEN r.due_at<=? THEN 'overdue' ELSE 'pending' END
        ELSE 'unavailable' END AS status
    FROM visible_employees e JOIN library_read_requirements r ON r.employee_id=e.id
    JOIN library_versions v ON v.item_id=r.item_id AND v.version=r.item_version JOIN library_items i ON i.id=r.item_id`,
    aggregates: `count(*) AS total,count(*) FILTER (WHERE status IN ('pending','overdue')) AS pending,count(*) FILTER (WHERE status='overdue') AS overdue,
      count(*) FILTER (WHERE status='confirmed') AS confirmed,count(*) FILTER (WHERE status='unavailable') AS unavailable`,
    groupColumns: {total:"Назначено",pending:"Ожидают подтверждения",overdue:"В том числе просрочено",confirmed:"Подтверждено",unavailable:"Доступ закрыт"},
    groupOrder: "overdue DESC,pending DESC,total DESC",
    status: { pending:"Ожидает подтверждения",overdue:"Просрочено",confirmed:"Подтверждено",unavailable:"Доступ закрыт" },
    columns: { occurred_at:"Назначено (UTC)",title:"Материал",version:"Версия",status:"Статус",due_at:"Срок (UTC)",acknowledged_at:"Подтверждено (UTC)" },
  },
};

export function learningReportFilters(url, {scheduled = false} = {}) {
  const p = url.searchParams;
  const kind = p.get("kind") || "assignments";
  const library = kind === "library-reviews";
  if (!Object.hasOwn(reports, kind) || (scheduled && library)) throw invalid("Выберите вид отчёта.");
  const dates = companyDateRange(p.get("from"),p.get("to"));
  const org = p.get("org") || "";
  const course = p.get("course") || "";
  const material = (p.get("material") || "").trim();
  const status = p.get("status") || "";
  const employee = (p.get("employee") || "").trim();
  const position = (p.get("position") || "").trim();
  const offset = Number(p.get("offset") || 0);
  const csv = p.get("format") === "csv";
  const group = p.get("group") || "";
  const unit = p.get("unit") || "";
  if (org.length > 140 || course.length > 140 || employee.length > 160 || position.length > 160 || material.length > 160 ||
    (library ? course : material) ||
    !["","unit"].includes(group) || (unit && unit!=="unassigned" && (!unit.startsWith("unit:") || unit.length<6 || unit.length>145)) ||
    (status && !Object.hasOwn(reports[kind].status, status)) || !Number.isSafeInteger(offset) || offset < 0) {
    throw invalid("Проверьте фильтры отчёта.");
  }
  return { kind, csv, org, course, material, status, employee, position, offset, group, unit, ...dates };
}

function filteredQuery(filters, scope, evaluatedAt = new Date().toISOString(), { legacyEmployeeFilter = false } = {}) {
  const { kind, org, course, material, status, employee, position, from, until, unit } = filters;
  const report = reports[kind];
  const qualification = [];
  const args = [...scope];
  // Scope uses the current hierarchy. The optional org filter uses the hierarchy as it was at the event.
  const orgBranch = org ? `, filter_branch(id) AS (
    SELECT id FROM org_units WHERE id=?
    UNION SELECT child.id FROM org_units child JOIN filter_branch parent ON child.parent_id=parent.id
  )` : "";
  if (org) args.push(org);
  const programAssignments = course ? `, selected_program(id) AS (
    SELECT a.id FROM learning_assignments a JOIN visible_employees e ON e.id=a.employee_id WHERE a.course_id=?
    UNION SELECT child.id FROM learning_assignments child JOIN selected_program parent ON child.parent_assignment_id=parent.id
  )` : "";
  if (course) args.push(course);
  if (kind === "assignments" || kind === "library-reviews") args.push(evaluatedAt);
  if (from) { qualification.push("r.occurred_at>=?"); args.push(from); }
  if (until) { qualification.push("r.occurred_at<?"); args.push(until); }
  if (org) {
    qualification.push(`(CASE WHEN s.record_id IS NULL THEN e.org_unit_id IN (SELECT id FROM filter_branch)
      ELSE EXISTS (SELECT 1 FROM json_each(s.org_path_json) WHERE value=?) END)`);
    args.push(org);
  }
  if (unit) { qualification.push(`${reportUnitKey}=?`); args.push(unit); }
  if (course) {
    qualification.push("(r.course_id=? OR r.assignment_id IN (SELECT id FROM selected_program))");
    args.push(course);
  }
  if (status) { qualification.push("r.status=?"); args.push(status); }
  if (material) { qualification.push("instr(report_fold(r.title),?)>0"); args.push(material.toLocaleLowerCase("ru")); }
  if (employee) {
    const needle = employee.toLocaleLowerCase("ru");
    qualification.push(`(instr(report_fold(e.full_name),?)>0 OR instr(report_fold(e.id),?)>0${legacyEmployeeFilter
      ? " OR instr(report_fold(e.employee_number),?)>0" : ""})`);
    args.push(needle, needle);
    if (legacyEmployeeFilter) args.push(needle);
  }
  if (position) {
    qualification.push("instr(report_fold(CASE WHEN s.record_id IS NULL THEN e.position_title ELSE s.position_title END),?)>0");
    args.push(position.toLocaleLowerCase("ru"));
  }
  const query = `${employeeScope}${orgBranch}${programAssignments}, records AS (${report.records}), filtered AS (
    SELECT r.*,${identity},${reportUnitKey} AS unit_key FROM records r JOIN visible_employees e ON e.id=r.employee_id
    LEFT JOIN org_units current_org ON current_org.id=e.org_unit_id
    LEFT JOIN learning_report_org_snapshots s ON s.record_type=r.record_type AND s.record_id=r.id
    ${qualification.length ? `WHERE ${qualification.join(" AND ")}` : ""}
  )`;
  return { query, args };
}

function reportUnits(db,scope,activeOnly=false) {
  return db.prepare(`${employeeScope}
    SELECT u.id,u.name FROM org_units u WHERE (?=0 OR u.active=1)
      AND (?=1 OR u.id IN (SELECT id FROM permitted_units)) ORDER BY u.name,u.id`).all(...scope,Number(activeOnly),scope[1]);
}

export function reportOptions(db, scope) {
  const units = reportUnits(db,scope);
  const courses = db.prepare(`${employeeScope}
    SELECT DISTINCT a.course_id AS id,COALESCE(current.title,latest.title) AS title FROM learning_assignments a
    JOIN visible_employees e ON e.id=a.employee_id JOIN courses c ON c.id=a.course_id
    JOIN course_versions latest ON latest.course_id=a.course_id AND latest.version=(SELECT MAX(version) FROM course_versions WHERE course_id=a.course_id)
    LEFT JOIN course_versions current ON current.course_id=c.id AND current.version=c.current_version
    WHERE a.id NOT GLOB 'cell-player-*' ORDER BY title,id`).all(...scope);
  return { units, courses };
}

export function reportUnitAccess(db, scope, org) {
  return Boolean(db.prepare(`${employeeScope}
    SELECT (?=1 AND (?='' OR EXISTS(SELECT 1 FROM org_units WHERE id=?))) OR
      EXISTS(SELECT 1 FROM permitted_units WHERE ?='' OR id=?) AS allowed`)
    .get(...scope, scope[1], org, org, org, org).allowed);
}

async function exportCsv(res, filters, query, args, openReader, fileName) {
  const source = openReader();
  try {
    installReportFunctions(source);
    const rows = source.prepare(`${query} SELECT * FROM filtered ORDER BY occurred_at DESC,record_type,id`).iterate(...args);
    const report = reports[filters.kind];
    const columns = { employee_id: "ID сотрудника в портале", full_name: "Сотрудник", org_name: "Подразделение",
      historical_org: "Снимок на дату события", position_title: "Должность", ...report.columns };
    function* records() {
      for (const row of rows) {
        yield Object.keys(columns).map(key => key === "status" ? report.status[row.status]
          : ["counted", "historical_org"].includes(key) ? row[key] ? "Да" : "Нет" : row[key]);
      }
    }
    await writeCsvDownload(res,fileName,Object.values(columns),records());
  } finally { source.close(); }
}

export function installReportFunctions(db) {
  installLibraryReviewFunctions(db);
  db.function("report_fold", { deterministic: true }, value => String(value ?? "").toLocaleLowerCase("ru"));
}

export function learningReportScope(roles) {
  return employeeScopeArguments(permissionScope(roles, "reports.read"));
}

function groupedReportQuery(query, report) {
  return `${query}, dated_names AS (
    SELECT unit_key,org_name,MAX(occurred_at) AS seen_at FROM filtered GROUP BY unit_key,org_name
  ), names AS (
    SELECT unit_key,org_name,ROW_NUMBER() OVER (PARTITION BY unit_key ORDER BY seen_at DESC,org_name) AS latest FROM dated_names
  ), units AS (
    SELECT unit_key,count(DISTINCT employee_id) AS people,
      count(*) FILTER (WHERE historical_org=0) AS withoutSnapshot,${report.aggregates} FROM filtered GROUP BY unit_key
  ) SELECT units.*,COALESCE(names.org_name,'Без подразделения') AS unit_name,
    CASE WHEN units.unit_key<>'unassigned' THEN COALESCE(NULLIF(org.external_id,''),substr(units.unit_key,6)) END AS unit_code,
    count(*) OVER(PARTITION BY COALESCE(names.org_name,'Без подразделения')) AS sameNameCount,count(*) OVER() AS groupCount
    FROM units JOIN names ON names.unit_key=units.unit_key AND names.latest=1
    LEFT JOIN org_units org ON org.id=substr(units.unit_key,6)
    ORDER BY ${report.groupOrder},unit_name,units.unit_key`;
}

async function exportGroupedReport(res, query, args, openReader, report, kind) {
  const reader=openReader();
  try {
    installReportFunctions(reader);
    const rows=reader.prepare(groupedReportQuery(query,report)).iterate(...args);
    const columns={unit_name:"Подразделение",unit_code:"Код подразделения",people:"Сотрудников",
      withoutSnapshot:"Записей без исторического снимка",...report.groupColumns};
    function* records() {
      for (const row of rows) yield Object.keys(columns).map(key=>row[key]);
    }
    await writeCsvDownload(res,`rubymarket-${kind}-by-unit.csv`,Object.values(columns),records());
  } finally { reader.close(); }
}

function respondReport({ db, res, json, openReader, filters, query, args, fileName = `rubymarket-${filters.kind}.csv`, run }) {
  const report=reports[filters.kind];
  if (filters.group === "unit") {
    if (filters.csv) return exportGroupedReport(res,query,args,openReader,report,filters.kind);
    const summary=db.prepare(`${query} SELECT ${report.aggregates} FROM filtered`).get(...args);
    const groups=db.prepare(`${groupedReportQuery(query,report)} LIMIT ? OFFSET ?`).all(...args,PAGE_SIZE,filters.offset);
    return json(res,200,{rows:groups.map(({groupCount,...row})=>row),summary,groupCount:groups[0]?.groupCount||0,
      pageSize:PAGE_SIZE,offset:filters.offset,timeZone:companyTimeZone});
  }
  if (filters.csv) return exportCsv(res, filters, query, args, openReader, fileName);
  const { aggregates } = report;
  const summary = db.prepare(`${query} SELECT ${aggregates} FROM filtered`).get(...args);
  const rows = db.prepare(`${query} SELECT * FROM filtered ORDER BY occurred_at DESC,record_type,id LIMIT ? OFFSET ?`)
    .all(...args, PAGE_SIZE, filters.offset);
  return json(res, 200, { rows, summary, pageSize: PAGE_SIZE, offset: filters.offset, timeZone: companyTimeZone, ...(run && {run}) });
}

function snapshotKeys(kind) {
  return ["full_name","employment_status","position_title","org_name","historical_org",
    ...Object.keys(reports[kind].columns).filter(key => key !== "occurred_at")];
}

export function saveLearningReportSnapshot(db, runId, filters, scope, evaluatedAt, options) {
  const { query, args } = filteredQuery(filters, scope, evaluatedAt, options);
  const payload = snapshotKeys(filters.kind).map(key => `'${key}',${key}`).join(",");
  db.prepare(`${query} INSERT INTO learning_report_snapshot_rows(run_id,employee_id,id,record_type,occurred_at,payload_json)
    SELECT ?,employee_id,id,record_type,occurred_at,json_object(${payload}) FROM filtered`).run(...args, runId);
}

export function serveLearningReportSnapshot({ db, res, url, json, openReader, scope, run }) {
  const filters = learningReportFilters(new URL(`?kind=${run.kind}&format=${url.searchParams.get("format") === "csv" ? "csv" : ""}&offset=${encodeURIComponent(url.searchParams.get("offset") ?? "")}`, url));
  const projection = snapshotKeys(run.kind).map(key => `json_extract(r.payload_json,'$.${key}') AS ${key}`).join(",");
  const query = `${employeeScope}, filtered AS (
    SELECT r.id,r.employee_id,r.record_type,r.occurred_at,${projection}
    FROM learning_report_snapshot_rows r JOIN visible_employees e ON e.id=r.employee_id WHERE r.run_id=?
  )`;
  return respondReport({ db, res, json, openReader, filters, query, args: [...scope, run.id],
    fileName: `rubymarket-${run.kind}-${run.period_from}-${run.period_to}.csv`,
    run: {id:run.id,name:run.name,kind:run.kind,period_from:run.period_from,period_to:run.period_to,created_at:run.created_at} });
}

function indexReportSelection(url,db,scope) {
  const params = url.searchParams;
  const org = params.get("org") || "";
  const employee = (params.get("employee") || "").trim().toLocaleLowerCase("ru");
  const position = (params.get("position") || "").trim().toLocaleLowerCase("ru");
  const offset = Number(params.get("offset") || 0);
  const format = params.get("format") || "";
  const group = params.get("group") || "";
  if (org.length>140 || employee.length>160 || position.length>160 || !Number.isSafeInteger(offset) || offset<0 ||
    !["","csv"].includes(format) || !["","team"].includes(group) || ["from","to","course","status","unit"].some(key=>params.get(key))) {
    throw invalid("Для индексов выберите сотрудника, должность или подразделение.");
  }
  if (org && !reportUnitAccess(db,scope,org)) return null;
  const query = `${employeeScope}, selected_units(id) AS (
    SELECT id FROM org_units WHERE id=? AND active=1
    UNION SELECT child.id FROM org_units child JOIN selected_units parent ON child.parent_id=parent.id WHERE child.active=1
  ), matching_employees AS (
    SELECT e.id AS employee_id,e.full_name,e.position_title,u.name AS org_name
    FROM visible_employees e LEFT JOIN org_units u ON u.id=e.org_unit_id
    WHERE e.employment_status='active' AND (?='' OR e.org_unit_id IN (SELECT id FROM selected_units))
      AND (?='' OR instr(report_fold(e.full_name),?)>0 OR instr(report_fold(e.id),?)>0)
      AND (?='' OR instr(report_fold(e.position_title),?)>0)
  )
  `;
  return {query,args:[...scope,org,org,employee,employee,employee,position,position],offset,format,group};
}

function indexReportRow(db,{total,...row},week,now) {
  const employeeId = row.employee_id;
  const { value,counts,total:goals,formulaVersion } = employeeKnowledge(db,employeeId,now);
  const discipline = employeeDiscipline(db,employeeId,week);
  const current = weeklyPackage(db,employeeId,week);
  return { ...row,knowledge:{value,counts,goals,formulaVersion},discipline,coverage:employeeLearningCoverage(db,employeeId,now),
    currentWeek:{total:current.total,completed:current.completed} };
}

const indexCsvColumns = [
  ["ID сотрудника в портале", row=>row.employee_id],["Сотрудник",row=>row.full_name],
  ["Подразделение",row=>row.org_name],["Должность",row=>row.position_title],
  ["Индекс знаний, %",row=>row.knowledge.value],["Применимых целей",row=>row.knowledge.goals],
  ["Закреплено",row=>row.knowledge.counts.retained],["Закрепляется",row=>row.knowledge.counts.practicing],
  ["Требует закрепления",row=>row.knowledge.counts.needsPractice],["Не оценено",row=>row.knowledge.counts.unassessed],
  ["Индекс дисциплины, %",row=>row.discipline.value],["Обязательных блоков",row=>row.discipline.blocks],
  ["Блоков в срок",row=>row.discipline.onTime],["Учтённых недель",row=>row.discipline.weeks],
  ["Недель полностью в срок",row=>row.discipline.fullWeeks],
  ["Текущая неделя: блоков",row=>row.currentWeek.total],["Текущая неделя: выполнено",row=>row.currentWeek.completed],
  ["Текущая неделя с (Алматы)",(_row,week)=>week.localStart],["Текущая неделя по (Алматы)",(_row,week)=>week.localThrough],
  ["Версия формулы KI",row=>row.knowledge.formulaVersion],["Версия формулы DI",row=>row.discipline.formulaVersion],
  ["Начало окна DI (UTC)",row=>row.discipline.from],["Конец окна DI (UTC, исключая)",row=>row.discipline.until],
  ["Покрытие учебной базы, %",row=>row.coverage.value],["Изученных тем",row=>row.coverage.studied],
  ["Доступных тем",row=>row.coverage.total],
];

const teamIndexLabels = { knowledge: "Индекс знаний (KI)", discipline: "Индекс дисциплины (DI)", coverage: "Покрытие учебной базы" };

async function serveIndexTeam({res,json,openReader,query,args,format,week,now}) {
  const reader = openReader();
  const indices = Object.keys(teamIndexLabels);
  const sums = Object.fromEntries(indices.map(key=>[key,{tenths:0,people:0}]));
  const summary = {total:0,currentWeek:{total:0,completed:0}};
  try {
    installReportFunctions(reader);
    reader.exec("BEGIN");
    let sliceUntil = performance.now() + 12;
    for (const employee of reader.prepare(`${query} SELECT employee_id FROM matching_employees`).iterate(...args)) {
      if (res.destroyed) return;
      const row = indexReportRow(reader,employee,week,now);
      summary.total++;
      for (const key of indices) {
        const value = row[key].value;
        if (value === null) continue;
        sums[key].people++;
        sums[key].tenths += Math.round(value * 10);
      }
      summary.currentWeek.total += row.currentWeek.total;
      summary.currentWeek.completed += row.currentWeek.completed;
      if (performance.now() >= sliceUntil) {
        await yieldToRequests();
        sliceUntil = performance.now() + 12;
      }
    }
  } finally { reader.close(); }
  if (res.destroyed) return;
  for (const [key,{tenths,people}] of Object.entries(sums)) {
    summary[key] = {value:people ? Math.round(tenths / people) / 10 : null,people};
  }
  if (format === "csv") {
    const labels = ["Сотрудников",...indices.flatMap(key=>[`${teamIndexLabels[key]} — среднее, %`,`${teamIndexLabels[key]} — сотрудников с данными`]),
      "Текущая неделя: блоков","Текущая неделя: выполнено","Текущая неделя с (Алматы)","Текущая неделя по (Алматы)"];
    const row = [summary.total,...indices.flatMap(key=>[summary[key].value,summary[key].people]),
      summary.currentWeek.total,summary.currentWeek.completed,week.localStart,week.localThrough];
    return writeCsvDownload(res,`rubymarket-learning-team-${week.localStart}.csv`,labels,[row]);
  }
  return json(res,200,{summary,weekStart:week.localStart,weekThrough:week.localThrough,
    disciplineFrom:week.historyFrom,disciplineUntil:week.start,timeZone:companyTimeZone});
}

async function serveIndexReport({db,res,url,json,openReader,scope}) {
  const selection = indexReportSelection(url,db,scope);
  if (!selection) return json(res,403,{error:"Подразделение находится вне области отчёта."});
  const {query,args,format,offset,group} = selection;
  const now = new Date().toISOString();
  const week = learningWeek(now);
  if (group === "team") return serveIndexTeam({res,json,openReader,query,args,format,week,now});
  const orderedEmployees = "FROM matching_employees ORDER BY report_fold(full_name),employee_id";
  if (format==="csv") {
    const reader = openReader();
    try {
      installReportFunctions(reader);
      reader.exec("BEGIN");
      function* records() {
        for (const source of reader.prepare(`${query} SELECT * ${orderedEmployees}`).iterate(...args)) {
          const row = indexReportRow(reader,source,week,now);
          yield indexCsvColumns.map(([,get])=>get(row,week));
        }
      }
      await writeCsvDownload(res,`rubymarket-learning-indices-${week.localStart}.csv`,indexCsvColumns.map(([label])=>label),records());
    } finally { reader.close(); }
    return;
  }
  const source = db.prepare(`${query} SELECT *,COUNT(*) OVER() AS total ${orderedEmployees} LIMIT ? OFFSET ?`).all(...args,PAGE_SIZE,offset);
  const total = source[0]?.total ?? (offset ? db.prepare(`${query} SELECT count(*) AS total FROM matching_employees`).get(...args).total : 0);
  return json(res,200,{ rows:source.map(row=>indexReportRow(db,row,week,now)),summary:{total},offset,pageSize:PAGE_SIZE,
    weekStart:week.localStart,weekThrough:week.localThrough,disciplineFrom:week.historyFrom,disciplineUntil:week.start,timeZone:companyTimeZone });
}

async function serveOverdueReport({db,res,url,json,openReader,scope,auth}) {
  const filters = weeklyOverdueFilters(url);
  if (filters.org && !reportUnitAccess(db,scope,filters.org)) {
    return json(res,403,{error:"Подразделение находится вне области отчёта."});
  }
  const access = permissionScope(auth.employee.roles,"reports.read");
  const employeeId = auth.employee.id;
  const now = new Date().toISOString();
  if (filters.format!=="csv") return json(res,200,weeklyOverdueReport(db,access,employeeId,filters.offset,now,filters));

  const reader = openReader();
  try {
    installReportFunctions(reader);
    reader.exec("BEGIN");
    function* records() {
      for (const row of iterateWeeklyOverdueReport(reader,access,employeeId,filters,now)) {
        yield [row.employee_id,row.full_name,row.unit_name,row.weekStart,
          formatCompanyMinute(Date.parse(row.deadline)-1).replace("T"," "),row.routes,row.routeTitles.join(" · "),
          row.review_kind==="quarterly" ? "Квартальный контроль" : row.review_kind ? "Интервальная проверка" : "",
          row.practical ? "Да" : ""];
      }
    }
    await writeCsvDownload(res,"rubymarket-weekly-overdue.csv",[
      "ID сотрудника в портале","Сотрудник","Подразделение","Начало недели пакета","Срок по Алматы",
      "Обязательных маршрутов","Названия маршрутов","Проверка знаний","Практический кейс",
    ],records());
  } finally { reader.close(); }
}

export async function handleLearningReports({ db, res, url, auth, json, openReader }) {
  const scope = learningReportScope(auth.employee.roles);
  if (!scope) return json(res, 403, { error: "Отчёты доступны руководителям и менеджерам обучения." });
  if (url.pathname.endsWith("/options")) {
    const options = url.searchParams.get("kind")==="weekly-overdue" ? {units:reportUnits(db,scope,true)} : reportOptions(db,scope);
    return json(res,200,options);
  }
  if (url.pathname.endsWith("/weekly-overdue")) {
    return serveOverdueReport({db,res,url,json,openReader,scope,auth});
  }
  if (url.searchParams.get("kind")==="indices") return serveIndexReport({db,res,url,json,openReader,scope});
  const filters = learningReportFilters(url);
  return respondReport({ db, res, json, openReader, filters, ...filteredQuery(filters, scope) });
}
