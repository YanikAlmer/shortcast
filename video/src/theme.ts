import { Easing, interpolate, spring } from "remotion";

export const W = 1920, H = 1080, FPS = 30;

export const C = {
  night: "#050a1c", ink: "#f4f7ff", ink2: "#d2dcf2", ink3: "#aebbdb",
  line: "rgba(190, 212, 255, 0.16)", line2: "rgba(190, 212, 255, 0.3)", ice: "#a9c8ff",
  raise: "rgba(190, 212, 255, 0.08)", raise2: "rgba(190, 212, 255, 0.14)",
  paper: "#f4f7ff", paperInk: "#0a1230",
  critical: "#ff8f82", high: "#ffab66", watch: "#f3d06a", low: "#86e3c6", violet: "#cdb8ff",
  // Two more hues for the node kinds of the workflow graphs (src/ui/Flow.tsx): data, and a result.
  leaf: "#b9e27a", rose: "#ff9ccf",
};

/** The landing's --ease: fast out, long settle. */
export const EASE = Easing.bezier(0.16, 1, 0.3, 1);
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** 0 → 1 from `at` over `dur` frames, on the landing's ease. */
export const ramp = (frame: number, at: number, dur = 20) => interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: EASE });
/** The landing's --spring: overshoots a little and settles. */
export const pop = (frame: number, at: number) => spring({ frame: frame - at, fps: FPS, config: { damping: 12, stiffness: 150, mass: 0.7 } });
/** A spring without overshoot, for things that move across the frame. */
export const glide = (frame: number, at: number) => spring({ frame: frame - at, fps: FPS, config: { damping: 200, stiffness: 90, mass: 0.9 } });
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
