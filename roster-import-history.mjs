const pageSize = 30;
const changeTypes = ["added","updated","reactivated","deactivated"];
const fail = (status,message)=>Object.assign(new Error(message),{status});

function pageCursor(value) {
  if (value===null) return null;
  if (!/^[1-9]\d{0,15}$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw fail(400,"Проверьте страницу истории загрузок.");
  }
  return Number(value);
}

export function listRosterImportRuns(db,params) {
  const cursor=pageCursor(params.get("before"));
  const rows=db.prepare(`SELECT r.rowid AS cursor,r.id,r.source_name AS source,r.mode,r.status,
      r.total_rows AS totalRows,r.accepted_rows AS acceptedRows,r.rejected_rows AS rejectedRows,
      r.changes_available AS changesAvailable, r.snapshot_at AS snapshotAt,
      COALESCE(r.applied_at,r.created_at) AS appliedAt,e.full_name AS actor,
      (SELECT a.after_json FROM audit_log a WHERE a.object_type='registry_import_run' AND
        a.object_id=r.id AND a.action='employee.roster_snapshot_applied' ORDER BY a.occurred_at DESC LIMIT 1) AS summaryJson
    FROM registry_import_runs r LEFT JOIN employees e ON e.id=r.imported_by
    ${cursor===null?"":"WHERE r.rowid<?"} ORDER BY r.rowid DESC LIMIT ?`).all(...(cursor===null?[]:[cursor]),pageSize+1);
  const runs=rows.slice(0,pageSize).map(({cursor:_,summaryJson,changesAvailable,...row})=>{
    const summary=summaryJson?JSON.parse(summaryJson):null;
    return {...row,changesAvailable:Boolean(changesAvailable),counts:summary?{
      added:summary.added,updated:summary.updated,unchanged:summary.unchanged,reactivated:summary.reactivated,deactivated:summary.deactivated,
    }:null};
  });
  return {runs,next:rows.length>pageSize?rows[pageSize-1].cursor:null};
}

export function listRosterImportChanges(db,runId,params) {
  const kind=params.get("kind")||"", after=params.get("after");
  if (kind && !changeTypes.includes(kind) || after!==null && (!after || after.length>180)) {
    throw fail(400,"Проверьте фильтр изменений или страницу истории.");
  }
  const run=db.prepare("SELECT changes_available FROM registry_import_runs WHERE id=?").get(runId);
  if (!run) throw fail(404,"Загрузка не найдена.");
  const rows=db.prepare(`SELECT e.id AS employeeId,c.employee_number AS employeeNumber,c.full_name AS fullName,c.change_type AS kind,c.fields_json AS fields
    FROM registry_import_changes c LEFT JOIN employees e ON e.employee_number=c.employee_number
    WHERE c.run_id=? AND (?='' OR c.change_type=?) AND (? IS NULL OR c.employee_number>?)
    ORDER BY c.employee_number LIMIT ?`).all(runId,kind,kind,after,after,pageSize+1);
  return {changesAvailable:Boolean(run.changes_available),changes:rows.slice(0,pageSize).map(row=>({...row,fields:JSON.parse(row.fields)})),
    next:rows.length>pageSize?rows[pageSize-1].employeeNumber:null};
}
