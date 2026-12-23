import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, statfsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { dirname,join } from "node:path";
import { promisify } from "node:util";
import { viewerCommand, viewerEnvironment } from "./learning-cell-formats.mjs";

const run = promisify(execFile);
const options = timeout => ({timeout,windowsHide:true,maxBuffer:512*1024,env:viewerEnvironment()});
const segmentSeconds = 4;

async function probe(file) {
  const {stdout} = await run(viewerCommand("ffprobe"),["-v","error","-protocol_whitelist","file","-show_streams",
    "-show_entries","format=duration:stream=codec_name,codec_type,width,height,sample_aspect_ratio,avg_frame_rate,bit_rate,color_transfer,color_primaries:stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate",
    "-of","json",file],options(15_000));
  const info = JSON.parse(stdout);
  const videos = (info.streams ?? []).filter(stream=>stream.codec_type==="video" && stream.disposition?.attached_pic!==1);
  const audio = (info.streams ?? []).filter(stream=>stream.codec_type==="audio");
  return {video:videos[0],videos:videos.length,audio:audio.length,audioCodec:audio[0]?.codec_name,
    other:info.streams?.some(stream=>!["video","audio"].includes(stream.codec_type)),
    duration:Number(info.format?.duration)};
}

function canAdapt(input) {
  return input.videos===1 && input.audio<=1 && !input.other && input.video.color_primaries!=="bt2020" &&
    !["smpte2084","arib-std-b67"].includes(input.video.color_transfer);
}

async function videoFileInfo(file) {
  const {size} = await stat(file);
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return {size,sha256:hash.digest("hex")};
}

function dimensions(video, shortLimit, longLimit) {
  const [horizontal,vertical] = String(video.sample_aspect_ratio).split(":").map(Number);
  let width = video.width*(horizontal>0 && vertical>0 ? horizontal/vertical : 1);
  let height = video.height;
  const rotation = Number(video.side_data_list?.find(entry=>entry.rotation!=null)?.rotation ?? video.tags?.rotate ?? 0);
  if (Math.abs(rotation)%180===90) [width,height] = [height,width];
  const scale = Math.min(1,shortLimit/Math.min(width,height),longLimit/Math.max(width,height));
  return [width,height].map(side=>Math.max(2,Math.floor(side*scale/2)*2));
}

export async function compactLearningVideo(source,destination,sourceSize,profile) {
  const input = await probe(source);
  if (!input.video || !Number.isFinite(input.duration) || input.duration<=0) {
    throw new Error("Не удалось определить параметры исходного видео.");
  }
  const {video} = input;
  // Keep alternate tracks and HDR intact when simple MP4 encoding cannot preserve them.
  if (!canAdapt(input)) return null;
  const detail = profile==="detail";
  const [width,height] = dimensions(video,detail ? 1080 : 720,detail ? 1920 : 1280);
  if (!Number.isFinite(width) || !Number.isFinite(height)) throw new Error("Не удалось определить размер видео.");
  const disk = statfsSync(dirname(destination));
  if (disk.bavail*disk.bsize < 1024**3+sourceSize) throw new Error("Недостаточно места для компактной копии видео.");
  const [frames,seconds] = String(video.avg_frame_rate).split("/").map(Number);
  const fpsLimit = detail ? 60 : 30;
  const rateFilter = frames/seconds>fpsLimit ? `,fps=${fpsLimit}` : "";
  await run(viewerCommand("ffmpeg"),["-hide_banner","-nostdin","-loglevel","error","-protocol_whitelist","file",
    "-threads","2","-filter_threads","1","-i",source,"-map","0:V:0","-map","0:a:0?",
    "-vf",`scale=${width}:${height}:flags=lanczos,setsar=1${rateFilter}`,
    "-c:v","libx264","-threads:v","2","-preset","fast","-crf",detail ? "19" : "23","-pix_fmt","yuv420p",
    "-sc_threshold","0","-force_key_frames",`expr:gte(t,n_forced*${segmentSeconds})`,
    "-c:a","aac","-b:a","96k","-ac","2","-movflags","+faststart","-fs",String(sourceSize),
    "-f","mp4",destination],options(4*60*60_000));
  const {size} = await stat(destination);
  if (!size || size>=sourceSize*.95) return null;
  const output = await probe(destination);
  if (output.video?.width!==width || output.video.height!==height || output.audio!==input.audio ||
      !Number.isFinite(output.duration) || Math.abs(output.duration-input.duration)>.35) return null;
  return videoFileInfo(destination);
}

export async function buildCompactStream(source,directory,sourceSize) {
  const input = await probe(source);
  if (!input.video || !canAdapt(input) || input.video.codec_name!=="h264" ||
      input.audio && input.audioCodec!=="aac" || !Number.isFinite(input.duration) || input.duration<=0) return null;
  const [width,height] = dimensions(input.video,360,1280);
  const [originalWidth,originalHeight] = dimensions(input.video,Infinity,Infinity);
  if (width===originalWidth && height===originalHeight) return null;
  const disk = statfsSync(directory);
  if (disk.bavail*disk.bsize < 1024**3+sourceSize+input.duration*125_000) {
    throw new Error("Недостаточно места для версии 360p.");
  }
  const {stdout} = await run(viewerCommand("ffprobe"),["-v","error","-protocol_whitelist","file",
    "-select_streams","V:0","-skip_frame","nokey","-show_frames","-show_entries","frame=best_effort_timestamp_time",
    "-of","csv=p=0",source],options(60_000));
  const timestamps = stdout.split(/\r?\n/u).map(line=>parseFloat(line)).filter(Number.isFinite);
  const cuts = [0], start = timestamps[0];
  for (const timestamp of timestamps) {
    // The HLS muxer cuts when it reaches the first key frame at each target boundary.
    const offset = timestamp-start;
    if (offset+1e-5>=cuts.length*segmentSeconds && offset>cuts.at(-1)) cuts.push(offset);
  }
  const keyframes = cuts.map(time=>time.toFixed(6)).join(",");
  if (!timestamps.length || keyframes.length>24_000) return null;
  const audio = input.audio ? ["-map","0:a:0"] : [];
  const bitrate = Number(input.video.bit_rate);
  const maxRate = Number.isFinite(bitrate) && bitrate>0 ? Math.max(64,Math.min(600,Math.round(bitrate*.65/1000))) : 600;
  await run(viewerCommand("ffmpeg"),["-hide_banner","-nostdin","-loglevel","error","-protocol_whitelist","file",
    "-threads","2","-filter_threads","1","-i",source,"-map","0:V:0",...audio,"-map","0:V:0",...audio,
    "-c:v:0","copy","-c:a","copy","-filter:v:1",`scale=${width}:${height},setsar=1`,
    "-c:v:1","libx264","-threads:v:1","1","-pix_fmt","yuv420p","-preset","veryfast",
    "-crf:v:1","25","-maxrate:v:1",`${maxRate}k`,"-bufsize:v:1",`${maxRate*2}k`,"-g:v:1","600000",
    "-sc_threshold:v:1","0","-force_key_frames:v:1",keyframes,
    "-f","hls","-hls_segment_type","fmp4","-hls_time",String(segmentSeconds),"-hls_playlist_type","vod",
    "-hls_flags","single_file+independent_segments","-hls_segment_filename","media_%v.mp4","-master_pl_name","master.m3u8",
    "-var_stream_map",input.audio ? "v:0,a:0 v:1,a:1" : "v:0 v:1","level_%v.m3u8"],
    {...options(4*60*60_000),cwd:directory});
  const playlists = await Promise.all([0,1].map(index=>readFile(join(directory,`level_${index}.m3u8`),"utf8")));
  const durations = playlists.map(text=>[...text.matchAll(/^#EXTINF:([\d.]+)/gm)].map(match=>Number(match[1])));
  const main = join(directory,"media_0.mp4");
  const output = await probe(main);
  if (!durations[0].length || durations[0].length!==durations[1].length ||
      durations[0].some((value,index)=>Math.abs(value-durations[1][index])>.15) ||
      !Number.isFinite(output.duration) || Math.abs(output.duration-input.duration)>.35) return null;
  return {main,primary:await videoFileInfo(main),extraBytes:(await stat(join(directory,"media_1.mp4"))).size};
}
