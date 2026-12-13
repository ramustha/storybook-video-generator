export const MAX_FULL_VERTICAL_SECONDS = 165;
export const MAX_YOUTUBE_SHORTS_SECONDS = 178;
export const MAX_TEASER_COVER_SECONDS = 2.5;
export const TARGET_TEASER_BODY_SECONDS = 52;
export const MAX_SINGLE_TEASER_SCENE_SECONDS = 42;

export interface VerticalTeaserResult {
  book: any;
  isTeaser: boolean;
  durationSeconds: number;
  originalDurationSeconds: number;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function computeStoryDurationSeconds(scenes: any[] | undefined): number {
  if (!Array.isArray(scenes)) return 0;
  return scenes.reduce((sum, s) => sum + Number(s?.durationSeconds || 5), 0);
}

export function isEligibleForYoutubeShorts(verticalDurationSeconds: number): boolean {
  return (
    Number.isFinite(verticalDurationSeconds) &&
    verticalDurationSeconds > 0 &&
    verticalDurationSeconds <= MAX_YOUTUBE_SHORTS_SECONDS
  );
}

export function buildVerticalTeaserStory(
  storyData: any,
  lang: "id" | "en",
  maxFullVerticalSeconds: number = MAX_FULL_VERTICAL_SECONDS
): VerticalTeaserResult {
  const scenes: any[] = Array.isArray(storyData?.scenes) ? storyData.scenes : [];
  const originalDuration = computeStoryDurationSeconds(scenes);

  if (originalDuration <= maxFullVerticalSeconds || scenes.length <= 2) {
    return {
      book: storyData,
      isTeaser: false,
      durationSeconds: round1(originalDuration),
      originalDurationSeconds: round1(originalDuration),
    };
  }

  const coverScene = scenes.find((s) => s.type === "cover" || s.sceneId === "cover");
  const outroScene = scenes.find((s) => s.type === "outro" || s.sceneId === "outro");
  const storyScenes = scenes.filter(
    (s) => s !== coverScene && s !== outroScene && s.type !== "moral" && s.sceneId !== "moral"
  );

  const selected: any[] = [];
  let elapsed = 0;

  if (coverScene) {
    const coverClone = JSON.parse(JSON.stringify(coverScene));
    // Keep 9:16 teaser cover crisp (<=2.5s) so viewers hit Scene 1 action inside the 0-3s retention window
    coverClone.durationSeconds = Math.min(Number(coverClone.durationSeconds || MAX_TEASER_COVER_SECONDS), MAX_TEASER_COVER_SECONDS);
    selected.push(coverClone);
    elapsed += coverClone.durationSeconds;
  }

  const outroReserve = outroScene ? Math.min(Number(outroScene.durationSeconds || 8), 12) : 0;

  for (const scene of storyScenes) {
    const rawDur = Number(scene.durationSeconds || 6);
    const storySceneCount = selected.filter((s) => s.type !== "cover" && s.sceneId !== "cover").length;
    if (storySceneCount > 0 && elapsed + rawDur + outroReserve > 72) {
      break;
    }
    const clone = JSON.parse(JSON.stringify(scene));
    if (storySceneCount === 0 && elapsed + rawDur + outroReserve > 74) {
      clone.durationSeconds = Math.min(rawDur, MAX_SINGLE_TEASER_SCENE_SECONDS);
    }
    selected.push(clone);
    elapsed += Number(clone.durationSeconds || 6);
    if (elapsed >= TARGET_TEASER_BODY_SECONDS) {
      break;
    }
  }

  if (outroScene) {
    const outroClone = JSON.parse(JSON.stringify(outroScene));
    outroClone.durationSeconds = outroReserve;
    outroClone.teaserPrompt =
      lang === "en"
        ? "Curious what happens next? Watch the full story on @ZaynStorybook!"
        : "Penasaran kelanjutannya? Tonton cerita lengkapnya di @ZaynStorybook!";
    selected.push(outroClone);
    elapsed += outroReserve;
  }

  return {
    book: {
      ...storyData,
      isVerticalTeaser: true,
      scenes: selected,
    },
    isTeaser: true,
    durationSeconds: round1(elapsed),
    originalDurationSeconds: round1(originalDuration),
  };
}
