import { safeMaterialName, validMaterialHeader } from "./material-validation.mjs";

const photoLimit = 2 * 1024 * 1024;
const photoTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const fail = (status, message) => Object.assign(new Error(message), { status });

export async function readRewardOffer(req, readJson, readBytes) {
  const contentType = String(req.headers["content-type"] || "");
  let payload, photo;
  if (/^multipart\/form-data\s*;/i.test(contentType)) {
    const limit = photoLimit + 32768;
    if (Number(req.headers["content-length"]) > limit) throw fail(413, "Фото награды должно занимать не более 2 МБ.");
    const bytes = await readBytes(req, limit);
    let form;
    try {
      form = await new Response(bytes, { headers: { "Content-Type": contentType } }).formData();
      payload = JSON.parse(form.get("offer"));
    } catch { throw fail(400, "Не удалось прочитать карточку награды."); }
    const file = form.get("photo");
    if (typeof file === "string") throw fail(400, "Выберите фото награды.");
    if (file?.size) {
      if (file.size > photoLimit) throw fail(413, "Фото награды должно занимать не более 2 МБ.");
      const { extension, mediaType } = safeMaterialName(file.name);
      const image = Buffer.from(await file.arrayBuffer());
      if (!photoTypes.has(mediaType) || !validMaterialHeader(extension, image)) throw fail(415, "Для фото используйте JPG, PNG или WebP.");
      photo = { mediaType, bytes: image };
    }
  } else {
    payload = await readJson(req, 32768);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw fail(400, "Проверьте карточку награды.");
  const { description, fulfillmentTerms, removePhoto, offerRevision } = payload;
  if ((description !== undefined && (typeof description !== "string" || description.length > 1800)) ||
      (fulfillmentTerms !== undefined && (typeof fulfillmentTerms !== "string" || fulfillmentTerms.length > 1800))) {
    throw fail(400, "Описание и условия получения должны содержать до 1800 символов каждое.");
  }
  if ((removePhoto !== undefined && typeof removePhoto !== "boolean") || (removePhoto && photo) ||
      (offerRevision !== undefined && (!Number.isSafeInteger(offerRevision) || offerRevision < 1))) {
    throw fail(400, "Проверьте фото и обновите карточку перед повторной попыткой.");
  }
  return { ...payload, description: description?.trim(), fulfillmentTerms: fulfillmentTerms?.trim(), photo };
}

export function saveRewardPhoto(db, rewardId, { photo, removePhoto }, now) {
  if (photo) {
    db.prepare(`INSERT INTO reward_photos(reward_id,media_type,bytes,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(reward_id) DO UPDATE SET media_type=excluded.media_type,bytes=excluded.bytes,updated_at=excluded.updated_at`)
      .run(rewardId, photo.mediaType, photo.bytes, now);
  } else if (removePhoto) {
    db.prepare("DELETE FROM reward_photos WHERE reward_id=?").run(rewardId);
  }
}

export function serveRewardPhoto(db, rewardId, admin, enabled, res) {
  if (!admin && !enabled) throw fail(404, "Фото недоступно.");
  const photo = db.prepare(`SELECT f.media_type,f.bytes FROM reward_photos f JOIN rewards r ON r.id=f.reward_id
    WHERE f.reward_id=? AND (r.active=1 OR ?=1)`).get(rewardId, Number(admin));
  if (!photo) throw fail(404, "Фото недоступно.");
  res.writeHead(200, { "Content-Type": photo.media_type, "Content-Length": photo.bytes.length,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'", "Referrer-Policy": "no-referrer" });
  res.end(photo.bytes);
}
export function readRewardKind(value = "standard") {
  if (!["standard", "day_off", "event_invitation", "privilege"].includes(value)) {
    throw Object.assign(new Error("Выберите тип награды из списка."), { status: 400 });
  }
  return value;
}

export function readPrivilegeFulfillment({ privilegeDate, privilegeConfirmation }) {
  const date = typeof privilegeDate === "string" && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(privilegeDate)
    ? new Date(`${privilegeDate}T00:00:00Z`) : null;
  if (!date || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== privilegeDate) {
    throw Object.assign(new Error("Укажите согласованную дату в календаре."), { status: 400 });
  }
  const confirmation = typeof privilegeConfirmation === "string" ? privilegeConfirmation.trim() : "";
  if (confirmation.length > 500) {
    throw Object.assign(new Error("Комментарий сотруднику должен быть не длиннее 500 символов."), { status: 400 });
  }
  return { date: privilegeDate, confirmation };
}
