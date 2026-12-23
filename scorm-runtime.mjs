import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createInflateRaw } from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { inspectScormPackage, readScormEntry, scormRuntimeFile } from "./scorm-package.mjs";
import { resolveScormRequest, scormNavigationOptions, scormRequestValidity, scormRetryTarget } from "./scorm-navigation.mjs";
import { applyScormObjectives, readScormObjectives, recordScormObjectives, scormBranchStates } from "./scorm-objectives.mjs";
import { evaluateScormRollup, loadScormRollup, saveScormRollup } from "./scorm-rollup.mjs";
import { latestScormAttempt, restartScormAttempts, scormTerminationTransition } from "./scorm-termination.mjs";
import { recordMaterialOpen } from "./material-study.mjs";
import { sessionIdleCutoff } from "./portal-sessions.mjs";

const fail = (status, message) => Object.assign(new Error(message), { status });
const hash = value => createHash("sha256").update(value).digest("hex");
const validToken = value => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
const mime = { html:"text/html", htm:"text/html", css:"text/css", js:"text/javascript", mjs:"text/javascript",
  json:"application/json", xml:"application/xml", txt:"text/plain", vtt:"text/vtt", png:"image/png",
  jpeg:"image/jpeg", jpg:"image/jpeg", gif:"image/gif", svg:"image/svg+xml", webp:"image/webp", ico:"image/x-icon",
  mp4:"video/mp4", webm:"video/webm", ogg:"video/ogg", mp3:"audio/mpeg", wav:"audio/wav", m4a:"audio/mp4",
  woff:"font/woff", woff2:"font/woff2", ttf:"font/ttf", otf:"font/otf", wasm:"application/wasm" };
const encodePath = name => name.split("/").map(encodeURIComponent).join("/");

function results(db, assignmentId, materialId) {
  return new Map(db.prepare(`SELECT * FROM scorm_progress WHERE assignment_id=? AND material_id=?`)
    .all(assignmentId, materialId).map(row => [row.sco_id, row]));
}

function applicableBlocks(scos,branch) {
  return scos.filter(sco=>!branch.get(sco.id)?.has("skip"));
}

export function scormResults(db, assignmentId, materialId) {
  const scormResults=db.prepare(`SELECT sco_id AS id,completed,score_percent AS score,total_seconds AS seconds,updated_at AS updatedAt,
    (COALESCE(json_extract(data_json,'$."cmi.core.lesson_status"')='failed',0) OR
      COALESCE(json_extract(data_json,'$."cmi.success_status"')='failed',0)) AS failed
    FROM scorm_progress WHERE assignment_id=? AND material_id=? AND data_json<>'{}' ORDER BY CAST(sco_id AS INTEGER)`).all(assignmentId, materialId);
  const pkg=db.prepare("SELECT sco_json,adaptive_json FROM scorm_packages WHERE material_id=?").get(materialId);
  const scos=JSON.parse(pkg.sco_json),adaptive=JSON.parse(pkg.adaptive_json);
  const branch=scormBranchStates(scos,adaptive,results(db,assignmentId,materialId),readScormObjectives(db,assignmentId,materialId,adaptive));
  const required=applicableBlocks(scos,branch);
  const scormPackageResult=adaptive?.rollup ? loadScormRollup(db,assignmentId,materialId) : null;
  return {scormResults,scormPackageResult,scorm_parts:required.length,scorm_skipped:scos.length-required.length,
    scorm_done:required.filter(sco=>scormResults.some(result=>result.id===sco.id && result.completed)).length};
}

export function scormFractions(db, assignmentId) {
  const fractions=new Map(db.prepare(`SELECT p.material_id AS id,
    SUM(CASE p.completed WHEN 1 THEN 1.0 ELSE min(0.99,max(0,COALESCE(CAST(json_extract(p.data_json,'$."cmi.progress_measure"') AS REAL),0))) END)
      / json_array_length(s.sco_json) AS fraction
    FROM scorm_progress p JOIN scorm_packages s ON s.material_id=p.material_id WHERE p.assignment_id=? GROUP BY p.material_id`)
    .all(assignmentId).map(row=>[row.id,row.fraction]));
  for (const pkg of db.prepare(`SELECT DISTINCT s.material_id,s.sco_json,s.adaptive_json FROM scorm_packages s
    JOIN scorm_progress p ON p.material_id=s.material_id AND p.assignment_id=?
    WHERE json_type(s.adaptive_json,'$.rollup')='array' OR EXISTS (SELECT 1 FROM json_each(s.adaptive_json,'$.policies'))`).all(assignmentId)) {
    const scos=JSON.parse(pkg.sco_json),adaptive=JSON.parse(pkg.adaptive_json);
    const rows=results(db,assignmentId,pkg.material_id);
    const branch=scormBranchStates(scos,adaptive,rows,readScormObjectives(db,assignmentId,pkg.material_id,adaptive));
    const required=applicableBlocks(scos,branch);
    const completed=required.reduce((sum,sco)=>{
      const row=rows.get(sco.id);
      if (!row) return sum;
      const data=JSON.parse(row.data_json);
      if (adaptive.rollup ? data["cmi.completion_status"]==="completed" &&
          (!(adaptive.termination || adaptive.trackRollupAttempts) || row.attempt_ended)
        : row.completed) return sum+1;
      const progress=Number(data["cmi.progress_measure"]);
      return sum+(Number.isFinite(progress) ? Math.min(.99,Math.max(0,progress)) : 0);
    },0);
    fractions.set(pkg.material_id,required.length ? completed/required.length : 0);
  }
  return fractions;
}

function learnerDefaults(standard, row, readOnly, learnerId, launchData = "", priorSeconds = 0) {
  const mode = readOnly ? "review" : "normal";
  const data = row ? JSON.parse(row.data_json) : {};
  const entry = Object.keys(data).length ? "resume" : "ab-initio";
  const total = Math.floor(Math.max(0,(row?.total_seconds ?? 0)-priorSeconds));
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60, seconds = total % 60;
  if (standard === "1.2") return {
    "cmi.core.lesson_status": "not attempted", "cmi.core.lesson_location": "", ...data,
    "cmi.core.entry": entry, "cmi.core.lesson_mode": mode, "cmi.core.credit": "credit",
    "cmi.core.student_id": learnerId, "cmi.core.student_name": "Участник",
    "cmi.launch_data": launchData,
    "cmi.core.total_time": [hours,minutes,seconds].map((value,index) => String(value).padStart(index ? 2 : 4,"0")).join(":"),
    "cmi.core.session_time": "0000:00:00",
  };
  return {
    "cmi.completion_status": "unknown", "cmi.success_status": "unknown", "cmi.location": "", ...data,
    "cmi.entry": entry, "cmi.mode": mode, "cmi.credit": "credit", "cmi.learner_id": learnerId, "cmi.learner_name": "Участник",
    "cmi.launch_data": launchData,
    "cmi.total_time": `PT${hours}H${minutes}M${seconds}S`,
    "cmi.session_time": "PT0S", "cmi.exit": "",
  };
}

function loadAssignmentPackage(db, assignment, materialId) {
  return db.prepare(`SELECT s.*,m.storage_key,m.name FROM scorm_packages s JOIN course_materials m ON m.id=s.material_id
    WHERE s.material_id=? AND m.course_id=? AND m.course_version=? AND m.scan_status='clean'`).get(materialId, assignment.course_id, assignment.course_version);
}

function packageNavigation(db,item,materialsDir) {
  const saved = JSON.parse(item.sco_json);
  let scos=saved, mode=JSON.parse(item.navigation_json), adaptive=JSON.parse(item.adaptive_json);
  const needsNavigation=item.navigation_json===null || item.adaptive_json===null;
  const needsConsiderations=adaptive?.warnings?.includes("rollupConsiderations") && !adaptive.rollupConsiderationsVersion;
  if (!needsNavigation && (item.standard!=="2004" || adaptive?.retryScopes && !needsConsiderations)) return {scos,mode,adaptive};
  const used=db.prepare(`SELECT 1 FROM scorm_launches WHERE material_id=?
    UNION ALL SELECT 1 FROM scorm_progress WHERE material_id=? LIMIT 1`).get(item.material_id,item.material_id);
  if (!needsNavigation && used) {
    return {scos,mode,adaptive};
  }
  try {
    const current = inspectScormPackage(path.join(materialsDir,item.storage_key));
    const sameIndex = index => index.length===saved.length &&
      index.every((row,offset)=>row.name===saved[offset].name && row.suffix===saved[offset].suffix && row.title===saved[offset].title);
    const candidates=sameIndex(current.scos) ? current.scos : current.scos.filter(row=>row.visible);
    // Preserve the persisted SCO numbers referenced by existing assignment attempts.
    if (current.standard===item.standard && sameIndex(candidates)) {
      scos=saved.map((row,index)=>({...candidates[index],id:row.id}));
      mode = current.navigation;
      if (current.adaptive && !used) {
        const keys=new Map(candidates.map((row,index)=>[row.id,scos[index].id]));
        const fullIndex=candidates.length===current.scos.length;
        adaptive={...current.adaptive,paths:Object.fromEntries(scos.map((row,index)=>[row.id,current.adaptive.paths[candidates[index].id]])),
          rollup:fullIndex ? current.adaptive.rollup?.map(node=>({...node,scoId:keys.get(node.scoId) ?? null})) ?? null : null,
          termination:fullIndex ? current.adaptive.termination?.map(node=>
            ({...node,first:keys.get(node.first),last:keys.get(node.last)})) ?? null : null};
      }
    }
  } catch { /* The previously indexed package stays playable if metadata cannot be enriched. */ }
  db.prepare("UPDATE scorm_packages SET sco_json=?,navigation_json=?,adaptive_json=? WHERE material_id=?")
    .run(JSON.stringify(scos),JSON.stringify(mode),JSON.stringify(adaptive),item.material_id);
  return {scos,mode,adaptive};
}

function launchTarget({scos,mode,rows,branch,previous,transition,body,actor,now}) {
  if (body?.navigationToken || body?.direction) {
    const token = body.navigationToken || body.token;
    if (!validToken(token) || !previous || previous.session_hash!==actor.session.tokenHash ||
        previous.token_hash!==hash(token) || previous.expires_at<=now) {
      throw fail(409,"Сеанс изменился. Откройте сохранённый блок снова.");
    }
  }
  if (transition?.retry) {
    const target=scos.find(row=>row.id===transition.scoId);
    if (target && (!body?.scoId || body.scoId===target.id) && !body?.direction) return target;
    throw fail(409,"Сначала откройте повторную попытку, назначенную правилами SCORM.");
  }
  const resumed = transition?.kind==="launch" ? transition.scoId :
    previous && !rows.get(previous.sco_id)?.completed ? previous.sco_id : null;
  const launched=scormNavigationOptions(scos,mode,previous?.sco_id,branch);
  const available=applicableBlocks(scos,branch).filter(sco=>launched.jumps.has(sco.id));
  const focus = scos.find(row=>row.id===resumed && launched.jumps.has(row.id)) ||
    available.find(row=>!rows.get(row.id)?.completed) || available[0];
  if (!body?.navigationToken && !body?.direction && !body?.scoId) {
    if (!focus) throw fail(409,"Сейчас нет доступного учебного блока. Проверьте условия прохождения курса.");
    return focus;
  }
  const options = previous ? launched : scormNavigationOptions(scos,mode,focus?.id,branch);
  const target = body.navigationToken ? transition?.kind==="launch" && options.jumps.has(transition.scoId) && transition.scoId :
    body.direction==="previous" ? options.previous : body.direction==="continue" ? options.next :
      options.choices.has(body.scoId) && body.scoId;
  const sco = scos.find(row=>row.id===target);
  if (!sco) throw fail(409,"Пакет не разрешает этот переход.");
  return sco;
}

function playerControls(scos,mode,rows,branch,scoId) {
  const options=scormNavigationOptions(scos,mode,scoId,branch);
  return {previousId:options.previous,nextId:options.next,
    scos:scos.filter(row=>row.id===scoId || (row.visible!==false && !branch.get(row.id)?.has("hiddenFromChoice")))
      .map(({id,title})=>({id,title,completed:Boolean(rows.get(id)?.completed),selectable:options.choices.has(id)})),
    requestValidity:scormRequestValidity(scos,options)};
}

function sessionSeconds(standard, data) {
  const raw = data[standard === "1.2" ? "cmi.core.session_time" : "cmi.session_time"];
  if (!raw) return 0;
  const match = standard === "1.2" ? /^(\d{1,4}):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(raw)
    : /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(raw);
  return match ? Number(match[1] || 0)*3600 + Number(match[2] || 0)*60 + Number(match[3] || 0) : 0;
}

function completion(standard, data) {
  return standard === "1.2" ? ["passed","completed"].includes(data["cmi.core.lesson_status"])
    : data["cmi.success_status"] === "passed" || (data["cmi.completion_status"] === "completed" && data["cmi.success_status"] !== "failed");
}

function scorePercent(standard, data) {
  const number = key => data[key]?.trim() ? Number(data[key]) : NaN;
  const prefix = standard === "1.2" ? "cmi.core.score." : "cmi.score.";
  const scaled = number("cmi.score.scaled"), raw = number(prefix + "raw");
  const min = number(prefix + "min"), max = number(prefix + "max");
  const value = standard === "2004" && Number.isFinite(scaled) ? 100*scaled
    : Number.isFinite(raw) && max > min ? 100*(raw-min)/(max-min) : raw;
  return Number.isFinite(value) ? Math.round(Math.max(0, Math.min(value,100))*100)/100 : null;
}

function modelData(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw fail(400,"Некорректное состояние SCORM.");
  const fields = Object.entries(input);
  if (fields.length > 1400 || fields.some(([key,value]) => !/^(?:cmi|adl\.nav)\.[a-zA-Z0-9_.-]{1,135}$/.test(key) ||
    typeof value !== "string" || value.length > (key === "cmi.suspend_data" ? 64_000 : 4096))) {
    throw fail(400,"Пакет передал слишком большое или некорректное состояние SCORM.");
  }
  return input;
}

function markMaterialDone(db, assignment, employeeId, materialId, now) {
  db.prepare(`INSERT INTO learning_activity(id,employee_id,assignment_id,material_id,activity_type,duration_seconds,occurred_at)
    SELECT ?,?,?,?,'complete',0,? WHERE NOT EXISTS (
      SELECT 1 FROM learning_activity WHERE employee_id=? AND assignment_id=? AND material_id=? AND activity_type='complete'
    )`).run(randomUUID(),employeeId,assignment.id,materialId,now,employeeId,assignment.id,materialId);
  if (assignment.course_type === "route") {
    db.prepare(`INSERT INTO learning_step_progress(id,assignment_id,employee_id,step_number,completed_at,source_type)
      SELECT lower(hex(randomblob(16))),?,?,r.step_number,?,'material_open' FROM learning_routes r
      WHERE r.course_id=? AND r.course_version=? AND r.step_type='material' AND r.target_id=? AND r.required=1
      ON CONFLICT(assignment_id,step_number) DO NOTHING`).run(assignment.id,employeeId,now,assignment.course_id,assignment.course_version,materialId);
  }
}

export async function handleScormProgress({ db, req, res, json, readJson, recheck, assignment, materialId, action, recalculate, materialsDir }) {
  const body = action==="status" ? null : await readJson(req, action === "launch" ? 8192 : 320 * 1024);
  const actor = recheck();
  if (!actor || !assignment || assignment.employee_id !== actor.employee.id) throw fail(404,"Учебное назначение не найдено.");
  const employeeId = actor.employee.id, now = new Date().toISOString();
  const current = db.prepare("SELECT status FROM learning_assignments WHERE id=? AND employee_id=?").get(assignment.id,employeeId);
  const item = loadAssignmentPackage(db, assignment, materialId);
  if (!item || !current || current.status === "cancelled") throw fail(404,"SCORM-пакет недоступен в этом назначении.");
  const viewerProgress = () => {
    const completed = Boolean(db.prepare(`SELECT 1 FROM learning_activity WHERE assignment_id=? AND material_id=?
      AND activity_type='complete' LIMIT 1`).get(assignment.id,materialId));
    const fraction = scormFractions(db,assignment.id).get(materialId);
    return {completed,percent:completed ? 100 : fraction>0 ? Math.min(99,Math.floor(fraction*100)) : null};
  };
  const latestLaunch = () => db.prepare("SELECT * FROM scorm_launches WHERE assignment_id=? AND material_id=?").get(assignment.id,materialId);
  if (action==="status") {
    const saved = latestLaunch();
    const pending = saved?.navigation_result_json && JSON.parse(saved.navigation_result_json);
    return json(res,200,{...viewerProgress(),title:item.name,canResume:Boolean(saved),
      canStartOver:Boolean(saved && (saved.viewer_resume_sco_id || pending?.kind!=="launch"))});
  }
  const {scos,mode,adaptive} = packageNavigation(db,item,materialsDir);
  const rows = results(db,assignment.id,materialId);
  const shared=readScormObjectives(db,assignment.id,materialId,adaptive);
  const rollup=adaptive?.rollup;
  const termination=Boolean(adaptive?.termination || adaptive?.trackRollupAttempts);
  const packageCounted=rollup ? Boolean(loadScormRollup(db,assignment.id,materialId)?.countedAt) : termination && Boolean(db.prepare(
    "SELECT 1 FROM learning_activity WHERE assignment_id=? AND material_id=? AND activity_type='complete' LIMIT 1").get(assignment.id,materialId));
  if (action === "launch") {
    const previous = latestLaunch();
    const navigating = Boolean(body?.scoId || body?.direction || body?.navigationToken);
    const returning = previous?.viewer_resume_sco_id && !navigating;
    const transition=!returning && previous?.navigation_result_json && JSON.parse(previous.navigation_result_json);
    if (body?.fromStart && (!previous || navigating || transition?.kind==="launch")) {
      throw fail(409,"Продолжите прохождение с сохранённого блока.");
    }
    const resumeScoId = body?.fromStart ? previous.viewer_resume_sco_id || previous.sco_id
      : navigating ? previous?.viewer_resume_sco_id ?? null : null;
    const resumed = returning ? {...previous,sco_id:previous.viewer_resume_sco_id} : previous;
    let branch=scormBranchStates(scos,adaptive,rows,shared);
    const initial = body?.fromStart && scormNavigationOptions(scos,mode,null,branch);
    const sco = initial ? applicableBlocks(scos,branch).find(block=>initial.jumps.has(block.id))
      : launchTarget({scos,mode,rows,branch,previous:resumed,transition,body,actor,now});
    if (!sco) throw fail(409,"Начальный блок недоступен по правилам курса.");
    const restart=transition?.retry && transition.scoId===sco.id;
    const token = randomBytes(32).toString("base64url");
    const readOnly = Boolean(resumeScoId) || current.status === "completed" || packageCounted || (!rollup && Boolean(rows.get(sco.id)?.completed));
    const expiresAt = new Date(Math.min(Date.parse(actor.session.expiresAt),Date.parse(now)+4*3600000)).toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      // A retry queued by an earlier version archived its result before clearing the live row.
      if (restart && !readOnly && rows.get(sco.id)?.data_json!=="{}") {
        db.prepare(`UPDATE scorm_progress SET data_json='{}',completed=0,score_percent=NULL,attempt_ended=0,
          rollup_attempt_started=0,rollup_attempt_suspended=0
          WHERE assignment_id=? AND material_id=? AND sco_id=?`).run(assignment.id,materialId,sco.id);
        rows.delete(sco.id);
        branch=scormBranchStates(scos,adaptive,rows,shared);
      }
      db.prepare(`INSERT INTO scorm_launches(assignment_id,material_id,session_hash,token_hash,sco_id,issued_at,expires_at,read_only,viewer_resume_sco_id)
        VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(assignment_id,material_id) DO UPDATE SET session_hash=excluded.session_hash,
        token_hash=excluded.token_hash,sco_id=excluded.sco_id,issued_at=excluded.issued_at,expires_at=excluded.expires_at,
        read_only=excluded.read_only,viewer_resume_sco_id=excluded.viewer_resume_sco_id,
        saved_seconds=0,sequence=0,navigation_result_json=NULL,terminated_at=NULL`)
        .run(assignment.id,materialId,actor.session.tokenHash,hash(token),sco.id,now,expiresAt,Number(readOnly),resumeScoId);
      if (adaptive?.trackRollupAttempts && !readOnly) {
        db.prepare(`INSERT INTO scorm_progress(assignment_id,material_id,sco_id,updated_at,rollup_attempt_started)
          VALUES(?,?,?,?,1) ON CONFLICT(assignment_id,material_id,sco_id)
          DO UPDATE SET rollup_attempt_started=1,rollup_attempt_suspended=0`)
          .run(assignment.id,materialId,sco.id,now);
      }
      recordMaterialOpen(db,{employeeId,assignmentId:assignment.id,materialId,now});
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    return json(res,200,{ title:item.name, standard:item.standard, scoId:sco.id, readOnly, termination,restarted:Boolean(restart && !readOnly),
      viewerProgress:viewerProgress(),
      retryScope:restart && !readOnly ? transition.retryScope : undefined,
      ...playerControls(scos,mode,rows,branch,sco.id),
      token, launchUrl:`/scorm/content/${token}/${encodePath(sco.name)}${sco.suffix}` });
  }
  if (!validToken(body?.token) || !Number.isSafeInteger(body.sequence) || body.sequence < 1 ||
      body.terminated!==undefined && (typeof body.terminated!=="boolean" || item.standard!=="2004") ||
      body.navigation!==undefined && (typeof body.navigation!=="string" || body.navigation.length>220 || item.standard!=="2004")) {
    throw fail(400,"Некорректная запись SCORM.");
  }
  const data = modelData(body.data);
  db.exec("BEGIN IMMEDIATE");
  try {
    const launch = db.prepare(`SELECT * FROM scorm_launches WHERE assignment_id=? AND material_id=? AND session_hash=? AND token_hash=? AND expires_at>?`)
      .get(assignment.id,materialId,actor.session.tokenHash,hash(body.token),now);
    if (!launch) throw fail(409,"Этот сеанс завершён. Откройте пакет снова.");
    const previous = rows.get(launch.sco_id);
    if (launch.sequence >= body.sequence || launch.terminated_at) {
      const navigation = (launch.terminated_at || launch.sequence===body.sequence) && launch.navigation_result_json
        ? JSON.parse(launch.navigation_result_json) : undefined;
      const score=navigation?.retry ? latestScormAttempt(db,assignment.id,materialId,launch.sco_id)?.score_percent : previous?.score_percent;
      db.exec("COMMIT");
      const controls=adaptive && playerControls(scos,mode,rows,scormBranchStates(scos,adaptive,rows,shared),launch.sco_id);
      return json(res,200,{saved:true,completed:Boolean(previous?.completed),score:score ?? null,navigation,controls});
    }
    const getNavigation = branch=>body.navigation
      ? resolveScormRequest(scos,scormNavigationOptions(scos,mode,launch.sco_id,branch),body.navigation) : undefined;
    if (launch.read_only || packageCounted) {
      const navigation=getNavigation(scormBranchStates(scos,adaptive,rows,shared));
      db.prepare("UPDATE scorm_launches SET sequence=?,navigation_result_json=? WHERE token_hash=?")
        .run(body.sequence,navigation ? JSON.stringify(navigation) : null,launch.token_hash);
      db.exec("COMMIT");
      return json(res,200,{saved:true,completed:Boolean(previous?.completed),score:previous?.score_percent ?? null,navigation});
    }
    const seconds = Math.min(Math.max(0,(Date.parse(now)-Date.parse(launch.issued_at))/1000),sessionSeconds(item.standard,data));
    const credited = Math.max(0,seconds-launch.saved_seconds);
    const ended=termination && (body.terminated || Boolean(body.navigation));
    const suspended=ended && (body.navigation==="suspendAll" || data["cmi.exit"]==="suspend");
    const attemptEnded=Boolean(ended && !suspended);
    const done = (!termination || attemptEnded) &&
      (completion(item.standard,data) || (!rollup && !termination && Boolean(previous?.completed)));
    const score = scorePercent(item.standard,data) ?? previous?.score_percent ?? null;
    const dataJson=JSON.stringify(data);
    const tracksAttempts=Boolean(adaptive?.trackRollupAttempts);
    const attemptStarted=Number(tracksAttempts);
    const attemptSuspended=Number(tracksAttempts && suspended);
    db.prepare(`INSERT INTO scorm_progress(assignment_id,material_id,sco_id,data_json,completed,score_percent,total_seconds,updated_at,
      attempt_ended,rollup_attempt_started,rollup_attempt_suspended)
      VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(assignment_id,material_id,sco_id) DO UPDATE SET data_json=excluded.data_json,completed=excluded.completed,
      score_percent=excluded.score_percent,total_seconds=scorm_progress.total_seconds+excluded.total_seconds,updated_at=excluded.updated_at,
      attempt_ended=excluded.attempt_ended,rollup_attempt_started=excluded.rollup_attempt_started,
      rollup_attempt_suspended=excluded.rollup_attempt_suspended`)
      .run(assignment.id,materialId,launch.sco_id,dataJson,Number(done),score,credited,now,Number(attemptEnded),attemptStarted,attemptSuspended);
    rows.set(launch.sco_id,{completed:Number(done),data_json:dataJson,attempt_ended:Number(attemptEnded),
      rollup_attempt_started:attemptStarted,rollup_attempt_suspended:attemptSuspended});
    recordScormObjectives(db,assignment.id,materialId,adaptive,launch.sco_id,data,shared);
    let branch=scormBranchStates(scos,adaptive,rows,shared);
    const authored=attemptEnded && adaptive?.termination && scormTerminationTransition({scos,mode,adaptive,scoId:launch.sco_id,rows,branch,shared});
    const retryRequested=authored?.kind==="retry";
    let navigation=authored || getNavigation(branch);
    if (retryRequested) {
      const first=scos.findIndex(sco=>sco.id===authored.first), last=scos.findIndex(sco=>sco.id===authored.last);
      const scope=scos.slice(first,last+1);
      const fresh=new Map(rows);
      for (const sco of scope) fresh.delete(sco.id);
      const freshBranch=scormBranchStates(scos,adaptive,fresh,shared);
      const next=scormRetryTarget(scope,freshBranch);
      if (next) {
        restartScormAttempts(db,launch,scope.map(sco=>sco.id),now);
        for (const sco of scope) rows.delete(sco.id);
        branch=freshBranch;
        navigation={kind:"launch",scoId:next,retry:true,...(authored.scope==="block" ? {} : {retryScope:authored.scope})};
      } else {
        db.prepare("UPDATE scorm_progress SET completed=0,attempt_ended=0 WHERE assignment_id=? AND material_id=? AND sco_id=?")
          .run(assignment.id,materialId,launch.sco_id);
        Object.assign(rows.get(launch.sco_id),{completed:0,attempt_ended:0});
        navigation={kind:"blocked",message:"Правила SCORM не оставляют доступного блока для повторной попытки."};
      }
    }
    db.prepare(`UPDATE scorm_launches SET sequence=?,saved_seconds=max(saved_seconds,?),navigation_result_json=?,terminated_at=?
      WHERE token_hash=?`).run(body.sequence,seconds,navigation ? JSON.stringify(navigation) : null,ended ? now : null,launch.token_hash);
    const before = previous?.total_seconds || 0;
    const whole = Math.floor(before + credited) - Math.floor(before);
    if (whole > 0) db.prepare(`INSERT INTO learning_activity(id,employee_id,assignment_id,material_id,activity_type,duration_seconds,occurred_at)
      VALUES(?,?,?,?,'progress',?,?)`).run(randomUUID(),employeeId,assignment.id,materialId,whole,now);
    if (rollup) {
      const creditRows=termination ? new Map([...rows].filter(([,row])=>row.attempt_ended)) : rows;
      const packageResult=evaluateScormRollup(rollup,creditRows,branch,shared,rows) ??
        (navigation?.retry ? {completionStatus:"unknown",successStatus:"unknown",score:null,counted:false} : null);
      if (packageResult) {
        if (retryRequested) packageResult.counted=false;
        saveScormRollup(db,assignment.id,materialId,packageResult,now);
        if (packageResult.counted) markMaterialDone(db,assignment,employeeId,materialId,now);
      }
    } else if (!retryRequested) {
      const required=applicableBlocks(scos,branch);
      if (required.length && required.every(sco=>rows.get(sco.id)?.completed)) markMaterialDone(db,assignment,employeeId,materialId,now);
    }
    const status = current.status === "completed" ? {} : recalculate(db,assignment.id,employeeId);
    db.exec("COMMIT");
    const controls=adaptive && playerControls(scos,mode,rows,branch,launch.sco_id);
    return json(res,200,{saved:true,completed:done && !retryRequested,score,navigation,controls,...status,viewerProgress:viewerProgress()});
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function fileRange(range, length) {
  if (!range) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || !length || !(match[1] || match[2])) return false;
  const start = match[1] ? Number(match[1]) : Math.max(0,length-Number(match[2]));
  const end = match[1] && match[2] ? Math.min(length-1,Number(match[2])) : length-1;
  return start >= 0 && start <= end ? {start,end} : false;
}

async function* boundedAsset(file, entry, range) {
  if (!entry.compressed) return;
  if (entry.method === 0 && range) {
    yield* fs.createReadStream(file,{start:entry.start+range.start,end:entry.start+range.end});
    return;
  }
  const raw = fs.createReadStream(file,{start:entry.start,end:entry.start+entry.compressed-1});
  const inflate = entry.method === 8 ? createInflateRaw() : null;
  const chunks = inflate ? raw.pipe(inflate) : raw;
  if (inflate) raw.on("error",error=>inflate.destroy(error));
  let offset = 0;
  try {
    for await (const chunk of chunks) {
      const next = offset+chunk.length;
      if (next > entry.size) throw fail(422,"Повреждённый файл SCORM.");
      if (!range) yield chunk;
      else if (next > range.start) yield chunk.subarray(Math.max(0,range.start-offset),Math.min(chunk.length,range.end-offset+1));
      offset = next;
      if (range && offset > range.end) return;
    }
    if (offset !== entry.size) throw fail(422,"Повреждённый файл SCORM.");
  } finally { raw.destroy(); inflate?.destroy(); }
}

const runtimeScript = new URL("./js/scorm-content.js",import.meta.url);

export async function serveScormAsset({ db, req, res, url, materialsDir, origin, canAccessAssignment = () => true }) {
  const match = /^\/scorm\/content\/([A-Za-z0-9_-]{43})\/(.+)$/.exec(url.pathname);
  if (!match || !["GET","HEAD"].includes(req.method)) throw fail(404,"Файл SCORM не найден.");
  const time = Date.now(), now = new Date(time).toISOString(), token = match[1];
  const row = db.prepare(`SELECT sl.*,sp.standard,sp.entries_json,sp.sco_json,sp.navigation_json,sp.adaptive_json,m.storage_key
    FROM scorm_launches sl JOIN scorm_packages sp ON sp.material_id=sl.material_id JOIN course_materials m ON m.id=sl.material_id
    JOIN portal_sessions s ON s.token_hash=sl.session_hash JOIN learning_assignments la ON la.id=sl.assignment_id AND la.employee_id=s.employee_id
    JOIN employees e ON e.id=s.employee_id JOIN accounts a ON a.employee_id=e.id
    WHERE sl.token_hash=? AND sl.expires_at>? AND s.expires_at>? AND s.revoked_at IS NULL AND s.last_seen_at>?
      AND a.status='active' AND e.employment_status='active' AND m.scan_status='clean' AND la.status<>'cancelled'`)
    .get(hash(token),now,now,sessionIdleCutoff(time));
  if (!row || !canAccessAssignment(db,row.assignment_id)) throw fail(404,"Файл SCORM не найден или время сеанса истекло.");
  const base = `/scorm/content/${token}/`, source = new URL(base,origin).href;
  const headers = { "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",
    "Content-Security-Policy": `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' ${source}; style-src 'unsafe-inline' ${source}; img-src data: blob: ${source}; media-src blob: ${source}; font-src data: ${source}; connect-src ${source}; frame-src ${source}; base-uri 'none'; form-action 'none'`,
    "Access-Control-Allow-Origin":"null" };
  const send = (contentType, bytes) => {
    res.writeHead(200,{...headers,"Content-Type":contentType,"Content-Length":bytes.length});
    res.end(req.method === "HEAD" ? undefined : bytes);
  };
  let name;
  try { name = decodeURIComponent(match[2]); } catch { throw fail(404,"Файл SCORM не найден."); }
  if (name === scormRuntimeFile) return send("text/javascript; charset=utf-8",fs.readFileSync(runtimeScript));
  const entries = JSON.parse(row.entries_json);
  if (!Object.hasOwn(entries,name)) throw fail(404,"Файл SCORM не найден.");
  const entry = entries[name], type = mime[path.posix.extname(name).slice(1).toLowerCase()] || "application/octet-stream";
  const file = path.join(materialsDir,row.storage_key);
  if (type === "text/html") {
    const html = readScormEntry(file,entry,4*1024*1024).toString("utf8");
    const rows = results(db,row.assignment_id,row.material_id),state=rows.get(row.sco_id);
    const scos = JSON.parse(row.sco_json);
    const sco = scos.find(item=>item.id===row.sco_id);
    const adaptive=JSON.parse(row.adaptive_json),shared=readScormObjectives(db,row.assignment_id,row.material_id,adaptive);
    const branch=scormBranchStates(scos,adaptive,rows,shared);
    const prior=adaptive?.termination ? latestScormAttempt(db,row.assignment_id,row.material_id,row.sco_id) : null;
    const data = learnerDefaults(row.standard,row.viewer_resume_sco_id ? null : state,Boolean(row.read_only),
      hash(row.assignment_id).slice(0,16),sco?.launchData,row.viewer_resume_sco_id ? 0 : prior?.total_seconds);
    if (!row.viewer_resume_sco_id) applyScormObjectives(data,adaptive,row.sco_id,shared);
    const navigation = row.standard === "2004"
      ? scormRequestValidity(scos,scormNavigationOptions(scos,JSON.parse(row.navigation_json),row.sco_id,branch)) : null;
    const config = JSON.stringify({standard:row.standard,data,token,navigation}).replace(/</g,"\\u003c");
    const inject = `<script id="rm-scorm-config" type="application/json">${config}</script><script src="${base}${scormRuntimeFile}"></script>`;
    const first = /<head(?:\s[^>]*)?>/i.exec(html) || /^\s*<!doctype[^>]*>/i.exec(html);
    const insertAt = first ? first.index+first[0].length : 0;
    return send("text/html; charset=utf-8",Buffer.from(html.slice(0,insertAt)+inject+html.slice(insertAt)));
  }
  const range = fileRange(req.headers.range,entry.size);
  if (range === false) { res.writeHead(416,{...headers,"Content-Range":`bytes */${entry.size}`}); res.end(); return; }
  res.writeHead(range ? 206 : 200,{...headers,"Content-Type":type,"Accept-Ranges":"bytes",
    ...(range ? {"Content-Range":`bytes ${range.start}-${range.end}/${entry.size}`,"Content-Length":range.end-range.start+1} : {"Content-Length":entry.size}) });
  if (req.method === "HEAD") { res.end(); return; }
  await pipeline(Readable.from(boundedAsset(file,entry,range)),res);
}
