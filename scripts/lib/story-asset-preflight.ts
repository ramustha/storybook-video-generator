import { statSync } from "fs";
import path from "path";

export type StoryLanguage = "id" | "en";
export type StoryFormat = "landscape" | "vertical";
export type HasAsset = (relativePath: string) => boolean;

export function hasLocalStoryAsset(storyDir: string): HasAsset {
  return (relativePath) => {
    try {
      const stat = statSync(path.join(storyDir, relativePath));
      return stat.isFile() && stat.size > 0;
    } catch {
      return false;
    }
  };
}

/** Match the canonical and documented legacy ID manifest schemas; never borrow ID narration for EN. */
export function sceneNarration(scene: any, lang: StoryLanguage): any {
  return lang === "en" ? scene?.audio?.en : (scene?.audio?.id ?? scene?.audio);
}

export function isMotionStory(manifest: any, hasAsset: HasAsset): boolean {
  if (manifest?.pipelineTrack === "original-illustration") return false;
  return manifest?.pipelineTrack === "edu-motion" ||
    (["id", "en"] as const).some((lang) =>
      ["index.html", "index-16x9.html", "index-9x16.html"].some((name) =>
        hasAsset(`motion/${lang}/${name}`)
      )
    );
}

function safeRelativePath(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 &&
    !/^[\/\\]|[:\\]|[\x00-\x1f]/.test(value) &&
    value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/**
 * Render-input completeness, not a media decoding or publication check.
 * Word timings and per-scene Foley are optional: render-book already has explicit fallbacks.
 * Validate the full story package even for vertical teasers: audio probing can change the cut.
 */
export function inspectStoryAssets(
  manifest: any,
  lang: StoryLanguage,
  formats: readonly StoryFormat[],
  hasAsset: HasAsset,
  forceMotion = false,
): string[] {
  const missing = new Set<string>();
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return ["story.json (invalid manifest)"];
  }
  if (!Array.isArray(manifest.scenes) || manifest.scenes.length === 0) {
    return ["story.json: scenes (missing or empty)"];
  }
  const ids = new Set<string>();
  for (const scene of manifest.scenes) {
    if (!scene || typeof scene.sceneId !== "string" || !/^[a-zA-Z0-9_-]+$/.test(scene.sceneId)) {
      missing.add("story.json: invalid sceneId");
    } else if (ids.has(scene.sceneId)) {
      missing.add(`story.json: duplicate sceneId ${scene.sceneId}`);
    } else {
      ids.add(scene.sceneId);
    }
  }
  if (!manifest.scenes.some((scene: any) =>
    scene && typeof scene.sceneId === "string" &&
    !["cover", "moral", "outro"].includes(scene.type || scene.sceneId)
  )) {
    missing.add("story.json: no story scenes (cover-only package)");
  }
  const requireFile = (value: unknown, field: string) => {
    if (!safeRelativePath(value)) {
      missing.add(`story.json: ${field} (missing or invalid relative path)`);
    } else if (!hasAsset(value)) {
      missing.add(value);
    }
  };

  if (forceMotion || isMotionStory(manifest, hasAsset)) {
    for (const format of formats) {
      const dir = `motion/${lang}`;
      const suffix = format === "vertical" ? "9x16" : "16x9";
      // The current compiler writes explicit stage/VO pairs for both formats;
      // the legacy default stage is vertical. Older single-stage packages may use it for both.
      const explicitLandscape = format === "landscape" && Boolean(manifest.formats?.landscape);
      for (const [specific, legacy] of [
        [`${dir}/index-${suffix}.html`, `${dir}/index.html`],
        [`${dir}/vo_combined-${suffix}.mp3`, `${dir}/vo_combined.mp3`],
      ]) {
        if (!hasAsset(specific) && (explicitLandscape || !hasAsset(legacy))) {
          missing.add(explicitLandscape ? specific : `${specific} or ${legacy}`);
        }
      }
    }
    if (manifest.coverAsset) requireFile(manifest.coverAsset, "coverAsset");
    return [...missing];
  }

  for (const scene of manifest.scenes) {
    if (!scene || !ids.has(scene.sceneId)) continue;
    const label = `scenes[${scene.sceneId}]`;
    requireFile(scene.visual?.imagePath, `${label}.visual.imagePath`);
    if (formats.includes("vertical") && scene.visual?.verticalImagePath &&
        !["cover", "moral", "outro"].includes(scene.type)) {
      requireFile(scene.visual.verticalImagePath, `${label}.visual.verticalImagePath`);
    }
    if (scene.type === "outro") {
      const rec = scene.recommendation || manifest.nextStory || {};
      if (rec.imagePath) requireFile(rec.imagePath, `${label}.recommendation.imagePath`);
    }
    const narration = sceneNarration(scene, lang);
    const oppositeLang = lang === "en" ? "id" : "en";
    if (typeof narration?.audioPath === "string" && narration.audioPath.startsWith(`assets/${oppositeLang}/`)) {
      missing.add(`story.json: ${label}.audio.${lang}.audioPath points to ${oppositeLang.toUpperCase()} narration (expected assets/${lang}/${scene.sceneId}.mp3)`);
    } else {
      requireFile(narration?.audioPath, `${label}.audio.${lang}.audioPath (expected assets/${lang}/${scene.sceneId}.mp3)`);
    }
  }
  const bgm = manifest.audio?.bgMusicPath || manifest.bgMusicPath;
  const ambient = manifest.audio?.ambientPath || manifest.ambientPath;
  if (bgm) requireFile(bgm, "audio.bgMusicPath");
  if (ambient) requireFile(ambient, "audio.ambientPath");
  return [...missing];
}

export function assertStoryAssets(
  manifest: any, storyDir: string, lang: StoryLanguage, formats: readonly StoryFormat[],
): void {
  const missing = inspectStoryAssets(manifest, lang, formats, hasLocalStoryAsset(storyDir));
  if (missing.length) {
    throw new Error(
      `Asset preflight failed [${lang.toUpperCase()} / ${formats.join("+")}]: ${missing.join(", ")}. Repair missing files/manifest and sync the package before rendering; no automatic overwrite.`
    );
  }
}
