"use client";

import { useEffect, useRef } from "react";
import { onFrame } from "@/components/frame";
import { isStill, onMotionChange } from "@/components/motion";
import { scene, SCENE_EVENT, SHEET } from "./state";

// Life in the village, drawn on a canvas inside the land layer: it moves and scales with the painting, the foreground
// (grass, rowan, near spruce) stands in front of it, and the polar dusk dims it with everything else.
// Everything here is placed in the painting's own pixels (the 2880 × 1800 sheet), on the open snow below the village:
//   a reindeer sleigh crossing the field, a husky team on the far side, a moose at the edge of the forest, a few
//   reindeer grazing, villagers walking, one with a lantern after dark, and the Finnish flag by the church.
// Figures shrink toward the horizon, so the far ones read as far. With reduced motion, or the page's pause switch,
// one still frame is drawn and nothing moves.

export type C = CanvasRenderingContext2D;
export const TAU = Math.PI * 2;
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

// How big a figure stands at a height on the sheet: smaller toward the fells, but never so small it reads as a speck.
const sizeAt = (y: number) => 1.7 * (0.5 + 0.5 * clamp01((y - 1150) / 350));

// Colours of the painting's night and its blue noon, mixed by how far night has fallen.
export type Rgb = [number, number, number];
export const mix = (a: Rgb, b: Rgb, k: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(" ")})`;
const COL = {
  ink: [[46, 52, 92], [22, 27, 62]],
  coat1: [[170, 60, 52], [96, 40, 52]],
  coat2: [[205, 160, 70], [112, 88, 60]],
  coat3: [[70, 110, 150], [36, 56, 96]],
  deer: [[110, 84, 66], [56, 46, 52]],
  deerLight: [[214, 204, 196], [120, 122, 150]],
  moose: [[66, 50, 44], [30, 26, 38]],
  husky: [[150, 156, 176], [84, 90, 122]],
  huskyLight: [[236, 238, 246], [150, 160, 196]],
  wood: [[150, 58, 46], [76, 38, 48]],
  shadow: [[40, 50, 110], [10, 14, 50]],
  pole: [[238, 240, 250], [132, 138, 182]],
  gold: [[226, 182, 92], [128, 108, 84]],
  flagBlue: [[0, 53, 128], [22, 30, 84]],
  flagWhite: [[255, 255, 255], [160, 166, 212]],
} satisfies Record<string, [Rgb, Rgb]>;
export type Paint = Record<keyof typeof COL, string>;

export function legs(c: C, x: number, y: number, top: number, spread: number, swing: number, w: number) {
  c.lineWidth = w;
  c.beginPath();
  c.moveTo(x - spread, y - top); c.lineTo(x - spread + swing, y);
  c.moveTo(x + spread, y - top); c.lineTo(x + spread - swing, y);
  c.stroke();
}
export function shadow(c: C, p: Paint, x: number, y: number, rx: number) {
  c.fillStyle = p.shadow;
  c.globalAlpha *= 0.35;
  c.beginPath(); c.ellipse(x, y + 1, rx, rx * 0.22, 0, 0, TAU); c.fill();
  c.globalAlpha /= 0.35;
}

/** A villager, feet at (0, 0), facing +x. `phase` turns the stride, `coat` and `hat` are their colours. */
export function person(c: C, p: Paint, phase: number, coat: string, hat: string, lantern: number, sitting = false) {
  const swing = Math.sin(phase) * 4.5, bob = Math.abs(Math.cos(phase)) * 1.2;
  if (!sitting) { shadow(c, p, 0, 0, 9); c.strokeStyle = p.ink; c.lineCap = "round"; legs(c, 0, 0, 19, 2.6, swing, 3.4); }
  c.fillStyle = coat;
  c.beginPath(); c.roundRect(-6, -38 - bob, 12, 21, 5); c.fill();
  c.fillStyle = p.ink;
  c.beginPath(); c.arc(0.5, -42.5 - bob, 4.6, 0, TAU); c.fill();
  c.fillStyle = hat;
  c.beginPath(); c.ellipse(0.5, -45.5 - bob, 5.2, 3.2, 0, Math.PI, TAU); c.fill();
  c.beginPath(); c.arc(0.5, -49 - bob, 1.6, 0, TAU); c.fill();
  // The arm with the lantern, and its light after dark.
  c.strokeStyle = coat; c.lineWidth = 3;
  c.beginPath(); c.moveTo(3, -34 - bob); c.lineTo(7 + swing * 0.3, -24 - bob); c.stroke();
  if (lantern > 0.02) {
    const lx = 8 + swing * 0.3, ly = -21 - bob;
    const g = c.createRadialGradient(lx, ly, 0, lx, ly, 26);
    g.addColorStop(0, `rgba(255, 214, 120, ${0.55 * lantern})`);
    g.addColorStop(1, "rgba(255, 214, 120, 0)");
    c.fillStyle = g; c.beginPath(); c.arc(lx, ly, 26, 0, TAU); c.fill();
    c.fillStyle = `rgba(255, 226, 150, ${lantern})`; c.beginPath(); c.arc(lx, ly, 2.4, 0, TAU); c.fill();
  }
}

/** A reindeer, hooves at (0, 0), facing +x. `graze` lowers the head (0 up … 1 in the snow). */
function reindeer(c: C, p: Paint, phase: number, graze = 0) {
  const sw = Math.sin(phase) * 5;
  shadow(c, p, 0, 0, 18);
  c.strokeStyle = p.deer; c.lineCap = "round";
  legs(c, -10, 0, 15, 1.6, sw, 2.6);
  legs(c, 10, 0, 15, 1.6, -sw, 2.6);
  c.fillStyle = p.deer;
  c.beginPath(); c.ellipse(0, -20, 15, 7.5, 0, 0, TAU); c.fill();
  c.fillStyle = p.deerLight;
  c.beginPath(); c.ellipse(-1, -15, 10, 3, 0, 0, TAU); c.fill();
  c.beginPath(); c.ellipse(-15, -22, 3, 3.5, 0, 0, TAU); c.fill();
  // Neck and head, lowered toward the snow when grazing.
  const hx = 17 + graze * 4, hy = -33 + graze * 26;
  c.strokeStyle = p.deer; c.lineWidth = 6;
  c.beginPath(); c.moveTo(11, -23); c.lineTo(hx, hy); c.stroke();
  c.fillStyle = p.deer;
  c.beginPath(); c.ellipse(hx + 3, hy + 1.5, 5.5, 3.2, 0.35 + graze * 0.8, 0, TAU); c.fill();
  c.fillStyle = p.deerLight;
  c.beginPath(); c.ellipse(hx - 1, hy + 4, 3.2, 3, 0, 0, TAU); c.fill();
  // Antlers.
  c.strokeStyle = p.ink; c.lineWidth = 1.6;
  c.beginPath();
  for (const s of [-1, 1]) {
    const ax = hx - 1 + s * 1.5, ay = hy - 2;
    c.moveTo(ax, ay); c.quadraticCurveTo(ax - 7, ay - 9, ax - 3, ay - 17);
    c.moveTo(ax - 4.5, ay - 8); c.lineTo(ax + 2, ay - 12);
    c.moveTo(ax - 5, ay - 13); c.lineTo(ax - 10, ay - 16);
  }
  c.stroke();
}

/** A moose, hooves at (0, 0), facing +x: tall legs, a hump, a long head and broad antlers. */
function moose(c: C, p: Paint, phase: number) {
  const sw = Math.sin(phase) * 6;
  shadow(c, p, 0, 0, 26);
  c.strokeStyle = p.moose; c.lineCap = "round";
  legs(c, -15, 0, 26, 2, sw, 3.6);
  legs(c, 14, 0, 26, 2, -sw, 3.6);
  c.fillStyle = p.moose;
  c.beginPath(); c.ellipse(0, -34, 21, 11, 0, 0, TAU); c.fill();
  c.beginPath(); c.ellipse(11, -42, 10, 7, -0.3, 0, TAU); c.fill(); // the hump
  c.beginPath(); c.moveTo(18, -40); c.quadraticCurveTo(28, -44, 31, -38); c.lineTo(36, -26); c.lineTo(30, -24); c.lineTo(22, -30); c.fill();
  c.beginPath(); c.ellipse(26, -30, 3, 6, 0, 0, TAU); c.fill(); // the bell
  // Palmate antlers.
  c.beginPath();
  c.moveTo(28, -42); c.quadraticCurveTo(20, -54, 12, -52); c.lineTo(15, -56); c.lineTo(20, -55); c.lineTo(22, -59); c.lineTo(26, -54); c.lineTo(30, -44);
  c.moveTo(30, -42); c.quadraticCurveTo(38, -54, 44, -50); c.lineTo(42, -55); c.lineTo(38, -56); c.lineTo(37, -59); c.lineTo(33, -54); c.lineTo(31, -44);
  c.fill();
}

/** A husky, paws at (0, 0), facing +x. */
function husky(c: C, p: Paint, phase: number) {
  const sw = Math.sin(phase) * 3.5, bound = Math.abs(Math.sin(phase)) * 1.5;
  c.strokeStyle = p.husky; c.lineCap = "round";
  legs(c, -5, 0, 7, 0.9, sw, 1.8);
  legs(c, 5, 0, 7, 0.9, -sw, 1.8);
  c.fillStyle = p.husky;
  c.beginPath(); c.ellipse(0, -9 - bound, 8, 3.8, 0, 0, TAU); c.fill();
  c.fillStyle = p.huskyLight;
  c.beginPath(); c.ellipse(0, -7.5 - bound, 6, 1.8, 0, 0, TAU); c.fill();
  c.fillStyle = p.husky;
  c.beginPath(); c.ellipse(9, -12 - bound, 3.6, 2.8, 0, 0, TAU); c.fill();
  c.beginPath(); c.moveTo(8, -14 - bound); c.lineTo(9, -18 - bound); c.lineTo(11, -14.5 - bound); c.fill(); // ear
  c.fillStyle = p.huskyLight;
  c.beginPath(); c.ellipse(11.5, -11 - bound, 2, 1.4, 0, 0, TAU); c.fill();
  c.strokeStyle = p.husky; c.lineWidth = 2.2;
  c.beginPath(); c.moveTo(-7.5, -10 - bound); c.quadraticCurveTo(-12, -16, -8, -17 - bound); c.stroke(); // curled tail
}

/** A sled: runners and a basket, its back at x = 0, facing +x. */
function sled(c: C, p: Paint, len: number, h: number) {
  c.strokeStyle = p.ink; c.lineWidth = 1.6;
  c.beginPath(); c.moveTo(-2, 0); c.lineTo(len, 0); c.quadraticCurveTo(len + 5, 0, len + 6, -4); c.stroke();
  c.fillStyle = p.wood;
  c.beginPath(); c.moveTo(0, -3); c.lineTo(len - 2, -3); c.lineTo(len + 2, -h); c.lineTo(2, -h); c.closePath(); c.fill();
}

/** One figure or group on the sheet. `p` holds COL and any colours the cast adds (Life `colors`), mixed for the hour. */
export type Actor = { draw: (c: C, p: Paint & Record<string, string>, t: number, night: number) => void };

// Walk back and forth between x0 and x1 at `speed` px/s (sheet px, at full size), pausing `rest` s at each end.
export function pace(t: number, x0: number, x1: number, speed: number, rest: number, offset = 0) {
  const run = Math.abs(x1 - x0) / speed, loop = 2 * (run + rest);
  const k = ((t + offset) % loop + loop) % loop;
  if (k < run) return { x: x0 + (x1 - x0) * (k / run), dir: Math.sign(x1 - x0), moving: true, dist: k * speed };
  if (k < run + rest) return { x: x1, dir: Math.sign(x1 - x0), moving: false, dist: run * speed };
  if (k < 2 * run + rest) return { x: x1 + (x0 - x1) * ((k - run - rest) / run), dir: Math.sign(x0 - x1), moving: true, dist: (k - rest) * speed };
  return { x: x0, dir: Math.sign(x0 - x1), moving: false, dist: 2 * run * speed };
}
// Cross from x0 to x1 once every `period` s; between crossings, out of sight.
export function cross(t: number, x0: number, x1: number, period: number, offset = 0) {
  const k = (((t + offset) % period) + period) % period / period;
  return { x: x0 + (x1 - x0) * k, dir: Math.sign(x1 - x0), dist: Math.abs(x1 - x0) * k };
}
export function at(c: C, x: number, y: number, dir: number, fn: (s: number) => void, alpha = 1) {
  const s = sizeAt(y);
  c.save();
  c.globalAlpha = alpha;
  c.translate(x, y);
  c.scale(s * dir, s);
  fn(s);
  c.restore();
}
// A flag, painted once per colour on a small canvas, then drawn in strips that wave away from the pole at (0, 0).
const cloths = new Map<string, { canvas: HTMLCanvasElement; key: string }>();
export function cloth(c: C, id: string, w: number, h: number, key: string, paint: (f: C) => void, t: number) {
  let sheet = cloths.get(id);
  if (!sheet || sheet.key !== key) {
    const canvas = sheet?.canvas ?? document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    paint(canvas.getContext("2d")!);
    sheet = { canvas, key };
    cloths.set(id, sheet);
  }
  const strips = 12, sw = w / strips, a = c.globalAlpha;
  for (let i = 0; i < strips; i++) {
    const k = i / strips, dy = Math.sin(t * 3.2 - i * 0.55) * h * 0.11 * k;
    c.globalAlpha = a * (0.86 + 0.14 * Math.cos(t * 3.2 - i * 0.55));
    c.drawImage(sheet.canvas, i * sw, 0, sw + 0.6, h, i * sw, dy, sw + 0.6, h);
  }
  c.globalAlpha = a;
}
/** A white flagpole standing at (x, y) on the sheet, `h` high, with a gilt ball on top. */
export function flagpole(c: C, p: Paint, x: number, y: number, h: number) {
  shadow(c, p, x, y, 7);
  c.strokeStyle = p.pole; c.lineWidth = 4; c.lineCap = "round";
  c.beginPath(); c.moveTo(x, y); c.lineTo(x, y - h); c.stroke();
  c.fillStyle = p.gold; c.beginPath(); c.arc(x, y - h - 3, 4, 0, TAU); c.fill();
}
// The Finnish flag: a blue Nordic cross on white, 18 × 11.
const FI_POLE: [number, number, number] = [1722, 1404, 290];
function finnishFlag(c: C, p: Paint, t: number) {
  const W = 90, H = 55;
  cloth(c, "fi", W, H, p.flagBlue + p.flagWhite, (f) => {
    f.fillStyle = p.flagWhite; f.fillRect(0, 0, W, H);
    f.fillStyle = p.flagBlue; f.fillRect(W * 5 / 18, 0, W * 3 / 18, H); f.fillRect(0, H * 4 / 11, W, H * 3 / 11);
  }, t);
}

export const fade = (x: number, a: number, b: number, edge = 120) => clamp01(Math.min(x - a, b - x) / edge);

const ACTORS: Actor[] = [
  // The moose, at the edge of the forest on the left, in no hurry.
  { draw: (c, p, t) => { const m = pace(t, 330, 980, 22, 9, 4); at(c, m.x, 1196, m.dir, () => moose(c, p, m.moving ? m.dist / 9 : 0)); } },
  // Three reindeer grazing below the trees.
  ...[0, 1, 2].map((i): Actor => ({
    draw: (c, p, t) => {
      const m = pace(t, 470 + i * 70, 560 + i * 95, 9 + i * 2, 6 + i * 3, i * 7);
      const graze = m.moving ? 0 : 0.5 + 0.5 * Math.sin(t * 0.6 + i * 2);
      at(c, m.x, 1236 + i * 14, m.dir, () => reindeer(c, p, m.moving ? m.dist / 7 : 0, clamp01(graze)));
    },
  })),
  // A husky team on the far side of the field, there and back.
  {
    draw: (c, p, t, night) => {
      const m = pace(t, -160, 1120, 120, 14, 20);
      const y = 1312;
      at(c, m.x, y, m.dir, () => {
        const ph = m.moving ? m.dist / 5 : 0;
        sled(c, p, 26, 9);
        c.save(); c.translate(-4, 0); person(c, p, 0.4, p.coat3, p.coat1, night * 0.8); c.restore();
        c.strokeStyle = p.ink; c.lineWidth = 0.9;
        c.beginPath(); c.moveTo(32, -5); c.lineTo(88, -9); c.stroke();
        for (let i = 0; i < 4; i++) { c.save(); c.translate(42 + (i >> 1) * 22, (i & 1) * 3); husky(c, p, ph + i * 1.7); c.restore(); }
      }, fade(m.x, -160, 1120, 160));
    },
  },
  // The Finnish flag by the church, against the dark of the spruce.
  {
    draw: (c, p, t) => {
      const [x, y, h] = FI_POLE;
      flagpole(c, p, x, y, h);
      c.save(); c.translate(x + 2, y - h + 2); finnishFlag(c, p, t); c.restore();
    },
  },
  // Villagers by the pharmacy.
  { draw: (c, p, t) => { const m = pace(t, 1520, 2140, 26, 5, 0); at(c, m.x, 1446, m.dir, () => person(c, p, m.moving ? m.dist / 7 : 0, p.coat2, p.coat1, 0)); } },
  { draw: (c, p, t) => { const m = pace(t, 2230, 1610, 24, 7, 11); at(c, m.x, 1458, m.dir, () => person(c, p, m.moving ? m.dist / 7 : 0, p.coat1, p.coat3, 0)); } },
  // Someone on the trail across the field, with a lantern after dark.
  { draw: (c, p, t, night) => { const m = pace(t, 1660, 700, 28, 10, 30); at(c, m.x, 1528 - (1660 - m.x) * 0.04, m.dir, () => person(c, p, m.moving ? m.dist / 7 : 0, p.coat3, p.coat2, night)); } },
  // The reindeer sleigh, crossing the near field now and then, the driver with a lantern after dark.
  {
    draw: (c, p, t, night) => {
      const m = cross(t, -420, 3280, 95, 55);
      const y = 1488 + Math.sin(m.x / 400) * 8;
      at(c, m.x, y, 1, () => {
        const ph = m.dist / 9;
        sled(c, p, 40, 15);
        c.save(); c.translate(14, -6); person(c, p, 0, p.coat1, p.coat2, night, true); c.restore();
        c.strokeStyle = p.ink; c.lineWidth = 1;
        c.beginPath(); c.moveTo(44, -10); c.lineTo(66, -22); c.moveTo(44, -10); c.lineTo(100, -22); c.stroke();
        c.save(); c.translate(78, 0); reindeer(c, p, ph); c.restore();
        c.save(); c.translate(112, -2); reindeer(c, p, ph + 1.3); c.restore();
      });
    },
  },
];

/**
 * The canvas of figures. By default the Finnish village's; another scenery passes its own `actors` and the colours
 * they add to COL (components/scene/swiss-life.tsx). Both should be constants: a new list starts the canvas again.
 */
export function Life({ actors = ACTORS, colors }: { actors?: Actor[]; colors?: Record<string, [Rgb, Rgb]> } = {}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current, c = canvas?.getContext("2d");
    if (!canvas || !c) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const still = () => reduced.matches || isStill();
    let w = 0, h = 0, dpr = 1, t = 30, last = 0, stop: (() => void) | null = null;

    const size = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
    };
    const draw = () => {
      // The sheet under object-fit: cover, held at 68 % across (see .scene-art), as the painted layers are.
      const s = Math.max(w / SHEET.w, h / SHEET.h);
      const ox = (w - SHEET.w * s) * SHEET.at, oy = (h - SHEET.h * s) / 2;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, canvas.width, canvas.height);
      c.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy);
      const night = clamp01(scene.night);
      const p = Object.fromEntries(Object.entries({ ...COL, ...colors }).map(([k, [day, dark]]) => [k, mix(day, dark, night)])) as Paint & Record<string, string>;
      for (const a of actors) a.draw(c, p, t, night);
    };
    const tick = (ms: number) => {
      const dt = last ? Math.min(0.1, (ms - last) / 1000) : 0;
      last = ms;
      if (document.hidden) return;
      t += dt;
      draw();
    };
    const sync = () => {
      stop?.(); stop = null; last = 0;
      if (still()) draw();
      else stop = onFrame(tick, 1);
    };
    const ro = new ResizeObserver(() => { size(); draw(); });
    ro.observe(canvas);
    size();
    sync();
    const offMotion = onMotionChange(sync);
    reduced.addEventListener("change", sync);
    addEventListener(SCENE_EVENT, draw);
    return () => {
      stop?.();
      ro.disconnect();
      offMotion();
      reduced.removeEventListener("change", sync);
      removeEventListener(SCENE_EVENT, draw);
    };
  }, [actors, colors]);

  return <canvas ref={ref} aria-hidden="true" className="scene-life" />;
}
