import assert from "assert";
import {
  buildEngagementComment,
  buildFocusedSocialHashtags,
  generateSeoMetadata,
} from "./lib/seo-formatter";
import { buildCaption } from "./upload-meta";
import {
  computeEngagementCueWindows,
  resolveEngagementCtaCopy,
} from "../src/remotion/components/EngagementOverlay";
import { resolveSceneCameraMotion } from "../src/remotion/components/StoryScene";

function runTests() {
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

  console.log("✅ All 8 Growth Optimization & Remotion 2.0 tests passed!");
}

runTests();
