// The painting at a moment, as numbers, and where it stands on the page. scene/Painting.tsx paints from these and
// leaves them here each time it paints; the liquid glass (scene/glass.ts) reads them in the same frame and paints the
// same layers again inside its lenses. As on the landing (web/components/scene/state.ts), except that here every
// number is a function of the frame, so any frame renders the same on any tab.
import { random } from "remotion";
import { H, W } from "../theme";
import { lookOf, type Stage } from "./sky-shader";

/** The sheet the land and the foreground were painted on, the share of the spare width object-fit: cover leaves on the left (object-position 68%), and the zoom each layer is shown at. */
export const SHEET = { w: 2880, h: 1800, horizon: 1090, at: 0.68, land: 1.06, fore: 1.09 };

/** Where object-fit: cover lays the sheet in the frame, before a layer's zoom: left, top, width, height. */
const cover = Math.max(W / SHEET.w, H / SHEET.h);
export const COVER = { x: (W - SHEET.w * cover) * SHEET.at, y: (H - SHEET.h * cover) / 2, w: SHEET.w * cover, h: SHEET.h * cover };

export type Flake = { x: number; y: number; r: number; v: number; w: number; a: number };
/** The snow: each flake from its own seed. The first `flakes` of them (paintingAt) are falling. */
export const FLAKES: Flake[] = Array.from({ length: 190 }, (_, i) => ({
  x: random(`fx${i}`), y: random(`fy${i}`), r: 0.8 + random(`fr${i}`) * 2.2, v: 0.05 + random(`fv${i}`) * 0.09,
  w: random(`fw${i}`) * 6.28, a: 0.45 + random(`fa${i}`) * 0.5,
}));
const wrap = (v: number, span: number) => ((v % span) + span) % span;
/** Where a flake is at the painting's clock `t` (px of the frame), and the radius it is drawn at. Snow comes with the front, on a wind from the east. */
export const flakeAt = (f: Flake, t: number) => ({
  x: (wrap(f.x - (0.035 + f.r * 0.012) * t + Math.sin(t * 0.9 + f.w) * 0.004 + 0.02, 1.04) - 0.02) * W,
  y: (wrap(f.y + f.v * t * (0.7 + f.r * 0.25) + 0.02, 1.04) - 0.02) * H,
  r: f.r * 1.25,
});

/** The painting under the weather `stage`, `time` seconds into the video. */
export function paintingAt(stage: Stage, time: number) {
  const { night, warm, veil } = lookOf(stage);
  // A slow drift of the camera: the foreground moves most, as on the landing under the pointer.
  const px = Math.sin(time * 0.045), py = Math.cos(time * 0.031);
  return {
    /** The clock the sky and the snow run on. */
    t: 20 + time,
    night, warm, veil,
    /** Each layer's shift, px. It is zoomed by SHEET.land or SHEET.fore about the middle of the frame. */
    land: [-px * 8, -py * 3] as [number, number],
    fore: [-px * 24, -py * 8] as [number, number],
    /** How many of FLAKES are falling, and whether they take the blue of the night. */
    flakes: Math.round(FLAKES.length * Math.min(1, Math.max(0, stage.snow))),
    flakeBlue: stage.dusk > 0.6,
  };
}
export type PaintingNow = ReturnType<typeof paintingAt>;

/** The painting as last painted: its box on the page, the live sky (null without WebGL), and the numbers of that frame. */
export const scene = {
  root: null as HTMLElement | null,
  sky: null as HTMLCanvasElement | null,
  /** Counts the skies painted, so the glass knows when to fetch the sky again. */
  frame: 0,
  now: null as PaintingNow | null,
};
