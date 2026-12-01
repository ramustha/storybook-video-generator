import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

export interface EngagementCueWindow {
  startFrame: number;
  durationFrames: number;
}

export interface EngagementCuePlan {
  hookBanner: EngagementCueWindow | null;
  midCta: EngagementCueWindow | null;
  moralCta: EngagementCueWindow | null;
}

export function computeEngagementCueWindows(input: {
  totalFrames: number;
  fps: number;
  coverEndFrame: number;
  moralStartFrame: number;
  outroStartFrame: number;
  isVertical: boolean;
  hasHookText: boolean;
}): EngagementCuePlan {
  const { totalFrames, fps, coverEndFrame, moralStartFrame, outroStartFrame, isVertical, hasHookText } = input;
  const hookDur = Math.min(Math.round(3.1 * fps), Math.max(0, coverEndFrame - Math.round(0.35 * fps)));
  const hookBanner =
    isVertical && hasHookText && hookDur >= Math.round(1.4 * fps)
      ? { startFrame: Math.round(0.25 * fps), durationFrames: hookDur }
      : null;

  const storySpan = Math.max(0, outroStartFrame - coverEndFrame);
  const midDur = Math.round(4.5 * fps);
  let midCta: EngagementCueWindow | null = null;
  if (storySpan >= Math.round(8 * fps)) {
    const rawMidStart = coverEndFrame + Math.round(storySpan * 0.36);
    const maxMidStart = Math.max(coverEndFrame + fps, outroStartFrame - midDur - fps);
    const startFrame = Math.min(rawMidStart, maxMidStart);
    if (startFrame + midDur <= outroStartFrame) {
      midCta = { startFrame, durationFrames: midDur };
    }
  }

  const moralDur = Math.round(3.8 * fps);
  let moralCta: EngagementCueWindow | null = null;
  if (moralStartFrame > coverEndFrame && moralStartFrame + moralDur <= outroStartFrame) {
    const overlapsMid =
      midCta !== null && moralStartFrame < midCta.startFrame + midCta.durationFrames + Math.round(2 * fps);
    if (!overlapsMid && totalFrames > outroStartFrame) {
      moralCta = { startFrame: moralStartFrame + Math.round(0.4 * fps), durationFrames: moralDur };
    }
  }

  return { hookBanner, midCta, moralCta };
}

export function resolveEngagementCtaCopy(language?: string): { title: string; subtitle: string } {
  const isEn = Boolean(language?.toLowerCase().startsWith("en"));
  return {
    title: "Like & Subscribe!",
    subtitle: isEn ? "@ZaynStorybook • New stories daily" : "@ZaynStorybook • Dongeng baru tiap hari",
  };
}

interface EngagementOverlayProps {
  book: any;
  isVertical: boolean;
  coverEndFrame: number;
  moralStartFrame: number;
  outroStartFrame: number;
  totalFrames: number;
}

export const EngagementOverlay: React.FC<EngagementOverlayProps> = ({
  book,
  isVertical,
  coverEndFrame,
  moralStartFrame,
  outroStartFrame,
  totalFrames,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const isEn = Boolean(book?.language?.toLowerCase().startsWith("en"));
  const hookText: string =
    (isEn ? book?.thumbnailConfig?.en?.hook : book?.thumbnailConfig?.id?.hook) || "";

  const plan = computeEngagementCueWindows({
    totalFrames,
    fps,
    coverEndFrame,
    moralStartFrame,
    outroStartFrame,
    isVertical,
    hasHookText: hookText.trim().length > 0,
  });

  const renderAnimatedPill = (
    window: EngagementCueWindow | null,
    positionStyle: React.CSSProperties,
    children: React.ReactNode
  ) => {
    if (!window) return null;
    const localFrame = frame - window.startFrame;
    if (localFrame < 0 || localFrame > window.durationFrames) return null;

    const enter = spring({
      frame: localFrame,
      fps,
      config: { damping: 16, stiffness: 180, mass: 0.8 },
    });
    const fadeOutStart = Math.max(10, window.durationFrames - Math.round(0.45 * fps));
    const exitOpacity = interpolate(localFrame, [fadeOutStart, window.durationFrames], [1, 0], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    const opacity = Math.min(enter, exitOpacity);
    const translateY = interpolate(enter, [0, 1], [-18, 0]);

    return (
      <div
        style={{
          position: "absolute",
          opacity,
          transform: `translateY(${translateY}px)`,
          pointerEvents: "none",
          ...positionStyle,
        }}
      >
        {children}
      </div>
    );
  };

  const { title: ctaTitle, subtitle: ctaSub } = resolveEngagementCtaCopy(book?.language);

  const renderCtaCard = (window: EngagementCueWindow | null) =>
    renderAnimatedPill(
      window,
      {
        top: isVertical ? 248 : 36,
        left: isVertical ? 40 : 42,
        maxWidth: isVertical ? 760 : 540,
      },
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 12,
          padding: isVertical ? "9px 18px" : "10px 18px",
          borderRadius: 999,
          background: "rgba(9, 20, 44, 0.88)",
          border: "2.5px solid #FACC15",
          boxShadow: "0 10px 28px rgba(0, 0, 0, 0.45)",
        }}
      >
        <div
          style={{
            width: isVertical ? 44 : 38,
            height: isVertical ? 44 : 38,
            borderRadius: "50%",
            background: "linear-gradient(135deg, #EF4444, #DC2626)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#FFFFFF",
            fontSize: isVertical ? 22 : 19,
            fontWeight: 900,
            flexShrink: 0,
          }}
        >
          ▶
        </div>
        <div style={{ display: "flex", flexDirection: "column", lineHeight: 1.15 }}>
          <span
            style={{
              color: "#FEF08A",
              fontFamily: "system-ui, -apple-system, sans-serif",
              fontWeight: 900,
              fontSize: isVertical ? 24 : 20,
              letterSpacing: 0.2,
            }}
          >
            👍 {ctaTitle} 🔔
          </span>
          <span
            style={{
              color: "#E2E8F0",
              fontFamily: "system-ui, -apple-system, sans-serif",
              fontWeight: 700,
              fontSize: isVertical ? 17 : 15,
            }}
          >
            {ctaSub}
          </span>
        </div>
      </div>
    );

  return (
    <AbsoluteFill style={{ pointerEvents: "none", zIndex: 80 }}>
      {renderAnimatedPill(
        plan.hookBanner,
        {
          top: 258,
          left: 44,
          right: 44,
          display: "flex",
          justifyContent: "center",
        },
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            padding: "12px 24px",
            borderRadius: 999,
            background: "linear-gradient(135deg, rgba(15, 23, 42, 0.92), rgba(30, 58, 138, 0.92))",
            border: "3px solid #FACC15",
            boxShadow: "0 12px 30px rgba(0, 0, 0, 0.45)",
            color: "#FFFFFF",
            fontFamily: "system-ui, -apple-system, sans-serif",
            fontWeight: 900,
            fontSize: 28,
            textAlign: "center",
          }}
        >
          <span>✨</span>
          <span>{hookText}</span>
        </div>
      )}
      {renderCtaCard(plan.midCta)}
      {renderCtaCard(plan.moralCta)}
    </AbsoluteFill>
  );
};
