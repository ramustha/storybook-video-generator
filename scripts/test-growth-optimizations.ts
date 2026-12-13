import assert from "assert";
import {
  buildEngagementComment,
  buildFocusedSocialHashtags,
  formatChapterTimestamp,
  generateSeoMetadata,
  generateStoryChapters,
  matchesExpectedUploadLanguage,
  matchesExpectedYoutubeFormat,
  normalizeHookForTitle,
  resolveStoryDisplayTitle,
  sanitizeYoutubeDescription,
} from "./lib/seo-formatter";
import {
  buildVerticalTeaserStory,
  isEligibleForYoutubeShorts,
  MAX_TEASER_COVER_SECONDS,
} from "./lib/vertical-teaser";
import {
  DAILY_CALENDAR_MONTH_1,
  isCompilationSlot,
  WEEKLY_BEDTIME_MARATHONS_2026,
} from "./content-calendar";
import {
  estimateStoryLangDurationSeconds,
  MAX_CI_AUTO_RENDER_DURATION_SECONDS,
} from "./buffer-prerender";
import { buildCaption, shouldUseR2ForFacebookUpload } from "./upload-meta";
import {
  computeEngagementCueWindows,
  resolveEngagementCtaCopy,
} from "../src/remotion/components/EngagementOverlay";
import { resolveSceneCameraMotion } from "../src/remotion/components/StoryScene";
import {
  isTransientThreadsError,
  publishThreadsContainer,
} from "./publish-threads";

async function runTests() {
  // 1. Hook-first CTR titles place story title at the front (not buried after generic prefix)
  const ytLandId = generateSeoMetadata({
    bookSlug: "dudung-suka-balap-karung",
    title: "Dudung Suka Balap Karung",
    originalTitle: "Dudung's Sack Race Dash",
    hook: "Trik Rahasia Menang Lomba!",
    lang: "id",
    format: "landscape",
    publisher: "Kemendikdasmen RI",
  });
  assert(ytLandId.title.startsWith("Dudung Suka Balap Karung!"), `Expected title-first ID title, got: ${ytLandId.title}`);
  assert(ytLandId.title.includes("Trik Rahasia Menang Lomba!"), "Expected hook inside title");
  assert(ytLandId.title.length <= 95, `Title exceeded 95 chars: ${ytLandId.title.length}`);
  assert(ytLandId.description.includes("Kemendikdasmen RI"), "Expected dynamic publisher attribution");
  assert(!ytLandId.description.includes("Pratham Books"), "Should not hardcode Pratham Books for BUDI publisher");

  // 2. Shorts description injects paired 16:9 Full Episode URL and Playlist URL above the fold
  const ytShortEn = generateSeoMetadata({
    bookSlug: "dengarkan-tubuhku",
    title: "Mendengarkan Tubuhku",
    originalTitle: "Listen to My Body",
    hook: "Can You Hear Your Heartbeat?",
    lang: "en",
    format: "vertical",
    fullEpisodeUrl: "https://youtu.be/abc12345678",
    playlistUrl: "https://www.youtube.com/playlist?list=PLtest123",
  });
  assert(ytShortEn.title.startsWith("Listen to My Body!"), `Expected title-first EN Short, got: ${ytShortEn.title}`);
  assert(ytShortEn.title.includes("#Shorts"), "Short title must keep #Shorts tag");
  const topFourLines = ytShortEn.description.split("\n").slice(0, 5).join("\n");
  assert(topFourLines.includes("https://youtu.be/abc12345678"), "Shorts description must include 16:9 full episode URL above the fold");
  assert(topFourLines.includes("PLtest123"), "Shorts description must include playlist URL above the fold");

  // 3. YouTube engagement comment includes story question + funnel links + Subscribe CTA
  const ytComment = buildEngagementComment({
    title: "Listen to My Body",
    lang: "en",
    platform: "youtube",
    format: "vertical",
    moralHeadline: "Care for your body every day!",
    fullEpisodeUrl: "https://youtu.be/abc12345678",
    playlistUrl: "https://www.youtube.com/playlist?list=PLtest123",
  });
  assert(ytComment.includes("?"), "YouTube first comment must ask an engagement question");
  assert(ytComment.includes("https://youtu.be/abc12345678"), "YouTube Shorts comment must link to 16:9 episode");
  assert(ytComment.includes("sub_confirmation=1"), "YouTube comment must include subscribe link");

  // 4. Facebook engagement comment stays native (zero off-platform YouTube links that trigger reach suppression)
  const fbCommentId = buildEngagementComment({
    title: "Mendengarkan Tubuhku",
    lang: "id",
    platform: "facebook",
    moralHeadline: "Kenali dan jaga tubuh kita!",
  });
  assert(fbCommentId.includes("?"), "Facebook comment must include parent/kid question");
  assert(fbCommentId.includes("FOLLOW"), "Facebook comment must include Follow Page CTA");
  assert(!/youtu\.be|youtube\.com/i.test(fbCommentId), "Facebook comment must NOT contain off-platform YouTube URLs");

  // 5. Instagram comment & caption stay focused (6 niche tags, no generic #Reels spam, CTA above fold)
  const igCommentEn = buildEngagementComment({
    title: "Listen to My Body",
    lang: "en",
    platform: "instagram",
  });
  assert(igCommentEn.includes("?") && igCommentEn.includes("Save"), "Instagram comment must include question + Save CTA");

  const igTags = buildFocusedSocialHashtags("id", "instagram", "vertical").split(/\s+/);
  assert.strictEqual(igTags.length, 6, `Expected 6 focused IG hashtags, got ${igTags.length}`);
  assert(!igTags.includes("#Reels") && !igTags.includes("#InstagramReels"), "Should avoid generic #Reels tag spam");

  const igCaption = buildCaption(
    {
      title: "Mendengarkan Tubuhku",
      thumbnailConfig: { id: { hook: "Kenapa Perut Bisa Bunyi?" } },
      moral: { headlineId: "Jaga kesehatan tubuh sejak dini!" },
    },
    "id",
    "vertical",
    "instagram"
  );
  assert(igCaption.startsWith("Mendengarkan Tubuhku! Kenapa Perut Bisa Bunyi?"), "Caption must lead with story title + hook");
  assert(igCaption.indexOf("SIMPAN") < igCaption.indexOf("#DongengAnak"), "Save/Follow CTA must appear above hashtags");

  // 6. In-video engagement overlay timing: vertical gets 3s hook + mid CTA + moral CTA, landscape omits hook
  const fps = 30;
  const vertPlan = computeEngagementCueWindows({
    totalFrames: 75 * fps,
    fps,
    coverEndFrame: 6 * fps,
    moralStartFrame: 58 * fps,
    outroStartFrame: 67 * fps,
    isVertical: true,
    hasHookText: true,
  });
  assert(vertPlan.hookBanner !== null, "Vertical Short with hook must schedule 3s hook banner");
  assert(vertPlan.hookBanner.startFrame + vertPlan.hookBanner.durationFrames <= 6 * fps, "Hook banner must end before cover ends");
  assert(vertPlan.midCta !== null, "Mid-story Like & Subscribe pill must be scheduled");
  assert(vertPlan.midCta.startFrame >= 6 * fps && vertPlan.midCta.startFrame + vertPlan.midCta.durationFrames <= 67 * fps);
  assert(vertPlan.moralCta !== null, "Moral Like & Subscribe pill must be scheduled when non-overlapping");

  const landPlan = computeEngagementCueWindows({
    totalFrames: 485 * fps,
    fps,
    coverEndFrame: 8 * fps,
    moralStartFrame: 440 * fps,
    outroStartFrame: 472 * fps,
    isVertical: false,
    hasHookText: true,
  });
  assert.strictEqual(landPlan.hookBanner, null, "Landscape 16:9 should not show vertical Shorts hook banner");
  assert(landPlan.midCta !== null && landPlan.moralCta !== null, "Landscape 16:9 must schedule mid & moral CTAs");

  // 7. Engagement CTA copy handles BCP-47 language tags (e.g. "en-US" from render-book.ts)
  const enUsCopy = resolveEngagementCtaCopy("en-US");
  assert(enUsCopy.subtitle.includes("New stories daily"), `Expected English CTA subtitle for en-US, got: ${enUsCopy.subtitle}`);
  const idCopy = resolveEngagementCtaCopy("id-ID");
  assert(idCopy.subtitle.includes("Dongeng baru tiap hari"), `Expected Indonesian CTA subtitle for id-ID, got: ${idCopy.subtitle}`);

  // 8. Remotion 2.0 camera choreography cycles alternating motions and honors explicit overrides
  assert.deepStrictEqual(
    [1, 2, 3, 4, 5, 6].map((idx) => resolveSceneCameraMotion(idx, "slow_zoom_in")),
    ["zoom_in", "pan_right", "zoom_out", "pan_left", "diagonal_drift", "zoom_in"]
  );
  assert.strictEqual(resolveSceneCameraMotion(2, "tilt_up"), "tilt_up", "Explicit non-default motion must be preserved");

  // 9. Threads transient error detection & retry recovery for Code 24 propagation races
  assert.strictEqual(isTransientThreadsError({ code: 24, message: "The requested resource does not exist" }), true);
  assert.strictEqual(isTransientThreadsError({ code: 2, message: "Service temporarily unavailable" }), true);
  assert.strictEqual(isTransientThreadsError({ code: 190, message: "Invalid OAuth access token" }), false);

  let code24Attempts = 0;
  const recoveredId = await publishThreadsContainer("u1", "c1", "tok", {
    settleDelayMs: 0,
    retryDelaysMs: [1, 1, 1],
    fetchImpl: (async () => {
      code24Attempts++;
      if (code24Attempts < 3) {
        return {
          json: async () => ({ error: { code: 24, message: "The requested resource does not exist" } }),
        } as Response;
      }
      return { json: async () => ({ id: "th_post_ok" }) } as Response;
    }) as typeof fetch,
  });
  assert.strictEqual(recoveredId, "th_post_ok", "Threads publish must recover after transient Code 24");
  assert.strictEqual(code24Attempts, 3, "Expected exactly 3 attempts before recovery");

  let permAttempts = 0;
  let permThrew = false;
  try {
    await publishThreadsContainer("u1", "c1", "tok", {
      settleDelayMs: 0,
      retryDelaysMs: [1, 1],
      fetchImpl: (async () => {
        permAttempts++;
        return { json: async () => ({ error: { code: 190, message: "Invalid OAuth access token" } }) } as Response;
      }) as typeof fetch,
    });
  } catch {
    permThrew = true;
  }
  assert.strictEqual(permThrew, true, "Permanent Threads error must throw");
  assert.strictEqual(permAttempts, 1, "Permanent Threads error must not retry");

  // 10. Language- & format-aware dedup prevents morning EN BUDI uploads from blocking evening ID broadcasts
  assert.strictEqual(
    matchesExpectedUploadLanguage("Gerubak Takung! 🌙 Animated Bedtime Story for Kids", "id"),
    false,
    "English morning YouTube title must NOT false-positive match evening Indonesian upload"
  );
  assert.strictEqual(
    matchesExpectedUploadLanguage(
      "Kue Lapis Harimau! Tiger's sweet secret is out! SAVE this story #KidsBedtimeStories",
      "id"
    ),
    false,
    "English Instagram/Facebook caption must NOT false-positive match evening Indonesian upload"
  );
  assert.strictEqual(
    matchesExpectedUploadLanguage("Gerubak Takung! 🌙 Dongeng Anak Sebelum Tidur Bergambar", "id"),
    true,
    "Indonesian title must match Indonesian dedup check"
  );
  assert.strictEqual(
    matchesExpectedUploadLanguage("Gerubak Takung! 🌙 Dongeng Anak Sebelum Tidur Bergambar", "en"),
    false,
    "Indonesian title must NOT false-positive match English upload"
  );
  assert.strictEqual(
    matchesExpectedYoutubeFormat("Gerubak Takung! 📖✨ Bedtime Story #Shorts #KidsStories", "landscape"),
    false,
    "Shorts title must NOT match landscape dedup check"
  );
  assert.strictEqual(
    matchesExpectedYoutubeFormat("Gerubak Takung! 📖✨ Bedtime Story #Shorts #KidsStories", "vertical"),
    true
  );

  // 11. Hook normalization preserves 29-48 char hooks and word-trims longer hooks cleanly
  assert.strictEqual(
    normalizeHookForTitle("The most exciting palm-frond cart race!", "Gerubak Takung", 42),
    "The most exciting palm-frond cart race!"
  );
  const trimmedHook = normalizeHookForTitle(
    "HOW DO YOU HELP A SICK FRIEND FROM A SAFE DISTANCE?!",
    "Jangan Dekat-dekat",
    42
  );
  assert(trimmedHook.endsWith("…") && trimmedHook.length <= 43, `Expected clean word-trimmed hook, got: ${trimmedHook}`);

  // 12. Auto ~60s vertical Cliffhanger Teaser cut for >165s books + <=178s YouTube Shorts gate
  const shortBook = {
    title: "Buku Pendek",
    scenes: [
      { sceneId: "cover", type: "cover", durationSeconds: 8 },
      { sceneId: "scene_01", type: "story", durationSeconds: 50 },
      { sceneId: "scene_02", type: "story", durationSeconds: 50 },
      { sceneId: "outro", type: "outro", durationSeconds: 10 },
    ],
  };
  const shortRes = buildVerticalTeaserStory(shortBook, "id");
  assert.strictEqual(shortRes.isTeaser, false, "118s book must remain full-length vertical");

  const longBudiBook = {
    title: "Aku Ingin Sekolah",
    scenes: [
      { sceneId: "cover", type: "cover", durationSeconds: 8 },
      ...Array.from({ length: 12 }, (_, i) => ({
        sceneId: `scene_${i + 1}`,
        type: "story",
        durationSeconds: 28,
      })),
      { sceneId: "moral", type: "moral", durationSeconds: 14 },
      { sceneId: "outro", type: "outro", durationSeconds: 9 },
    ],
  };
  const teaserRes = buildVerticalTeaserStory(longBudiBook, "id");
  assert.strictEqual(teaserRes.isTeaser, true, "367s BUDI book must produce a vertical teaser");
  assert(
    teaserRes.durationSeconds >= 45 && teaserRes.durationSeconds <= 78,
    `Expected 45-78s teaser, got ${teaserRes.durationSeconds}s`
  );
  assert.strictEqual(isEligibleForYoutubeShorts(teaserRes.durationSeconds), true);
  assert.strictEqual(isEligibleForYoutubeShorts(190), false, "190s vertical file must be rejected from Shorts");

  const megaChapterBook = {
    title: "Anak Getuk",
    scenes: [
      { sceneId: "cover", type: "cover", durationSeconds: 8.5 },
      ...Array.from({ length: 66 }, (_, i) => ({
        sceneId: `scene_${i + 1}`,
        type: "story",
        durationSeconds: 80,
        audio: { id: { durationSeconds: 80 }, en: { durationSeconds: 22 } },
      })),
      { sceneId: "outro", type: "outro", durationSeconds: 9.8 },
    ],
  };
  const megaTeaser = buildVerticalTeaserStory(megaChapterBook, "id");
  assert.strictEqual(megaTeaser.isTeaser, true);
  assert(
    megaTeaser.durationSeconds <= 75,
    `Expected mega chapter book teaser <=75s, got ${megaTeaser.durationSeconds}s`
  );

  // 13. Marathon duration guard flags 88.5-min ID book while allowing 25-min EN edition
  const idDur = estimateStoryLangDurationSeconds(megaChapterBook, "id");
  const enDur = estimateStoryLangDurationSeconds(megaChapterBook, "en");
  assert(idDur > MAX_CI_AUTO_RENDER_DURATION_SECONDS, `Expected ID marathon >2400s, got ${idDur}`);
  assert(enDur < MAX_CI_AUTO_RENDER_DURATION_SECONDS, `Expected EN edition <2400s, got ${enDur}`);

  // 14. Large-book YouTube description sanitizer (<=4800 chars, no <>), H:MM:SS chapters, and FB >40MB R2 routing
  assert.strictEqual(formatChapterTimestamp(5200), "1:26:40", "Over-1-hour timestamps must use H:MM:SS");
  const megaChapters = generateStoryChapters(megaChapterBook.scenes as any, "id");
  assert(megaChapters.split("\n").length <= 22, `69-scene chapter book must sample chapters cleanly, got ${megaChapters.split("\n").length}`);
  assert(megaChapters.includes("1:2"), "Long chapter book timestamps must reach H:MM:SS format");
  const overshotDesc = sanitizeYoutubeDescription(`${"A <tag> line\n".repeat(600)}`, 4800);
  assert(overshotDesc.length <= 4800, `Sanitized YouTube description exceeded 4800 chars: ${overshotDesc.length}`);
  assert(!/[<>]/.test(overshotDesc), "Sanitized YouTube description must strip < and >");
  assert.strictEqual(shouldUseR2ForFacebookUpload(20 * 1024 * 1024), false, "20 MB FB upload can use direct multipart");
  assert.strictEqual(shouldUseR2ForFacebookUpload(151 * 1024 * 1024), true, "151 MB FB upload must route via R2 file_url");
  assert.strictEqual(shouldUseR2ForFacebookUpload(487 * 1024 * 1024), true, "487 MB FB upload must route via R2 file_url");

  // 15. Growth Pack: English bedtimeTitle resolution, 2.5s teaser hook cover, and weekly Bedtime Marathons
  assert.strictEqual(
    resolveStoryDisplayTitle(
      { title: "Celengan Ruru", originalTitle: "Celengan Ruru", thumbnailConfig: { en: { bedtimeTitle: "Ruru's Piggy Bank" } } },
      "en"
    ),
    "Ruru's Piggy Bank",
    "EN BUDI books with untranslated originalTitle must resolve to thumbnailConfig.en.bedtimeTitle"
  );
  assert.strictEqual(
    resolveStoryDisplayTitle(
      { title: "Keajaiban di Langit", originalTitle: "Rainy Day Wonders" },
      "en"
    ),
    "Rainy Day Wonders",
    "Distinct English originalTitle must be preserved"
  );
  assert.strictEqual(
    resolveStoryDisplayTitle(
      { title: "Celengan Ruru", originalTitle: "Celengan Ruru", thumbnailConfig: { en: { bedtimeTitle: "Ruru's Piggy Bank" } } },
      "id"
    ),
    "Celengan Ruru",
    "ID title must always stay Indonesian"
  );
  assert(
    teaserRes.book.scenes[0].durationSeconds <= MAX_TEASER_COVER_SECONDS,
    `9:16 teaser cover must be <=${MAX_TEASER_COVER_SECONDS}s for 0-3s hook retention, got ${teaserRes.book.scenes[0].durationSeconds}s`
  );
  assert(WEEKLY_BEDTIME_MARATHONS_2026.length >= 6, "Expected 6 scheduled weekly Bedtime Marathons");
  assert(
    WEEKLY_BEDTIME_MARATHONS_2026.every((m) => isCompilationSlot(m) && DAILY_CALENDAR_MONTH_1.includes(m)),
    "All weekly marathons must be registered in DAILY_CALENDAR_MONTH_1 and recognized by isCompilationSlot"
  );

  console.log("✅ All 15 Growth, Remotion 2.0, Threads & Viewer-Growth Pack tests passed!");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
