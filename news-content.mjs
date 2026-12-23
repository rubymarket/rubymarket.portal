import { safeMaterialName, validMaterialHeader } from "./material-validation.mjs";
import { scanUpload } from "./malware-scan.mjs";

export const newsSaveLimit = 25 * 1024 * 1024;
const assetLimit = 16 * 1024 * 1024;
const tags = new Set("p div h2 h3 h4 strong em u s span ul ol li br hr blockquote table thead tbody tfoot tr th td a figure figcaption".split(" "));
const assetId = /^[a-f0-9]{32}$/;
const color = /^#[a-f0-9]{6}$/i;
const fail = message => Object.assign(new Error(message),{status:400});
const urlPath = (newsId,id) => `/api/portal/news/${encodeURIComponent(newsId)}/asset/${id}`;

export async function newsContent(input) {
  const used = new Map();
  let count=0, textLength=0;
  function reference(id,kind) {
    if (typeof id!=="string" || !assetId.test(id)) throw fail("Проверьте вложения статьи.");
    if (used.has(id) && used.get(id)!==kind) throw fail("Тип вложения используется неверно.");
    used.set(id,kind);
    return id;
  }
  function nodes(entries,depth=0) {
    if (!Array.isArray(entries) || depth>32) throw fail("Слишком сложная структура статьи.");
    return entries.map(entry=>{
      if (++count>6000) throw fail("В статье слишком много элементов.");
      if (typeof entry==="string") {
        textLength+=entry.length;
        if (textLength>80000) throw fail("Текст статьи превышает 80 000 символов.");
        return entry;
      }
      const {tag} = entry ?? {};
      if (["img","video","file"].includes(tag)) {
        return {tag,id:reference(entry.id,tag),label:String(entry.label ?? "").slice(0,180)};
      }
      if (!tags.has(tag)) throw fail("Элемент статьи не поддерживается.");
      const node={tag,children:nodes(entry.children ?? [],depth+1)};
      if (tag==="a") {
        const href=String(entry.href ?? "");
        if (href.length>2000 || !/^(https?:\/\/|mailto:)/i.test(href)) throw fail("Поддерживаются ссылки HTTP, HTTPS и почта.");
        node.href=href;
      }
      if (["th","td"].includes(tag)) {
        for (const key of ["colspan","rowspan"]) if (Number.isInteger(entry[key]) && entry[key]>=2 && entry[key]<=50) node[key]=entry[key];
      }
      if (["left","center","right","justify"].includes(entry.align)) node.align=entry.align;
      if (color.test(entry.color ?? "")) node.color=entry.color;
      if (color.test(entry.highlight ?? "")) node.highlight=entry.highlight;
      if ([12,14,16,18,20,24,28,32].includes(entry.size)) node.size=entry.size;
      return node;
    });
  }
  const document=input.article==null ? null : nodes(input.article);
  const cover=input.coverId ? reference(input.coverId,"img") : null;
  const uploads=new Map();
  if (!Array.isArray(input.uploads ?? []) || (input.uploads?.length ?? 0)>32 || used.size>32) throw fail("Добавьте до 32 файлов к статье.");
  let total=0;
  for (const entry of input.uploads ?? []) {
    const {id,name,base64}=entry ?? {};
    if (!used.has(id) || uploads.has(id) || typeof base64!=="string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw fail("Проверьте загруженные файлы.");
    const file=safeMaterialName(name);
    const bytes=Buffer.from(base64,"base64");
    total+=bytes.length;
    if (total>assetLimit) throw fail("Общий размер вложений ограничен 16 МБ.");
    if (!bytes.length || !validMaterialHeader(file.extension,bytes)) throw fail("Содержимое файла не соответствует его расширению.");
    uploads.set(id,{...file,bytes});
  }
  for (const {bytes} of uploads.values()) await scanUpload(bytes);
  const focal=value=>Number.isInteger(value) && value>=0 && value<=100 ? value : 50;
  return {document,used,uploads,cover,x:focal(input.coverX),y:focal(input.coverY)};
}

export function saveNewsContent(db,newsId,content) {
  const {used,uploads}=content;
  const current=new Map(db.prepare("SELECT id, media_type AS mediaType,length(data) AS size FROM portal_news_assets WHERE news_id=?")
    .all(newsId).map(row=>[row.id,row]));
  const add=db.prepare("INSERT INTO portal_news_assets(news_id,id,name,media_type,data) VALUES(?,?,?,?,?)");
  let total=0;
  for (const [id,kind] of used) {
    const uploaded=uploads.get(id);
    const file=uploaded ?? current.get(id);
    if (!file || uploaded && current.has(id) || kind==="img" && !file.mediaType.startsWith("image/") ||
      kind==="video" && !file.mediaType.startsWith("video/")) throw fail("Файл недоступен или его тип не подходит.");
    total+=uploaded ? uploaded.bytes.length : file.size;
    if (total>assetLimit) throw fail("Общий размер вложений ограничен 16 МБ.");
    if (uploaded) add.run(newsId,id,file.name,file.mediaType,file.bytes);
  }
  db.prepare(`DELETE FROM portal_news_assets WHERE news_id=? AND id NOT IN (SELECT value FROM json_each(?))`)
    .run(newsId,JSON.stringify([...used.keys()]));
  db.prepare("UPDATE portal_news SET article_json=?,cover_id=?,cover_x=?,cover_y=? WHERE id=?")
    .run(content.document===null ? null : JSON.stringify(content.document),content.cover,content.x,content.y,newsId);
}

export function newsCover(row) {
  return row.cover_id ? {url:urlPath(row.id,row.cover_id),x:row.cover_x,y:row.cover_y} : null;
}

export function newsAssetResponse(res,file,rangeHeader,download) {
  const bytes=Buffer.from(file.data);
  const inline=!download && /^(image|video)\//.test(file.media_type);
  const headers={
    "Content-Type":inline ? file.media_type : "application/octet-stream",
    "Content-Disposition":`${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()]/g,c=>"%"+c.charCodeAt(0).toString(16))}`,
    "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"sandbox; default-src 'none'",
    "Accept-Ranges":"bytes",
  };
  const range=/^bytes=(\d*)-(\d*)$/.exec(rangeHeader ?? "");
  if (range) {
    const start=range[1] ? Number(range[1]) : Math.max(0,bytes.length-Number(range[2]));
    const end=range[1] && range[2] ? Math.min(bytes.length-1,Number(range[2])) : bytes.length-1;
    if (start>end || start>=bytes.length) {
      res.writeHead(416,{"Content-Range":`bytes */${bytes.length}`});
      return res.end();
    }
    headers["Content-Range"]=`bytes ${start}-${end}/${bytes.length}`;
    headers["Content-Length"]=end-start+1;
    res.writeHead(206,headers);
    return res.end(bytes.subarray(start,end+1));
  }
  res.writeHead(200,{...headers,"Content-Length":bytes.length});
  return res.end(bytes);
}
