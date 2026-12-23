import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { lstatSync, readFileSync, statfsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { learningViewerStatus, viewerCommand, viewerEnvironment } from "./learning-cell-formats.mjs";
import { buildCompactStream, compactLearningVideo } from "./learning-video-compact.mjs";

const run = promisify(execFile);
const levels = [[240,300],[360,650],[480,1150],[720,2400],[1080,4500]];
const segmentSeconds = 4;
const leaseMs = 90_000;
const retirementDelayMs = 60*60_000;
const generationPattern = /^[a-f0-9]{32}$/;
const compactKeyPattern = /^compact-([a-f0-9]{32})$/;
const retiredKeyPattern = /^(?:library-[0-9a-f-]{36}|compact-[a-f0-9]{32})$/;
const assetPattern = /^(?:master\.m3u8|level_\d\.m3u8|part_\d_\d{6}\.ts|media_[01]\.mp4)$/;
const videos = "v.kind='file' AND v.status='published' AND v.scan_status='clean' AND v.media_type IN ('video/mp4','video/webm')";
const playbackLog = new Map();
const posters = new Map(), pendingPosters = new Map();
const options = timeout => ({timeout,windowsHide:true,maxBuffer:512*1024,env:viewerEnvironment()});
const root = materialsDir => join(materialsDir,"hls");
const missing = () => Object.assign(new Error("Потоковая версия видео недоступна."),{status:404});

export async function videoFirstFrame(source) {
  if (posters.has(source)) {
    const frame = posters.get(source);
    posters.delete(source);
    posters.set(source,frame);
    return frame;
  }
  if (!pendingPosters.has(source)) {
    if (pendingPosters.size>=2) throw missing();
    pendingPosters.set(source,run(viewerCommand("ffmpeg"),["-nostdin","-v","error","-protocol_whitelist","file",
      "-threads","1","-filter_threads","1","-i",source,"-map","0:V:0","-frames:v","1",
      "-vf","scale=480:480:force_original_aspect_ratio=decrease","-c:v","mjpeg","-threads:v","1","-q:v","5",
      "-f","image2pipe","pipe:1"],{...options(12_000),encoding:"buffer"}).then(({stdout})=>{
        if (!stdout.length) throw missing();
        if (posters.size>=24) posters.delete(posters.keys().next().value);
        posters.set(source,stdout);
        return stdout;
      }).catch(()=>{throw missing();}).finally(()=>pendingPosters.delete(source)));
  }
  return pendingPosters.get(source);
}

function videoRenditions(video) {
  const [sarWidth,sarHeight] = String(video.sample_aspect_ratio).split(":").map(Number);
  const sar = sarWidth>0 && sarHeight>0 ? sarWidth/sarHeight : 1;
  const rotation = Number(video.side_data_list?.find(side=>side.rotation!=null)?.rotation ?? video.tags?.rotate ?? 0);
  let [width,height] = [video.width*sar,video.height];
  if (Math.abs(rotation)%180===90) [width,height] = [height,width];
  const short = Math.min(width,height);
  if (!Number.isFinite(short) || short<2 || !Number.isFinite(Math.max(width,height))) throw new Error("Не удалось определить размер видео.");
  const fitsSource = levels.filter(([size])=>size<=short);
  return (fitsSource.length ? fitsSource : [[short,300]])
    .map(([size,bitrate])=>{
      const scale = Math.min(size/short,1920/Math.max(width,height));
      return {width:Math.max(2,2*Math.floor(width*scale/2+1e-8)),height:Math.max(2,2*Math.floor(height*scale/2+1e-8)),bitrate};
    }).filter((item,index,renditions)=>index===0 || item.width!==renditions[index-1].width || item.height!==renditions[index-1].height);
}

async function transcode(source,destination) {
  const {stdout} = await run(viewerCommand("ffprobe"),["-v","error","-protocol_whitelist","file","-show_streams",
    "-show_entries","format=duration:stream=index,codec_type,width,height,sample_aspect_ratio,avg_frame_rate:stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate",
    "-of","json",source],options(15_000));
  const info = JSON.parse(stdout);
  const video = info.streams?.find(stream=>stream.codec_type==="video" && stream.disposition?.attached_pic!==1);
  const audio = info.streams?.find(stream=>stream.codec_type==="audio");
  const duration = Number(info.format?.duration);
  if (!video || !Number.isFinite(duration) || duration<=0) throw new Error("Не удалось определить параметры исходного видео.");
  const renditions = videoRenditions(video);
  const estimate = duration*renditions.reduce((sum,level)=>sum+level.bitrate*1.25+(audio ? 96 : 0),0)*125;
  const disk = statfsSync(destination);
  if (disk.bavail*disk.bsize < 1024**3+estimate) throw new Error("Недостаточно места для потоковой копии видео.");
  const [frames,seconds] = String(video.avg_frame_rate).split("/").map(Number);
  const fps = Math.max(1, Math.min(30, Math.round(frames/seconds) || 30));
  const variants = renditions.map((_,index)=>`v:${index}${audio ? `,a:${index}` : ""}`).join(" ");
  const args = ["-hide_banner","-nostdin","-loglevel","error","-protocol_whitelist","file","-threads","2",
    "-filter_threads","1","-i",source,"-map_metadata","-1","-sn","-dn"];
  for (const [index,{width,height,bitrate}] of renditions.entries()) {
    args.push("-map",`0:${video.index}`);
    if (audio) args.push("-map",`0:${audio.index}`);
    args.push(`-filter:v:${index}`,`scale=${width}:${height},setsar=1,fps=${fps}`,
      `-threads:v:${index}`,"1",`-b:v:${index}`,`${bitrate}k`,`-maxrate:v:${index}`,`${Math.round(bitrate*1.15)}k`,
      `-bufsize:v:${index}`,`${bitrate*2}k`,`-g:v:${index}`,String(fps*segmentSeconds),`-sc_threshold:v:${index}`,"0",
      `-force_key_frames:v:${index}`,`expr:gte(t,n_forced*${segmentSeconds})`);
  }
  args.push("-c:v","libx264","-preset","veryfast","-pix_fmt","yuv420p");
  if (audio) args.push("-c:a","aac","-b:a","96k","-ac","2");
  args.push("-f","hls","-hls_time",String(segmentSeconds),"-hls_playlist_type","vod","-hls_flags","independent_segments",
    "-master_pl_name","master.m3u8","-var_stream_map",variants,"-hls_segment_filename","part_%v_%06d.ts","level_%v.m3u8");
  await run(viewerCommand("ffmpeg"),args,{...options(4*60*60_000),cwd:destination});
  const files = await readdir(destination);
  if (!files.includes("master.m3u8") || !files.some(file=>file.endsWith(".ts")) || files.some(file=>!assetPattern.test(file))) {
    throw new Error("FFmpeg не создал полный набор потоковых файлов.");
  }
  const output = await Promise.all(files.map(file=>stat(join(destination,file))));
  return output.reduce((size,file)=>size+file.size,0);
}

function claimVideo(db) {
  const now = Date.now(), generation = randomUUID().replaceAll("-","");
  return db.prepare(`UPDATE learning_video_jobs SET state='processing',generation=?,lease_until=?,error=NULL,updated_at=CURRENT_TIMESTAMP
    WHERE version_id=(SELECT j.version_id FROM learning_video_jobs j JOIN library_versions v ON v.id=j.version_id
      WHERE ${videos} AND (j.state='waiting' OR j.state='processing' AND j.lease_until<=?)
      AND (j.compact_profile IS NULL OR j.retired_storage_key IS NULL)
      ORDER BY j.updated_at,j.version_id LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM learning_video_jobs WHERE state='processing' AND lease_until>?)
    RETURNING version_id,generation,compact_profile`).get(generation,now+leaseMs,now,now);
}

async function finishCompactVideo(db,materialsDir,job,version,source,staging,output,reportError) {
  const temporary = join(staging,"compact.mp4");
  const compact = compactKeyPattern.test(version.storage_key) ? null :
    await compactLearningVideo(source,temporary,version.size_bytes,job.compact_profile);
  const streamDir = join(staging,"adaptive");
  await mkdir(streamDir,{mode:0o750});
  const stream = await buildCompactStream(compact ? temporary : source,streamDir,compact?.size ?? version.size_bytes)
    .catch(error=>{ reportError(error,job.version_id); return null; });
  const result = stream?.primary ?? compact;
  const key = `compact-${job.generation}`;
  const destination = join(materialsDir,key);
  let committed = false;
  const {sha256,media_type,file_name,size_bytes} = version;
  const prior = result ? JSON.stringify({sha256,media_type,file_name,size_bytes}) : null;
  try {
    if (result) await rename(stream?.main ?? temporary,destination);
    if (stream) await rename(streamDir,output);
    db.exec("BEGIN IMMEDIATE");
    try {
      const updated = db.prepare(`UPDATE learning_video_jobs SET state='ready',bytes=?,compact_hls=?,lease_until=NULL,
        retired_storage_key=?,retired_video_meta=?,retired_at=?,updated_at=CURRENT_TIMESTAMP
        WHERE version_id=? AND generation=? AND state='processing' AND lease_until>?`)
        .run(stream?.extraBytes ?? 0,Number(Boolean(stream)),result ? version.storage_key : null,prior,
          result ? Date.now() : null,version.id,job.generation,Date.now());
      if (updated.changes && result) {
        const changed = db.prepare(`UPDATE library_versions SET storage_key=?,size_bytes=?,sha256=?,file_name=?,media_type='video/mp4'
          WHERE id=? AND storage_key=? AND status='published' AND scan_status='clean'`).run(key,result.size,result.sha256,
          version.file_name.replace(/\.(mp4|webm)$/iu,".mp4"),version.id,version.storage_key);
        if (!changed.changes) throw new Error("Версия материала изменилась во время обработки.");
      }
      db.exec("COMMIT");
      committed = Boolean(updated.changes);
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  } finally {
    if (!committed) {
      if (result) await rm(destination,{force:true});
      if (stream) await rm(output,{recursive:true,force:true});
    }
    await rm(staging,{recursive:true,force:true}).catch(error=>reportError(error,job.version_id));
  }
}

export async function runLearningVideoJob(db,materialsDir,sourceFor,reportError) {
  db.exec(`INSERT OR IGNORE INTO learning_video_jobs(version_id) SELECT v.id FROM library_versions v WHERE ${videos}`);
  const tools = await learningViewerStatus();
  if (tools.ffmpeg!=="ready" || tools.ffprobe!=="ready") return;
  const job = claimVideo(db);
  if (!job) return;
  const folder = root(materialsDir), staging = join(folder,`${job.generation}.tmp`), output = join(folder,job.generation);
  const updateLease = db.prepare("UPDATE learning_video_jobs SET lease_until=? WHERE version_id=? AND generation=?");
  const heartbeat = setInterval(()=>{
    try { updateLease.run(Date.now()+leaseMs,job.version_id,job.generation); }
    catch (error) { reportError(error,job.version_id); }
  },leaseMs/3);
  heartbeat.unref();
  try {
    const version = db.prepare("SELECT * FROM library_versions WHERE id=?").get(job.version_id);
    const source = sourceFor(version).file;
    await mkdir(staging,{recursive:true,mode:0o750});
    if (job.compact_profile) {
      await finishCompactVideo(db,materialsDir,job,version,source,staging,output,reportError);
      return;
    }
    const bytes = await transcode(source,staging);
    await rename(staging,output);
    const updated = db.prepare(`UPDATE learning_video_jobs SET state='ready',bytes=?,lease_until=NULL,updated_at=CURRENT_TIMESTAMP
      WHERE version_id=? AND generation=?`).run(bytes,job.version_id,job.generation);
    if (!updated.changes) await rm(output,{recursive:true,force:true});
  } catch (error) {
    const reason = error.stderr?.trim().split(/\r?\n/).slice(-2).join(" ").slice(0,500) || error.message.slice(0,500);
    db.prepare(`UPDATE learning_video_jobs SET state='error',generation=NULL,bytes=0,error=?,lease_until=NULL,updated_at=CURRENT_TIMESTAMP
      WHERE version_id=? AND generation=?`).run(reason,job.version_id,job.generation);
    await Promise.all([staging,output].map(path=>rm(path,{recursive:true,force:true})));
    reportError(new Error(reason),job.version_id);
  } finally { clearInterval(heartbeat); }
}

export async function pruneLearningVideo(db,materialsDir,sourceFor) {
  const folder = root(materialsDir);
  const ready = db.prepare(`SELECT v.*,j.generation,j.compact_profile,j.compact_hls FROM learning_video_jobs j
    JOIN library_versions v ON v.id=j.version_id WHERE j.state='ready'`).all();
  for (const version of ready) {
    let available = version.status==="published" && version.scan_status==="clean";
    try { if (available) sourceFor(version); }
    catch (error) { if (error.status!==404 && error.code!=="ENOENT") throw error; available = false; }
    if (!available) db.prepare(`UPDATE learning_video_jobs SET state='error',generation=NULL,bytes=0,error='Исходный файл недоступен',updated_at=CURRENT_TIMESTAMP
      WHERE version_id=? AND generation=?`).run(version.id,version.generation);
    else if ((!version.compact_profile || version.compact_hls) && !hasVideoCopy(folder,version.generation,version.compact_hls)) db.prepare(`UPDATE learning_video_jobs SET state='waiting',generation=NULL,bytes=0,updated_at=CURRENT_TIMESTAMP
      WHERE version_id=? AND generation=?`).run(version.id,version.generation);
  }
  const entries = await readdir(folder,{withFileTypes:true}).catch(error=>{ if (error.code==="ENOENT") return []; throw error; });
  const active = db.prepare(`SELECT 1 FROM learning_video_jobs WHERE generation=?
    AND (state='ready' AND (compact_profile IS NULL OR compact_hls=1) OR state='processing' AND lease_until>?)`);
  for (const entry of entries) {
    const generation = entry.name.replace(/\.tmp$/u,"");
    if (entry.isDirectory() && generationPattern.test(generation) && !active.get(generation,Date.now())) {
      await rm(join(folder,entry.name),{recursive:true,force:true});
    }
  }
  const referenced = db.prepare("SELECT 1 FROM library_versions WHERE storage_key=? UNION ALL SELECT 1 FROM course_materials WHERE storage_key=?");
  const retiredReference = db.prepare("SELECT 1 FROM learning_video_jobs WHERE retired_storage_key=?");
  // Existing readers and online backup copies can finish using the previous file.
  const retired = db.prepare("SELECT version_id,retired_storage_key AS key FROM learning_video_jobs WHERE retired_at<=?")
    .all(Date.now()-retirementDelayMs);
  const forget = db.prepare(`UPDATE learning_video_jobs SET retired_storage_key=NULL,retired_video_meta=NULL,retired_at=NULL
    WHERE version_id=? AND retired_storage_key=?`);
  for (const {version_id:id,key} of retired) {
    if (!retiredKeyPattern.test(key) || referenced.get(key,key)) continue;
    await rm(join(materialsDir,key),{force:true});
    forget.run(id,key);
  }
  for (const entry of await readdir(materialsDir,{withFileTypes:true})) {
    const match = entry.isFile() && compactKeyPattern.exec(entry.name);
    if (match && !referenced.get(entry.name,entry.name) && !retiredReference.get(entry.name) && !active.get(match[1],Date.now())) {
      await rm(join(materialsDir,entry.name),{force:true});
    }
  }
}

export function learningVideoStatus(db) {
  const rows = db.prepare(`SELECT state,count(*) AS count,SUM(bytes) AS bytes,
    SUM(CASE WHEN compact_profile IS NOT NULL AND state='ready' THEN 1 ELSE 0 END) AS compactReady
    FROM learning_video_jobs GROUP BY state`).all();
  const result = {waiting:0,processing:0,ready:0,error:0,bytes:0,compactReady:0};
  for (const row of rows) {
    result[row.state] = row.count;
    result.bytes += row.bytes;
    result.compactReady += row.compactReady;
  }
  return result;
}

function hasVideoCopy(folder,generation,compact) {
  if (!generationPattern.test(generation ?? "")) return false;
  const required = compact ? ["master.m3u8","level_0.m3u8","level_1.m3u8","media_1.mp4"] : ["master.m3u8"];
  return required.every(name=>lstatSync(join(folder,generation,name),{throwIfNoEntry:false})?.isFile());
}

export function videoStreamInfo(db,materialsDir,versionId,url) {
  const job = db.prepare(`SELECT j.state,j.generation,j.compact_profile,j.compact_hls,v.sha256 FROM learning_video_jobs j
    JOIN library_versions v ON v.id=j.version_id WHERE j.version_id=?`).get(versionId);
  const stream = job?.state==="ready" && (!job.compact_profile || job.compact_hls) &&
    hasVideoCopy(root(materialsDir),job.generation,job.compact_hls);
  const info = job?.compact_profile ? {sourceDigest:job.sha256} : {};
  if (!stream) return {...info,state:job?.state==="ready" ? (job.compact_profile ? "direct" : "waiting") : job?.state ?? "waiting"};
  return {...info,state:"ready",url:`${url.pathname}/hls/master.m3u8${url.search}`};
}

export function videoFileVersion(db,version,digest) {
  if (!digest || digest===version.sha256) return version;
  const job = db.prepare("SELECT retired_storage_key,retired_video_meta,retired_at FROM learning_video_jobs WHERE version_id=?").get(version.id);
  const older = job?.retired_video_meta && JSON.parse(job.retired_video_meta);
  const now = Date.now();
  if (!older || older.sha256!==digest || !retiredKeyPattern.test(job.retired_storage_key) ||
      job.retired_at<=now-retirementDelayMs) throw missing();
  db.prepare("UPDATE learning_video_jobs SET retired_at=? WHERE version_id=? AND retired_at<?")
    .run(now,version.id,now-60_000);
  return {...version,...older,storage_key:job.retired_storage_key};
}

export function resolveVideoAsset(db,materialsDir,versionId,name) {
  const job = db.prepare(`SELECT j.generation,j.compact_hls,v.storage_key FROM learning_video_jobs j
    JOIN library_versions v ON v.id=j.version_id WHERE j.version_id=? AND j.state='ready'`).get(versionId);
  if (!assetPattern.test(name) || !generationPattern.test(job?.generation ?? "")) throw missing();
  if (name==="media_0.mp4" && (!job.compact_hls || !compactKeyPattern.test(job.storage_key))) throw missing();
  const file = name==="media_0.mp4" ? join(materialsDir,job.storage_key) : join(root(materialsDir),job.generation,name);
  const stats = lstatSync(file,{throwIfNoEntry:false});
  if (!stats?.isFile()) throw missing();
  return {file,size:stats.size};
}

export function serveVideoPlaylist(req,res,source,params) {
  const scoped = name=>{
    if (!assetPattern.test(name)) throw missing();
    return `${name}${params}`;
  };
  const playlist = readFileSync(source.file,"utf8").split(/\r?\n/u).map(line=>{
    if (line.startsWith("#EXT-X-MAP:")) return line.replace(/URI="([^"]+)"/u,(_,name)=>`URI="${scoped(name)}"`);
    if (!line || line.startsWith("#")) return line;
    return scoped(line);
  }).join("\n");
  res.writeHead(200,{"Content-Type":"application/vnd.apple.mpegurl","Cache-Control":"private, no-store",
    "X-Content-Type-Options":"nosniff","Content-Length":Buffer.byteLength(playlist)});
  res.end(req.method==="HEAD" ? undefined : playlist);
}

export function reportVideoPlayback(employeeId,versionId,event) {
  if (!["error","buffering"].includes(event)) throw Object.assign(new Error("Неизвестное событие видео."),{status:400});
  const key = JSON.stringify([employeeId,versionId,event]);
  const now = Date.now();
  if ((playbackLog.get(key) ?? 0)>now) return false;
  if (playbackLog.size>=1000) {
    for (const [entry,expires] of playbackLog) if (expires<=now) playbackLog.delete(entry);
    if (playbackLog.size>=1000) return false;
  }
  playbackLog.set(key,now+60_000);
  console.warn(`[learning-video-playback] ${versionId}: ${event}`);
  return true;
}
