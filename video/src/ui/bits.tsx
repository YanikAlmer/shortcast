// Small pieces every part uses: things that rise in on a cue, figures that count up, a scene that holds the
// stage between two cues, and the marks (arrow, check, cross) drawn as SVG so no font has to carry them.
import type { CSSProperties, ReactNode } from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { C, EASE, pop, ramp } from "../theme";

/** Fades and rises in at frame `at`. `spring` overshoots a little, like the landing's glass. */
export const Rise: React.FC<{ at: number; dur?: number; y?: number; spring?: boolean; style?: CSSProperties; className?: string; children?: ReactNode }> = ({ at, dur = 18, y = 26, spring = false, style, className, children }) => {
  const frame = useCurrentFrame();
  const k = spring ? pop(frame, at) : ramp(frame, at, dur);
  const o = ramp(frame, at, Math.min(dur, 12));
  if (frame < at) return <div className={className} style={{ ...style, opacity: 0 }}>{children}</div>;
  return <div className={className} style={{ ...style, opacity: o, transform: `translateY(${((1 - k) * y).toFixed(2)}px)${spring ? ` scale(${(0.94 + 0.06 * k).toFixed(4)})` : ""}` }}>{children}</div>;
};

/** A figure that counts from `from` to `to`, starting at frame `at`. */
export const Count: React.FC<{ at: number; to: number; from?: number; dur?: number; decimals?: number; group?: boolean }> = ({ at, to, from = 0, dur = 24, decimals = 0, group = false }) => {
  const frame = useCurrentFrame();
  const v = interpolate(frame, [at, at + dur], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: EASE });
  const s = v.toFixed(decimals);
  return <>{group ? s.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : s}</>;
};

/** Holds the stage from `from` until `to` (frames of the part): fades in, and out just before the next scene. */
export const Scene: React.FC<{ from: number; to: number; children: ReactNode; style?: CSSProperties }> = ({ from, to, children, style }) => {
  const frame = useCurrentFrame();
  if (frame < from - 2 || frame >= to) return null;
  const o = Math.min(ramp(frame, from, 10), 1 - ramp(frame, to - 9, 8));
  const y = (1 - ramp(frame, from, 16)) * 18 - ramp(frame, to - 9, 8) * 12;
  return <div style={{ position: "absolute", inset: 0, opacity: o, transform: `translateY(${y.toFixed(2)}px)`, ...style }}>{children}</div>;
};

export const Glass: React.FC<{ style?: CSSProperties; children?: ReactNode; pad?: number }> = ({ style, children, pad = 40 }) => (
  <div className="glass" style={{ padding: pad, ...style }}>{children}</div>
);

/** The small source caption under a figure. */
export const Source: React.FC<{ children: ReactNode; style?: CSSProperties }> = ({ children, style }) => (
  <p className="src" style={{ margin: 0, ...style }}>{children}</p>
);

export const Arrow: React.FC<{ size?: number; dir?: "right" | "up" | "down"; color?: string; width?: number }> = ({ size = 36, dir = "right", color = C.ink2, width = 2.6 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round"
    style={{ flexShrink: 0, transform: dir === "up" ? "rotate(-90deg)" : dir === "down" ? "rotate(90deg)" : undefined }}>
    <path d="M4 12h16M13 5l7 7-7 7" />
  </svg>
);
export const Check: React.FC<{ size?: number; color?: string }> = ({ size = 30, color = C.low }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
    <path d="M4.5 12.5l5 5L19.5 7" />
  </svg>
);
export const Cross: React.FC<{ size?: number; color?: string }> = ({ size = 30, color = C.critical }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" style={{ flexShrink: 0 }}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);
/** "about equal": two short waves, drawn, at the height of the figure beside it. */
export const Approx: React.FC<{ size?: number; color?: string }> = ({ size = 40, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round" style={{ flexShrink: 0, display: "inline-block", verticalAlign: "middle" }}>
    <path d="M4 9.5c2.5-3 5-3 8 0s5.500 3 8 0M4 15.500c2.500-3 5-3 8 0s5.500 3 8 0" />
  </svg>
);

/** A small bullseye, the mark of a target. */
export const Bullseye: React.FC<{ size?: number; color?: string }> = ({ size = 22, color = C.watch }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.4" style={{ flexShrink: 0 }}>
    <circle cx="12" cy="12" r="9.5" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.2" fill={color} />
  </svg>
);

/** "Measured …": how a KPI gets its number. A filled paper plate. */
export const MeasuredTag: React.FC<{ children: ReactNode; style?: CSSProperties }> = ({ children, style }) => (
  <span className="cap" style={{ fontSize: 21, color: C.paperInk, background: C.paper, borderRadius: 10, padding: "5px 14px", whiteSpace: "nowrap", ...style }}>{children}</span>
);

/** "Target": a proposed goal, never a result. An outlined plate in the watch colour with a bullseye, so it can't be read as a measurement. */
export const TargetTag: React.FC<{ style?: CSSProperties }> = ({ style }) => (
  <span className="cap" style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 21, color: C.watch, border: `2px dashed ${C.watch}`, borderRadius: 10, padding: "3px 12px", whiteSpace: "nowrap", flexShrink: 0, ...style }}>
    <Bullseye size={20} />Target
  </span>
);

/** A target line: the plate, then what the target is. */
export const Target: React.FC<{ at: number; children: ReactNode; size?: number; style?: CSSProperties }> = ({ at, children, size = 28, style }) => (
  <Rise at={at} style={{ display: "flex", alignItems: "baseline", gap: 16, ...style }}>
    <TargetTag style={{ transform: "translateY(-3px)" }} />
    <span style={{ fontSize: size, fontWeight: 600, lineHeight: 1.22 }}>{children}</span>
  </Rise>
);

/** A horizontal bar that grows to `share` (0–1) of its track from frame `at`. */
export const Bar: React.FC<{ at: number; share: number; color?: string; height?: number; dur?: number; track?: boolean }> = ({ at, share, color = C.ice, height = 22, dur = 26, track = true }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ height, borderRadius: height, background: track ? C.raise2 : "transparent", overflow: "hidden", width: "100%" }}>
      <div style={{ height: "100%", width: `${(share * ramp(frame, at, dur) * 100).toFixed(2)}%`, minWidth: frame >= at ? height : 0, borderRadius: height, background: color }} />
    </div>
  );
};
