import { companyDateRange, companyTimeZone } from "./company-calendar.mjs";
import { installReportFunctions } from "./learning-reports.mjs";
import { writeCsvDownload } from "./staff-csv.mjs";

const pageSize = 24;
const order = "ORDER BY occurredAt DESC,eventId DESC,ruleId";
const eventLabels = {
  "learning.course.completed":"Завершение обучения",
  "learning.test.passed":"Успешная сдача теста",
  "learning.task.accepted":"Принятое задание",
  "motivation.competition.placement":"Призовое место",
  "manual":"Ручное событие",
  "integration.signal":"Внешний сигнал",
};

const columns = {
  occurredAt:"Дата и время (UTC)", employeeId:"ID сотрудника в портале", employeeName:"Сотрудник",
  eventType:"Событие", reference:"Номер операции", ruleName:"Правило", ruleVersion:"Версия правила",
  points:"Баллы", achievementName:"Цифровая награда", achievementVersion:"Версия награды",
  eventId:"ID события", ruleId:"ID правила",
};

function awardFilters(url) {
  const params=url.searchParams;
  const employee=(params.get("employee") || "").trim().toLocaleLowerCase("ru");
  const reward=params.get("reward") || "";
  const {from,until}=companyDateRange(params.get("from"),params.get("to"));
  if (employee.length>160 || !["","points","digital"].includes(reward)) {
    throw Object.assign(new Error("Проверьте фильтры начислений."),{status:400});
  }
  return {employee,reward,from,until,csv:params.get("format")==="csv"};
}

const awardRows = `WITH linked_versions AS (
  SELECT rule_id,version,name FROM motivation_rule_versions WHERE json_extract(trigger_config_json,'$.campaignId')=:campaignId
), grants AS (
  SELECT a.event_id,a.rule_id,a.rule_version,a.employee_id,l.delta AS points,NULL AS achievement_id,NULL AS achievement_version
  FROM linked_versions v JOIN motivation_event_awards a ON a.rule_id=v.rule_id AND a.rule_version=v.version
  JOIN points_ledger l ON l.id=a.ledger_id
  UNION ALL
  SELECT a.event_id,a.rule_id,a.rule_version,a.employee_id,0,a.achievement_id,a.achievement_version
  FROM linked_versions v JOIN employee_achievements a ON a.rule_id=v.rule_id AND a.rule_version=v.version
), awards AS (
  SELECT event_id,rule_id,rule_version,employee_id,SUM(points) AS points,
    MAX(achievement_id) AS achievement_id,MAX(achievement_version) AS achievement_version
  FROM grants GROUP BY event_id,rule_id,rule_version,employee_id
), filtered AS (
  SELECT a.employee_id AS employeeId,p.full_name AS employeeName,
    e.event_type AS eventType,e.recorded_at AS occurredAt,e.id AS eventId,
    COALESCE(json_extract(e.context_json,'$.reference'),'') AS reference,
    a.rule_id AS ruleId,a.rule_version AS ruleVersion,v.name AS ruleName,
    a.points,d.name AS achievementName,a.achievement_version AS achievementVersion
  FROM awards a JOIN employees p ON p.id=a.employee_id JOIN motivation_events e ON e.id=a.event_id
  JOIN linked_versions v ON v.rule_id=a.rule_id AND v.version=a.rule_version
  LEFT JOIN digital_achievement_versions d ON d.achievement_id=a.achievement_id AND d.version=a.achievement_version
  WHERE (:employee='' OR instr(report_fold(p.full_name),:employee)>0 OR instr(report_fold(p.id),:employee)>0)
    AND (:from='' OR e.recorded_at>=:from) AND (:until='' OR e.recorded_at<:until)
    AND (:reward='' OR (:reward='points' AND a.points>0) OR (:reward='digital' AND a.achievement_id IS NOT NULL))
)`;

export async function respondCampaignAwards({db,openReader,res,json,url,campaignId,offset}) {
  const {employee,reward,from,until,csv}=awardFilters(url);
  const params={campaignId,employee,reward,from,until};
  if (csv) {
    const reader=openReader();
    try {
      installReportFunctions(reader);
      const rows=reader.prepare(`${awardRows} SELECT * FROM filtered ${order}`).iterate(params);
      function* records() {
        for (const row of rows) {
          yield Object.keys(columns).map(key=>key==="eventType" ? eventLabels[row.eventType] ?? row.eventType : row[key]);
        }
      }
      return await writeCsvDownload(res,`rubymarket-campaign-${campaignId}.csv`,Object.values(columns),records());
    } finally { reader.close(); }
  }
  const numbers=db.prepare(`${awardRows}
    SELECT count(DISTINCT employeeId) AS recipients,COALESCE(sum(points),0) AS points,
      count(*) FILTER (WHERE points>0) AS pointAwards,count(achievementVersion) AS digitalAwards FROM filtered`).get(params);
  const rows=db.prepare(`${awardRows} SELECT * FROM filtered ${order} LIMIT :limit OFFSET :offset`)
    .all({...params,limit:pageSize+1,offset});
  const items=rows.slice(0,pageSize).map(row=>({...row,eventLabel:eventLabels[row.eventType] ?? row.eventType}));
  return json(res,200,{numbers,items,timeZone:companyTimeZone,
    next:rows.length>pageSize ? offset+pageSize : null,previous:offset>0 ? Math.max(0,offset-pageSize) : null});
}
