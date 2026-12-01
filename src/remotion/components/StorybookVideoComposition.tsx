import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { CoverScene } from "./CoverScene";
import { MoralScene } from "./MoralScene";
import { OutroScene } from "./OutroScene";
import { StoryScene } from "./StoryScene";
import { WordTiming } from "./KineticSubtitles";
import { EngagementOverlay } from "./EngagementOverlay";

interface StorybookVideoCompositionProps {
  book: any;
  orientation?: "landscape" | "vertical";
  wordsMap?: Record<string, WordTiming[]>;
}

export const StorybookVideoComposition: React.FC<StorybookVideoCompositionProps> = ({
  book,
  orientation = "landscape",
  wordsMap = {},
}) => {
  const { fps } = useVideoConfig();
  const currentFrame = useCurrentFrame();
  const isVertical = orientation === "vertical";

  if (!book || !book.scenes) return null;

  // Pre-calculate timeline frame boundaries for smooth dynamic audio ducking
  let runningFrame = 0;
  let coverEndFrame = 0;
  let moralStartFrame = 0;
  let outroStartFrame = 0;

  const sceneTimeline = book.scenes.map((scene: any) => {
    const durSec = scene.durationSeconds || 5.0;
    const durFrames = Math.ceil(durSec * fps);
    const start = runningFrame;
    const end = runningFrame + durFrames;

    if (scene.type === "cover") {
      coverEndFrame = end;
    }
    if (scene.type === "moral" && moralStartFrame === 0) {
      moralStartFrame = start;
    }
    if (scene.type === "outro" && outroStartFrame === 0) {
      outroStartFrame = start;
    }

    runningFrame = end;
    return {
      scene,
      start,
      end,
      durFrames,
    };
  });

  const totalFrames = runningFrame;
  if (outroStartFrame === 0) {
    outroStartFrame = totalFrames;
  }
  const progressPct = Math.min(100, Math.max(0, (currentFrame / Math.max(1, totalFrames)) * 100));

  // Continuous Background Music (BGM)
  const bgMusicPath = book.audio?.bgMusicPath || book.bgMusicPath;
  const bgMusicSrc = bgMusicPath ? staticFile(bgMusicPath) : null;
  const fullBgmVolume = book.audio?.bgMusicVolume ?? 0.14;
  // Reduce BGM by 40% (x0.6) during story scenes to keep voiceover perfectly prominent and comfortable
  const storyBgmVolume = fullBgmVolume * 0.6;

  // Continuous Ambient Track
  const ambientPath = book.audio?.ambientPath || book.ambientPath;
  const ambientSrc = ambientPath ? staticFile(ambientPath) : null;
  const ambientVolume = book.audio?.ambientVolume ?? 0.06;

  // Smooth dynamic volume curve for BGM:
  // - Full volume during Intro (cover) and Outro
  // - 40% quieter during Story scenes with smooth crossfade
  // - Gentle fade-out at the very end
  const getBgmVolume = (frame: number): number => {
    const fadeFrames = 20;

    // 1. Cover / Intro Scene
    if (frame < coverEndFrame - fadeFrames) {
      return fullBgmVolume;
    }
    if (frame < coverEndFrame) {
      return Number(
        interpolate(
          frame,
          [coverEndFrame - fadeFrames, coverEndFrame],
          [fullBgmVolume, storyBgmVolume],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
        )
      );
    }

    // 2. Main Story Body
    if (frame < outroStartFrame - fadeFrames) {
      return storyBgmVolume;
    }

    // 3. Transition into Outro
    if (frame < outroStartFrame) {
      return Number(
        interpolate(
          frame,
          [outroStartFrame - fadeFrames, outroStartFrame],
          [storyBgmVolume, fullBgmVolume],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
        )
      );
    }

    // 4. Outro Scene (with gentle fade out at video end)
    const endFadeStart = Math.max(outroStartFrame, totalFrames - 30);
    if (frame < endFadeStart) {
      return fullBgmVolume;
    }
    return Number(
      interpolate(
        frame,
        [endFadeStart, totalFrames],
        [fullBgmVolume, 0],
        { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
      )
    );
  };

  return (
    <>
      {/* Layer 0: Continuous Background Music Loop (With Intelligent Ducking) */}
      {bgMusicSrc && (
        <Audio
          src={bgMusicSrc}
          volume={getBgmVolume}
          loop
        />
      )}

      {/* Layer 1: Continuous Nature / Ambient Background Loop */}
      {ambientSrc && (
        <Audio
          src={ambientSrc}
          volume={ambientVolume}
          loop
        />
      )}

      {sceneTimeline.map(({ scene, start, durFrames }: any) => {
        const words = wordsMap[scene.sceneId] || [];
        const audioSrc = scene.audio?.audioPath ? staticFile(scene.audio.audioPath) : null;
        const sfxSrc = scene.audio?.sfxPath ? staticFile(scene.audio.sfxPath) : null;
        const sfxDelayFrames = Math.round((scene.audio?.sfxDelaySeconds || 0) * fps);

        // SFX Volume Calibration:
        // - Full volume for Intro & Outro (0.65)
        // - Reduced by 60% (x0.4 = ~0.26) for story scenes so it accents without disturbing voiceover
        const isIntroOrOutro = scene.type === "cover" || scene.type === "outro";
        const rawSfxVolume = scene.audio?.sfxVolume ?? 0.65;
        const effectiveSfxVolume = isIntroOrOutro
          ? rawSfxVolume
          : (rawSfxVolume <= 0.35 ? rawSfxVolume : rawSfxVolume * 0.4);

        return (
          <Sequence key={scene.sceneId} from={start} durationInFrames={durFrames}>
            {scene.type === "cover" ? (
              <CoverScene scene={scene} book={book} isVertical={isVertical} />
            ) : scene.type === "moral" ? (
              <MoralScene scene={scene} book={book} isVertical={isVertical} words={words} />
            ) : scene.type === "outro" ? (
              <OutroScene scene={scene} book={book} isVertical={isVertical} words={words} />
            ) : (
              <StoryScene scene={scene} book={book} isVertical={isVertical} words={words} />
            )}

            {/* Voiceover Speech Audio */}
            {audioSrc && <Audio src={audioSrc} volume={1.0} />}

            {/* Foley / Action Sound Effects Audio (With Optional Delay Timing & Scene Ducking) */}
            {sfxSrc && (
              <Sequence from={sfxDelayFrames}>
                <Audio src={sfxSrc} volume={effectiveSfxVolume} />
              </Sequence>
            )}
          </Sequence>
        );
      })}

      <EngagementOverlay
        book={book}
        isVertical={isVertical}
        coverEndFrame={coverEndFrame}
        moralStartFrame={moralStartFrame}
        outroStartFrame={outroStartFrame}
        totalFrames={totalFrames}
      />

      {/* Sleek Story Progress Bar (boosts watch-to-completion on Shorts & 16:9) */}
      <div
        style={{
          position: "absolute",
          left: isVertical ? 48 : 0,
          right: isVertical ? 148 : 0,
          bottom: isVertical ? 336 : 0,
          height: isVertical ? 7 : 8,
          borderRadius: isVertical ? 999 : 0,
          backgroundColor: "rgba(255, 255, 255, 0.16)",
          overflow: "hidden",
          zIndex: 92,
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            width: `${progressPct.toFixed(2)}%`,
            height: "100%",
            background: "linear-gradient(90deg, #38BDF8 0%, #FACC15 65%, #FB923C 100%)",
            boxShadow: "0 0 12px rgba(250, 204, 21, 0.7)",
          }}
        />
      </div>

      {/* Subtle Persistent Channel Watermark (Safely below top 200px UI bar in Portrait) */}
      <div
        style={{
          position: "absolute",
          top: isVertical ? 205 : 36,
          left: isVertical ? "50%" : "auto",
          right: isVertical ? "auto" : 48,
          transform: isVertical ? "translateX(-50%)" : "none",
          zIndex: 90,
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: isVertical ? "6px 16px" : "8px 16px",
          borderRadius: 24,
          backgroundColor: "rgba(10, 15, 30, 0.65)",
          border: "1px solid rgba(255, 255, 255, 0.22)",
          pointerEvents: "none",
        }}
      >
        <span style={{ fontSize: isVertical ? 15 : 18 }}>🌙</span>
        <span
          style={{
            fontFamily: "ui-rounded, 'Nunito', 'Comic Sans MS', sans-serif",
            fontSize: isVertical ? 14 : 16,
            fontWeight: 700,
            color: "rgba(255, 255, 255, 0.9)",
            letterSpacing: 0.3,
            textShadow: "0 2px 4px rgba(0,0,0,0.6)",
          }}
        >
          @zayn.storybook
        </span>
      </div>
    </>
  );
};
