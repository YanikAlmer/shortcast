"use client";

import { at, clamp01, cloth, cross, fade, Life, pace, person, TAU, type Actor, type C, type Rgb } from "./life";

// Life in the Swiss scenery (lib/scenery.ts), drawn by the same canvas as the Finnish village (life.tsx) on the
// Swiss land sheet (public/art/ch, painted by scripts/swiss-art.mjs). Places are in the sheet's own pixels
// (2880 × 1800), which is the art's 2000 × 1250 times 1.44:
//   two gondolas on the cable car, a red train over the viaduct, skiers down the left slopes, skaters on the frozen
//   lake, smoke from the chimneys, the flag by the church, villagers and a dog on the street, a paraglider by day.

const COLORS: Record<string, [Rgb, Rgb]> = {
  train: [[200, 42, 40], [92, 36, 62]],
  trainDark: [[120, 30, 34], [52, 24, 48]],
  roofGrey: [[190, 194, 214], [76, 82, 132]],
  glass: [[128, 140, 196], [255, 214, 112]],
  gondola: [[214, 58, 46], [96, 38, 64]],
  smoke: [[214, 218, 242], [128, 136, 196]],
  flagRed: [[218, 41, 28], [118, 40, 72]],
  flagWhite: [[255, 255, 255], [160, 166, 212]],
  trail: [[150, 158, 222], [64, 72, 156]],
  dog: [[34, 30, 40], [18, 18, 34]],
  dogTan: [[176, 102, 56], [84, 54, 56]],
  dogWhite: [[244, 242, 248], [140, 146, 190]],
  wing1: [[240, 92, 64], [110, 50, 80]],
  wing2: [[248, 196, 70], [120, 100, 80]],
};

// ---- paths on the sheet ----
/** The cable, from the valley station up to the top station. */
const CABLE: [number, number][] = [[1267, 1339], [922, 1094], [662, 950], [432, 850]];
const SEGS = CABLE.slice(1).map((b, i) => { const a = CABLE[i]; return { a, b, len: Math.hypot(b[0] - a[0], b[1] - a[1]) }; });
const CABLE_LEN = SEGS.reduce((s, g) => s + g.len, 0);
function onCable(u: number) {
  let d = clamp01(u) * CABLE_LEN;
  for (const g of SEGS) {
    if (d <= g.len) { const k = d / g.len; return [g.a[0] + (g.b[0] - g.a[0]) * k, g.a[1] + (g.b[1] - g.a[1]) * k]; }
    d -= g.len;
  }
  return CABLE[CABLE.length - 1];
}
// The chimney tops, as scripts/swiss-art.mjs prints them.
const CHIMNEYS: [number, number][] = [[1453, 1196], [1637, 1211], [2547, 1196], [2736, 1218], [2417, 1182], [2189, 1120]];
const POLE: [number, number] = [1800, 1183];
const RAIL = 1254;
const TRAIN_CARS = 3, TRAIN_LEN = TRAIN_CARS * 96 - 4;

// ---- figures ----
/** A gondola hanging from the cable at (0, 0): the hanger, the cabin, windows lit after dark. */
function gondola(c: C, p: Record<string, string>, sway: number) {
  c.rotate(sway);
  c.strokeStyle = p.ink; c.lineWidth = 2;
  c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 16); c.moveTo(-6, 0); c.lineTo(6, 0); c.stroke();
  c.fillStyle = p.roofGrey;
  c.beginPath(); c.roundRect(-17, 15, 34, 5, 2); c.fill();
  c.fillStyle = p.gondola;
  c.beginPath(); c.roundRect(-16, 19, 32, 24, 4); c.fill();
  c.fillStyle = p.glass;
  c.fillRect(-12, 23, 10, 9); c.fillRect(2, 23, 10, 9);
}

/** A train of `cars` red cars, its back at x = 0 on the rail, facing +x. */
function train(c: C, p: Record<string, string>, cars: number, night: number) {
  const L = 92, H = 30;
  for (let i = 0; i < cars; i++) {
    const x = i * (L + 4);
    c.fillStyle = p.ink;
    c.beginPath(); c.arc(x + 16, -3, 4.5, 0, TAU); c.arc(x + L - 16, -3, 4.5, 0, TAU); c.fill();
    c.fillStyle = p.train;
    c.beginPath(); c.roundRect(x, -H - 4, L, H, i === cars - 1 ? [4, 14, 4, 4] : 4); c.fill();
    c.fillStyle = p.trainDark; c.fillRect(x, -10, L, 4);
    c.fillStyle = p.roofGrey; c.beginPath(); c.roundRect(x + 3, -H - 8, L - 6, 5, 2); c.fill();
    c.fillStyle = p.glass;
    for (let k = 0; k < 5; k++) c.fillRect(x + 8 + k * 16, -H + 2, 11, 10);
    if (night > 0.3) {
      c.globalAlpha *= 0.35 * night; c.fillStyle = "rgb(255 214 120)";
      c.beginPath(); c.roundRect(x + 4, -H - 2, L - 8, 18, 6); c.fill();
      c.globalAlpha /= 0.35 * night;
    }
  }
  // the pantograph on the engine, and its headlight
  const e = (cars - 1) * (L + 4);
  c.strokeStyle = p.ink; c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(e + 30, -H - 8); c.lineTo(e + 42, -H - 20); c.lineTo(e + 54, -H - 8); c.moveTo(e + 34, -H - 20); c.lineTo(e + 50, -H - 20); c.stroke();
  c.fillStyle = night > 0.3 ? "rgb(255 226 150)" : p.roofGrey;
  c.beginPath(); c.arc(e + L - 3, -14, 3, 0, TAU); c.fill();
}

/** A skier, skis on the snow at (0, 0), facing +x, leaning into the turn. */
function skier(c: C, p: Record<string, string>, coat: string, lean: number) {
  c.rotate(lean);
  c.strokeStyle = p.ink; c.lineCap = "round"; c.lineWidth = 1.6;
  c.beginPath(); c.moveTo(-9, 0); c.lineTo(11, 0); c.moveTo(-8, 2); c.lineTo(12, 2); c.stroke(); // skis
  c.lineWidth = 2.4; c.beginPath(); c.moveTo(-1, -1); c.lineTo(1, -8); c.moveTo(3, -1); c.lineTo(2, -8); c.stroke(); // legs
  c.fillStyle = coat; c.beginPath(); c.ellipse(2, -12, 3.6, 5.2, 0.35, 0, TAU); c.fill();
  c.fillStyle = p.ink; c.beginPath(); c.arc(4.5, -18.5, 2.6, 0, TAU); c.fill();
  c.lineWidth = 1; c.beginPath(); c.moveTo(4, -11); c.lineTo(-4, -2); c.moveTo(1, -11); c.lineTo(9, -3); c.stroke(); // poles
}

/** A Bernese mountain dog, paws at (0, 0), facing +x. */
function dog(c: C, p: Record<string, string>, phase: number) {
  const sw = Math.sin(phase) * 3;
  c.strokeStyle = p.dogTan; c.lineCap = "round"; c.lineWidth = 2.2;
  c.beginPath(); c.moveTo(-6, -6); c.lineTo(-6 + sw, 0); c.moveTo(6, -6); c.lineTo(6 - sw, 0); c.stroke();
  c.fillStyle = p.dog; c.beginPath(); c.ellipse(0, -10, 10, 5, 0, 0, TAU); c.fill();
  c.fillStyle = p.dogWhite; c.beginPath(); c.ellipse(8, -9, 3, 3.5, 0, 0, TAU); c.fill();
  c.fillStyle = p.dog; c.beginPath(); c.ellipse(11, -15, 4, 3.4, 0, 0, TAU); c.fill();
  c.fillStyle = p.dogTan; c.beginPath(); c.ellipse(14, -14, 2, 1.6, 0, 0, TAU); c.fill();
  c.strokeStyle = p.dog; c.lineWidth = 2.6; c.beginPath(); c.moveTo(-9, -11); c.quadraticCurveTo(-15, -12, -16, -7); c.stroke();
}

// The Swiss flag: a white cross on red, square.
function flag(c: C, p: Record<string, string>, t: number) {
  const S = 44;
  cloth(c, "ch", S, S, p.flagRed + p.flagWhite, (f) => {
    f.fillStyle = p.flagRed; f.fillRect(0, 0, S, S);
    f.fillStyle = p.flagWhite; f.fillRect(S * 0.4, S * 0.18, S * 0.2, S * 0.64); f.fillRect(S * 0.18, S * 0.4, S * 0.64, S * 0.2);
  }, t);
}

/** A skier going down a slope from `top` to `bottom` in long turns, leaving a track; then back up out of sight. */
function slope(top: [number, number], bottom: [number, number], period: number, offset: number, coat: "coat1" | "coat2" | "coat3"): Actor {
  const where = (k: number) => {
    const x = top[0] + (bottom[0] - top[0]) * k + Math.sin(k * TAU * 2.5) * 34 * (1 - k * 0.3);
    return [x, top[1] + (bottom[1] - top[1]) * k] as const;
  };
  return {
    draw: (c, p, t) => {
      const k = ((t + offset) % period) / period;
      const alpha = clamp01(Math.min(k / 0.06, (1 - k) / 0.08));
      // the track: where the skier has been
      c.save();
      c.globalAlpha = alpha * 0.55;
      c.strokeStyle = p.trail; c.lineWidth = 1.8; c.lineCap = "round";
      c.beginPath();
      for (let j = 0; j <= 40; j++) { const [x, y] = where((k * j) / 40); if (j) c.lineTo(x, y); else c.moveTo(x, y); }
      c.stroke();
      c.restore();
      const [x, y] = where(k), [x2] = where(Math.min(1, k + 0.01));
      c.save();
      c.globalAlpha = alpha;
      c.translate(x, y);
      c.scale(x2 >= x ? 1.15 : -1.15, 1.15);
      skier(c, p, p[coat], Math.cos(k * TAU * 2.5) * 0.25);
      c.restore();
    },
  };
}

const ACTORS: Actor[] = [
  // Smoke from the chimneys, leaning with the wind.
  {
    draw: (c, p, t) => {
      c.fillStyle = p.smoke;
      CHIMNEYS.forEach(([cx, cy], n) => {
        for (let i = 0; i < 7; i++) {
          const age = ((t * 0.09 + i / 7 + n * 0.13) % 1);
          c.globalAlpha = (1 - age) * 0.55 * clamp01(age * 8);
          c.beginPath();
          c.arc(cx - age * 70 + Math.sin(t * 0.8 + i + n) * 5 * age, cy - age * 150, 7 + age * 22, 0, TAU);
          c.fill();
        }
      });
      c.globalAlpha = 1;
    },
  },
  // The two gondolas, one going up while the other comes down, resting a while at each station.
  ...[0, 1].map((i): Actor => ({
    draw: (c, p, t) => {
      const loop = 70, k = (((t + i * loop / 2) % loop) + loop) % loop / loop;
      // up in the first half of the loop, down in the second, a pause of a tenth at each end
      const u = k < 0.5 ? clamp01((k - 0.05) / 0.4) : 1 - clamp01((k - 0.55) / 0.4);
      const ease = u * u * (3 - 2 * u);
      const [x, y] = onCable(ease);
      c.save();
      c.translate(x, y);
      gondola(c, p, Math.sin(t * 1.3 + i) * 0.05);
      c.restore();
    },
  })),
  // The red train: in from the left over the viaduct, a stop at the station, and back out.
  {
    draw: (c, p, t, night) => {
      // `m.x` is the left end of the train either way, so it does not jump when it turns round at the station.
      const m = pace(t, -520, 1000, 70, 14, 8);
      const y = m.x > 988 ? RAIL + (m.x - 988) * 0.03 : RAIL;
      c.save();
      c.globalAlpha = fade(m.x, -520, 3000, 200);
      c.translate(m.x + (m.dir < 0 ? TRAIN_LEN : 0), y);
      c.scale(m.dir, 1);
      train(c, p, TRAIN_CARS, night);
      c.restore();
    },
  },
  // Skiers down the slopes on the left.
  slope([290, 870], [168, 1110], 34, 0, "coat1"),
  slope([700, 935], [585, 1120], 29, 11, "coat3"),
  slope([262, 900], [150, 1120], 41, 22, "coat2"),
  // Two skaters going round on the lake.
  ...[0, 1].map((i): Actor => ({
    draw: (c, p, t, night) => {
      const a = t * (0.16 + i * 0.05) + i * 2.4;
      const x = 605 + Math.cos(a) * (300 - i * 90), y = 1378 + Math.sin(a) * (36 - i * 10);
      const dir = -Math.sin(a) >= 0 ? 1 : -1;
      // smaller than at() would draw them: the lake lies further off than the street
      c.save(); c.translate(x, y); c.scale(dir, 1); c.rotate(0.12);
      person(c, p, t * 2.2 + i, i ? p.coat1 : p.coat2, i ? p.coat3 : p.coat1, night * 0.6);
      c.restore();
    },
  })),
  // The flag on its pole.
  { draw: (c, p, t) => { c.save(); c.translate(POLE[0] + 2, POLE[1]); flag(c, p, t); c.restore(); } },
  // On the street: someone walking a Bernese dog, and two more villagers, a lantern after dark.
  {
    draw: (c, p, t, night) => {
      const m = pace(t, 1480, 1840, 24, 6, 3);
      at(c, m.x, 1436, m.dir, () => {
        person(c, p, m.moving ? m.dist / 7 : 0, p.coat3, p.coat1, night);
        c.strokeStyle = p.ink; c.lineWidth = 0.9; c.beginPath(); c.moveTo(6, -26); c.lineTo(22, -13); c.stroke();
        c.save(); c.translate(26, 0); dog(c, p, m.moving ? m.dist / 4 : 0); c.restore();
      });
    },
  },
  { draw: (c, p, t) => { const m = pace(t, 2620, 2290, 22, 8, 14); at(c, m.x, 1452, m.dir, () => person(c, p, m.moving ? m.dist / 7 : 0, p.coat1, p.coat2, 0)); } },
  { draw: (c, p, t, night) => { const m = pace(t, 1880, 1420, 26, 12, 31); at(c, m.x, 1530 - (1880 - m.x) * 0.06, m.dir, () => person(c, p, m.moving ? m.dist / 7 : 0, p.coat2, p.coat3, night)); } },
  // A paraglider drifting high over the right-hand peaks, only by day.
  {
    draw: (c, p, t, night) => {
      const m = cross(t, 3100, 1900, 150, 40);
      const x = m.x, y = 640 + Math.sin(t * 0.25) * 30 + (3100 - x) * 0.05;
      c.save();
      c.globalAlpha = (1 - clamp01(night * 1.6)) * fade(x, 1900, 3100, 160);
      c.translate(x, y);
      c.rotate(Math.sin(t * 0.5) * 0.08);
      for (let i = 0; i < 7; i++) {
        const a0 = Math.PI * (1.12 + i * 0.109), a1 = a0 + Math.PI * 0.109;
        c.fillStyle = i % 2 ? p.wing2 : p.wing1;
        c.beginPath(); c.arc(0, 30, 44, a0, a1); c.arc(0, 30, 36, a1, a0, true); c.fill();
      }
      c.strokeStyle = p.ink; c.lineWidth = 0.7; c.globalAlpha *= 0.6;
      c.beginPath(); c.moveTo(-38, 14); c.lineTo(0, 48); c.lineTo(38, 14); c.moveTo(-14, -6); c.lineTo(0, 48); c.lineTo(14, -6); c.stroke();
      c.globalAlpha /= 0.6;
      c.fillStyle = p.ink; c.beginPath(); c.ellipse(0, 52, 3, 5, 0, 0, TAU); c.fill();
      c.restore();
    },
  },
];

/** The Swiss scenery's figures, on the same canvas as the Finnish village's. */
export function SwissLife() {
  return <Life actors={ACTORS} colors={COLORS} />;
}
