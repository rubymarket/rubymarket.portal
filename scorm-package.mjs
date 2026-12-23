import fs from "node:fs";
import { inflateRawSync } from "node:zlib";
import { posix } from "node:path";
import sax from "./scorm-sax.mjs";
import { createSequencingReader } from "./scorm-sequencing-manifest.mjs";

const maxManifest = 1024 * 1024;
const maxArchiveContents = 600 * 1024 * 1024;
const maxEntries = 6000;
const decoder = new TextDecoder("utf-8", { fatal: true });
const fail = message => Object.assign(new Error(message), { status: 422 });
const invalidZip = () => fail("SCORM требует обычный ZIP без шифрования, ZIP64 и специальных файлов.");
export const scormRuntimeFile = "__rubymarket_scorm_runtime.js";

function read(fd, size, offset) {
  const buffer = Buffer.allocUnsafe(size);
  if (size && fs.readSync(fd, buffer, 0, size, offset) !== size) throw invalidZip();
  return buffer;
}

function entryPath(name) {
  if (!name || name.length > 900 || /[\u0000-\u001f\\:#?]/u.test(name) ||
      name.split("/").some(part => !part || part === "." || part === "..") ||
      name === scormRuntimeFile) throw fail("В SCORM-пакете есть недопустимый путь к файлу.");
  return name;
}

function zipIndex(fd, length) {
  const tailSize = Math.min(length, 65557);
  const tail = read(fd, tailSize, length - tailSize);
  let end = tail.length - 22;
  while (end >= 0 && (tail.readUInt32LE(end) !== 0x06054b50 || end + 22 + tail.readUInt16LE(end + 20) !== tail.length)) end--;
  if (end < 0 || tail.readUInt32LE(end + 4) !== 0) throw invalidZip();
  const count = tail.readUInt16LE(end + 10), centralSize = tail.readUInt32LE(end + 12), centralStart = tail.readUInt32LE(end + 16);
  if (!count || count > maxEntries || count !== tail.readUInt16LE(end + 8) || centralSize > 8 * 1024 * 1024 ||
      centralStart + centralSize !== length - tailSize + end) throw invalidZip();
  const central = read(fd, centralSize, centralStart);
  const entries = new Map(), fullNames = new Set();
  let cursor = 0, total = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > centralSize || central.readUInt32LE(cursor) !== 0x02014b50) throw invalidZip();
    const flags = central.readUInt16LE(cursor + 8), method = central.readUInt16LE(cursor + 10);
    const compressed = central.readUInt32LE(cursor + 20), size = central.readUInt32LE(cursor + 24);
    const nameLength = central.readUInt16LE(cursor + 28), otherLength = central.readUInt16LE(cursor + 30) + central.readUInt16LE(cursor + 32);
    const disk = central.readUInt16LE(cursor + 34), attrs = central.readUInt32LE(cursor + 38), localOffset = central.readUInt32LE(cursor + 42);
    const unixType = (attrs >>> 28) & 15;
    if (flags & ~0x080e || ![0, 8].includes(method) || disk || ![0,4,8].includes(unixType) ||
        cursor + 46 + nameLength + otherLength > centralSize || localOffset + 30 > centralStart ||
        (method === 0 && compressed !== size)) throw invalidZip();
    const nameBytes = central.subarray(cursor + 46, cursor + 46 + nameLength);
    let name;
    try { name = decoder.decode(nameBytes); } catch { throw fail("Используйте имена файлов в кодировке UTF-8."); }
    cursor += 46 + nameLength + otherLength;
    const directory = name.endsWith("/");
    const fileName = entryPath(directory ? name.slice(0,-1) : name);
    const comparable = fileName.normalize("NFC").toLowerCase();
    if (fullNames.has(comparable)) throw fail("В пакете повторяются имена файлов или папок.");
    fullNames.add(comparable);
    if (directory) continue;
    const local = read(fd, 30, localOffset);
    const start = localOffset + 30 + nameLength + local.readUInt16LE(28);
    if (local.readUInt32LE(0) !== 0x04034b50 || local.readUInt16LE(6) !== flags ||
        local.readUInt16LE(8) !== method || local.readUInt16LE(26) !== nameLength ||
        start + compressed > centralStart ||
        !read(fd, nameLength, localOffset + 30).equals(nameBytes)) throw invalidZip();
    total += size;
    if (total > maxArchiveContents) throw fail("Содержимое распакованного пакета превышает 600 МБ.");
    entries.set(fileName, { start, size, compressed, method });
  }
  if (cursor !== centralSize) throw invalidZip();
  return entries;
}

export function readScormEntry(file, entry, limit) {
  if (entry.size > limit || entry.compressed > limit + 65536) throw fail("Внутренний файл SCORM слишком велик.");
  const fd = typeof file === "number" ? file : fs.openSync(file, "r");
  try {
    const bytes = read(fd, entry.compressed, entry.start);
    const unpacked = entry.method === 8 ? inflateRawSync(bytes, { maxOutputLength: Math.max(1, entry.size) }) : bytes;
    if (unpacked.length !== entry.size) throw invalidZip();
    return unpacked;
  } finally { if (typeof file !== "number") fs.closeSync(fd); }
}

export function validatePresentationArchive(file, format="slides") {
  const fd = fs.openSync(file,"r");
  const [entryName,label] = {
    slides:["ppt/presentation.xml","PPTX"], document:["word/document.xml","DOCX"], spreadsheet:["xl/workbook.xml","XLSX"],
  }[format];
  const invalid = ()=>fail(`Для просмотра загрузите ${label} без связанных внешних объектов и макросов.`);
  try {
    const entries = zipIndex(fd,fs.fstatSync(fd).size);
    if (!entries.has(entryName)) throw invalid();
    for (const [name,entry] of entries) {
      if (/vbaProject\.bin$/i.test(name)) throw invalid();
      if (!/\.rels$/i.test(name)) continue;
      const parser = sax.parser(true);
      parser.ondoctype = ()=>{ throw invalid(); };
      parser.onopentag = ({name,attributes})=>{
        if (name.split(":").at(-1)!=="Relationship") return;
        const external = String(attributes.TargetMode ?? "").trim().toLowerCase()==="external";
        const target = String(attributes.Target ?? "").trim();
        const localHyperlink = external && /^https:\/\//i.test(target) && /\/hyperlink$/.test(attributes.Type ?? "");
        if (!localHyperlink && (external || /^(?:[a-z][a-z\d+.-]*:|\/\/|\\)/i.test(target))) throw invalid();
      };
      parser.onerror = ()=>{ throw invalid(); };
      parser.write(decoder.decode(readScormEntry(fd,entry,maxManifest))).close();
    }
  } finally { fs.closeSync(fd); }
}

function resourceLocation(file, bases, href) {
  let url;
  try {
    const directory = posix.dirname(file);
    url = new URL(directory === "." ? "/" : `/${directory.split("/").map(encodeURIComponent).join("/")}/`, "https://package.invalid");
    for (const base of [...bases, href]) if (base) url = new URL(base, url);
    if (url.origin !== "https://package.invalid") throw new Error();
    const name = entryPath(decodeURIComponent(url.pathname.replace(/^\/+/, "")));
    return { name, suffix: url.search + url.hash };
  } catch { throw fail("Точка запуска SCORM должна указывать на HTML-файл внутри пакета."); }
}

function readManifest(xml, file, entries) {
  const stack = [], resources = new Map(), organizations = new Map();
  const sequencing = createSequencingReader();
  let defaultOrg, schemaVersion = "";
  const parser = sax.parser(true, { position: false, xmlns: true });
  parser.onerror = () => { throw fail("Не удалось прочитать imsmanifest.xml."); };
  parser.ondoctype = () => { throw fail("DTD и внешние XML-сущности в SCORM не поддерживаются."); };
  parser.onopentag = tag => {
    const attrs = Object.fromEntries(Object.values(tag.attributes).map(attr => [attr.name, attr.value]));
    const parent = stack.at(-1);
    if (!parent && tag.local !== "manifest" || stack.length >= 120) throw fail("Недопустимая структура манифеста SCORM.");
    const base = [...(parent?.base || []), attrs["xml:base"]];
    const node = { local: tag.local, base, org: parent?.org, item: parent?.item,activity:parent?.activity };
    if (tag.local === "organizations") defaultOrg = attrs.default;
    if (tag.local === "organization" && parent?.local === "organizations") {
      node.org = { items: [], controlMode: null };
      node.activity=sequencing.createActivity(null);
      organizations.set(attrs.identifier, node.org);
    }
    if (tag.local === "item" && node.org) {
      node.activity=sequencing.createActivity(parent?.activity);
      node.item = { key: attrs.identifierref, identifier:attrs.identifier, title:"", parameters:attrs.parameters,
        visible:!["false","0"].includes(attrs.isvisible), launchData:"",activity:node.activity };
      if (node.item.key) node.org.items.push(node.item);
    }
    if (tag.local === "controlMode" && parent?.local === "sequencing" && stack.at(-2)?.local === "organization" && node.org) {
      node.org.controlMode = {
        choice:!["false","0"].includes(attrs.choice),
        flow:["true","1"].includes(attrs.flow),
        forwardOnly:["true","1"].includes(attrs.forwardOnly),
      };
    }
    if (tag.local === "resource" && parent?.local === "resources" && attrs.identifier) {
      resources.set(attrs.identifier, { bases: base, href: attrs.href,
        type: Object.values(tag.attributes).find(attr => attr.local.toLowerCase() === "scormtype")?.value?.toLowerCase() });
    }
    sequencing.open(node,parent,attrs);
    stack.push(node);
  };
  parser.ontext = value => {
    const node = stack.at(-1);
    if (node?.local === "schemaversion" && stack.at(-2)?.local === "metadata") schemaVersion += value;
    if (node?.local === "title" && stack.at(-2)?.local === "item" && node.item) node.item.title += value;
    if (node?.local === "dataFromLMS" && stack.at(-2)?.local === "item" && node.item) node.item.launchData += value;
    if (node?.measure!==undefined) node.measure+=value;
  };
  parser.oncdata = parser.ontext;
  parser.onclosetag = () => { sequencing.close(stack.pop()); };
  parser.write(xml).close();
  const standard = /2004|^CAM\s+1\.3/i.test(schemaVersion.trim()) ? "2004" : /^1\.2$/i.test(schemaVersion.trim()) ? "1.2" : null;
  if (!standard) throw fail("Укажите пакет SCORM 1.2 или SCORM 2004.");
  const organization = organizations.get(defaultOrg) || organizations.values().next().value;
  const identifiers = new Set();
  const items = (organization?.items || []).filter(item => resources.get(item.key)?.type === "sco" && (standard === "2004" || item.visible));
  const scos = items.map((item, index) => {
      const { href, bases } = resources.get(item.key);
      if (!href) throw fail("Для учебного блока не указана точка запуска.");
      const launch = resourceLocation(file, bases, href);
      if (!/\.html?$/i.test(launch.name) || !entries.has(launch.name)) throw fail("Точка запуска SCORM отсутствует или имеет неподдерживаемый формат.");
      if (item.parameters && /[\r\n#]/.test(item.parameters)) throw fail("Строка параметров учебного блока некорректна.");
      if (item.parameters) {
        const hrefParts = launch.suffix.split("#");
        launch.suffix = (hrefParts[0] ? hrefParts[0] + "&" : "?") + item.parameters.replace(/^[?&]/,"") + (hrefParts[1] ? "#" + hrefParts[1] : "");
      }
      const identifier = typeof item.identifier === "string" && /^[^{}\s]{1,200}$/u.test(item.identifier) ? item.identifier : null;
      if (identifier && identifiers.has(identifier)) throw fail("Манифест содержит повторяющийся идентификатор учебного блока.");
      if (identifier) identifiers.add(identifier);
      return { id:String(index+1),title:item.title.trim().slice(0,200) || `Часть ${index+1}`,
        identifier,visible:item.visible,launchData:item.launchData.trim().slice(0,4000),...launch };
    });
  if (!scos.length || scos.length > 100) throw fail("В выбранной структуре курса должно быть от 1 до 100 учебных блоков SCORM.");
  const adaptive = standard === "2004" ? sequencing.compile(items.map((item,index)=>({id:scos[index].id,activity:item.activity}))) : null;
  return { standard,scos,navigation:standard==="2004" ? organization.controlMode : null,adaptive };
}

export function storeScormPackage(db, materialId, pkg) {
  db.prepare(`INSERT INTO scorm_packages(material_id,standard,sco_json,entries_json,navigation_json,adaptive_json)
    VALUES(?,?,?,?,?,?) ON CONFLICT(material_id) DO NOTHING`)
    .run(materialId,pkg.standard,JSON.stringify(pkg.scos),JSON.stringify(pkg.entries),JSON.stringify(pkg.navigation),JSON.stringify(pkg.adaptive));
}

export function inspectScormPackage(file, {optional=false} = {}) {
  const fd = fs.openSync(file,"r");
  try {
    const entries = zipIndex(fd, fs.fstatSync(fd).size);
    const manifests = [...entries.keys()].filter(name => /(^|\/)imsmanifest\.xml$/i.test(name));
    if (optional && !manifests.length) return null;
    const manifest = manifests.find(name => name.toLowerCase() === "imsmanifest.xml") || (manifests.length === 1 ? manifests[0] : null);
    if (!manifest) throw fail("В ZIP отсутствует однозначный imsmanifest.xml.");
    const xml = decoder.decode(readScormEntry(fd, entries.get(manifest), maxManifest));
    return { ...readManifest(xml, manifest, entries), entries: Object.fromEntries(entries) };
  } catch (error) {
    if (error.status) throw error;
    throw fail("Не удалось прочитать SCORM-пакет.");
  } finally { fs.closeSync(fd); }
}
