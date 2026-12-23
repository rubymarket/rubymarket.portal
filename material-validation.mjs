import path from "node:path";

const MATERIAL_TYPES = new Map([
  ["pdf", "application/pdf"], ["mp4", "video/mp4"], ["webm", "video/webm"], ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"], ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["webp", "image/webp"],
  ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], ["zip", "application/zip"], ["txt", "text/plain"],
]);
export function safeMaterialName(value, {allowAttachment=false} = {}) {
  const base = path.win32.basename(String(value || "material")).replace(/[\r\n\0]/g, "_").trim().slice(0, 180);
  const ext = path.extname(base).slice(1).toLowerCase();
  const mediaType = MATERIAL_TYPES.get(ext);
  if (!base || base==="." || base===".." || !mediaType && !allowAttachment) {
    throw Object.assign(new Error("Формат файла не поддерживается. Используйте PDF, MP4, WebM, MP3, WAV, PNG, JPG, WebP, DOCX, PPTX, XLSX или ZIP."), { status: 415 });
  }
  return { name: base, extension: ext, mediaType:mediaType ?? "application/octet-stream" };
}

export function validMaterialHeader(extension, bytes) {
  if (extension === "pdf") return bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  if (extension === "png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (["jpg", "jpeg"].includes(extension)) return bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (extension === "webp") return bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  if (["docx", "pptx", "xlsx", "zip"].includes(extension)) return bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4;
  if (["mp4", "webm"].includes(extension)) return extension === "mp4" ? bytes.subarray(4, 8).toString("ascii") === "ftyp" : bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  if (extension === "mp3") return bytes.subarray(0, 3).toString("ascii") === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  if (extension === "wav") return bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WAVE";
  if (extension === "txt") return !bytes.includes(0);
  return false;
}

