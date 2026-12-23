import { randomBytes, randomUUID } from "node:crypto";

import { hasPermission } from "./portal-permissions.mjs";

const pageSize = 30;
const idPattern = /^[A-Za-z0-9_-]{1,140}$/;
const serialPattern = /^RM-[0-9A-F]{24}$/;
const failure = (status, message) => Object.assign(new Error(message), { status });
const now = () => new Date().toISOString();
const printDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "Asia/Almaty" });

function certificateAudit(db, auth, action, objectType, objectId, before, after, reason = null) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,before_json,after_json,reason,occurred_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(), auth?.employee.id ?? null, auth?.employee.employeeNumber ?? null,
    action, objectType, objectId, before && JSON.stringify(before), after && JSON.stringify(after), reason, now());
}

function certificateTransaction(db, change) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = change();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function activeLearningCertificate(db, assignmentId, employeeId) {
  return db.prepare("SELECT serial FROM learning_certificates WHERE assignment_id=? AND employee_id=? AND revoked_at IS NULL")
    .get(assignmentId, employeeId)?.serial ?? null;
}

const selectedVersion = `SELECT v.course_id,v.version,v.title,c.course_type,c.status,COALESCE(p.revision,0) AS revision,
  COALESCE(p.enabled,0) AS enabled FROM course_versions v JOIN courses c ON c.id=v.course_id
  LEFT JOIN learning_certificate_policies p ON p.course_id=v.course_id AND p.course_version=v.version
  WHERE v.published_at IS NOT NULL`;
const requiredChildMissing = `EXISTS (
  SELECT 1 FROM learning_routes step
  WHERE step.course_id=a.course_id AND step.course_version=a.course_version AND step.step_type='course' AND step.required=1
    AND NOT EXISTS (SELECT 1 FROM learning_assignments child WHERE child.parent_assignment_id=a.id
      AND child.source_event_id=a.id||':step:'||step.step_number AND child.status='completed')
)`;

function issueLearningCertificate(db, assignmentId, auth = null) {
  const row = db.prepare(`SELECT a.*,e.full_name,v.title,c.course_type,p.enabled,p.revision,
    ${requiredChildMissing} AS missing_child FROM learning_assignments a
    JOIN employees e ON e.id=a.employee_id JOIN courses c ON c.id=a.course_id
    JOIN course_versions v ON v.course_id=a.course_id AND v.version=a.course_version AND v.published_at IS NOT NULL
    LEFT JOIN learning_certificate_policies p ON p.course_id=a.course_id AND p.course_version=a.course_version
    WHERE a.id=? AND a.parent_assignment_id IS NULL`).get(assignmentId);
  if (!row || row.status !== "completed" || !row.completed_at || row.missing_child) {
    if (auth) throw failure(409, "Сертификат выдаётся только за завершённое обучение.");
    return null;
  }
  if (!auth && !row.enabled) return null;
  const existing = activeLearningCertificate(db, row.id, row.employee_id);
  if (existing) return { serial: existing, issued: false };
  const serial = `RM-${randomBytes(12).toString("hex").toUpperCase()}`;
  db.prepare(`INSERT INTO learning_certificates(serial,assignment_id,employee_id,employee_name,course_title,course_type,
    course_version,completed_at,issued_at,policy_revision) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(
    serial, row.id, row.employee_id, row.full_name, row.title, row.course_type, row.course_version, row.completed_at, now(), auth ? null : row.revision);
  certificateAudit(db, auth, "learning.certificate.issued", "certificate", serial, null,
    { assignmentId, courseId: row.course_id, courseVersion: row.course_version, policyRevision: auth ? null : row.revision });
  return { serial, issued: true };
}

function revokeLearningCertificate(db, serial, kind, reason, auth) {
  const updated = db.prepare(`UPDATE learning_certificates SET revoked_at=?,revocation_kind=?
    WHERE serial=? AND revoked_at IS NULL RETURNING revoked_at`).get(now(), kind, serial);
  if (!updated) return false;
  certificateAudit(db, auth, "learning.certificate.revoked", "certificate", serial, { revoked: false },
    { revokedAt: updated.revoked_at, kind }, reason);
  return true;
}

export function recordCertificateTransition(db, assignment, completed, correctionActor) {
  if (assignment.parent_assignment_id || completed === (assignment.status === "completed")) return;
  if (completed) {
    issueLearningCertificate(db, assignment.id);
  } else {
    const serial = activeLearningCertificate(db, assignment.id, assignment.employee_id);
    if (serial) revokeLearningCertificate(db, serial, "learning_result", "Изменился зачтённый результат обучения.", correctionActor);
  }
}

function readCertificateVersion(courseId, version) {
  if (typeof courseId !== "string" || !idPattern.test(courseId) || !Number.isSafeInteger(version) || version < 1) {
    throw failure(400, "Выберите опубликованную версию курса или маршрута.");
  }
}

function certificateOffset(url) {
  const offset = Number(url.searchParams.get("offset") || 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) throw failure(400, "Некорректная страница.");
  return offset;
}

function certificatePage(rows, offset) {
  return { entries: rows.slice(0, pageSize), nextOffset: rows.length > pageSize ? offset + pageSize : null };
}

function printableCertificate(res, row) {
  const safe = value => String(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;",
    ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  const nonce = randomBytes(18).toString("base64");
  const document = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Сертификат RubyMarket · ${safe(row.serial)}</title><style>
  *{box-sizing:border-box}body{margin:0;padding:clamp(12px,4vw,44px);background:#f7f2ef;color:#2c1a20;font:16px/1.5 system-ui,sans-serif}
  .toolbar,.sheet{width:min(100%,1040px);margin:0 auto}.toolbar{display:flex;justify-content:flex-end;margin-bottom:16px}
  button{background:#5f051f;color:white;border:0;border-radius:10px;padding:12px 18px;font:inherit;cursor:pointer}
  button:focus-visible{outline:3px solid #ff9621;outline-offset:3px}
  .sheet{padding:clamp(22px,7vw,72px);text-align:center;border:2px solid #5f051f;border-radius:24px;corner-shape:squircle;
    position:relative;background:radial-gradient(ellipse at 50% 0%,#fff1cc 0%,transparent 48%),white;overflow-wrap:anywhere}
  .sheet::before{content:"";position:absolute;inset:8px;border:1px solid #d9a34e;border-radius:17px;corner-shape:squircle;pointer-events:none}
  .mark{display:grid;place-items:center;width:52px;height:52px;margin:0 auto 12px;border:1px solid #d9a34e;
    border-radius:17px;corner-shape:squircle;color:#fff1cc;font:30px/1 system-ui,sans-serif;
    background:radial-gradient(circle at 43% 12%,#c43b50,transparent 78%),#5f051f;box-shadow:0 0 20px #ffd184a6}
  .brand{font-size:14px;letter-spacing:.14em;font-weight:800;color:#5f051f}
  h1,p,h2{margin:0}h1{font-size:clamp(34px,7vw,64px);line-height:1.1;margin:18px 0;color:#5f051f}
  .recipient{font-size:clamp(23px,5vw,38px);font-weight:750;margin:10px 0 20px}.course{font-size:clamp(20px,4vw,28px);margin-top:7px;line-height:1.3}
  dl{display:flex;flex-wrap:wrap;justify-content:center;gap:12px 32px;margin:30px 0 0}dt{font-size:13px;color:#674653}dd{margin:3px 0 0;font-weight:650}
  @page{size:A4 landscape;margin:14mm}
  @media print{body{padding:0;background:white}.toolbar{display:none}.sheet{width:100%;max-width:none;padding:12mm 15mm;background:white}
    .mark{color:#5f051f;background:white;box-shadow:none}}
  </style><body><div class="toolbar"><button type="button" id="print">Печать или сохранение в PDF</button></div>
  <main class="sheet"><div class="mark" aria-hidden="true">◆</div><div class="brand">RUBYMARKET · АКАДЕМИЯ</div>
  <h1>Сертификат</h1><p>Подтверждает, что сотрудник</p><p class="recipient">${safe(row.employee_name)}</p>
  <p>успешно завершил ${row.course_type === "route" ? "учебный маршрут" : "курс"}</p><h2 class="course">${safe(row.course_title)}</h2>
  <dl><div><dt>Завершение обучения</dt><dd>${safe(printDate.format(new Date(row.completed_at)))}</dd></div>
  <div><dt>Дата выдачи</dt><dd>${safe(printDate.format(new Date(row.issued_at)))}</dd></div>
  <div><dt>Версия обучения</dt><dd>${row.course_version}</dd></div><div><dt>Номер сертификата</dt><dd>${safe(row.serial)}</dd></div></dl></main>
  <script nonce="${nonce}">document.getElementById("print").addEventListener("click",()=>window.print());</script></body></html>`;
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
  });
  res.end(document);
}

export async function handleLearningCertificates({ db, auth, req, res, url, json, readJson, recheck }) {
  if (!auth) return json(res, 401, { error: "Войдите в портал." });
  const base = "/api/learning/certificates";
  const path = url.pathname;
  if (path === base && req.method === "GET") {
    const offset = certificateOffset(url);
    const rows = db.prepare(`SELECT serial,course_title,course_version,completed_at,issued_at,revoked_at
      FROM learning_certificates WHERE employee_id=? ORDER BY issued_at DESC,serial LIMIT ? OFFSET ?`)
      .all(auth.employee.id, pageSize + 1, offset);
    return json(res, 200, certificatePage(rows, offset));
  }
  if (path.startsWith(`${base}/`) && req.method === "GET") {
    const [serial, action, extra] = path.slice(base.length + 1).split("/");
    const row = !extra && action === "print" && serialPattern.test(serial) && db.prepare(
      "SELECT * FROM learning_certificates WHERE serial=? AND employee_id=? AND revoked_at IS NULL").get(serial, auth.employee.id);
    if (row) return printableCertificate(res, row);
    return json(res, 404, { error: "Сертификат недоступен." });
  }

  const canManage = actor => hasPermission(actor?.employee, "certificates.manage", { global: true });
  if (!canManage(auth)) return json(res, 403, { error: "Требуются права администратора или менеджера обучения." });
  const admin = "/api/learning/manage/certificates";
  if (path === admin && req.method === "GET") {
    return json(res, 200, { versions: db.prepare(`${selectedVersion} ORDER BY v.title COLLATE NOCASE,v.version DESC`).all() });
  }
  if (path === `${admin}/results` && req.method === "GET") {
    const courseId = url.searchParams.get("courseId");
    const version = Number(url.searchParams.get("version"));
    readCertificateVersion(courseId, version);
    const query = String(url.searchParams.get("q") ?? "").trim().slice(0, 140).toLocaleLowerCase("ru-RU");
    const offset = certificateOffset(url);
    const result = db.prepare(`SELECT a.id,a.employee_id,e.full_name,a.completed_at,
      a.status='completed' AND a.completed_at IS NOT NULL AND NOT ${requiredChildMissing} AS eligible,
      x.serial,x.issued_at,x.revoked_at
      FROM learning_assignments a JOIN employees e ON e.id=a.employee_id
      LEFT JOIN learning_certificates x ON x.serial=(SELECT serial FROM learning_certificates
        WHERE assignment_id=a.id ORDER BY revoked_at IS NULL DESC,issued_at DESC,serial DESC LIMIT 1)
      WHERE a.course_id=? AND a.course_version=? AND a.parent_assignment_id IS NULL
        AND ((a.status='completed' AND a.completed_at IS NOT NULL) OR x.serial IS NOT NULL)
        AND (? = '' OR instr(report_fold(e.full_name),?)>0 OR instr(report_fold(e.id),?)>0 OR instr(report_fold(x.serial),?)>0)
      ORDER BY COALESCE(a.completed_at,x.completed_at) DESC,a.id LIMIT ? OFFSET ?`);
    return json(res, 200, certificatePage(result.all(courseId, version, query, query, query, query, pageSize + 1, offset), offset));
  }

  if (path === `${admin}/policy` && req.method === "PUT") {
    const body = await readJson(req, 4096);
    const actor = recheck();
    if (!canManage(actor)) throw failure(403, "Требуются права управления обучением.");
    const { courseId, courseVersion, enabled, revision } = body ?? {};
    readCertificateVersion(courseId, courseVersion);
    if (typeof enabled !== "boolean" || !Number.isSafeInteger(revision)) throw failure(400, "Некорректная настройка выдачи.");
    const result = certificateTransaction(db, () => {
      const current = db.prepare(`${selectedVersion} AND v.course_id=? AND v.version=?`).get(courseId, courseVersion);
      if (!current) throw failure(404, "Опубликованная версия обучения не найдена.");
      if (current.revision !== revision) throw failure(409, "Настройка изменилась. Обновите раздел и повторите действие.");
      if (Boolean(current.enabled) === enabled) return { revision, enabled };
      db.prepare(`INSERT INTO learning_certificate_policies(course_id,course_version,revision,enabled,updated_at)
        VALUES(?,?,?,?,?) ON CONFLICT(course_id,course_version) DO UPDATE SET
          revision=excluded.revision,enabled=excluded.enabled,updated_at=excluded.updated_at`)
        .run(courseId, courseVersion, revision + 1, Number(enabled), now());
      certificateAudit(db, actor, "learning.certificate.policy_changed", "course_version", `${courseId}:${courseVersion}`,
        { revision, enabled: Boolean(current.enabled) }, { revision: revision + 1, enabled });
      return { revision: revision + 1, enabled };
    });
    return json(res, 200, result);
  }
  if (path === `${admin}/issue` && req.method === "POST") {
    const body = await readJson(req, 4096);
    const actor = recheck();
    if (!canManage(actor)) throw failure(403, "Требуются права управления обучением.");
    if (typeof body?.assignmentId !== "string" || !idPattern.test(body.assignmentId)) throw failure(400, "Не выбрано завершённое обучение.");
    const result = certificateTransaction(db, () => issueLearningCertificate(db, body.assignmentId, actor));
    return json(res, result.issued ? 201 : 200, result);
  }
  if (path === `${admin}/revoke` && req.method === "POST") {
    const body = await readJson(req, 4096);
    const actor = recheck();
    if (!canManage(actor)) throw failure(403, "Требуются права управления обучением.");
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (typeof body?.serial !== "string" || !serialPattern.test(body.serial) || !reason || reason.length > 500) {
      throw failure(400, "Укажите сертификат и причину отзыва длиной до 500 символов.");
    }
    const revoked = certificateTransaction(db, () => revokeLearningCertificate(db, body.serial, "manual", reason, actor));
    if (!revoked) throw failure(409, "Действующий сертификат не найден.");
    return json(res, 200, { revoked: true });
  }
  return json(res, 404, { error: "Раздел сертификатов не найден." });
}
