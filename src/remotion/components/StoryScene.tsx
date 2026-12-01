import React from "react";
import { Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { AtmosphereOverlay, WeatherType } from "./AtmosphereOverlay";
import { KineticSubtitles, WordTiming } from "./KineticSubtitles";
import { ProceduralIllustration } from "./ProceduralIllustration";
import { StoryHostAvatar } from "./StoryHostAvatar";
import { computeAlignedVideoFrame } from "./artworkLayout";

interface StorySceneProps {
  scene: any;
  book: any;
  isVertical: boolean;
  words: WordTiming[];
}

const CAMERA_CYCLE = ["zoom_in", "pan_right", "zoom_out", "pan_left", "diagonal_drift"] as const;

export function resolveSceneCameraMotion(sceneIndex: number, explicitMotion?: string): string {
  if (explicitMotion && explicitMotion !== "slow_zoom_in") {
    return explicitMotion;
  }
  const idx = Math.max(1, sceneIndex || 1);
  return CAMERA_CYCLE[(idx - 1) % CAMERA_CYCLE.length];
}

export const StoryScene: React.FC<StorySceneProps> = ({
  scene,
  book,
  isVertical,
  words,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const totalSceneFrames = Math.max(15, Math.ceil((scene.durationSeconds || 6.0) * fps));
  const pageIdx = scene.index || 1;

  // Smooth storybook page-turn dissolve & golden light sweep (eliminates hard slideshow cuts)
  const enterFrames = Math.min(12, Math.floor(totalSceneFrames * 0.2));
  const exitStart = Math.max(enterFrames + 1, totalSceneFrames - 10);
  const enterOpacity = interpolate(frame, [0, enterFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const exitOpacity = interpolate(frame, [exitStart, totalSceneFrames], [1, 0.15], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.in(Easing.quad),
  });
  const sceneOpacity = Math.min(enterOpacity, exitOpacity);
  const pageTurnSweepX = interpolate(frame, [0, enterFrames + 4], [-35, 135], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const pageTurnSweepOpacity = interpolate(frame, [0, 5, enterFrames + 4], [0, 0.26, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Alternating eased Ken Burns choreography per scene index
  const easedProgress = interpolate(frame, [0, totalSceneFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.sin),
  });
  const cameraBreath = Math.sin(frame * 0.04) * 0.009;
  const motionKey = resolveSceneCameraMotion(pageIdx, scene.camera?.motion);

  let scale = 1.0;
  let translateX = 0;
  let translateY = 0;

  if (isVertical) {
    if (motionKey === "zoom_out") {
      scale = interpolate(easedProgress, [0, 1], [1.08, 1.01]) + cameraBreath;
    } else if (motionKey === "pan_right") {
      scale = 1.05 + cameraBreath;
      translateX = interpolate(easedProgress, [0, 1], [-18, 18]);
    } else if (motionKey === "pan_left") {
      scale = 1.05 + cameraBreath;
      translateX = interpolate(easedProgress, [0, 1], [18, -18]);
    } else if (motionKey === "diagonal_drift") {
      scale = interpolate(easedProgress, [0, 1], [1.02, 1.08]) + cameraBreath;
      translateX = interpolate(easedProgress, [0, 1], [-12, 12]);
      translateY = interpolate(easedProgress, [0, 1], [10, -10]);
    } else {
      scale = interpolate(easedProgress, [0, 1], [1.0, 1.08]) + cameraBreath;
    }
  } else {
    if (motionKey === "zoom_out") {
      scale = interpolate(easedProgress, [0, 1], [1.18, 1.06]) + cameraBreath;
    } else if (motionKey === "pan_right") {
      scale = 1.13 + cameraBreath;
      translateX = interpolate(easedProgress, [0, 1], [-48, 48]);
    } else if (motionKey === "pan_left") {
      scale = 1.13 + cameraBreath;
      translateX = interpolate(easedProgress, [0, 1], [48, -48]);
    } else if (motionKey === "diagonal_drift") {
      scale = interpolate(easedProgress, [0, 1], [1.08, 1.18]) + cameraBreath;
      translateX = interpolate(easedProgress, [0, 1], [-32, 32]);
      translateY = interpolate(easedProgress, [0, 1], [20, -20]);
    } else {
      scale = interpolate(easedProgress, [0, 1], [1.07, 1.19]) + cameraBreath;
    }
  }

  const activeWeather: WeatherType =
    scene.atmosphere?.weather && scene.atmosphere.weather !== "none"
      ? scene.atmosphere.weather
      : "storybook-dust";
  const activeIntensity = scene.atmosphere?.intensity || (activeWeather === "storybook-dust" ? "light" : "medium");

  const hasImage = Boolean(scene.visual?.imagePath);
  if (!hasImage) {
    return (
      <div
        style={{
          width,
          height,
          position: "relative",
          overflow: "hidden",
          backgroundColor: "#080C14",
          opacity: sceneOpacity,
        }}
      >
        <ProceduralIllustration scene={scene} book={book} isVertical={isVertical} />
        <AtmosphereOverlay weather={activeWeather} intensity={activeIntensity} isVertical={isVertical} />
        <div
          style={{
            position: "absolute",
            left: isVertical ? 36 : 44,
            top: isVertical ? 960 : "auto",
            bottom: isVertical ? "auto" : 46,
            zIndex: 55,
          }}
        >
          <StoryHostAvatar words={words} size={isVertical ? 136 : 164} />
        </div>
        <KineticSubtitles words={words} isVertical={isVertical} hostDocked={true} />
      </div>
    );
  }

  const activeImagePath =
    isVertical && scene.visual?.verticalImagePath ? scene.visual.verticalImagePath : scene.visual.imagePath;
  const imgSrc = staticFile(activeImagePath);
  const backdropImgSrc = staticFile(scene.visual.imagePath);

  const alignedFrame = computeAlignedVideoFrame({
    imageWidth: scene.visual?.croppedWidth,
    imageHeight: scene.visual?.croppedHeight,
    imageAspectRatio: scene.visual?.aspectRatio,
    isVertical,
    safeMaxWidth: isVertical ? 984 : 1920,
    safeMaxHeight: isVertical ? 710 : 1080,
  });

  const verticalTopPx =
    alignedFrame.height > 565
      ? Math.max(330, Math.round(344 - (alignedFrame.height - 554) * 0.08))
      : 344;
  const verticalSubtitleTopPx =
    alignedFrame.height > 565
      ? Math.min(1095, verticalTopPx + alignedFrame.height + 34)
      : 940;

  return (
    <div
      style={{
        width,
        height,
        position: "relative",
        overflow: "hidden",
        backgroundColor: "#080C14",
        opacity: sceneOpacity,
      }}
    >
      {isVertical ? (
        <>
          <div
            style={{
              position: "absolute",
              inset: 0,
              transform: `scale(1.26) translate(${(-translateX * 0.35).toFixed(1)}px, ${(-translateY * 0.35).toFixed(1)}px)`,
              filter: "blur(48px) brightness(0.38) saturate(1.32)",
              zIndex: 1,
            }}
          >
            <Img src={imgSrc} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          </div>

          <div
            style={{
              position: "absolute",
              inset: 0,
              background: "radial-gradient(circle at center, rgba(15,23,42,0.08) 0%, rgba(2,6,23,0.86) 100%)",
              zIndex: 2,
            }}
          />

          <div
            style={{
              position: "absolute",
              top: `${verticalTopPx}px`,
              left: "50%",
              transform: `translateX(-50%) scale(${scale.toFixed(4)}) translate(${translateX.toFixed(1)}px, ${translateY.toFixed(1)}px)`,
              width: `${alignedFrame.width}px`,
              height: `${alignedFrame.height}px`,
              borderRadius: "22px",
              overflow: "hidden",
              border: "3px solid rgba(251, 191, 36, 0.55)",
              boxShadow: "0 30px 70px rgba(0, 0, 0, 0.85), 0 0 42px rgba(251, 191, 36, 0.18)",
              zIndex: 20,
              backgroundColor: "#0B0F1A",
            }}
          >
            {alignedFrame.useContainBackdrop && (
              <Img
                src={backdropImgSrc}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  transform: "scale(1.15)",
                  filter: "blur(24px) brightness(0.6) saturate(1.2)",
                }}
              />
            )}
            <Img
              src={imgSrc}
              style={{
                position: "relative",
                width: "100%",
                height: "100%",
                objectFit: alignedFrame.useContainBackdrop ? "contain" : "cover",
              }}
            />
            <div
              style={{
                position: "absolute",
                inset: "6px",
                border: "1px solid rgba(254, 240, 138, 0.32)",
                borderRadius: "15px",
                pointerEvents: "none",
              }}
            />
          </div>

          <AtmosphereOverlay weather={activeWeather} intensity={activeIntensity} isVertical={isVertical} />

          <div
            style={{
              position: "absolute",
              left: 36,
              top: `${verticalSubtitleTopPx + 10}px`,
              zIndex: 55,
            }}
          >
            <StoryHostAvatar words={words} size={136} />
          </div>

          <KineticSubtitles
            words={words}
            isVertical={isVertical}
            verticalTop={`${verticalSubtitleTopPx}px`}
            hostDocked={true}
          />
        </>
      ) : (
        <>
          <div
            style={{
              position: "absolute",
              inset: 0,
              transform: `scale(${scale.toFixed(4)}) translate(${translateX.toFixed(1)}px, ${translateY.toFixed(1)}px)`,
              transformOrigin: "center center",
              backgroundColor: "#0B0F1A",
            }}
          >
            {alignedFrame.useContainBackdrop && !scene.visual?.verticalImagePath && (
              <Img
                src={backdropImgSrc}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  transform: "scale(1.15)",
                  filter: "blur(30px) brightness(0.55) saturate(1.25)",
                }}
              />
            )}
            <Img
              src={imgSrc}
              style={{
                position: "relative",
                width: "100%",
                height: "100%",
                objectFit:
                  alignedFrame.useContainBackdrop && !scene.visual?.verticalImagePath ? "contain" : "cover",
              }}
            />
          </div>

          <div
            style={{
              position: "absolute",
              inset: 0,
              background:
                "linear-gradient(to bottom, rgba(2,6,23,0.45) 0%, transparent 18%, transparent 66%, rgba(2,6,23,0.82) 100%)",
              pointerEvents: "none",
            }}
          />

          <AtmosphereOverlay weather={activeWeather} intensity={activeIntensity} isVertical={isVertical} />

          <div
            style={{
              position: "absolute",
              left: 44,
              bottom: 46,
              zIndex: 55,
            }}
          >
            <StoryHostAvatar words={words} size={164} />
          </div>

          <KineticSubtitles words={words} isVertical={isVertical} hostDocked={true} />
        </>
      )}

      {pageTurnSweepOpacity > 0.01 && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: `linear-gradient(105deg, transparent ${pageTurnSweepX - 18}%, rgba(254, 240, 138, ${pageTurnSweepOpacity.toFixed(3)}) ${pageTurnSweepX}%, transparent ${pageTurnSweepX + 18}%)`,
            pointerEvents: "none",
            zIndex: 65,
          }}
        />
      )}
    </div>
  );
};
