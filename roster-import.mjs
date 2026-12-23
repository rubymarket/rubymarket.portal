import { createHash, randomBytes } from "node:crypto";
import { commitRoster, parseManualRoster, previewRoster, rosterColumns, rosterWithColumns } from "./employee-roster.mjs";

const importPath = "/api/admin/registration/import";
const partsPath = `${importPath}/parts`;
const changesPath = `${importPath}/preview-changes`;
export const rosterImportPaths = [importPath, partsPath, changesPath];

const partLength = 128 * 1024;
const maxUploadBytes = 8 * 1024 * 1024;
const maxRequestBytes = 1024 * 1024;
const maxConfirmationBytes = 6 * 1024 * 1024;
const maxParts = 128;
const ttl = 30 * 60 * 1000;
const drafts = new Map();
const error = (status, message) => Object.assign(new Error(message), { status });
const uploadUnavailable = () => error(410, "Загрузка кадрового списка недоступна. Выберите файл ещё раз.");

function keepDraft(employeeId, draft) {
  clearTimeout(draft.timer);
  draft.validUntil = Date.now() + ttl;
  draft.timer = setTimeout(() => {
    if (drafts.get(employeeId) === draft) drafts.delete(employeeId);
  }, ttl).unref();
  drafts.set(employeeId, draft);
}

function replaceDraft(auth, draft) {
  clearTimeout(drafts.get(auth.employee.id)?.timer);
  draft.session = auth.session.tokenHash;
  keepDraft(auth.employee.id, draft);
}

function currentDraft(auth) {
  const draft = drafts.get(auth.employee.id);
  return draft && draft.session === auth.session.tokenHash && draft.validUntil > Date.now() ? draft : null;
}

function receivePart(auth, body) {
  const { uploadId, index, total, csv } = body ?? {};
  if (typeof uploadId !== "string" || !/^[a-f0-9]{32}$/.test(uploadId) || !Number.isInteger(index) ||
      !Number.isInteger(total) || total < 1 || total > maxParts || index < 0 || index >= total ||
      typeof csv !== "string" || !csv.length || csv.length > partLength) {
    throw error(400, "Проверьте номер и размер части кадрового списка.");
  }
  let draft = currentDraft(auth);
  if (draft?.uploadId !== uploadId) {
    if (index !== 0) throw uploadUnavailable();
    draft = { uploadId, total, parts: [], digests: [], bytes: 0 };
    replaceDraft(auth, draft);
  }

  if (draft.total !== total || index > draft.digests.length) throw error(409, "Нарушен порядок загрузки кадрового списка.");
  const digest = createHash("sha256").update(csv).digest("hex");
  if (index < draft.digests.length) {
    if (draft.digests[index] !== digest) throw error(409, "Эта часть кадрового списка уже загружена с другим содержимым.");
    return { received: draft.digests.length };
  }

  const bytes = Buffer.byteLength(csv);
  if (draft.bytes + bytes > maxUploadBytes) throw error(413, "Размер кадрового списка превышает 8 МБ после декодирования CSV.");
  draft.parts.push(csv);
  draft.digests.push(digest);
  draft.bytes += bytes;
  keepDraft(auth.employee.id, draft);
  return { received: draft.digests.length };
}

function preparePreview(db, auth, body, phoneFingerprint) {
  if (body.previewToken !== undefined) {
    const draft = requirePreview(auth, body.previewToken);
    const { preview } = draft;
    if (preview.result) throw error(409, "Этот полный список уже применён.");
    draft.preview = reviewFile(db, preview.file, body.additionalColumns, phoneFingerprint, preview.summary.previewToken);
    keepDraft(auth.employee.id, draft);
    return draft.preview.summary;
  }
  let draft;
  let csv = body.csv;
  if (body.uploadId !== undefined) {
    draft = currentDraft(auth);
    if (!draft || draft.uploadId !== body.uploadId || typeof body.uploadId !== "string") throw uploadUnavailable();
    if (draft.preview) return draft.preview.summary;
    if (draft.digests.length !== draft.total) throw error(409, "Загружены ещё не все части кадрового списка.");
    csv = draft.parts.join("");
  } else if (typeof csv === "string" && Buffer.byteLength(csv) > maxRequestBytes) {
    throw error(413, "Для большого CSV используйте загрузку через форму кадрового списка.");
  }
  const preview = reviewFile(db, parseManualRoster(csv), [], phoneFingerprint);
  if (draft) {
    draft.parts = null;
    draft.preview = preview;
    keepDraft(auth.employee.id, draft);
  } else replaceDraft(auth, { preview });
  return preview.summary;
}

function reviewFile(db, file, additionalColumns, phoneFingerprint, previewToken = randomBytes(18).toString("hex")) {
  const columns = rosterColumns(file, additionalColumns);
  const reviewedAt = new Date().toISOString();
  const { revision, changes, ...summary } = previewRoster(db, rosterWithColumns(file, columns), reviewedAt, phoneFingerprint);
  return { file, columns, reviewedAt, revision, changes, summary: { previewToken, ...summary,
    additionalColumns: file.additionalColumns, selectedColumns: columns } };
}

function requirePreview(auth, token) {
  if (typeof token !== "string" || !token) throw error(400, "Сначала выполните предварительную проверку полного списка.");
  const draft = currentDraft(auth);
  if (!draft?.preview || draft.preview.summary.previewToken !== token) {
    throw error(410, "Предварительный просмотр недоступен. Загрузите файл ещё раз.");
  }
  return draft;
}

function previewChanges(auth, {previewToken, kind = "", offset = 0} = {}) {
  const {preview} = requirePreview(auth, previewToken);
  if (preview.result) throw error(409, "Список уже применён. Изменения доступны в истории загрузок.");
  if (!["", "added", "updated", "reactivated", "deactivated"].includes(kind) ||
      !Number.isSafeInteger(offset) || offset < 0) throw error(400, "Проверьте фильтр или страницу предпросмотра.");
  const pageSize = 30;
  const rows = kind ? preview.changes.filter(row => row.kind === kind) : preview.changes;
  return {changes:rows.slice(offset,offset+pageSize),next:offset+pageSize<rows.length ? offset+pageSize : null};
}

function confirmPreview(db, auth, body, phoneFingerprint) {
  const draft = requirePreview(auth, body?.previewToken);
  const { preview } = draft;
  const selected = preview.summary.selectedColumns;
  const requested = body.additionalColumns === undefined ? [] : body.additionalColumns;
  if (!Array.isArray(requested) || requested.length !== selected.length ||
      new Set(requested).size !== selected.length || selected.some(name => !requested.includes(name))) {
    throw error(409, "Сначала проверьте полный список с выбранными дополнительными столбцами.");
  }
  if (preview.result) {
    const previous = preview.appliedChoices;
    const choices = body.returnChoices === undefined ? {} : body.returnChoices;
    if (!choices || typeof choices !== "object" || Array.isArray(choices) || Object.keys(choices).length !== Object.keys(previous).length ||
        Object.entries(previous).some(([id, mode]) => !Object.hasOwn(choices, id) || choices[id] !== mode)) {
      throw error(409, "Этот полный список уже применён с выбранными при подтверждении режимами обучения.");
    }
    return preview.result;
  }

  db.exec("BEGIN IMMEDIATE");
  let result;
  try {
    result = commitRoster(db, rosterWithColumns(preview.file, preview.columns), { now: new Date().toISOString(), phoneFingerprint, expectedRevision: preview.revision,
      actor: auth.employee, requestedAt: preview.reviewedAt, returnChoices: body.returnChoices, includeEmployees: !draft.uploadId });
    db.exec("COMMIT");
  } catch (exception) {
    db.exec("ROLLBACK");
    throw exception;
  }
  if (draft.uploadId) {
    preview.file = null;
    preview.changes = null;
    preview.appliedChoices = body.returnChoices ?? {};
    preview.result = result;
    keepDraft(auth.employee.id, draft);
  } else {
    clearTimeout(draft.timer);
    drafts.delete(auth.employee.id);
  }
  return result;
}

export async function handleRosterImport({ db, req, res, url, json, readJson, getAdmin, origin, phoneFingerprint }) {
  if (!getAdmin()) throw error(403, "Требуются права администратора портала.");
  if (req.headers.origin && req.headers.origin !== origin) throw error(403, "Недопустимый источник запроса.");
  const body = await readJson(req, url.pathname === importPath ? maxConfirmationBytes : maxRequestBytes);
  const auth = getAdmin();
  if (!auth) throw error(403, "Требуются права администратора портала.");

  if (url.pathname === partsPath) return json(res, 200, receivePart(auth, body));
  if (url.pathname === changesPath) return json(res, 200, previewChanges(auth, body ?? {}));
  if (body?.preview === true) return json(res, 200, preparePreview(db, auth, body, phoneFingerprint));
  const result = confirmPreview(db, auth, body, phoneFingerprint);
  return json(res, 200, getAdmin() ? result : {...result,signInAgain:true});
}
