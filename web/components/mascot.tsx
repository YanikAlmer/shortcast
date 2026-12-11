import { useId } from "react";

// Pilvi ("cloud" in Finnish): Shortcast's forecaster. The logo's capsule and rain bars, come alive.
// One half is frosted glass with the eyes, the other half takes the colour of the weather on the shelf,
// and the rain underneath gets heavier as more needs attention. Drawn here, no image files.

export type Mood = "calm" | "watch" | "storm";

const TONE: Record<Mood, { a: string; b: string; rain: number }> = {
  calm: { a: "#9cc4ff", b: "#3f6fe0", rain: 0 },
  watch: { a: "#ffe08a", b: "#e49a2a", rain: 2 },
  storm: { a: "#ffb08a", b: "#e2531f", rain: 3 },
};

export function Pilvi({ mood = "calm", size = 72, alive = true, title }: { mood?: Mood; size?: number; alive?: boolean; title?: string }) {
  const id = useId();
  const tone = TONE[mood];
  const live = alive ? "alive motion-safe:animate-[bob_5.5s_ease-in-out_infinite]" : "";
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}
      className="shrink-0 overflow-visible">
      <defs>
        <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#cfdcf7" />
        </linearGradient>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={tone.a} /><stop offset="1" stopColor={tone.b} />
        </linearGradient>
        <clipPath id={`${id}c`}><rect x="12" y="26" width="72" height="36" rx="18" /></clipPath>
      </defs>
      {/* rain: three bars like the logo, filled by how much needs attention */}
      {[0, 1, 2].map((i) => (
        <rect key={i} x={30 + i * 15} y={72 + i * 1.5} width="5" height={8 + i * 4} rx="2.5"
          fill={i < tone.rain ? tone.a : "rgba(244,247,255,.28)"} />
      ))}
      <g className={live} style={{ transformOrigin: "48px 44px", transform: "rotate(-14deg)" }}>
        <ellipse cx="48" cy="66" rx="30" ry="3" fill="rgba(3,6,18,.35)" />
        <g clipPath={`url(#${id}c)`}>
          <rect x="12" y="26" width="38" height="36" fill={`url(#${id}f)`} />
          <rect x="50" y="26" width="34" height="36" fill={`url(#${id}t)`} />
          <rect x="49" y="26" width="2" height="36" fill="rgba(5,10,28,.22)" />
          {/* glass: a soft light along the top, a darker belly */}
          <rect x="12" y="26" width="72" height="13" fill="rgba(255,255,255,.34)" />
          <rect x="12" y="54" width="72" height="8" fill="rgba(5,10,28,.14)" />
        </g>
        <rect x="12" y="26" width="72" height="36" rx="18" fill="none" stroke="rgba(255,255,255,.75)" strokeWidth="1.5" />
        <rect x="22" y="30.5" width="20" height="4" rx="2" fill="rgba(255,255,255,.9)" />
        <g className={alive ? "alive motion-safe:animate-[blink_6s_infinite]" : ""} style={{ transformBox: "fill-box", transformOrigin: "center" }}>
          <ellipse cx="27.5" cy="45.5" rx="2.8" ry="4" fill="#0a1230" />
          <ellipse cx="39.5" cy="45.5" rx="2.8" ry="4" fill="#0a1230" />
          <circle cx="28.4" cy="44" r="0.9" fill="#fff" />
          <circle cx="40.4" cy="44" r="0.9" fill="#fff" />
        </g>
      </g>
    </svg>
  );
}
