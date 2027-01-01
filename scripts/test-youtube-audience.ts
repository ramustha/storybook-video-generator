import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, readFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { resolveYoutubeAudience, youtubeStatus, updateYoutubeVideoStatus } from "./lib/youtube-audience";
import { uploadVideo } from "./upload-youtube";
import { uploadVideoViaBrowser } from "./playwright-youtube-uploader";

test("unknown/nonboolean/conflicting audience is rejected; explicit false survives", () => {
  assert.throws(() => resolveYoutubeAudience([]));
  assert.throws(() => resolveYoutubeAudience([], {madeForKids:"false"}));
  assert.throws(() => resolveYoutubeAudience(["--made-for-kids", "--not-made-for-kids"]));
  assert.throws(() => resolveYoutubeAudience(["--not-made-for-kids"], {madeForKids:true}));
  assert.equal(resolveYoutubeAudience([], {madeForKids:true}), true);
  assert.equal(resolveYoutubeAudience([], {madeForKids:false}), false);
  assert.equal(resolveYoutubeAudience(["--not-made-for-kids"]), false);
  assert.equal(resolveYoutubeAudience(["--made-for-kids"]), true);
  assert.equal(resolveYoutubeAudience([], {pipelineTrack:"edu-motion"}), true);
  assert.equal(resolveYoutubeAudience([], null, true), true);
  assert.throws(() => resolveYoutubeAudience(["--not-made-for-kids"], null, true));
});
test("status builder respects all visibilities, validates future timestamp, never defaults unknown", () => {
  for (const p of ["public","unlisted","private"] as const) {
    for (const audience of [true,false]) assert.deepEqual(youtubeStatus(p,audience),{privacyStatus:p,selfDeclaredMadeForKids:audience});
  }
  const future = "2099-01-02T03:04:05Z";
  assert.deepEqual(youtubeStatus("public",true,future),{privacyStatus:"private",selfDeclaredMadeForKids:true,publishAt:"2099-01-02T03:04:05.000Z"});
  assert.throws(()=>youtubeStatus("private",undefined));
  assert.throws(()=>youtubeStatus("private",true,"invalid"));
  assert.throws(()=>youtubeStatus("private",true,"2000-01-01T00:00:00Z"));
});
test("actual upload function sends explicit API status on both child and non-child and scheduled insert",async()=>{
  const dir = await mkdtemp(path.join(tmpdir(),"yt-insert-"));
  try {
    const file = path.join(dir,"fake.mp4"); await writeFile(file,"mock content");
    const seen: any[] = [];
    const youtube = {videos:{insert:async (req:any)=>{seen.push(req); for await (const _ of req.media.body) {} return {data:{id:"mock-video"}};}}};
    const base={title:"Original story",description:"description",tags:[],lang:"en" as const,privacyStatus:"private" as const};
    await uploadVideo(youtube,file,{...base,isMadeForKids:true});
    await uploadVideo(youtube,file,{...base,isMadeForKids:false});
    await uploadVideo(youtube,file,{...base,isMadeForKids:true,publishAt:"2099-01-02T03:04:05Z"});
    assert.equal(seen[0].requestBody.status.selfDeclaredMadeForKids,true);
    assert.equal(seen[1].requestBody.status.selfDeclaredMadeForKids,false);
    assert.equal(seen[2].requestBody.status.publishAt,"2099-01-02T03:04:05.000Z");
    assert.equal(seen[2].requestBody.status.privacyStatus,"private");
    assert.equal(seen[0].requestBody.snippet.defaultAudioLanguage,"en-US");
    await assert.rejects(uploadVideo(youtube,file,{...base,isMadeForKids:undefined as any}));
    assert.equal(seen.length,3);
  } finally {await rm(dir,{recursive:true,force:true});}
});
test("actual status updater preserves unrelated settings, sets child classification; failure propagates",async()=>{
  const seen:any[]=[];
  const youtube={videos:{list:async()=>({data:{items:[{id:"v",status:{license:"creativeCommon",embeddable:true,publicStatsViewable:false,madeForKids:false}}]}}),update:async(req:any)=>{seen.push(req);return {data:{id:"v"}};}}};
  await updateYoutubeVideoStatus(youtube,"v","public",true);
  await updateYoutubeVideoStatus(youtube,"v","public",true,"2099-01-02T03:04:05Z");
  await updateYoutubeVideoStatus(youtube,"v","private",false);
  assert.deepEqual(seen[0].requestBody.status,{license:"creativeCommon",embeddable:true,publicStatsViewable:false,privacyStatus:"public",selfDeclaredMadeForKids:true});
  assert.equal(seen[1].requestBody.status.privacyStatus,"private");
  assert.equal(seen[1].requestBody.status.selfDeclaredMadeForKids,true);
  assert.equal(seen[1].requestBody.status.publishAt,"2099-01-02T03:04:05.000Z");
  assert.equal(seen[2].requestBody.status.selfDeclaredMadeForKids,false);
  await assert.rejects(updateYoutubeVideoStatus(youtube,"v","public",undefined));
  await assert.rejects(updateYoutubeVideoStatus(youtube,"unknown","public",true));
  assert.equal(seen.length,3);
  await assert.rejects(updateYoutubeVideoStatus({...youtube,videos:{...youtube.videos,update:async()=>{throw Error("API error")}}},"v","private",true),/API error/);
});
test("browser uploader rejects unknown audience before launching",async()=>{
  await assert.rejects(uploadVideoViaBrowser({title:"t",description:"d",videoPath:"missing.mp4",isMadeForKids:undefined as any}),/audience is unknown/);
});
test("actual CLI dry-run and schedule are offline and don't modify manifest; unknown exits nonzero",async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),"yt-cli-"));
  const project=path.resolve(import.meta.dirname,"..");
  const story=path.join(dir,"stories","fixture");
  const manifest={slug:"fixture",title:"Fixture",originalTitle:"Fixture",madeForKids:true,source:{},scenes:[{durationSeconds:90}],exports:{en:{landscape:{youtubeId:"existing"}}}};
  try {
    await mkdir(path.join(story,"exports","en"),{recursive:true});
    await mkdir(path.join(story,"raw","pages"),{recursive:true});
    await writeFile(path.join(story,"exports","en","fixture-16x9.mp4"),"mock");
    await writeFile(path.join(story,"raw","pages","sentinel"),"do not delete");
    const filename=path.join(story,"story.json"); const content=JSON.stringify(manifest); await writeFile(filename,content);
    const run=(args:string[])=>spawnSync(process.execPath,["--import",path.join(project,"node_modules","tsx","dist","loader.mjs"),path.join(project,"scripts","upload-youtube.ts"),"--book","fixture","--lang","en","--dry-run",...args],{cwd:dir,encoding:"utf8",timeout:30000});
    for (const args of [["--format","landscape","--cleanup"],["--set-privacy","public"],["--schedule","2099-01-02T03:04:05Z"],["--update-thumbnails"]]) {
      const r=run(args); assert.equal(r.status,0,r.stdout+r.stderr); assert.match(r.stdout,/DRY RUN/);
    }
    assert.equal(await readFile(filename,"utf8"),content);
    assert.equal(await readFile(path.join(story,"raw","pages","sentinel"),"utf8"),"do not delete");
    await writeFile(filename,JSON.stringify({...manifest,madeForKids:undefined}));
    const r=run(["--set-privacy","public"]);assert.notEqual(r.status,0); assert.match(r.stderr,/audience is unknown/);
  } finally {await rm(dir,{recursive:true,force:true});}
});
