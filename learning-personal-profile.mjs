import { employeeKnowledge, summarizeKnowledge } from "./learning-knowledge.mjs";
import { employeeLearningCoverage } from "./learning-cell-coverage.mjs";
import { employeeDiscipline, learningWeek, weeklyPackage } from "./learning-weekly-metrics.mjs";
import { employeeLearningIndexHistory } from "./learning-index-history.mjs";
import { prepareLearningMetric } from "./learning-metric-queries.mjs";

export const overdueAssignment = "a.status IN ('assigned','in_progress','overdue') AND (a.status='overdue' OR a.due_at<?)";

export function personalLearningIndicators(db,employeeId,week,now,options={}) {
  const knowledge = employeeKnowledge(db,employeeId,now,options);
  const discipline = employeeDiscipline(db,employeeId,week,options);
  const {completed,total} = weeklyPackage(db,employeeId,week);
  return {knowledge,discipline,currentWeek:{completed,total,start:week.localStart}};
}

export function personalAssignmentStats(db,employeeId,now) {
  return prepareLearningMetric(db,`SELECT
    count(*) FILTER (WHERE status='completed' AND self_started=1) AS selfCompleted,
    count(*) FILTER (WHERE ${overdueAssignment}) AS overdue
    FROM learning_assignments a WHERE employee_id=? AND parent_assignment_id IS NULL AND a.id NOT GLOB 'cell-player-*'`).get(now,employeeId);
}

export function personalLearningProfile(db,employeeId,now) {
  const week = learningWeek(now);
  const indicators = personalLearningIndicators(db,employeeId,week,now,{categories:true,withStreak:true});
  const topics = new Map();
  for (const {category,state} of indicators.knowledge.goals) {
    const name = category.trim().replace(/\s+/gu," ") || "Без категории";
    const key = name.toLocaleLowerCase("ru");
    if (!topics.has(key)) topics.set(key,{name,states:[]});
    topics.get(key).states.push(state);
  }
  const categories = [...topics.values()].map(({name,states})=>({name,...summarizeKnowledge(states)}))
    .sort((a,b)=>a.name.localeCompare(b.name,"ru"));
  return {...indicators,categories,coverage:employeeLearningCoverage(db,employeeId,now,{details:true}),
    history:employeeLearningIndexHistory(db,employeeId,now,28),stats:personalAssignmentStats(db,employeeId,now)};
}
