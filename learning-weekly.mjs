import { canManageEmployee, canStartLearning, publishedCourse } from "./learning-api.mjs";
import { parseCompanyMinute } from "./company-calendar.mjs";
import { employeeWeeklyHistory, learningWeek, weeklyLearningMetrics, weeklyPackage } from "./learning-weekly-metrics.mjs";
import { hasPermission } from "./portal-permissions.mjs";
import { publishWeeklyAssignments } from "./learning-weekly-publication.mjs";
import { readWeeklySchedule, handleWeeklySchedule, weeklySchedulePaused } from "./learning-weekly-schedule.mjs";
import { handleWeeklyReview } from "./learning-weekly-review.mjs";
import { handleWeeklyLaunches } from "./learning-weekly-launch.mjs";
import { closeExcludedWeeklyAssignments } from "./learning-weekly-withdrawal.mjs";

const base = "/api/learning/manage/weekly";
const failure = (status,message) => Object.assign(new Error(message),{status});
const identifier = /^[A-Za-z0-9_-]{1,140}$/;

function managedEmployee(db, actor, id) {
  if (typeof id !== "string" || !identifier.test(id) || !canManageEmployee(db,actor,id)) {
    throw failure(404,"Сотрудник недоступен.");
  }
  const employee = db.prepare("SELECT id,employment_status FROM employees WHERE id=?").get(id);
  if (!employee) throw failure(404,"Сотрудник недоступен.");
  return employee;
}

function recordedWeek(value, now) {
  if (value == null) return learningWeek(now);
  const date = parseCompanyMinute(`${value}T12:00`);
  if (!date || date > now && learningWeek(date).start !== learningWeek(now).start) {
    throw failure(400,"Выберите начавшуюся учебную неделю.");
  }
  const week = learningWeek(date);
  if (value !== week.localStart) throw failure(400,"Укажите дату понедельника.");
  return week;
}

function createWeeklyPackage(db, actor, input, now) {
  const employee = managedEmployee(db,actor,input?.employeeId);
  const week = recordedWeek(input?.week,now);
  const blocks = input?.blocks;
  if (!Array.isArray(blocks) || blocks.length < 1 || blocks.length > 2 ||
    blocks[0]?.kind !== "main" || blocks[0]?.required !== true ||
    (blocks.length === 2 && !["review","quarterly"].includes(blocks[1]?.kind)) ||
    blocks.some(block => typeof block.courseId !== "string" || !identifier.test(block.courseId) ||
      !Number.isSafeInteger(block.version) || block.version < 1 || typeof block.required !== "boolean") ||
    new Set(blocks.map(block => block.courseId)).size !== blocks.length) {
    throw failure(400,"Выберите основной маршрут и при необходимости отдельный маршрут проверки.");
  }
  const existing = weeklyPackage(db,employee.id,week);
  if (existing.id) {
    const same = blocks.length === existing.blocks.length && blocks.every((block,index) => {
      const saved = existing.blocks[index];
      return block.kind === saved.kind && block.courseId === saved.courseId && block.version === saved.version && Number(block.required) === saved.required;
    });
    if (!same) throw failure(409,"Пакет этой недели уже опубликован.");
    return { ...existing, replay:true };
  }
  if (week.start !== learningWeek(now).start || employee.employment_status !== "active") {
    throw failure(409,"Назначить пакет можно действующему сотруднику на текущую неделю.");
  }
  if (weeklySchedulePaused(readWeeklySchedule(db),week,employee.id,db)) {
    throw failure(409,"На выбранную неделю для сотрудника действует учебная пауза.");
  }
  for (const block of blocks) {
    const course = publishedCourse(db,block.courseId);
    if (course?.course_type !== "route" || course.version !== block.version || !canStartLearning(db,employee.id,course.id,course.version)) {
      throw failure(409,"Маршрут или его версия недоступны сотруднику. Проверьте выбранное обучение.");
    }
  }
  publishWeeklyAssignments(db,{employeeId:employee.id,week,blocks,actorId:actor.employee.id,now});
  return { ...weeklyPackage(db,employee.id,week), replay:false };
}

export async function handleWeeklyLearning({ db, req, res, url, json, readJson, recheck }) {
  const actor = recheck();
  if (!actor) throw failure(401,"Войдите в портал.");
  const now = new Date().toISOString();
  const review = /^\/api\/learning\/weekly\/reviews\/([0-9a-f-]{36})$/.exec(url.pathname);
  if (review) return handleWeeklyReview({ db,req,res,json,readJson,recheck,actor,packageId:review[1] });
  if (url.pathname === "/api/learning/weekly" && req.method === "GET") {
    const employeeId = actor.employee.id;
    const packageId = url.searchParams.get("packageId");
    if (packageId !== null && !identifier.test(packageId)) throw failure(400,"Некорректный ID учебного пакета.");
    const metrics = weeklyLearningMetrics(db,employeeId,now);
    metrics.week.paused = weeklySchedulePaused(readWeeklySchedule(db),metrics.week,employeeId,db);
    if (packageId && ![metrics.week,...metrics.week.carried].some(pack=>pack.id === packageId && pack.publishedAt <= now)) {
      const previous = db.prepare(`SELECT week_start FROM learning_weekly_packages
        WHERE id=? AND employee_id=? AND published_at<=?`).get(packageId,employeeId,now);
      const pack = previous && weeklyPackage(db,employeeId,learningWeek(previous.week_start));
      metrics.requestedPackage = pack ? { ...pack, closed:pack.effectiveUntil <= now } : null;
    }
    return json(res,200,metrics);
  }
  if (url.pathname === "/api/learning/weekly/history" && req.method === "GET") {
    const before = recordedWeek(url.searchParams.get("before"),now);
    return json(res,200,employeeWeeklyHistory(db,actor.employee.id,now,before));
  }
  if (url.pathname === base+"/schedule" || url.pathname === base+"/schedule/preview") {
    return handleWeeklySchedule({ db,req,res,json,readJson,recheck,actor,now,preview:url.pathname.endsWith("/preview") });
  }
  if (url.pathname === base+"/launches" || url.pathname.startsWith(base+"/launches/")) {
    return handleWeeklyLaunches({ db,req,res,url,json,readJson,recheck,actor,now });
  }
  if (!hasPermission(actor.employee,"learning.assign")) throw failure(403,"Недостаточно прав для управления учебными пакетами.");
  if (url.pathname === base+"/options" && req.method === "GET") {
    const routes = db.prepare(`SELECT c.id,v.version,v.title FROM courses c JOIN course_versions v ON v.course_id=c.id
      AND v.version=(SELECT MAX(p.version) FROM course_versions p WHERE p.course_id=c.id AND p.published_at IS NOT NULL)
      WHERE c.course_type='route' AND c.status<>'archived' ORDER BY v.title,c.id`).all();
    return json(res,200,{ routes, week:learningWeek(now) });
  }
  if (url.pathname === base && req.method === "GET") {
    const employee = managedEmployee(db,actor,url.searchParams.get("employeeId"));
    return json(res,200,weeklyPackage(db,employee.id,recordedWeek(url.searchParams.get("week"),now)));
  }
  if (req.method !== "POST") throw failure(404,"Действие не найдено.");
  const input = await readJson(req,8*1024);
  const current = recheck();
  if (current?.employee.id !== actor.employee.id || !hasPermission(current.employee,"learning.assign")) {
    throw failure(403,"Доступ к управлению изменился.");
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    let payload;
    if (url.pathname === base) {
      payload = createWeeklyPackage(db,current,input,now);
    } else if (url.pathname === base+"/exclude") {
      const reason = typeof input?.reason === "string" ? input.reason.trim() : "";
      const isReview = typeof input?.reviewId === "string";
      const isCase = typeof input?.caseId === "string";
      const id = isReview ? input.reviewId : isCase ? input.caseId : input?.assignmentId;
      if (!reason || reason.length > 500 || typeof id !== "string" || !identifier.test(id)) {
        throw failure(400,"Укажите причину исключения блока.");
      }
      const table = isReview ? "learning_weekly_reviews" : isCase ? "learning_weekly_cases" : "learning_weekly_blocks";
      const column = isReview ? "package_id" : "assignment_id";
      const block = db.prepare(`SELECT p.id,p.employee_id,b.exclusion_reason FROM ${table} b
        JOIN learning_weekly_packages p ON p.id=b.package_id WHERE b.${column}=?`).get(id);
      if (!block) throw failure(404,"Учебный блок недоступен.");
      managedEmployee(db,current,block.employee_id);
      if (block.exclusion_reason && block.exclusion_reason !== reason) throw failure(409,"Блок уже исключён.");
      db.prepare(`UPDATE ${table} SET excluded_at=?,excluded_by=?,exclusion_reason=?
        WHERE ${column}=? AND excluded_at IS NULL`).run(now,current.employee.id,reason,id);
      if (table === "learning_weekly_blocks") closeExcludedWeeklyAssignments(db,id);
      payload = { excluded:true };
    } else throw failure(404,"Действие не найдено.");
    db.exec("COMMIT");
    return json(res,payload.replay === false ? 201 : 200,payload);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
