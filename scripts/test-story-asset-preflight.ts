import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ListObjectsV2Command, GetObjectCommand } from "@aws-sdk/client-s3";
import { inspectStoryReadinessInR2 } from "./manage-story-storage";
import { inspectStoryAssets, sceneNarration } from "./lib/story-asset-preflight";

const scene = (sceneId: string, type = "story") => ({
  sceneId, type, durationSeconds: 8,
  visual: { imagePath: `assets/${sceneId}.png` },
  audio: {
    text: "Narasi.", audioPath: `assets/id/${sceneId}.mp3`,
    en: { text: "Narration.", audioPath: `assets/en/${sceneId}.mp3` },
  },
});
const manifest = { title: "Fixture", scenes: [scene("cover", "cover"), scene("scene_01"), scene("scene_02")] };
const files = manifest.scenes.flatMap(s => [s.visual.imagePath, s.audio.audioPath, s.audio.en.audioPath]);
const all = new Set(files);
const has = (key: string) => all.has(key);
const check = (m: any, lang: "id" | "en" = "id", candidate = has) =>
  inspectStoryAssets(m, lang, ["landscape", "vertical"], candidate);
assert.deepEqual(check(manifest), []);
assert.deepEqual(check(manifest, "en"), []);
assert.match(check(null)[0], /invalid manifest/);
assert.match(check({})[0], /scenes/);
assert.match(check({ scenes: [scene("cover", "cover")] })[0], /no story scenes/);
assert(check({ scenes: [null, scene("scene_01"), scene("scene_01")] }).some(x => x.includes("duplicate sceneId")));
assert(check({ scenes: [scene("scene_01"), { ...scene("scene_02"), visual: {} }] }).some(x => x.includes("visual.imagePath")));

const partial = new Set(["assets/cover.png", ...files.filter(file => file.endsWith(".mp3") && file !== "assets/id/scene_02.mp3")]);
assert.deepEqual(check(manifest, "id", p => partial.has(p)), [
  "assets/scene_01.png", "assets/scene_02.png", "assets/id/scene_02.mp3",
]);
assert.deepEqual(check(manifest, "en", p => partial.has(p)), ["assets/scene_01.png", "assets/scene_02.png"]);
const noEN = structuredClone(manifest);
delete (noEN.scenes[1].audio as any).en;
assert.deepEqual(check(noEN, "id"), []);
assert(check(noEN, "en").some(x => x.includes("assets/en/scene_01.mp3")));
const wrongEN = structuredClone(manifest);
wrongEN.scenes[1].audio.en.audioPath = "assets/id/scene_01.mp3";
assert(check(wrongEN, "en").some(x => x.includes("points to ID narration")));

const nestedID = structuredClone(manifest);
(nestedID.scenes[1].audio as any).id = { text: "Narasi.", audioPath: "assets/id/scene_01.mp3" };
delete (nestedID.scenes[1].audio as any).audioPath;
assert.deepEqual(check(nestedID), []);
assert.equal(sceneNarration(nestedID.scenes[1], "id").audioPath, "assets/id/scene_01.mp3");
const vertical = structuredClone(manifest);
(vertical.scenes[1].visual as any).verticalImagePath = "assets/scene_01-vertical.png";
assert.deepEqual(inspectStoryAssets(vertical, "id", ["landscape"], has), []);
assert.deepEqual(inspectStoryAssets(vertical, "id", ["vertical"], has), ["assets/scene_01-vertical.png"]);
const invalidPath = structuredClone(manifest);
invalidPath.scenes[1].visual.imagePath = "../not-an-asset.png";
assert(check(invalidPath).some(x => x.includes("invalid relative path")));

const motion = { pipelineTrack: "edu-motion", formats: { landscape: {}, vertical: {} }, scenes: [{ sceneId: "ch1", type: "story" }] };
const motionFiles = new Set(["motion/id/index.html", "motion/id/vo_combined.mp3", "motion/id/index-16x9.html", "motion/id/vo_combined-16x9.mp3"]);
assert.deepEqual(check(motion, "id", p => motionFiles.has(p)), []);
assert(check(motion, "en", p => motionFiles.has(p)).every(x => x.includes("motion/en/")));
motionFiles.delete("motion/id/vo_combined-16x9.mp3");
assert.deepEqual(check(motion, "id", p => motionFiles.has(p)), ["motion/id/vo_combined-16x9.mp3"]);
assert.deepEqual(check({ ...motion, formats: undefined }, "id", p => motionFiles.has(p)), []);

async function run() {
  const slug = "asset-preflight-regression-fixture";
  const prefix = `stories/${slug}/`;
  const readyArgs = { bookSlug: slug, lang: "id" as const, requireLandscape: true, requireVertical: true };
  function fakeR2(keys: string[], raw: string, emptyKeys: string[] = []) {
    let gets = 0;
    const client = {
      bucketName: "fixture",
      s3: { send: async (cmd: any) => {
        if (cmd instanceof ListObjectsV2Command) {
          assert.equal(cmd.input.Prefix, prefix);
          const page = cmd.input.ContinuationToken ? keys.slice(2) : keys.slice(0, 2);
          return {
            Contents: page.map(Key => ({ Key: prefix + Key, Size: emptyKeys.includes(Key) ? 0 : 42 })),
            IsTruncated: !cmd.input.ContinuationToken && keys.length > 2,
            NextContinuationToken: "next",
          };
        }
        assert(cmd instanceof GetObjectCommand);
        assert.equal(cmd.input.Key, prefix + "story.json");
        gets++;
        return { Body: { transformToString: async () => raw } };
      } } as any,
    };
    return { client, getCount: () => gets };
  }
  const exports = ["exports/id/test-16x9.mp4", "exports/id/test-9x16.mp4"];
  let mock = fakeR2(["story.json", ...partial, ...exports], JSON.stringify(manifest));
  let readiness = await inspectStoryReadinessInR2(readyArgs, mock.client);
  assert.equal(readiness.hasAssets, false);
  assert.equal(readiness.ready, false);
  assert.deepEqual(readiness.missingItems, [
    "assets/scene_01.png (R2)", "assets/scene_02.png (R2)", "assets/id/scene_02.mp3 (R2)",
  ]);
  mock = fakeR2(["story.json", ...files, ...exports], JSON.stringify(manifest));
  assert.equal((await inspectStoryReadinessInR2(readyArgs, mock.client)).ready, true);
  assert.equal(mock.getCount(), 1);
  mock = fakeR2(["story.json", ...files, ...exports], "{malformed");
  assert.match((await inspectStoryReadinessInR2(readyArgs, mock.client)).missingItems[0], /invalid manifest/);
  mock = fakeR2(["story.json", ...files, ...exports], JSON.stringify(manifest), ["assets/id/scene_01.mp3"]);
  assert.deepEqual((await inspectStoryReadinessInR2(readyArgs, mock.client)).missingItems, ["assets/id/scene_01.mp3 (R2)"]);
  mock = fakeR2(exports, "");
  assert.equal((await inspectStoryReadinessInR2({ ...readyArgs, isCompilation: true }, mock.client)).ready, true);
  assert.equal(mock.getCount(), 0);

  // Real CLI entrypoint. Nonempty placeholder bytes test completeness only (no decoder/render invoked).
  const dir = path.resolve("stories", slug);
  await fs.mkdir(dir);
  try {
    await fs.writeFile(path.join(dir, "story.json"), JSON.stringify(manifest));
    for (const file of partial) {
      const full = path.join(dir, file);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, "fixture");
    }
    const runCli = (...args: string[]) => spawnSync(
      process.execPath, ["--import", "tsx", "scripts/render-book.ts", "--book", slug, ...args], { encoding: "utf8" }
    );
    // Even the normal rendering entry point must fail before bundling.
    let result = runCli("--lang", "all", "--format", "both");
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /ID \/ landscape\+vertical/);
    assert.match(result.stderr, /EN \/ landscape\+vertical/);
    assert.match(result.stderr, /assets\/id\/scene_02.mp3/);
    assert.doesNotMatch(result.stdout, /Bundling Remotion/);
    for (const file of files) {
      const full = path.join(dir, file);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, "fixture");
    }
    result = runCli("--lang", "all", "--format", "all", "--preflight-only");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Asset preflight passed/);
    await fs.writeFile(path.join(dir, "assets/id/scene_02.mp3"), "");
    result = runCli("--lang", "en", "--format", "landscape", "--preflight-only");
    assert.equal(result.status, 0, result.stderr);
    result = runCli("--lang", "id", "--format", "landscape", "--preflight-only");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /assets\/id\/scene_02.mp3/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
  console.log("✔ Story asset preflight regressions passed (manifest, ID/EN, orientations, R2 pagination/empty files, motion, marathon, real CLI).");
}
run().catch(err => { console.error(err); process.exit(1); });
