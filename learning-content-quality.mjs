import { companyDateRange, companyTimeZone, formatCompanyMinute } from "./company-calendar.mjs";
import { hasPermission } from "./portal-permissions.mjs";

const day = 86_400_000;
const pageSize = 30;
const minPeople = 5;
const minErrorPercent = 40;
const fail = (status, message) => Object.assign(new Error(message), { status });

const observations = `WITH responses AS (
  SELECT a.employee_id,bank.question_id,bank.question_version,
    evidence.cell_id,evidence.cell_version,evidence.goal_id,a.submitted_at AS answered_at,
    answer.is_correct=0 AS wrong,0 AS weekly,a.id AS source_id
  FROM assessment_attempts a JOIN assessment_answers answer ON answer.attempt_id=a.id
  JOIN assessment_bank_questions bank ON bank.snapshot_id=answer.question_id
  LEFT JOIN learning_goal_assessment_evidence evidence ON evidence.attempt_id=a.id AND evidence.question_id=answer.question_id
  WHERE a.status<>'voided' AND a.submitted_at>=? AND a.submitted_at<? AND a.submitted_at<=?
    AND answer.is_correct IN (0,1) AND answer.answer_json NOT IN ('null','[]')
  UNION ALL
  SELECT p.employee_id,q.question_id,q.question_version,q.cell_id,q.cell_version,q.goal_id,r.submitted_at,
    q.correct=0,1,r.package_id
  FROM learning_weekly_reviews r JOIN learning_weekly_packages p ON p.id=r.package_id
  JOIN learning_weekly_review_questions q ON q.package_id=r.package_id
  WHERE r.excluded_at IS NULL AND r.submitted_at>=? AND r.submitted_at<? AND r.submitted_at<=?
    AND q.correct IN (0,1)
), ranked AS (
  SELECT *,ROW_NUMBER() OVER (
    PARTITION BY employee_id,question_id,question_version,cell_id,cell_version
    ORDER BY answered_at,weekly,source_id
  ) AS sample_order FROM responses
), sample AS (
  SELECT * FROM ranked WHERE sample_order=1
)`;

const questionRows = `, totals AS (
  SELECT question_id,question_version,cell_id,cell_version,goal_id,
    COUNT(*) AS participants,SUM(wrong) AS errors,SUM(weekly) AS weekly
  FROM sample
  GROUP BY question_id,question_version,cell_id,cell_version,goal_id
  HAVING COUNT(*)>=?
), report AS (
  SELECT totals.question_id AS id,totals.question_version AS version,
    q.prompt AS title,totals.cell_id AS cellId,c.title AS cellTitle,totals.cell_version AS cellVersion,g.title AS goalTitle,
    material.title AS materialTitle,material.version AS materialVersion,
    participants,errors,weekly
  FROM totals JOIN bank_question_versions q ON q.question_id=totals.question_id AND q.version=totals.question_version
  LEFT JOIN learning_cell_versions c ON c.cell_id=totals.cell_id AND c.version=totals.cell_version
  LEFT JOIN learning_cell_goals g ON g.cell_id=totals.cell_id AND g.cell_version=totals.cell_version AND g.goal_id=totals.goal_id
  LEFT JOIN learning_cell_goal_questions link ON link.cell_id=g.cell_id AND link.cell_version=g.cell_version
    AND link.goal_id=g.goal_id AND link.question_id=totals.question_id AND link.question_version=totals.question_version
  LEFT JOIN learning_cell_materials m ON m.cell_id=g.cell_id AND m.cell_version=g.cell_version AND m.item_id=link.material_id
  LEFT JOIN library_versions material ON material.item_id=m.item_id AND material.version=m.item_version
)`;

const topicRows = `, participants_by_cell AS (
  SELECT cell_id,cell_version,employee_id,MAX(wrong) AS wrong,MAX(weekly) AS weekly
  FROM sample WHERE cell_id IS NOT NULL GROUP BY cell_id,cell_version,employee_id
), totals AS (
  SELECT cell_id,cell_version,COUNT(*) AS participants,SUM(wrong) AS errors,SUM(weekly) AS weekly
  FROM participants_by_cell GROUP BY cell_id,cell_version HAVING COUNT(*)>=?
), report AS (
  SELECT totals.cell_id AS id,totals.cell_version AS version,c.title,
    participants,errors,weekly
  FROM totals JOIN learning_cell_versions c ON c.cell_id=totals.cell_id AND c.version=totals.cell_version
)`;

export function flaggedContentCells(db,now) {
  const today = formatCompanyMinute(now).slice(0,10);
  const from = new Date(Date.parse(today)-29*day).toISOString().slice(0,10);
  const period = companyDateRange(from,today);
  return db.prepare(`${observations}${topicRows}
    SELECT id,version,participants,ROUND(100.0*errors/participants,1) AS errorPercent
    FROM report WHERE errors*100>=participants*?`)
    .all(period.from,period.until,now,period.from,period.until,now,minPeople,minErrorPercent);
}

export function handleLearningContentQuality({db,req,res,url,json,auth,now = new Date().toISOString()}) {
  if (!auth) throw fail(401,"Войдите в портал.");
  if (!hasPermission(auth.employee,"tests.manage",{global:true})) throw fail(403,"Требуется доступ к управлению банком вопросов.");
  if (req.method !== "GET") throw fail(405,"Используйте GET.");

  const today = formatCompanyMinute(now).slice(0,10);
  const recent = new Date(Date.parse(today) - 29 * day).toISOString().slice(0,10);
  const from = url.searchParams.get("from") || recent;
  const to = url.searchParams.get("to") || today;
  const kind = url.searchParams.get("kind") || "questions";
  const view = url.searchParams.get("view") || "flagged";
  const offset = Number(url.searchParams.get("offset") || 0);
  const period = companyDateRange(from,to);
  if (to > today || Date.parse(to) - Date.parse(from) >= 90 * day ||
      !["questions","topics"].includes(kind) || !["flagged","all"].includes(view) ||
      !Number.isSafeInteger(offset) || offset < 0) {
    throw fail(400,"Проверьте параметры отчёта. Выберите период до 90 дней по сегодняшнюю дату.");
  }

  const rowsSql = kind === "questions" ? questionRows : topicRows;
  const rows = db.prepare(`${observations}${rowsSql}
    SELECT *,ROUND(100.0*errors/participants,1) AS errorPercent,errors*100>=participants*? AS flagged
    FROM report WHERE (?=0 OR errors*100>=participants*?)
    ORDER BY 1.0*errors/participants DESC,participants DESC,title,id,version ${kind==="questions" ? ",cellId,cellVersion" : ""}
    LIMIT ? OFFSET ?`).all(period.from,period.until,now,period.from,period.until,now,minPeople,minErrorPercent,
      Number(view==="flagged"),minErrorPercent,pageSize+1,offset);
  return json(res,200,{
    from,to,timeZone:companyTimeZone,kind,view,offset,
    items:rows.slice(0,pageSize).map(row=>({...row,flagged:Boolean(row.flagged)})),
    nextOffset:rows.length>pageSize ? offset+pageSize : null,
    previousOffset:offset>0 ? Math.max(0,offset-pageSize) : null,
    thresholds:{minPeople,minErrorPercent},
  });
}
