import React, { useMemo } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { normalizeKaraokeWords, resolveActiveWordState } from "../../subtitles/sync-timings";
import { WordTiming } from "./KineticSubtitles";

interface StoryHostAvatarProps {
  words?: WordTiming[];
  hostId?: "zayn" | "luna" | "bimo";
  size?: number;
  mood?: "story" | "happy" | "excited";
  ringAccentColor?: string;
}

const HOST_COLORS = {
  zayn: {
    badgeBg: "#0E2A5C",
    ring: "#00F5D4",
    skin: "#FFE5CE",
    hair: "#5C3A21",
    shirt: "#2EC4B6",
    collar: "#FFE600",
    hat: "#FACC15",
    hatBand: "#EAB308",
  },
  luna: {
    badgeBg: "#2E1065",
    ring: "#F472B6",
    skin: "#FFE5D0",
    hair: "#3B1F4A",
    shirt: "#FB7185",
    collar: "#FDE047",
    hat: "#FDE047",
    hatBand: "#A855F7",
  },
  bimo: {
    badgeBg: "#064E3B",
    ring: "#FFE600",
    skin: "#FBD5B5",
    hair: "#1E293B",
    shirt: "#10B981",
    collar: "#38BDF8",
    hat: "#38BDF8",
    hatBand: "#FACC15",
  },
};

export const StoryHostAvatar: React.FC<StoryHostAvatarProps> = ({
  words = [],
  hostId = "zayn",
  size = 156,
  mood = "story",
  ringAccentColor,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;

  const normalizedWords = useMemo(() => normalizeKaraokeWords(words), [words]);
  const wordState = resolveActiveWordState(normalizedWords, t);
  const speaking = wordState.isSpeakingNow;

  const p = HOST_COLORS[hostId] || HOST_COLORS.zayn;
  const accent = ringAccentColor || p.ring;

  const blink = t % 3.2 > 3.04;
  const nodY = speaking ? Math.sin(t * 5.2) * 3.4 : Math.sin(t * 2.0) * 1.6;
  const nodRot = speaking ? Math.sin(t * 2.6) * 2.6 : Math.sin(t * 1.3) * 1.1;
  const mouthOpenScaleY = speaking ? 0.52 + Math.abs(Math.sin(t * 20)) * 0.55 : 0;
  const ringGlow = speaking ? 0.65 + Math.abs(Math.sin(t * 6)) * 0.35 : 0.35;
  const clipId = `remotion-host-clip-${hostId}`;
  const blushId = `remotion-host-blush-${hostId}`;

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        boxShadow: `0 14px 34px rgba(0, 0, 0, 0.72), 0 0 ${speaking ? 28 : 14}px ${accent}${Math.round(ringGlow * 255).toString(16).padStart(2, "0")}`,
        pointerEvents: "none",
        flexShrink: 0,
      }}
    >
      <svg viewBox="0 0 300 300" style={{ width: "100%", height: "100%", overflow: "visible" }}>
        <defs>
          <clipPath id={clipId}>
            <circle cx="150" cy="150" r="140" />
          </clipPath>
          <radialGradient id={blushId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FB7185" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#FB7185" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="150" cy="150" r="144" fill={p.badgeBg} stroke={accent} strokeWidth="7" />
        <g clipPath={`url(#${clipId})`}>
          <circle cx="150" cy="150" r="142" fill="rgba(255, 255, 255, 0.06)" />
          <g transform="translate(150, 250)">
            <path
              d="M-66,52 L-56,-34 Q0,-56 56,-34 L66,52 Z"
              fill={p.shirt}
              stroke="#0F172A"
              strokeWidth="5"
              strokeLinejoin="round"
            />
            <path d="M-24,-40 Q0,-12 24,-40 Z" fill={p.collar} stroke="#0F172A" strokeWidth="3.5" />
            <path d="M-5,-36 L-9,4 M5,-36 L9,4" stroke="#0F172A" strokeWidth="3.2" strokeLinecap="round" />

            <path
              d={mood === "excited" ? "M50,-24 Q92,-54 90,-104" : "M50,-24 Q88,-34 86,-76"}
              fill="none"
              stroke={p.shirt}
              strokeWidth="22"
              strokeLinecap="round"
            />
            <path
              d={mood === "excited" ? "M50,-24 Q92,-54 90,-104" : "M50,-24 Q88,-34 86,-76"}
              fill="none"
              stroke="#0F172A"
              strokeWidth="4.2"
              strokeLinecap="round"
            />

            <g transform={`translate(0, ${nodY.toFixed(2)}) rotate(${nodRot.toFixed(2)})`}>
              <rect x="-13" y="-56" width="26" height="22" rx="10" fill={p.skin} stroke="#0F172A" strokeWidth="4" />
              <circle cx="-70" cy="-70" r="14" fill={p.skin} stroke="#0F172A" strokeWidth="4" />
              <circle cx="70" cy="-70" r="14" fill={p.skin} stroke="#0F172A" strokeWidth="4" />

              <path
                d="M-72,-78 C-74,-128 -44,-154 0,-154 C44,-154 74,-128 72,-78 C75,-34 46,-10 0,-10 C-46,-10 -75,-34 -72,-78 Z"
                fill={p.skin}
                stroke="#0F172A"
                strokeWidth="4.8"
              />
              <ellipse cx="-44" cy="-48" rx="18" ry="12" fill={`url(#${blushId})`} />
              <ellipse cx="44" cy="-48" rx="18" ry="12" fill={`url(#${blushId})`} />
              <path d="M-3,-55 Q0,-51 3,-55" fill="none" stroke="#C27D57" strokeWidth="3.5" strokeLinecap="round" />

              {blink ? (
                <g>
                  <path d="M-44,-72 Q-28,-58 -12,-72" fill="none" stroke="#0F172A" strokeWidth="5.5" strokeLinecap="round" />
                  <path d="M12,-72 Q28,-58 44,-72" fill="none" stroke="#0F172A" strokeWidth="5.5" strokeLinecap="round" />
                </g>
              ) : (
                <g>
                  <ellipse cx="-28" cy="-72" rx="15" ry="18.5" fill="#FFFFFF" stroke="#0F172A" strokeWidth="4.2" />
                  <circle cx="-26" cy="-71" r="11" fill="#1E293B" />
                  <circle cx="-25" cy="-70" r="6" fill="#0F172A" />
                  <circle cx="-30" cy="-77" r="4.6" fill="#FFFFFF" />
                  <circle cx="-21.5" cy="-66" r="2.3" fill="#FFFFFF" />

                  <ellipse cx="28" cy="-72" rx="15" ry="18.5" fill="#FFFFFF" stroke="#0F172A" strokeWidth="4.2" />
                  <circle cx="26" cy="-71" r="11" fill="#1E293B" />
                  <circle cx="27" cy="-70" r="6" fill="#0F172A" />
                  <circle cx="22" cy="-77" r="4.6" fill="#FFFFFF" />
                  <circle cx="30.5" cy="-66" r="2.3" fill="#FFFFFF" />
                </g>
              )}

              <path d="M-42,-102 Q-28,-110 -14,-103" fill="none" stroke="#0F172A" strokeWidth="4.5" strokeLinecap="round" />
              <path d="M14,-103 Q28,-110 42,-102" fill="none" stroke="#0F172A" strokeWidth="4.5" strokeLinecap="round" />

              {speaking ? (
                <g transform={`translate(0, -37) scale(1, ${mouthOpenScaleY.toFixed(2)})`}>
                  <path
                    d="M-15,-2 L15,-2 C15,12 -15,12 -15,-2 Z"
                    fill="#991B1B"
                    stroke="#0F172A"
                    strokeWidth="3.8"
                    strokeLinejoin="round"
                  />
                  <ellipse cx="0" cy="4.5" rx="8.5" ry="3.5" fill="#FB7185" />
                </g>
              ) : (
                <path d="M-16,-40 Q0,-26 16,-40" fill="none" stroke="#0F172A" strokeWidth="5" strokeLinecap="round" />
              )}

              <path
                d="M-76,-82 C-82,-128 -44,-154 0,-154 C44,-154 82,-128 76,-82 C62,-108 42,-104 22,-116 C6,-98 -16,-98 -32,-116 C-50,-102 -64,-104 -76,-82 Z"
                fill={p.hair}
                stroke="#0F172A"
                strokeWidth="4.6"
                strokeLinejoin="round"
              />
              <g transform="translate(0, -138) rotate(-6)">
                <ellipse cx="0" cy="-8" rx="76" ry="30" fill={p.hat} stroke="#0F172A" strokeWidth="4.8" />
                <path d="M-64,6 Q0,18 64,6 L58,-4 Q0,6 -58,-4 Z" fill={p.hatBand} stroke="#0F172A" strokeWidth="4" />
                <circle cx="0" cy="-38" r="7" fill="#FF6B6B" stroke="#0F172A" strokeWidth="3.5" />
                <circle cx="-36" cy="-8" r="9" fill="#0F172A" />
                <path d="M-36,-13 L-36,-3 M-40,-8 L-32,-8" stroke="#FFE600" strokeWidth="2.5" strokeLinecap="round" />
              </g>
            </g>
          </g>
        </g>
        <circle cx="150" cy="150" r="140" fill="none" stroke={accent} strokeWidth="7" />
      </svg>
    </div>
  );
};
