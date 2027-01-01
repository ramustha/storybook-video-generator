import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {tmpdir} from "node:os";
import {createHash} from "node:crypto";
import {buildOriginalUploadPlan} from "./plan-original-upload";

test("private plan validates exact bytes, audience, EN metadata and SRT; no auto-post route",async()=>{
 const d=await fs.mkdtemp(path.join(tmpdir(),"pilot-review-"));
 const h=(s:string)=>createHash("sha256").update(s).digest("hex");
 const srt="1\n00:00:00,000 --> 00:00:02,000\nSample.\n";
 const filename=path.join(d,"UPLOAD-METADATA.json");
 const block=(f:string)=>({language:"en",audioLanguage:"en",madeForKids:true,privacyStatus:"private",publishAt:null,approvalRequired:true,category:"Education",
 title:"Original fixture",description:"Private test",tags:[],video:f+".mp4",videoSha256:h("video"),thumbnail:f+".jpg",thumbnailSha256:h("cover"),
 captions:f+".srt",captionsSha256:h(srt),durationSeconds:30});
 const m={schema:"zayn-private-upload-review-1.0",status:"PRIVATE_STAGING_REVIEW_REQUIRED",noProductionMutation:true,slug:"fixture",
 rights:{story:"original",art:"original",voice:"licensed",music:"None",sfx:"None"},long:block("long"),short:block("short")};
 const probe=(file:string)=>{
  const short=path.basename(file).startsWith("short");
  return file.endsWith(".jpg")?{streams:[{codec_type:"video",width:short?1080:1280,height:short?1920:720}]}:
   {streams:[{codec_type:"video",codec_name:"h264",width:short?1080:1920,height:short?1920:1080},{codec_type:"audio",codec_name:"aac"}],format:{duration:30}};
 };
 try{
  for(const f of ["long","short"]){await fs.writeFile(path.join(d,f+".mp4"),"video");await fs.writeFile(path.join(d,f+".jpg"),"cover");await fs.writeFile(path.join(d,f+".srt"),srt);}
  const write=(data:any)=>fs.writeFile(filename,JSON.stringify(data));
  await write(m); const received=await buildOriginalUploadPlan(filename,probe);
  assert.equal(received.uploadPerformed,false);assert.equal(received.schedulePerformed,false);
  for(const i of received.items){assert.deepEqual(i.youtubeInsert.requestBody.status,{selfDeclaredMadeForKids:true,privacyStatus:"private",license:"youtube"});assert.equal(i.youtubeInsert.requestBody.snippet.defaultAudioLanguage,"en-US");assert.equal(i.captions.cueCount,1);}
  assert.equal(received.items[1].tiktokManualExport?.mode,"MANUAL_REVIEW_ONLY");
  for(const patch of [{madeForKids:false},{privacyStatus:"public"},{publishAt:"2099-01-01"},{approvalRequired:false},{video:"../other.mp4"},{videoSha256:"0".repeat(64)},{durationSeconds:50}]){
   await write({...m,short:{...m.short,...patch}});await assert.rejects(buildOriginalUploadPlan(filename,probe));
  }
  await write(m);await fs.writeFile(path.join(d,"short.srt"),"changed");await assert.rejects(buildOriginalUploadPlan(filename,probe),/hash mismatch/);
 }finally{await fs.rm(d,{recursive:true,force:true});}
});
