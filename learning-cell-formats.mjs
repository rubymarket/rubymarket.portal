import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { validatePresentationArchive } from "./scorm-package.mjs";

const run = promisify(execFile);
const fail = (status,message) => Object.assign(new Error(message),{status});
const pptx = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const viewerTools = {
  ffmpeg: {env:"PORTAL_FFMPEG",flag:"-version"},
  ffprobe: {env:"PORTAL_FFPROBE",flag:"-version"},
  pdfinfo: {env:"PORTAL_PDFINFO",flag:"-v"},
  pdftoppm: {env:"PORTAL_PDFTOPPM",flag:"-v"},
  soffice: {env:"PORTAL_SOFFICE",flag:"--version"},
};
export const viewerCommand = name => process.env[viewerTools[name].env] || name;
export const viewerEnvironment = () => ({...Object.fromEntries(Object.entries(process.env).filter(([key])=>
  /^(path|systemroot|systemdrive|temp|tmp|tmpdir|windir|fontconfig_path|fontconfig_file)$/i.test(key))),LC_ALL:"C"});

let viewerProbe;
let viewerProbeUntil = 0;
export const learningViewerVersions = {};
export function learningViewerStatus() {
  if (viewerProbe && Date.now()<viewerProbeUntil) return viewerProbe;
  viewerProbeUntil = Date.now()+60_000;
  viewerProbe = Promise.all(Object.entries(viewerTools).map(async ([name,{flag}])=>{
    try {
      const {stdout} = await run(viewerCommand(name),[flag],{timeout:2500,maxBuffer:32*1024,windowsHide:true,env:viewerEnvironment()});
      if (["ffmpeg","ffprobe"].includes(name)) learningViewerVersions[name] = stdout.split(/\r?\n/u)[0].slice(0,180);
      return [name,"ready"];
    } catch (error) { delete learningViewerVersions[name]; return [name,error.code==="ENOENT" ? "missing" : "error"]; }
  })).then(Object.fromEntries);
  return viewerProbe;
}

export function cellStudyFormat(version) {
  if (version.kind==="link" || version.media_type==="text/plain") return "confirm";
  if (["video/mp4","video/webm"].includes(version.media_type)) return "video";
  if (version.media_type==="application/pdf") return "pdf";
  if (version.media_type===pptx) return "slides";
  if (version.media_type==="application/zip") return "scorm";
  return null;
}

let activeProcesses = 0;
async function execute(command,args,timeout=15_000,maxBuffer=4*1024*1024) {
  if (activeProcesses>=6) throw fail(503,"Просмотрщик занят. Повторите попытку.");
  activeProcesses++;
  try {
    return (await run(command,args,{timeout,maxBuffer,windowsHide:true,encoding:"buffer",env:viewerEnvironment()})).stdout;
  } catch (error) {
    if (error.code==="ENOENT") throw fail(503,"Просмотрщик этого формата пока недоступен на сервере.");
    throw fail(422,"Файл не удалось обработать для просмотра.");
  } finally { activeProcesses--; }
}

const presentations = new Map();
let conversionQueue = Promise.resolve();

async function presentation(file,format) {
  if (presentations.has(file)) return presentations.get(file);
  // Impress uses an isolated profile. Keep at most one conversion active.
  if (presentations.size>=4) throw fail(503,"Просмотрщик презентаций занят. Повторите попытку.");
  const pending = conversionQueue.then(async()=>{
    validatePresentationArchive(file,format);
    const dir = await mkdtemp(path.join(tmpdir(),"ruby-presentation-"));
    try {
      const profile = path.join(dir,"profile"), user = path.join(profile,"user");
      await mkdir(user,{recursive:true});
      await writeFile(path.join(user,"registrymodifications.xcu"),`<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry">
        <item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
        <item oor:path="/org.openoffice.Office.Impress/Misc"><prop oor:name="UpdateLinks" oor:op="fuse"><value>2</value></prop></item>
        </oor:items>`);
      const extension = {slides:"pptx",document:"docx",spreadsheet:"xlsx"}[format];
      const input = path.join(dir,`material.${extension}`);
      await copyFile(file,input);
      await execute(viewerCommand("soffice"),[`-env:UserInstallation=${pathToFileURL(profile).href}`,
        "--headless","--norestore","--convert-to",format==="slides" ?
          'pdf:impress_pdf_Export:{"ExportHiddenSlides":{"type":"boolean","value":"true"}}' : "pdf","--outdir",dir,input],45_000);
      return await readFile(path.join(dir,"material.pdf"));
    } catch (error) {
      if (error.code==="ENOENT") throw fail(422,"Не удалось преобразовать презентацию в страницы.");
      throw error;
    } finally { await rm(dir,{recursive:true,force:true}); }
  });
  presentations.set(file,pending);
  conversionQueue = pending.catch(()=>{});
  try {
    const pdf = await pending;
    if (pdf.length>16*1024*1024) presentations.delete(file);
    const timer = setTimeout(()=>presentations.delete(file),5*60_000);
    timer.unref();
    return pdf;
  } catch (error) {
    presentations.delete(file);
    throw error;
  }
}

async function withPdf(file,format,read) {
  if (format==="pdf") return read(file);
  const bytes = await presentation(file,format);
  const dir = await mkdtemp(path.join(tmpdir(),"ruby-slide-"));
  try {
    const pdf = path.join(dir,"slides.pdf");
    await writeFile(pdf,bytes);
    return await read(pdf);
  } finally { await rm(dir,{recursive:true,force:true}); }
}

export async function materialDimensions(file,format) {
  if (format==="video") {
    const data = await execute(viewerCommand("ffprobe"),["-v","error","-protocol_whitelist","file","-select_streams","v:0","-show_entries",
      "stream=codec_type:format=duration","-of","json",file]);
    const metadata = JSON.parse(data.toString());
    const duration = Math.round(Number(metadata.format?.duration)*1000);
    if (!metadata.streams?.length || !Number.isSafeInteger(duration) || duration<1) throw fail(422,"Не удалось подтвердить продолжительность видео.");
    return duration;
  }
  return withPdf(file,format,async pdf=>{
    const info = await execute(viewerCommand("pdfinfo"),[pdf]);
    const pages = Number(/^Pages:\s+(\d+)\s*$/m.exec(info.toString())?.[1]);
    if (!Number.isSafeInteger(pages) || pages<1 || pages>3000) throw fail(422,"Не удалось определить количество страниц или слайдов.");
    return pages;
  });
}

export async function renderMaterialPage(file,format,page) {
  return withPdf(file,format,pdf=>execute(viewerCommand("pdftoppm"),
    ["-f",String(page),"-l",String(page),"-singlefile","-scale-to","1600","-png",pdf]));
}
