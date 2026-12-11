// What the painting looks like right now, written by components/scene/painting.tsx every time it paints and read by
// the glass (components/glass-pills.tsx), which redraws the same layers through its lenses.

/** The sheet the land and foreground were painted on, and the zoom each layer is shown at. */
export const SHEET = { w: 2880, h: 1800, horizon: 1090, at: 0.68, land: 1.06, fore: 1.09 };
/** A new still frame was painted (reduced motion, the pause switch): anything that mirrors the painting draws again. */
export const SCENE_EVENT = "shortcast-scene";

import type { Scenery } from "@/lib/scenery";

export type Flake = { x: number; y: number; r: number; v: number; w: number; a: number };

export const scene = {
  /** The live sky is up. Without it the page shows the plain still and the glass falls back to the drawn Pilvi. */
  live: false,
  /** Counts the frames painted, so a reader knows when to fetch the sky again. */
  frame: 0,
  /** The painting's box in the window, css px. */
  w: 0, h: 0,
  /** How far the night versions of land and foreground have faded in, the warm light on the snow, the polar dusk. */
  night: 0, warm: 0, veil: 0,
  /** Each layer's shift in px (pointer and scroll drift). */
  land: [0, 0], fore: [0, 0],
  sky: null as HTMLCanvasElement | null,
  /** The falling snow: the first `flakeCount` of `flakes` are on show, at x, y in shares of the box. */
  flakes: [] as Flake[], flakeCount: 0, flakeBlue: false,
  /** The landscape on show (lib/scenery.ts): the glass loads the same land sheets. */
  scenery: "fi" as Scenery,
};
