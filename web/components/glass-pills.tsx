"use client";

import { useEffect, useRef, useState } from "react";
import { onFrame } from "@/components/frame";
import { Pilvi, type Mood } from "@/components/mascot";
import { isStill, onMotionChange } from "@/components/motion";
import { VEIL_RGB } from "@/components/scene/sky-shader";
import { scene, SCENE_EVENT, SHEET } from "@/components/scene/state";

// The landing's forecasters: Pilvi as two capsules of clear liquid glass, with rain drops of the same glass under them.
//
// Drawn by us in one WebGL 2 canvas laid over the hero. Each capsule is a lens over the painting behind the page
// (components/scene/painting.tsx). A WebGL canvas cannot read the pixels under it, so the shader paints that piece of
// the painting again, from the same parts and the same numbers: the live sky canvas as a texture, the land and the
// foreground sheets by day and by night, cross-faded and shifted exactly as the page has them on this frame
// (components/scene/state.ts), the warm light on the snow, the snowflakes that are passing, the polar dusk. That
// picture is what the capsule bends: magnified in the middle and folded over at the rim, the colours split a little
// at the edge, under a bright fresnel rim and highlights that follow the light (which follows the pointer). So a
// roofline, a lit window or the northern light is really bent inside the pill, wherever it is dragged.
//
// They are physical. The pointer pushes them away (harder the faster it moves), they can be grabbed and thrown,
// they bounce softly off the edges of the hero and off each other, squash on impact, and drift back home. Their eyes
// follow the pointer. With reduced motion, or the page's pause switch, they sit still at home and cannot be moved.
// Without WebGL 2, or while the painting has no live sky, the drawn Pilvi (components/mascot.tsx) stands in, moved
// by the same physics. The loop is the page's one loop (components/frame.ts), drawn right after the painting's.

// The weather colours, taken from the painting: the cobalt of its sky, the light in its windows, the red of its houses.
const TINT: Record<Mood, [number, number, number, number]> = {
  calm: [0.36, 0.58, 1.0, 0.5],
  watch: [1.0, 0.76, 0.3, 0.55],
  storm: [1.0, 0.36, 0.22, 0.55],
};
const DROPS: Record<Mood, number> = { calm: 1, watch: 2, storm: 3 };
const HOME_ANGLE = -0.244; // 14 degrees, the tilt of the logo's capsule
const MAX = 8; // capsules the shader draws: 2 pills and 3 drops each
const FLAKES = 8; // snowflakes near the pills that the lens bends along
const SHEETS = ["land-day", "land-night", "fore-day", "fore-night"]; // texture units 1 to 4; the sky is unit 0

const VERT = `#version 300 es
const vec2 P[3] = vec2[](vec2(-1., -1.), vec2(3., -1.), vec2(-1., 3.));
void main() { gl_Position = vec4(P[gl_VertexID], 0., 1.); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;      // canvas size, css px
uniform float uDpr;
uniform vec2 uOff;      // canvas top-left in the window, css px
uniform vec2 uScene;    // the painting's box, css px, pinned to the top left of the window
uniform vec4 uCover;    // where the painted sheet lies in that box before any zoom: left, top, width, height
uniform sampler2D uSky;
uniform sampler2D uLandD, uLandN, uForeD, uForeN;
uniform vec3 uLand;     // the land layer on this frame: shift x, y (px) and zoom about the middle
uniform vec3 uFore;
uniform float uLod;     // mip level of the sheets that is one texel to one screen pixel
uniform float uNight;   // how far the night sheets have faded in over the day ones
uniform float uWarm;    // warm light on the snow
uniform vec4 uVeil;     // the polar dusk: its colour, and how much of it
uniform vec4 uFlake[${FLAKES}];  // snowflakes near the pills: x, y (window px), radius, opacity
uniform vec3 uFlakeC;
uniform vec3 uLight;    // towards the light, y down
uniform vec4 uA[${MAX}];     // centre x, y, half length, radius
uniform vec4 uB[${MAX}];     // cos, sin, squash, 1 for a pill with eyes
uniform vec4 uC[${MAX}];     // tint rgb, amount
uniform vec4 uE[2];     // gaze x, y, blink, squint
out vec4 o;

// Soft light, as CSS blends it (mix-blend-mode: soft-light).
float soft(float b, float s) {
  float d = b <= .25 ? ((16. * b - 12.) * b + 4.) * b : sqrt(b);
  return s <= .5 ? b - (1. - 2. * s) * b * (1. - b) : b + (2. * s - 1.) * (d - b);
}
// A point of the window, in the box of a layer before its shift and zoom.
vec2 unzoom(vec2 v, vec3 m) { return (v - m.xy - uScene * .5) / m.z + uScene * .5; }
// One sheet at that point: the night version faded in over the day version. Premultiplied.
vec4 sheet(sampler2D day, sampler2D night, vec2 q, float lod) {
  vec2 uv = clamp((q - uCover.xy) / uCover.zw, 0., 1.);
  vec4 d = textureLod(day, uv, lod), n = textureLod(night, uv, lod) * uNight;
  return n + d * (1. - n.a);
}
// The painting at a point of the hero, layer by layer, as the page shows it right now. The second number softens it by that many
// mip levels: where the lens stretches the picture, the pastel grain would otherwise be drawn out into streaks.
vec3 back(vec2 p, float blur) {
  float lod = max(uLod + blur, 0.);
  vec2 v = p + uOff;
  vec3 c = texture(uSky, clamp(v / uScene, 0., 1.)).rgb;
  // The land, with the warm wash of dusk and dawn blended into it the way the page does: soft light where there
  // is land under it, plain where there is none.
  vec2 q = unzoom(v, uLand);
  vec4 l = sheet(uLandD, uLandN, q, lod);
  float g = (q.y / uScene.y - .38) / .62;
  if (uWarm > 0. && g > 0.) {
    vec4 w = (g < .3 ? mix(vec4(0.), vec4(.55, .302, .259, .55), g / .3) : mix(vec4(.55, .302, .259, .55), vec4(.336, .188, .267, .4), (g - .3) / .7)) * uWarm;
    vec3 s = w.rgb / max(w.a, 1e-4), b = l.rgb / max(l.a, 1e-4);
    vec3 lit = vec3(soft(b.r, s.r), soft(b.g, s.g), soft(b.b, s.b));
    l = vec4(w.a * (1. - l.a) * s + w.a * l.a * lit + (1. - w.a) * l.rgb, w.a + l.a * (1. - w.a));
  }
  c = c * (1. - l.a) + l.rgb;
  for (int i = 0; i < ${FLAKES}; i++) {
    vec4 f = uFlake[i];
    if (f.z <= 0.) break;
    c = mix(c, uFlakeC, f.w * (1. - smoothstep(f.z - .7, f.z + .7, length(v - f.xy))));
  }
  vec4 f = sheet(uForeD, uForeN, unzoom(v, uFore), lod);
  c = c * (1. - f.a) + f.rgb;
  return c * mix(vec3(1.), uVeil.rgb, uVeil.a);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y * uDpr - gl_FragCoord.y) / uDpr;
  vec3 col = vec3(0.);
  float alpha = 0.;
  float shadow = 0.;
  vec2 L2 = normalize(uLight.xy);
  vec3 H = normalize(uLight + vec3(0., 0., 1.));
  for (int i = 0; i < ${MAX}; i++) {
    vec4 A = uA[i];
    if (A.w < 0.5) continue;
    vec2 l = p - A.xy;
    float reach = A.z + A.w + A.w * 0.9 + 8.;
    if (dot(l, l) > reach * reach) continue;
    vec4 B = uB[i];
    mat2 R = mat2(B.x, -B.y, B.y, B.x);
    vec2 sc = vec2(1. + B.z, 1. - B.z);
    vec2 q = (R * l) / sc;
    vec2 dv = q - vec2(clamp(q.x, -A.z, A.z), 0.);
    float rho = length(dv);
    float d = rho - A.w;

    // A soft shadow, dropped a little below.
    vec2 qs = (R * (l - vec2(A.w * 0.12, A.w * 0.42))) / sc;
    float ds = length(qs - vec2(clamp(qs.x, -A.z, A.z), 0.)) - A.w;
    shadow = max(shadow, 0.3 * (1. - smoothstep(-A.w * 0.35, A.w * 0.5, ds)));

    float aa = 1. - smoothstep(-0.75, 0.75, d);
    if (aa <= 0.) continue;
    vec2 gl = rho > 1e-3 ? dv / rho : vec2(0., -1.);
    vec2 g = vec2(B.x * gl.x - B.y * gl.y, B.y * gl.x + B.x * gl.y);
    float t = clamp(rho / A.w, 0., 1.);
    float h = sqrt(max(1. - t * t, 0.));
    vec3 n = normalize(vec3(g * t, h + 0.12));

    // The lens. Across most of the capsule the painting is simply a quarter larger, so a roof or a window stays a
    // roof or a window; in the last third before the rim the far side is folded in, mirrored. Red bends least, blue most.
    float bend = (0.2 * t + 1.25 * pow(t, 8.)) * A.w;
    float slope = 0.8 - 10. * pow(t, 7.);
    float blur = clamp(log2(max(abs(slope), abs(0.8 - 1.25 * pow(t, 7.)))), -0.5, 2.5) + 2.4 * (1. - smoothstep(0., 0.5, abs(slope)));
    float split = 0.03 + 0.1 * pow(t, 4.);
    vec3 c = vec3(
      back(p - g * bend * (1. - split), blur).r,
      back(p - g * bend, blur).g,
      back(p - g * bend * (1. + split), blur).b);

    // The colour of the weather: one half of the capsule clear, the other half tinted, like the logo.
    vec4 C = uC[i];
    float side = B.w > 0.5 ? mix(0.16, 1., smoothstep(-0.2, 0.2, q.x / max(A.z, 1.))) : 1.;
    c = mix(c, C.rgb * (dot(c, vec3(0.3, 0.55, 0.15)) * 1.2 + 0.46), C.a * side);
    c = c * (1.14 - 0.2 * pow(t, 5.)) + 0.02;
    // The far sky mirrored in the curved wall, stronger towards the rim.
    float f = pow(1. - n.z, 2.4);
    c += back(p + g * A.w * (2.5 + 3. * t), 3.5) * f * 0.9;

    // Rim: fresnel, brightest towards the light and again on the far side.
    float ld = dot(g, L2);
    c += f * (0.2 + 0.7 * pow(max(ld, 0.), 1.4) + 0.34 * pow(max(-ld, 0.), 2.));
    c += smoothstep(A.w - 2.4, A.w - 0.9, rho) * (0.16 + 0.34 * abs(ld));
    // Light gathered on the inside of the far wall.
    float ca = pow(max(-ld, 0.), 2.) * smoothstep(0.5, 0.92, t) * (1. - smoothstep(0.92, 1., t));
    c += ca * mix(vec3(1.), C.rgb, 0.55) * 0.3;
    // Highlights.
    float nh = max(dot(n, H), 0.);
    c += pow(nh, 46.) * 0.34 + pow(nh, 240.) * 0.85;

    if (B.w > 0.5) {
      vec4 E = uE[i];
      vec2 ec = vec2(-0.74 * A.w, 0.03 * A.w) + E.xy * A.w * 0.16;
      vec2 er = vec2(0.15, 0.225 * (1. - 0.9 * E.z)) * A.w;
      for (int s = 0; s < 2; s++) {
        vec2 e = q - (ec + vec2((float(s) - 0.5) * 0.64 * A.w, 0.));
        float ed = (length(e / er) - 1.) * min(er.x, er.y);
        float ea = 1. - smoothstep(-0.8, 0.8, ed);
        float lid = -er.y * (1. - E.w * 1.1);
        ea *= smoothstep(lid - 1., lid + 1., e.y);
        c = mix(c, vec3(0.035, 0.06, 0.17), ea * 0.95);
        float ga = (1. - smoothstep(er.x * 0.2, er.x * 0.34, length(e - vec2(0.3, -0.38) * er))) * (1. - E.z);
        c = mix(c, vec3(1.), ga * ea);
      }
    }
    col = c * aa + col * (1. - aa);
    alpha = aa + alpha * (1. - aa);
  }
  o = vec4(col, alpha + shadow * (1. - alpha));
}`;

type Drop = { x: number; y: number; vx: number; vy: number; size: number };
type Pill = {
  el: HTMLElement; on: boolean; r: number; a: number;
  x: number; y: number; vx: number; vy: number; hx: number; hy: number;
  ang: number; av: number; sq: number; sv: number;
  mood: Mood; tint: number[]; squint: number; gx: number; gy: number;
  blinkAt: number; freeUntil: number; drops: Drop[];
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function compile(gl: WebGL2RenderingContext) {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn("glass pills shader:", gl.getShaderInfoLog(sh));
      return null;
    }
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  return gl.getProgramParameter(prog, gl.LINK_STATUS) ? prog : null;
}

// A browser can take WebGL away from a page (too many contexts, a GPU reset, a tab long in the background). Then the
// drawing starts again on a fresh canvas: when the browser offers the context back, or after a moment if it does not.
// Three tries per page view, so a browser without working WebGL stays on the still version instead of looping.
const RETRIES = 3;
function useReboot() {
  const [gen, setGen] = useState(0);
  const reboot = (canvas: HTMLCanvasElement) => {
    if (gen >= RETRIES) return;
    let done = false;
    const go = () => { if (done) return; done = true; clearTimeout(t); setGen((g) => g + 1); };
    const t = setTimeout(go, 1500);
    canvas.addEventListener("webglcontextrestored", go, { once: true });
  };
  return [gen, reboot] as const;
}

export function GlassPills({ mood = "calm", title }: { mood?: Mood; title?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const elA = useRef<HTMLDivElement>(null);
  const elB = useRef<HTMLDivElement>(null);
  const base = useRef(mood);
  const [gen, reboot] = useReboot();
  const other: Mood = mood === "storm" ? "calm" : "storm";

  useEffect(() => {
    base.current = mood;
    dispatchEvent(new Event("shortcast-pills-mood"));
  }, [mood]);

  useEffect(() => {
    const host = wrap.current, canvas = canvasRef.current, handles = layer.current;
    if (!host || !canvas || !handles || !elA.current || !elB.current) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const still = () => reduced.matches || isStill();

    const mk = (el: HTMLElement, m: Mood): Pill => ({
      el, on: false, r: 40, a: 42, x: 0, y: 0, vx: 0, vy: 0, hx: 0, hy: 0, ang: HOME_ANGLE, av: 0, sq: 0, sv: 0,
      mood: m, tint: [...TINT[m]], squint: 0, gx: 0, gy: 0, blinkAt: 2 + Math.random() * 3, freeUntil: 0,
      drops: [0, 1, 2].map(() => ({ x: 0, y: 0, vx: 0, vy: 0, size: 0 })),
    });
    const pills = [mk(elA.current, base.current), mk(elB.current, base.current === "storm" ? "calm" : "storm")];

    // ---- the glass ----
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false });
    const prog = gl && compile(gl);
    const U: Record<string, WebGLUniformLocation | null> = {};
    const textures: (WebGLTexture | null)[] = [];
    let sheets = 0, sheetW = SHEET.w, skyFrame = -1, lost = false, gone = false, scenery = scene.scenery;
    if (gl && prog) {
      gl.useProgram(prog);
      for (const n of ["uRes", "uDpr", "uOff", "uScene", "uCover", "uSky", "uLandD", "uLandN", "uForeD", "uForeN", "uLand", "uFore", "uNight", "uWarm", "uVeil", "uFlakeC", "uLight", "uLod"]) U[n] = gl.getUniformLocation(prog, n);
      for (const n of ["uA", "uB", "uC", "uE", "uFlake"]) U[n] = gl.getUniformLocation(prog, `${n}[0]`);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      ["uSky", "uLandD", "uLandN", "uForeD", "uForeN"].forEach((n, unit) => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        gl.uniform1i(U[n], unit);
        textures.push(t);
      });
    }
    const glOk = () => !!(gl && prog) && !lost;
    const onLost = (e: Event) => { e.preventDefault(); lost = true; delete handles.dataset.gl; canvas.style.opacity = "0"; reboot(canvas); };
    canvas.addEventListener("webglcontextlost", onLost);

    // The painted sheets, the same files the page shows (so they come from the browser's cache), no larger than this
    // screen can show them through a lens, with mip levels so the pastel grain does not shimmer as a pill moves.
    const tickets: number[] = [];
    const loadSheet = async (name: string, unit: number) => {
      if (!gl) return;
      const ticket = (tickets[unit] = (tickets[unit] ?? 0) + 1);
      const img = new Image();
      img.decoding = "async";
      // The Swiss scenery has its own land and foreground (lib/scenery.ts).
      img.src = `/art/${scenery === "ch" ? "ch/" : ""}${name}.webp`;
      await img.decode();
      const want = Math.max(innerWidth / SHEET.w, innerHeight / SHEET.h) * SHEET.fore * Math.min(devicePixelRatio || 1, 2) * 1.3;
      const k = Math.min(1, Math.max(0.36, want));
      let source: TexImageSource = img;
      try {
        source = await createImageBitmap(img, { resizeWidth: Math.round(img.naturalWidth * k), resizeHeight: Math.round(img.naturalHeight * k), resizeQuality: "high", premultiplyAlpha: "premultiply" });
      } catch { /* an older browser: the image itself, full size */ }
      // A switch of scenery while this sheet was on its way: a newer load brings the right one.
      if (!gone && glOk() && ticket === tickets[unit]) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, textures[unit]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        sheetW = "width" in source ? (source.width as number) : SHEET.w;
        sheets++;
        kick();
      }
      if ("close" in source) source.close();
    };

    // ---- layout: where home is, how big they are ----
    let W = 0, H = 0, dpr = 1;
    let avoid: { x0: number; y0: number; x1: number; y1: number } | null = null;
    const section = host.parentElement;
    const layout = (reset: boolean) => {
      const box = host.getBoundingClientRect();
      W = box.width;
      H = box.height;
      dpr = Math.min(devicePixelRatio || 1, 2);
      if (W * H * dpr * dpr > 3_600_000) dpr = Math.max(1, Math.sqrt(3_600_000 / (W * H)));
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      const anchor = section?.querySelector<HTMLElement>("[data-pills-anchor]")?.getBoundingClientRect();
      const keep = section?.querySelector<HTMLElement>("[data-pills-avoid]")?.getBoundingClientRect();
      avoid = keep ? { x0: keep.left - box.left - 10, y0: keep.top - box.top - 10, x1: keep.right - box.left + 10, y1: keep.bottom - box.top + 10 } : null;
      const h = anchor ? { l: anchor.left - box.left, r: anchor.right - box.left, t: anchor.top - box.top, b: anchor.bottom - box.top } : { l: W * 0.25, r: W * 0.75, t: H * 0.3, b: H * 0.6 };
      const [A, B] = pills;
      if (W >= 1024) {
        const s = clamp(W / 1440, 0.82, 1.2);
        A.on = B.on = true;
        A.r = 54 * s; B.r = 39 * s;
        A.hx = Math.min(h.r + 170 * s, W - A.r * 2.6);
        A.hy = h.t + (h.b - h.t) * 0.08; // up in the northern light
        B.hx = Math.max(h.l - 130 * s, B.r * 2.8);
        B.hy = h.t + (h.b - h.t) * 0.74;
      } else {
        A.on = true; B.on = false;
        A.r = W < 640 ? 30 : 38;
        A.hx = W / 2;
        A.hy = h.t - A.r * 2.5;
      }
      for (const p of pills) {
        p.a = p.r * 1.05;
        p.el.style.display = p.on ? "" : "none";
        p.el.style.left = p.el.style.top = "0";
        p.el.style.width = `${2 * (p.a + p.r)}px`;
        p.el.style.height = `${2 * p.r}px`;
        if (reset || !p.on) {
          p.x = p.hx; p.y = p.hy; p.vx = p.vy = p.av = p.sq = p.sv = 0; p.ang = HOME_ANGLE;
          for (const [k, d] of p.drops.entries()) { const at = dropAnchor(p, k); d.x = at.x; d.y = at.y; d.vx = d.vy = 0; d.size = k < DROPS[p.mood] ? 1 : 0; }
        }
      }
    };
    const DROP_X = [0, -0.62, 0.62], DROP_LEN = [0.56, 0.36, 0.78];
    function dropAnchor(p: Pill, k: number) {
      return { x: p.x + DROP_X[k] * p.r - Math.sin(p.ang - HOME_ANGLE) * p.r, y: p.y + p.r * (1.5 + k * 0.06) + DROP_LEN[k] * p.r * 0.5 };
    }

    // ---- pointer ----
    const ptr = { x: 0, y: 0, vx: 0, vy: 0, seen: false, at: 0, mouse: false };
    let drag: { p: Pill; ox: number; oy: number; id: number } | null = null;
    let box = host.getBoundingClientRect();
    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      const x = e.clientX - box.left, y = e.clientY - box.top;
      const dt = Math.max(1, now - ptr.at) / 1000;
      if (ptr.seen && dt < 0.12) {
        ptr.vx += ((x - ptr.x) / dt - ptr.vx) * 0.45;
        ptr.vy += ((y - ptr.y) / dt - ptr.vy) * 0.45;
      } else ptr.vx = ptr.vy = 0;
      ptr.x = x; ptr.y = y; ptr.at = now; ptr.seen = true;
      ptr.mouse = e.pointerType === "mouse";
    };
    const onDown = (p: Pill) => (e: PointerEvent) => {
      if (e.button !== 0 || still()) return;
      box = host.getBoundingClientRect();
      onMove(e);
      ptr.vx = ptr.vy = 0;
      drag = { p, ox: ptr.x - p.x, oy: ptr.y - p.y, id: e.pointerId };
      p.el.setPointerCapture(e.pointerId);
      p.el.dataset.drag = "";
      p.sv -= 1.6;
      e.preventDefault();
    };
    const onUp = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      const p = drag.p;
      const stale = performance.now() - ptr.at > 90;
      p.vx = stale ? 0 : clamp(ptr.vx, -2800, 2800);
      p.vy = stale ? 0 : clamp(ptr.vy, -2800, 2800);
      p.av += clamp((drag.ox * p.vy - drag.oy * p.vx) * 0.00004, -6, 6);
      p.freeUntil = clock + 1.3;
      delete p.el.dataset.drag;
      drag = null;
    };
    const downs = pills.map((p) => onDown(p));
    pills.forEach((p, i) => {
      p.el.addEventListener("pointerdown", downs[i]);
      p.el.addEventListener("pointerup", onUp);
      p.el.addEventListener("pointercancel", onUp);
    });
    addEventListener("pointermove", onMove, { passive: true });

    // Rows that carry a weather (data-mood): point at one, or tab to it, and the first pill takes it on.
    const onOver = (e: Event) => {
      const m = e.target instanceof Element ? (e.target.closest<HTMLElement>("[data-mood]")?.dataset.mood as Mood | undefined) : undefined;
      pills[0].mood = m && m in TINT ? m : base.current;
    };
    const onBase = () => { pills[0].mood = base.current; pills[1].mood = base.current === "storm" ? "calm" : "storm"; if (still()) frame(); };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("focusin", onOver);
    addEventListener("shortcast-pills-mood", onBase);

    // ---- physics ----
    let clock = 0;
    const hit = (p: Pill, impact: number) => { p.sv -= clamp(impact * 0.0042, 0, 4.2); };
    const spine = (p: Pill, px: number, py: number) => {
      const c = Math.cos(p.ang), s = Math.sin(p.ang);
      const along = clamp((px - p.x) * c + (py - p.y) * s, -p.a, p.a);
      return { x: p.x + c * along, y: p.y + s * along };
    };
    const step = (dt: number) => {
      for (const p of pills) {
        if (!p.on) continue;
        let ax = 0, ay = 0, aa = 0;
        const bob = Math.sin(clock * 0.9 + p.r) * 5;
        if (drag?.p === p) {
          ax = (ptr.x - drag.ox - p.x) * 300 - p.vx * 28;
          ay = (ptr.y - drag.oy - p.y) * 300 - p.vy * 28;
          aa = (HOME_ANGLE + clamp(p.vx * 0.0007, -0.7, 0.7) - p.ang) * 70 - p.av * 10;
        } else {
          const free = clock < p.freeUntil;
          const k = free ? 0 : 11 * clamp((clock - p.freeUntil) / 0.9, 0, 1);
          const damp = free ? 0.7 : 2.6;
          ax = (p.hx - p.x) * k - p.vx * damp;
          ay = (p.hy + bob - p.y) * k - p.vy * damp;
          aa = (HOME_ANGLE + Math.sin(clock * 0.6 + p.r) * 0.035 - p.ang) * 30 - p.av * 4.2;
          if (ptr.seen && ptr.mouse && !drag) {
            const near = spine(p, ptr.x, ptr.y);
            let dx = near.x - ptr.x, dy = near.y - ptr.y;
            const len = Math.hypot(dx, dy) || 1;
            const d = len - p.r, reach = 170;
            if (d < reach) {
              dx /= len; dy /= len;
              const w = (1 - Math.max(d, 0) / reach) ** 2;
              const speed = Math.hypot(ptr.vx, ptr.vy);
              // Resting on the pill, the pointer holds it (so it can be grabbed); beside it, it leans away; swept past, it is knocked.
              const lean = d > 0 ? 2600 * w : 0;
              const knock = speed > 140 ? 10 * w : 0;
              const fx = dx * lean + ptr.vx * knock, fy = dy * lean + ptr.vy * knock;
              ax += fx; ay += fy;
              aa += ((near.x - p.x) * fy - (near.y - p.y) * fx) * 0.0005;
            }
          }
          if (avoid) {
            const R = p.a * 0.75 + p.r;
            const nx = clamp(p.x, avoid.x0, avoid.x1), ny = clamp(p.y, avoid.y0, avoid.y1);
            let dx = p.x - nx, dy = p.y - ny;
            let dist = Math.hypot(dx, dy);
            if (dist < 0.01) { dx = 0; dy = p.y < (avoid.y0 + avoid.y1) / 2 ? -1 : 1; dist = 0; } else { dx /= dist; dy /= dist; }
            if (dist < R) { ax += dx * (R - dist) * 150; ay += dy * (R - dist) * 150; }
          }
        }
        p.vx += ax * dt; p.vy += ay * dt; p.av += aa * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.ang += p.av * dt;
        // Gentle bounds: the hero's own edges, under the nav.
        const ex = p.a + p.r, x0 = ex * 0.8, x1 = W - ex * 0.8, y0 = 84 + p.r, y1 = H - p.r - 16;
        if (drag?.p !== p) {
          if (p.x < x0) { p.x = x0; if (p.vx < 0) { hit(p, -p.vx); p.av += p.vy * 0.003; p.vx *= -0.56; } }
          if (p.x > x1) { p.x = x1; if (p.vx > 0) { hit(p, p.vx); p.av -= p.vy * 0.003; p.vx *= -0.56; } }
          if (p.y < y0) { p.y = y0; if (p.vy < 0) { hit(p, -p.vy); p.av -= p.vx * 0.003; p.vy *= -0.56; } }
          if (p.y > y1) { p.y = y1; if (p.vy > 0) { hit(p, p.vy); p.av += p.vx * 0.003; p.vy *= -0.56; } }
        }
        p.sv += (-p.sq * 210 - p.sv * 9) * dt;
        p.sq = clamp(p.sq + p.sv * dt, -0.3, 0.3);
      }
      // Soft collisions between the two: three circles along each spine.
      const [A, B] = pills;
      if (A.on && B.on) {
        let best = 0, bx = 0, by = 0, cx = 0, cy = 0;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
          const ax = A.x + Math.cos(A.ang) * A.a * i, ay = A.y + Math.sin(A.ang) * A.a * i;
          const qx = B.x + Math.cos(B.ang) * B.a * j, qy = B.y + Math.sin(B.ang) * B.a * j;
          const dx = qx - ax, dy = qy - ay, dist = Math.hypot(dx, dy) || 1;
          const over = A.r + B.r - dist;
          if (over > best) { best = over; bx = dx / dist; by = dy / dist; cx = ax + bx * A.r; cy = ay + by * A.r; }
        }
        if (best > 0) {
          const mA = A.r * A.r, mB = B.r * B.r, sum = mA + mB;
          const heldA = drag?.p === A, heldB = drag?.p === B;
          const wA = heldA ? 0 : heldB ? 1 : mB / sum, wB = heldB ? 0 : heldA ? 1 : mA / sum;
          A.x -= bx * best * wA; A.y -= by * best * wA;
          B.x += bx * best * wB; B.y += by * best * wB;
          const rel = (B.vx - A.vx) * bx + (B.vy - A.vy) * by;
          if (rel < 0) {
            const j = -(1 + 0.62) * rel;
            A.vx -= bx * j * wA; A.vy -= by * j * wA;
            B.vx += bx * j * wB; B.vy += by * j * wB;
            hit(A, -rel * 0.8); hit(B, -rel);
            A.av -= ((cx - A.x) * by - (cy - A.y) * bx) * j * wA * 0.00012;
            B.av += ((cx - B.x) * by - (cy - B.y) * bx) * j * wB * 0.00012;
            if (!heldA) A.freeUntil = Math.max(A.freeUntil, clock + 0.5);
            if (!heldB) B.freeUntil = Math.max(B.freeUntil, clock + 0.5);
          }
        }
      }
      for (const p of pills) {
        if (!p.on) continue;
        for (const [k, d] of p.drops.entries()) {
          const at = dropAnchor(p, k);
          d.vx += ((at.x - d.x) * 260 - d.vx * 13) * dt;
          d.vy += ((at.y - d.y) * 300 - d.vy * 15) * dt;
          d.x += d.vx * dt; d.y += d.vy * dt;
        }
      }
    };

    // ---- drawing ----
    const fA = new Float32Array(MAX * 4), fB = new Float32Array(MAX * 4), fC = new Float32Array(MAX * 4), fE = new Float32Array(8), fF = new Float32Array(FLAKES * 4);
    let drawn = false;
    const light = [-0.44, -0.62, 0.65];
    const draw = (dt: number, moving: boolean) => {
      fA.fill(0);
      pills.forEach((p, i) => {
        if (!p.on) return;
        const want = TINT[p.mood], ease = moving ? 1 - Math.exp(-dt * 5) : 1;
        for (let k = 0; k < 4; k++) p.tint[k] += (want[k] - p.tint[k]) * ease;
        p.squint += ((p.mood === "storm" ? 0.34 : 0) - p.squint) * ease;
        // Eyes: towards the pointer, in the pill's own frame.
        let tx = 0.25, ty = 0.05;
        if (moving && ptr.seen) {
          const c = Math.cos(p.ang), s = Math.sin(p.ang);
          const ex = p.x - c * p.r * 0.74, ey = p.y - s * p.r * 0.74;
          const dx = ptr.x - ex, dy = ptr.y - ey, len = Math.hypot(dx, dy) || 1, far = Math.min(1, len / 220);
          tx = ((dx * c + dy * s) / len) * far;
          ty = ((-dx * s + dy * c) / len) * far;
        }
        p.gx += (tx - p.gx) * (moving ? 1 - Math.exp(-dt * 12) : 1);
        p.gy += (ty - p.gy) * (moving ? 1 - Math.exp(-dt * 12) : 1);
        let blink = 0;
        if (moving && clock > p.blinkAt) {
          const ph = (clock - p.blinkAt) / 0.15;
          if (ph >= 1) p.blinkAt = clock + 2.4 + Math.random() * 3.6; else blink = Math.sin(Math.PI * ph);
        }
        fA.set([p.x, p.y, p.a, p.r], i * 4);
        fB.set([Math.cos(p.ang), Math.sin(p.ang), p.sq, 1], i * 4);
        fC.set(p.tint, i * 4);
        fE.set([p.gx, p.gy, blink, p.squint], i * 4);
        const count = DROPS[p.mood];
        p.drops.forEach((d, k) => {
          d.size += ((k < count ? 1 : 0) - d.size) * (moving ? 1 - Math.exp(-dt * 6) : 1);
          const o = (2 + i * 3 + k) * 4, lean = Math.PI / 2 - clamp(d.vx * 0.0014, -0.7, 0.7);
          const rad = p.r * 0.14 * d.size;
          fA.set([d.x, d.y, DROP_LEN[k] * p.r * 0.5 * d.size, rad], o);
          fB.set([Math.cos(lean), Math.sin(lean), clamp(Math.abs(d.vy) * 0.0004, 0, 0.25), 0], o);
          fC.set([p.tint[0], p.tint[1], p.tint[2], 0.85], o);
        });
        p.el.style.transform = `translate(${p.x - p.a - p.r}px, ${p.y - p.r}px) rotate(${p.ang}rad)`;
      });
      if (!glOk() || !gl) return;
      // The painting switched landscape: fetch its sheets; the old ones show through the lenses until the new arrive.
      if (scene.scenery !== scenery) {
        scenery = scene.scenery;
        SHEETS.forEach((name, i) => { loadSheet(name, i + 1).catch(() => {}); });
      }
      // No live sky behind the page (no WebGL for it, or its context was lost): the drawn Pilvi stands in.
      const sky = scene.sky;
      if (!scene.live || !sky || !sky.width || sheets < SHEETS.length) {
        if (drawn) { drawn = false; delete handles.dataset.gl; delete canvas.dataset.on; }
        return;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      // The sky is fetched again only when the painting has painted a new one.
      if (skyFrame !== scene.frame) {
        skyFrame = scene.frame;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, textures[0]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sky);
      }
      // The painting's own numbers for this frame, so the lens shows what is behind it and nothing else.
      const sw = scene.w, sh = scene.h, cover = Math.max(sw / SHEET.w, sh / SHEET.h), cw = SHEET.w * cover, ch = SHEET.h * cover;
      gl.uniform2f(U.uScene, sw, sh);
      gl.uniform4f(U.uCover, (sw - cw) * SHEET.at, (sh - ch) / 2, cw, ch);
      gl.uniform3f(U.uLand, scene.land[0], scene.land[1], SHEET.land);
      gl.uniform3f(U.uFore, scene.fore[0], scene.fore[1], SHEET.fore);
      gl.uniform1f(U.uLod, Math.log2(sheetW / (cw * SHEET.land * dpr)));
      gl.uniform1f(U.uNight, scene.night);
      gl.uniform1f(U.uWarm, scene.warm);
      gl.uniform4f(U.uVeil, VEIL_RGB[0] / 255, VEIL_RGB[1] / 255, VEIL_RGB[2] / 255, scene.veil);
      // The snowflakes passing behind a pill right now (the lens reaches about three radii out).
      fF.fill(0);
      let nf = 0;
      for (let i = 0; i < scene.flakeCount && nf < FLAKES; i++) {
        const f = scene.flakes[i], fx = f.x * sw, fy = f.y * sh;
        if (pills.some((p) => p.on && Math.hypot(fx - box.left - p.x, fy - box.top - p.y) < p.a + p.r * 3.2)) fF.set([fx, fy, f.r, f.a], nf++ * 4);
      }
      gl.uniform4fv(U.uFlake, fF);
      gl.uniform3f(U.uFlakeC, scene.flakeBlue ? 0.847 : 1, scene.flakeBlue ? 0.886 : 1, 1);
      // The light leans towards the pointer, so the highlights travel as it moves.
      const lx = ptr.seen && moving ? clamp(ptr.x / W - 0.5, -0.5, 0.5) : 0, ly = ptr.seen && moving ? clamp(ptr.y / H - 0.5, -0.5, 0.5) : 0;
      light[0] += (-0.44 + lx * 0.9 + (moving ? Math.sin(clock * 0.5) * 0.08 : 0) - light[0]) * (moving ? 0.08 : 1);
      light[1] += (-0.62 + ly * 0.6 - light[1]) * (moving ? 0.08 : 1);
      const ln = Math.hypot(light[0], light[1], light[2]);
      gl.uniform3f(U.uLight, light[0] / ln, light[1] / ln, light[2] / ln);
      gl.uniform2f(U.uRes, W, H);
      gl.uniform1f(U.uDpr, dpr);
      gl.uniform2f(U.uOff, box.left, box.top);
      gl.uniform4fv(U.uA, fA);
      gl.uniform4fv(U.uB, fB);
      gl.uniform4fv(U.uC, fC);
      gl.uniform4fv(U.uE, fE);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!drawn) { drawn = true; handles.dataset.gl = ""; canvas.dataset.on = ""; }
    };

    // ---- one loop ----
    // The page's one loop (components/frame.ts): this draws right after the painting, and only while it has to.
    let off: (() => void) | null = null, last = 0, visible = true;
    const rest = () => { off?.(); off = null; };
    const frame = (ms = performance.now()) => {
      box = host.getBoundingClientRect();
      if (still()) {
        for (const p of pills) { p.x = p.hx; p.y = p.hy; p.ang = HOME_ANGLE; p.sq = 0; p.drops.forEach((d, k) => { const at = dropAnchor(p, k); d.x = at.x; d.y = at.y; d.vx = d.vy = 0; }); }
        draw(0, false);
        rest(); // held still: the next frame is drawn when something changes (a scroll, a new still of the painting, a sheet that has loaded)
        return;
      }
      const dt = last ? Math.min((ms - last) / 1000, 1 / 30) : 1 / 60;
      last = ms;
      clock += dt;
      if (performance.now() - ptr.at > 60) { ptr.vx *= 0.8; ptr.vy *= 0.8; }
      step(dt / 2);
      step(dt / 2);
      draw(dt, true);
      if (!visible || document.hidden) rest();
    };
    const kick = () => { last = 0; if (!off) off = onFrame(frame, 1); };
    const setStill = () => {
      if (still()) handles.dataset.still = ""; else delete handles.dataset.still;
      if (drag) { delete drag.p.el.dataset.drag; drag = null; }
      kick();
    };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) kick(); });
    io.observe(host);
    let resizeW = innerWidth;
    const onResize = () => { const reset = innerWidth !== resizeW || still(); resizeW = innerWidth; layout(reset); kick(); };
    const onScroll = () => { if (still()) kick(); };
    const ro = new ResizeObserver(onResize);
    ro.observe(host);
    layout(true);
    handles.dataset.live = "";
    setStill();
    const offMotion = onMotionChange(setStill);
    reduced.addEventListener("change", setStill);
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener(SCENE_EVENT, kick);
    SHEETS.forEach((name, i) => { loadSheet(name, i + 1).catch(() => {}); });
    document.addEventListener("visibilitychange", kick);
    document.fonts?.ready.then(() => { layout(false); kick(); }).catch(() => {});

    return () => {
      gone = true;
      rest();
      io.disconnect();
      ro.disconnect();
      offMotion();
      reduced.removeEventListener("change", setStill);
      removeEventListener("scroll", onScroll);
      removeEventListener(SCENE_EVENT, kick);
      removeEventListener("pointermove", onMove);
      removeEventListener("shortcast-pills-mood", onBase);
      document.removeEventListener("visibilitychange", kick);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("focusin", onOver);
      canvas.removeEventListener("webglcontextlost", onLost);
      pills.forEach((p, i) => {
        p.el.removeEventListener("pointerdown", downs[i]);
        p.el.removeEventListener("pointerup", onUp);
        p.el.removeEventListener("pointercancel", onUp);
      });
      delete handles.dataset.live;
      delete handles.dataset.gl;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reboot only changes with gen
  }, [gen]);

  return (
    <>
      <div ref={wrap} className="pills" aria-hidden="true">
        <canvas key={gen} ref={canvasRef} />
      </div>
      <div ref={layer} className="pills pills-handles">
        <div ref={elA} className="pill-handle pill-a" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
          <Pilvi mood={mood} size={150} />
        </div>
        <div ref={elB} className="pill-handle pill-b" aria-hidden="true">
          <Pilvi mood={other} size={108} />
        </div>
      </div>
    </>
  );
}
