// Paints Shortcast's own scenery: a Nordic winter sky over a small Finnish town with a pharmacy.
// The weather is the forecast: clear sky on the left, a snow front moving in from the right.
// Everything is drawn here, stroke by stroke, from a seeded random generator: no third-party image,
// no tracing. The output is SVG (oil-pastel strokes on toned paper, roughened by filters); the files in
// web/public/art/ are those SVGs rendered once in a headless browser and saved as JPEG.
//
//   node scripts/paint-scene.mjs <out-dir>
//   -> hero.svg (2880x1800), sky-clear.svg, sky-watch.svg, sky-storm.svg (2880x720)

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? "art-svg";

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rad = (d) => (d * Math.PI) / 180;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mix = (c1, c2, t) => [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];

// Palette, as [hue, saturation, lightness].
const P = {
  paper: [14, 62, 74],
  skyTop: [229, 74, 33], skyHigh: [226, 80, 44], skyMid: [221, 84, 55], skyLow: [215, 82, 67], skyHaze: [208, 74, 79],
  apricot: [24, 94, 79], peach: [16, 92, 84], pink: [352, 82, 80], rose: [344, 70, 72], lilac: [252, 58, 74],
  slate: [238, 40, 36], slateDeep: [236, 46, 26], slateLit: [246, 38, 52], slateHaze: [234, 42, 62],
  fell: [228, 42, 58], fellFar: [226, 46, 70], ice: [222, 62, 88],
  spruce: [172, 40, 19], spruceLit: [158, 34, 30], spruceBlue: [196, 42, 20],
  snow: [228, 62, 95], snowWarm: [18, 92, 93], snowShade: [228, 66, 80], snowDeep: [232, 58, 68],
  falu: [8, 62, 42], faluDark: [6, 60, 31], ochre: [42, 74, 60], cream: [46, 80, 80], white: [40, 40, 97],
  windowGlow: [44, 100, 68], cross: [152, 78, 36], crossLit: [150, 70, 62], ink: [236, 40, 16],
  birch: [40, 30, 92], grass: [40, 62, 58], berry: [4, 78, 48],
};

function painter(seed) {
  const r = rng(seed);
  const rand = (a = 1, b) => (b === undefined ? r() * a : a + r() * (b - a));
  const gauss = () => (r() + r() + r() + r() - 2) / 1.2;
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const col = (c, jh = 4, js = 6, jl = 5) =>
    `hsl(${(c[0] + rand(-jh, jh) + 360) % 360} ${clamp(c[1] + rand(-js, js), 0, 100)}% ${clamp(c[2] + rand(-jl, jl), 0, 100)}%)`;
  const n = (x) => Math.round(x * 10) / 10;
  /** One pastel stroke: a slightly bent line with round ends. */
  const stroke = (x, y, angle, len, width, c, o = 1, bend = 0.12) => {
    const dx = (Math.cos(angle) * len) / 2, dy = (Math.sin(angle) * len) / 2;
    const b = rand(-bend, bend) * len;
    const mx = x + -Math.sin(angle) * b, my = y + Math.cos(angle) * b;
    return `<path d="M${n(x - dx)} ${n(y - dy)}Q${n(mx)} ${n(my)} ${n(x + dx)} ${n(y + dy)}" stroke="${c}" stroke-width="${n(width)}"${o < 1 ? ` opacity="${n(o)}"` : ""}/>`;
  };
  return { rand, gauss, pick, col, stroke, n };
}

function defs(W, H) {
  const f = (id, warp, scale, tooth, k, b, seed) => `
  <filter id="${id}" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="${warp}" numOctaves="2" seed="${seed}" result="warp"/>
    <feDisplacementMap in="SourceGraphic" in2="warp" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="d"/>
    <feTurbulence type="fractalNoise" baseFrequency="${tooth}" numOctaves="3" seed="${seed + 11}" result="t"/>
    <feColorMatrix in="t" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 ${k} ${b}" result="m"/>
    <feComposite in="d" in2="m" operator="in"/>
  </filter>`;
  return `<defs>
  ${f("pastelSky", "0.012 0.03", 22, "0.42 0.6", -10, 6.9, 3)}
  ${f("pastelCloud", "0.02 0.035", 18, "0.5", -9, 6.3, 7)}
  ${f("pastelLand", "0.025", 14, "0.55", -9, 5.9, 13)}
  ${f("pastelFine", "0.05", 6, "0.7", -8, 5.6, 21)}
  <filter id="glow" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><feGaussianBlur stdDeviation="16"/></filter>
  <filter id="grain" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}">
    <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="5"/>
    <feColorMatrix type="matrix" values="0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0.9 -0.28"/>
  </filter>
</defs>`;
}

const layer = (filter, body) => `<g fill="none" stroke-linecap="round" filter="url(#${filter})">${body.join("")}</g>`;

/** The sky: long slanted strokes, deep ultramarine overhead to pale near the horizon, a low sun's glow on the left. */
function sky(p, W, horizon, weather, glow = true) {
  const { rand, col, stroke } = p;
  const s = [];
  const stops = [[0, P.skyTop], [0.3, P.skyHigh], [0.62, P.skyMid], [0.86, P.skyLow], [1, P.skyHaze]];
  const at = (t) => {
    for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) return mix(stops[i - 1][1], stops[i][1], (t - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
    return P.skyHaze;
  };
  const dim = weather === "storm" ? -5 : 0;
  const count = Math.round((W * horizon) / 520);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < count; i++) {
      const x = rand(-200, W + 200), y = rand(-60, horizon + 60), t = clamp(y / horizon, 0, 1);
      let c = at(clamp(t + rand(-0.06, 0.06), 0, 1));
      c = [c[0], c[1], c[2] + dim];
      // Low winter sun, off-canvas to the left: the bottom-left of the sky warms up.
      const warm = glow ? clamp((t - 0.87) / 0.13, 0, 1) * clamp(1 - x / (W * 0.62), 0, 1) : 0;
      if (rand() < warm * 0.85) c = rand() < 0.5 ? P.apricot : rand() < 0.6 ? P.peach : P.pink;
      const big = pass === 0;
      s.push(stroke(x, y, rad(-15 + rand(-7, 7)), big ? rand(240, 520) : rand(90, 260), big ? rand(26, 52) : rand(9, 22), col(c, 3, 6, big ? 4 : 7), big ? 1 : rand(0.6, 0.95)));
    }
  }
  return s;
}

/** A wind-drawn streak of cloud, lit pink from below-left. */
function streak(p, cx, cy, len, thick, angle, tone = "pink") {
  const { rand, gauss, col, stroke } = p;
  const s = [];
  const count = Math.round((len * thick) / 260);
  const ca = Math.cos(angle), sa = Math.sin(angle);
  for (let i = 0; i < count; i++) {
    const u = rand(-1, 1), taper = Math.pow(1 - u * u, 0.6), v = gauss() * thick * 0.42 * taper;
    const x = cx + ca * u * len * 0.5 - sa * v, y = cy + sa * u * len * 0.5 + ca * v;
    const lower = v / (thick * 0.42);
    let c;
    if (tone === "pink") c = lower < -0.25 ? (rand() < 0.5 ? P.peach : P.apricot) : lower > 0.45 ? (rand() < 0.55 ? P.rose : P.lilac) : P.pink;
    else c = lower < -0.3 ? P.slateHaze : lower > 0.4 ? P.slate : P.slateLit;
    s.push(stroke(x, y, angle + rad(rand(-7, 7)), rand(70, 230) * (0.5 + taper * 0.6), rand(9, 26), col(c, 5, 8, 5), rand(0.75, 1)));
  }
  return s;
}

/** The snow front: heaped cloud, dark and violet at its core, lit pink where the low sun reaches it. */
function front(p, blobs, floor) {
  const { rand, gauss, col, stroke } = p;
  const s = [];
  for (const [cx, cy, rx, ry] of blobs) {
    const count = Math.round((rx * ry) / 150);
    for (let i = 0; i < count; i++) {
      const a = rand(0, Math.PI * 2), d = Math.sqrt(rand());
      const x = cx + Math.cos(a) * rx * d, y = Math.min(cy + Math.sin(a) * ry * d, floor + gauss() * 14);
      const nx = (x - cx) / rx, ny = (y - cy) / ry;
      // Light comes from the lower left: the left rim glows, the underside and the right stay dark.
      const lit = clamp(-nx * 0.9 - ny * 0.25 + (d - 0.55) * 1.3, -1, 1);
      let c;
      if (lit > 0.86) c = rand() < 0.55 ? P.pink : rand() < 0.6 ? P.peach : P.apricot;
      else if (lit > 0.62) c = rand() < 0.45 ? P.rose : P.lilac;
      else if (ny > 0.45) c = rand() < 0.7 ? P.slateDeep : P.slate;
      else c = rand() < 0.55 ? P.slate : rand() < 0.6 ? P.slateLit : P.slateDeep;
      const tangent = Math.atan2(Math.cos(a) * ry, -Math.sin(a) * rx);
      s.push(stroke(x, y, lerp(rad(-8), tangent, d * d * 0.7) + rad(rand(-10, 10)), rand(50, 150), rand(10, 24), col(c, 5, 7, 5), rand(0.8, 1), 0.2));
    }
  }
  return s;
}

/** Snow falling under the front: thin slanted lines, light on dark. */
function snowfall(p, x0, x1, y0, y1, density = 1) {
  const { rand, col, stroke } = p;
  const s = [];
  const count = Math.round(((x1 - x0) * (y1 - y0)) / 1500 * density);
  for (let i = 0; i < count; i++) {
    const x = rand(x0, x1), y = rand(y0, y1);
    const fade = clamp((y - y0) / (y1 - y0), 0, 1);
    s.push(stroke(x, y, rad(108 + rand(-5, 5)), rand(90, 260), rand(3, 8), col(rand() < 0.75 ? P.slateHaze : P.snow, 4, 6, 6), rand(0.18, 0.5) * (1 - fade * 0.45), 0.03));
  }
  return s;
}

const ridge = (x, base, amp, f1, f2, ph) => base - amp * (0.55 * Math.sin(x * f1 + ph) + 0.3 * Math.sin(x * f2 + ph * 2.3) + 0.15 * Math.sin(x * f2 * 2.7 + ph));

/** Far fells with snow on their backs. */
function fells(p, W, base, amp, bottom, far) {
  const { rand, col, stroke } = p;
  const s = [];
  const top = (x) => ridge(x, base, amp, 0.0021, 0.0057, far ? 1.3 : 4.1);
  const count = Math.round(W / 2.2);
  for (let i = 0; i < count; i++) {
    const x = rand(-80, W + 80), t = Math.pow(rand(), 0.8), y = lerp(top(x), bottom, t);
    const slope = Math.atan2(top(x + 30) - top(x - 30), 60);
    const snowy = t < 0.4 && rand() < 0.7;
    const c = snowy ? (rand() < 0.3 ? P.snowWarm : P.ice) : far ? P.fellFar : P.fell;
    s.push(stroke(x, y, slope * (1 - t) + rad(rand(-6, 6)), rand(60, 170), rand(10, 24), col(c, 4, 6, 5), rand(0.8, 1)));
  }
  return s;
}

/** A spruce: tiers of drooping strokes, snow lying on the windward (left) side. */
function spruce(p, x, base, h, snowy = 0.6) {
  const { rand, col, stroke } = p;
  const s = [];
  const tiers = Math.max(5, Math.round(h / 22));
  s.push(stroke(x, base - h * 0.45, rad(90), h * 0.9, Math.max(3, h * 0.035), col(P.spruce, 3, 5, 3)));
  for (let k = 0; k < tiers; k++) {
    const t = (k + 0.5) / tiers, y = base - h + t * h, half = (0.06 + t * 0.34) * h;
    const twigs = 3 + Math.round(t * 7);
    for (let j = 0; j < twigs; j++) {
      const side = rand() < 0.5 ? -1 : 1, reach = rand(0.25, 1) * half;
      const a = side > 0 ? rad(24 + rand(-8, 14)) : rad(156 + rand(-14, 8));
      const c = rand() < 0.25 ? P.spruceLit : rand() < 0.5 ? P.spruceBlue : P.spruce;
      s.push(stroke(x + side * reach * 0.55, y + rand(-3, 6), a, reach * 1.1, rand(6, 13) * Math.min(1, h / 150), col(c, 5, 6, 4)));
      if (rand() < snowy * (side < 0 ? 0.75 : 0.3)) {
        s.push(stroke(x + side * reach * 0.5, y - 5 + rand(-3, 3), a, reach * 0.8, rand(4, 8) * Math.min(1, h / 150), col(side < 0 && rand() < 0.35 ? P.snowWarm : P.snow, 3, 5, 3), rand(0.8, 1)));
      }
    }
  }
  return s;
}

/** Snow-covered ground between a top edge and the bottom of the picture, with long blue shadows. */
function snowfield(p, W, H, top, slopeAt) {
  const { rand, col, stroke } = p;
  const s = [];
  const count = Math.round(W * 2.4);
  for (let i = 0; i < count; i++) {
    const x = rand(-100, W + 100), t = Math.pow(rand(), 0.9), y0 = top(x), y = lerp(y0 - 6, H + 40, t);
    const near = (y - y0) / (H - y0);
    // Broad bands of shadow and warm light run across the slope.
    const band = Math.sin(x * 0.0019 + y * 0.011) + 0.6 * Math.sin(x * 0.0043 - y * 0.006 + 2);
    let c = band > 0.75 ? P.snowShade : band < -0.85 ? P.snowWarm : P.snow;
    if (band > 1.25) c = P.snowDeep;
    if (near < 0.12 && rand() < 0.5) c = P.snowShade;
    s.push(stroke(x, y, slopeAt(x, y) + rad(rand(-5, 5)), rand(90, 300) * (0.6 + near * 0.8), rand(12, 30) * (0.6 + near * 0.9), col(c, 3, 5, 3), 1, 0.08));
  }
  return s;
}

/** A timber house: board walls, white trim, snow on the roof, a lit window or two, and its shadow on the snow. */
function house(p, o) {
  const { rand, col, stroke, n } = p;
  const { x, y, w, h, wall, lit = 0.6, roof = 0.55 } = o;
  const s = [], top = y - h, rh = h * roof, overhang = w * 0.08;
  // Shadow thrown to the right by the low sun.
  s.push(`<path d="M${n(x + w)} ${n(y)}L${n(x + w + h * 1.5)} ${n(y + h * 0.16)}L${n(x + w + h * 1.35)} ${n(y + h * 0.34)}L${n(x + w * 0.4)} ${n(y + 6)}Z" fill="${col(P.snowDeep, 2, 4, 3)}" opacity=".55"/>`);
  s.push(`<rect x="${n(x)}" y="${n(top)}" width="${n(w)}" height="${n(h)}" fill="${col(wall, 2, 4, 2)}"/>`);
  for (let i = 0; i < w / 7; i++) {
    const bx = x + rand(2, w - 2);
    s.push(stroke(bx, top + h / 2 + rand(-2, 2), rad(90), h * rand(0.7, 0.98), rand(3, 6), col([wall[0], wall[1], wall[2] + (rand() < 0.5 ? 6 : -7)], 3, 6, 3), rand(0.5, 0.9), 0.01));
  }
  // The right third of the wall falls into shade.
  s.push(`<rect x="${n(x + w * 0.72)}" y="${n(top)}" width="${n(w * 0.28)}" height="${n(h)}" fill="${col(P.faluDark, 2, 4, 2)}" opacity=".22"/>`);
  // Gable and roof, heavy with snow.
  s.push(`<path d="M${n(x - overhang)} ${n(top + 2)}L${n(x + w / 2)} ${n(top - rh)}L${n(x + w + overhang)} ${n(top + 2)}Z" fill="${col(wall, 2, 4, 2)}"/>`);
  s.push(`<path d="M${n(x - overhang - 6)} ${n(top + 8)}L${n(x + w / 2)} ${n(top - rh - 10)}L${n(x + w + overhang + 6)} ${n(top + 8)}" stroke="${col(P.snow, 2, 3, 2)}" stroke-width="${n(Math.max(9, h * 0.13))}" stroke-linejoin="round"/>`);
  s.push(`<path d="M${n(x + w / 2 + 8)} ${n(top - rh)}L${n(x + w + overhang + 4)} ${n(top + 9)}" stroke="${col(P.snowShade, 2, 3, 2)}" stroke-width="${n(Math.max(5, h * 0.06))}" opacity=".8"/>`);
  // Corner boards.
  s.push(stroke(x + 3, top + h / 2, rad(90), h, 5, col(P.white, 2, 3, 2), 1, 0), stroke(x + w - 3, top + h / 2, rad(90), h, 5, col(P.white, 2, 3, 3), 0.85, 0));
  // Chimney.
  if (o.chimney !== false) s.push(`<rect x="${n(x + w * 0.66)}" y="${n(top - rh * 0.78)}" width="${n(w * 0.09)}" height="${n(rh * 0.5)}" fill="${col(P.faluDark, 2, 4, 3)}"/>`, stroke(x + w * 0.705, top - rh * 0.8, 0, w * 0.11, 6, col(P.snow, 2, 3, 2)));
  // Windows.
  const wins = o.windows ?? Math.max(1, Math.round(w / 62));
  const ww = Math.min(26, w * 0.16), wh = ww * 1.25;
  for (let i = 0; i < wins; i++) {
    const wx = x + ((i + 0.5) / wins) * w - ww / 2, wy = top + h * 0.3, on = rand() < lit;
    if (on) s.push(`<rect x="${n(wx - 6)}" y="${n(wy - 6)}" width="${n(ww + 12)}" height="${n(wh + 12)}" fill="${col(P.windowGlow, 2, 4, 3)}" opacity=".35" filter="url(#glow)"/>`);
    s.push(`<rect x="${n(wx - 3)}" y="${n(wy - 3)}" width="${n(ww + 6)}" height="${n(wh + 6)}" fill="${col(P.white, 2, 3, 2)}"/>`);
    s.push(`<rect x="${n(wx)}" y="${n(wy)}" width="${n(ww)}" height="${n(wh)}" fill="${on ? col(P.windowGlow, 3, 5, 4) : col(P.slateDeep, 3, 5, 4)}"/>`);
    s.push(stroke(wx + ww / 2, wy + wh / 2, rad(90), wh, 2.5, col(P.white, 2, 3, 2), 1, 0), stroke(wx + ww / 2, wy + wh * 0.45, 0, ww, 2.5, col(P.white, 2, 3, 2), 1, 0));
  }
  return s;
}

/** The pharmacy: a long yellow timber building, a lit shop window, the green cross and its name on the board. */
function pharmacy(p, x, y) {
  const { rand, col, stroke } = p;
  const w = 330, h = 150, top = y - h, s = [];
  s.push(`<path d="M${x + w} ${y}L${x + w + 250} ${y + 30}L${x + w + 220} ${y + 62}L${x + 120} ${y + 8}Z" fill="${col(P.snowDeep, 2, 4, 3)}" opacity=".55"/>`);
  s.push(`<rect x="${x}" y="${top}" width="${w}" height="${h}" fill="${col(P.cream, 2, 4, 2)}"/>`);
  for (let i = 0; i < 60; i++) s.push(stroke(x + rand(3, w - 3), top + h / 2, rad(90), h * rand(0.75, 0.98), rand(3, 6), col([P.cream[0], P.cream[1], P.cream[2] + (rand() < 0.5 ? 5 : -8)], 3, 6, 3), rand(0.45, 0.85), 0.01));
  s.push(`<rect x="${x + w * 0.76}" y="${top}" width="${w * 0.24}" height="${h}" fill="${col(P.ochre, 2, 4, 2)}" opacity=".35"/>`);
  // Hipped roof under snow.
  s.push(`<path d="M${x - 24} ${top + 6}L${x + 46} ${top - 78}L${x + w - 46} ${top - 78}L${x + w + 24} ${top + 6}Z" fill="${col(P.snow, 2, 3, 2)}"/>`);
  s.push(`<path d="M${x + w - 120} ${top - 78}L${x + w - 46} ${top - 78}L${x + w + 24} ${top + 6}L${x + w - 70} ${top + 6}Z" fill="${col(P.snowShade, 2, 3, 2)}" opacity=".75"/>`);
  s.push(`<path d="M${x - 26} ${top + 7}L${x + w + 26} ${top + 7}" stroke="${col(P.ochre, 2, 4, 3)}" stroke-width="7"/>`);
  s.push(`<rect x="${x + 70}" y="${top - 112}" width="26" height="40" fill="${col(P.faluDark, 2, 4, 3)}"/>`, stroke(x + 83, top - 114, 0, 34, 8, col(P.snow, 2, 3, 2)));
  s.push(stroke(x + 3, top + h / 2, rad(90), h, 6, col(P.white, 2, 3, 2), 1, 0), stroke(x + w - 3, top + h / 2, rad(90), h, 6, col(P.white, 2, 3, 3), 0.85, 0));
  // Shop window and door, lit from inside.
  s.push(`<rect x="${x + 16}" y="${top + 44}" width="150" height="86" fill="${col(P.windowGlow, 2, 4, 3)}" opacity=".5" filter="url(#glow)"/>`);
  s.push(`<rect x="${x + 22}" y="${top + 50}" width="138" height="74" fill="${col(P.white, 2, 3, 2)}"/>`, `<rect x="${x + 28}" y="${top + 56}" width="126" height="62" fill="${col(P.windowGlow, 3, 5, 3)}"/>`);
  s.push(stroke(x + 70, top + 87, rad(90), 62, 3, col(P.white, 2, 3, 2), 1, 0), stroke(x + 112, top + 87, rad(90), 62, 3, col(P.white, 2, 3, 2), 1, 0));
  // Shelves of small boxes behind the glass.
  for (let i = 0; i < 16; i++) s.push(stroke(x + rand(34, 148), top + pick2(rand, [70, 88, 106]), 0, rand(8, 16), 7, col(pick2(rand, [P.white, P.crossLit, P.ochre, P.pink]), 4, 8, 5), 0.9, 0));
  s.push(`<rect x="${x + 196}" y="${top + 52}" width="50" height="${h - 52}" fill="${col(P.white, 2, 3, 2)}"/>`, `<rect x="${x + 202}" y="${top + 58}" width="38" height="52" fill="${col(P.windowGlow, 3, 5, 4)}"/>`);
  s.push(`<rect x="${x + 270}" y="${top + 56}" width="34" height="44" fill="${col(P.white, 2, 3, 2)}"/>`, `<rect x="${x + 275}" y="${top + 61}" width="24" height="34" fill="${col(P.slateDeep, 3, 5, 4)}"/>`);
  // The board with the pharmacy's name, and the green cross on its bracket.
  s.push(`<rect x="${x + 20}" y="${top + 12}" width="230" height="30" fill="${col(P.white, 2, 3, 2)}"/>`);
  s.push(`<text x="${x + 135}" y="${top + 36}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-weight="700" font-size="25" letter-spacing="5" fill="${col(P.cross, 2, 4, 3)}">APTEEKKI</text>`);
  const cx = x + w + 34, cy = top + 30;
  s.push(`<circle cx="${cx}" cy="${cy}" r="58" fill="${col(P.crossLit, 2, 4, 3)}" opacity=".5" filter="url(#glow)"/>`);
  s.push(`<path d="M${x + w} ${cy}L${cx - 30} ${cy}" stroke="${col(P.ink, 2, 4, 3)}" stroke-width="4"/>`);
  s.push(`<rect x="${cx - 31}" y="${cy - 31}" width="62" height="62" rx="6" fill="${col(P.white, 2, 3, 2)}"/>`);
  s.push(`<path d="M${cx - 9} ${cy - 24}h18v15h15v18h-15v15h-18v-15h-15v-18h15z" fill="${col(P.cross, 2, 4, 3)}"/>`);
  // Snow shovelled against the wall and a step at the door.
  for (let i = 0; i < 26; i++) s.push(stroke(x + rand(-20, w + 20), y + rand(-4, 8), rad(rand(-8, 8)), rand(40, 90), rand(8, 14), col(rand() < 0.3 ? P.snowShade : P.snow, 3, 4, 3)));
  return s;
}
const pick2 = (rand, xs) => xs[Math.floor(rand() * xs.length)];

/** Chimney smoke, leaning away from the wind. */
function smoke(p, x, y, lean = -1) {
  const { rand, col, stroke } = p;
  const s = [];
  for (let i = 0; i < 26; i++) {
    const t = i / 26;
    s.push(stroke(x + lean * t * 150 + rand(-12, 12) * (1 + t * 2), y - t * 190 + rand(-10, 10), rad(lean < 0 ? 215 + rand(-12, 12) : -35 + rand(-12, 12)), rand(24, 64) * (0.6 + t), rand(7, 16) * (0.7 + t), col(t < 0.4 ? P.snow : rand() < 0.5 ? P.peach : P.lilac, 4, 6, 4), (1 - t) * 0.75));
  }
  return s;
}

function birch(p, x, base, h, w) {
  const { rand, col, stroke } = p;
  const s = [];
  const lean = rand(-0.05, 0.05);
  s.push(stroke(x + lean * h * 0.5, base - h / 2, rad(90) + lean, h, w, col(P.birch, 3, 5, 2), 1, 0.02));
  s.push(stroke(x + lean * h * 0.5 + w * 0.3, base - h / 2, rad(90) + lean, h, w * 0.3, col(P.lilac, 3, 6, 4), 0.55, 0.02));
  for (let i = 0; i < h / 26; i++) s.push(stroke(x + lean * (h - i * 26) + rand(-w * 0.2, w * 0.2), base - i * 26 - rand(0, 20), rad(rand(-12, 12)), rand(w * 0.3, w * 0.8), rand(2.5, 5), col(P.ink, 3, 5, 4), rand(0.6, 0.95), 0));
  for (let i = 0; i < 9; i++) {
    const by = base - h * rand(0.45, 1), side = rand() < 0.5 ? -1 : 1;
    s.push(stroke(x + lean * (by - base) * -1 + side * rand(30, 70), by - rand(20, 60), rad(side > 0 ? -50 + rand(-15, 15) : 230 + rand(-15, 15)), rand(70, 170), rand(2, 4), col(P.slateDeep, 4, 6, 6), rand(0.5, 0.85), 0.25));
  }
  return s;
}

/** A walker in a winter coat: a few thick strokes, and a shadow. */
function walker(p, x, y, coat, scale = 1) {
  const { col, stroke, n } = p;
  const k = scale;
  return [
    `<path d="M${n(x + 6 * k)} ${n(y)}L${n(x + 70 * k)} ${n(y + 12 * k)}L${n(x + 64 * k)} ${n(y + 20 * k)}Z" fill="${col(P.snowDeep, 2, 4, 3)}" opacity=".5"/>`,
    stroke(x - 4 * k, y - 10 * k, rad(84), 22 * k, 6 * k, col(P.ink, 3, 5, 4), 1, 0), stroke(x + 5 * k, y - 10 * k, rad(98), 22 * k, 6 * k, col(P.ink, 3, 5, 4), 1, 0),
    stroke(x, y - 34 * k, rad(90), 30 * k, 17 * k, col(coat, 3, 5, 3), 1, 0),
    stroke(x, y - 56 * k, 0, 1, 12 * k, col(P.peach, 3, 5, 3), 1, 0),
    stroke(x, y - 61 * k, 0, 9 * k, 7 * k, col(coat === P.falu ? P.cream : P.falu, 3, 5, 3), 1, 0),
  ];
}

function hero(pick, night = false) {
  const W = 2880, H = 1800, horizon = 1090;
  const p = painter(20261204);
  const { rand, col, stroke } = p;
  const parts = [];

  parts.push(`<rect width="${W}" height="${H}" fill="hsl(${P.paper[0]} ${P.paper[1]}% ${P.paper[2]}%)"/>`);
  parts.push(`<rect width="${W}" height="${horizon + 80}" fill="hsl(224 70% 46%)" opacity=".55"/>`);
  parts.push(layer("pastelSky", sky(p, W, horizon, "clear")));

  // Wind-drawn pink cloud: low on the left where the sun is, and thin wisps running toward the front.
  const clouds = [
    ...streak(p, 560, 1040, 1300, 70, rad(-4)), ...streak(p, 1500, 985, 800, 60, rad(-6)), ...streak(p, 150, 985, 520, 40, rad(-5)),
    ...streak(p, 1960, 205, 760, 60, rad(-13)), ...streak(p, 1620, 70, 560, 38, rad(-12)), ...streak(p, 1780, 640, 520, 50, rad(-10)),
    ...streak(p, 2500, 120, 900, 60, rad(-12), "slate"),
  ];
  parts.push(layer("pastelCloud", clouds));
  const blobs = [
    [2620, 420, 520, 330], [2260, 500, 380, 250], [2760, 250, 420, 260], [2050, 600, 300, 170], [2480, 640, 520, 150],
    [2850, 560, 300, 260], [1900, 690, 240, 100], [2330, 330, 300, 200],
  ];
  parts.push(layer("pastelCloud", front(p, blobs, 790)));
  parts.push(layer("pastelFine", snowfall(p, 1850, W + 100, 760, horizon + 30)));

  parts.push(layer("pastelLand", fells(p, W, 1010, 70, horizon + 60, true)));
  parts.push(layer("pastelLand", fells(p, W, 1075, 55, horizon + 110, false)));
  // A frozen lake catching the last pink light.
  const lake = [];
  for (let i = 0; i < 420; i++) lake.push(stroke(rand(1250, W + 60), rand(1118, 1178), rad(rand(-2, 2)), rand(120, 360), rand(8, 18), col(rand() < 0.3 ? P.peach : rand() < 0.4 ? P.snowShade : P.ice, 3, 6, 3), 1, 0.02));
  parts.push(layer("pastelLand", lake));

  const groundTop = (x) => 1165 + 46 * Math.sin(x * 0.0016 + 0.6) + 22 * Math.sin(x * 0.0047 + 2) - (x < 900 ? (900 - x) * 0.07 : 0);
  // The forest behind the town.
  const woods = [];
  for (let i = 0; i < 150; i++) {
    const x = rand(-60, W + 60);
    const dense = x < 1150 || x > 2420 ? 1 : 0.25;
    if (rand() > dense) continue;
    woods.push({ x, base: groundTop(x) + rand(-6, 40), h: rand(90, 210) * (x < 700 ? 1.25 : 1) });
  }
  woods.sort((a, b) => a.base - b.base);
  parts.push(layer("pastelFine", woods.flatMap((t) => spruce(p, t.x, t.base, t.h))));

  const slopeAt = (x, y) => Math.atan2(groundTop(x + 40) - groundTop(x - 40), 80) * clamp(1 - (y - groundTop(x)) / 500, 0.15, 1) + rad(3);
  parts.push(layer("pastelLand", snowfield(p, W, H, groundTop, slopeAt)));

  // The trodden path from the foreground up to the pharmacy door.
  const path = [];
  for (let i = 0; i < 260; i++) {
    const t = rand(), x = lerp(1180, 2010, Math.pow(t, 0.8)) + Math.sin(t * 5) * 70, y = lerp(1800, 1408, t), wdt = lerp(120, 26, t);
    path.push(stroke(x + rand(-wdt, wdt) * 0.5, y, rad(-32 + rand(-10, 10)), rand(30, 90) * (1.2 - t), rand(8, 18) * (1.25 - t), col(rand() < 0.6 ? P.snowShade : P.snowDeep, 3, 5, 3), rand(0.55, 0.9)));
  }
  parts.push(layer("pastelLand", path));

  // The town, far houses first.
  const town = [];
  const houses = [
    { x: 1300, y: 1262, w: 96, h: 56, wall: P.falu }, { x: 1440, y: 1250, w: 80, h: 50, wall: P.ochre }, { x: 2200, y: 1256, w: 100, h: 56, wall: P.ochre },
    { x: 2330, y: 1262, w: 90, h: 54, wall: P.falu }, { x: 2460, y: 1280, w: 120, h: 62, wall: P.ochre, lit: 0.8 }, { x: 2610, y: 1262, w: 84, h: 50, wall: P.falu },
    { x: 1380, y: 1352, w: 150, h: 84, wall: P.ochre, lit: 0.9 }, { x: 1610, y: 1380, w: 170, h: 92, wall: P.falu, lit: 0.9 },
    { x: 2450, y: 1396, w: 176, h: 96, wall: P.falu, lit: 0.9 }, { x: 2670, y: 1420, w: 190, h: 100, wall: P.ochre, lit: 0.7 },
  ];
  // A wooden church with its bell tower, at the far edge of the town.
  town.push(...house(p, { x: 1596, y: 1246, w: 130, h: 62, wall: P.white, windows: 3, lit: 1, chimney: false, roof: 0.5 }));
  town.push(`<rect x="1710" y="1134" width="38" height="112" fill="${col(P.white, 2, 3, 2)}"/>`, `<path d="M1702 1138L1729 1048L1756 1138Z" fill="${col(P.slateDeep, 3, 5, 4)}"/>`, stroke(1716, 1096, rad(-73), 80, 7, col(P.snow, 2, 3, 2)), `<rect x="1721" y="1158" width="16" height="24" fill="${col(P.slateDeep, 3, 5, 4)}"/>`);
  for (const h of houses.slice(0, 6)) town.push(...house(p, h));
  town.push(...smoke(p, 1373, 1196), ...smoke(p, 2400, 1196));
  for (const [x, b, hgt] of [[1250, 1290, 150], [1800, 1296, 170], [2330, 1300, 160], [2740, 1300, 180]]) town.push(...spruce(p, x, b, hgt, 0.8));
  for (const h of houses.slice(6)) town.push(...house(p, h));
  town.push(...smoke(p, 1482, 1250), ...smoke(p, 1726, 1266), ...smoke(p, 2570, 1276));
  town.push(`<g transform="translate(1870 1424) scale(1.25) translate(-1870 -1424)">${pharmacy(p, 1870, 1424).join("")}</g>`);
  town.push(...smoke(p, 1975, 1090));
  // Street lamps along the road.
  for (const [x, y] of [[1560, 1440], [1800, 1470], [2400, 1490], [2660, 1520]]) {
    town.push(stroke(x, y - 34, rad(90), 68, 4, col(P.ink, 3, 5, 4), 1, 0), `<circle cx="${x}" cy="${y - 70}" r="26" fill="${col(P.windowGlow, 2, 4, 3)}" opacity=".5" filter="url(#glow)"/>`, `<circle cx="${x}" cy="${y - 70}" r="7" fill="${col(P.windowGlow, 2, 4, 6)}"/>`);
  }
  town.push(...birch(p, 2400, 1420, 230, 12), ...birch(p, 1565, 1400, 200, 10));
  // Two people on their way to the pharmacy.
  town.push(...walker(p, 1690, 1530, P.falu, 1.15), ...walker(p, 1748, 1544, P.spruceBlue, 0.85));
  parts.push(layer("pastelFine", town));

  // Foreground: a young spruce under snow, dry grass through the drift, a rowan twig with its berries.
  const fg = [];
  fg.push(...spruce(p, 2700, 1880, 560, 0.9), ...spruce(p, 2500, 1860, 300, 0.9), ...spruce(p, 150, 1900, 470, 0.9), ...spruce(p, 400, 1870, 250, 0.9));
  // Dry grass standing through the drift, in loose clumps.
  for (const [cx, cy, spread, hgt, count] of [[610, 1800, 90, 250, 70], [930, 1810, 120, 300, 90], [1130, 1800, 60, 180, 40], [2010, 1800, 80, 220, 60], [2300, 1810, 110, 280, 80]]) {
    for (let i = 0; i < count; i++) {
      const g = p.gauss(), x = cx + g * spread, tall = hgt * (1 - Math.min(0.75, Math.abs(g) * 0.5)) * rand(0.5, 1);
      fg.push(stroke(x + g * 14, cy - tall / 2, rad(-90 + g * 16 + rand(-8, 8)), tall, rand(2.5, 5.5), col(rand() < 0.25 ? P.peach : rand() < 0.15 ? P.falu : P.grass, 6, 10, 8), rand(0.75, 1), 0.2));
    }
  }
  // A rowan sapling that kept its berries, each cluster with a cap of snow.
  fg.push(stroke(770, 1640, rad(-86), 380, 7, col(P.slateDeep, 4, 6, 5), 1, 0.06));
  for (const [bx, by, ang, len] of [[770, 1560, -150, 150], [775, 1520, -35, 170], [768, 1480, -128, 130], [772, 1455, -58, 140], [770, 1450, -92, 90]]) {
    const ex = bx + Math.cos(rad(ang)) * len, ey = by + Math.sin(rad(ang)) * len;
    fg.push(stroke((bx + ex) / 2, (by + ey) / 2, rad(ang), len, 4, col(P.slateDeep, 4, 6, 5), 1, 0.1));
    for (let i = 0; i < 13; i++) fg.push(`<circle cx="${p.n(ex + p.gauss() * 16)}" cy="${p.n(ey + 10 + p.gauss() * 11)}" r="${p.n(rand(5.5, 8.5))}" fill="${col(P.berry, 4, 6, 6)}"/>`);
    fg.push(stroke(ex, ey - 6, rad(rand(-8, 8)), 40, 11, col(P.snow, 2, 3, 2)));
  }
  parts.push(layer("pastelFine", fg));

  if (pick) {
    // One layer on its own, on nothing: the living scene stacks these over a sky that moves. By night the layer is
    // graded blue and dark, and the lit windows and lamps are painted back on top so the town glows.
    const GLOW = /<(?:rect|circle)[^>]*fill="hsl\(4\d[\d.]* (?:9\d[\d.]*|100)% (?:6|7)\d[\d.]*%\)"[^>]*\/>/g;
    const lights = !night || !pick.includes(12) ? "" : town.map((t) => {
      const found = (t.match(GLOW) ?? []).join("");
      const wrap = t.match(/^<g transform="([^"]+)">/);
      return found && wrap ? `<g transform="${wrap[1]}">${found}</g>` : found;
    }).join("");
    const grade = '<filter id="night" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values=".24 .05 .03 0 .012  .05 .28 .06 0 .03  .08 .12 .46 0 .11  0 0 0 1 0"/></filter>';
    const halo = '<filter id="halo" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="16"/></filter>';
    const body = pick.map((n) => parts[n]).join("\n");
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs(W, H)}${grade}${halo}<g${night ? ' filter="url(#night)"' : ""}>${body}</g>${lights ? `<g filter="url(#halo)" opacity=".85">${lights}</g>${lights}` : ""}</svg>`;
  }
  parts.push(`<rect width="${W}" height="${H}" filter="url(#grain)" opacity=".22" style="mix-blend-mode:soft-light"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs(W, H)}${parts.join("\n")}</svg>`;
}

/** A band of sky for the top of an app page. Its weather is the day's outlook: clear, clouding over, or a snow front. */
function band(weather) {
  const W = 2880, H = 720, horizon = 640;
  const p = painter({ clear: 11, watch: 23, storm: 37 }[weather]);
  const parts = [];
  parts.push(`<rect width="${W}" height="${H}" fill="hsl(${P.paper[0]} ${P.paper[1]}% ${P.paper[2]}%)"/>`);
  parts.push(`<rect width="${W}" height="${H}" fill="hsl(224 70% ${weather === "storm" ? 38 : 46}%)" opacity=".6"/>`);
  parts.push(layer("pastelSky", sky(p, W, horizon, weather, false)));
  const clouds = [];
  if (weather === "clear") {
    clouds.push(...streak(p, 2250, 500, 1100, 80, rad(-7)), ...streak(p, 2500, 250, 800, 46, rad(-11)), ...streak(p, 2100, 600, 700, 40, rad(-4)));
  } else if (weather === "watch") {
    clouds.push(...streak(p, 2100, 470, 1500, 130, rad(-7)), ...streak(p, 2400, 230, 1100, 100, rad(-10)), ...streak(p, 1650, 330, 700, 56, rad(-11)),
      ...streak(p, 2600, 370, 900, 110, rad(-8), "slate"), ...streak(p, 2150, 600, 800, 44, rad(-4)));
  } else {
    clouds.push(...streak(p, 1900, 560, 700, 50, rad(-6)), ...streak(p, 1700, 200, 420, 36, rad(-12)));
  }
  parts.push(layer("pastelCloud", clouds));
  if (weather === "watch") parts.push(layer("pastelCloud", front(p, [[2700, 150, 380, 190], [2380, 110, 300, 130]], 330)));
  if (weather === "storm") {
    parts.push(layer("pastelCloud", front(p, [[2500, 190, 560, 250], [2050, 240, 380, 190], [2800, 120, 380, 200], [1780, 300, 260, 110], [2350, 330, 560, 100]], 420)));
    parts.push(layer("pastelFine", snowfall(p, 1650, W + 100, 400, H, 1.2)));
  }
  parts.push(layer("pastelLand", fells(p, W, 640, 40, H + 40, true)));
  const woods = [];
  for (let i = 0; i < 70; i++) woods.push({ x: p.rand(-40, W + 40), base: H + p.rand(10, 60), h: p.rand(70, 150) });
  parts.push(layer("pastelFine", woods.flatMap((t) => spruce(p, t.x, t.base, t.h))));
  parts.push(`<rect width="${W}" height="${H}" filter="url(#grain)" opacity=".22" style="mix-blend-mode:soft-light"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs(W, H)}${parts.join("\n")}</svg>`;
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "hero.svg"), hero());
// The same painting taken apart for the living scene: the land (fells, lake, forest, snowfield, path, town) and the
// foreground, each by day and by night. The sky itself is painted live by web/components/scene/sky-shader.ts.
const LAND = [6, 7, 8, 9, 10, 11, 12], FORE = [13];
writeFileSync(join(out, "land-day.svg"), hero(LAND));
writeFileSync(join(out, "land-night.svg"), hero(LAND, true));
writeFileSync(join(out, "fore-day.svg"), hero(FORE));
writeFileSync(join(out, "fore-night.svg"), hero(FORE, true));
for (const w of ["clear", "watch", "storm"]) writeFileSync(join(out, `sky-${w}.svg`), band(w));
console.log(`painted hero.svg and three skies into ${out}`);
