const availableRoutes = `SELECT c.id,cv.version,cv.title,cv.description
  FROM courses c JOIN course_versions cv ON cv.course_id=c.id AND cv.version=(
    SELECT MAX(v.version) FROM course_versions v WHERE v.course_id=c.id AND v.published_at IS NOT NULL
  ) WHERE c.course_type='route' AND c.status<>'archived'
    AND (CASE WHEN json_valid(cv.metadata_json) THEN json_type(cv.metadata_json,'$.selfStudy') END)='true'`;
const fail = (status,message) => Object.assign(new Error(message),{status});

function studyCycle(db,employeeId) {
  return db.prepare(`SELECT id,occurred_at FROM audit_log WHERE object_type='employee' AND object_id=?
    AND action='employee.roster_returned' AND json_extract(after_json,'$.mode')='restart'
    ORDER BY occurred_at DESC,id DESC LIMIT 1`).get(employeeId);
}

function findCurrentAssignment(db,employeeId,since) {
  const select = db.prepare(`SELECT id,status,self_started AS selfStarted FROM learning_assignments
    WHERE employee_id=? AND course_id=? AND course_version=? AND assigned_at>=?
      AND parent_assignment_id IS NULL AND status<>'cancelled'
    ORDER BY status='completed',self_started,assigned_at DESC,id LIMIT 1`);
  return course=>select.get(employeeId,course.id,course.version,since);
}

export async function handleSelfStudy({db,req,res,url,json,readJson,recheck,employeeId,canStartLearning,createAssignmentTree}) {
  if (url.pathname === "/api/learning/self-study" && req.method === "GET") {
    const offset = Number(url.searchParams.get("offset") || 0);
    if (!Number.isSafeInteger(offset) || offset<0) throw fail(400,"Проверьте страницу учебных маршрутов.");
    const search = String(url.searchParams.get("q") || "").trim().slice(0,150).toLocaleLowerCase("ru");
    const pageSize = 12;
    const currentAssignment = findCurrentAssignment(db,employeeId,studyCycle(db,employeeId)?.occurred_at ?? "");
    const items = [];
    let index = 0;
    for (const route of db.prepare(`${availableRoutes} ORDER BY cv.title,c.id`).iterate()) {
      if (search && !`${route.title} ${route.description ?? ""}`.toLocaleLowerCase("ru").includes(search)) continue;
      if (!canStartLearning(db,employeeId,route.id,route.version) || index++ < offset) continue;
      items.push({...route,assignment:currentAssignment(route) ?? null});
      if (items.length>pageSize) break;
    }
    return json(res,200,{items:items.slice(0,pageSize),nextOffset:items.length>pageSize ? offset+pageSize : null,
      previousOffset:offset>0 ? Math.max(0,offset-pageSize) : null});
  }

  const start = /^\/api\/learning\/self-study\/([A-Za-z0-9_-]{1,140})\/start$/.exec(url.pathname);
  if (!start || req.method!=="POST") throw fail(404,"Действие недоступно.");
  const input = await readJson(req,1024);
  if (!Number.isSafeInteger(input?.version) || input.version<1) throw fail(400,"Обновите список учебных маршрутов.");
  if (recheck()?.employee.id!==employeeId) throw fail(401,"Войдите в портал.");

  db.exec("BEGIN IMMEDIATE");
  let result;
  try {
    const route = db.prepare(`${availableRoutes} AND c.id=?`).get(start[1]);
    if (!route || !canStartLearning(db,employeeId,route.id,route.version)) throw fail(404,"Учебный маршрут недоступен.");
    if (route.version!==input.version) throw fail(409,"Маршрут обновился. Откройте его актуальную версию.");
    const cycle = studyCycle(db,employeeId);
    const existing = findCurrentAssignment(db,employeeId,cycle?.occurred_at ?? "")(route);
    if (existing) {
      result = {assignmentId:existing.id,created:false};
    } else {
      const now = new Date().toISOString();
      const eventId = `self-study:${route.id}:${route.version}:${cycle?.id ?? "initial"}`;
      const assignmentId = createAssignmentTree(db,employeeId,route.id,route.version,"manual",null,null,
        null,eventId,new Set(),now,{selfStarted:true});
      result = {assignmentId,created:true};
    }
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  return json(res,result.created ? 201 : 200,result);
}
