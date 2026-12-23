import { createHash, randomUUID } from "node:crypto";
import { activePortalAdmins, assertPortalAdminRemains, lastAdminError } from "./db/admin-access.mjs";
import { detectDelimiter, parseCsv } from "./staff-csv.mjs";
import { formatCompanyMinute, parseCompanyMinute } from "./company-calendar.mjs";
import { commitEmployeeServiceImport, daysFromCsv } from "./employee-services.mjs";
import { rehireReviewDays, requireReturnChoices, restartEmployeeLearning, rosterReturnReviews } from "./rehire-learning.mjs";

const manualRowLimit = 10_000;
const gatewayRowLimit = 1_000;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const externalPersonPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function manualRosterPersonKey(value) {
  return typeof value === "string" && externalPersonPattern.test(value) ? `roster:${value}` : null;
}
const fail = (status, message) => Object.assign(new Error(message), { status });
const hash = value => createHash("sha256").update(value).digest("hex");
const foldName = value => value.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("ru");
const birthKey = value => {
  const local = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value || "");
  return local ? `${local[3]}-${local[2].padStart(2, "0")}-${local[1].padStart(2, "0")}` : value;
};

export function normalizePhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 10) digits = `7${digits}`;
  if (digits.length === 11 && digits[0] === "8") digits = `7${digits.slice(1)}`;
  return digits.length === 11 && digits[0] === "7" ? digits : "";
}

const aliases = {
  fullName: ["full_name", "фио", "фио сотрудника"],
  email: ["email", "почта", "адрес почты", "корпоративная почта"],
  employeeNumber: ["employee_number", "табельный номер"],
  portalId: ["portal_id", "id в портале"],
  personId: ["person_id", "идентификатор сотрудника", "идентификатор 1с", "guid"],
  leaveDays: ["available_days", "остаток отпуска", "доступно дней отпуска"],
  leaveAsOf: ["leave_as_of", "дата остатка отпуска"],
  phone: ["phone", "телефон", "номер телефона", "номер мобильный", "мобильный телефон"],
  positionTitle: ["position", "position_title", "должность", "наименование должности"],
  hireDate: ["hire_date", "дата приема", "дата приёма", "дата трудоустройства"],
  birthDate: ["birth_date", "дата рождения"],
  orgReference: ["org_unit_id", "org_unit_code", "код подразделения"],
};

function checkDuplicates(rows) {
  for (const field of ["employeeNumber", "email", "phone", "personId", "portalId"]) {
    const values = rows.map(row => row[field]).filter(Boolean);
    if (new Set(values).size !== values.length) throw fail(400, "В списке повторяется табельный номер, контакт или идентификатор сотрудника.");
  }
  return rows;
}

function rosterLeave(value, date, line) {
  const leaveDays = value ? daysFromCsv(value,line) : null;
  if (date && (leaveDays==null || !parseCompanyMinute(`${date}T00:00`))) {
    throw fail(400,`Строка ${line}: укажите остаток отпуска и его дату в формате ГГГГ-ММ-ДД.`);
  }
  return {leaveDays,leaveAsOf:date || null};
}

export function parseManualRoster(csv) {
  if (typeof csv !== "string") throw fail(400, "Выберите CSV с полным кадровым списком.");
  const source = csv.replace(/^\uFEFF/, "");
  const rowLines = [];
  let rows;
  const rowLimitMessage = "CSV должен содержать от одной до 10 000 строк сотрудников.";
  try { rows = parseCsv(source, detectDelimiter(source.trimStart().split(/\r?\n/, 1)[0]), manualRowLimit + 1, rowLines); }
  catch (error) { throw fail(400, error.code === "CSV_ROW_LIMIT" ? rowLimitMessage : "В CSV есть незакрытая кавычка."); }
  const [header, ...entries] = rows;
  if (!entries.length) throw fail(400, rowLimitMessage);
  const labels = header.map(value => value.trim());
  const headers = labels.map(value => value.toLowerCase());
  if (new Set(headers).size !== headers.length) throw fail(400, "Названия столбцов кадрового списка должны быть уникальными.");
  const indexes = Object.fromEntries(Object.entries(aliases).map(([field, names]) => [field, headers.findIndex(value => names.includes(value))]));
  if (indexes.fullName < 0) throw fail(400, "Укажите столбец ФИО.");
  const standardHeaders = new Set(Object.values(aliases).flat());
  const departmentColumn = headers.indexOf("подразделение");
  const additionalColumns = headers.flatMap((name, index) => {
    if (standardHeaders.has(name) || index === departmentColumn || !name) return [];
    if (name.length > 100) throw fail(400, `Сократите название дополнительного столбца № ${index + 1} до 100 символов.`);
    return [{ name, label: labels[index], index, filled: 0 }];
  });
  const optionalByIndex = new Map(additionalColumns.map(column => [column.index, column]));
  if (indexes.leaveAsOf >= 0 && indexes.leaveDays < 0) throw fail(400, "Добавьте столбец available_days для даты остатка отпуска.");
  const people = checkDuplicates(entries.map((row, index) => {
    const line = rowLines[index + 1];
    const get = (field, max) => String(row[indexes[field]] || "").trim().slice(0, max);
    const name = get("fullName", 180);
    const email = indexes.email < 0 ? undefined : get("email", 254).toLowerCase();
    const phone = indexes.phone < 0 ? undefined : normalizePhone(get("phone", 64));
    const portalId = get("portalId", 181);
    if (portalId.length > 180) throw fail(400, `Строка ${line}: проверьте portal_id.`);
    const personId = get("personId", 129);
    if (personId && !externalPersonPattern.test(personId)) throw fail(400, `Строка ${line}: проверьте постоянный идентификатор person_id.`);
    const legacyNumber = get("employeeNumber", 80);
    const employeeNumber = legacyNumber || (personId ? `PORTAL-${hash(personId).slice(0, 32)}` : "");
    if (!name || email && !emailPattern.test(email) || get("phone", 64) && !phone) {
      throw fail(400, `Строка ${line}: укажите ФИО и проверьте заполненные контакты.`);
    }
    const leave = rosterLeave(get("leaveDays",20),get("leaveAsOf",20),line);
    const attributes = departmentColumn < 0 ? null : { подразделение: String(row[departmentColumn] || "").trim().slice(0, 500) };
    const additionalValues = Object.create(null);
    for (const [index, cell] of row.entries()) {
      const column = optionalByIndex.get(index);
      if (!column) continue;
      const value = cell.trim().slice(0, 500);
      if (value) column.filled++;
      additionalValues[column.name] = value;
    }
    return { fullName: name, email, phone, employeeNumber, portalId, personId, ...leave, attributes, additionalValues, line,
      positionTitle: indexes.positionTitle < 0 ? undefined : get("positionTitle", 180),
      hireDate: indexes.hireDate < 0 ? undefined : get("hireDate", 40),
      birthDate: indexes.birthDate < 0 ? undefined : get("birthDate", 40), orgReference: get("orgReference", 180) };
  }));
  checkAmbiguousNames(people);
  return { employees: people, additionalColumns: additionalColumns.map(({ index, ...column }) => column) };
}

export function rosterColumns(file, requested = []) {
  const allowed = new Set(file.additionalColumns.map(column => column.name));
  if (!Array.isArray(requested) || new Set(requested).size !== requested.length || requested.some(name => !allowed.has(name))) {
    throw fail(400, "Выберите дополнительные столбцы из предпросмотра этого файла.");
  }
  const selected = new Set(requested);
  return file.additionalColumns.map(column => column.name).filter(name => selected.has(name));
}

export function rosterWithColumns(file, columns = []) {
  return file.employees.map(({ additionalValues, ...row }) => {
    if (!columns.length) return row;
    const attributes = Object.assign(Object.create(null), row.attributes);
    for (const name of columns) {
      if (Object.hasOwn(additionalValues, name)) attributes[name] = additionalValues[name];
    }
    return { ...row, attributes };
  });
}

function checkAmbiguousNames(people) {
  const names = new Map();
  for (const row of people) {
    const key = foldName(row.fullName);
    const nameOnly = !row.portalId && !row.employeeNumber && !row.personId;
    const previous = names.get(key);
    if (previous && (previous.nameOnly || nameOnly)) {
      throw fail(400, `Строки ${previous.line} и ${row.line}: совпадает ФИО. Укажите ID в портале для существующих карточек.`);
    }
    names.set(key, { line: row.line, nameOnly });
  }
}

export function parseGatewayRoster(message, now) {
  const rows = message.rows;
  if (message.mode !== "full_snapshot" || !Array.isArray(rows) || rows.length < 1 || rows.length > gatewayRowLimit || message.recordCount !== rows.length) {
    throw fail(400, `Для синхронизации нужен полный реестр от 1 до ${gatewayRowLimit} строк. recordCount должен совпадать с числом записей.`);
  }
  const stamp = message.snapshotAt;
  if (typeof stamp !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(stamp)) throw fail(400, "Укажите время выгрузки snapshotAt в UTC.");
  const canonical = stamp.length === 20 ? `${stamp.slice(0, -1)}.000Z` : stamp;
  const date = new Date(canonical);
  if (!Number.isFinite(+date) || date.toISOString() !== canonical || +date > Date.parse(now) + 300_000) throw fail(400, "Время выгрузки некорректно или находится в будущем.");
  const snapshotDay = formatCompanyMinute(canonical).slice(0,10);
  const today = formatCompanyMinute(now).slice(0,10);
  const employees = checkDuplicates(rows.map((row, index) => {
    const line = index + 1;
    function text(key, max) {
      if (row?.[key] == null) return undefined;
      if (typeof row[key] !== "string" || row[key].trim().length > max) throw fail(400, `Строка ${line}: проверьте поле ${key}.`);
      return row[key].trim();
    }
    const employeeNumber = text("employeeNumber", 80);
    const portalId = text("portalId", 180);
    const personId = text("personId", 128);
    const fullName = text("fullName", 180);
    const email = text("email", 254)?.toLowerCase();
    const rawPhone = text("phone", 64);
    const phone = rawPhone === undefined ? undefined : normalizePhone(rawPhone);
    if (personId && !externalPersonPattern.test(personId) || !fullName || email && !emailPattern.test(email) || rawPhone && !phone) {
      throw fail(400, `Строка ${line}: проверьте ФИО, идентификатор и переданные контакты.`);
    }
    const balance = typeof row.availableDays==="number" ? String(row.availableDays) : text("availableDays",20);
    const leave = rosterLeave(balance,text("leaveAsOf",20),line);
    if (leave.leaveDays!=null) {
      leave.leaveAsOf ??= snapshotDay;
      if (leave.leaveAsOf>snapshotDay || leave.leaveAsOf>today) {
        throw fail(400,`Строка ${line}: дата остатка отпуска не может быть позже даты выгрузки или сегодняшнего дня.`);
      }
    }
    return { employeeNumber, portalId, personId, fullName, email, phone, orgReference: text("orgUnitCode", 180), positionTitle: text("positionTitle", 180),
      hireDate: text("hireDate", 40), birthDate: text("birthDate", 40), ...leave, line };
  }));
  checkAmbiguousNames(employees);
  return { employees, snapshotAt: canonical };
}

function mapOrgUnits(db, rows, status) {
  const find = db.prepare("SELECT id FROM org_units WHERE active=1 AND (id=? OR external_id=?) LIMIT 2");
  const byName = db.prepare("SELECT id FROM org_units WHERE active=1 AND name=? LIMIT 2");
  const result = new Map();
  const unmatched = [];
  for (const row of rows) {
    const label = row.attributes?.["подразделение"];
    if (!row.orgReference && !label) continue;
    const locations = row.orgReference ? find.all(row.orgReference, row.orgReference) : byName.all(label);
    if (!row.orgReference && locations.length === 0) {
      unmatched.push(row.line);
      continue;
    }
    const units = locations;
    if (units.length !== 1) throw fail(status, `Строка ${row.line}: код подразделения отсутствует в активной структуре или неоднозначен.`);
    result.set(row.line, units[0].id);
  }
  return { units: result, unmatched };
}

function rosterLeaveBatches(db, writes, now) {
  const batches = new Map();
  const today = formatCompanyMinute(now).slice(0, 10);
  const previous = db.prepare("SELECT as_of FROM employee_leave_balances WHERE employee_id=?");
  for (const row of writes) {
    if (row.leaveDays==null) continue;
    const asOf = row.leaveAsOf || today;
    if (asOf > today) throw fail(400, `Строка ${row.line}: дата остатка отпуска находится в будущем.`);
    if ((previous.get(row.next.id)?.as_of || "") > asOf) throw fail(409, `Строка ${row.line}: в портале есть более свежий остаток отпуска.`);
    if (!batches.has(asOf)) batches.set(asOf, []);
    batches.get(asOf).push({ employeeKey:row.next.id,line:row.line,days:row.leaveDays });
  }
  return batches;
}

function rosterPlan(db, employees, now, phoneFingerprint, gatewaySource, orgStatus = 409) {
  const current = db.prepare(`SELECT id,employee_number,full_name,employment_status,updated_at,org_unit_id,archived_at FROM employees ORDER BY id`).all();
  const admins = activePortalAdmins(db, now);
  const { units, unmatched } = mapOrgUnits(db, employees, orgStatus);
  const writes = rosterWrites(db, employees, units, phoneFingerprint, gatewaySource);
  const incoming = new Set(writes.map(row => row.next.id));
  if (!admins.some(admin => incoming.has(admin.id))) throw fail(409, lastAdminError);
  const adminIds = new Set(admins.map(admin=>admin.id));
  const adminWrites = writes.filter(({next,account}) => adminIds.has(next.id) && account?.hasPassword);
  if (adminWrites.some(row=>row.loginChanged || row.contactChanged) &&
      !adminWrites.some(({next,login}) => emailPattern.test(login) || next.contact_email ||
        next.contact_phone_hash && phoneFingerprint("70000000000"))) {
    throw fail(409, "Сохраните действующий email или телефон для входа хотя бы одного администратора.");
  }
  const missing = current.filter(row => row.employment_status !== "inactive" && !incoming.has(row.id));
  const leaveBatches = rosterLeaveBatches(db, writes, now);
  const leaveRows = writes.filter(row=>row.leaveDays!=null).length;
  const accounts = writes.flatMap(({account})=>account ? [[account.id,account.login,account.hasPassword]] : []);
  return { admins, writes, missing, leaveBatches, leaveRows, unmatched, revision: hash(JSON.stringify({ current, admins, accounts, units: [...units], unmatched })) };
}

export function previewRoster(db, employees, now, phoneFingerprint) {
  const plan = rosterPlan(db, employees, now, phoneFingerprint, null, 400);
  const changes = plan.missing.map(row => ({employeeId:row.id,fullName:row.full_name,kind:"deactivated",fields:["status"]}));
  for (const row of plan.writes) {
    const {old,next,changed,line} = row;
    if (!changed) continue;
    const {kind,fields} = rosterChange(row);
    changes.push({employeeId:old?.id ?? null,fullName:next.full_name,kind,fields,line,
      previousName:fields.includes("name") ? old.full_name : null});
  }
  return { revision:plan.revision, returnReviewDays: rehireReviewDays, returnReviews: rosterReturnReviews(plan.writes, now), leaveRows:plan.leaveRows,
    unmatchedUnits: { count: plan.unmatched.length, lines: plan.unmatched.slice(0, 20) }, changes,
    ...rosterCounts(plan.writes,plan.missing) };
}

export function latestRosterSnapshot(db) {
  return db.prepare(`SELECT source_name AS source,snapshot_at AS snapshotAt,
    COALESCE(applied_at,created_at) AS appliedAt,COALESCE(snapshot_at,applied_at,created_at) AS dataAt,total_rows AS employees
    FROM registry_import_runs WHERE mode='full_snapshot' AND status='applied'
    ORDER BY dataAt DESC,rowid DESC LIMIT 1`).get() ?? null;
}

export function latestRosterSnapshotAt(db) {
  return latestRosterSnapshot(db)?.dataAt ?? null;
}

function rosterWrites(db, entries, units, phoneFingerprint, gatewaySource) {
  const select = db.prepare("SELECT * FROM employees WHERE employee_number=?");
  const person = db.prepare("SELECT * FROM employees WHERE source_person_id=?");
  const byId = db.prepare("SELECT * FROM employees WHERE id=?");
  const byName = new Map();
  if (entries.some(row => !row.employeeNumber && !row.portalId)) {
    for (const { id, full_name } of db.prepare("SELECT id, full_name FROM employees").iterate()) {
      const key = foldName(full_name);
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(id);
    }
  }
  const contactEmails = new Map(), contactPhones = new Map(), logins = new Map(), accounts = new Map();
  function indexOwner(index, key, number) {
    if (!key) return;
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(number);
  }
  function hasOtherOwner(index, key, number) {
    const owners = index.get(key);
    return Boolean(owners && (owners.size > 1 || !owners.has(number)));
  }
  for (const row of db.prepare(`SELECT e.employee_number,lower(e.contact_email) AS email,e.contact_phone_hash AS phone,
    a.id AS account_id,a.login,a.password_hash IS NOT NULL AS has_password
    FROM employees e LEFT JOIN accounts a ON a.employee_id=e.id`).iterate()) {
    indexOwner(contactEmails, row.email, row.employee_number);
    indexOwner(contactPhones, row.phone, row.employee_number);
    indexOwner(logins, row.login?.toLowerCase(), row.employee_number);
    if (row.account_id) accounts.set(row.employee_number,{id:row.account_id,login:row.login,hasPassword:Boolean(row.has_password)});
  }
  const emails = new Set();
  const phones = new Set();
  const employeeIds = new Set();
  return entries.map(row => {
    const incomingPhoneHash = row.phone ? phoneFingerprint(row.phone) : null;
    if (row.phone && !incomingPhoneHash) throw fail(409, "Для импорта телефонов нужен ключ PORTAL_CONTACT_HMAC_KEY.");
    const sourceId = row.personId
      ? gatewaySource ? `gateway:${gatewaySource}:${row.personId}` : manualRosterPersonKey(row.personId)
      : null;
    const linked = sourceId ? person.get(sourceId) : null;
    const numbered = row.employeeNumber ? select.get(row.employeeNumber) : null;
    const identified = row.portalId ? byId.get(row.portalId) : null;
    if (row.portalId && !identified) throw fail(409, `Строка ${row.line}: ID сотрудника в портале не найден.`);
    if (identified && [linked, numbered].some(match => match && match.id !== identified.id)) {
      throw fail(409, `Строка ${row.line}: идентификаторы указывают на разных сотрудников.`);
    }
    if (linked && row.employeeNumber && (numbered && linked.id !== numbered.id ||
        gatewaySource && linked.employee_number !== row.employeeNumber)) {
      throw fail(409, `Строка ${row.line}: идентификаторы указывают на разных сотрудников.`);
    }
    let old = identified || linked || numbered;
    if (!old && !row.employeeNumber) {
      const matches = byName.get(foldName(row.fullName)) || [];
      if (matches.length > 1) throw fail(409, `Строка ${row.line}: в портале несколько сотрудников с таким ФИО. Укажите portal_id.`);
      if (matches.length === 1) {
        old = byId.get(matches[0]);
        if (row.birthDate && old.birth_date && birthKey(row.birthDate) !== birthKey(old.birth_date)) {
          throw fail(409, `Строка ${row.line}: ФИО совпало, но даты рождения различаются. Проверьте карточку перед импортом.`);
        }
      }
    }
    if (sourceId && !old && !gatewaySource) {
      const matches = new Set([...(contactEmails.get(row.email) ?? []), ...(contactPhones.get(incomingPhoneHash) ?? [])]);
      const candidate = matches.size === 1 ? select.get(matches.values().next().value) : null;
      if (matches.size > 1 || candidate && candidate.full_name.trim().toLocaleLowerCase("ru") !== row.fullName.trim().toLocaleLowerCase("ru")) {
        throw fail(409, `Строка ${row.line}: проверьте первое сопоставление сотрудника по контакту.`);
      }
      old = candidate;
    }
    if (sourceId && old?.source_person_id && old.source_person_id !== sourceId) {
      throw fail(409, `Строка ${row.line}: постоянный идентификатор не совпадает с сохранённым сотрудником.`);
    }
    const personId = sourceId || old?.source_person_id || null;
    const employeeNumber = old?.employee_number || row.employeeNumber || `PORTAL-${randomUUID()}`;
    const email = row.email === undefined ? old?.contact_email || null : row.email || null;
    const phone = row.phone === undefined ? old?.contact_phone_hash || null : incomingPhoneHash;
    if (row.personId && old && !old.source_person_id && !(
      row.email && row.email === old.contact_email?.toLowerCase() || incomingPhoneHash && incomingPhoneHash === old.contact_phone_hash
    )) throw fail(409, `Строка ${row.line}: для первого сопоставления нужен совпадающий контакт из реестра.`);
    if ((email && (emails.has(email) || hasOtherOwner(contactEmails, email, employeeNumber) || hasOtherOwner(logins, email, employeeNumber))) ||
        (phone && (phones.has(phone) || hasOtherOwner(contactPhones, phone, employeeNumber) ||
          hasOtherOwner(logins, row.phone, employeeNumber) || hasOtherOwner(logins, `phone:${phone}`, employeeNumber)))) {
      throw fail(409, `Строка ${row.line}: контакт уже закреплён за другим сотрудником или учётной записью.`);
    }
    if (email) emails.add(email);
    if (phone) phones.add(phone);
    let attributes = old?.source_attributes_json || "{}";
    if (row.attributes) {
      const merged = Object.assign(Object.create(null),JSON.parse(attributes));
      for (const [key,value] of Object.entries(row.attributes)) {
        if (value) merged[key]=value;
        else delete merged[key];
      }
      attributes=JSON.stringify(merged);
    }
    const next = { id: old?.id || `employee:${employeeNumber}`, employee_number: employeeNumber, source_person_id: personId,
      full_name: row.fullName, position_title: row.positionTitle === undefined ? old?.position_title ?? null : row.positionTitle || null,
      hire_date: row.hireDate === undefined ? old?.hire_date ?? null : row.hireDate || null,
      birth_date: row.birthDate === undefined ? old?.birth_date ?? null : row.birthDate || null,
      source_attributes_json: attributes,
      org_unit_id: units.get(row.line) || old?.org_unit_id || null, employment_status: "active", contact_email: email, contact_phone_hash: phone };
    if (employeeIds.has(next.id)) throw fail(409, `Строка ${row.line}: сотрудник уже присутствует в списке.`);
    employeeIds.add(next.id);
    const account = accounts.get(employeeNumber);
    const contactChanged = Boolean(old && (old.contact_email !== email || old.contact_phone_hash !== phone));
    const login = rosterLogin(account,email,phone,contactChanged || row.email !== undefined || row.phone !== undefined);
    const loginChanged = Boolean(account && login !== account.login);
    return { old, next, leaveDays: row.leaveDays, leaveAsOf: row.leaveAsOf, line: row.line, account, login, loginChanged, contactChanged,
      changed: !old || loginChanged || Object.entries(next).some(([key, value]) => old[key] !== value) };
  });
}

function rosterLogin(account,email,phone,reviewContacts) {
  if (!account?.hasPassword || !reviewContacts) return account?.login;
  const phoneLogin = phone ? `phone:${phone}` : null;
  if (account.login.toLowerCase() === email || account.login === phoneLogin) return account.login;
  return email || phoneLogin || `roster-disabled:${hash(account.id)}`;
}

function rosterCounts(writes, missing) {
  return {
    added:writes.filter(row=>!row.old).length,
    updated:writes.filter(({old,changed})=>Boolean(old && changed)).length,
    unchanged:writes.filter(row=>!row.changed).length,
    reactivated:writes.filter(({old})=>old && old.employment_status!=="active").length,
    deactivated:missing.length,
  };
}

const rosterChangeFields = {
  full_name:"name", position_title:"position", org_unit_id:"unit", hire_date:"hireDate", birth_date:"birthday",
  contact_email:"email", contact_phone_hash:"phone", employment_status:"status", source_person_id:"source",
  source_attributes_json:"attributes",
};

function rosterChange({old,next,loginChanged}) {
  const fields = old ? Object.entries(rosterChangeFields).filter(([key]) => old[key] !== next[key]).map(([,label]) => label) : [];
  if (loginChanged) fields.push("login");
  return {
    kind:!old ? "added" : old.employment_status !== "active" ? "reactivated" : "updated",
    fields,
  };
}

// The caller commits this together with the manual confirmation or the gateway receipt.
export function commitRoster(db, employees, { now, phoneFingerprint, expectedRevision, snapshotAt = null, actor = null, source = "portal_csv",
  requestedAt = now, returnChoices, gatewayDecision = null, includeEmployees = true }) {
  const plan = rosterPlan(db, employees, now, phoneFingerprint, snapshotAt ? source : null);
  if (expectedRevision && plan.revision !== expectedRevision) throw fail(409, "Кадровый список или доступ администраторов изменился. Загрузите файл для нового предпросмотра.");
  if (snapshotAt) {
    const latest = latestRosterSnapshotAt(db);
    if (latest && snapshotAt <= latest) throw fail(409, "В портале уже применён полный список с таким же или более поздним временем выгрузки.");
  }
  const { writes } = plan;
  const returnReviews = rosterReturnReviews(writes,snapshotAt || requestedAt);
  const gatewayReviews = snapshotAt && returnReviews.map(({fullName,...review})=>review)
    .sort((a,b)=>a.employeeId.localeCompare(b.employeeId));
  if (gatewayReviews?.length && (!gatewayDecision?.choices_json || gatewayDecision.reviews_json!==JSON.stringify(gatewayReviews))) {
    throw Object.assign(fail(425,"Нужен выбор режима обучения для возвращающихся сотрудников."),{gatewayReviews,snapshotAt});
  }
  const choices = requireReturnChoices(returnReviews,snapshotAt ? (returnReviews.length ? JSON.parse(gatewayDecision.choices_json) : undefined) : returnChoices);
  const summary = rosterCounts(writes,plan.missing);
  const save = db.prepare(`INSERT INTO employees(id,employee_number,source_person_id,full_name,position_title,hire_date,birth_date,
    source_attributes_json,org_unit_id,employment_status,contact_email,contact_phone_hash,source_system,source_updated_at,imported_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(employee_number) DO UPDATE SET source_person_id=excluded.source_person_id,
    full_name=excluded.full_name,position_title=excluded.position_title,hire_date=excluded.hire_date,birth_date=excluded.birth_date,
    source_attributes_json=excluded.source_attributes_json,org_unit_id=excluded.org_unit_id,employment_status=excluded.employment_status,
    contact_email=excluded.contact_email,contact_phone_hash=excluded.contact_phone_hash,source_system=excluded.source_system,
    source_updated_at=excluded.source_updated_at,updated_at=excluded.updated_at,archived_at=NULL`);
  const revokeInvites = db.prepare("UPDATE registration_invites SET status='revoked' WHERE employee_id=? AND status='pending'");
  const expireRequests = db.prepare("UPDATE registration_requests SET status='expired' WHERE employee_id=? AND status IN ('pending','approved','verified')");
  const expireChallenges = db.prepare("UPDATE auth_challenges SET status='expired' WHERE employee_id=? AND status IN ('pending','waiting_contact','verified') AND session_issued_at IS NULL");
  const revokeSessions = db.prepare("UPDATE portal_sessions SET revoked_at=? WHERE employee_id=? AND revoked_at IS NULL");
  const updateLogin = db.prepare("UPDATE accounts SET login=?,updated_at=? WHERE id=?");
  const archive = db.prepare("UPDATE employees SET employment_status='inactive',updated_at=?,source_updated_at=?,archived_at=? WHERE id=?");
  const log = db.prepare(`INSERT INTO audit_log(id,actor_employee_id,actor_login,action,object_type,object_id,after_json,occurred_at)
    VALUES(?,?,?,?,?,?,?,?)`);
  const note = (action, type, id, detail) => log.run(randomUUID(), actor?.id || null, actor?.employeeNumber || `gateway:${source}`, action, type, id, JSON.stringify(detail), now);
  function revokeRegistration(id) { revokeInvites.run(id); expireRequests.run(id); expireChallenges.run(id); }

  const sourceSystem = snapshotAt ? `gateway:${source}` : "manual_import";
  const runId = randomUUID();
  db.prepare(`INSERT INTO registry_import_runs(id,source_name,mode,status,total_rows,accepted_rows,imported_by,created_at,applied_at,snapshot_at,changes_available)
    VALUES(?,?,'full_snapshot','applied',?,?,?,?,?,?,1)`).run(runId,snapshotAt?`gateway:${source}`:source,employees.length,employees.length,
    actor?.id||null,requestedAt,now,snapshotAt);
  const track = db.prepare("INSERT INTO registry_import_changes(run_id,employee_number,full_name,change_type,fields_json) VALUES(?,?,?,?,?)");
  const skipHireJobs = db.prepare(`UPDATE learning_automation_jobs SET state='skipped',finished_at=?,detail=?
    WHERE employee_id=? AND event_key LIKE 'staff:%' AND state='pending' AND created_at=?`);
  let restarted = 0, restartedAssignments = 0;
  for (const row of writes) {
    const {old,next,changed,account,login,loginChanged,contactChanged} = row;
    if (!changed) continue;
    save.run(next.id, next.employee_number, next.source_person_id, next.full_name, next.position_title, next.hire_date, next.birth_date,
      next.source_attributes_json, next.org_unit_id, next.employment_status, next.contact_email, next.contact_phone_hash,
      sourceSystem, snapshotAt || now, now, now);
    if (old?.employment_status === "inactive") {
      const mode = Object.hasOwn(choices, next.id) ? choices[next.id] : "continue";
      skipHireJobs.run(now, "Режим обучения при возврате задан кадровым импортом.", next.id, now);
      const assignments = mode === "restart" ? restartEmployeeLearning(db,next.id,actor?.id || gatewayDecision?.decided_by || null,runId,now) : 0;
      if (mode === "restart") {
        restarted++;
        restartedAssignments += assignments;
      }
      note("employee.roster_returned", "employee", next.id, { mode, assignments });
    }
    if (loginChanged) updateLogin.run(login,now,account.id);
    if (contactChanged || loginChanged) revokeRegistration(next.id);
    if (loginChanged || old?.contact_email && old.contact_email !== next.contact_email ||
        old?.contact_phone_hash && old.contact_phone_hash !== next.contact_phone_hash) {
      revokeSessions.run(now,next.id);
    }
    note("employee.registration_roster_imported", "employee", next.id,
      { employeeNumber: next.employee_number, hasEmail: Boolean(next.contact_email), hasPhone: Boolean(next.contact_phone_hash) });
    const {kind,fields} = rosterChange(row);
    track.run(runId,next.employee_number,next.full_name,kind,JSON.stringify(fields));
  }
  for (const [asOf, groups] of plan.leaveBatches) {
    commitEmployeeServiceImport(db,{kind:"leave",asOf,identityColumn:"portal_id",rowCount:groups.length,groups},
      {actor,now,source:snapshotAt ? source : "manual"});
  }
  for (const employee of plan.missing) {
    archive.run(now, snapshotAt || now, now, employee.id);
    revokeRegistration(employee.id);
    revokeSessions.run(now, employee.id);
    note("employee.roster_access_revoked", "employee", employee.id, { employeeNumber: employee.employee_number });
    track.run(runId,employee.employee_number,employee.full_name,"deactivated",'["status"]');
  }
  assertPortalAdminRemains(db, plan.admins, now);
  note("employee.roster_snapshot_applied","registry_import_run",runId,{source,snapshotAt,...summary,leaveRows:plan.leaveRows});
  const outcome = { runId, restarted, restartedAssignments, ...summary, leaveRows:plan.leaveRows };
  if (!includeEmployees) return outcome;
  const publicRows = writes.map(({ next: { source_person_id, source_attributes_json, org_unit_id, contact_email, contact_phone_hash, ...row } }) =>
    ({ ...row, hasEmail: Boolean(contact_email), hasPhone: Boolean(contact_phone_hash) }));
  return { ...outcome, employees: publicRows };
}
