import assert from "assert";
import fs from "fs/promises";
import os from "os";
import path from "path";
import {
  buildLongFormChapters,
  LONG_FORM_MIN_DURATION_SEC,
  solveDurationBudget,
  solveLongFormBudget,
  splitIntoSentences,
} from "../src/motion/compile-edu-motion";
import { buildHostCircularBadgeSvg } from "../src/motion/character-registry";
import { validateStoryMotionSpec } from "../src/motion/edu-motion-spec";
import { generateEduMotionSpec, pickVisualThemeForBook } from "../src/motion/generate-edu-motion-spec";
import { buildOverlayScenesHtml } from "../src/motion/overlay-scenes";
import { decideMotionSpecAction } from "./buffer-prerender";
import { evaluateRenderedMp4Probe } from "./verify-edu-motion-renders";

async function runTests() {
  // 1. Sentence splitter preserves child-friendly pauses and decimal numbers
  const s1 = splitIntoSentences("Lihat karang ini! Beratnya 45.5 kilogram. Keren sekali, bukan?");
  assert.deepStrictEqual(s1, [
    "Lihat karang ini!",
    "Beratnya 45.5 kilogram.",
    "Keren sekali, bukan?",
  ]);

  // 2. Duration guardrail keeps natural timing intact when already under ceiling
  const naturalPlan = solveDurationBudget(
    0.3,
    [
      { speechDurSec: 5.0, pauseAfterSec: 0.65, minPauseAfterSec: 0.34 },
      { speechDurSec: 6.0, pauseAfterSec: 0.72, minPauseAfterSec: 0.42 },
    ],
    88.0
  );
  assert.strictEqual(naturalPlan.speechTempo, 1.0);
  assert.strictEqual(naturalPlan.fittedTotalSec, 12.67);

  // 3. Soft pause squeeze absorbs mild overshoot without speeding up narrator speech
  const longPauses = Array.from({ length: 16 }, () => ({
    speechDurSec: 4.9,
    pauseAfterSec: 0.9,
    minPauseAfterSec: 0.35,
  }));
  const squeezedPlan = solveDurationBudget(0.3, longPauses, 88.0);
  assert.strictEqual(squeezedPlan.speechTempo, 1.0);
  assert(squeezedPlan.fittedTotalSec <= 88.0, `Expected <= 88s, got ${squeezedPlan.fittedTotalSec}`);

  // 4. Hard budget engages mild atempo only when speech alone exceeds limit
  const denseSpeech = Array.from({ length: 16 }, () => ({
    speechDurSec: 5.5,
    pauseAfterSec: 0.65,
    minPauseAfterSec: 0.35,
  }));
  const tempoPlan = solveDurationBudget(0.3, denseSpeech, 88.0);
  assert(tempoPlan.speechTempo > 1.0 && tempoPlan.speechTempo <= 1.28);
  assert(tempoPlan.fittedTotalSec <= 88.0, `Expected <= 88s, got ${tempoPlan.fittedTotalSec}`);

  // 5. All swappable character rigs expose exact standardized DOM hooks
  const requiredIds = [
    "host-head-rig",
    "host-eyes-open",
    "host-eyes-blink",
    "host-mouth-idle",
    "host-mouth-talk",
    "host-mouth-shock",
    "host-pose-wave",
    "host-pose-point",
    "host-pose-shock",
    "host-pose-eureka",
  ];
  for (const cid of ["zayn", "luna", "bimo"] as const) {
    const svg = buildHostCircularBadgeSvg({ uid: `test-${cid}`, characterId: cid });
    for (const id of requiredIds) {
      assert(svg.includes(`id="${id}"`), `Character "${cid}" missing required hook #${id}`);
    }
  }

  // 6. Validate deterministic inline fixture spec (works in clean CI without gitignored stories/*)
  const fixtureSpec = validateStoryMotionSpec({
    schemaVersion: 1,
    book: {
      slug: "ci-fixture-story",
      title: "Petualangan Air Bersih",
      originalTitle: "Clean Water Adventure",
      author: "Penulis Uji",
    },
    narrator: { characterId: "luna" },
    backdrop: { preset: "sunny-meadow", portraitBg: "#021024", landscapeBg: "#021024" },
    actors: [{ id: "pakasam-rig", prefab: "pakasam-crock", x: 500, y: 620 }],
    chapters: [
      { id: "intro", section: "cover", pose: "wave", text: { id: "Halo.", en: "Hello." } },
      { id: "ch1", section: "story", pose: "point", text: { id: "Isi cerita.", en: "Story beat." } },
      { id: "moral", section: "moral", pose: "eureka", text: { id: "Pesan baik.", en: "Good lesson." } },
      { id: "outro", section: "outro", pose: "wave", text: { id: "Sampai jumpa.", en: "See you." } },
    ],
    moral: { headlineId: "Jaga Air", spokenId: "Hemat air!", headlineEn: "Save Water", spokenEn: "Save water!" },
  });
  assert.strictEqual(fixtureSpec.narrator.characterId, "luna");

  // Also validate any local stories/*/motion-spec.json present outside Git (.gitignore)
  for (const slug of ["edu-budi-papang-teripang", "edu-budi-fermentasi-nusantara"]) {
    const specFile = path.resolve("stories", slug, "motion-spec.json");
    try {
      const specRaw = JSON.parse(await fs.readFile(specFile, "utf-8"));
      const spec = validateStoryMotionSpec(specRaw);
      assert(spec.chapters.some((c) => c.section === "cover"));
      assert(spec.chapters.some((c) => c.section === "moral"));
      assert(spec.chapters.some((c) => c.section === "outro"));
      if (slug === "edu-budi-fermentasi-nusantara") {
        const textAll = spec.chapters.map((c) => `${c.text.id} ${c.text.en}`).join(" ").toLowerCase();
        for (const food of ["tempe", "dadih", "mandai", "pakasam"]) {
          assert(textAll.includes(food), `Fermentasi narration missing food: ${food}`);
        }
        assert(spec.actors.some((a) => a.id === "pakasam-rig" && a.prefab === "pakasam-crock"));
      }
    } catch (err: any) {
      if (err?.code !== "ENOENT") throw err;
    }
  }

  // 7. Overlay uses clean KEMENDIKDASMEN branding without BUDI prefix
  const overlayHtml = buildOverlayScenesHtml({
    lang: "id",
    book: { slug: "test", title: "Cerita Uji", originalTitle: "Test Story", author: "Penulis" },
    moral: { headlineId: "Pesan", spokenId: "Isi", headlineEn: "Moral", spokenEn: "Body" },
  });
  assert(overlayHtml.includes("KEMENDIKDASMEN •"));
  assert(!/\bBUDI\b/i.test(overlayHtml), "Overlay HTML should not expose BUDI prefix");

  // 8. Long-form 16:9 monetization target (>= 485s = 8m05s) and chapter expansion
  assert(LONG_FORM_MIN_DURATION_SEC >= 480, "Long-form minimum must clear 8-minute YouTube mid-roll & 3-minute Facebook threshold");
  const expanded = buildLongFormChapters(fixtureSpec);
  assert(expanded.length > fixtureSpec.chapters.length, "Long-form chapter expansion must add welcome/moral/recap beats");
  assert(expanded.some((c) => c.id === "intro_welcome"), "Expected extended cover welcome beat");
  assert(expanded.some((c) => c.id === "moral_practice"), "Expected extended moral reflection beat");
  assert(expanded.some((c) => c.id === "story_recap"), "Expected story recap beat before outro");

  const longPlan = solveLongFormBudget(
    0.3,
    Array.from({ length: 12 }, () => ({ speechDurSec: 18.0, pauseAfterSec: 1.2, minPauseAfterSec: 0.6 })),
    LONG_FORM_MIN_DURATION_SEC
  );
  assert.strictEqual(longPlan.speechTempo, 1.0, "Long-form budget must preserve natural speech tempo");
  assert(
    longPlan.fittedTotalSec >= LONG_FORM_MIN_DURATION_SEC,
    `Expected long-form duration >= ${LONG_FORM_MIN_DURATION_SEC}s, got ${longPlan.fittedTotalSec}s`
  );

  // 9. Buffer pre-render Full-Motion resolution precedence & H+3 auto-heal boundary
  assert.strictEqual(
    decideMotionSpecAction({
      hasLocalSpec: true,
      hasR2Manifest: false,
      hasR2DraftSpec: false,
      withinAutoHealWindow: false,
    }),
    "use-local"
  );
  assert.strictEqual(
    decideMotionSpecAction({
      hasLocalSpec: false,
      hasR2Manifest: true,
      hasR2DraftSpec: true,
      withinAutoHealWindow: true,
    }),
    "pull-story"
  );
  assert.strictEqual(
    decideMotionSpecAction({
      hasLocalSpec: false,
      hasR2Manifest: false,
      hasR2DraftSpec: true,
      withinAutoHealWindow: false,
    }),
    "pull-draft"
  );
  assert.strictEqual(
    decideMotionSpecAction({
      hasLocalSpec: false,
      hasR2Manifest: false,
      hasR2DraftSpec: false,
      withinAutoHealWindow: false,
    }),
    "remind-gap"
  );
  assert.strictEqual(
    decideMotionSpecAction({
      hasLocalSpec: false,
      hasR2Manifest: false,
      hasR2DraftSpec: false,
      withinAutoHealWindow: true,
    }),
    "auto-generate"
  );
  assert.strictEqual(
    decideMotionSpecAction({
      hasLocalSpec: false,
      hasR2Manifest: false,
      hasR2DraftSpec: false,
      withinAutoHealWindow: false,
      forceAutoGenerate: true,
    }),
    "auto-generate"
  );

  // 10. Automated Edu-Motion spec generator handles upcoming BUDI books cleanly
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "edu-motion-gen-test-"));
  try {
    const cases: Array<{ slug: string; expectedTheme: string }> = [
      { slug: "edu-budi-petualang-antariksa", expectedTheme: "cosmos" },
      { slug: "edu-budi-keajaiban-di-langit", expectedTheme: "cosmos" },
      { slug: "edu-budi-petualangan-di-gedung-aneh", expectedTheme: "science" },
      { slug: "edu-budi-dengar-laut-mengalun", expectedTheme: "ocean" },
    ];
    for (const tc of cases) {
      const outPath = path.join(tmpDir, tc.slug, "motion-spec.json");
      const gen = await generateEduMotionSpec({
        bookSlug: tc.slug,
        outputPath: outPath,
        skipPdf: true,
        skipLlm: true,
      });
      assert.strictEqual(gen.reusedExisting, false);
      assert.strictEqual(gen.spec.book.slug, tc.slug);
      assert(gen.spec.book.coverUrl?.startsWith("http"), `${tc.slug} should resolve official BUDI coverUrl`);
      const actorIds = new Set(gen.spec.actors.map((a) => `#${a.id}`));
      for (const ch of gen.spec.chapters) {
        for (const act of ch.actions || []) {
          const targets = Array.isArray(act.target) ? act.target : [act.target];
          for (const t of targets) {
            assert(actorIds.has(t), `${tc.slug} action targets missing actor ${t}`);
          }
        }
      }
      const theme = pickVisualThemeForBook({
        slug: gen.spec.book.budiSlug || tc.slug,
        title: gen.spec.book.title,
        author: gen.spec.book.author,
        theme: gen.spec.book.theme,
      });
      assert.strictEqual(theme.kind, tc.expectedTheme);

      // Second call without --force must reuse the existing spec (manual override protection)
      const reused = await generateEduMotionSpec({
        bookSlug: tc.slug,
        outputPath: outPath,
        skipPdf: true,
        skipLlm: true,
      });
      assert.strictEqual(reused.reusedExisting, true);
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  // 11. Orientation-aware MP4 verification gate (9:16 <= 88s, 16:9 >= 485s)
  assert.strictEqual(
    evaluateRenderedMp4Probe({
      width: 1080,
      height: 1920,
      videoCodec: "h264",
      audioCodec: "aac",
      durationSec: 74.66,
    }).pass,
    true
  );
  assert.strictEqual(
    evaluateRenderedMp4Probe({
      width: 1080,
      height: 1920,
      videoCodec: "h264",
      audioCodec: "aac",
      durationSec: 91.2,
    }).pass,
    false
  );
  assert.strictEqual(
    evaluateRenderedMp4Probe({
      width: 1920,
      height: 1080,
      videoCodec: "h264",
      audioCodec: "aac",
      durationSec: 485.51,
    }).pass,
    true
  );
  assert.strictEqual(
    evaluateRenderedMp4Probe({
      width: 1920,
      height: 1080,
      videoCodec: "h264",
      audioCodec: "aac",
      durationSec: 75.0,
    }).pass,
    false
  );

  console.log("✅ All 11 Universal Edu-Motion & Self-Healing unit checks passed!");
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Unit test failure:", err);
    process.exit(1);
  });
