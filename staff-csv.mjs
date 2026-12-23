import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setImmediate as yieldToRequests } from "node:timers/promises";

const chunkCharacters = 16 * 1024;
const workSliceMs = 8;

export function parseCsv(source, delimiter, maxRows = Infinity, rowLines) {
  const rows = [];
  let row = [], value = "", quoted = false;
  let line = 1, rowStart = 1;
  function collectRow() {
    row.push(value.replace(/\r$/, ""));
    if (row.some(cell => cell.trim() !== "")) {
      if (rows.length >= maxRows) throw Object.assign(new RangeError("CSV contains too many rows."), { code: "CSV_ROW_LIMIT" });
      rows.push(row);
      rowLines?.push(rowStart);
    }
    row = [];
    value = "";
  }
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { value += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else value += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { row.push(value); value = ""; }
    else if (char === "\n") collectRow();
    else value += char;
    if (char === "\n") {
      line += 1;
      if (!quoted) rowStart = line;
    }
  }
  if (quoted) throw new Error("CSV contains an unfinished quoted field.");
  if (value.length || row.length) collectRow();
  return rows;
}

export function detectDelimiter(line) {
  let commas = 0, semicolons = 0, quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '"') quoted = !quoted;
    else if (!quoted && line[i] === ",") commas += 1;
    else if (!quoted && line[i] === ";") semicolons += 1;
  }
  return semicolons > commas ? ";" : ",";
}
function csvCell(value) {
  let text = String(value ?? "");
  if (typeof value === "string" && /^[\s\uFEFF]*[=+@\-\t\r\n]/u.test(text)) text = "'" + text;
  return `"${text.replaceAll('"', '""')}"`;
}

export function writeCsvDownload(res,fileName,headers,rows) {
  async function* chunks() {
    let chunk = "\uFEFF" + headers.map(csvCell).join(";") + "\r\n";
    let deadline = performance.now() + workSliceMs;
    for (const row of rows) {
      chunk += row.map(csvCell).join(";") + "\r\n";
      if (chunk.length < chunkCharacters && performance.now() < deadline) continue;
      yield chunk;
      await yieldToRequests();
      chunk = "";
      deadline = performance.now() + workSliceMs;
    }
    if (chunk) yield chunk;
  }
  res.writeHead(200, { "Content-Type":"text/csv; charset=utf-8", "Cache-Control":"private, no-store",
    "Content-Disposition":`attachment; filename="${fileName}"`, "X-Content-Type-Options":"nosniff" });
  return pipeline(Readable.from(chunks()),res);
}
