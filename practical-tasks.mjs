import { createHash, randomUUID } from "node:crypto";
import { canManageEmployee } from "./learning-api.mjs";
import { hasPermission } from "./portal-permissions.mjs";
import { companyTimeZone, formatCompanyMinute, parseCompanyMinute } from "./company-calendar.mjs";
import { motivationEnabled, recordMotivationEvent, taskAcceptance } from "./motivation-api.mjs";
import { publishPortalNotification } from "./notification-api.mjs";
import { safeMaterialName, validMaterialHeader } from "./material-validation.mjs";
import { pausedWeeklyEmployees } from "./learning-weekly-pauses.mjs";

const base = "/api/portal/tasks";
const photoLimit = 5 * 1024 * 1024;
const photoTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const pageSize = 30;
const clean = value => typeof value === "string" ? value.trim() : "";
const fail = (status, message) => Object.assign(new Error(message), { status });
const nowIso = () => new Date().toISOString();
const deadlineDate = new Intl.DateTimeFormat("ru-RU",{dateStyle:"short",timeStyle:"short",timeZone:companyTimeZone});

function transaction(db, operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function auditTask(db, auth, action, id, info, now) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,?,'practical_task',?,?,?)`)
    .run(randomUUID(), auth.employee.id, auth.employee.employeeNumber, action, id, JSON.stringify(info), now);
}

const taskTitle = "COALESCE(json_extract(w.snapshot_json,'$.title'),t.title)";
const taskDue = "COALESCE(w.due_at,t.due_at)";
const taskStatus = "(CASE WHEN w.excluded_at IS NOT NULL THEN 'archived' WHEN w.assignment_id IS NOT NULL THEN 'published' ELSE t.status END)";
const taskLink = "LEFT JOIN learning_weekly_cases w ON w.assignment_id=a.id";
const assignmentColumns = `a.id,a.task_id,a.employee_id,a.assigned_at,a.status,a.current_submission_id,a.awarded_points,
  ${taskTitle} AS title,${taskStatus} AS task_status,${taskDue} AS due_at,s.submitted_at,
  e.full_name,u.name AS org_name,w.exclusion_reason,w.assignment_id IS NOT NULL AS weekly_case`;
const assignmentJoin = `
  FROM practical_task_assignments a JOIN practical_tasks t ON t.id=a.task_id
  JOIN employees e ON e.id=a.employee_id LEFT JOIN org_units u ON u.id=e.org_unit_id
  ${taskLink}
  LEFT JOIN practical_task_submissions s ON s.id=a.current_submission_id`;

function assignment(db, id) {
  const row = db.prepare(`SELECT ${assignmentColumns},COALESCE(json_extract(w.snapshot_json,'$.instructions'),t.instructions) AS instructions,
    COALESCE(json_extract(w.snapshot_json,'$.photoRequired'),t.photo_required) AS photo_required,
    COALESCE(json_extract(w.snapshot_json,'$.rewardPoints'),t.reward_points) AS reward_points,
    COALESCE(json_extract(w.snapshot_json,'$.successCriteria'),t.success_criteria) AS success_criteria,
    s.review_note
    ${assignmentJoin} WHERE a.id=?`).get(id);
  if (!row) throw fail(404, "Задание недоступно.");
  return row;
}

function canReviewTasks(auth) {
  return hasPermission(auth?.employee, "tasks.manage", { global: true }) || hasPermission(auth?.employee, "tasks.review");
}

function canReview(db, auth, row) {
  return row.employee_id !== auth.employee.id && (hasPermission(auth.employee, "tasks.manage", { global: true }) ||
    canManageEmployee(db, auth, row.employee_id, "tasks.review"));
}

function taskFields(db, body, current) {
  const title = clean(body?.title), instructions = clean(body?.instructions);
  const org = clean(body?.orgUnitId) || null;
  const due = clean(body?.dueAt);
  const dueAt = due ? parseCompanyMinute(due) : null;
  const { photoRequired, rewardPoints } = body || {};
  const deliveryMode = body?.deliveryMode ?? current?.delivery_mode ?? "audience";
  const weekly = deliveryMode === "weekly";
  const estimatedMinutes = weekly ? body?.estimatedMinutes ?? current?.estimated_minutes : null;
  const successCriteria = weekly ? clean(body?.successCriteria ?? current?.success_criteria) : null;
  if (!title || title.length > 160 || !instructions || instructions.length > 5000 || (due && !dueAt)
    || typeof photoRequired !== "boolean" || !Number.isSafeInteger(rewardPoints) || rewardPoints < 0 || rewardPoints > 100000) {
    throw fail(400, "Проверьте название, инструкцию, срок и награду от 0 до 100 000 баллов.");
  }
  if (!["audience","weekly"].includes(deliveryMode) || weekly && (!Number.isInteger(estimatedMinutes) ||
    estimatedMinutes<1 || estimatedMinutes>480 || !successCriteria || successCriteria.length>2000)) {
    throw fail(400,"Для учебного кейса укажите критерии приёмки и длительность от 1 до 480 минут.");
  }
  if (org && !db.prepare("SELECT 1 FROM org_units WHERE id=? AND active=1").get(org)) throw fail(400, "Выберите действующее подразделение.");
  return { title,instructions,org,dueAt:weekly ? null : dueAt,photoRequired:Number(photoRequired),rewardPoints,
    deliveryMode,estimatedMinutes,successCriteria };
}

function saveTask(db, auth, body, id = null) {
  return transaction(db, () => {
    const current = id ? db.prepare("SELECT delivery_mode,estimated_minutes,success_criteria FROM practical_tasks WHERE id=?").get(id) : null;
    const { title,instructions,org,dueAt,photoRequired,rewardPoints,deliveryMode,estimatedMinutes,successCriteria } = taskFields(db,body,current);
    const now = nowIso();
    if (!id) {
      id = randomUUID();
      db.prepare(`INSERT INTO practical_tasks(id,title,instructions,org_unit_id,due_at,photo_required,reward_points,
        delivery_mode,estimated_minutes,success_criteria,status,created_by,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,'draft',?,?,?)`).run(id,title,instructions,org,dueAt,photoRequired,rewardPoints,
        deliveryMode,estimatedMinutes,successCriteria,auth.employee.id,now,now);
    } else {
      const change = db.prepare(`UPDATE practical_tasks SET title=?,instructions=?,org_unit_id=?,due_at=?,photo_required=?,reward_points=?,
        delivery_mode=?,estimated_minutes=?,success_criteria=?,revision=revision+1,updated_at=?
        WHERE id=? AND status='draft' AND revision=?`).run(title,instructions,org,dueAt,photoRequired,rewardPoints,
        deliveryMode,estimatedMinutes,successCriteria,now,id,body.revision ?? null);
      if (!change.changes) throw fail(409, "Черновик изменился или опубликован. Обновите список.");
    }
    auditTask(db, auth, "task.draft_saved", id, { title,org,dueAt,rewardPoints,deliveryMode }, now);
    return { id };
  });
}

function publishTask(db, auth, task, now) {
  if (task.due_at && task.due_at <= now) throw fail(409, "Срок сдачи уже прошёл. Измените черновик.");
  const audience = db.prepare(`WITH RECURSIVE units(id) AS (
      SELECT id FROM org_units WHERE id=? AND active=1
      UNION SELECT u.id FROM org_units u JOIN units ON u.parent_id=units.id WHERE u.active=1
    ) SELECT id FROM employees WHERE employment_status='active'
      AND (? IS NULL OR org_unit_id IN (SELECT id FROM units))`).all(task.org_unit_id, task.org_unit_id);
  if (!audience.length) throw fail(409, "В выбранном подразделении нет действующих сотрудников.");
  const insert = db.prepare("INSERT INTO practical_task_assignments(id,task_id,employee_id,assigned_at,status) VALUES(?,?,?,?,'assigned')");
  for (const employee of audience) {
    const assignmentId=randomUUID();
    insert.run(assignmentId, task.id, employee.id, now);
    publishPortalNotification(db, { employeeId: employee.id, category: "tasks", source: task.id, title: "Назначено задание",
      body: task.title, view: "tasks", taskAssignmentId:assignmentId, now });
  }
  return audience.length;
}

function transitionTask(db, auth, id, action, revision) {
  return transaction(db, () => {
    const task = db.prepare("SELECT * FROM practical_tasks WHERE id=?").get(id);
    if (!task) throw fail(404, "Задание не найдено.");
    const states = { publish: ["draft", "published"], archive: ["published", "archived"], restore: ["archived", "published"] };
    const [from, status] = states[action];
    if (task.status !== from || revision !== task.revision) throw fail(409, "Задание уже изменилось. Обновите список.");
    const now = nowIso();
    const assigned = action === "publish" && task.delivery_mode === "audience" ? publishTask(db, auth, task, now) : 0;
    db.prepare("UPDATE practical_tasks SET status=?,revision=revision+1,updated_at=? WHERE id=?").run(status, now, id);
    auditTask(db, auth, `task.${action}`, id, { status, assigned }, now);
    return { status, assigned };
  });
}

async function readSubmission(req, readBytes) {
  const type = String(req.headers["content-type"] || "");
  if (!/^multipart\/form-data\s*;/i.test(type)) throw fail(415, "Отправьте ответ через форму задания.");
  const limit = photoLimit + 32768;
  if (Number(req.headers["content-length"]) > limit) throw fail(413, "Размер фото не должен превышать 5 МБ.");
  const body = await readBytes(req, limit);
  let form;
  try { form = await new Response(body, { headers: { "Content-Type": type } }).formData(); }
  catch { throw fail(400, "Не удалось прочитать ответ. Выберите фото заново."); }
  const answer = clean(form.get("answer"));
  const key = form.get("requestKey");
  const file = form.get("photo");
  if (typeof key !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(key) || answer.length > 4000 || typeof file === "string") {
    throw fail(400, "Проверьте ответ. Комментарий должен содержать до 4000 символов.");
  }
  let photo = null;
  if (file?.size) {
    if (file.size > photoLimit) throw fail(413, "Размер фото не должен превышать 5 МБ.");
    const { name, extension, mediaType } = safeMaterialName(file.name);
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!photoTypes.has(mediaType) || !validMaterialHeader(extension, bytes)) throw fail(415, "Приложите фотографию в JPG, PNG или WebP.");
    photo = { name, mediaType, bytes };
  }
  const digest = createHash("sha256").update(JSON.stringify([answer, photo?.name, photo?.mediaType])).update(photo?.bytes || "").digest("hex");
  return { answer, key, photo, digest };
}

function submitTask(db, auth, id, entry) {
  return transaction(db, () => {
    const row = assignment(db, id);
    if (row.employee_id !== auth.employee.id) throw fail(404, "Задание недоступно.");
    const previous = db.prepare("SELECT id,request_sha256 FROM practical_task_submissions WHERE assignment_id=? AND request_key=?").get(id, entry.key);
    if (previous) {
      if (previous.request_sha256 !== entry.digest) throw fail(409, "Ответ по этому запросу уже сохранён с другим содержимым.");
      return { id: previous.id, replay: true };
    }
    if (row.task_status !== "published" || !["assigned", "returned"].includes(row.status)) throw fail(409, "Это задание сейчас не принимает ответы.");
    if (row.photo_required && !entry.photo) throw fail(400, "Для этого задания нужно приложить фото.");
    if (!entry.answer && !entry.photo) throw fail(400, "Добавьте комментарий или фото.");
    const submissionId = randomUUID(), now = nowIso();
    db.prepare("INSERT INTO practical_task_submissions(id,assignment_id,request_key,request_sha256,answer,submitted_at) VALUES(?,?,?,?,?,?)")
      .run(submissionId, id, entry.key, entry.digest, entry.answer, now);
    if (entry.photo) db.prepare("INSERT INTO practical_task_photos VALUES(?,?,?,?)")
      .run(submissionId, entry.photo.name, entry.photo.mediaType, entry.photo.bytes);
    db.prepare("UPDATE practical_task_assignments SET status='submitted',current_submission_id=? WHERE id=?").run(submissionId, id);
    auditTask(db, auth, "task.submitted", row.task_id, { assignmentId: id, submissionId, hasPhoto: Boolean(entry.photo) }, now);
    return { id: submissionId, replay: false };
  });
}

function awardTask(db, auth, row, now) {
  if (!row.reward_points || !motivationEnabled(db)) return 0;
  const { balance } = db.prepare(`INSERT INTO point_wallets(employee_id,balance,updated_at) VALUES(?,?,?)
    ON CONFLICT(employee_id) DO UPDATE SET balance=balance+excluded.balance,updated_at=excluded.updated_at RETURNING balance`)
    .get(row.employee_id, row.reward_points, now);
  db.prepare(`INSERT INTO points_ledger(id,employee_id,delta,balance_after,event_type,source_event_id,description,occurred_at,created_by)
    VALUES(?,?,?,?,'task.approved',?,?,?,?)`)
    .run(randomUUID(), row.employee_id, row.reward_points, balance, `task:${row.id}`, row.title, now, auth.employee.id);
  return row.reward_points;
}

function reviewTask(db, auth, id, body) {
  return transaction(db, () => {
    const row = assignment(db, id);
    if (!canReview(db, auth, row)) throw fail(404, "Задание недоступно для проверки.");
    const status = body?.decision;
    const note = clean(body?.note);
    if (!["returned", "approved"].includes(status) || note.length > 2000 || (status === "returned" && !note)) {
      throw fail(400, "Выберите решение. Для доработки добавьте комментарий.");
    }
    if (row.status === status && row.current_submission_id === body.submissionId && row.review_note === note) {
      return { status, awardedPoints: row.awarded_points };
    }
    if (row.exclusion_reason) throw fail(409,"Кейс исключён из недельного пакета.");
    if (row.status !== "submitted" || row.current_submission_id !== body.submissionId) throw fail(409, "Ответ уже изменился. Обновите список.");
    if (status === "returned" && row.task_status === "archived") throw fail(409, "Восстановите задание из архива перед отправкой на доработку.");
    const now = nowIso();
    let points = 0;
    if (status === "approved") {
      points = awardTask(db, auth, row, now);
      points += recordMotivationEvent(db, { eventType: taskAcceptance, employeeId: row.employee_id, sourceKey: row.id,
        context: { taskId: row.task_id }, recordedBy: auth.employee.id, date: now }).points;
    }
    db.prepare("UPDATE practical_task_submissions SET review_status=?,reviewer_id=?,reviewed_at=?,review_note=? WHERE id=?")
      .run(status, auth.employee.id, now, note, row.current_submission_id);
    db.prepare("UPDATE practical_task_assignments SET status=?,awarded_points=? WHERE id=?").run(status, points, id);
    auditTask(db, auth, "task.reviewed", row.task_id, { assignmentId: id, submissionId: row.current_submission_id, status, points }, now);
    publishPortalNotification(db, { employeeId: row.employee_id, category: "tasks", source: `review:${row.current_submission_id}`,
      title: status === "approved" ? "Задание принято" : "Задание возвращено на доработку", body: row.title, view: "tasks",
      taskAssignmentId:row.id, now });
    return { status, awardedPoints: points };
  });
}

function reviewQueue(db, auth, status, offset) {
  if (!canReviewTasks(auth)) throw fail(403, "Нет прав на проверку заданий.");
  const statuses = ["submitted", "returned", "approved"];
  if (!statuses.includes(status)) throw fail(400, "Проверьте фильтр по статусу.");
  const ids = db.prepare("SELECT DISTINCT employee_id FROM practical_task_assignments WHERE status=? AND employee_id<>?")
    .all(status, auth.employee.id).filter(row => canReview(db, auth, row)).map(row => row.employee_id);
  return db.prepare(`SELECT ${assignmentColumns} ${assignmentJoin} WHERE a.status=? AND w.excluded_at IS NULL AND a.employee_id IN (SELECT value FROM json_each(?))
    ORDER BY COALESCE(s.reviewed_at,s.submitted_at) DESC,a.id LIMIT ? OFFSET ?`).all(status, JSON.stringify(ids), pageSize + 1, offset);
}

function offsetOf(url) {
  const offset = Number(url.searchParams.get("offset") || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw fail(400, "Некорректная страница.");
  return offset;
}

function page(rows, offset) {
  return { items: rows.slice(0, pageSize), next: rows.length > pageSize ? offset + pageSize : null };
}

export function staffTaskSummary(db, employeeId, now = nowIso()) {
  return db.prepare(`SELECT count(*) AS total, count(*) FILTER (WHERE a.status='approved') AS completed,
    count(*) FILTER (WHERE a.status IN ('assigned','returned')) AS open,
    count(*) FILTER (WHERE a.status='submitted') AS underReview,
    count(*) FILTER (WHERE a.status IN ('assigned','returned') AND ${taskDue}<=?) AS overdue
    FROM practical_task_assignments a JOIN practical_tasks t ON t.id=a.task_id ${taskLink}
    WHERE a.employee_id=? AND ${taskStatus}='published'`).get(now, employeeId);
}

export function pendingStaffTasks(db, employeeId) {
  return db.prepare(`SELECT a.id,${taskTitle} AS title,a.assigned_at AS occurredAt,${taskDue} AS dueAt,a.status
    FROM practical_task_assignments a JOIN practical_tasks t ON t.id=a.task_id ${taskLink}
    WHERE a.employee_id=? AND a.status IN ('assigned','returned') AND ${taskStatus}='published'`).all(employeeId);
}

export function runPracticalTaskReminders(db, now = nowIso()) {
  const until=new Date(Date.parse(now)+48*60*60*1000).toISOString();
  const eligible=db.prepare(`SELECT a.id,a.employee_id,${taskTitle} AS title,${taskDue} AS due_at,${taskDue}<=:now AS overdue,
      w.assignment_id IS NOT NULL AS weekly
    FROM practical_tasks t JOIN practical_task_assignments a ON a.task_id=t.id JOIN employees e ON e.id=a.employee_id ${taskLink}
    WHERE ${taskStatus}='published' AND ${taskDue} IS NOT NULL AND ${taskDue}<=:until AND e.employment_status='active'
      AND a.status IN ('assigned','returned')
      AND (w.assignment_id IS NULL OR a.employee_id NOT IN (SELECT value FROM json_each(:paused)))
      AND ((${taskDue}<=:now AND a.overdue_notice_at IS NULL) OR (${taskDue}>:now AND a.due_notice_at IS NULL))
    ORDER BY due_at,t.id,a.id LIMIT 150`);
  const args={now,until,paused:JSON.stringify(pausedWeeklyEmployees(db,now))};
  if (!eligible.get(args)) return;
  transaction(db,()=>{
    const markDue=db.prepare("UPDATE practical_task_assignments SET due_notice_at=? WHERE id=?");
    const markOverdue=db.prepare("UPDATE practical_task_assignments SET overdue_notice_at=? WHERE id=?");
    for (const row of eligible.all(args)) {
      const phase=row.overdue?"overdue":"due";
      publishPortalNotification(db,{
        employeeId:row.employee_id, category:"tasks", source:`deadline:${row.id}:${phase}${row.weekly ? ":"+row.due_at : ""}`,
        title:row.overdue?"Срок сдачи задания прошёл":"Скоро срок сдачи задания",
        body:`«${row.title}». Срок по Алматы — ${deadlineDate.format(new Date(row.due_at))}.`,
        view:"tasks", taskAssignmentId:row.id, now,
      });
      (row.overdue?markOverdue:markDue).run(now,row.id);
    }
  });
}

export async function handlePracticalTasks({ db, req, res, url, auth, json, readJson, readBytes, recheck }) {
  if (!auth) throw fail(401, "Войдите в портал.");
  const { pathname } = url;
  const method = req.method;
  if (pathname === base && method === "GET") {
    const offset = offsetOf(url);
    const rows = db.prepare(`SELECT ${assignmentColumns} ${assignmentJoin} WHERE a.employee_id=?
      ORDER BY CASE a.status WHEN 'returned' THEN 0 WHEN 'assigned' THEN 1 WHEN 'submitted' THEN 2 ELSE 3 END,a.assigned_at DESC,a.id LIMIT ? OFFSET ?`)
      .all(auth.employee.id, pageSize + 1, offset);
    return json(res, 200, { ...page(rows, offset), canReview: Boolean(canReviewTasks(auth)) });
  }
  if (pathname === `${base}/review` && method === "GET") {
    const offset = offsetOf(url);
    return json(res, 200, page(reviewQueue(db, auth, url.searchParams.get("status") || "submitted", offset), offset));
  }
  const item = /^\/api\/portal\/tasks\/assignments\/([a-f0-9-]+)(?:\/(submit|review))?$/.exec(pathname);
  if (item && method === "GET" && !item[2]) {
    const row = assignment(db, item[1]);
    if (row.employee_id !== auth.employee.id && !canReview(db, auth, row)) throw fail(404, "Задание недоступно.");
    const history = db.prepare(`SELECT s.id,s.answer,s.submitted_at,s.review_status,s.review_note,s.reviewed_at,
      EXISTS(SELECT 1 FROM practical_task_photos f WHERE f.submission_id=s.id) AS has_photo
      FROM practical_task_submissions s WHERE s.assignment_id=? ORDER BY s.rowid DESC`).all(row.id);
    return json(res, 200, { assignment: row, history });
  }
  if (item && method === "POST" && item[2] === "submit") {
    if (assignment(db, item[1]).employee_id !== auth.employee.id) throw fail(404, "Задание недоступно.");
    const input = await readSubmission(req, readBytes);
    const current = recheck();
    if (!current) throw fail(401, "Войдите в портал.");
    const result = submitTask(db, current, item[1], input);
    return json(res, result.replay ? 200 : 201, result);
  }
  if (item && method === "POST" && item[2] === "review") {
    if (!canReviewTasks(auth)) throw fail(403, "Нет прав на проверку заданий.");
    const body = await readJson(req, 16384);
    const current = recheck();
    if (!canReviewTasks(current)) throw fail(403, "Нет прав на проверку заданий.");
    return json(res, 200, reviewTask(db, current, item[1], body));
  }
  const photo = /^\/api\/portal\/tasks\/photos\/([a-f0-9-]+)$/.exec(pathname);
  if (photo && method === "GET") {
    const link = db.prepare(`SELECT a.employee_id FROM practical_task_submissions s JOIN practical_task_assignments a ON a.id=s.assignment_id WHERE s.id=?`).get(photo[1]);
    if (!link || (link.employee_id !== auth.employee.id && !canReview(db, auth, link))) throw fail(404, "Фото недоступно.");
    const file = db.prepare("SELECT * FROM practical_task_photos WHERE submission_id=?").get(photo[1]);
    if (!file) throw fail(404, "Фото недоступно.");
    const name = encodeURIComponent(file.filename).replace(/'/g, "%27");
    res.writeHead(200, { "Content-Type": file.media_type, "Content-Length": file.bytes.length,
      "Content-Disposition": `inline; filename*=UTF-8''${name}`, "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'", "Referrer-Policy": "no-referrer" });
    return res.end(file.bytes);
  }

  const manage = `${base}/manage`;
  const action = /^\/api\/portal\/tasks\/manage\/([a-f0-9-]+)(?:\/(publish|archive|restore))?$/.exec(pathname);
  if (pathname !== manage && !action) throw fail(404, "Раздел заданий не найден.");
  if (!hasPermission(auth?.employee, "tasks.manage", { global: true })) throw fail(403, "Требуются права менеджера обучения.");
  if (pathname === manage && method === "GET") {
    const offset = offsetOf(url);
    const rows = db.prepare(`SELECT t.*,u.name AS org_name,(SELECT count(*) FROM practical_task_assignments a WHERE a.task_id=t.id) AS assigned
      FROM practical_tasks t LEFT JOIN org_units u ON u.id=t.org_unit_id ORDER BY t.updated_at DESC,t.id LIMIT ? OFFSET ?`).all(pageSize + 1, offset)
      .map(row => ({ ...row, dueLocal: row.due_at ? formatCompanyMinute(row.due_at) : "" }));
    const units = db.prepare("SELECT id,name FROM org_units WHERE active=1 ORDER BY name,id").all();
    return json(res, 200, { ...page(rows, offset), units });
  }
  const create = pathname === manage && method === "POST";
  const edit = action && !action[2] && method === "PUT";
  const change = action?.[2] && method === "POST";
  if (!create && !edit && !change) throw fail(404, "Действие с заданием не найдено.");
  const body = await readJson(req, 32768);
  const current = recheck();
  if (!hasPermission(current?.employee, "tasks.manage", { global: true })) throw fail(403, "Требуются права менеджера обучения.");
  const result = change ? transitionTask(db, current, action[1], action[2], body?.revision)
    : saveTask(db, current, body, action?.[1]);
  return json(res, create ? 201 : 200, result);
}
