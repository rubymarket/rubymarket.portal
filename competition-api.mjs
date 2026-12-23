import { randomUUID } from "node:crypto";
import { formatCompanyMinute, parseCompanyMinute } from "./company-calendar.mjs";
import { competitionPlacement, motivationEnabled, recordMotivationEvent } from "./motivation-api.mjs";
import { publishPortalNotification } from "./notification-api.mjs";

import { hasPermission } from "./portal-permissions.mjs";

const base = "/api/admin/motivation/competitions";
const staff = "/api/motivation/competitions";
const formats = ["employee", "store", "team"];
const metrics = ["earned_points", "course_completions", "test_passes"];
const nowIso = () => new Date().toISOString();
const fail = (status, message) => Object.assign(new Error(message), { status });

function transaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function competition(db, id) {
  const row = db.prepare("SELECT * FROM motivation_competitions WHERE id=?").get(id);
  if (!row) throw fail(404, "Соревнование не найдено.");
  return row;
}

function config(db, body, now) {
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const starts = parseCompanyMinute(body?.startsLocal);
  const ends = parseCompanyMinute(body?.endsLocal);
  if (!title || title.length > 120 || description.length > 1000 || !starts || !ends || starts >= ends || ends <= now ||
    !formats.includes(body.format) || !metrics.includes(body.metric)) throw fail(400, "Проверьте название, формат, показатель и период.");
  const scope = body.scope || null;
  const course = body.metric !== "earned_points" ? body.course || null : null;
  const rule = body.metric === "earned_points" ? body.rule || null : null;
  for (const [id, table, clause] of [[scope, "org_units", "active=1"], [course, "courses", "status='published'"], [rule, "motivation_rules", "current_version>0"]]) {
    if (id !== null && (typeof id !== "string" || !db.prepare(`SELECT 1 FROM ${table} WHERE id=? AND ${clause}`).get(id))) {
      throw fail(400, "Подразделение, курс или механика недоступны.");
    }
  }
  return [title, description, body.format, body.metric, scope, course, rule, Number(body.format === "employee" && body.showNames === true), starts, ends];
}

function roster(db, row) {
  const units = new Map(db.prepare("SELECT * FROM org_units WHERE active=1").all().map(unit => [unit.id, unit]));
  const entrants = new Map();
  for (const employee of db.prepare("SELECT id,full_name,org_unit_id FROM employees WHERE employment_status='active' ORDER BY id").all()) {
    const path = new Map();
    let unit = units.get(employee.org_unit_id);
    while (unit && !path.has(unit.id)) {
      path.set(unit.id, unit);
      unit = units.get(unit.parent_id);
    }
    if (row.scope_org_id && !path.has(row.scope_org_id)) continue;
    const group = [...path.values()].find(item => item.unit_type === row.format);
    if (row.format !== "employee" && !group) continue;
    const id = group?.id ?? employee.id;
    if (!entrants.has(id)) entrants.set(id, { id, name: group?.name ?? employee.full_name, members: [] });
    entrants.get(id).members.push(employee.id);
  }
  return [...entrants.values()];
}

function standings(db, row, now) {
  if (row.closed_at) return db.prepare("SELECT entrant_id,score,place FROM competition_results WHERE competition_id=?").all(row.id);
  const from = [row.starts_at, row.published_at].sort().at(-1);
  const until = now < row.ends_at ? now : row.ends_at;
  const points = row.metric === "earned_points";
  const pointsQuery = `SELECT cm.entrant_id,sum(l.delta) AS score FROM competition_members cm
    JOIN points_ledger l ON l.employee_id=cm.employee_id
    LEFT JOIN motivation_event_awards a ON a.ledger_id=l.id LEFT JOIN motivation_events ev ON ev.id=a.event_id
    WHERE cm.competition_id=? AND l.occurred_at>=? AND l.occurred_at<?
      AND l.delta>0 AND l.event_type IN ('motivation.rule.award','learning.test.bonus') AND (? IS NULL OR l.rule_id=?)
      AND (ev.event_type IS NULL OR ev.event_type<>'motivation.competition.placement')
    GROUP BY cm.entrant_id`;
  const learningQuery = `SELECT cm.entrant_id,count(DISTINCT CASE WHEN ev.event_type='learning.test.passed'
      THEN json_array(cm.employee_id,json_extract(ev.context_json,'$.assignmentId'),json_extract(ev.context_json,'$.assessmentId'))
      ELSE ev.id END) AS score FROM competition_members cm JOIN motivation_events ev ON ev.employee_id=cm.employee_id
      WHERE cm.competition_id=? AND ev.recorded_at>=? AND ev.recorded_at<? AND ev.module_enabled=1
      AND ev.event_type=? AND (? IS NULL OR json_extract(ev.context_json,'$.courseId')=?) GROUP BY cm.entrant_id`;
  const params = [row.id, from, until];
  if (points) params.push(row.rule_id, row.rule_id);
  else params.push(row.metric === "course_completions" ? "learning.course.completed" : "learning.test.passed", row.course_id, row.course_id);
  return db.prepare(`WITH scores AS (${points ? pointsQuery : learningQuery}), totals AS (
    SELECT e.id AS entrant_id,COALESCE(s.score,0) AS score FROM competition_entrants e
    LEFT JOIN scores s ON s.entrant_id=e.id WHERE e.competition_id=?
  ) SELECT entrant_id,score,CASE WHEN score>0 THEN rank() OVER (ORDER BY score DESC) END AS place FROM totals`).all(...params, row.id);
}

function audit(db, actor, id, type, now, details = {}) {
  db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,?,'competition',?,?,?)`).run(randomUUID(), actor?.id ?? null, actor?.employeeNumber ?? "system", type, id, JSON.stringify(details), now);
}

function close(db, row, status, now, actor, reason = null) {
  if (row.status === "published") {
    const insert = db.prepare("INSERT INTO competition_results VALUES(?,?,?,?)");
    for (const result of standings(db, row, now)) insert.run(row.id, result.entrant_id, result.score, result.place);
  }
  db.prepare("UPDATE motivation_competitions SET status=?,closed_at=?,cancellation_reason=?,revision=revision+1 WHERE id=?")
    .run(status, now, reason, row.id);
  let awardedPoints = 0;
  if (status === "finished") {
    const members = db.prepare(`SELECT m.employee_id,r.place,r.score FROM competition_members m
      JOIN competition_results r ON r.competition_id=m.competition_id AND r.entrant_id=m.entrant_id
      JOIN employees e ON e.id=m.employee_id WHERE m.competition_id=? AND e.employment_status='active' ORDER BY m.employee_id`).all(row.id);
    const enabled = motivationEnabled(db);
    for (const member of members) {
      const points = member.place ? recordMotivationEvent(db, {
        eventType: competitionPlacement, employeeId: member.employee_id, sourceKey: row.id, date: now,
        context: { competitionId: row.id, place: member.place, score: member.score, format: row.format },
      }).points : 0;
      awardedPoints += points;
      if (enabled) publishPortalNotification(db, { employeeId: member.employee_id, category: "competition", source: row.id,
        title: `Итоги «${row.title}»`, body: member.place ? `Место: ${member.place}.${points ? ` Начислено баллов: ${points}.` : ""}`
          : "Результаты доступны в рейтинге.", view: "motivation", now });
    }
  }
  audit(db, actor, row.id, `competition.${status}`, now, { reason, awardedPoints });
}

export function settleCompetitions(db) {
  const now = nowIso();
  const due = db.prepare("SELECT id FROM motivation_competitions WHERE status='published' AND ends_at<=? ORDER BY ends_at LIMIT 30").all(now);
  for (const { id } of due) transaction(db, () => {
    const row = competition(db, id);
    if (row.status === "published") close(db, row, "finished", now, null);
  });
}

function overview(row, now, admin) {
  return { id: row.id, title: row.title, description: row.description, metric: row.metric, format: row.format,
    startsAt: row.published_at > row.starts_at ? row.published_at : row.starts_at, endsAt: row.ends_at,
    status: row.status === "published" ? row.ends_at <= now ? "settling" : row.starts_at > now ? "scheduled" : "running" : row.status,
    ...(admin && { revision: row.revision, scope: row.scope_org_id, course: row.course_id, rule: row.rule_id,
      showNames: Boolean(row.show_names), startsLocal: formatCompanyMinute(row.starts_at), endsLocal: formatCompanyMinute(row.ends_at) }),
  };
}

export async function handleCompetitions({ db, auth, req, res, url, json, readJson }) {
  const actor = auth.employee;
  const admin = url.pathname.startsWith(base);
  if (admin && !hasPermission(actor, "motivation.competitions", { global: true })) throw fail(403, "Требуется роль администратора.");
  if (!admin && !motivationEnabled(db)) throw fail(404, "Раздел мотивации отключён.");
  const prefix = admin ? base : staff;
  const suffix = url.pathname.slice(prefix.length);
  const match = suffix.match(/^\/([0-9a-f-]{36})(?:\/(publish|cancel|preview))?$/);
  const now = nowIso();
  if (!suffix && req.method === "GET") {
    const rows = admin ? db.prepare("SELECT * FROM motivation_competitions ORDER BY created_at DESC,id").all()
      : db.prepare(`SELECT c.* FROM motivation_competitions c JOIN competition_members m ON m.competition_id=c.id
          WHERE m.employee_id=? AND c.status<>'draft' ORDER BY c.created_at DESC,c.id`).all(actor.id);
    const options = admin ? {
      units: db.prepare("SELECT id,name FROM org_units WHERE active=1 ORDER BY name").all(),
      courses: db.prepare(`SELECT c.id,v.title AS name FROM courses c JOIN course_versions v ON v.course_id=c.id AND v.version=c.current_version
        WHERE c.status='published' ORDER BY v.title`).all(),
      rules: db.prepare(`SELECT r.id,v.name FROM motivation_rules r JOIN motivation_rule_versions v ON v.rule_id=r.id AND v.version=r.current_version ORDER BY v.name`).all(),
    } : {};
    return json(res, 200, { competitions: rows.map(row => overview(row, now, admin)), ...options });
  }
  if (match && req.method === "GET") {
    const row = competition(db, match[1]);
    const member = !admin && db.prepare("SELECT entrant_id FROM competition_members WHERE competition_id=? AND employee_id=?").get(row.id, actor.id);
    if (!admin && (!member || row.status === "draft" || match[2])) throw fail(404, "Соревнование не найдено.");
    if (admin && match[2] === "preview" && row.status === "draft") {
      const entrants = roster(db, row);
      return json(res, 200, { entrants: entrants.length, members: entrants.reduce((sum, entrant) => sum + entrant.members.length, 0) });
    }
    if (match[2]) throw fail(404, "Действие не найдено.");
    const entrants = new Map(db.prepare("SELECT * FROM competition_entrants WHERE competition_id=?").all(row.id).map(entrant => [entrant.id, entrant]));
    const rows = (row.published_at ? standings(db, row, now) : []).map(result => ({
      score: result.score, place: result.place, own: result.entrant_id === member?.entrant_id,
      name: entrants.get(result.entrant_id)[admin ? "name" : "public_name"],
    })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "ru"));
    return json(res, 200, { competition: overview(row, now, admin), rows });
  }
  if (!admin) throw fail(404, "Действие не найдено.");
  if ((!suffix && req.method === "POST") || (match && (req.method === "PUT" || req.method === "POST"))) {
    const body = await readJson(req, 8192);
    const result = transaction(db, () => {
      const now = nowIso();
      if (!suffix) {
        const id = randomUUID();
        const params = config(db, body, now);
        db.prepare(`INSERT INTO motivation_competitions(id,title,description,format,metric,scope_org_id,course_id,rule_id,show_names,starts_at,ends_at,created_at,created_by)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, ...params, now, actor.id);
        audit(db, actor, id, "competition.created", now);
        return competition(db, id);
      }
      const row = competition(db, match[1]);
      if (row.revision !== body?.revision) throw fail(409, "Соревнование изменилось. Обновите список.");
      if (!match[2] && req.method === "PUT" && row.status === "draft") {
        db.prepare(`UPDATE motivation_competitions SET title=?,description=?,format=?,metric=?,scope_org_id=?,course_id=?,rule_id=?,show_names=?,
          starts_at=?,ends_at=?,revision=revision+1 WHERE id=?`).run(...config(db, body, now), row.id);
        audit(db, actor, row.id, "competition.updated", now);
      } else if (match[2] === "publish" && req.method === "POST" && row.status === "draft" && row.ends_at > now && motivationEnabled(db)) {
        const entrants = roster(db, row);
        if (!entrants.length) throw fail(409, "В выбранной области нет участников этого формата.");
        const entrant = db.prepare("INSERT INTO competition_entrants VALUES(?,?,?,?)");
        const member = db.prepare("INSERT INTO competition_members VALUES(?,?,?)");
        entrants.forEach((item, index) => {
          entrant.run(row.id, item.id, item.name, row.format === "employee" && !row.show_names ? `Участник №${index + 1}` : item.name);
          for (const id of item.members) member.run(row.id, id, item.id);
        });
        db.prepare("UPDATE motivation_competitions SET status='published',published_at=?,revision=revision+1 WHERE id=?").run(now, row.id);
        audit(db, actor, row.id, "competition.published", now, { entrants: entrants.length });
      } else if (match[2] === "cancel" && req.method === "POST" && ["draft", "published"].includes(row.status) && (row.status === "draft" || row.ends_at > now)) {
        const reason = typeof body.reason === "string" ? body.reason.trim() : "";
        if (!reason || reason.length > 500) throw fail(400, "Укажите причину отмены.");
        close(db, row, "cancelled", now, actor, reason);
      } else throw fail(409, "Действие недоступно в текущем состоянии.");
      return competition(db, row.id);
    });
    return json(res, suffix ? 200 : 201, { competition: overview(result, nowIso(), true) });
  }
  throw fail(404, "Действие не найдено.");
}
