import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { safeMaterialName, validMaterialHeader } from "./material-validation.mjs";
import { libraryAllowed, serveLearningFile } from "./library-api.mjs";
import { isStudyView, recordMaterialOpen, reportMaterialStudy, startMaterialStudy } from "./material-study.mjs";
import { automaticMalwareScan, scanUpload } from "./malware-scan.mjs";
import { courseDraftSnapshot, draftFailure, replaceDraftTests, requireDraftRevision, selectableCourseTests } from "./course-draft.mjs";
import { motivationEnabled, recordMotivationEvent } from "./motivation-api.mjs";
import { publishPortalNotification } from "./notification-api.mjs";
import { activeLearningCertificate, recordCertificateTransition } from "./learning-certificates.mjs";
import { employeeScopeArguments, hasPermission, permissionScope, visibleEmployeesCte } from "./portal-permissions.mjs";
import { inspectScormPackage, storeScormPackage } from "./scorm-package.mjs";
import { handleScormProgress, scormFractions, scormResults } from "./scorm-runtime.mjs";
import { matchesCellPosition, recordRouteCellStudy, recordRouteGoalEvidence, reusableRouteCellStudies } from "./learning-goal-evidence.mjs";
import { employeeKnowledge } from "./learning-knowledge.mjs";
import { employeeLearningCoverage } from "./learning-cell-coverage.mjs";
import { personalLearningProfile } from "./learning-personal-profile.mjs";
import { employeeLearningIndexHistory } from "./learning-index-history.mjs";
import { handleSelfStudy } from "./learning-self-study.mjs";
import { visibleLibraryCellForTest } from "./library-cell-catalog.mjs";
import { startLibraryCellTest } from "./learning-cell-launch.mjs";
import { cellStudyFormat } from "./learning-cell-formats.mjs";
import { cellMaterialProgress } from "./learning-cell-material-study.mjs";
import { autoQuestionTypes, expectedAssessmentAnswer, isCorrectAssessmentAnswer, questionOptions } from "./assessment-score.mjs";
import { serializeQuestionKey, storeQuestionVersion, validateQuestions } from "./question-bank.mjs";

const COURSE_TYPES = new Set(["standalone", "route", "mandatory", "library"]);
const COUNT_RULES = new Set(["best", "last", "first_pass", "average"]);
const BONUS_CONDITIONS = new Set(["none", "pass", "score90", "first_try"]);
const TRIGGERS = new Set(["manual", "hire", "transfer", "recurring", "recommendation", "external"]);
const MAX_MATERIAL_BYTES = 250 * 1024 * 1024;
const id = (prefix) => `${prefix}-${randomUUID()}`;
const isoNow = () => new Date().toISOString();

function parseObject(value, fallback = {}) {
  try {
    const result = typeof value === "string" ? JSON.parse(value) : value;
    return result && typeof result === "object" && !Array.isArray(result) ? result : fallback;
  } catch { return fallback; }
}
function parseJsonValue(value, fallback = null) {
  try { return JSON.parse(value); } catch { return fallback; }
}

export function courseManager(auth) {
  return hasPermission(auth?.employee, "courses.manage", { global: true });
}

function isInOrgScope(db, employeeId, scopeOrgUnitId) {
  const employee = db.prepare("SELECT org_unit_id FROM employees WHERE id=? AND employment_status='active'").get(employeeId);
  if (!employee?.org_unit_id || !scopeOrgUnitId) return false;
  let current = employee.org_unit_id;
  const seen = new Set();
  while (current && !seen.has(current)) {
    const unit = db.prepare("SELECT parent_id FROM org_units WHERE id=? AND active=1").get(current);
    if (!unit) break;
    if (current === scopeOrgUnitId) return true;
    seen.add(current);
    current = unit.parent_id;
  }
  return false;
}

export function canManageEmployee(db, auth, employeeId, permission = "learning.assign") {
  const scope = permissionScope(auth.employee.roles, permission);
  return scope.global || scope.orgUnits.some(org => isInOrgScope(db, employeeId, org));
}

function audit(db, auth, action, objectType, objectId, after, reason = null) {
  const now = isoNow();
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,reason,occurred_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(id("audit"), auth?.employee?.id || null, auth?.employee?.employeeNumber || "system",
    action, objectType, objectId || null, after ? JSON.stringify(after) : null, reason, now);
}

function validateAssessmentSettings(body) {
  const maxAttempts = Number(body.maxAttempts ?? 1);
  const passScore = Number(body.passScore ?? 80);
  const bonusPoints = Number(body.bonusPoints ?? 0);
  const countedRule = String(body.countedRule || "best");
  const bonusCondition = String(body.bonusCondition || "none");
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 99) throw Object.assign(new Error("Число попыток должно быть от 1 до 99"), { status: 400 });
  if (!Number.isInteger(passScore) || passScore < 0 || passScore > 100) throw Object.assign(new Error("Порог сдачи должен быть от 0 до 100"), { status: 400 });
  if (!Number.isInteger(bonusPoints) || bonusPoints < 0 || bonusPoints > 100000) throw Object.assign(new Error("Бонус должен быть целым числом от 0 до 100000"), { status: 400 });
  if (!COUNT_RULES.has(countedRule)) throw Object.assign(new Error("Неизвестное правило зачёта попыток"), { status: 400 });
  if (!BONUS_CONDITIONS.has(bonusCondition)) throw Object.assign(new Error("Неизвестное условие бонуса"), { status: 400 });
  return { maxAttempts, passScore, bonusPoints, countedRule, bonusCondition };
}

function bankSet(db, refs) {
  if (!Array.isArray(refs) || !refs.length || refs.length > 100) {
    throw Object.assign(new Error("Выберите от 1 до 100 вопросов банка."), { status: 400 });
  }
  const used = new Set();
  return refs.map(ref => {
    if (!ref || typeof ref.id !== "string" || !Number.isSafeInteger(ref.version) || ref.version < 1 || used.has(ref.id)) {
      throw Object.assign(new Error("Укажите версии вопросов. Один вопрос не может повторяться в тесте."), { status: 400 });
    }
    used.add(ref.id);
    const row = db.prepare(`SELECT v.* FROM bank_question_versions v JOIN bank_questions b ON b.id=v.question_id
      WHERE v.question_id=? AND v.version=? AND (b.workspace_cell_id IS NULL OR EXISTS (
        SELECT 1 FROM learning_current_bank_versions current WHERE current.question_id=v.question_id AND current.version=v.version
      ))`).get(ref.id, ref.version);
    if (!row || !autoQuestionTypes.includes(row.question_type)) {
      throw Object.assign(new Error("Версия вопроса недоступна для автоматической проверки."), { status: 409 });
    }
    return { prompt: row.prompt, questionType: row.question_type, points: row.points, required: row.required,
      ...parseObject(row.answer_key_json), source: { questionId: row.question_id, version: row.version } };
  });
}

function saveQuestionSet(db, auth, assessmentId, version, questions) {
  const insert = db.prepare(`INSERT INTO assessment_questions(id,assessment_id,version,ordinal,prompt,question_type,points,answer_key_json,required)
    VALUES(?,?,?,?,?,?,?,?,?)`);
  const pin = db.prepare("INSERT INTO assessment_bank_questions(snapshot_id,question_id,question_version) VALUES(?,?,?)");
  questions.forEach((question, index) => {
    const snapshotId = id("question");
    const source = question.source || storeQuestionVersion(db, auth.employee, question, "");
    insert.run(snapshotId, assessmentId, version, index + 1, question.prompt, question.questionType, question.points,
      serializeQuestionKey(question), question.required);
    pin.run(snapshotId, source.questionId, source.version);
  });
}

function publicQuestion(row) {
  const answerKey = parseObject(row.answer_key_json);
  return { id: row.id, ordinal: row.ordinal, prompt: row.prompt, questionType: row.question_type,
    points: row.points, required: Boolean(row.required), ...questionOptions(answerKey) };
}

function collectAssessments(db, courseId, version, seen = new Set(), found = new Map()) {
  const key = `${courseId}@${version}`;
  if (seen.has(key)) throw Object.assign(new Error("В учебных маршрутах обнаружен цикл"), { status: 400 });
  seen.add(key);
  for (const row of db.prepare(`SELECT ca.assessment_id,ca.assessment_version,ca.ordinal,ca.required
    FROM course_assessments ca WHERE ca.course_id=? AND ca.course_version=?`).all(courseId, version)) {
    found.set(row.assessment_id, { ...row, sourceCourseId: courseId });
  }
  const routes = db.prepare(`SELECT step_type,target_id,target_version,step_number,required FROM learning_routes
    WHERE course_id=? AND course_version=? ORDER BY step_number`).all(courseId, version);
  for (const step of routes) {
    if (step.step_type === "assessment") {
      found.set(step.target_id, { assessment_id: step.target_id, assessment_version: step.target_version,
        ordinal: step.step_number, required: step.required, sourceCourseId: courseId });
    }
  }
  seen.delete(key);
  return found;
}

export function publishedCourse(db, courseId) {
  return db.prepare(`SELECT c.id,c.course_type,cv.version,cv.title FROM courses c JOIN course_versions cv ON cv.course_id=c.id
    WHERE c.id=? AND c.status<>'archived' AND c.id NOT GLOB 'cell-launch-*' AND cv.published_at IS NOT NULL ORDER BY cv.version DESC LIMIT 1`).get(courseId);
}

function courseVersionPublished(db, courseId, version) {
  return Boolean(db.prepare("SELECT 1 FROM course_versions WHERE course_id=? AND version=? AND published_at IS NOT NULL")
    .get(courseId, version));
}

function assessmentIsPublished(db, assessmentId, version) {
  return Boolean(db.prepare("SELECT 1 FROM assessment_versions WHERE assessment_id=? AND version=? AND published_at IS NOT NULL")
    .get(assessmentId, version));
}

function archivedDependency(db, courseId, version) {
  return db.prepare(`SELECT c.id FROM learning_routes s JOIN courses c ON c.id=s.target_id AND c.status='archived'
    WHERE s.course_id=? AND s.course_version=? AND s.step_type='course'
    UNION ALL SELECT a.id FROM learning_routes s JOIN assessments a ON a.id=s.target_id AND a.status='archived'
    WHERE s.course_id=? AND s.course_version=? AND s.step_type='assessment'
    UNION ALL SELECT a.id FROM course_assessments s JOIN assessments a ON a.id=s.assessment_id AND a.status='archived'
    WHERE s.course_id=? AND s.course_version=? LIMIT 1`).get(courseId, version, courseId, version, courseId, version);
}

function activeDependencyOwners(db, kind, itemId) {
  const sql = `WITH current_publications AS (
      SELECT c.id,v.version,v.title FROM courses c JOIN course_versions v ON v.course_id=c.id
      WHERE c.status<>'archived' AND v.version=(SELECT MAX(p.version) FROM course_versions p WHERE p.course_id=c.id AND p.published_at IS NOT NULL)
    ) SELECT DISTINCT owner.title FROM current_publications owner
      WHERE EXISTS(SELECT 1 FROM learning_routes step WHERE step.course_id=owner.id AND step.course_version=owner.version
        AND step.step_type=? AND step.target_id=?)${kind === "assessment" ? `
      OR EXISTS(SELECT 1 FROM course_assessments link WHERE link.course_id=owner.id AND link.course_version=owner.version AND link.assessment_id=?)` : ""}
      ORDER BY owner.title LIMIT 5`;
  return db.prepare(sql).all(kind, itemId, ...(kind === "assessment" ? [itemId] : [])).map(row => row.title);
}

function changeContentVisibility(db, auth, kind, itemId, archived) {
  const isCourse = kind === "course";
  const table = isCourse ? "courses" : "assessments";
  const versions = isCourse ? "course_versions" : "assessment_versions";
  const column = isCourse ? "course_id" : "assessment_id";
  db.exec("BEGIN IMMEDIATE");
  try {
    const item = db.prepare(`SELECT item.*,v.title,v.published_at FROM ${table} item
      JOIN ${versions} v ON v.${column}=item.id AND v.version=item.current_version WHERE item.id=?`).get(itemId);
    if (!item) throw Object.assign(new Error("Учебный объект не найден."), { status: 404 });
    if ((item.status === "archived") === archived) {
      db.exec("COMMIT");
      return { id: itemId, status: item.status };
    }
    if (archived) {
      const owners = activeDependencyOwners(db, kind, itemId);
      if (owners.length) throw Object.assign(new Error(`Используется в действующих курсах или маршрутах: ${owners.map(title => `«${title}»`).join(", ")}. Сначала обновите их или перенесите в архив.`), { status: 409 });
      if (isCourse && db.prepare(`SELECT 1 FROM learning_automation_rules r JOIN learning_automation_versions v
        ON v.rule_id=r.id AND v.version=r.current_version WHERE v.course_id=? AND v.enabled=1 LIMIT 1`).get(itemId)) {
        throw Object.assign(new Error("Обучение используется в активном правиле. Сначала отключите его в разделе «Автоназначения»."), { status: 409 });
      }
    } else if (isCourse) {
      const latestPublished = db.prepare("SELECT MAX(version) AS version FROM course_versions WHERE course_id=? AND published_at IS NOT NULL").get(itemId).version;
      if (latestPublished && archivedDependency(db, itemId, latestPublished)) {
        throw Object.assign(new Error("В опубликованной версии есть архивный курс или тест. Сначала восстановите этот материал."), { status: 409 });
      }
    }
    const status = archived ? "archived" : item.published_at ? "published" : "draft";
    db.prepare(`UPDATE ${table} SET status=?,updated_at=? WHERE id=?`).run(status, isoNow(), itemId);
    audit(db, auth, `learning.${kind}.${archived ? "archived" : "restored"}`, kind, itemId, { title: item.title, version: item.current_version, status });
    db.exec("COMMIT");
    return { id: itemId, status };
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function createAssessmentVersion(db, auth, assessmentId, version, body) {
  const title = String(body.title || "").trim();
  if (!title || title.length > 160) throw Object.assign(new Error("Название теста обязательно и должно быть не длиннее 160 символов"), { status: 400 });
  const settings = validateAssessmentSettings(body);
  const questions = body.questionRefs === undefined ? validateQuestions(body.questions) : bankSet(db, body.questionRefs);
  const now = isoNow();
  db.prepare(`INSERT INTO assessment_versions(assessment_id,version,title,max_attempts,pass_score,counted_rule,bonus_points,bonus_condition,created_by,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(assessmentId, version, title, settings.maxAttempts, settings.passScore,
    settings.countedRule, settings.bonusPoints, settings.bonusCondition, auth.employee.id, now);
  saveQuestionSet(db, auth, assessmentId, version, questions);
  return { title, ...settings, questionCount: questions.length };
}

function canSeeAttempt(db, auth, employeeId) {
  return canManageEmployee(db, auth, employeeId, "results.read");
}

const assessmentAttemptScope = `((? IS NOT NULL AND assignment_id=?) OR (? IS NULL AND NOT EXISTS (SELECT 1 FROM learning_assignments fresh WHERE fresh.id=assignment_id AND fresh.fresh_attempts=1)))`;

function countedAttempt(attempts, rule) {
  if (rule === "best") return [...attempts].sort((a, b) => b.score_percent - a.score_percent || a.attempt_number - b.attempt_number)[0];
  if (rule === "last") return attempts.at(-1);
  if (rule === "first_pass") return attempts.find(attempt => attempt.status === "passed");
}

function markCountedAttempts(db, assessmentId, version, employeeId, rule, assignmentId = null) {
  const scope = `assessment_id=? AND version=? AND employee_id=? AND status<>'voided' AND ${assessmentAttemptScope}`;
  const args = [assessmentId, version, employeeId, assignmentId, assignmentId, assignmentId];
  const attempts = db.prepare(`SELECT id,attempt_number,score_percent,status,submitted_at FROM assessment_attempts
    WHERE ${scope} ORDER BY attempt_number`).all(...args);
  if (rule === "average") {
    db.prepare(`UPDATE assessment_attempts SET counted=1 WHERE ${scope}`).run(...args);
    return;
  }
  const counted = countedAttempt(attempts, rule);
  db.prepare(`UPDATE assessment_attempts SET counted=0 WHERE ${scope}`).run(...args);
  if (counted) db.prepare("UPDATE assessment_attempts SET counted=1 WHERE id=?").run(counted.id);
}

function restoreCountedAttempt(db, excluded) {
  if (!excluded.counted || excluded.counted_rule === "average") return null;
  const scope = excluded.independent || excluded.fresh_attempts ? excluded.assignment_id : null;
  const remaining = db.prepare(`SELECT id,assignment_id,attempt_number,score_percent,status,counted,corrected_at FROM assessment_attempts
    WHERE assessment_id=? AND version=? AND employee_id=? AND status<>'voided' AND ${assessmentAttemptScope}
    ORDER BY attempt_number`).all(excluded.assessment_id,excluded.version,excluded.employee_id,scope,scope,scope);
  if (remaining.some(attempt=>attempt.counted)) return null;
  // A manually edited result that currently has no credit keeps that decision.
  const replacement = countedAttempt(remaining.filter(attempt=>!attempt.corrected_at),excluded.counted_rule);
  if (replacement) db.prepare("UPDATE assessment_attempts SET counted=1 WHERE id=?").run(replacement.id);
  return replacement ?? null;
}

function adjustAttemptBonus(db, auth, attempt, targetBonus, reason) {
  const currentBonus = Number(attempt.bonus_points_awarded || 0);
  const difference = targetBonus - currentBonus;
  if (!difference) return null;
  const now = isoNow();
  db.prepare("INSERT INTO point_wallets(employee_id,balance,updated_at) VALUES(?,0,?) ON CONFLICT(employee_id) DO NOTHING").run(attempt.employee_id, now);
  const balance = Number(db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(attempt.employee_id).balance);
  if (balance + difference < 0) throw Object.assign(new Error("Баланс сотрудника уже использован. Сначала урегулируйте недостающие баллы, затем повторите корректировку."), { status: 409 });
  const nextBalance = balance + difference;
  db.prepare("UPDATE point_wallets SET balance=?,updated_at=? WHERE employee_id=?").run(nextBalance, now, attempt.employee_id);
  const snapshot = parseObject(attempt.settings_snapshot_json);
  db.prepare(`INSERT INTO points_ledger(id,employee_id,delta,balance_after,event_type,source_event_id,rule_version,rule_snapshot_json,description,occurred_at,created_by)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id("point"), attempt.employee_id, difference, nextBalance, "learning.test.bonus_adjustment",
    `${attempt.id}:bonus-adjustment:${randomUUID()}`, attempt.version, JSON.stringify(snapshot), reason, now, auth.employee.id);
  return { difference, balance: nextBalance };
}

function assignmentRecord(db, assignmentId, employeeId) {
  return db.prepare(`SELECT la.*,cv.title,cv.description,cv.metadata_json,c.course_type,c.status AS course_status
    FROM learning_assignments la JOIN course_versions cv ON cv.course_id=la.course_id AND cv.version=la.course_version
    JOIN courses c ON c.id=la.course_id WHERE la.id=? AND la.employee_id=?`).get(assignmentId, employeeId);
}

function canTakeCellTest(db, assignment, employeeId) {
  if (!assignment.course_id.startsWith("cell-launch-library-")) return true;
  const pin = db.prepare(`SELECT cell_id,cell_version FROM learning_route_cell_steps
    WHERE course_id=? AND course_version=? AND step_number=1`).get(assignment.course_id,assignment.course_version);
  return Boolean(pin && visibleLibraryCellForTest(db,employeeId,pin.cell_id)?.version===pin.cell_version);
}

function assignmentAssessmentRows(db, assignmentId) {
  return db.prepare(`SELECT aa.assessment_id,aa.assessment_version,aa.ordinal,aa.required,a.course_id IS NULL AS independent,av.title,av.max_attempts,av.pass_score,av.counted_rule,av.bonus_points,av.bonus_condition
    FROM assignment_assessments aa JOIN assessment_versions av ON av.assessment_id=aa.assessment_id AND av.version=aa.assessment_version
    JOIN assessments a ON a.id=aa.assessment_id WHERE aa.assignment_id=? ORDER BY aa.ordinal,av.title`).all(assignmentId);
}

function assessmentPassed(db, assignmentId, employeeId, test) {
  const rows = db.prepare(`SELECT score_percent,status FROM assessment_attempts WHERE assignment_id=? AND employee_id=?
    AND assessment_id=? AND version=? AND counted=1 AND status<>'voided'`)
    .all(assignmentId, employeeId, test.assessment_id, test.assessment_version);
  if (test.counted_rule === "average") return rows.length > 0
    && rows.reduce((sum, row) => sum + Number(row.score_percent), 0) / rows.length >= Number(test.pass_score);
  return rows.some(row => row.status === "passed");
}

function stepsFor(db, courseId, version) {
  return db.prepare(`SELECT s.step_number,s.step_type,s.target_id,s.target_version,s.required,
    l.item_id AS library_item_id,l.item_version AS library_version,v.title AS library_title,v.kind AS library_kind,
    v.media_type AS library_media_type,cv.review_months AS cell_review_months,
    p.cell_id,p.cell_version,p.first_step,p.required AS cell_required,cv.title AS cell_title,c.archived_at AS cell_archived_at
    FROM learning_routes s LEFT JOIN library_route_steps l ON l.course_id=s.course_id
      AND l.course_version=s.course_version AND l.step_number=s.step_number
    LEFT JOIN library_versions v ON v.item_id=l.item_id AND v.version=l.item_version
    LEFT JOIN learning_route_cell_steps p ON p.course_id=s.course_id AND p.course_version=s.course_version AND p.step_number=s.step_number
    LEFT JOIN learning_cell_versions cv ON cv.cell_id=p.cell_id AND cv.version=p.cell_version
    LEFT JOIN learning_cells c ON c.id=p.cell_id
    WHERE s.course_id=? AND s.course_version=? ORDER BY s.step_number`).all(courseId, version);
}

function libraryPin(db, courseId, version, stepNumber, itemId, itemVersion) {
  db.prepare("INSERT INTO library_route_steps(course_id,course_version,step_number,item_id,item_version) VALUES(?,?,?,?,?)")
    .run(courseId, version, stepNumber, itemId, itemVersion);
}

function recalculateAssignment(db, assignmentId, employeeId, { award = true, correctionActor = null } = {}) {
  const assignment = db.prepare(`SELECT la.*,c.course_type FROM learning_assignments la JOIN courses c ON c.id=la.course_id
    WHERE la.id=? AND la.employee_id=?`).get(assignmentId, employeeId);
  if (!assignment || assignment.status === "cancelled") return null;
  const testRows = assignmentAssessmentRows(db, assignmentId);
  const testsDone = testRows.filter(test => test.required).every(test => assessmentPassed(db, assignmentId, employeeId, test));
  const routeRows = db.prepare(`SELECT step_number,step_type,target_id,required FROM learning_routes
    WHERE course_id=? AND course_version=? ORDER BY step_number`).all(assignment.course_id, assignment.course_version);
  const completedChildren = new Set(db.prepare(`SELECT source_event_id FROM learning_assignments
    WHERE parent_assignment_id=? AND status='completed'`).all(assignmentId).map(child => child.source_event_id));
  const childDone = step => completedChildren.has(`${assignmentId}:step:${step.step_number}`);
  const directMaterials = assignment.course_type === "route" ? [] : db.prepare(`SELECT id FROM course_materials
    WHERE course_id=? AND course_version=? AND scan_status='clean'`).all(assignment.course_id, assignment.course_version);
  const finishedMaterials = new Set(directMaterials.filter(material => Boolean(db.prepare(`SELECT 1 FROM learning_activity
    WHERE assignment_id=? AND employee_id=? AND material_id=? AND activity_type='complete' LIMIT 1`)
    .get(assignmentId, employeeId, material.id))).map(material=>material.id));
  const directMaterialsDone = finishedMaterials.size;
  const routesDone = routeRows.filter(step => step.required).every(step => {
    if (step.step_type === "assessment") {
      const linkedTest = testRows.find(test => test.assessment_id === step.target_id);
      return linkedTest ? assessmentPassed(db, assignmentId, employeeId, linkedTest) : false;
    }
    if (step.step_type === "material") return Boolean(db.prepare("SELECT 1 FROM learning_step_progress WHERE assignment_id=? AND step_number=?").get(assignmentId, step.step_number));
    if (step.step_type === "course") return childDone(step);
    return false;
  });
  const passedTests = testRows.filter(test => test.required && assessmentPassed(db, assignmentId, employeeId, test)).length;
  const finishedRouteSteps = new Set(routeRows.filter(step => step.required && step.step_type !== "assessment" && (step.step_type === "material"
    ? db.prepare("SELECT 1 FROM learning_step_progress WHERE assignment_id=? AND step_number=?").get(assignmentId, step.step_number)
    : childDone(step))).map(step=>step.step_number));
  const doneRouteSteps = finishedRouteSteps.size;
  const requiredCount = testRows.filter(test => test.required).length
    + routeRows.filter(step => step.required && step.step_type !== "assessment").length + directMaterials.length;
  const completed = testsDone && routesDone && directMaterialsDone === directMaterials.length;
  const partial = scormFractions(db,assignmentId);
  const materialProgress = directMaterials.reduce((sum,material) => sum + (finishedMaterials.has(material.id) ? 0 : partial.get(material.id) || 0),0);
  const routeProgress = routeRows.reduce((sum,step) => sum + (step.required && step.step_type==="material" && !finishedRouteSteps.has(step.step_number)
    ? partial.get(step.target_id) || 0 : 0),0);
  const progress = completed ? 100 : requiredCount
    ? Math.min(99, Math.round((passedTests + doneRouteSteps + directMaterialsDone + materialProgress + routeProgress) * 100 / requiredCount)) : 100;
  const now = isoNow();
  const completedAt = completed ? assignment.completed_at || now : null;
  db.prepare(`INSERT INTO learning_progress(id,assignment_id,employee_id,course_id,course_version,progress_percent,started_at,completed_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(assignment_id,employee_id) DO UPDATE SET progress_percent=excluded.progress_percent,
    started_at=COALESCE(learning_progress.started_at,excluded.started_at),completed_at=excluded.completed_at,updated_at=excluded.updated_at`)
    .run(id("progress"), assignmentId, employeeId, assignment.course_id, assignment.course_version,
      progress, null, completedAt, now);
  const status = completed ? "completed" : "in_progress";
  db.prepare("UPDATE learning_assignments SET status=?,completed_at=? WHERE id=?").run(status, completedAt, assignmentId);
  recordCertificateTransition(db, assignment, completed, correctionActor);
  if (assignment.parent_assignment_id && completed !== (assignment.status === "completed")) {
    // Recheck a route when a finished result changes or a previously confirmed child is completed again.
    const parent = db.prepare(`SELECT p.id,p.status,EXISTS (
      SELECT 1 FROM learning_step_progress s WHERE s.assignment_id=p.id
        AND p.id||':step:'||s.step_number=?
    ) AS confirmed FROM learning_assignments p
    JOIN learning_routes step ON step.course_id=p.course_id AND step.course_version=p.course_version
      AND step.required=1 AND p.id||':step:'||step.step_number=?
    WHERE p.id=?`).get(assignment.source_event_id, assignment.source_event_id, assignment.parent_assignment_id);
    if (parent?.status === "completed" || parent?.confirmed) {
      recalculateAssignment(db, parent.id, employeeId, { award, correctionActor });
    }
  }
  const mechanic = award && completed && assignment.status !== "completed" ? recordMotivationEvent(db, {
    eventType: "learning.course.completed", employeeId, sourceKey: assignment.id,
    context: { courseId: assignment.course_id, courseVersion: assignment.course_version }, date: now,
  }) : null;
  return { status, progress, mechanicPoints: mechanic && !mechanic.replay ? mechanic.points : 0 };
}

function unavailableRouteContent(db, employeeId, courseId, courseVersion, firstStep = null) {
  const cells = db.prepare(`SELECT v.org_unit_id,v.positions_json,c.archived_at
    FROM learning_route_cell_steps p JOIN learning_cells c ON c.id=p.cell_id
    JOIN learning_cell_versions v ON v.cell_id=p.cell_id AND v.version=p.cell_version
    WHERE p.course_id=? AND p.course_version=? AND p.step_number=p.first_step AND (? IS NULL OR p.first_step=?)`)
    .all(courseId, courseVersion, firstStep, firstStep);
  if (cells.length) {
    const position = db.prepare("SELECT position_title FROM employees WHERE id=?").get(employeeId)?.position_title;
    if (cells.some(cell => {
      if (cell.archived_at || cell.org_unit_id && !isInOrgScope(db, employeeId, cell.org_unit_id)) return true;
      return !matchesCellPosition(cell.positions_json,position);
    })) return true;
  }
  const items = db.prepare(`SELECT i.* FROM library_route_steps s JOIN library_items i ON i.id=s.item_id
    LEFT JOIN learning_route_cell_steps p USING (course_id,course_version,step_number)
    WHERE s.course_id=? AND s.course_version=? AND (? IS NULL OR p.first_step=?)`).all(courseId, courseVersion, firstStep, firstStep);
  return items.some(item => item.status !== "published" || !libraryAllowed(db, item, employeeId));
}

export function canStartLearning(db, employeeId, courseId, version) {
  if (archivedDependency(db, courseId, version) || unavailableRouteContent(db, employeeId, courseId, version)) return false;
  const children = db.prepare(`SELECT target_id,target_version FROM learning_routes
    WHERE course_id=? AND course_version=? AND step_type='course'`).all(courseId, version);
  // Routes can directly contain standalone courses, not another route.
  return children.every(child => courseVersionPublished(db, child.target_id, child.target_version) &&
    !archivedDependency(db, child.target_id, child.target_version) &&
    !unavailableRouteContent(db, employeeId, child.target_id, child.target_version));
}

export function createAssignmentTree(db, employeeId, courseId, courseVersion, triggerType, dueAt, assignedBy,
  parentId = null, sourceEventId = null, seen = new Set(), now = isoNow(), {selfStarted=false,freshAttempts=false} = {}) {
  const key = `${courseId}@${courseVersion}`;
  if (seen.has(key)) throw Object.assign(new Error("В маршрутах обнаружен цикл"), { status: 400 });
  seen.add(key);
  const assignmentId = id("assignment");
  if (db.prepare("SELECT status FROM courses WHERE id=?").get(courseId)?.status === "archived" || archivedDependency(db, courseId, courseVersion)) {
    throw Object.assign(new Error("Обучение или один из его шагов в архиве. Для нового назначения нужна действующая версия."), { status: 409 });
  }
  if (unavailableRouteContent(db, employeeId, courseId, courseVersion)) {
    throw Object.assign(new Error("В маршруте есть архивный материал или учебная ячейка, недоступная сотруднику по условиям назначения."), { status: 409 });
  }
  db.prepare(`INSERT INTO learning_assignments(id,parent_assignment_id,employee_id,course_id,course_version,trigger_type,
    assigned_at,due_at,assigned_by,source_event_id,status,self_started,fresh_attempts)
    VALUES(?,?,?,?,?,?,?,?,?,?,'assigned',?,?)`).run(assignmentId, parentId, employeeId, courseId, courseVersion, triggerType,
      now,dueAt,assignedBy,sourceEventId,Number(selfStarted),Number(freshAttempts));
  db.prepare(`INSERT INTO learning_progress(id,assignment_id,employee_id,course_id,course_version,progress_percent,updated_at)
    VALUES(?,?,?,?,?,0,?)`).run(id("progress"), assignmentId, employeeId, courseId, courseVersion, now);
  const assessments = collectAssessments(db, courseId, courseVersion);
  let ordinal = 0;
  for (const assessment of assessments.values()) {
    if (!assessmentIsPublished(db, assessment.assessment_id, assessment.assessment_version)) continue;
    db.prepare(`INSERT OR IGNORE INTO assignment_assessments(assignment_id,assessment_id,assessment_version,ordinal,required)
      VALUES(?,?,?,?,?)`).run(assignmentId, assessment.assessment_id, assessment.assessment_version, ++ordinal, assessment.required ? 1 : 0);
  }
  for (const step of db.prepare(`SELECT step_number,target_id,target_version FROM learning_routes
    WHERE course_id=? AND course_version=? AND step_type='course' ORDER BY step_number`).all(courseId, courseVersion)) {
    if (!courseVersionPublished(db, step.target_id, step.target_version)) continue;
    createAssignmentTree(db, employeeId, step.target_id, step.target_version, triggerType, dueAt, assignedBy,
      assignmentId, `${assignmentId}:step:${step.step_number}`, seen, now, {selfStarted,freshAttempts});
  }
  seen.delete(key);
  if (!parentId && !selfStarted) {
    const course = db.prepare("SELECT title FROM course_versions WHERE course_id=? AND version=?").get(courseId, courseVersion);
    publishPortalNotification(db, { employeeId, category: "learning", source: assignmentId,
      title: triggerType === "transfer" ? "Обновилось назначение на обучение" : "Вам назначено обучение",
      body: course.title, view: "learning", learningAssignmentId:assignmentId, now });
  }
  return assignmentId;
}

const assignmentTreeQuery = `WITH RECURSIVE tree(id) AS (
  SELECT id FROM learning_assignments WHERE id=?
  UNION SELECT a.id FROM learning_assignments a JOIN tree t ON a.parent_assignment_id=t.id
)`;

function transferPlan(db, actor, courseId, sourceVersion) {
  const target = publishedCourse(db, courseId);
  if (!target || target.course_type !== "route") throw Object.assign(new Error("Опубликованный маршрут не найден."), { status: 404 });
  if (!Number.isSafeInteger(sourceVersion) || sourceVersion < 1 || sourceVersion >= target.version ||
      !courseVersionPublished(db, courseId, sourceVersion)) {
    throw Object.assign(new Error("Выберите предыдущую опубликованную версию маршрута."), { status: 400 });
  }
  const assignments = db.prepare(`SELECT a.id,a.employee_id,a.status,a.due_at,a.self_started,e.full_name,e.employment_status,
    EXISTS(SELECT 1 FROM learning_weekly_blocks b WHERE b.assignment_id=a.id) AS weekly
    FROM learning_assignments a JOIN employees e ON e.id=a.employee_id
    WHERE a.course_id=? AND a.course_version=? AND a.parent_assignment_id IS NULL AND a.status<>'cancelled'
    ORDER BY e.full_name,a.id LIMIT 1001`).all(courseId, sourceVersion);
  if (assignments.length > 1000) {
    throw Object.assign(new Error("Версия содержит больше 1 000 назначений. Для неё нужен перенос по группам сотрудников."), { status: 409 });
  }
  const counts = new Map();
  for (const row of assignments) if (row.status !== "completed") counts.set(row.employee_id, (counts.get(row.employee_id) || 0) + 1);
  const activity = db.prepare(`${assignmentTreeQuery}
    SELECT 1 FROM tree t JOIN learning_assignments a ON a.id=t.id WHERE a.status NOT IN ('assigned','overdue')
    UNION ALL SELECT 1 FROM tree t JOIN learning_progress p ON p.assignment_id=t.id WHERE p.progress_percent>0 OR p.started_at IS NOT NULL
    UNION ALL SELECT 1 FROM tree t JOIN learning_activity l ON l.assignment_id=t.id
    UNION ALL SELECT 1 FROM tree t JOIN library_activity l ON l.assignment_id=t.id
    UNION ALL SELECT 1 FROM tree t JOIN learning_step_progress p ON p.assignment_id=t.id
    UNION ALL SELECT 1 FROM tree t JOIN assessment_sessions s ON s.assignment_id=t.id
    UNION ALL SELECT 1 FROM tree t JOIN assessment_attempts a ON a.assignment_id=t.id LIMIT 1`);
  const duplicate = db.prepare(`SELECT 1 FROM learning_assignments WHERE employee_id=? AND course_id=? AND course_version=?
    AND parent_assignment_id IS NULL AND status<>'cancelled' LIMIT 1`);
  const children = stepsFor(db, courseId, target.version).filter(step => step.step_type === "course");
  const rows = assignments.map(row => {
    let reason = null;
    if (row.weekly) reason = "weekly_pinned";
    else if (row.status === "completed") reason = "completed";
    else if (row.employment_status !== "active") reason = "inactive";
    else if (activity.get(row.id)) reason = "started";
    else if (duplicate.get(row.employee_id, courseId, target.version)) reason = "already_assigned";
    else if (counts.get(row.employee_id) > 1) reason = "duplicate_source";
    else if (unavailableRouteContent(db, row.employee_id, courseId, target.version) || children.some(step =>
      !courseVersionPublished(db, step.target_id, step.target_version) ||
      unavailableRouteContent(db, row.employee_id, step.target_id, step.target_version))) reason = "content_unavailable";
    return { id: row.id, employeeId: row.employee_id, name: row.full_name, status: row.status, dueAt: row.due_at,
      selfStarted:Boolean(row.self_started),reason };
  });
  const digest = createHash("sha256").update(JSON.stringify([actor, courseId, sourceVersion, target.version, rows])).digest("hex");
  return { sourceVersion, targetVersion: target.version, digest, rows, eligibleCount: rows.filter(row => !row.reason).length };
}

function applyTransfer(db, auth, courseId, sourceVersion, digest) {
  const employeeId = auth.employee.id;
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = db.prepare(`SELECT r.target_version,count(i.source_assignment_id) AS transferred
      FROM route_transfer_runs r JOIN route_transfer_items i ON i.transfer_id=r.id
      WHERE r.id=? AND r.actor_employee_id=? AND r.course_id=? AND r.source_version=? GROUP BY r.id`).get(digest, employeeId, courseId, sourceVersion);
    if (existing) {
      db.exec("COMMIT");
      return { transferred: existing.transferred, targetVersion: existing.target_version, replay: true };
    }
    const plan = transferPlan(db, employeeId, courseId, sourceVersion);
    if (plan.digest !== digest || !plan.eligibleCount) {
      throw Object.assign(new Error("Назначения или опубликованная версия изменились. Сформируйте новый предварительный просмотр."), { status: 409 });
    }
    db.prepare(`INSERT INTO route_transfer_runs(id,course_id,source_version,target_version,actor_employee_id,created_at)
      VALUES(?,?,?,?,?,?)`).run(digest, courseId, sourceVersion, plan.targetVersion, employeeId, isoNow());
    for (const row of plan.rows.filter(item => !item.reason)) {
      const targetAssignment = createAssignmentTree(db, row.employeeId, courseId, plan.targetVersion, "transfer", row.dueAt, employeeId,
        null, `route-transfer:${row.id}`,new Set(),isoNow(),{selfStarted:row.selfStarted});
      db.prepare(`${assignmentTreeQuery} UPDATE learning_assignments SET status='cancelled' WHERE id IN (SELECT id FROM tree)`).run(row.id);
      db.prepare("INSERT INTO route_transfer_items(source_assignment_id,target_assignment_id,transfer_id) VALUES(?,?,?)").run(row.id, targetAssignment, digest);
    }
    audit(db, auth, "learning.route.transferred", "course", courseId,
      { transferId: digest, sourceVersion, targetVersion: plan.targetVersion, count: plan.eligibleCount });
    db.exec("COMMIT");
    return { transferred: plan.eligibleCount, targetVersion: plan.targetVersion, replay: false };
  } catch (failure) { db.exec("ROLLBACK"); throw failure; }
}

export async function handleLearningRequest({ req, res, url, db, auth, portalMode, json, readJson, materialsDir, recheck = () => auth }) {
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/learning/")) return false;
  if (portalMode !== "staff-preview") { json(res, 410, { error: "Learning APIs are available only in staff-preview mode" }); return true; }
  if (!auth) { json(res, 401, { error: "Authentication required" }); return true; }
  if (/(?:^|\/)cell-(?:player|material)-[a-z0-9-]+(?:\/|$)/.test(pathname) ||
      /^\/api\/learning\/(?:courses|assessments|manage\/tests)\/cell-launch-/.test(pathname) ||
      url.searchParams.get("assignmentId")?.startsWith("cell-player-")) {
    json(res,404,{error:"Учебное назначение недоступно."}); return true;
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin) {
    let origin;
    try { origin = new URL(req.headers.origin); } catch { json(res, 403, { error: "Origin not allowed" }); return true; }
    const forwardedProto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim().toLowerCase();
    if (origin.host.toLowerCase() !== String(req.headers.host || "").toLowerCase() || origin.protocol !== `${forwardedProto}:`) {
      json(res, 403, { error: "Origin not allowed" }); return true;
    }
  }
  const employeeId = auth.employee.id;
  const libraryTest = /^\/api\/learning\/library-cells\/([A-Za-z0-9_-]{1,140})\/test$/.exec(pathname);
  if (libraryTest && req.method==="POST") {
    const input = await readJson(req,1024);
    if (recheck()?.employee.id!==employeeId) {
      json(res,401,{error:"Войдите в портал."});
      return true;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const cell = visibleLibraryCellForTest(db,employeeId,libraryTest[1]);
      if (!cell || cell.version!==input?.version) {
        db.exec("ROLLBACK");
        json(res,cell ? 409 : 404,{error:cell ? "Ячейка обновилась. Откройте её заново." : "Тест ячейки недоступен."});
        return true;
      }
      const result = startLibraryCellTest(db,cell,employeeId,isoNow(),createAssignmentTree);
      db.exec("COMMIT");
      json(res,result.created ? 201 : 200,result);
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    return true;
  }
  if (pathname==="/api/learning/self-study" || pathname.startsWith("/api/learning/self-study/")) {
    await handleSelfStudy({db,req,res,url,json,readJson,recheck,employeeId,canStartLearning,createAssignmentTree});
    return true;
  }
  if (pathname==="/api/learning/profile" && req.method==="GET") {
    json(res,200,personalLearningProfile(db,employeeId,isoNow()));
    return true;
  }
  if (pathname === "/api/learning/knowledge" && req.method === "GET") {
    json(res, 200, employeeKnowledge(db, employeeId));
    return true;
  }
  if (pathname==="/api/learning/coverage" && req.method==="GET") {
    json(res,200,employeeLearningCoverage(db,employeeId,isoNow(),{details:true}));
    return true;
  }
  if (pathname==="/api/learning/index-history" && req.method==="GET") {
    json(res,200,{snapshots:employeeLearningIndexHistory(db,employeeId)});
    return true;
  }
  const visibility = pathname.match(/^\/api\/learning\/(courses|assessments)\/([A-Za-z0-9_-]{1,140})(\/restore)?$/);
  if (visibility && (req.method === "DELETE" && !visibility[3] || req.method === "POST" && visibility[3])) {
    const permission = visibility[1] === "courses" ? "courses.manage" : "tests.manage";
    if (!hasPermission(auth.employee, permission, { global: true })) { json(res, 403, { error: "Недостаточно прав для изменения статуса." }); return true; }
    json(res, 200, changeContentVisibility(db, auth, visibility[1] === "courses" ? "course" : "assessment", visibility[2], req.method === "DELETE"));
    return true;
  }

  if (pathname.startsWith("/api/learning/manage/bank")) {
    if (!hasPermission(auth.employee, "tests.manage", { global: true })) { json(res, 403, { error: "Недостаточно прав для управления тестами." }); return true; }
    const base = "/api/learning/manage/bank";
    const questionMatch = pathname.match(/^\/api\/learning\/manage\/bank\/([^/]+)$/);
    if (pathname === base && req.method === "GET") {
      const search = String(url.searchParams.get("q") || "").slice(0, 150).trim().toLocaleLowerCase("ru");
      const offset = Math.min(100000, Math.max(0, Number.parseInt(url.searchParams.get("offset"), 10) || 0));
      const rows = db.prepare(`SELECT v.question_id AS id,v.version,v.prompt,v.topic,v.question_type AS questionType
        FROM learning_current_bank_versions v
        ORDER BY v.created_at DESC,v.question_id`).all();
      const matches = search ? rows.filter(row => `${row.prompt} ${row.topic}`.toLocaleLowerCase("ru").includes(search)) : rows;
      json(res, 200, { questions: matches.slice(offset, offset + 30), total: matches.length, offset });
      return true;
    }
    if (questionMatch && req.method === "GET") {
      const versions = db.prepare(`SELECT v.question_id AS id,v.version,v.prompt,v.topic,v.question_type AS questionType,v.points,v.required,v.answer_key_json,v.created_at
        FROM bank_question_versions v JOIN bank_questions b ON b.id=v.question_id WHERE v.question_id=?
        AND (b.workspace_cell_id IS NULL OR EXISTS (
          SELECT 1 FROM learning_current_bank_versions current WHERE current.question_id=v.question_id AND current.version=v.version
        )) ORDER BY v.version DESC`).all(questionMatch[1]).map(({ answer_key_json, ...entry }) =>
        ({ ...entry, ...parseObject(answer_key_json) }));
      json(res, versions.length ? 200 : 404, versions.length ? { versions } : { error: "Вопрос не найден." });
      return true;
    }
    if ((pathname === base && req.method === "POST") || (questionMatch && req.method === "PUT")) {
      const body = await readJson(req, 16 * 1024);
      const [question] = validateQuestions([body]);
      const questionId = questionMatch?.[1] || id("bank");
      db.exec("BEGIN IMMEDIATE");
      try {
        const latest = db.prepare("SELECT MAX(version) AS version FROM bank_question_versions WHERE question_id=?").get(questionId).version;
        if (db.prepare("SELECT 1 FROM bank_questions WHERE id=? AND workspace_cell_id IS NOT NULL").get(questionId)) {
          throw Object.assign(new Error("Отредактируйте вопрос в обучающей ячейке."), { status:409 });
        }
        if (questionMatch && !latest) throw Object.assign(new Error("Вопрос не найден."), { status: 404 });
        if (questionMatch && latest !== body.baseVersion) {
          throw Object.assign(new Error("Вопрос уже изменился. Откройте актуальную версию перед сохранением."), { status: 409 });
        }
        const version = (latest || 0) + 1;
        storeQuestionVersion(db, auth.employee, question, String(body.topic || "").trim().slice(0, 100), questionId, version);
        audit(db, auth, "learning.bank.version_created", "bank_question", questionId, { version });
        db.exec("COMMIT");
        json(res, 201, { id: questionId, version });
      } catch (failure) { db.exec("ROLLBACK"); throw failure; }
      return true;
    }
    json(res, 404, { error: "Операция банка вопросов не найдена." });
    return true;
  }

  if (pathname === "/api/learning/manage/tests" && ["GET", "POST"].includes(req.method)) {
    if (!hasPermission(auth.employee, "tests.manage", { global: true })) { json(res, 403, { error: "Недостаточно прав для управления тестами." }); return true; }
    if (req.method === "GET") {
      const status = url.searchParams.get("status") === "archived" ? "archived" : "active";
      const all = url.searchParams.get("scope") === "all";
      const tests = db.prepare(`SELECT a.id,a.status,a.current_version,av.title,av.version,av.published_at,a.course_id,cv.title AS course_title,
        av.max_attempts,av.pass_score,av.counted_rule,av.bonus_points,av.bonus_condition
        FROM assessments a JOIN assessment_versions av ON av.assessment_id=a.id
        AND av.version=(SELECT MAX(v.version) FROM assessment_versions v WHERE v.assessment_id=a.id)
        LEFT JOIN courses c ON a.course_id=c.id LEFT JOIN course_versions cv ON cv.course_id=c.id AND cv.version=c.current_version
        WHERE a.id NOT GLOB 'cell-launch-*' AND (?=1 OR a.course_id IS NULL) AND (CASE WHEN ?='archived' THEN a.status='archived' ELSE a.status<>'archived' END)
        ORDER BY a.updated_at DESC,a.id`).all(Number(all), status);
      json(res, 200, { tests });
      return true;
    }
    const body = await readJson(req, 128 * 1024);
    if (!Array.isArray(body?.questionRefs)) { json(res, 400, { error: "Выберите вопросы из банка." }); return true; }
    const testId = id("assessment");
    const now = isoNow();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`INSERT INTO assessments(id,course_id,status,created_by,created_at,updated_at)
        VALUES(?,NULL,'draft',?,?,?)`).run(testId, employeeId, now, now);
      const settings = createAssessmentVersion(db, auth, testId, 1, body);
      audit(db, auth, "learning.assessment.created", "assessment", testId, { version: 1, title: settings.title });
      db.exec("COMMIT");
      json(res, 201, { id: testId, version: 1 });
    } catch (failure) { db.exec("ROLLBACK"); throw failure; }
    return true;
  }

  const manageTest = pathname.match(/^\/api\/learning\/manage\/tests\/([A-Za-z0-9_-]{1,140})$/);
  if (manageTest && req.method === "GET") {
    if (!hasPermission(auth.employee, "tests.manage", { global: true })) { json(res, 403, { error: "Требуется роль менеджера обучения." }); return true; }
    const versions = db.prepare(`SELECT av.version,av.title,av.published_at,av.max_attempts,av.pass_score,av.counted_rule,av.bonus_points,av.bonus_condition
      FROM assessment_versions av JOIN assessments a ON a.id=av.assessment_id WHERE a.id=? AND a.course_id IS NULL ORDER BY av.version DESC`).all(manageTest[1]);
    if (!versions.length) { json(res, 404, { error: "Самостоятельный тест не найден." }); return true; }
    const latest = versions[0];
    const questions = db.prepare(`SELECT b.question_id AS id,b.question_version AS version,q.prompt FROM assessment_questions q
      JOIN assessment_bank_questions b ON b.snapshot_id=q.id WHERE q.assessment_id=? AND q.version=? ORDER BY q.ordinal`).all(manageTest[1], latest.version);
    json(res, 200, { latest, versions, questions });
    return true;
  }

  if (pathname === "/api/learning/catalog" && req.method === "GET") {
    const rows = db.prepare(`SELECT c.id,c.code,c.course_type,cv.version AS current_version,cv.title,cv.description,cv.metadata_json,cv.published_at
      FROM courses c JOIN course_versions cv ON cv.course_id=c.id
      AND cv.version=(SELECT MAX(v.version) FROM course_versions v WHERE v.course_id=c.id AND v.published_at IS NOT NULL)
      WHERE c.status<>'archived' AND c.id NOT GLOB 'cell-launch-*' ORDER BY cv.title`).all();
    json(res, 200, { courses: rows.map(row => ({ ...row, metadata: parseObject(row.metadata_json) })) });
    return true;
  }

  if (pathname === "/api/learning/people" && req.method === "GET") {
    const scope = employeeScopeArguments(permissionScope(auth.employee.roles, "learning.assign"));
    if (!scope) {
      json(res, 403, { error: "Недостаточно прав для просмотра списка сотрудников" }); return true;
    }
    const rows = db.prepare(`${visibleEmployeesCte}
      SELECT id,employee_number,full_name,position_title,org_unit_id FROM visible_employees
      WHERE employment_status='active' ORDER BY full_name,id LIMIT 5000`).all(...scope);
    json(res, 200, { employees: rows });
    return true;
  }

  if (pathname === "/api/learning/manage/courses" && req.method === "GET") {
    if (!courseManager(auth)) { json(res, 403, { error: "Training manager role required" }); return true; }
    const rows = db.prepare(`SELECT c.id,c.code,c.course_type,c.current_version,c.status,cv.title,cv.description,cv.published_at,
      (SELECT MAX(v.version) FROM course_versions v WHERE v.course_id=c.id AND v.published_at IS NOT NULL) AS published_version,
      (SELECT v.title FROM course_versions v WHERE v.course_id=c.id AND v.published_at IS NOT NULL ORDER BY v.version DESC LIMIT 1) AS published_title
      FROM courses c JOIN course_versions cv ON cv.course_id=c.id AND cv.version=c.current_version
      WHERE c.id NOT GLOB 'cell-player-*' AND c.id NOT GLOB 'cell-launch-*' ORDER BY c.updated_at DESC`).all();
    json(res, 200, { courses: rows, automaticMalwareScan });
    return true;
  }

  if (pathname === "/api/learning/manage/catalog" && req.method === "GET") {
    if (!courseManager(auth) && !["tests.manage", "results.read"].some(permission => hasPermission(auth.employee, permission))) {
      json(res, 403, { error: "Недостаточно прав для просмотра каталога." }); return true;
    }
    const courses = db.prepare(`SELECT c.id,c.course_type,cv.version,cv.title
      FROM courses c JOIN course_versions cv ON cv.course_id=c.id
      AND cv.version=(SELECT MAX(v.version) FROM course_versions v WHERE v.course_id=c.id AND v.published_at IS NOT NULL)
      WHERE c.status<>'archived' AND c.course_type<>'route' ORDER BY cv.title`).all();
    const assessments = db.prepare(`SELECT a.id,a.current_version AS version,av.title,cv.title AS course_title
      FROM assessments a JOIN assessment_versions av ON av.assessment_id=a.id AND av.version=a.current_version
      LEFT JOIN courses c ON c.id=a.course_id LEFT JOIN course_versions cv ON cv.course_id=c.id AND cv.version=c.current_version
      WHERE a.status='published' AND av.published_at IS NOT NULL AND a.id NOT GLOB 'cell-launch-*' ORDER BY av.title`).all();
    const archivedAssessments = db.prepare(`SELECT a.id,av.title,cv.title AS course_title FROM assessments a
      JOIN assessment_versions av ON av.assessment_id=a.id AND av.version=a.current_version
      LEFT JOIN courses c ON c.id=a.course_id LEFT JOIN course_versions cv ON cv.course_id=c.id AND cv.version=c.current_version
      WHERE a.status='archived' AND av.published_at IS NOT NULL ORDER BY av.title`).all();
    const library = db.prepare("SELECT id,title,current_version AS version FROM library_items WHERE status='published' AND workspace_only=0 ORDER BY title").all();
    const cells = courseManager(auth) ? db.prepare(`SELECT c.id,v.version,v.title FROM learning_cells c
      JOIN learning_cell_versions v ON v.cell_id=c.id AND v.version=c.current_version
      WHERE c.archived_at IS NULL AND v.published_at IS NOT NULL ORDER BY v.title,c.id`).all() : [];
    json(res, 200, { courses, assessments, archivedAssessments, library, cells });
    return true;
  }

  if (pathname === "/api/learning/manage/attempts" && req.method === "GET") {
    const scope = employeeScopeArguments(permissionScope(auth.employee.roles, "results.read"));
    if (!scope) {
      json(res, 403, { error: "Недостаточно прав для просмотра результатов" }); return true;
    }
    const from = url.searchParams.get("from") || "";
    const to = url.searchParams.get("to") || "";
    if ((from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) || (to && !/^\d{4}-\d{2}-\d{2}$/.test(to)) || (from && to && from > to)) {
      json(res, 400, { error: "Проверьте период выгрузки" }); return true;
    }
    const assessmentId = url.searchParams.get("assessmentId") || "";
    if (assessmentId && !/^[A-Za-z0-9_-]{1,140}$/.test(assessmentId)) { json(res, 400, { error: "Некорректный идентификатор теста" }); return true; }
    const clauses = ["a.submitted_at IS NOT NULL"];
    const params = [...scope];
    if (from) { clauses.push("a.submitted_at>=?"); params.push(`${from}T00:00:00.000Z`); }
    if (to) { clauses.push("a.submitted_at<=?"); params.push(`${to}T23:59:59.999Z`); }
    if (assessmentId) { clauses.push("a.assessment_id=?"); params.push(assessmentId); }
    const limit = Math.max(1, Math.min(5000, Number(url.searchParams.get("limit") || 1000)));
    const offset = Number(url.searchParams.get("offset") || 0);
    if (!Number.isInteger(limit) || !Number.isInteger(offset) || offset < 0 || offset > 100000) {
      json(res, 400, { error: "Некорректная позиция или размер страницы" }); return true;
    }
    const rows = db.prepare(`${visibleEmployeesCte}
      SELECT a.id,a.assessment_id,a.version,a.employee_id,a.assignment_id,a.attempt_number,a.score_percent,
      a.earned_points,a.bonus_points_awarded,a.status,a.counted,a.duration_seconds,a.started_at,a.submitted_at,a.corrected_by,
      a.correction_reason,a.corrected_at,e.full_name,e.position_title,e.org_unit_id,av.title AS assessment_title,
      c.id AS course_id,cv.title AS course_title
      FROM assessment_attempts a JOIN visible_employees e ON e.id=a.employee_id
      JOIN assessment_versions av ON av.assessment_id=a.assessment_id AND av.version=a.version
      JOIN assessments adef ON adef.id=a.assessment_id
      LEFT JOIN learning_assignments assigned ON assigned.id=a.assignment_id
      LEFT JOIN courses c ON c.id=COALESCE(assigned.course_id,adef.course_id)
      LEFT JOIN course_versions cv ON cv.course_id=c.id AND cv.version=COALESCE(assigned.course_version,c.current_version)
      WHERE ${clauses.join(" AND ")} ORDER BY a.submitted_at DESC,a.id LIMIT ? OFFSET ?`).all(...params, limit, offset);
    json(res, 200, { attempts: rows, limit, offset, nextOffset: offset + rows.length, truncated: rows.length >= limit });
    return true;
  }

  const routeEditor = pathname.match(/^\/api\/learning\/manage\/courses\/([A-Za-z0-9_-]{1,140})\/route$/);
  const transfer = pathname.match(/^\/api\/learning\/manage\/courses\/([A-Za-z0-9_-]{1,140})\/route-transfer(?:\/(preview|apply))?$/);
  if (transfer) {
    if (!courseManager(auth)) { json(res, 403, { error: "Требуется роль менеджера обучения." }); return true; }
    const [, courseId, action] = transfer;
    if (!action && req.method === "GET") {
      const target = publishedCourse(db, courseId);
      if (!target || target.course_type !== "route") { json(res, 404, { error: "Опубликованный маршрут не найден." }); return true; }
      const sources = db.prepare(`SELECT v.version,v.title,count(a.id) AS count
        FROM course_versions v LEFT JOIN learning_assignments a ON a.course_id=v.course_id AND a.course_version=v.version
          AND a.parent_assignment_id IS NULL AND a.status<>'cancelled'
        WHERE v.course_id=? AND v.version<? AND v.published_at IS NOT NULL GROUP BY v.version,v.title ORDER BY v.version DESC`)
        .all(courseId, target.version);
      json(res, 200, { targetVersion: target.version, sources }); return true;
    }
    if (req.method === "POST" && action) {
      const body = await readJson(req, 4096);
      if (!Number.isSafeInteger(body?.sourceVersion)) { json(res, 400, { error: "Выберите версию для переноса." }); return true; }
      if (action === "preview") {
        json(res, 200, transferPlan(db, employeeId, courseId, body.sourceVersion));
      } else {
        if (typeof body.digest !== "string" || !/^[a-f0-9]{64}$/.test(body.digest)) {
          json(res, 400, { error: "Сначала сформируйте предварительный просмотр." }); return true;
        }
        json(res, 200, applyTransfer(db, auth, courseId, body.sourceVersion, body.digest));
      }
      return true;
    }
    json(res, 405, { error: "Действие не поддерживается." }); return true;
  }
  if (routeEditor && req.method === "GET") {
    if (!courseManager(auth)) { json(res, 403, { error: "Training manager role required" }); return true; }
    const {metadata_json:metadata,...course} = db.prepare(`SELECT c.id,c.code,c.course_type,c.current_version,c.status,cv.title,cv.description,cv.published_at,cv.metadata_json
      FROM courses c JOIN course_versions cv ON cv.course_id=c.id AND cv.version=c.current_version WHERE c.id=?`).get(routeEditor[1]) || {};
    if (!course.id) { json(res, 404, { error: "Course not found" }); return true; }
    if (course.course_type !== "route") { json(res, 409, { error: "Курс не является учебным маршрутом" }); return true; }
    const steps = stepsFor(db, course.id, course.current_version).filter(step => !step.cell_id || step.first_step === step.step_number).map(step => {
      if (step.cell_id) return { step_number:step.step_number, step_type:"cell", target_id:step.cell_id,
        target_version:step.cell_version, required:step.cell_required, title:step.cell_title };
      if (step.library_item_id) return { ...step, step_type: "library", title: step.library_title };
      let target;
      if (step.step_type === "course") target = db.prepare("SELECT title FROM course_versions WHERE course_id=? AND version=?").get(step.target_id, step.target_version);
      else if (step.step_type === "assessment") target = db.prepare("SELECT title FROM assessment_versions WHERE assessment_id=? AND version=?").get(step.target_id, step.target_version);
      else target = db.prepare("SELECT name AS title FROM course_materials WHERE id=? AND course_id=? AND course_version=?").get(step.target_id, course.id, course.current_version);
      return { ...step, title: target?.title || "Сохранённый шаг" };
    });
    json(res, 200, { course:{...course,selfStudy:parseObject(metadata).selfStudy===true}, steps });
    return true;
  }

  const editor = pathname.match(/^\/api\/learning\/manage\/courses\/([A-Za-z0-9_-]{1,140})\/editor(?:\/(metadata|tests|materials\/([A-Za-z0-9_-]{1,140})))?$/);
  if (editor && ((!editor[2] && req.method === "GET") || (["metadata","tests"].includes(editor[2]) && req.method === "PUT") ||
      (editor[3] && req.method === "DELETE"))) {
    if (!courseManager(auth)) throw draftFailure(403,"Нужны права управления обучением.");
    const [,courseId,section,materialId] = editor;
    if (!section) {
      const snapshot = courseDraftSnapshot(db,courseId);
      if (snapshot.course.type !== "standalone") throw draftFailure(409,"Учебный маршрут редактируется в разделе «Учебные маршруты».");
      json(res,200,{...snapshot,availableTests:selectableCourseTests(db),automaticMalwareScan});
      return true;
    }
    const body = await readJson(req,64*1024);
    const actor = recheck();
    if (!courseManager(actor) || actor.employee.id !== employeeId) throw draftFailure(403,"Доступ к редактору курса изменился.");
    let removed;
    db.exec("BEGIN IMMEDIATE");
    try {
      const snapshot = requireDraftRevision(db,courseId,body?.revision);
      const {version} = snapshot.course;
      if (section === "metadata") {
        const title = typeof body.title === "string" ? body.title.trim() : "";
        const description = typeof body.description === "string" ? body.description.trim() : "";
        if (!title || title.length > 160 || description.length > 5000) throw draftFailure(400,"Проверьте название и описание курса.");
        if (title !== snapshot.course.title || description !== snapshot.course.description) {
          db.prepare("UPDATE course_versions SET title=?,description=? WHERE course_id=? AND version=?")
            .run(title,description || null,courseId,version);
          db.prepare("UPDATE courses SET updated_at=? WHERE id=?").run(isoNow(),courseId);
          audit(db,actor,"learning.course.draft_updated","course",courseId,{version,title,description});
        }
      } else if (section === "tests") {
        replaceDraftTests(db,snapshot,body.tests);
        audit(db,actor,"learning.course.draft_tests_updated","course",courseId,{version,tests:body.tests});
      } else {
        removed = db.prepare("SELECT id,name,storage_key FROM course_materials WHERE id=? AND course_id=? AND course_version=?")
          .get(materialId,courseId,version);
        if (!removed) throw draftFailure(404,"Материал отсутствует в черновике.");
        const referenced = db.prepare(`SELECT 1 WHERE EXISTS (
          SELECT 1 FROM library_versions WHERE legacy_material_id=? OR storage_key=?
        ) OR EXISTS (
          SELECT 1 FROM learning_routes WHERE step_type='material' AND target_id=?
        ) OR EXISTS (
          SELECT 1 FROM learning_activity WHERE material_id=?
        ) OR EXISTS (
          SELECT 1 FROM material_study_views WHERE material_id=?
        )`).get(materialId,removed.storage_key,materialId,materialId,materialId);
        if (referenced) throw draftFailure(409,"Материал связан с библиотекой, маршрутом или историей изучения.");
        db.prepare("DELETE FROM course_materials WHERE id=?").run(materialId);
        audit(db,actor,"learning.course.draft_material_removed","course",courseId,{version,materialId,name:removed.name});
      }
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    if (removed && /^[a-z0-9_-]+$/i.test(removed.storage_key)) {
      try { fs.rmSync(path.join(materialsDir,removed.storage_key),{force:true}); }
      catch { console.error(`Course draft material ${removed.id} could not be removed from storage.`); }
    }
    json(res,200,courseDraftSnapshot(db,courseId));
    return true;
  }

  const materialUpload = pathname.match(/^\/api\/learning\/courses\/([A-Za-z0-9_-]{1,140})\/materials$/);
  if (materialUpload && req.method === "POST") {
    if (!courseManager(auth)) { json(res, 403, { error: "Training manager role required" }); return true; }
    const course = db.prepare("SELECT * FROM courses WHERE id=?").get(materialUpload[1]);
    const version = course && db.prepare("SELECT published_at FROM course_versions WHERE course_id=? AND version=?").get(course.id, course.current_version);
    if (!course || course.status !== "draft" || version?.published_at) { json(res, 409, { error: "Файлы можно добавить только в черновую версию курса" }); return true; }
    const expectedVersion = url.searchParams.get("version");
    if (expectedVersion !== null && expectedVersion !== String(course.current_version)) throw draftFailure(409,"Версия черновика изменилась. Обновите редактор.");
    const { name, extension, mediaType } = safeMaterialName(url.searchParams.get("name"));
    const isScorm = url.searchParams.get("kind") === "scorm";
    if (isScorm && extension !== "zip") throw draftFailure(415,"Для SCORM выберите ZIP-пакет.");
    const declaredSize = Number(req.headers["content-length"] || 0);
    if (declaredSize > MAX_MATERIAL_BYTES) { json(res, 413, { error: "Размер файла превышает 250 МБ" }); return true; }
    const materialId = id("material");
    const storageKey = randomUUID();
    const finalPath = path.join(materialsDir, storageKey);
    const tempPath = `${finalPath}.${process.pid}.upload`;
    const hasher = createHash("sha256");
    let size = 0;
    let head = Buffer.alloc(0);
    const limiter = new Transform({ transform(chunk, _encoding, callback) {
      size += chunk.length;
      if (size > MAX_MATERIAL_BYTES) { callback(Object.assign(new Error("Размер файла превышает 250 МБ"), { status: 413 })); return; }
      if (head.length < 32) head = Buffer.concat([head, chunk.subarray(0, 32 - head.length)]);
      hasher.update(chunk);
      callback(null, chunk);
    } });
    let scanStatus = "pending";
    try {
      await pipeline(req, limiter, fs.createWriteStream(tempPath, { flags: "wx", mode: 0o640 }));
      if (!size || !validMaterialHeader(extension, head)) throw Object.assign(new Error("Содержимое файла не соответствует его расширению"), { status: 415 });
      if (await scanUpload(tempPath)) scanStatus = "clean";
      const pkg = isScorm ? inspectScormPackage(tempPath) : null;
      const currentActor = recheck();
      if (!courseManager(currentActor) || currentActor.employee.id !== employeeId) {
        throw Object.assign(new Error("Доступ к загрузке материала изменился."),{status:403});
      }
      const now = isoNow();
      db.exec("BEGIN IMMEDIATE");
      try {
        const draft = db.prepare(`SELECT 1 FROM courses c JOIN course_versions v ON v.course_id=c.id AND v.version=c.current_version
          WHERE c.id=? AND c.current_version=? AND c.status='draft' AND v.published_at IS NULL`).get(course.id, course.current_version);
        if (!draft) throw Object.assign(new Error("Черновик изменился за время загрузки. Откройте его и выберите файл снова."), { status: 409 });
        fs.renameSync(tempPath, finalPath);
        db.prepare(`INSERT INTO course_materials(id,course_id,course_version,name,media_type,storage_key,size_bytes,checksum_sha256,scan_status,created_by,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(materialId, course.id, course.current_version, name, mediaType, storageKey, size, hasher.digest("hex"), scanStatus, employeeId, now);
        if (pkg) storeScormPackage(db,materialId,pkg);
        audit(db, currentActor, "learning.material.uploaded", "course_material", materialId, { courseId: course.id, version: course.current_version, name, size, scanStatus,
          scanner: automaticMalwareScan ? "clamav" : undefined });
        db.exec("COMMIT");
      } catch (failure) { db.exec("ROLLBACK"); throw failure; }
    } catch (error) {
      try { fs.rmSync(tempPath, { force: true }); } catch {}
      try { fs.rmSync(finalPath, { force: true }); } catch {}
      throw error;
    }
    json(res, 201, { id: materialId, courseId: course.id, courseVersion: course.current_version, name, mediaType, sizeBytes: size, scanStatus });
    return true;
  }

  const scormImport = pathname.match(/^\/api\/learning\/manage\/courses\/([A-Za-z0-9_-]{1,140})\/materials\/([A-Za-z0-9_-]{1,140})\/scorm$/);
  if (scormImport && req.method === "POST") {
    if (!courseManager(auth)) throw draftFailure(403,"Требуются права редактирования курса.");
    const { revision } = await readJson(req,8192);
    const actor = recheck();
    if (!courseManager(actor) || actor.employee.id !== employeeId) throw draftFailure(403,"Доступ к изменению курса отозван.");
    const snapshot = requireDraftRevision(db,scormImport[1],revision);
    const file = db.prepare("SELECT * FROM course_materials WHERE id=? AND course_id=? AND course_version=? AND media_type='application/zip'")
      .get(scormImport[2],snapshot.course.id,snapshot.course.version);
    if (!file) throw draftFailure(404,"ZIP-файл в черновике не найден.");
    const pkg = inspectScormPackage(path.join(materialsDir,file.storage_key));
    db.exec("BEGIN IMMEDIATE");
    try {
      storeScormPackage(db,file.id,pkg);
      audit(db,actor,"learning.scorm.imported","course_material",file.id,{standard:pkg.standard,scos:pkg.scos.length});
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    json(res,200,{standard:pkg.standard});
    return true;
  }

  const manageMaterials = pathname.match(/^\/api\/learning\/manage\/courses\/([A-Za-z0-9_-]{1,140})\/materials$/);
  if (manageMaterials && req.method === "GET") {
    if (!courseManager(auth)) { json(res, 403, { error: "Training manager role required" }); return true; }
    const course = db.prepare("SELECT current_version FROM courses WHERE id=?").get(manageMaterials[1]);
    if (!course) { json(res, 404, { error: "Course not found" }); return true; }
    const materials = db.prepare(`SELECT id,name,media_type,size_bytes,checksum_sha256,scan_status,created_at
      FROM course_materials WHERE course_id=? AND course_version=? ORDER BY created_at DESC`).all(manageMaterials[1], course.current_version);
    json(res, 200, { materials });
    return true;
  }

  const materialApproval = pathname.match(/^\/api\/learning\/materials\/([A-Za-z0-9_-]{1,140})\/approve$/);
  if (materialApproval && req.method === "POST") {
    if (!courseManager(auth)) { json(res, 403, { error: "Training manager role required" }); return true; }
    const body = await readJson(req, 16 * 1024);
    const reason = automaticMalwareScan ? "Файл проверен ClamAV" : String(body?.reason || "").trim();
    if (!automaticMalwareScan && (reason.length < 10 || reason.length > 1000)) { json(res, 400, { error: "Укажите, где и когда файл проверен утверждённой антивирусной системой" }); return true; }
    const material = db.prepare("SELECT * FROM course_materials WHERE id=?").get(materialApproval[1]);
    if (!material) { json(res, 404, { error: "Material not found" }); return true; }
    if (material.scan_status !== "pending") { json(res, 409, { error: "Этот материал уже обработан" }); return true; }
    if (automaticMalwareScan) await scanUpload(path.join(materialsDir,material.storage_key));
    const actor = recheck();
    if (!courseManager(actor) || actor.employee.id !== employeeId) { json(res,403,{error:"Доступ к проверке материала изменился."}); return true; }
    db.exec("BEGIN IMMEDIATE");
    try {
      const changed = db.prepare("UPDATE course_materials SET scan_status='clean' WHERE id=? AND scan_status='pending'").run(material.id);
      if (!changed.changes) throw Object.assign(new Error("Этот материал уже обработан"),{status:409});
      audit(db, actor, "learning.material.approved", "course_material", material.id, { scanStatus: "clean", checksum: material.checksum_sha256,
        scanner: automaticMalwareScan ? "clamav" : "manual" }, reason);
      db.exec("COMMIT");
    } catch (failure) { db.exec("ROLLBACK"); throw failure; }
    json(res, 200, { approved: true, id: material.id, scanStatus: "clean" });
    return true;
  }

  const materialRead = pathname.match(/^\/api\/learning\/materials\/([A-Za-z0-9_-]{1,140})$/);
  if (materialRead && ["GET","HEAD"].includes(req.method)) {
    const material = db.prepare("SELECT * FROM course_materials WHERE id=?").get(materialRead[1]);
    if (!material || material.scan_status !== "clean") { json(res, material ? 409 : 404, { error: material ? "Материал ожидает антивирусной проверки" : "Material not found" }); return true; }
    const assignmentId = String(url.searchParams.get("assignmentId") || "");
    const assignment = assignmentId ? assignmentRecord(db, assignmentId, employeeId) : null;
    if (assignment && (assignment.course_id !== material.course_id || assignment.course_version !== material.course_version)) {
      json(res, 403, { error: "Материал не входит в это назначение" }); return true;
    }
    if (assignment?.status === "cancelled" || (!courseManager(auth) && !assignment)) {
      json(res, 403, { error: "Для просмотра материала нужно действующее назначение." }); return true;
    }
    const viewId = url.searchParams.get("viewId");
    const context = assignment && {employeeId,assignmentId:assignment.id,materialId:material.id};
    if (viewId !== null && (!context || !isStudyView(db,viewId,context))) {
      json(res, 404, { error: "Сеанс просмотра не найден." }); return true;
    }
    const filePath = path.join(materialsDir, material.storage_key);
    let stat;
    try { stat = fs.statSync(filePath); } catch { json(res, 404, { error: "Material file not found" }); return true; }
    if (context && viewId === null && req.method === "GET" && !req.headers.range) recordMaterialOpen(db,{...context,now:isoNow()});
    serveLearningFile(req,res,{file:filePath,size:stat.size},{file_name:material.name,media_type:material.media_type});
    return true;
  }

  if (pathname === "/api/learning/assignments" && req.method === "GET") {
    const rows = db.prepare(`SELECT la.id,la.course_id,la.course_version,la.trigger_type,la.assigned_at,la.due_at,la.status,la.completed_at,la.self_started,
      c.course_type,cv.title,cv.description,lp.progress_percent,lp.started_at AS learning_started_at,
      la.course_id GLOB 'cell-launch-urgent-*' AS urgent
      FROM learning_assignments la JOIN course_versions cv ON cv.course_id=la.course_id AND cv.version=la.course_version
      JOIN courses c ON c.id=la.course_id
      LEFT JOIN learning_progress lp ON lp.assignment_id=la.id AND lp.employee_id=la.employee_id
      WHERE la.employee_id=? AND la.parent_assignment_id IS NULL AND la.id NOT GLOB 'cell-player-*' ORDER BY la.assigned_at DESC`).all(employeeId);
    const assignments = rows.map(row => ({ ...row, assessments: assignmentAssessmentRows(db, row.id).map(test => ({
      id: test.assessment_id, version: test.assessment_version, title: test.title, required: Boolean(test.required),
      maxAttempts: test.max_attempts, passScore: test.pass_score,
      completed: assessmentPassed(db, row.id, employeeId, test),
    })) }));
    json(res, 200, { assignments });
    return true;
  }

  const assignmentDetail = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9_-]{1,140})$/);
  if (assignmentDetail && req.method === "GET") {
    const assignment = assignmentRecord(db, assignmentDetail[1], employeeId);
    if (!assignment) { json(res, 404, { error: "Assignment not found" }); return true; }
    const routes = stepsFor(db, assignment.course_id, assignment.course_version);
    const completedSteps = new Map(db.prepare(`SELECT step_number,source_type FROM learning_step_progress WHERE assignment_id=?`)
      .all(assignment.id).map(row=>[row.step_number,row.source_type]));
    const creditSteps = new Set();
    if (routes.some(step=>step.cell_id && step.required && !completedSteps.has(step.step_number)) &&
      !["cancelled","completed"].includes(assignment.status)) {
      for (const candidate of reusableRouteCellStudies(db,assignment,isoNow())) {
        if (!unavailableRouteContent(db,employeeId,assignment.course_id,assignment.course_version,candidate.firstStep)) {
          creditSteps.add(candidate.actionStep);
        }
      }
    }
    const steps = routes.map(step => {
      let target = null;
      if (step.step_type === "assessment") target = db.prepare("SELECT av.title FROM assessment_versions av WHERE av.assessment_id=? AND av.version=?").get(step.target_id, step.target_version);
      else if (step.step_type === "course") target = db.prepare("SELECT cv.title FROM course_versions cv WHERE cv.course_id=? AND cv.version=?").get(step.target_id, step.target_version);
      else if (step.library_item_id) target = { title: step.library_title };
      else target = db.prepare("SELECT name AS title,media_type FROM course_materials WHERE id=? AND course_id=? AND course_version=?").get(step.target_id, assignment.course_id, assignment.course_version);
      const child = step.step_type === "course" ? db.prepare("SELECT id,status FROM learning_assignments WHERE parent_assignment_id=? AND source_event_id=?").get(assignment.id, `${assignment.id}:step:${step.step_number}`) : null;
      const linkedTest = step.step_type === "assessment" ? assignmentAssessmentRows(db, assignment.id).find(test => test.assessment_id === step.target_id) : null;
      const completed = step.step_type === "assessment"
        ? Boolean(linkedTest && assessmentPassed(db, assignment.id, employeeId, linkedTest))
        : step.step_type === "course" ? child?.status === "completed"
          : completedSteps.has(step.step_number);
      const opened = step.library_item_id
        ? db.prepare(`SELECT 1 FROM library_activity WHERE assignment_id=? AND step_number=? AND employee_id=?
            AND item_id=? AND item_version=? AND event_type='opened'`).get(assignment.id, step.step_number, employeeId, step.library_item_id, step.library_version)
        : step.step_type === "material" && db.prepare(`SELECT 1 FROM learning_activity WHERE assignment_id=? AND employee_id=? AND material_id=?
            AND activity_type IN ('open','progress','download')`).get(assignment.id, employeeId, step.target_id);
      const confirmed = completed && step.step_type === "course" && completedSteps.has(step.step_number);
      const studyFormat = step.cell_review_months==null ? null : cellStudyFormat({kind:step.library_kind,media_type:step.library_media_type});
      const studyCompleted = studyFormat && cellMaterialProgress(db,employeeId,step.cell_id,step.cell_version,step.library_item_id,step.library_version,assignment.id)?.completed_at;
      return { ...step, step_type: step.library_item_id ? "library" : step.step_type,
        title: target?.title || "Учебный шаг", mediaType: target?.media_type || null, childAssignmentId: child?.id || null,
        completed, opened: Boolean(studyFormat ? studyCompleted : opened), confirmed: Boolean(confirmed), studyFormat,
        cellStudyCredited:completedSteps.get(step.step_number)==="cell_credit", canCreditCell:creditSteps.has(step.step_number) };
    });
    json(res, 200, {
      assignment: { id: assignment.id, parentAssignmentId: assignment.parent_assignment_id, courseId: assignment.course_id, courseVersion: assignment.course_version,
        title: assignment.title, description: assignment.description, metadata: parseObject(assignment.metadata_json),
        courseType: assignment.course_type, status: assignment.status, dueAt: assignment.due_at, selfStarted:Boolean(assignment.self_started),
        repeatStudy:Boolean(assignment.fresh_attempts && steps.some(step=>step.studyFormat)),
        certificateSerial: assignment.status === "completed" ? activeLearningCertificate(db, assignment.id, employeeId) : null },
      assessments: assignmentAssessmentRows(db, assignment.id).map(test => ({ id: test.assessment_id, version: test.assessment_version,
        title: test.title, required: Boolean(test.required), maxAttempts: test.max_attempts, passScore: test.pass_score,
        completed: assessmentPassed(db, assignment.id, employeeId, test),
        attemptsUsed: db.prepare(`SELECT count(*) AS used FROM assessment_attempts WHERE employee_id=? AND assessment_id=? AND version=?
          AND status<>'voided' AND ${assessmentAttemptScope}`)
          .get(employeeId, test.assessment_id, test.assessment_version,
            ...Array(3).fill(test.independent || assignment.fresh_attempts ? assignment.id : null)).used,
        attempts: db.prepare("SELECT id,attempt_number,score_percent,status,counted,bonus_points_awarded,submitted_at FROM assessment_attempts WHERE assignment_id=? AND assessment_id=? AND employee_id=? ORDER BY attempt_number")
          .all(assignment.id, test.assessment_id, employeeId) })),
      materials: db.prepare(`SELECT cm.id,cm.name,cm.media_type,cm.size_bytes,cm.scan_status,sp.standard AS scorm_standard,json_array_length(sp.sco_json) AS scorm_parts,
          EXISTS(SELECT 1 FROM learning_activity la WHERE la.assignment_id=? AND la.employee_id=? AND la.material_id=cm.id AND la.activity_type='complete') AS completed,
          EXISTS(SELECT 1 FROM learning_activity la WHERE la.assignment_id=? AND la.employee_id=? AND la.material_id=cm.id AND la.activity_type IN ('open','progress','download')) AS opened
        FROM course_materials cm LEFT JOIN scorm_packages sp ON sp.material_id=cm.id WHERE cm.course_id=? AND cm.course_version=? ORDER BY cm.created_at`)
        .all(assignment.id, employeeId, assignment.id, employeeId, assignment.course_id, assignment.course_version)
        .map(material => material.scorm_standard ? {...material,...scormResults(db,assignment.id,material.id)} : material),
      steps,
      progress: db.prepare("SELECT progress_percent FROM learning_progress WHERE assignment_id=? AND employee_id=?").get(assignment.id, employeeId)?.progress_percent || 0,
    });
    return true;
  }

  if (pathname === "/api/learning/courses" && req.method === "POST") {
    if (!courseManager(auth)) { json(res, 403, { error: "Training manager role required" }); return true; }
    const body = await readJson(req, 128 * 1024);
    const title = String(body.title || "").trim();
    const courseType = String(body.courseType || "standalone");
    const description = String(body.description || "").trim();
    const code = String(body.code || "").trim().toUpperCase() || null;
    if (!title || title.length > 160 || description.length > 5000 || !COURSE_TYPES.has(courseType)) { json(res, 400, { error: "Проверьте название, тип и описание курса" }); return true; }
    if (code && !/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code)) { json(res, 400, { error: "Код курса: 2–40 латинских букв, цифр, дефисов или подчёркиваний" }); return true; }
    const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata) ? body.metadata : {};
    if (Buffer.byteLength(JSON.stringify(metadata), "utf8") > 20000) { json(res, 413, { error: "Метаданные курса превышают 20 КБ" }); return true; }
    const courseId = id("course"); const now = isoNow();
    try {
      db.exec("BEGIN IMMEDIATE");
      db.prepare("INSERT INTO courses(id,code,course_type,current_version,status,created_by,created_at,updated_at) VALUES(?,?,?,1,'draft',?,?,?)")
        .run(courseId, code, courseType, employeeId, now, now);
      db.prepare("INSERT INTO course_versions(course_id,version,title,description,metadata_json,created_by,created_at) VALUES(?,1,?,?,?,?,?)")
        .run(courseId, title, description || null, JSON.stringify(metadata), employeeId, now);
      audit(db, auth, "learning.course.created", "course", courseId, { title, courseType, version: 1 });
      db.exec("COMMIT");
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
    json(res, 201, { id: courseId, code, courseType, currentVersion: 1, status: "draft", title, description, metadata });
    return true;
  }

  const courseVersion = pathname.match(/^\/api\/learning\/courses\/([A-Za-z0-9_-]{1,140})\/versions$/);
  if (courseVersion && req.method === "POST") {
    if (!courseManager(auth)) { json(res, 403, { error: "Training manager role required" }); return true; }
    const body = await readJson(req, 128 * 1024);
    const course = db.prepare("SELECT * FROM courses WHERE id=?").get(courseVersion[1]);
    if (!course) { json(res, 404, { error: "Course not found" }); return true; }
    if (course.status === "archived") { json(res, 409, { error: "Сначала восстановите обучение из архива." }); return true; }
    if (body.revision !== undefined) {
      requireDraftRevision(db,course.id,body.revision,{editing:false});
      if (course.status !== "published") throw draftFailure(409,"У курса уже есть черновик.");
    }
    const previous = db.prepare("SELECT * FROM course_versions WHERE course_id=? AND version=?").get(course.id, course.current_version);
    const title = String(body.title ?? previous.title).trim();
    const description = String(body.description ?? previous.description ?? "").trim();
    const metadata = body.metadata === undefined ? parseObject(previous.metadata_json) : body.metadata;
    if (!title || title.length > 160 || description.length > 5000 || !metadata || typeof metadata !== "object" || Array.isArray(metadata) || Buffer.byteLength(JSON.stringify(metadata), "utf8") > 20000) {
      json(res, 400, { error: "Проверьте название, описание и метаданные версии" }); return true;
    }
    const version = Number(db.prepare("SELECT COALESCE(MAX(version),0)+1 AS next FROM course_versions WHERE course_id=?").get(course.id).next);
    const now = isoNow();
    const copiedMaterialKeys = [];
    const materialIds = new Map();
    try {
      db.exec("BEGIN IMMEDIATE");
      db.prepare("INSERT INTO course_versions(course_id,version,title,description,metadata_json,created_by,created_at) VALUES(?,?,?,?,?,?,?)")
        .run(course.id, version, title, description || null, JSON.stringify(metadata), employeeId, now);
      for (const material of db.prepare("SELECT * FROM course_materials WHERE course_id=? AND course_version=?").all(course.id, course.current_version)) {
        const clonedId = id("material");
        const storageKey = randomUUID();
        fs.copyFileSync(path.join(materialsDir, material.storage_key), path.join(materialsDir, storageKey));
        copiedMaterialKeys.push(storageKey);
        materialIds.set(material.id, clonedId);
        db.prepare(`INSERT INTO course_materials(id,course_id,course_version,name,media_type,storage_key,size_bytes,checksum_sha256,scan_status,created_by,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(clonedId, course.id, version, material.name, material.media_type, storageKey,
          material.size_bytes, material.checksum_sha256, material.scan_status, employeeId, now);
        db.prepare(`INSERT INTO scorm_packages(material_id,standard,sco_json,entries_json,navigation_json,adaptive_json)
          SELECT ?,standard,sco_json,entries_json,navigation_json,adaptive_json FROM scorm_packages WHERE material_id=?`).run(clonedId,material.id);
      }
      for (const link of db.prepare(`SELECT assessment_id,assessment_version,ordinal,required
        FROM course_assessments WHERE course_id=? AND course_version=?`).all(course.id, course.current_version)) {
        db.prepare("INSERT INTO course_assessments(course_id,course_version,assessment_id,assessment_version,ordinal,required) VALUES(?,?,?,?,?,?)")
          .run(course.id, version, link.assessment_id, link.assessment_version, link.ordinal, link.required);
      }
      for (const step of stepsFor(db, course.id, course.current_version)) {
        const targetVersion = step.target_version;
        let targetId = step.target_id;
        if (step.step_type === "material" && !step.library_item_id) targetId = materialIds.get(step.target_id);
        if (step.step_type === "material" && !targetId) continue;
        db.prepare("INSERT INTO learning_routes(course_id,course_version,step_number,step_type,target_id,target_version,required) VALUES(?,?,?,?,?,?,?)")
          .run(course.id, version, step.step_number, step.step_type, targetId, targetVersion, step.required);
        if (step.library_item_id) libraryPin(db, course.id, version, step.step_number, step.library_item_id, step.library_version);
        if (step.cell_id) db.prepare("INSERT INTO learning_route_cell_steps VALUES (?,?,?,?,?,?,?)")
          .run(course.id,version,step.step_number,step.first_step,step.cell_id,step.cell_version,step.cell_required);
      }
      db.prepare("UPDATE courses SET current_version=?,status='draft',updated_at=? WHERE id=?").run(version, now, course.id);
      audit(db, auth, "learning.course.version_created", "course", course.id, { version, title });
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      for (const storageKey of copiedMaterialKeys) { try { fs.rmSync(path.join(materialsDir, storageKey), { force: true }); } catch {} }
      throw error;
    }
    json(res, 201, { courseId: course.id, version, title, description, metadata, status: "draft" });
    return true;
  }

  const courseRoutes = pathname.match(/^\/api\/learning\/courses\/([A-Za-z0-9_-]{1,140})\/routes$/);
  if (courseRoutes && req.method === "PUT") {
    if (!courseManager(auth)) { json(res, 403, { error: "Training manager role required" }); return true; }
    const body = await readJson(req, 128 * 1024);
    const course = db.prepare("SELECT * FROM courses WHERE id=?").get(courseRoutes[1]);
    if (!course) { json(res, 404, { error: "Course not found" }); return true; }
    if (course.course_type !== "route") { json(res, 409, { error: "Маршруты настраиваются только для курса типа route" }); return true; }
    const versionRow = db.prepare("SELECT published_at,metadata_json FROM course_versions WHERE course_id=? AND version=?").get(course.id, course.current_version);
    if (course.status !== "draft" || versionRow?.published_at) { json(res, 409, { error: "Создайте новую черновую версию курса перед изменением маршрута" }); return true; }
    if (!Array.isArray(body.steps) || body.steps.length < 1 || body.steps.length > 100) { json(res, 400, { error: "Маршрут должен содержать от 1 до 100 шагов" }); return true; }
    if (body.selfStudy !== undefined && typeof body.selfStudy !== "boolean") {
      json(res,400,{error:"Проверьте настройку самостоятельного обучения."}); return true;
    }
    const prepared = [];
    for (const [index, raw] of body.steps.entries()) {
      const stepType = String(raw?.stepType || "");
      const targetId = String(raw?.targetId || "");
      const required = raw?.required === false ? 0 : 1;
      if (!["course", "assessment", "material", "library", "cell"].includes(stepType) || !targetId) { json(res, 400, { error: `Проверьте шаг ${index + 1}` }); return true; }
      const pin = raw?.targetVersion;
      if (pin !== undefined && (!Number.isSafeInteger(pin) || pin < 1)) {
        json(res, 400, { error: `Некорректная версия в шаге ${index + 1}.` }); return true;
      }
      if (stepType === "cell") {
        const cell = db.prepare(`SELECT v.version FROM learning_cells c JOIN learning_cell_versions v ON v.cell_id=c.id
          AND v.version=COALESCE(?,c.current_version) WHERE c.id=? AND c.archived_at IS NULL AND v.published_at IS NOT NULL`).get(pin ?? null,targetId);
        if (!cell) { json(res,400,{error:`В шаге ${index + 1} выберите опубликованную учебную ячейку.`}); return true; }
        const materials = db.prepare(`SELECT m.item_id,m.item_version,m.required,
          i.status='published' AND i.visibility<>'private' AND v.status='published' AND v.scan_status='clean' AS usable
          FROM learning_cell_materials m JOIN library_items i ON i.id=m.item_id
          JOIN library_versions v ON v.item_id=m.item_id AND v.version=m.item_version
          WHERE m.cell_id=? AND m.cell_version=? ORDER BY m.position`).all(targetId,cell.version);
        if (!materials.length || materials.some(material=>!material.usable)) {
          json(res,409,{error:`В ячейке шага ${index + 1} есть недоступные материалы.`}); return true;
        }
        const firstStep = prepared.length+1;
        for (const material of materials) {
          prepared.push({ stepNumber:prepared.length+1, stepType:"library", targetId:material.item_id,
            targetVersion:material.item_version, required:required && material.required,
            cellId:targetId, cellVersion:cell.version, firstStep, cellRequired:required });
        }
        continue;
      }
      let targetVersion = 1;
      if (stepType === "course") {
        const target = publishedCourse(db, targetId);
        if (!target || target.course_type === "route") { json(res, 400, { error: `В шаге ${index + 1} выберите опубликованный самостоятельный курс` }); return true; }
        targetVersion = pin ?? target.version;
        if (!courseVersionPublished(db, targetId, targetVersion)) { json(res, 409, { error: `Версия курса в шаге ${index + 1} не опубликована.` }); return true; }
      } else if (stepType === "assessment") {
        const target = db.prepare("SELECT current_version,status FROM assessments WHERE id=?").get(targetId);
        targetVersion = pin ?? target?.current_version;
        if (!target || targetId.startsWith("cell-launch-") || target.status !== "published" || !assessmentIsPublished(db, targetId, targetVersion)) { json(res, 400, { error: `Тест шага ${index + 1} не опубликован` }); return true; }
      } else if (stepType === "library") {
        const target = db.prepare(`SELECT i.current_version FROM library_items i JOIN library_versions v ON v.item_id=i.id
          AND v.version=COALESCE(?,i.current_version) WHERE i.id=? AND i.workspace_only=0 AND i.status='published' AND v.status='published' AND v.scan_status='clean'`).get(pin ?? null, targetId);
        if (!target) { json(res, 400, { error: `Ячейка библиотеки в шаге ${index + 1} не опубликована или архивирована` }); return true; }
        targetVersion = pin ?? target.current_version;
      } else {
        const target = db.prepare("SELECT scan_status FROM course_materials WHERE id=? AND course_id=? AND course_version=?")
          .get(targetId, course.id, course.current_version);
        if (!target || target.scan_status !== "clean") { json(res, 400, { error: `Материал шага ${index + 1} отсутствует или не прошёл проверку` }); return true; }
      }
      prepared.push({ stepNumber: prepared.length + 1, stepType, targetId, targetVersion, required });
    }
    if (prepared.length > 100) { json(res,400,{error:"В маршруте может быть до 100 шагов с учётом материалов ячеек."}); return true; }
    try {
      db.exec("BEGIN IMMEDIATE");
      db.prepare("DELETE FROM learning_routes WHERE course_id=? AND course_version=?").run(course.id, course.current_version);
      const insert = db.prepare("INSERT INTO learning_routes(course_id,course_version,step_number,step_type,target_id,target_version,required) VALUES(?,?,?,?,?,?,?)");
      for (const step of prepared) {
        const library = step.stepType === "library";
        insert.run(course.id, course.current_version, step.stepNumber, library ? "material" : step.stepType, step.targetId, step.targetVersion, step.required);
        if (library) libraryPin(db, course.id, course.current_version, step.stepNumber, step.targetId, step.targetVersion);
        if (step.cellId) db.prepare("INSERT INTO learning_route_cell_steps VALUES (?,?,?,?,?,?,?)").run(course.id,
          course.current_version,step.stepNumber,step.firstStep,step.cellId,step.cellVersion,step.cellRequired);
      }
      if (body.selfStudy !== undefined) {
        const metadata = { ...parseObject(versionRow.metadata_json),selfStudy:body.selfStudy };
        db.prepare("UPDATE course_versions SET metadata_json=? WHERE course_id=? AND version=?")
          .run(JSON.stringify(metadata),course.id,course.current_version);
      }
      audit(db, auth, "learning.route.updated", "course", course.id, { version: course.current_version, steps: prepared.length, selfStudy:body.selfStudy });
      db.exec("COMMIT");
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
    json(res, 200, { saved: true, courseId: course.id, version: course.current_version, steps: prepared });
    return true;
  }

  const courseAssessments = pathname.match(/^\/api\/learning\/courses\/([A-Za-z0-9_-]{1,140})\/assessments$/);
  if (courseAssessments && req.method === "POST") {
    if (!hasPermission(auth.employee, "tests.manage", { global: true })) { json(res, 403, { error: "Training manager role required" }); return true; }
    const body = await readJson(req, 512 * 1024);
    const course = db.prepare("SELECT * FROM courses WHERE id=?").get(courseAssessments[1]);
    if (!course) { json(res, 404, { error: "Course not found" }); return true; }
    const currentCourseVersion = db.prepare("SELECT published_at FROM course_versions WHERE course_id=? AND version=?").get(course.id, course.current_version);
    if (course.status !== "draft" || currentCourseVersion?.published_at) { json(res, 409, { error: "Создайте черновую версию курса перед добавлением теста" }); return true; }
    const assessmentId = id("assessment");
    const assessmentTitle = String(body.title || "").trim();
    const code = String(body.code || "").trim().toUpperCase() || null;
    if (code && !/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code)) { json(res, 400, { error: "Код теста должен содержать 2–40 латинских символов, цифр, дефисов или подчёркиваний" }); return true; }
    const now = isoNow();
    try {
      db.exec("BEGIN IMMEDIATE");
      db.prepare("INSERT INTO assessments(id,course_id,code,current_version,status,created_by,created_at,updated_at) VALUES(?,?,?,1,'draft',?,?,?)")
        .run(assessmentId, course.id, code, employeeId, now, now);
      const settings = createAssessmentVersion(db, auth, assessmentId, 1, body);
      const ordinal = Number(db.prepare("SELECT COALESCE(MAX(ordinal),0)+1 AS next FROM course_assessments WHERE course_id=? AND course_version=?").get(course.id, course.current_version).next);
      db.prepare("INSERT INTO course_assessments(course_id,course_version,assessment_id,assessment_version,ordinal,required) VALUES(?,?,?,?,?,?)")
        .run(course.id, course.current_version, assessmentId, 1, ordinal, body.required === false ? 0 : 1);
      audit(db, auth, "learning.assessment.created", "assessment", assessmentId, { courseId: course.id, title: assessmentTitle, version: 1, questionCount: settings.questionCount });
      db.exec("COMMIT");
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
    json(res, 201, { id: assessmentId, courseId: course.id, version: 1, title: assessmentTitle, status: "draft" });
    return true;
  }

  const assessmentVersion = pathname.match(/^\/api\/learning\/assessments\/([A-Za-z0-9_-]{1,140})\/versions$/);
  if (assessmentVersion && req.method === "POST") {
    if (!hasPermission(auth.employee, "tests.manage", { global: true })) { json(res, 403, { error: "Training manager role required" }); return true; }
    const body = await readJson(req, 512 * 1024);
    const assessment = db.prepare("SELECT * FROM assessments WHERE id=?").get(assessmentVersion[1]);
    if (!assessment) { json(res, 404, { error: "Test not found" }); return true; }
    if (assessment.status === "archived" || (assessment.course_id === null && !Array.isArray(body?.questionRefs))) {
      json(res, 409, { error: "Создать версию можно для активного теста с выбранными вопросами банка." }); return true;
    }
    const version = Number(db.prepare("SELECT COALESCE(MAX(version),0)+1 AS next FROM assessment_versions WHERE assessment_id=?").get(assessment.id).next);
    const now = isoNow();
    try {
      db.exec("BEGIN IMMEDIATE");
      const settings = createAssessmentVersion(db, auth, assessment.id, version, body);
      db.prepare("UPDATE assessments SET updated_at=? WHERE id=?").run(now, assessment.id);
      audit(db, auth, "learning.assessment.version_created", "assessment", assessment.id, { version, title: settings.title });
      db.exec("COMMIT");
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
    json(res, 201, { id: assessment.id, version, status: "draft" });
    return true;
  }

  const publishAssessment = pathname.match(/^\/api\/learning\/assessments\/([A-Za-z0-9_-]{1,140})\/publish$/);
  if (publishAssessment && req.method === "POST") {
    if (!hasPermission(auth.employee, "tests.manage", { global: true })) { json(res, 403, { error: "Training manager role required" }); return true; }
    const body = Number(req.headers["content-length"]) > 0 || req.headers["transfer-encoding"]
      ? await readJson(req, 4096) : {};
    const assessment = db.prepare("SELECT * FROM assessments WHERE id=?").get(publishAssessment[1]);
    if (!assessment) { json(res, 404, { error: "Тест не найден." }); return true; }
    const latest = db.prepare("SELECT version,published_at FROM assessment_versions WHERE assessment_id=? ORDER BY version DESC LIMIT 1").get(assessment.id);
    const version = body?.version ?? latest?.version;
    if (!latest || assessment.status === "archived" || version !== latest.version || (assessment.status === "published" && version < assessment.current_version)) {
      json(res, 409, { error: "Обновите страницу и опубликуйте актуальный черновик." }); return true;
    }
    const questionCount = db.prepare("SELECT COUNT(*) AS count FROM assessment_questions WHERE assessment_id=? AND version=?").get(assessment.id, version).count;
    if (!questionCount) { json(res, 409, { error: "В версии нет вопросов." }); return true; }
    if (!latest.published_at || assessment.current_version !== version || assessment.status !== "published") {
      const now = isoNow();
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("UPDATE assessment_versions SET published_at=COALESCE(published_at,?) WHERE assessment_id=? AND version=?").run(now, assessment.id, version);
        db.prepare("UPDATE assessments SET current_version=?,status='published',updated_at=? WHERE id=?").run(version, now, assessment.id);
        audit(db, auth, "learning.assessment.published", "assessment", assessment.id, { version });
        db.exec("COMMIT");
      } catch (failure) { db.exec("ROLLBACK"); throw failure; }
    }
    json(res, 200, { published: true, id: assessment.id, version });
    return true;
  }

  const publishCourse = pathname.match(/^\/api\/learning\/courses\/([A-Za-z0-9_-]{1,140})\/publish$/);
  if (publishCourse && req.method === "POST") {
    if (!courseManager(auth)) { json(res, 403, { error: "Training manager role required" }); return true; }
    const course = db.prepare("SELECT * FROM courses WHERE id=?").get(publishCourse[1]);
    const version = course?.current_version;
    if (!course) { json(res, 404, { error: "Course not found" }); return true; }
    if (url.searchParams.has("revision")) requireDraftRevision(db,course.id,url.searchParams.get("revision"));
    if (course.status === "archived") { json(res, 409, { error: "Сначала восстановите обучение из архива." }); return true; }
    const currentVersionRow = db.prepare("SELECT published_at FROM course_versions WHERE course_id=? AND version=?").get(course.id, version);
    if (course.status === "published" || currentVersionRow?.published_at) { json(res, 409, { error: "Эта версия уже опубликована. Создайте новую версию для изменений." }); return true; }
    if (archivedDependency(db, course.id, version)) { json(res, 409, { error: "Перед публикацией замените архивный курс или тест в этой версии." }); return true; }
    const assessments = db.prepare("SELECT assessment_id,assessment_version FROM course_assessments WHERE course_id=? AND course_version=?").all(course.id, version);
    if (assessments.some(test => !assessmentIsPublished(db, test.assessment_id, test.assessment_version))) { json(res, 409, { error: "Сначала опубликуйте все тесты, связанные с этой версией курса" }); return true; }
    const pendingMaterial = db.prepare("SELECT 1 FROM course_materials WHERE course_id=? AND course_version=? AND scan_status<>'clean' LIMIT 1").get(course.id, version);
    if (pendingMaterial) { json(res, 409, { error: "Перед публикацией подтвердите антивирусную проверку всех файлов курса" }); return true; }
    const steps = stepsFor(db, course.id, version);
    if (course.course_type === "route" && !steps.length) { json(res, 409, { error: "Добавьте учебные шаги в маршрут перед публикацией" }); return true; }
    for (const step of steps) {
      if (step.cell_archived_at) { json(res,409,{error:"Замените архивную учебную ячейку перед публикацией маршрута."}); return true; }
      if (step.step_type === "course") {
        const targetCourse = db.prepare("SELECT course_type FROM courses WHERE id=?").get(step.target_id);
        if (!targetCourse || targetCourse.course_type === "route" || !courseVersionPublished(db, step.target_id, step.target_version)) {
          json(res, 409, { error: "В маршруте должен быть опубликованный самостоятельный курс; вложенные маршруты не поддерживаются" }); return true;
        }
      }
      if (step.step_type === "assessment" && !assessmentIsPublished(db, step.target_id, step.target_version)) { json(res, 409, { error: "В маршруте есть неопубликованный тест" }); return true; }
      if (step.library_item_id && !db.prepare("SELECT 1 FROM library_items WHERE id=? AND status='published'").get(step.library_item_id)) {
        json(res, 409, { error: "Замените архивный материал библиотеки перед публикацией маршрута." }); return true;
      }
      if (step.step_type === "material" && !step.library_item_id && !db.prepare("SELECT 1 FROM course_materials WHERE id=? AND course_id=? AND course_version=? AND scan_status='clean'")
        .get(step.target_id, course.id, version)) { json(res, 409, { error: "В маршруте есть материал, который не прошёл проверку" }); return true; }
    }
    const hasMaterials = Boolean(db.prepare("SELECT 1 FROM course_materials WHERE course_id=? AND course_version=? AND scan_status='clean' LIMIT 1").get(course.id, version));
    if (!assessments.length && !steps.length && !hasMaterials) { json(res, 409, { error: "Добавьте в курс тест или учебные материалы перед публикацией" }); return true; }
    const now = isoNow();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("UPDATE course_versions SET published_at=? WHERE course_id=? AND version=?").run(now, course.id, version);
      db.prepare("UPDATE courses SET status='published',updated_at=? WHERE id=?").run(now, course.id);
      audit(db, auth, "learning.course.published", "course", course.id, { version });
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    json(res, 200, { published: true, id: course.id, version });
    return true;
  }

  if (pathname === "/api/learning/assignments" && req.method === "POST") {
    if (!hasPermission(auth.employee, "learning.assign")) {
      json(res, 403, { error: "Недостаточно прав для назначения обучения" }); return true;
    }
    const body = await readJson(req, 32 * 1024);
    const employee = db.prepare("SELECT id,employee_number FROM employees WHERE id=? AND employment_status='active'").get(String(body.employeeId || ""));
    const course = publishedCourse(db, String(body.courseId || ""));
    if (!employee || !course) { json(res, 400, { error: "Выберите активного сотрудника и опубликованный курс" }); return true; }
    const actor = recheck();
    if (!actor || actor.employee.id !== employeeId || !canManageEmployee(db, actor, employee.id)) {
      json(res, 403, { error: "Сотрудник находится вне области вашей роли" }); return true;
    }
    const triggerType = String(body.triggerType || "manual");
    if (!TRIGGERS.has(triggerType)) { json(res, 400, { error: "Неизвестный тип назначения" }); return true; }
    let dueAt = null;
    if (body.dueAt) {
      const dueDate = new Date(body.dueAt);
      if (!Number.isFinite(dueDate.getTime())) { json(res, 400, { error: "Некорректная дата окончания" }); return true; }
      dueAt = dueDate.toISOString();
    }
    let assignmentId;
    try {
      db.exec("BEGIN IMMEDIATE");
      assignmentId = createAssignmentTree(db, employee.id, course.id, course.version, triggerType, dueAt, auth.employee.id);
      audit(db, auth, "learning.assignment.created", "assignment", assignmentId, { employeeId: employee.id, courseId: course.id, courseVersion: course.version, triggerType });
      db.exec("COMMIT");
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
    json(res, 201, { id: assignmentId, employeeId: employee.id, courseId: course.id, courseVersion: course.version, status: "assigned" });
    return true;
  }

  const assignmentActivity = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9_-]{1,140})\/activity$/);
  if (assignmentActivity && req.method === "POST") {
    const body = await readJson(req, 16 * 1024);
    const assignment = assignmentRecord(db, assignmentActivity[1], employeeId);
    if (!assignment || assignment.status === "cancelled") { json(res, 404, { error: "Active assignment not found" }); return true; }
    const activityType = String(body.activityType || "open");
    if (!["open", "progress", "download"].includes(activityType)) { json(res, 400, { error: "Unsupported activity type" }); return true; }
    const durationSeconds = Math.max(0, Math.min(900, Math.floor(Number(body.durationSeconds) || 0)));
    let materialId = null;
    if (body.materialId) {
      materialId = String(body.materialId);
      const material = db.prepare("SELECT id FROM course_materials WHERE id=? AND course_id=? AND course_version=?").get(materialId, assignment.course_id, assignment.course_version);
      if (!material) { json(res, 403, { error: "Material is outside this assignment" }); return true; }
    }
    const now = isoNow();
    db.prepare("INSERT INTO learning_activity(id,employee_id,assignment_id,material_id,activity_type,duration_seconds,occurred_at) VALUES(?,?,?,?,?,?,?)")
      .run(id("activity"), employeeId, assignment.id, materialId, activityType, durationSeconds, now);
    db.prepare("UPDATE learning_assignments SET status='in_progress' WHERE id=? AND status='assigned'").run(assignment.id);
    db.prepare("UPDATE learning_progress SET started_at=COALESCE(started_at,?),updated_at=? WHERE assignment_id=? AND employee_id=?")
      .run(now, now, assignment.id, employeeId);
    json(res, 201, { recorded: true, durationSeconds, occurredAt: now });
    return true;
  }

  const materialStudy = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9_-]{1,140})\/materials\/([A-Za-z0-9_-]{1,140})\/views(?:\/([a-f0-9]{32}))?$/);
  if (materialStudy && (req.method === "POST" || req.method==="GET" && !materialStudy[3])) {
    const assignment = assignmentRecord(db,materialStudy[1],employeeId);
    const material = assignment && db.prepare(`SELECT id,storage_key,name,media_type FROM course_materials
      WHERE id=? AND course_id=? AND course_version=? AND scan_status='clean'`).get(materialStudy[2],assignment.course_id,assignment.course_version);
    if (!assignment || assignment.status === "cancelled" || !material) {
      json(res,404,{error:"Материал недоступен для этого назначения."}); return true;
    }
    const context = {employeeId,assignmentId:assignment.id,materialId:material.id};
    if (req.method==="GET") {
      const position=db.prepare(`SELECT viewer_position FROM material_study_views WHERE employee_id=? AND assignment_id=?
        AND material_id=? AND viewer_position IS NOT NULL ORDER BY opened_at DESC,id DESC LIMIT 1`)
        .get(employeeId,assignment.id,material.id)?.viewer_position ?? null;
      const completed=Boolean(db.prepare(`SELECT 1 FROM learning_activity WHERE employee_id=? AND assignment_id=? AND material_id=?
        AND activity_type='complete' LIMIT 1`).get(employeeId,assignment.id,material.id));
      json(res,200,{name:material.name,position,completed}); return true;
    }
    const body = await readJson(req,2048);
    const current=assignmentRecord(db,materialStudy[1],employeeId);
    if (recheck()?.employee.id!==employeeId || !current || current.status==="cancelled") {
      json(res,404,{error:"Материал недоступен для этого назначения."}); return true;
    }
    if (materialStudy[3]) {
      json(res,200,reportMaterialStudy(db,materialStudy[3],context,body)); return true;
    }
    if (!fs.existsSync(path.join(materialsDir,material.storage_key))) {
      json(res,404,{error:"Файл материала не найден."}); return true;
    }
    const result = startMaterialStudy(db,body?.viewId,context);
    json(res,result.replay ? 200 : 201,{...result,name:material.name,mediaType:material.media_type,
      url:`/api/learning/materials/${encodeURIComponent(material.id)}?${new URLSearchParams({assignmentId:assignment.id,viewId:result.id})}`});
    return true;
  }

  const completeMaterial = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9_-]{1,140})\/materials\/([A-Za-z0-9_-]{1,140})\/complete$/);
  const scormAction = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9_-]{1,140})\/materials\/([A-Za-z0-9_-]{1,140})\/scorm\/(launch|commit|status)$/);
  if (scormAction && req.method === (scormAction[3]==="status" ? "GET" : "POST")) {
    await handleScormProgress({db,req,res,json,readJson,recheck,assignment:assignmentRecord(db,scormAction[1],employeeId),
      materialId:scormAction[2],action:scormAction[3],recalculate:recalculateAssignment,materialsDir});
    return true;
  }
  if (completeMaterial && req.method === "POST") {
    const assignment = assignmentRecord(db, completeMaterial[1], employeeId);
    const material = assignment && assignment.course_type !== "route" ? db.prepare(`SELECT id FROM course_materials
      WHERE id=? AND course_id=? AND course_version=? AND scan_status='clean'`).get(completeMaterial[2], assignment.course_id, assignment.course_version) : null;
    if (!assignment || !material || assignment.status === "cancelled") { json(res, 404, { error: "Учебный материал не входит в самостоятельный курс" }); return true; }
    if (db.prepare("SELECT 1 FROM scorm_packages WHERE material_id=?").get(material.id)) {
      json(res,409,{error:"Завершите SCORM-пакет в плеере."}); return true;
    }
    const opened = db.prepare(`SELECT 1 FROM learning_activity WHERE assignment_id=? AND employee_id=? AND material_id=?
      AND activity_type IN ('open','progress','download') LIMIT 1`).get(assignment.id, employeeId, material.id);
    if (!opened) { json(res, 409, { error: "Сначала откройте учебный материал" }); return true; }
    let progress;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`INSERT INTO learning_activity(id,employee_id,assignment_id,material_id,activity_type,duration_seconds,occurred_at)
        SELECT ?,?,?,?,'complete',0,? WHERE NOT EXISTS (
          SELECT 1 FROM learning_activity WHERE employee_id=? AND assignment_id=? AND material_id=? AND activity_type='complete'
        )`).run(id("activity"), employeeId, assignment.id, material.id, isoNow(), employeeId, assignment.id, material.id);
      progress = recalculateAssignment(db, assignment.id, employeeId);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    json(res, 200, { completed: true, ...progress });
    return true;
  }

  const creditCell = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9_-]{1,140})\/steps\/(\d{1,3})\/credit$/);
  if (creditCell && req.method === "POST") {
    const firstStep = Number(creditCell[2]);
    db.exec("BEGIN IMMEDIATE");
    let result;
    try {
      const assignment = assignmentRecord(db,creditCell[1],employeeId);
      const steps = assignment && db.prepare(`SELECT p.step_number,progress.source_type FROM learning_route_cell_steps p
        JOIN learning_routes step USING (course_id,course_version,step_number)
        LEFT JOIN learning_step_progress progress ON progress.assignment_id=? AND progress.step_number=p.step_number
        WHERE p.course_id=? AND p.course_version=? AND p.first_step=? AND step.step_type='material' AND step.required=1`)
        .all(assignment.id,assignment.course_id,assignment.course_version,firstStep);
      if (!steps?.length || assignment.status==="cancelled" ||
        unavailableRouteContent(db,employeeId,assignment.course_id,assignment.course_version,firstStep)) {
        throw Object.assign(new Error("Учебная ячейка недоступна для зачёта."),{status:404});
      }
      const remaining = steps.filter(step=>!step.source_type);
      if (!remaining.length && steps.some(step=>step.source_type==="cell_credit")) {
        const {progress_percent:progress} = db.prepare("SELECT progress_percent FROM learning_progress WHERE assignment_id=? AND employee_id=?")
          .get(assignment.id,employeeId);
        result = {status:assignment.status,progress};
      } else {
        const now = isoNow();
        const [source] = reusableRouteCellStudies(db,assignment,now,firstStep);
        if (!source || assignment.status==="completed") {
          throw Object.assign(new Error("Для зачёта нужна эта версия ячейки, изученная в другом маршруте."),{status:409});
        }
        const add = db.prepare(`INSERT INTO learning_step_progress
          (id,assignment_id,employee_id,step_number,completed_at,source_type,source_assignment_id,source_first_step)
          VALUES(?,?,?,?,?,'cell_credit',?,?)`);
        for (const step of remaining) {
          add.run(id("step-progress"),assignment.id,employeeId,step.step_number,now,source.sourceAssignmentId,source.sourceFirstStep);
        }
        result = recalculateAssignment(db,assignment.id,employeeId);
      }
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    json(res,200,{completed:true,...result});
    return true;
  }

  const completeStep = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9_-]{1,140})\/steps\/(\d+)\/complete$/);
  if (completeStep && req.method === "POST") {
    const assignment = assignmentRecord(db, completeStep[1], employeeId);
    const stepNumber = Number(completeStep[2]);
    const step = assignment && db.prepare("SELECT * FROM learning_routes WHERE course_id=? AND course_version=? AND step_number=?")
      .get(assignment.course_id, assignment.course_version, stepNumber);
    if (!assignment || assignment.status === "cancelled" || !step || !step.required) { json(res, 404, { error: "Required learning step not found" }); return true; }
    const alreadyCompleted = db.prepare("SELECT 1 FROM learning_step_progress WHERE assignment_id=? AND step_number=?")
      .get(assignment.id, stepNumber);
    if (alreadyCompleted) {
      const progress = db.prepare("SELECT progress_percent FROM learning_progress WHERE assignment_id=? AND employee_id=?")
        .get(assignment.id, employeeId)?.progress_percent || 0;
      json(res, 200, { completed: true, status: assignment.status, progress });
      return true;
    }
    let sourceType = null;
    if (step.step_type === "assessment") {
      const linkedTest = assignmentAssessmentRows(db, assignment.id).find(test => test.assessment_id === step.target_id);
      const passed = linkedTest && assessmentPassed(db, assignment.id, employeeId, linkedTest);
      if (!passed) { json(res, 409, { error: "Сначала успешно пройдите тест" }); return true; }
      sourceType = "assessment_pass";
    } else if (step.step_type === "material") {
      const pin = db.prepare(`SELECT s.item_version,i.*,p.cell_id,p.cell_version,c.review_months,v.kind,v.media_type
        FROM library_route_steps s JOIN library_items i ON i.id=s.item_id
        JOIN library_versions v ON v.item_id=s.item_id AND v.version=s.item_version
        LEFT JOIN learning_route_cell_steps p USING(course_id,course_version,step_number)
        LEFT JOIN learning_cell_versions c ON c.cell_id=p.cell_id AND c.version=p.cell_version
        WHERE s.course_id=? AND s.course_version=? AND s.step_number=?`).get(assignment.course_id, assignment.course_version, stepNumber);
      if (pin && !libraryAllowed(db, pin, employeeId)) { json(res, 404, { error: "Материал недоступен." }); return true; }
      if (!pin && db.prepare("SELECT 1 FROM scorm_packages WHERE material_id=?").get(step.target_id) && !db.prepare(`SELECT 1 FROM learning_activity
        WHERE assignment_id=? AND employee_id=? AND material_id=? AND activity_type='complete'`).get(assignment.id,employeeId,step.target_id)) {
        json(res,409,{error:"Завершите SCORM-пакет в плеере."}); return true;
      }
      const tracked = pin?.review_months!=null && cellStudyFormat(pin);
      const viewed = tracked ? cellMaterialProgress(db,employeeId,pin.cell_id,pin.cell_version,pin.id,pin.item_version,assignment.id)?.completed_at
        : pin ? db.prepare(`SELECT 1 FROM library_activity WHERE assignment_id=? AND step_number=? AND employee_id=?
        AND item_id=? AND item_version=? AND event_type='opened'`).get(assignment.id, stepNumber, employeeId, pin.id, pin.item_version)
        : db.prepare(`SELECT 1 FROM learning_activity WHERE assignment_id=? AND employee_id=? AND material_id=? AND activity_type IN ('open','progress','download')`)
          .get(assignment.id, employeeId, step.target_id);
      if (!viewed) { json(res, 409, { error: tracked ? "Сначала завершите изучение материала в просмотрщике." : "Сначала откройте учебный материал" }); return true; }
      sourceType = "material_open";
    } else {
      const child = db.prepare("SELECT status FROM learning_assignments WHERE parent_assignment_id=? AND source_event_id=?")
        .get(assignment.id, `${assignment.id}:step:${stepNumber}`);
      if (child?.status !== "completed") { json(res, 409, { error: "Сначала завершите вложенное обучение" }); return true; }
      sourceType = "child_course";
    }
    const now = isoNow();
    let result;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`INSERT INTO learning_step_progress(id,assignment_id,employee_id,step_number,completed_at,source_type)
        VALUES(?,?,?,?,?,?) ON CONFLICT(assignment_id,step_number) DO NOTHING`)
        .run(id("step-progress"), assignment.id, employeeId, stepNumber, now, sourceType);
      if (step.step_type === "material") recordRouteCellStudy(db, assignment, stepNumber, now);
      result = recalculateAssignment(db, assignment.id, employeeId);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    json(res, 200, { completed: true, ...result });
    return true;
  }

  const attemptStart = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9_-]{1,140})\/assessments\/([A-Za-z0-9_-]{1,140})\/start$/);
  if (attemptStart && req.method === "POST") {
    const assignment = assignmentRecord(db, attemptStart[1], employeeId);
    if (!assignment || ["cancelled", "completed"].includes(assignment.status)) { json(res, 404, { error: "Active assignment not found" }); return true; }
    if (!canTakeCellTest(db,assignment,employeeId)) { json(res,404,{error:"Тест ячейки недоступен. Откройте актуальную ячейку в библиотеке."}); return true; }
    const assessmentLink = db.prepare(`SELECT aa.*,av.title,av.max_attempts,av.pass_score,av.counted_rule,av.bonus_points,av.bonus_condition,
      a.course_id IS NULL AS independent
      FROM assignment_assessments aa JOIN assessment_versions av ON av.assessment_id=aa.assessment_id AND av.version=aa.assessment_version
      JOIN assessments a ON a.id=aa.assessment_id
      WHERE aa.assignment_id=? AND aa.assessment_id=?`).get(assignment.id, attemptStart[2]);
    if (!assessmentLink) { json(res, 403, { error: "Test is not part of this assignment" }); return true; }
    const questions = db.prepare("SELECT * FROM assessment_questions WHERE assessment_id=? AND version=? ORDER BY ordinal")
      .all(assessmentLink.assessment_id, assessmentLink.assessment_version);
    if (!questions.length) { json(res, 409, { error: "Test has no published questions" }); return true; }
    const now = isoNow();
    let opened;
    try {
      db.exec("BEGIN IMMEDIATE");
      db.prepare("UPDATE assessment_sessions SET status='expired' WHERE employee_id=? AND assessment_id=? AND version=? AND status='open' AND expires_at<=?")
        .run(employeeId, assessmentLink.assessment_id, assessmentLink.assessment_version, now);
      const existing = db.prepare(`SELECT * FROM assessment_sessions WHERE assignment_id=? AND assessment_id=? AND version=? AND employee_id=? AND status='open' AND expires_at>? ORDER BY started_at DESC LIMIT 1`)
        .get(assignment.id, assessmentLink.assessment_id, assessmentLink.assessment_version, employeeId, now);
      if (existing) opened = existing;
      else {
        const scope = assessmentLink.independent || assignment.fresh_attempts ? assignment.id : null;
        const submitted = Number(db.prepare(`SELECT COUNT(*) AS count FROM assessment_attempts
          WHERE assessment_id=? AND version=? AND employee_id=? AND status<>'voided' AND ${assessmentAttemptScope}`)
          .get(assessmentLink.assessment_id, assessmentLink.assessment_version, employeeId, scope, scope, scope).count);
        const reserved = Number(db.prepare(`SELECT COUNT(*) AS count FROM assessment_sessions
          WHERE assessment_id=? AND version=? AND employee_id=? AND status='open' AND expires_at>? AND ${assessmentAttemptScope}`)
          .get(assessmentLink.assessment_id, assessmentLink.assessment_version, employeeId, now, scope, scope, scope).count);
        if (submitted + reserved >= assessmentLink.max_attempts) {
          db.exec("ROLLBACK"); json(res, 409, { error: "Лимит попыток исчерпан" }); return true;
        }
        const previousNo = Number(db.prepare(`SELECT MAX(attempt_number) AS value FROM (
          SELECT attempt_number FROM assessment_attempts WHERE assessment_id=? AND version=? AND employee_id=?
          UNION ALL SELECT attempt_number FROM assessment_sessions WHERE assessment_id=? AND version=? AND employee_id=?
        )`).get(assessmentLink.assessment_id, assessmentLink.assessment_version, employeeId,
          assessmentLink.assessment_id, assessmentLink.assessment_version, employeeId).value || 0);
        const sessionId = id("test-session");
        const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
        db.prepare(`INSERT INTO assessment_sessions(id,assignment_id,assessment_id,version,employee_id,attempt_number,status,started_at,expires_at)
          VALUES(?,?,?,?,?,?,'open',?,?)`).run(sessionId, assignment.id, assessmentLink.assessment_id, assessmentLink.assessment_version,
            employeeId, previousNo + 1, now, expiresAt);
        opened = { id: sessionId, attempt_number: previousNo + 1, started_at: now, expires_at: expiresAt };
      }
      db.exec("COMMIT");
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
    const replyQuestions = questions.map(publicQuestion);
    json(res, 200, { sessionId: opened.id, attempt: opened.attempt_number, startedAt: opened.started_at,
      expiresAt: opened.expires_at, assessment: { id: assessmentLink.assessment_id, version: assessmentLink.assessment_version,
        title: assessmentLink.title, passScore: assessmentLink.pass_score }, questions: replyQuestions });
    return true;
  }

  const attemptSubmit = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9_-]{1,140})\/assessments\/([A-Za-z0-9_-]{1,140})\/submit$/);
  if (attemptSubmit && req.method === "POST") {
    const body = await readJson(req, 128 * 1024);
    const sessionId = String(body.sessionId || "");
    const session = db.prepare(`SELECT * FROM assessment_sessions WHERE id=? AND assignment_id=? AND assessment_id=? AND employee_id=?`)
      .get(sessionId, attemptSubmit[1], attemptSubmit[2], employeeId);
    if (!session || session.status !== "open") { json(res, 409, { error: "Сеанс теста не найден или уже завершён" }); return true; }
    const assignment = assignmentRecord(db, session.assignment_id, employeeId);
    if (!assignment || assignment.status === "cancelled") { json(res, 409, { error: "Назначение больше недоступно." }); return true; }
    if (!canTakeCellTest(db,assignment,employeeId)) { json(res,404,{error:"Тест ячейки недоступен. Откройте актуальную ячейку в библиотеке."}); return true; }
    if (session.expires_at <= isoNow()) { db.prepare("UPDATE assessment_sessions SET status='expired' WHERE id=?").run(session.id); json(res, 410, { error: "Время сеанса теста истекло" }); return true; }
    const settings = db.prepare("SELECT * FROM assessment_versions WHERE assessment_id=? AND version=?").get(session.assessment_id, session.version);
    const questions = db.prepare("SELECT * FROM assessment_questions WHERE assessment_id=? AND version=? ORDER BY ordinal").all(session.assessment_id, session.version);
    const answers = body.answers && typeof body.answers === "object" && !Array.isArray(body.answers) ? body.answers : {};
    const qids = new Set(questions.map(question => question.id));
    if (Object.keys(answers).some(questionId => !qids.has(questionId))) { json(res, 400, { error: "Ответ содержит неизвестный вопрос" }); return true; }
    const resultRows = [];
    let earned = 0, total = 0;
    for (const question of questions) {
      const hasAnswer = Object.prototype.hasOwnProperty.call(answers, question.id);
      if (!hasAnswer && question.required) { json(res, 400, { error: `Ответьте на обязательный вопрос ${question.ordinal}` }); return true; }
      const answer = hasAnswer ? answers[question.id] : null;
      const key = parseObject(question.answer_key_json);
      const points = Number(question.points);
      total += points;
      const correct = isCorrectAssessmentAnswer(question.question_type,key,answer);
      const pointsEarned = correct ? points : 0;
      earned += pointsEarned;
      resultRows.push({ questionId: question.id, answer, correct, pointsEarned, points, prompt: question.prompt,
        correctAnswers: expectedAssessmentAnswer(question.question_type,key) ?? [], ...questionOptions(key) });
    }
    const scorePercent = total ? Math.round(earned * 100 / total) : 0;
    const passed = scorePercent >= settings.pass_score;
    const independent = db.prepare("SELECT course_id IS NULL AS independent FROM assessments WHERE id=?").get(session.assessment_id).independent;
    const scope = independent || assignment.fresh_attempts ? session.assignment_id : null;
    const priorSubmissions = Number(db.prepare(`SELECT COUNT(*) AS count FROM assessment_attempts
      WHERE assessment_id=? AND version=? AND employee_id=? AND ${assessmentAttemptScope}`)
      .get(session.assessment_id, session.version, employeeId, scope, scope, scope).count);
    const bonusEligible = settings.bonus_condition === "pass" ? passed
      : settings.bonus_condition === "score90" ? scorePercent >= 90
        : settings.bonus_condition === "first_try" ? passed && priorSubmissions === 0 : false;
    const motivationActive = motivationEnabled(db);
    const bonus = bonusEligible && motivationActive ? Number(settings.bonus_points) : 0;
    const now = isoNow();
    const durationSeconds = Math.min(1800, Math.max(0, Math.floor((Date.now() - Date.parse(session.started_at)) / 1000)));
    const attemptId = id("attempt");
    const settingsSnapshot = { maxAttempts: settings.max_attempts, passScore: settings.pass_score,
      countedRule: settings.counted_rule, bonusPoints: settings.bonus_points, bonusCondition: settings.bonus_condition, motivationEnabled: motivationActive };
    let balance = null;
    let assignmentProgress;
    let mechanicPoints = 0;
    try {
      db.exec("BEGIN IMMEDIATE");
      const currentSession = db.prepare("SELECT status,expires_at FROM assessment_sessions WHERE id=?").get(session.id);
      if (!currentSession || currentSession.status !== "open" || currentSession.expires_at <= now) throw Object.assign(new Error("Сеанс теста истёк или уже использован"), { status: 409 });
      db.prepare(`INSERT INTO assessment_attempts(id,assessment_id,version,employee_id,assignment_id,attempt_number,score_percent,earned_points,bonus_points_awarded,status,counted,duration_seconds,settings_snapshot_json,started_at,submitted_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)`)
        .run(attemptId, session.assessment_id, session.version, employeeId, session.assignment_id, session.attempt_number,
          scorePercent, earned, bonus, passed ? "passed" : "failed", durationSeconds, JSON.stringify(settingsSnapshot), session.started_at, now);
      const answerInsert = db.prepare("INSERT INTO assessment_answers(attempt_id,question_id,answer_json,is_correct,earned_points) VALUES(?,?,?,?,?)");
      for (const row of resultRows) answerInsert.run(attemptId, row.questionId, JSON.stringify(row.answer), row.correct ? 1 : 0, row.pointsEarned);
      if (assignment.course_type === "route") recordRouteGoalEvidence(db, attemptId, assignment);
      markCountedAttempts(db, session.assessment_id, session.version, employeeId, settings.counted_rule, scope);
      if (bonus > 0) {
        db.prepare("INSERT INTO point_wallets(employee_id,balance,updated_at) VALUES(?,0,?) ON CONFLICT(employee_id) DO NOTHING").run(employeeId, now);
        db.prepare("UPDATE point_wallets SET balance=balance+?,updated_at=? WHERE employee_id=?").run(bonus, now, employeeId);
        balance = Number(db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(employeeId).balance);
        db.prepare(`INSERT INTO points_ledger(id,employee_id,delta,balance_after,event_type,source_event_id,rule_version,rule_snapshot_json,description,occurred_at,created_by)
          VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id("point"), employeeId, bonus, balance, "learning.test.bonus", attemptId,
          session.version, JSON.stringify(settingsSnapshot), `Бонус за тест «${settings.title}»`, now, "learning-api");
      }
      db.prepare("UPDATE assessment_sessions SET status='submitted',submitted_at=? WHERE id=?").run(now, session.id);
      db.prepare(`INSERT INTO integration_outbox(id,destination,event_type,source_event_id,payload_json,status,created_at)
        VALUES(?,?,?,?,?,'queued',?) ON CONFLICT(source_event_id) DO NOTHING`).run(id("outbox"), "integration-gateway", "learning.test.completed", attemptId,
        JSON.stringify({ employeeId, assignmentId: session.assignment_id, assessmentId: session.assessment_id, version: session.version, scorePercent, passed, bonusPoints: bonus }), now);
      audit(db, auth, "learning.assessment.attempt_submitted", "assessment_attempt", attemptId, { assessmentId: session.assessment_id, version: session.version, scorePercent, passed, bonusPoints: bonus });
      if (passed) mechanicPoints = recordMotivationEvent(db, { eventType: "learning.test.passed", employeeId, sourceKey: attemptId,
        context: { courseId: assignment.course_id, assessmentId: session.assessment_id, score: scorePercent,
          firstAttempt: priorSubmissions === 0, assignmentId: assignment.id }, date: now }).points;
      assignmentProgress = recalculateAssignment(db, session.assignment_id, employeeId);
      mechanicPoints += assignmentProgress?.mechanicPoints || 0;
      if (mechanicPoints) balance = Number(db.prepare("SELECT balance FROM point_wallets WHERE employee_id=?").get(employeeId).balance);
      db.exec("COMMIT");
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
    json(res, 201, { attemptId, attempt: session.attempt_number, scorePercent, passed, earnedPoints: earned, totalPoints: total,
      bonusPoints: bonus, mechanicPoints, pointsBalance: balance, durationSeconds, answers: resultRows.map(row => ({ questionId: row.questionId, answer: row.answer,
        correct: row.correct, ...(!independent && { correctAnswers: row.correctAnswers }),
        ...questionOptions(row), pointsEarned: row.pointsEarned })), assignmentProgress });
    return true;
  }

  const attemptsList = pathname.match(/^\/api\/learning\/assessments\/([A-Za-z0-9_-]{1,140})\/attempts$/);
  if (attemptsList && req.method === "GET") {
    const scope = employeeScopeArguments(permissionScope(auth.employee.roles, "results.read"));
    if (!scope) {
      json(res, 403, { error: "Недостаточно прав для просмотра результатов" }); return true;
    }
    const limit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit") || 200)));
    if (!Number.isInteger(limit)) { json(res, 400, { error: "Некорректный размер страницы" }); return true; }
    const rows = db.prepare(`${visibleEmployeesCte}
      SELECT a.id,a.employee_id,e.full_name,e.org_unit_id,a.assignment_id,a.attempt_number,a.version,
      a.score_percent,a.earned_points,a.bonus_points_awarded,a.status,a.counted,a.duration_seconds,a.started_at,a.submitted_at,a.corrected_by,a.correction_reason,a.corrected_at
      FROM assessment_attempts a JOIN visible_employees e ON e.id=a.employee_id WHERE a.assessment_id=?
      ORDER BY a.submitted_at DESC,a.id LIMIT ?`).all(...scope, attemptsList[1], limit);
    json(res, 200, { attempts: rows });
    return true;
  }

  const attemptDetail = pathname.match(/^\/api\/learning\/attempts\/([A-Za-z0-9_-]{1,140})$/);
  if (attemptDetail && req.method === "GET") {
    const attempt = db.prepare(`SELECT a.*,e.full_name,aa.title FROM assessment_attempts a
      JOIN employees e ON e.id=a.employee_id JOIN assessment_versions aa ON aa.assessment_id=a.assessment_id AND aa.version=a.version WHERE a.id=?`).get(attemptDetail[1]);
    if (!attempt || (attempt.employee_id !== employeeId && !canSeeAttempt(db, auth, attempt.employee_id))) { json(res, 404, { error: "Attempt not found" }); return true; }
    const answers = db.prepare(`SELECT ans.question_id,ans.answer_json,ans.is_correct,ans.earned_points,ans.reviewer_comment,
      q.prompt,q.question_type,q.answer_key_json,q.points,q.ordinal,b.question_id AS bank_id,b.question_version
      FROM assessment_answers ans JOIN assessment_questions q ON q.id=ans.question_id
      LEFT JOIN assessment_bank_questions b ON b.snapshot_id=q.id WHERE ans.attempt_id=? ORDER BY q.ordinal`).all(attempt.id)
      .map(row => ({ questionId: row.question_id, questionType:row.question_type, prompt: row.prompt, answer: parseJsonValue(row.answer_json), correct: row.is_correct === null ? null : Boolean(row.is_correct),
        earnedPoints: row.earned_points, points: row.points, reviewerComment: row.reviewer_comment,
        ordinal: row.ordinal, bankQuestionId: row.bank_id, questionVersion: row.question_version,
        ...(attempt.employee_id === employeeId ? {} : { answerKey: parseObject(row.answer_key_json) }) }));
    json(res, 200, { attempt: { id: attempt.id, employeeId: attempt.employee_id,
      employeeName: attempt.full_name, assignmentId: attempt.assignment_id, assessmentId: attempt.assessment_id, title: attempt.title,
      version: attempt.version, attempt: attempt.attempt_number, scorePercent: attempt.score_percent, earnedPoints: attempt.earned_points,
      bonusPoints: attempt.bonus_points_awarded, status: attempt.status, counted: Boolean(attempt.counted), durationSeconds: attempt.duration_seconds,
      settings: parseObject(attempt.settings_snapshot_json), startedAt: attempt.started_at, submittedAt: attempt.submitted_at,
      correctionReason: attempt.correction_reason, correctedAt: attempt.corrected_at }, answers });
    return true;
  }

  const attemptExclude = pathname.match(/^\/api\/learning\/attempts\/([A-Za-z0-9_-]{1,140})\/exclude$/);
  if (attemptExclude && req.method === "POST") {
    if (!hasPermission(auth.employee, "results.correct", { global: true })) { json(res, 403, { error: "Недостаточно прав для исключения попытки." }); return true; }
    const body = await readJson(req, 16 * 1024);
    const reason = String(body.reason || "").trim();
    if (!reason || reason.length > 1000) { json(res, 400, { error: "Укажите основание исключения" }); return true; }
    const now = isoNow();
    try {
      db.exec("BEGIN IMMEDIATE");
      const attempt = db.prepare(`SELECT a.*,v.counted_rule,t.course_id IS NULL AS independent,l.fresh_attempts
        FROM assessment_attempts a JOIN assessment_versions v ON v.assessment_id=a.assessment_id AND v.version=a.version
        JOIN assessments t ON t.id=a.assessment_id LEFT JOIN learning_assignments l ON l.id=a.assignment_id
        WHERE a.id=? AND a.status<>'voided'`).get(attemptExclude[1]);
      if (!attempt) throw Object.assign(new Error("Активная попытка не найдена."),{status:404});
      adjustAttemptBonus(db, auth, attempt, 0, `Отмена бонуса по исключённой попытке ${attempt.attempt_number}: ${reason}`);
      db.prepare("UPDATE assessment_attempts SET bonus_points_awarded=0,counted=0,status='voided',corrected_by=?,correction_reason=?,corrected_at=? WHERE id=?")
        .run(employeeId, reason, now, attempt.id);
      const replacement = restoreCountedAttempt(db,attempt);
      audit(db, auth, "learning.assessment.attempt_excluded", "assessment_attempt", attempt.id, {
        status:"voided", counted:false, previousBonus:attempt.bonus_points_awarded, replacementAttemptId:replacement?.id ?? null,
      }, reason);
      for (const assignmentId of new Set([attempt.assignment_id,replacement?.assignment_id])) {
        if (assignmentId) recalculateAssignment(db,assignmentId,attempt.employee_id,{award:false,correctionActor:auth});
      }
      db.exec("COMMIT");
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
    json(res, 200, { excluded: true, attemptId: attemptExclude[1] });
    return true;
  }

  const attemptCorrection = pathname.match(/^\/api\/learning\/attempts\/([A-Za-z0-9_-]{1,140})\/correction$/);
  if (attemptCorrection && req.method === "POST") {
    if (!hasPermission(auth.employee, "results.correct", { global: true })) { json(res, 403, { error: "Недостаточно прав для корректировки попытки." }); return true; }
    const body = await readJson(req, 16 * 1024);
    const reason = String(body.reason || "").trim();
    const score = Number(body.scorePercent);
    if (!reason || reason.length > 1000 || !Number.isInteger(score) || score < 0 || score > 100) { json(res, 400, { error: "Укажите основание и результат от 0 до 100%" }); return true; }
    const attempt = db.prepare(`SELECT a.*,av.pass_score FROM assessment_attempts a JOIN assessment_versions av
      ON av.assessment_id=a.assessment_id AND av.version=a.version WHERE a.id=?`).get(attemptCorrection[1]);
    if (!attempt || attempt.status === "voided") { json(res, 404, { error: "Active attempt not found" }); return true; }
    const status = score >= attempt.pass_score ? "passed" : "failed";
    const snapshot = parseObject(attempt.settings_snapshot_json);
    const independent = db.prepare("SELECT course_id IS NULL AS independent FROM assessments WHERE id=?").get(attempt.assessment_id).independent;
    const fresh = db.prepare("SELECT fresh_attempts FROM learning_assignments WHERE id=?").get(attempt.assignment_id)?.fresh_attempts;
    const scope = independent || fresh ? attempt.assignment_id : null;
    const earliestAttempt = Number(db.prepare(`SELECT MIN(attempt_number) AS value FROM assessment_attempts
      WHERE assessment_id=? AND version=? AND employee_id=? AND ${assessmentAttemptScope}`)
      .get(attempt.assessment_id, attempt.version, attempt.employee_id, scope, scope, scope).value || 0);
    const condition = snapshot.bonusCondition || "none";
    const bonusEligible = condition === "pass" ? status === "passed"
      : condition === "score90" ? score >= 90
        : condition === "first_try" ? attempt.attempt_number === earliestAttempt && status === "passed" : false;
    const targetBonus = bonusEligible && snapshot.motivationEnabled !== false ? Number(snapshot.bonusPoints || 0) : 0;
    const now = isoNow();
    try {
      db.exec("BEGIN IMMEDIATE");
      adjustAttemptBonus(db, auth, attempt, targetBonus, `Корректировка бонуса по попытке ${attempt.attempt_number}: ${reason}`);
      db.prepare("UPDATE assessment_attempts SET score_percent=?,status=?,bonus_points_awarded=?,counted=?,corrected_by=?,correction_reason=?,corrected_at=? WHERE id=?")
        .run(score, status, targetBonus, body.counted === false ? 0 : 1, employeeId, reason, now, attempt.id);
      audit(db, auth, "learning.assessment.attempt_corrected", "assessment_attempt", attempt.id, { beforeScore: attempt.score_percent, scorePercent: score, status, previousBonus: attempt.bonus_points_awarded, bonus: targetBonus }, reason);
      if (attempt.assignment_id) recalculateAssignment(db, attempt.assignment_id, attempt.employee_id, { award: false, correctionActor: auth });
      db.exec("COMMIT");
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
    json(res, 200, { corrected: true, attemptId: attempt.id, scorePercent: score, status });
    return true;
  }

  json(res, 404, { error: "Learning endpoint not found" });
  return true;
}
