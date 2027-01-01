import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { execSync } from "child_process";
import { DAILY_CALENDAR_MONTH_1, ScheduledSlot, isFullMotionSlot } from "./content-calendar";
import {
  checkStoryBufferedVideos,
  hasDraftMotionSpecInR2,
  hasStoryManifestInR2,
  inspectStoryReadinessInR2,
  pullDraftMotionSpec,
  pushCompilationBuffer,
  pushDraftMotionSpec,
} from "./manage-story-storage";
import { assertStoryAssets, StoryFormat } from "./lib/story-asset-preflight";
import { generateEduMotionSpec } from "../src/motion/generate-edu-motion-spec";
import { db } from "./lib/db";
import { getTelegramConfig, notifyTelegramFailure, sendTelegramMessage } from "./notify-telegram";
import {
  getRequiredBufferOrientations,
  getWibDateOffsetIso,
  parseCompilationTheme,
} from "./lib/batch-queue";

export const MAX_CI_AUTO_RENDER_DURATION_SECONDS = 2400;
const SLOT_RENDER_TIMEOUT_MS = Number(process.env.BUFFER_SLOT_RENDER_TIMEOUT_MS || 45 * 60 * 1000);

export function estimateStoryLangDurationSeconds(manifest: any, lang: "id" | "en"): number {
  const scenes: any[] = Array.isArray(manifest?.scenes) ? manifest.scenes : [];
  return scenes.reduce((acc, s) => {
    const dur =
      lang === "en"
        ? s?.audio?.en?.durationSeconds || s?.audio?.en?.duration || s?.durationSeconds || 0
        : s?.audio?.id?.durationSeconds || s?.audio?.id?.duration || s?.durationSeconds || 0;
    return acc + Number(dur || 0);
  }, 0);
}

interface BufferOptions {
  daysAhead?: number;
  dryRun?: boolean;
  force?: boolean;
}

function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

async function recordBufferedStory(slug: string) {
  try {
    const configPath = path.resolve(process.cwd(), "config/buffered-stories.json");
    let list: string[] = [];
    if (existsSync(configPath)) {
      list = JSON.parse(await fs.readFile(configPath, "utf-8"));
    }
    if (!list.includes(slug)) {
      list.push(slug);
      await fs.writeFile(configPath, JSON.stringify(list, null, 2));
    }
  } catch {}
}

async function loadCandidateSlots(candidateDates: string[]): Promise<ScheduledSlot[]> {
  const dateSet = new Set(candidateDates);
  const localSlots = DAILY_CALENDAR_MONTH_1.filter((s) => s.date && dateSet.has(s.date));
  const localKeys = new Set(localSlots.map((s) => `${s.date}::${s.timeSlot}::${s.lang}`));
  const completedKeys = new Set<string>();

  try {
    const remoteRows = await db.getCalendar();
    for (const row of remoteRows) {
      if (!dateSet.has(row.scheduled_date)) continue;
      const key = `${row.scheduled_date}::${row.time_slot}::${row.lang}`;
      if (row.is_completed) {
        completedKeys.add(key);
        continue;
      }
      if (localKeys.has(key)) continue;
      localKeys.add(key);
      localSlots.push({
        date: row.scheduled_date,
        dayName: (row.day_name as ScheduledSlot["dayName"]) || "Senin",
        timeSlot: row.time_slot,
        slotType: row.slot_type,
        bookSlug: row.book_slug,
        lang: row.lang as "id" | "en",
        format: (row.format as ScheduledSlot["format"]) || "both",
        targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
        theme: row.theme || "Scheduled Storybook Feature",
      });
    }
  } catch (err: any) {
    console.warn(`⚠️ D1 calendar lookup skipped (${err.message}); using Month-1 static calendar.`);
  }

  return localSlots
    .filter((s) => !completedKeys.has(`${s.date}::${s.timeSlot}::${s.lang}`))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
}

export type MotionSpecResolutionAction =
  | "use-local"
  | "pull-story"
  | "pull-draft"
  | "auto-generate"
  | "remind-gap";

export function decideMotionSpecAction(input: {
  hasLocalSpec: boolean;
  hasR2Manifest: boolean;
  hasR2DraftSpec: boolean;
  withinAutoHealWindow: boolean;
  forceAutoGenerate?: boolean;
}): MotionSpecResolutionAction {
  if (input.hasLocalSpec) return "use-local";
  if (input.hasR2Manifest) return "pull-story";
  if (input.hasR2DraftSpec) return "pull-draft";
  if (input.withinAutoHealWindow || input.forceAutoGenerate) return "auto-generate";
  return "remind-gap";
}

/**
 * Evaluates whether an R2 buffer status satisfies all aspect ratios required by a slot.
 */
export function hasRequiredBufferVideos(
  bufferStatus: {
    idLandscape: boolean;
    idVertical: boolean;
    enLandscape: boolean;
    enVertical: boolean;
  },
  format: string | undefined,
  lang: "id" | "en"
): boolean {
  const req = getRequiredBufferOrientations(format, lang);
  const landOk = !req.requireLandscape || (lang === "id" ? bufferStatus.idLandscape : bufferStatus.enLandscape);
  const vertOk = !req.requireVertical || (lang === "id" ? bufferStatus.idVertical : bufferStatus.enVertical);
  return landOk && vertOk;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const force = args.includes("--force");
  const forceAutoGenerateMotion = args.includes("--auto-generate-motion");

  const daysIdx = args.indexOf("--days");
  const daysAhead = daysIdx !== -1 && args[daysIdx + 1] ? parseInt(args[daysIdx + 1], 10) : 3;
  const motionDaysIdx = args.indexOf("--motion-days");
  const motionDaysAhead = Math.max(
    daysAhead,
    motionDaysIdx !== -1 && args[motionDaysIdx + 1] ? parseInt(args[motionDaysIdx + 1], 10) : 7
  );

  console.log(`\n==================================================================`);
  console.log(`🛡️  ZAYN STORYBOOK: AUTOMATED PRE-RENDER BUFFER ENGINE`);
  console.log(`==================================================================`);
  console.log(`📅 Standard Window  : Today + Next ${daysAhead} Days Ahead (H+0 to H+${daysAhead})`);
  console.log(`🎬 Creative AI Buff : Today + Next ${motionDaysAhead} Days Ahead (Full-Motion H+0 to H+${motionDaysAhead})`);
  console.log(`🧪 Mode             : ${dryRun ? "DRY RUN (Preview Only)" : "LIVE BATCH RENDER"}`);
  console.log(`⚡ Force Re-render   : ${force ? "YES" : "NO (Skip existing R2 videos)"}`);
  console.log(`==================================================================\n`);

  const now = new Date();
  const candidateDates: string[] = [];
  const motionDates: string[] = [];

  for (let i = 0; i <= daysAhead; i++) {
    candidateDates.push(getWibDateOffsetIso(i, now));
  }
  for (let i = 0; i <= motionDaysAhead; i++) {
    motionDates.push(getWibDateOffsetIso(i, now));
  }

  const standardDateSet = new Set(candidateDates);
  console.log(`🎯 Target Broadcast Dates   : ${candidateDates.join(", ")}`);
  console.log(`🎨 Full-Motion Lookahead    : ${motionDates[0]}..${motionDates[motionDates.length - 1]}\n`);

  const slotsToBuffer = (await loadCandidateSlots(motionDates)).filter(
    (s) => (s.date && standardDateSet.has(s.date)) || isFullMotionSlot(s)
  );

  if (slotsToBuffer.length === 0) {
    console.log(`⚠️ No scheduled stories found for buffer window ${motionDates[0]}..${motionDates[motionDates.length - 1]}.`);
    return;
  }

  console.log(`📋 Found ${slotsToBuffer.length} broadcast slots in the buffer window:\n`);
  const failures: Array<{ bookSlug: string; lang: string; date?: string; error: string }> = [];
  const creativeAiGaps: Array<{ bookSlug: string; date?: string; theme: string }> = [];
  const autoGeneratedSpecs: Array<{ bookSlug: string; date?: string; provider: string }> = [];
  const handledSlotKeys = new Set<string>();

  for (const slot of slotsToBuffer) {
    const slotKey = `${slot.date}::${slot.timeSlot}::${slot.lang}`;
    if (handledSlotKeys.has(slotKey)) continue;

    console.log(`------------------------------------------------------------------`);
    console.log(`📖 Story     : ${slot.bookSlug} [${slot.lang.toUpperCase()}]`);
    console.log(`📅 Scheduled : ${slot.dayName}, ${slot.date} @ ${slot.timeSlot} (${slot.slotType})`);
    console.log(`🎨 Theme     : "${slot.theme}"`);

    const req = getRequiredBufferOrientations(slot.format, slot.lang);
    const compTheme = parseCompilationTheme(slot.bookSlug);
    const bufferStatus = await checkStoryBufferedVideos(slot.bookSlug);
    const hasRequiredVideos = hasRequiredBufferVideos(bufferStatus, slot.format, slot.lang);

    if (hasRequiredVideos && !force) {
      try {
        const readiness = await inspectStoryReadinessInR2({
          bookSlug: slot.bookSlug, lang: slot.lang,
          requireLandscape: req.requireLandscape, requireVertical: req.requireVertical,
          isFullMotion: isFullMotionSlot(slot), isCompilation: Boolean(compTheme),
        });
        if (!readiness.ready) {
          throw new Error(`Incomplete R2 package (existing MP4 retained): ${readiness.missingItems.join(", ")}`);
        }
      } catch (err: any) {
        console.error(`   ❌ [BUFFER HIT NOT READY] ${slot.bookSlug} [${slot.lang.toUpperCase()}]: ${err.message}`);
        failures.push({ bookSlug: slot.bookSlug, lang: slot.lang, date: slot.date, error: err.message });
        continue;
      }
      console.log(`   🟢 [BUFFER HIT] Required MP4 buffer (${req.renderFormatArg.toUpperCase()}) already exists in Cloudflare R2!`);
      console.log(`   ⏩ Skipping render. This story is ready for instant broadcast on ${slot.date}.`);
      if (!dryRun) {
        try {
          await db.markCalendarSlotBuffered(slot.bookSlug, slot.lang);
          await recordBufferedStory(slot.bookSlug);
          console.log(`   ✔ Confirmed buffer status in Cloudflare D1 for [${slot.bookSlug}] [${slot.lang}]`);
        } catch (d1Err: any) {
          console.warn(`   ⚠️ D1 buffer flag update warning: ${d1Err.message}`);
        }
      }
      continue;
    }

    // Batch sibling language slot for the same non-compilation story so pull/bundle/push run once.
    const batchedSlots: ScheduledSlot[] = [slot];
    if (!compTheme) {
      for (const peer of slotsToBuffer) {
        const peerKey = `${peer.date}::${peer.timeSlot}::${peer.lang}`;
        if (peerKey === slotKey || handledSlotKeys.has(peerKey) || peer.bookSlug !== slot.bookSlug) continue;
        const peerReq = getRequiredBufferOrientations(peer.format, peer.lang);
        const peerReady = hasRequiredBufferVideos(bufferStatus, peer.format, peer.lang);
        if ((!peerReady || force) && peerReq.renderFormatArg === req.renderFormatArg && peer.lang !== slot.lang) {
          batchedSlots.push(peer);
          handledSlotKeys.add(peerKey);
        }
      }
    }
    const langArg = batchedSlots.length > 1 ? "all" : slot.lang;
    const langLabel = batchedSlots.map((s) => s.lang.toUpperCase()).join("+");

    console.log(`   🟡 [BUFFER MISS] Video not yet buffered in R2 for [${langLabel} / ${req.renderFormatArg}].`);

    const isMotion = isFullMotionSlot(slot);
    const withinAutoHealWindow = Boolean(slot.date && standardDateSet.has(slot.date));

    if (dryRun) {
      if (compTheme) {
        console.log(`   [DRY RUN] Would execute compilation render & R2 sync:`);
        console.log(`     1. npx tsx scripts/render-compilation.ts --theme "${compTheme}" --lang ${slot.lang} --format ${req.renderFormatArg}`);
        console.log(`     2. pushCompilationBuffer("${slot.bookSlug}", "${slot.lang}")`);
      } else {
        const localMotionSpec = path.join(process.cwd(), "stories", slot.bookSlug, "motion-spec.json");
        const hasLocalSpec = existsSync(localMotionSpec);
        const hasManifest = hasLocalSpec ? true : await hasStoryManifestInR2(slot.bookSlug);
        const hasDraftSpec =
          isMotion && !hasLocalSpec && !hasManifest ? await hasDraftMotionSpecInR2(slot.bookSlug) : false;

        if (isMotion) {
          const action = decideMotionSpecAction({
            hasLocalSpec,
            hasR2Manifest: hasManifest,
            hasR2DraftSpec: hasDraftSpec,
            withinAutoHealWindow,
            forceAutoGenerate: forceAutoGenerateMotion,
          });
          if (action === "remind-gap") {
            creativeAiGaps.push({ bookSlug: slot.bookSlug, date: slot.date, theme: slot.theme });
            console.log(
              `   ⏳ [CREATIVE AI PREP WINDOW] ${slot.bookSlug} (${slot.date}): no manual spec yet (will auto-generate at H+3 if still missing).`
            );
            continue;
          }
          console.log(`   [DRY RUN] Full-Motion resolution (${slot.date}): ${action.toUpperCase()}`);
          if (action === "pull-draft") {
            console.log(`     0. npx tsx scripts/manage-story-storage.ts draft-pull ${slot.bookSlug}`);
          } else if (action === "auto-generate") {
            console.log(`     0. npx tsx scripts/generate-edu-motion-spec.ts --book "${slot.bookSlug}" --push-draft`);
          } else if (action === "pull-story") {
            console.log(`     0. npx tsx scripts/manage-story-storage.ts pull ${slot.bookSlug}`);
          }
          console.log(`     1. npx tsx scripts/pack-edu-motion.ts --book "${slot.bookSlug}"`);
        } else {
          console.log(`   [DRY RUN] R2 Manifest: ${hasManifest ? "PRESENT" : "MISSING (would auto-ingest first)"}`);
          if (!hasManifest) {
            console.log(`     0. npx tsx scripts/ingest-story.ts --book "${slot.bookSlug}"`);
          }
          console.log(`     1. npx tsx scripts/manage-story-storage.ts pull ${slot.bookSlug}`);
        }
        console.log(`     2. npx tsx scripts/render-book.ts --book "${slot.bookSlug}" --lang ${langArg} --format ${req.renderFormatArg} --resolution 1080p`);
        console.log(`     3. npx tsx scripts/manage-story-storage.ts push ${slot.bookSlug} --include-videos`);
      }
      continue;
    }

    try {
      if (compTheme) {
        console.log(`   🎞️ Rendering Marathon Compilation [--theme ${compTheme}] (${slot.lang.toUpperCase()})...`);
        execSync(
          `npx tsx scripts/render-compilation.ts --theme "${compTheme}" --lang "${slot.lang}" --format "${req.renderFormatArg}"`,
          { stdio: "inherit" }
        );
        console.log(`   ☁️ Uploading compilation buffer to Cloudflare R2...`);
        await pushCompilationBuffer(slot.bookSlug, slot.lang);
      } else {
        const localMotionSpec = path.join(process.cwd(), "stories", slot.bookSlug, "motion-spec.json");
        if (isMotion) {
          const hasLocalSpec = existsSync(localMotionSpec);
          const hasManifest = hasLocalSpec ? true : await hasStoryManifestInR2(slot.bookSlug);
          const hasDraftSpec =
            !hasLocalSpec && !hasManifest ? await hasDraftMotionSpecInR2(slot.bookSlug) : false;

          const action = decideMotionSpecAction({
            hasLocalSpec,
            hasR2Manifest: hasManifest,
            hasR2DraftSpec: hasDraftSpec,
            withinAutoHealWindow,
            forceAutoGenerate: forceAutoGenerateMotion,
          });

          if (action === "pull-story") {
            console.log(`   ⬇️ Pulling promoted story assets from Cloudflare R2...`);
            execSync(`npx tsx scripts/manage-story-storage.ts pull ${slot.bookSlug}`, { stdio: "inherit" });
          } else if (action === "pull-draft") {
            console.log(`   ⬇️ Pulling staged draft motion-spec.json from Cloudflare R2...`);
            await pullDraftMotionSpec(slot.bookSlug);
          } else if (action === "auto-generate") {
            console.log(`   🤖 [AUTO-HEAL] Generating validated Edu-Motion spec for [${slot.bookSlug}] (${slot.date})...`);
            const gen = await generateEduMotionSpec({
              bookSlug: slot.bookSlug,
              themeFallback: slot.theme,
            });
            console.log(`   ✔ Auto-generated motion-spec.json via [${gen.provider}] (${gen.sourcePagesExtracted} PDF pages extracted).`);
            await pushDraftMotionSpec(slot.bookSlug).catch((err: any) =>
              console.warn(`   ⚠️ Draft R2 backup warning: ${err.message}`)
            );
            autoGeneratedSpecs.push({ bookSlug: slot.bookSlug, date: slot.date, provider: gen.provider });
          } else if (action === "remind-gap") {
            console.warn(
              `   ⏳ [CREATIVE AI PREP WINDOW] Full-Motion [${slot.bookSlug}] (${slot.date}) has no manual spec yet. Will auto-generate at H+3 if still missing.`
            );
            creativeAiGaps.push({ bookSlug: slot.bookSlug, date: slot.date, theme: slot.theme });
            continue;
          }

          // Fallback if stories/<slug>/ existed in R2 without motion-spec.json
          if (!existsSync(localMotionSpec)) {
            if (await hasDraftMotionSpecInR2(slot.bookSlug)) {
              await pullDraftMotionSpec(slot.bookSlug);
            } else if (withinAutoHealWindow || forceAutoGenerateMotion) {
              console.log(`   🤖 [AUTO-HEAL] Story lacked motion-spec.json; generating now for [${slot.bookSlug}]...`);
              const gen = await generateEduMotionSpec({
                bookSlug: slot.bookSlug,
                themeFallback: slot.theme,
              });
              await pushDraftMotionSpec(slot.bookSlug).catch(() => {});
              autoGeneratedSpecs.push({ bookSlug: slot.bookSlug, date: slot.date, provider: gen.provider });
            } else {
              console.warn(`   ⏳ [CREATIVE AI BUFFER GAP] [${slot.bookSlug}] pulled without motion-spec.json for ${slot.date}.`);
              creativeAiGaps.push({ bookSlug: slot.bookSlug, date: slot.date, theme: slot.theme });
              continue;
            }
          }
        } else if (!existsSync(localMotionSpec)) {
          const hasManifest = await hasStoryManifestInR2(slot.bookSlug);
          if (!hasManifest) {
            console.log(`   📥 Story [${slot.bookSlug}] not yet in R2. Running auto-ingestion before pre-render...`);
            execSync(`npx tsx scripts/ingest-story.ts --book "${slot.bookSlug}"`, { stdio: "inherit" });
          }
          console.log(`   ⬇️ Pulling story assets from Cloudflare R2...`);
          execSync(`npx tsx scripts/manage-story-storage.ts pull ${slot.bookSlug}`, { stdio: "inherit" });
        }

        if (existsSync(localMotionSpec)) {
          console.log(`   🎨 Packaging deterministic Edu-Motion assets from motion-spec.json for [${slot.bookSlug}]...`);
          execSync(`npx tsx scripts/pack-edu-motion.ts --book "${slot.bookSlug}"`, { stdio: "inherit" });
        }

        // Render and push each language independently with a bounded timeout so marathon books cannot starve later slots
        const localStoryJsonPath = path.join(process.cwd(), "stories", slot.bookSlug, "story.json");
        let localManifest: any = null;
        if (existsSync(localStoryJsonPath)) {
          try {
            localManifest = JSON.parse(await fs.readFile(localStoryJsonPath, "utf-8"));
          } catch {}
        }

        const bufferedSlots: ScheduledSlot[] = [];
        for (const bSlot of batchedSlots) {
          const estDur = localManifest ? estimateStoryLangDurationSeconds(localManifest, bSlot.lang) : 0;
          if (!isMotion && !force && estDur > MAX_CI_AUTO_RENDER_DURATION_SECONDS) {
            const msg = `[MARATHON GUARD] ${slot.bookSlug} [${bSlot.lang.toUpperCase()}] is ${Math.round(estDur / 60)} min (>40 min CI cap) — skipped auto-render to avoid starving downstream slots (render locally or pass --force).`;
            console.warn(`   ⚠️ ${msg}`);
            failures.push({
              bookSlug: bSlot.bookSlug,
              lang: bSlot.lang,
              date: bSlot.date,
              error: msg,
            });
            continue;
          }

          console.log(`   🎬 Rendering Remotion videos (${req.renderFormatArg}) for [${bSlot.lang.toUpperCase()}]...`);
          try {
            const formats: StoryFormat[] = [];
            if (req.requireLandscape) formats.push("landscape");
            if (req.requireVertical) formats.push("vertical");
            if (!existsSync(localMotionSpec)) {
              const readiness = await inspectStoryReadinessInR2({
                bookSlug: slot.bookSlug, lang: bSlot.lang,
                requireLandscape: req.requireLandscape, requireVertical: req.requireVertical,
              });
              if (!readiness.hasManifest || !readiness.hasAssets) {
                const assetGaps = readiness.missingItems.filter((item) => !item.startsWith("rendered "));
                throw new Error(`Incomplete R2 package: ${assetGaps.join(", ")}. Repair and sync the source files; no automatic overwrite.`);
              }
            }
            assertStoryAssets(localManifest, path.dirname(localStoryJsonPath), bSlot.lang, formats);
            execSync(
              `npx tsx scripts/render-book.ts --book "${slot.bookSlug}" --lang "${bSlot.lang}" --format "${req.renderFormatArg}" --resolution 1080p`,
              { stdio: "inherit", timeout: SLOT_RENDER_TIMEOUT_MS }
            );
            console.log(`   ☁️ Uploading rendered MP4 video buffer (${bSlot.lang.toUpperCase()}) to Cloudflare R2...`);
            execSync(`npx tsx scripts/manage-story-storage.ts push ${slot.bookSlug} --include-videos`, {
              stdio: "inherit",
            });
            bufferedSlots.push(bSlot);
          } catch (langErr: any) {
            const langErrMsg = langErr?.message || String(langErr);
            console.error(`   ❌ Error rendering/pushing [${slot.bookSlug}] [${bSlot.lang.toUpperCase()}]:`, langErrMsg);
            failures.push({
              bookSlug: bSlot.bookSlug,
              lang: bSlot.lang,
              date: bSlot.date,
              error: langErrMsg,
            });
          }
        }

        for (const bSlot of bufferedSlots) {
          try {
            await db.markCalendarSlotBuffered(bSlot.bookSlug, bSlot.lang);
            await recordBufferedStory(bSlot.bookSlug);
            console.log(`   ✔ Marked calendar slot as buffered in Cloudflare D1 for [${bSlot.bookSlug}] [${bSlot.lang}]`);
          } catch (d1Err: any) {
            console.warn(`   ⚠️ D1 buffer flag update warning: ${d1Err.message}`);
          }
        }

        if (bufferedSlots.length > 0) {
          console.log(
            `   🎉 SUCCESS! Pre-render buffer complete for [${slot.bookSlug}] (${bufferedSlots.map((s) => s.lang.toUpperCase()).join("+")}) on ${slot.date}!`
          );
        }
        continue;
      }

      for (const bSlot of batchedSlots) {
        try {
          await db.markCalendarSlotBuffered(bSlot.bookSlug, bSlot.lang);
          await recordBufferedStory(bSlot.bookSlug);
          console.log(`   ✔ Marked calendar slot as buffered in Cloudflare D1 for [${bSlot.bookSlug}] [${bSlot.lang}]`);
        } catch (d1Err: any) {
          console.warn(`   ⚠️ D1 buffer flag update warning: ${d1Err.message}`);
        }
      }

      console.log(`   🎉 SUCCESS! Pre-render buffer complete for [${slot.bookSlug}] (${langLabel}) on ${slot.date}!`);
    } catch (err: any) {
      const errMsg = err?.message || String(err);
      console.error(`   ❌ Error buffering [${slot.bookSlug}]:`, errMsg);
      for (const bSlot of batchedSlots) {
        failures.push({
          bookSlug: bSlot.bookSlug,
          lang: bSlot.lang,
          date: bSlot.date,
          error: errMsg,
        });
      }
    }
  }

  console.log(`\n==================================================================`);
  console.log(`✨ Pre-Render Buffer Check Completed (${slotsToBuffer.length - failures.length - creativeAiGaps.length}/${slotsToBuffer.length} ready): ${motionDates[0]} to ${motionDates[motionDates.length - 1]}`);
  console.log(`==================================================================\n`);

  if (autoGeneratedSpecs.length > 0 && !dryRun) {
    const uniqueAuto = Array.from(
      new Map(autoGeneratedSpecs.map((a) => [`${a.date}::${a.bookSlug}`, a])).values()
    );
    const autoSummary = uniqueAuto
      .map((a) => `• <b>${a.date}</b>: <code>${a.bookSlug}</code> (via <i>${a.provider}</i>)`)
      .join("\n");
    const tgConfig = getTelegramConfig();
    if (tgConfig) {
      await sendTelegramMessage(
        tgConfig,
        `🤖 <b>Auto-Healed Edu-Motion Buffer</b>\n\nNo manual <code>motion-spec.json</code> was staged by H-3, so the buffer engine auto-generated, rendered, and buffered:\n${autoSummary}\n\n<i>You can still override anytime via <code>draft-push</code> + forced pre-render.</i>`
      ).catch(() => {});
    }
  }

  if (creativeAiGaps.length > 0) {
    const uniqueGaps = Array.from(
      new Map(creativeAiGaps.map((g) => [`${g.date}::${g.bookSlug}`, g])).values()
    );
    const gapSummary = uniqueGaps
      .map((g) => `• <b>${g.date}</b>: <code>${g.bookSlug}</code> — ${g.theme}`)
      .join("\n");
    console.warn(`⏳ Creative AI Buffer Action Needed (${uniqueGaps.length} upcoming Full-Motion spec(s)):\n${gapSummary}`);
    if (!dryRun) {
      const tgConfig = getTelegramConfig();
      if (tgConfig) {
        await sendTelegramMessage(
          tgConfig,
          `🎨 <b>Creative AI Full-Motion Authoring Window (H+4..H+7)</b>\n\nUpload a custom <code>motion-spec.json</code> to R2 <code>drafts/edu-motion/&lt;slug&gt;/</code> if desired (otherwise auto-generated at H-3):\n${gapSummary}`
        ).catch(() => {});
      }
    }
  }

  if (failures.length > 0) {
    try {
      await notifyTelegramFailure({
        bookSlug: failures.map((f) => f.bookSlug).join(", "),
        platform: "Pre-Render Buffer Engine",
        error: failures.map((f) => `[${f.date} ${f.bookSlug} (${f.lang})]: ${f.error}`).join("\n"),
        dryRun,
      });
    } catch {}
    process.exitCode = 1;
  }
}

if (process.argv[1]?.includes("buffer-prerender")) {
  main()
    .then(() => process.exit(process.exitCode || 0))
    .catch((err) => {
      console.error("❌ Fatal error in buffer-prerender:", err);
      process.exit(1);
    });
}
