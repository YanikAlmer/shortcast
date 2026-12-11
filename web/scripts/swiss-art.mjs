// Paints the Swiss land sheet for the landing's painting: snowy Alps, a horn of a peak, a forested shoulder, a frozen
// lake, a village of chalets around an Apotheke, and a cable car line. Same sheet as the Finnish art (2000 × 1250,
// transparent sky, the land meeting the sky around y = 757), so the live sky, the glass and the parallax line up.
// Day and night are painted from the same seeded strokes, only the colours differ, so they cross-fade cleanly.
//
//   node scripts/swiss-art.mjs            writes public/art/ch/{land,fore}-{day,night}.webp
//   node scripts/swiss-art.mjs --png DIR  also writes PNG previews to DIR
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const W = 2000, H = 1250;
const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "public", "art", "ch");

// ---- seeded randomness: the same strokes by day and by night ----
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const lerp = (a, b, k) => a + (b - a) * k;

// ---- the two palettes: every colour in the sheet is named here ----
const PAL = {
  day: {
    snow: "#f6f6ff", snow2: "#e9eafd", lav: "#c3c6f3", lav2: "#a6abec", peri: "#8a92e2", peri2: "#6f78d6",
    peach: "#fbdccb", peach2: "#f6c6b0", haze: "#d9dcfa", haze2: "#c9cdf6",
    rock: "#6e74bf", rock2: "#4d5299", ice: "#b7c6f2", ice2: "#d8e2fb",
    fir: "#2f6a57", fir2: "#225046", firSnow: "#eef0ff",
    wood: "#8b4b2e", wood2: "#6a3622", plaster: "#f3e6cc", plaster2: "#e4d2ae", red: "#b8443a", red2: "#933329",
    roof: "#f8f8ff", roofShade: "#c9cdf4", win: "#5a5f9e", winLit: "#ffd76a", shutter: "#b8443a",
    green: "#1f9a57", cross: "#ffffff", sign: "#fbfbf4", signInk: "#1f8a4f",
    spire: "#3b3f86", tower: "#f2ede0", cable: "#3a3f7a", lamp: "#ffd76a", glow: 0,
    grainA: "#ffffff", grainB: "#7f88dc",
    stone: "#a7a9dc", stone2: "#8489cc", signY: "#f3c332", signY2: "#d9a520", signInk2: "#23243a", post: "#6b5a4e",
    grass: "#dcae55", grass2: "#c97b4c", grass3: "#f0cfa0", berry: "#d8402e",
  },
  night: {
    snow: "#6d79d8", snow2: "#5f6acc", lav: "#5560c2", lav2: "#4a54b4", peri: "#3f48a6", peri2: "#343c94",
    peach: "#6872cf", peach2: "#5c66c6", haze: "#4b55b4", haze2: "#434cab",
    rock: "#2c3278", rock2: "#22276a", ice: "#4a58b8", ice2: "#5a68c6",
    fir: "#1b2a5c", fir2: "#141f4c", firSnow: "#6a74cf",
    wood: "#3a2a52", wood2: "#2c2046", plaster: "#5f62a8", plaster2: "#52559c", red: "#4a2c58", red2: "#3c244c",
    roof: "#7882dc", roofShade: "#5862bf", win: "#ffd25e", winLit: "#ffd25e", shutter: "#3c244c",
    green: "#2d8a6a", cross: "#d6f5e4", sign: "#7b84cf", signInk: "#1c5d52",
    spire: "#1c2160", tower: "#6a6db6", cable: "#1a1e58", lamp: "#ffd25e", glow: 1,
    grainA: "#c8d0ff", grainB: "#2a3290",
    stone: "#3e4694", stone2: "#323a86", signY: "#857a5e", signY2: "#6f6550", signInk2: "#1a1c40", post: "#2c2448",
    grass: "#5d5c8e", grass2: "#4f4a80", grass3: "#6d6fa8", berry: "#7a3654",
  },
};

// ---- the shapes (shared by day and night) ----
/** A ridge from a to b with the wobble of a hand-drawn line. */
function ridge(r, a, b, n, amp) {
  const pts = [a];
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy), nx = -dy / len, ny = dx / len;
  for (let i = 1; i < n; i++) {
    const k = i / n, j = (r() - 0.5) * amp * Math.sin(Math.PI * k) * 2;
    pts.push([a[0] + dx * k + nx * j, a[1] + dy * k + ny * j]);
  }
  pts.push(b);
  return pts;
}
const poly = (pts) => "M" + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("L") + "Z";
function inside(pts, x, y) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}

/**
 * The scene as a list of draw calls, each `(pal) => svg`. Built once, with one seed, then painted with each palette.
 */
function build(kind = "land") {
  const r = rng(27);
  const calls = [];
  let clipN = 0;
  const add = (f) => calls.push(f);

  /** Strokes of pastel laid inside a shape: `dir` is the stroke angle (radians), colours are palette keys with weights. */
  function dabs(pts, { n, dir = 0, spread = 0.25, len = [26, 70], wid = [7, 16], cols, alpha = [0.75, 1] }) {
    const id = `c${clipN++}`, b = bbox(pts), list = [];
    let tries = 0;
    while (list.length < n && tries++ < n * 8) {
      const x = lerp(b.x0, b.x1, r()), y = lerp(b.y0, b.y1, r());
      if (!inside(pts, x, y)) continue;
      const L = lerp(len[0], len[1], r()), a = dir + (r() - 0.5) * spread, w = lerp(wid[0], wid[1], r());
      const bend = (r() - 0.5) * L * 0.18;
      const x1 = x - Math.cos(a) * L / 2, y1 = y - Math.sin(a) * L / 2, x2 = x + Math.cos(a) * L / 2, y2 = y + Math.sin(a) * L / 2;
      const mx = (x1 + x2) / 2 - Math.sin(a) * bend, my = (y1 + y2) / 2 + Math.cos(a) * bend;
      // Pick a colour by weight.
      let t = r() * cols.reduce((s, c) => s + c[1], 0), col = cols[0][0];
      for (const [c, wt] of cols) { if ((t -= wt) <= 0) { col = c; break; } }
      list.push({ d: `M${x1.toFixed(1)} ${y1.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`, w: w.toFixed(1), col, o: lerp(alpha[0], alpha[1], r()).toFixed(2) });
    }
    add((p) => `<clipPath id="${id}"><path d="${poly(pts)}"/></clipPath><g clip-path="url(#${id})" fill="none" stroke-linecap="round">` +
      list.map((s) => `<path d="${s.d}" stroke="${p[s.col]}" stroke-width="${s.w}" stroke-opacity="${s.o}"/>`).join("") + "</g>");
  }
  const fill = (pts, col) => add((p) => `<path d="${poly(pts)}" fill="${p[col]}"/>`);

  /** One mountain: a lit face toward the low sun on the left, a shaded face on the right, split at a ridge line. */
  function peak({ x, y, l, rr, base, lit = "snow", shade = "lav", far = false, rock = 0, horn = false }) {
    const top = [x, y], left = [x - l, base], right = [x + rr, base], foot = [x + (rr - l) * 0.12 + 20, base];
    let L = ridge(r, left, top, 9, far ? 14 : 22), R = ridge(r, top, right, 9, far ? 14 : 22);
    if (horn) {
      // The horn: a steep east face that hooks over at the summit.
      L = [left, [x - l * 0.62, base - (base - y) * 0.42], [x - l * 0.38, base - (base - y) * 0.72], [x - 34, y + 46], [x - 10, y + 6], top];
      R = [top, [x + 18, y + 14], [x + 40, y + 78], [x + rr * 0.34, base - (base - y) * 0.55], [x + rr * 0.7, base - (base - y) * 0.2], right];
    }
    const mid = ridge(r, top, foot, 6, far ? 10 : 18);
    const sil = [...L, ...R.slice(1)];
    fill(sil, shade);
    const litFace = [...L, ...mid.slice(1)], shadeFace = [top, ...R.slice(1), ...[...mid].reverse().slice(0, -1)];
    const down = Math.atan2(base - y, (rr + l) * 0.2);
    dabs(shadeFace, { n: far ? 160 : 320, dir: down, spread: 0.5, cols: [[shade, 4], ["lav2", 2], ["peri", far ? 0.4 : 1.4], ["haze", 1]] });
    fill(litFace, lit);
    dabs(litFace, { n: far ? 160 : 320, dir: -down * 0.6, spread: 0.6, cols: [[lit, 5], ["snow2", 2], ["peach", far ? 1 : 2], ["peach2", far ? 0.2 : 0.6], ["haze", 1]] });
    if (rock) {
      // Bare rock near the top, in steep streaks down the shaded face, a few on the lit one.
      const rockZone = [top, ...R.slice(1, 5), [x + 8, y + (base - y) * 0.5], ...[...L].reverse().slice(1, 4)];
      dabs(rockZone, { n: Math.round(70 * rock), dir: Math.PI / 2.4, spread: 0.5, len: [18, 60], wid: [4, 9], cols: [["rock", 3], ["rock2", 2], ["peri2", 1]], alpha: [0.55, 0.95] });
    }
    // A bright line of snow along the lit ridge.
    add((p) => `<path d="M${L.map((q) => q.join(" ")).join("L")}" fill="none" stroke="${p.snow}" stroke-width="5" stroke-linecap="round" stroke-opacity=".9"/>`);
    return sil;
  }

  /** A fir, foot at (x, y), `h` tall: tiers of dark green with snow lying on them. */
  function fir(x, y, h) {
    const tiers = Math.max(4, Math.round(h / 14)), w = h * 0.36, parts = [];
    for (let i = 0; i < tiers; i++) {
      const k = i / tiers, ty = y - h * 0.08 - k * h * 0.92, tw = w * (1 - k) * (0.85 + r() * 0.3);
      const j = (r() - 0.5) * 4;
      parts.push({ d: `M${(x - tw + j).toFixed(1)} ${(ty + 2).toFixed(1)}L${(x + j * 0.3).toFixed(1)} ${(ty - h / tiers * 1.5).toFixed(1)}L${(x + tw + j).toFixed(1)} ${(ty + 2).toFixed(1)}Z`,
        s: `M${(x - tw * 0.8 + j).toFixed(1)} ${(ty - 1).toFixed(1)}Q${x.toFixed(1)} ${(ty - h / tiers * 0.9).toFixed(1)} ${(x + tw * (0.2 + r() * 0.5)).toFixed(1)} ${(ty - h / tiers * 0.5).toFixed(1)}`, c: r() < 0.5 ? "fir" : "fir2" });
    }
    add((p) => `<g><path d="M${x} ${y}L${x} ${y - h * 0.2}" stroke="${p.wood2}" stroke-width="${Math.max(2, h / 22)}"/>` +
      parts.map((q) => `<path d="${q.d}" fill="${p[q.c]}"/><path d="${q.s}" fill="none" stroke="${p.firSnow}" stroke-width="${Math.max(1.5, h / 30).toFixed(1)}" stroke-linecap="round" stroke-opacity=".9"/>`).join("") + "</g>");
  }

  /** Chimney tops, in sheet pixels (× 1.44), for the smoke in components/scene/swiss-life.tsx. */
  const chimneys = [];

  /**
   * A chalet, front facing us: a stone plinth, dark planks, a carved balcony, windows with crossbars and shutters,
   * a low gable with deep eaves heavy with snow, icicles along the eave, and a chimney.
   */
  function chalet(x, y, w, h, { body = "wood", lit = [1, 1, 0] } = {}) {
    const roofH = h * 0.62, eave = w * 0.16, icicles = [];
    for (let ix = x - w / 2 - eave + 6; ix < x + w / 2 + eave - 4; ix += 5 + r() * 7) icicles.push([ix, 3 + r() * 9]);
    const chim = [x + w * 0.26, y - h - roofH * 0.42];
    chimneys.push([Math.round(chim[0] * 1.44), Math.round((chim[1] - 16) * 1.44)]);
    add((p) => {
      let s = `<rect x="${x - w / 2}" y="${y - h}" width="${w}" height="${h}" fill="${p[body]}"/>`;
      // planks
      for (let py = y - h + 5; py < y - h * 0.28; py += 6) s += `<path d="M${x - w / 2} ${py}H${x + w / 2}" stroke="${p.wood2}" stroke-width="1.1" stroke-opacity=".55"/>`;
      // the plinth of stone, with its joints
      s += `<rect x="${x - w / 2}" y="${y - h * 0.28}" width="${w}" height="${h * 0.28}" fill="${p.plaster2}"/>`;
      for (let k = 0; k < 4; k++) s += `<path d="M${x - w / 2 + (k + 0.5) * w / 4} ${y - h * 0.28}V${y}" stroke="${p.lav2}" stroke-width="1" stroke-opacity=".6"/>`;
      // the balcony: a rail on carved slats
      const by = y - h * 0.62, bx0 = x - w * 0.44, bx1 = x + w * 0.44;
      s += `<rect x="${bx0}" y="${by}" width="${bx1 - bx0}" height="${h * 0.15}" fill="${p.wood2}" opacity=".35"/>`;
      for (let sx = bx0 + 3; sx < bx1; sx += 5) s += `<path d="M${sx} ${by + 2}V${by + h * 0.15}" stroke="${p.wood2}" stroke-width="2"/>`;
      s += `<rect x="${bx0 - 2}" y="${by - 2}" width="${bx1 - bx0 + 4}" height="4" fill="${p.wood2}"/><path d="M${bx0 - 2} ${by - 3}H${bx1 + 2}" stroke="${p.snow}" stroke-width="2.4" stroke-linecap="round"/>`;
      // windows: two above, two below, each with a crossbar and a sill of snow
      const ww = w * 0.16, wh = h * 0.2;
      for (const [fx, fy, on] of [[-0.22, 0.86, lit[0]], [0.22, 0.86, lit[1]], [-0.22, 0.47, lit[2]], [0.22, 0.47, 1 - lit[2]]]) {
        const wx = x + fx * w - ww / 2, wy = y - h * fy;
        s += `<rect x="${wx - ww * 0.45}" y="${wy}" width="${ww * 0.38}" height="${wh}" fill="${p.shutter}"/><rect x="${wx + ww * 1.07}" y="${wy}" width="${ww * 0.38}" height="${wh}" fill="${p.shutter}"/>`;
        if (p.glow && on) s += `<rect x="${wx - 6}" y="${wy - 6}" width="${ww + 12}" height="${wh + 12}" rx="8" fill="${p.winLit}" opacity=".35" filter="url(#glow)"/>`;
        s += `<rect x="${wx}" y="${wy}" width="${ww}" height="${wh}" fill="${p.glow && on ? p.winLit : p.win}"/>`;
        s += `<path d="M${wx + ww / 2} ${wy}V${wy + wh}M${wx} ${wy + wh / 2}H${wx + ww}" stroke="${p.wood2}" stroke-width="1.2"/>`;
        s += `<path d="M${wx - 2} ${wy + wh + 1}H${wx + ww + 2}" stroke="${p.snow}" stroke-width="2.6" stroke-linecap="round"/>`;
      }
      // the chimney, behind the roof's snow
      s += `<rect x="${chim[0] - 5}" y="${chim[1] - 16}" width="10" height="${roofH * 0.5}" fill="${p.plaster2}"/><rect x="${chim[0] - 7}" y="${chim[1] - 19}" width="14" height="5" fill="${p.snow}"/>`;
      // the roof: a low gable with a deep overhang, snow thick on top
      const rx0 = x - w / 2 - eave, rx1 = x + w / 2 + eave, ry = y - h;
      s += `<path d="M${rx0} ${ry + 6}L${x} ${ry - roofH}L${rx1} ${ry + 6}Z" fill="${p.wood2}"/>`;
      s += `<path d="M${rx0 - 4} ${ry + 2}L${x} ${ry - roofH - 6}L${x} ${ry - roofH * 0.2}Z" fill="${p.roof}"/>`;
      s += `<path d="M${x} ${ry - roofH - 6}L${rx1 + 4} ${ry + 2}L${x} ${ry - roofH * 0.2}Z" fill="${p.roofShade}"/>`;
      s += `<path d="M${rx0 - 4} ${ry + 2}Q${x} ${ry - roofH * 0.05} ${rx1 + 4} ${ry + 2}L${rx1 + 2} ${ry + 9}Q${x} ${ry + 2} ${rx0 - 2} ${ry + 9}Z" fill="${p.roof}"/>`;
      // the gable's carved board and a little window up in it
      s += `<path d="M${x - w * 0.36} ${ry - 2}L${x} ${ry - roofH * 0.62}L${x + w * 0.36} ${ry - 2}" fill="none" stroke="${p.wood}" stroke-width="2"/>`;
      s += `<rect x="${x - 5}" y="${ry - roofH * 0.42}" width="10" height="9" fill="${p.glow && lit[0] ? p.winLit : p.win}"/>`;
      // icicles hanging from the eave
      s += icicles.map(([ix, il]) => `<path d="M${ix - 1.6} ${ry + 8}L${ix} ${ry + 8 + il}L${ix + 1.6} ${ry + 8}Z" fill="${p.ice2}"/>`).join("");
      return s;
    });
  }

  /** A hay barn on the slope: dark weathered wood, a snow roof, sometimes one lit window. */
  function barn(x, y, w, lit = 0) {
    const h = w * 0.55;
    add((p) => `<rect x="${x - w / 2}" y="${y - h}" width="${w}" height="${h}" fill="${p.wood2}"/>` +
      `<path d="M${x - w / 2 - 6} ${y - h + 3}L${x} ${y - h - w * 0.38}L${x + w / 2 + 6} ${y - h + 3}Z" fill="${p.roof}"/>` +
      `<path d="M${x} ${y - h - w * 0.38}L${x + w / 2 + 6} ${y - h + 3}L${x} ${y - h - 2}Z" fill="${p.roofShade}"/>` +
      `<rect x="${x - w * 0.12}" y="${y - h * 0.6}" width="${w * 0.24}" height="${h * 0.6}" fill="${p.wood}"/>` +
      (lit && p.glow ? `<rect x="${x + w * 0.2}" y="${y - h * 0.75}" width="${w * 0.14}" height="${h * 0.22}" fill="${p.winLit}"/>` : ""));
  }

  /** A wooden snow fence across the field: posts, two rails, snow along the top. */
  function fence(x0, y0, x1, y1) {
    add((p) => {
      let s = `<path d="M${x0} ${y0 - 14}L${x1} ${y1 - 14}M${x0} ${y0 - 7}L${x1} ${y1 - 7}" stroke="${p.wood}" stroke-width="2.4"/>`;
      const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 24);
      for (let i = 0; i <= n; i++) { const k = i / n, x = x0 + (x1 - x0) * k, y = y0 + (y1 - y0) * k; s += `<path d="M${x} ${y + 2}V${y - 20}" stroke="${p.wood2}" stroke-width="3.2"/><path d="M${x - 3} ${y - 21}H${x + 3}" stroke="${p.snow}" stroke-width="3" stroke-linecap="round"/>`; }
      s += `<path d="M${x0} ${y0 - 15.5}L${x1} ${y1 - 15.5}" stroke="${p.snow}" stroke-width="2.2" stroke-linecap="round"/>`;
      return s;
    });
  }

  /** A rock sticking out of the snow, a cap of snow on it. */
  function rock(x, y, w) {
    const pts = [];
    for (let i = 0; i <= 10; i++) { const a = Math.PI + (i / 10) * Math.PI; pts.push([x + Math.cos(a) * w * (0.9 + r() * 0.2), y + Math.sin(a) * w * 0.55 * (0.85 + r() * 0.3)]); }
    fill(pts, "rock");
    dabs(pts, { n: 18, dir: 1.2, spread: 0.6, len: [8, 20], wid: [3, 6], cols: [["rock", 2], ["rock2", 2], ["peri", 1]] });
    add((p) => `<path d="M${x - w * 0.75} ${y - w * 0.32}Q${x} ${y - w * 0.72} ${x + w * 0.7} ${y - w * 0.3}Q${x} ${y - w * 0.42} ${x - w * 0.75} ${y - w * 0.32}Z" fill="${p.snow}"/>`);
  }

  if (kind === "fore") return fore();

  /** A tuft of dry grass poking through the snow, foot at (x, y). */
  function grass(x, y, h, n) {
    const blades = [];
    for (let i = 0; i < n; i++) {
      const bx = x + (r() - 0.5) * h * 0.9, lean = (r() - 0.5) * h * 0.5, bh = h * (0.55 + r() * 0.45);
      blades.push([bx, bx + lean * 0.4, bx + lean, bh, ["grass", "grass2", "grass3"][Math.floor(r() * 3)], (1 + r() * 1.6).toFixed(1)]);
    }
    add((p) => blades.map(([b0, b1, b2, bh, c, w]) => `<path d="M${b0.toFixed(1)} ${y}Q${b1.toFixed(1)} ${(y - bh * 0.6).toFixed(1)} ${b2.toFixed(1)} ${(y - bh).toFixed(1)}" fill="none" stroke="${p[c]}" stroke-width="${w}" stroke-linecap="round"/>`).join(""));
  }

  /** A yellow hiking signpost: a pole, a white plate with the place and its height, arrows with walking times. */
  function signpost(x, y, h) {
    const signs = [["Dorf", "15 min", 1], ["Bergstation", "2 h 10 min", -1], ["Seeweg", "35 min", 1]];
    add((p) => {
      let s = `<path d="M${x} ${y + 4}V${y - h}" stroke="${p.post}" stroke-width="9" stroke-linecap="round"/>`;
      s += `<rect x="${x - 58}" y="${y - h - 4}" width="116" height="26" rx="3" fill="${p.snow}"/>`;
      s += `<text x="${x}" y="${y - h + 14}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="14" fill="${p.signInk2}">Alp Sura 1820 m</text>`;
      signs.forEach(([place, time, dir], i) => {
        const sy = y - h + 30 + i * 34, x0 = dir > 0 ? x - 6 : x + 6, len = 176, tip = 16;
        const xe = x0 + dir * len;
        s += `<path d="M${x0} ${sy}H${xe - dir * tip}L${xe} ${sy + 14}L${xe - dir * tip} ${sy + 28}H${x0}Z" fill="${p.signY}"/>`;
        s += `<path d="M${x0} ${sy + 28}H${xe - dir * tip}L${xe} ${sy + 14}" fill="none" stroke="${p.signY2}" stroke-width="2"/>`;
        const tx = dir > 0 ? x0 + 10 : xe + tip + 4;
        s += `<text x="${tx}" y="${sy + 19}" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="14" fill="${p.signInk2}">${place}</text>`;
        s += `<text x="${dir > 0 ? xe - tip - 6 : x0 - 10}" y="${sy + 19}" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-size="13" fill="${p.signInk2}">${time}</text>`;
        s += `<path d="M${x0 + dir * 4} ${sy - 1}H${xe - dir * tip}" stroke="${p.snow}" stroke-width="3" stroke-linecap="round"/>`;
      });
      s += `<path d="M${x - 8} ${y - h - 6}Q${x} ${y - h - 14} ${x + 10} ${y - h - 6}" stroke="${p.snow}" stroke-width="6" stroke-linecap="round" fill="none"/>`;
      return s;
    });
  }

  /** The near ground: what stands closest, moving most as you scroll. */
  function fore() {
    // drifts of snow along the foot, deep at the corners where the trees stand
    const drift = [[0, 1140]];
    for (let x = 0; x <= W; x += 40) drift.push([x, 1190 + Math.cos((x / W) * Math.PI * 2) * -52 + Math.sin(x / 70) * 6]);
    const driftPoly = [...drift, [W, H], [0, H]];
    fill(driftPoly, "snow");
    dabs(driftPoly, { n: 520, dir: 0.04, spread: 0.2, len: [40, 120], wid: [10, 22], cols: [["snow", 6], ["snow2", 3], ["lav", 1.6], ["peach", 1.2], ["lav2", 0.4]] });
    // a fence running in from the right
    fence(1330, 1232, 1720, 1188);
    // grass through the snow
    for (const [gx, gy, gh, gn] of [[760, 1250, 110, 34], [870, 1250, 80, 22], [1250, 1250, 95, 30], [1390, 1250, 70, 20], [680, 1250, 60, 14]]) grass(gx, gy, gh, gn);
    // a rowan with its berries
    add((p) => {
      let s = `<path d="M1150 1250L1146 1090M1147 1150L1110 1112M1147 1128L1186 1094M1146 1095L1132 1060M1146 1095L1162 1056" stroke="${p.wood2}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`;
      for (const [bx, by] of [[1110, 1112], [1186, 1094], [1132, 1060], [1162, 1056]]) s += `<circle cx="${bx}" cy="${by}" r="7" fill="${p.berry}"/><circle cx="${bx + 6}" cy="${by + 3}" r="5" fill="${p.berry}"/><path d="M${bx - 7} ${by - 5}Q${bx} ${by - 11} ${bx + 9} ${by - 4}" stroke="${p.snow}" stroke-width="4" stroke-linecap="round" fill="none"/>`;
      return s;
    });
    signpost(575, 1250, 190);
    // the big firs at the corners
    for (const [fx, fy, fh] of [[300, 1262, 150], [60, 1270, 340], [190, 1275, 230], [1740, 1270, 220], [1990, 1272, 250], [1880, 1270, 370]]) fir(fx, fy, fh);
    const grain = [];
    for (let i = 0; i < 9000; i++) grain.push([(r() * W).toFixed(0), (850 + r() * (H - 850)).toFixed(0), r() < 0.6 ? "grainA" : "grainB", (0.6 + r() * 1.1).toFixed(1)]);
    return { calls, grain, chimneys: [] };
  }

  // ---- 1. the far range, pale with distance ----
  const far = [
    { x: 70, y: 520, l: 260, rr: 220 }, { x: 330, y: 445, l: 230, rr: 250 }, { x: 640, y: 575, l: 260, rr: 230 },
    { x: 900, y: 650, l: 220, rr: 210 }, { x: 1140, y: 615, l: 230, rr: 210 }, { x: 1330, y: 500, l: 220, rr: 200 },
    { x: 1790, y: 430, l: 250, rr: 230 }, { x: 2010, y: 505, l: 220, rr: 220 },
  ];
  for (const m of far) peak({ ...m, base: 800, lit: "haze", shade: "haze2", far: true });

  // ---- 2. the near range, with the horn ----
  peak({ x: 210, y: 575, l: 300, rr: 230, base: 830, rock: 0.6 });
  peak({ x: 500, y: 625, l: 220, rr: 250, base: 830, rock: 0.4 });
  peak({ x: 1010, y: 700, l: 230, rr: 230, base: 830 });
  peak({ x: 1555, y: 318, l: 250, rr: 300, base: 840, rock: 2.4, horn: true });
  peak({ x: 1900, y: 575, l: 240, rr: 260, base: 840, rock: 0.5 });

  // ---- 3. the forested shoulder in front of the mountains ----
  const shoulder = [[0, 790]];
  for (let x = 0; x <= W; x += 50) shoulder.push([x, 790 + Math.sin(x / 260) * 22 + Math.sin(x / 90 + 1) * 6 + (x > 900 && x < 1300 ? 18 : 0)]);
  const shoulderPoly = [...shoulder, [W, 900], [0, 900]];
  fill(shoulderPoly, "lav");
  dabs(shoulderPoly, { n: 700, dir: 0.08, cols: [["lav", 3], ["snow2", 2], ["peri", 1], ["peach", 1]] });
  // a band of fir along it, thick at the sides, thin behind the village and the headline
  for (let x = -10; x < W + 10; x += 9 + r() * 14) {
    const gy = 790 + Math.sin(x / 260) * 22 + Math.sin(x / 90 + 1) * 6 + (x > 900 && x < 1300 ? 18 : 0);
    const dense = x < 760 || x > 1700 ? 1 : 0.35;
    if (r() > dense) continue;
    const rows = x < 760 || x > 1700 ? 3 : 1;
    for (let k = 0; k < rows; k++) fir(x + (r() - 0.5) * 10, gy + 14 + k * 18 + r() * 8, 34 + r() * 40 + k * 8);
  }

  // ---- 4. the open snow below, with a frozen lake on the left ----
  const field = [[0, 880]];
  for (let x = 0; x <= W; x += 80) field.push([x, 880 + Math.sin(x / 300) * 10]);
  const fieldPoly = [...field, [W, H], [0, H]];
  fill(fieldPoly, "snow");
  dabs(fieldPoly, { n: 2400, dir: 0.05, spread: 0.15, len: [50, 150], wid: [12, 26],
    cols: [["snow", 6], ["snow2", 3], ["lav", 1.5], ["lav2", 0.5], ["peri", 0.15], ["peach", 1.7], ["peach2", 0.3]] });
  // the lake: an ellipse of ice, bright strokes across it
  const lake = [];
  for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2; lake.push([420 + Math.cos(a) * 380 + Math.sin(a * 3) * 14, 955 + Math.sin(a) * 52]); }
  fill(lake, "ice");
  dabs(lake, { n: 420, dir: 0, spread: 0.06, len: [50, 160], wid: [4, 9], cols: [["ice", 3], ["ice2", 3], ["snow", 1.5], ["peri", 0.8]] });

  // the railway along the far shore, crossing the lake's head on a stone viaduct (the red train is in swiss-life.tsx)
  const deck = 872, piers = [150, 222, 294, 366, 438, 510, 582, 654];
  add((p) => {
    let s = "";
    // the reflection of the piers in the ice
    for (const px of piers) s += `<path d="M${px} 930V${960 + (px % 3) * 6}" stroke="${p.stone2}" stroke-width="9" stroke-opacity=".25" stroke-linecap="round"/>`;
    for (const px of piers) s += `<rect x="${px - 7}" y="${deck + 6}" width="14" height="${930 - deck - 6}" fill="${p.stone}"/><rect x="${px + 2}" y="${deck + 6}" width="5" height="${930 - deck - 6}" fill="${p.stone2}"/>`;
    for (let i = 0; i < piers.length - 1; i++) {
      // the spandrel: stone from the deck down to a round arch that springs from the piers
      const a = piers[i] + 7, b = piers[i + 1] - 7, rad = (b - a) / 2, spring = deck + 12 + rad;
      s += `<path d="M${a} ${deck + 6}H${b}V${spring}A${rad} ${rad} 0 0 0 ${a} ${spring}Z" fill="${p.stone}"/>`;
      s += `<path d="M${b} ${spring}A${rad} ${rad} 0 0 0 ${a} ${spring}" fill="none" stroke="${p.stone2}" stroke-width="2.4"/>`;
    }
    s += `<rect x="${piers[0] - 30}" y="${deck}" width="${piers[piers.length - 1] - piers[0] + 60}" height="8" fill="${p.stone2}"/>`;
    s += `<path d="M-10 ${deck}H${piers[0] - 30}M${piers[piers.length - 1] + 30} ${deck}L862 ${deck + 6}" stroke="${p.stone2}" stroke-width="6"/>`;
    s += `<path d="M-10 ${deck - 1.5}H${piers[piers.length - 1] + 30}L862 ${deck + 4.5}" stroke="${p.cable}" stroke-width="1.6"/>`;
    s += `<path d="M${piers[0] - 30} ${deck - 2}H${piers[piers.length - 1] + 30}" stroke="${p.snow}" stroke-width="2" stroke-opacity=".9" stroke-dasharray="14 6"/>`;
    return s;
  });

  // ---- 5. the cable car line from the village up toward the left peaks ----
  const pylons = [[820, 905, 70], [640, 812, 62], [470, 712, 56]];
  add((p) => {
    let s = `<path d="M880 930L640 760L460 660L300 590" fill="none" stroke="${p.cable}" stroke-width="2.2" stroke-opacity=".85"/>`;
    s += `<path d="M880 938L640 768L460 668L300 598" fill="none" stroke="${p.cable}" stroke-width="1.4" stroke-opacity=".6"/>`;
    for (const [px, py, ph] of pylons) s += `<path d="M${px - 9} ${py}L${px} ${py - ph}L${px + 9} ${py}" fill="none" stroke="${p.cable}" stroke-width="4"/><path d="M${px - 14} ${py - ph}L${px + 14} ${py - ph}" stroke="${p.cable}" stroke-width="4"/>`;
    // the top station
    s += `<rect x="270" y="572" width="44" height="28" fill="${p.wood2}"/><path d="M262 574L292 556L322 574Z" fill="${p.roof}"/>`;
    // the valley station
    s += `<rect x="862" y="916" width="58" height="34" fill="${p.wood}"/><path d="M854 918L891 896L928 918Z" fill="${p.roof}"/>`;
    return s;
  });

  // hay barns up on the shoulder, fences and rocks in the open snow
  barn(850, 814, 30, 1);
  barn(1322, 810, 24, 0);
  barn(1705, 828, 26, 1);
  barn(612, 846, 28, 0);
  fence(40, 1088, 520, 1122);
  fence(1490, 1078, 1990, 1110);
  rock(760, 1062, 26);
  rock(1610, 1160, 32);
  rock(300, 1186, 22);

  // ---- 6. the village: chalets around the Apotheke and the church ----
  const firsBehind = [[1030, 880, 58], [1110, 872, 70], [1640, 875, 66], [1700, 880, 52], [1880, 870, 74], [1950, 875, 60]];
  for (const [fx, fy, fh] of firsBehind) fir(fx, fy, fh);
  // the church: white tower, dark pointed spire
  add((p) => `<rect x="1192" y="790" width="34" height="110" fill="${p.tower}"/><rect x="1192" y="790" width="10" height="110" fill="${p.roofShade}" opacity=".5"/>` +
    `<path d="M1186 792L1209 700L1232 792Z" fill="${p.spire}"/><path d="M1209 700L1232 792L1214 792Z" fill="${p.rock2}" opacity=".5"/>` +
    `<circle cx="1209" cy="697" r="3.4" fill="${p.lamp}"/><path d="M1209 693V684M1205 688H1213" stroke="${p.lamp}" stroke-width="1.6"/>` +
    // the belfry: two arched openings; the clock below, its hands at ten to two
    `<path d="M1198 816V806A4 4 0 0 1 1206 806V816ZM1212 816V806A4 4 0 0 1 1220 806V816Z" fill="${p.spire}"/>` +
    `<circle cx="1209" cy="840" r="9" fill="${p.snow}" stroke="${p.spire}" stroke-width="1.6"/><path d="M1209 840L1204 836M1209 840L1214 834" stroke="${p.spire}" stroke-width="1.6" stroke-linecap="round"/>` +
    `<rect x="1203" y="862" width="12" height="20" rx="6" fill="${p.glow ? p.winLit : p.win}"/>` +
    `<path d="M1150 905L1150 860L1192 860L1192 905Z" fill="${p.tower}"/><path d="M1144 862L1171 836L1198 862Z" fill="${p.roof}"/>` +
    `<rect x="1160" y="874" width="8" height="14" rx="4" fill="${p.glow ? p.winLit : p.win}"/><rect x="1176" y="874" width="8" height="14" rx="4" fill="${p.glow ? p.winLit : p.win}"/>`);
  // the flagpole between the church and the Apotheke (the flag itself waves in swiss-life.tsx)
  add((p) => `<path d="M1250 990V822" stroke="${p.cable}" stroke-width="3"/><circle cx="1250" cy="820" r="3" fill="${p.lamp}"/>`);
  chalet(985, 930, 92, 66, { lit: [1, 0, 1] });
  chalet(1110, 950, 104, 74, { body: "red", lit: [0, 1, 1] });
  chalet(1740, 945, 110, 78, { lit: [1, 1, 0] });
  chalet(1870, 965, 116, 82, { body: "red", lit: [1, 0, 1] });
  chalet(1660, 900, 70, 50, { lit: [0, 1, 0] });
  // the Apotheke: a plastered house, a sign, a green cross that hangs out over the street
  add((p) => {
    const x = 1300, y = 975, w = 280, h = 120;
    let s = `<rect x="1514" y="784" width="13" height="40" fill="${p.plaster2}"/><rect x="1511" y="781" width="19" height="6" fill="${p.snow}"/>`;
    s += `<rect x="${x}" y="${y - h}" width="${w}" height="${h}" fill="${p.plaster}"/><rect x="${x}" y="${y - h}" width="${w * 0.08}" height="${h}" fill="${p.plaster2}"/>`;
    s += `<path d="M${x - 24} ${y - h + 4}L${x + w / 2} ${y - h - 78}L${x + w + 24} ${y - h + 4}Z" fill="${p.wood2}"/>`;
    s += `<path d="M${x - 28} ${y - h}L${x + w / 2} ${y - h - 84}L${x + w / 2} ${y - h - 20}Z" fill="${p.roof}"/><path d="M${x + w / 2} ${y - h - 84}L${x + w + 28} ${y - h}L${x + w / 2} ${y - h - 20}Z" fill="${p.roofShade}"/>`;
    s += `<path d="M${x - 28} ${y - h}Q${x + w / 2} ${y - h - 10} ${x + w + 28} ${y - h}L${x + w + 26} ${y - h + 9}Q${x + w / 2} ${y - h + 2} ${x - 26} ${y - h + 9}Z" fill="${p.roof}"/>`;
    s += `<rect x="${x + 24}" y="${y - h + 14}" width="${w - 48}" height="30" fill="${p.sign}"/>`;
    s += `<text x="${x + w / 2}" y="${y - h + 37}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="25" letter-spacing="3" fill="${p.signInk}">APOTHEKE</text>`;
    if (p.glow) s += `<rect x="${x + 22}" y="${y - 70}" width="150" height="60" rx="10" fill="${p.winLit}" opacity=".4" filter="url(#glow)"/>`;
    s += `<rect x="${x + 28}" y="${y - 64}" width="138" height="54" fill="${p.glow ? p.winLit : p.win}"/>`;
    // the shop window: a shelf of bottles and boxes, a frame and a sill of snow
    const goods = ["green", "red", "peach2", "signInk", "ice", "green", "red2", "peach2"];
    goods.forEach((g, i) => { const gx = x + 36 + i * 16, tall = 10 + ((i * 7) % 4) * 3; s += `<rect x="${gx}" y="${y - 18 - tall}" width="9" height="${tall}" rx="2" fill="${p[g]}" opacity="${p.glow ? 0.55 : 0.9}"/>`; });
    s += `<path d="M${x + 30} ${y - 17}H${x + 164}" stroke="${p.wood2}" stroke-width="2"/><rect x="${x + 28}" y="${y - 64}" width="138" height="54" fill="none" stroke="${p.wood2}" stroke-width="3"/>`;
    s += `<path d="M${x + 24} ${y - 8}H${x + 170}" stroke="${p.snow}" stroke-width="4" stroke-linecap="round"/>`;
    s += `<rect x="${x + 196}" y="${y - 70}" width="40" height="70" fill="${p.glow ? p.winLit : p.wood2}"/><circle cx="${x + 230}" cy="${y - 34}" r="2" fill="${p.lamp}"/>`;
    // a bench by the door, snow on its seat
    s += `<path d="M${x + 246} ${y}V${y - 14}M${x + 270} ${y}V${y - 14}" stroke="${p.wood2}" stroke-width="3"/><rect x="${x + 242}" y="${y - 17}" width="32" height="4" fill="${p.wood}"/><path d="M${x + 242} ${y - 18}H${x + 274}" stroke="${p.snow}" stroke-width="3" stroke-linecap="round"/>`;
    // the hanging cross
    const cx = x + w + 30, cy = y - h + 10;
    s += `<path d="M${x + w} ${cy}L${cx} ${cy}" stroke="${p.wood2}" stroke-width="3"/>`;
    if (p.glow) s += `<rect x="${cx - 8}" y="${cy - 4}" width="56" height="56" rx="12" fill="${p.green}" opacity=".5" filter="url(#glow)"/>`;
    s += `<rect x="${cx - 2}" y="${cy + 2}" width="44" height="44" rx="4" fill="${p.green}"/>`;
    s += `<path d="M${cx + 14} ${cy + 8}h12v10h10v12h-10v10h-12v-10h-10v-12h10z" fill="${p.cross}"/>`;
    return s;
  });
  // lamps along the street
  for (const [lx, ly] of [[1080, 1000], [1226, 1016], [1620, 1010], [1820, 1030]]) {
    add((p) => (p.glow ? `<circle cx="${lx}" cy="${ly - 40}" r="22" fill="${p.lamp}" opacity=".45" filter="url(#glow)"/>` : "") +
      `<path d="M${lx} ${ly}L${lx} ${ly - 38}" stroke="${p.cable}" stroke-width="3"/><circle cx="${lx}" cy="${ly - 40}" r="5" fill="${p.lamp}"/>`);
  }
  // the path from the village down to us
  const path = [[1420, 985], [1470, 985], [1240, 1120], [960, 1250], [880, 1250], [1180, 1110]];
  dabs(path, { n: 150, dir: 2.6, spread: 0.2, len: [20, 60], wid: [3, 7], cols: [["lav2", 3], ["lav", 2]] });

  // ---- 7. the paper's tooth: a stipple over all the land ----
  const grain = [];
  for (let i = 0; i < 42000; i++) {
    const x = r() * W, y = 300 + r() * (H - 300);
    grain.push([x.toFixed(0), y.toFixed(0), r() < 0.6 ? "grainA" : "grainB", (0.6 + r() * 1.1).toFixed(1)]);
  }
  chimneys.push([Math.round(1520 * 1.44), Math.round(778 * 1.44)]);
  return { calls, grain, chimneys };
}

function svg(scene, p, mask) {
  const body = scene.calls.map((f) => f(p)).join("");
  const grain = scene.grain.map(([x, y, c, rad]) => `<circle cx="${x}" cy="${y}" r="${rad}" fill="${p[c]}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
  <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="10"/></filter>
  <filter id="rough" x="-2%" y="-2%" width="104%" height="104%">
    <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="4" result="n"/>
    <feDisplacementMap in="SourceGraphic" in2="n" scale="7" xChannelSelector="R" yChannelSelector="G"/>
  </filter>
  <mask id="land"><g filter="url(#rough)">${mask}</g></mask>
</defs>
<g filter="url(#rough)">${body}</g>
<g mask="url(#land)" opacity="${p.glow ? 0.55 : 0.35}">${grain}</g>
</svg>`;
}

const sheets = { land: build("land"), fore: build("fore") };
console.log("chimney tops (sheet px):", JSON.stringify(sheets.land.chimneys));
mkdirSync(out, { recursive: true });
const png = process.argv.indexOf("--png");
// The grain lies only on the painted shapes: the mask is each sheet painted in plain white.
const white = new Proxy({}, { get: (_, k) => (k === "glow" ? 0 : "#fff") });
for (const [name, sheet] of Object.entries(sheets)) {
  const mask = sheet.calls.map((f) => f(white)).join("");
  for (const mode of ["day", "night"]) {
    const buf = Buffer.from(svg(sheet, PAL[mode], mask));
    const img = sharp(buf, { density: 72, limitInputPixels: false });
    await img.clone().webp({ quality: 84, alphaQuality: 90, effort: 5 }).toFile(join(out, `${name}-${mode}.webp`));
    if (png > 0) await img.clone().png().toFile(join(process.argv[png + 1], `${name}-${mode}.png`));
    console.log("wrote", name, mode);
  }
}
