import { randomUUID } from "node:crypto";
import { writeCsvDownload } from "./staff-csv.mjs";

export const rosterReferencePath = "/api/admin/registration/reference";

const employmentLabels = {active:"Действует",inactive:"Архив",leave:"В отпуске",unknown:"Статус не указан"};
const reports = {
  "employees.csv": {
    headers:["portal_id","ФИО в портале","Статус","Подразделение","org_unit_code"],
    query:`SELECT e.id,e.full_name,e.employment_status,u.name,u.code
      FROM employees e LEFT JOIN coded_units u ON u.id=e.org_unit_id
      ORDER BY e.full_name COLLATE NOCASE,e.id`,
    record: row => [row.id,row.full_name,employmentLabels[row.employment_status],row.name,row.code],
  },
  "units.csv": {
    headers:["org_unit_code","Подразделение","Родительское подразделение"],
    query:`SELECT u.id,u.code,u.name,p.name AS parent FROM coded_units u LEFT JOIN org_units p ON p.id=u.parent_id
      ORDER BY u.name COLLATE NOCASE,u.id`,
    record: row => [row.code,row.name,row.parent],
  },
};

const unitCodes = `WITH active_units AS (
  SELECT id,external_id,name,parent_id FROM org_units WHERE active=1
), coded_units AS (
  SELECT u.*,CASE
    WHEN NULLIF(u.external_id,'') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM active_units v WHERE v.id=u.external_id AND v.id<>u.id) THEN u.external_id
    WHEN NOT EXISTS (SELECT 1 FROM active_units v WHERE v.external_id=u.id AND v.id<>u.id) THEN u.id
  END AS code FROM active_units u
)`;

export async function serveRosterReference({db,openReader,res,actor,file}) {
  if (!Object.hasOwn(reports,file)) return false;
  const {headers,query,record} = reports[file];
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,occurred_at)
    VALUES(?,?,?,'employee_registry.reference_exported','registry_reference',?,?)`)
    .run(randomUUID(),actor.id,actor.employeeNumber,file,new Date().toISOString());
  const reader = openReader();
  try {
    const rows = reader.prepare(`${unitCodes} ${query}`).iterate();
    function* records() { for (const row of rows) yield record(row); }
    await writeCsvDownload(res,`rubymarket-reference-${file}`,headers,records());
    return true;
  } finally { reader.close(); }
}
