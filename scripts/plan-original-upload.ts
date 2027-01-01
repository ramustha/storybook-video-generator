/**
 * Offline-only review plan for original English pilot delivery packages.
 * No OAuth, network calls, upload, schedule, or writes; output is private review JSON.
 */
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { youtubeStatus } from "./lib/youtube-audience";
import { resolveYoutubeLanguageConfig } from "./lib/seo-formatter";

async function hash(file: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}
async function checkedAsset(base: string, relative: unknown, expectedHash: unknown, ext: string[]) {
  if (typeof relative !== "string" || relative !== path.basename(relative) || !ext.includes(path.extname(relative).toLowerCase())) {
    throw new Error("Asset must be a plain filename with expected extension, inside the private package.");
  }
  if (typeof expectedHash !== "string" || !/^[a-f0-9]{64}$/.test(expectedHash)) throw new Error("Missing asset SHA-256.");
  const file = path.join(base,relative);
  const st = await fs.lstat(file);
  if (!st.isFile() || st.isSymbolicLink() || !st.size) throw new Error("Asset is not a nonempty regular file.");
  if (await hash(file) !== expectedHash) throw new Error(`Asset hash mismatch: ${relative}`);
  return {file, name:relative, bytes:st.size, sha256:expectedHash};
}
type MediaProbe = (file:string)=>any;
function ffprobe(file:string) {
  return JSON.parse(execFileSync("ffprobe",["-v","error","-show_streams","-show_format","-of","json",file],{encoding:"utf8",timeout:30000}));
}
function srtSeconds(t:string) {
  const m=t.match(/^(\d\d):(\d\d):(\d\d),(\d\d\d)$/);
  if(!m||Number(m[2])>=60||Number(m[3])>=60) throw new Error("Invalid SRT timestamp.");
  return +m[1]*3600 + +m[2]*60 + +m[3] + +m[4]/1000;
}
function validateSrt(text:string,duration:number) {
  const cues=text.trim().replace(/\r/g,"").split(/\n\n+/);
  let prev=0;
  for (const c of cues) {
    const rows=c.split("\n");
    const times=rows[1]?.split(" --> ");
    if(!/^\d+$/.test(rows[0])||!times||times.length!==2||!rows.slice(2).join("").trim()) throw new Error("Malformed subtitle cue.");
    const start=srtSeconds(times[0]),end=srtSeconds(times[1]);
    if(start+0.001<prev||end<=start||end>duration+0.05)throw new Error("Subtitle timing outside video or overlaps.");
    prev=end;
  }
  return cues.length;
}
export async function buildOriginalUploadPlan(manifestFile:string,probe:MediaProbe=ffprobe) {
  const base=path.dirname(path.resolve(manifestFile));
  const m=JSON.parse(await fs.readFile(manifestFile,"utf8"));
  if(m.schema!=="zayn-private-upload-review-1.0"||m.status!=="PRIVATE_STAGING_REVIEW_REQUIRED"||m.noProductionMutation!==true) {
    throw new Error("Expected the private review manifest, not a publication job.");
  }
  if(!m.rights?.story||!m.rights?.art||!m.rights?.voice||m.rights?.music!=="None"||m.rights?.sfx!=="None") throw new Error("Missing original-content rights review evidence.");
  const lang=resolveYoutubeLanguageConfig("en");
  const items=[];
  for(const format of ["long","short"] as const) {
    const x=m[format];
    if(!x||x.madeForKids!==true||x.privacyStatus!=="private"||x.publishAt!==null||x.approvalRequired!==true||
       !["en","en-US"].includes(x.language)||!["en","en-US"].includes(x.audioLanguage)) {
      throw new Error("Original EN pilot requires explicit Made for Kids true, private visibility, EN language, no publishAt and review required.");
    }
    if(typeof x.title!=="string"||!x.title.trim()||x.title.length>100||typeof x.description!=="string"||!x.description.trim()||x.description.length>5000||
      !Array.isArray(x.tags)||x.tags.some((s:unknown)=>typeof s!=="string")||x.category!=="Education") throw new Error("Invalid metadata.");
    const video=await checkedAsset(base,x.video,x.videoSha256,[".mp4"]);
    const thumbnail=await checkedAsset(base,x.thumbnail,x.thumbnailSha256,[".jpg",".jpeg",".png"]);
    const captions=await checkedAsset(base,x.captions,x.captionsSha256,[".srt"]);
    const [w,h]=format==="long"?[1920,1080]:[1080,1920];
    const v=probe(video.file), vs=v.streams?.find((s:any)=>s.codec_type==="video"), as=v.streams?.find((s:any)=>s.codec_type==="audio");
    const duration=Number(v.format?.duration);
    if(vs?.width!==w||vs?.height!==h||vs.codec_name!=="h264"||as?.codec_name!=="aac"||
      !Number.isFinite(duration)||duration<=0||!Number.isFinite(x.durationSeconds)||Math.abs(duration-x.durationSeconds)>0.15||
      (format==="short"&&duration>178)) throw new Error("Video format/duration validation failed.");
    const th=probe(thumbnail.file).streams?.find((s:any)=>s.codec_type==="video");
    if(format==="long"? th?.width!==1280||th?.height!==720 : th?.width!==1080||th?.height!==1920) throw new Error("Thumbnail/cover dimensions mismatch.");
    const cueCount=validateSrt(await fs.readFile(captions.file,"utf8"),duration);
    const sanitize=({file,...rest}:any)=>rest;
    items.push({format,video:sanitize(video),thumbnail:sanitize(thumbnail),captions:{...sanitize(captions),cueCount,language:"en-US"},durationSeconds:duration,
      youtubeInsert:{part:["snippet","status"],requestBody:{snippet:{title:x.title,description:x.description,tags:x.tags,categoryId:"27",...lang},
        status:{...youtubeStatus("private",true),license:"youtube"}}},
      thumbnailMode:format==="long"?"custom thumbnail after separate approval":"Shorts cover/manual selection subject to platform support",
      ...(format==="short"?{tiktokManualExport:{video:video.name,cover:thumbnail.name,caption:x.reelsCaption||x.description,
        mode:"MANUAL_REVIEW_ONLY",note:"Use TikTok Studio or official scheduler after owner approval; no API invocation or automation."}}:{})});
  }
  return {mode:"OFFLINE_REVIEW_PLAN_ONLY",approvalRequired:true,uploadPerformed:false,schedulePerformed:false,slug:m.slug,items,
    nextStep:"Owner review and explicit approval before any private upload; verify account, rights, audience and existing schedule. This program cannot upload."};
}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const args=process.argv.slice(2);
  if(args.length!==2||args[0]!=="--manifest"){console.error("Usage: node --import tsx scripts/plan-original-upload.ts --manifest /private/package/UPLOAD-METADATA.json");process.exitCode=1;}
  else buildOriginalUploadPlan(args[1]).then(p=>console.log(JSON.stringify(p,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
