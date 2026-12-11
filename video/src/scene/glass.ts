// The liquid glass of the landing's forecasters (web/components/glass-pills.tsx), for the video: Pilvi as a capsule
// of clear glass, with rain drops of the same glass under it.
//
// Each capsule is a lens over the painting behind it (scene/Painting.tsx). A canvas cannot read the pixels under it,
// so the shader paints that piece of the painting again, from the same parts and the same numbers (scene/state.ts):
// the live sky canvas as a texture, the land and the foreground sheets by day and by night, cross-faded and shifted
// exactly as the painting has them on this frame, the warm light on the snow, the snowflakes that are passing, the
// polar dusk. That picture is what the capsule bends: magnified in the middle and folded over at the rim, the colours
// split a little at the edge, under a bright fresnel rim and highlights that follow a slowly moving light.
//
// The fragment shader is the landing's, and every optical number in it is unchanged. New here: a pill that stands on
// a glass card (style.css .glass) sees the card, not the bare painting. The card's backdrop-filter blurs the painting
// and saturates it, and its ultramarine lies over that, so the lens bends the painting read from the mip levels of
// the sheets and of the sky (about the same blur), saturated and tinted the way the card is.
//
// One WebGL 2 context draws all the glass of a tab. The sheets are uploaded once, the sky once per painted frame, and
// each Pilvi is drawn in turn into the corner of this canvas and copied at once into its own small 2D canvas
// (ui/Pilvi.tsx). The context stays for the life of the tab, so a tab holds two (this one and the sky's), and the sky
// is never the oldest context past Chrome's limit.
import { staticFile } from "remotion";
import { H, W } from "../theme";
import { VEIL_RGB } from "./sky-shader";
import { COVER, FLAKES, flakeAt, scene, SHEET } from "./state";

const MAX = 8; // capsules the shader takes, as on the landing: 2 pills and 3 drops each (here a pill is drawn alone, at 0, its drops at 2 to 4)
const NEAR = 8; // snowflakes near the pill that the lens bends along
const SHEETS = ["land-day", "land-night", "fore-day", "fore-night"]; // texture units 1 to 4; the sky is unit 0
// The frost of a glass card (style.css .glass): backdrop-filter: blur(10px) saturate(1.5), under rgba(10, 16, 54, 0.76).
const FROST = 10;

const VERT = `#version 300 es
const vec2 P[3] = vec2[](vec2(-1., -1.), vec2(3., -1.), vec2(-1., 3.));
void main() { gl_Position = vec4(P[gl_VertexID], 0., 1.); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;      // canvas size, px of the frame
uniform float uDpr;     // canvas pixels per px of the frame
uniform vec2 uOff;      // canvas top-left in the frame, px
uniform vec2 uScene;    // the painting's box: the whole frame
uniform vec4 uCover;    // where the painted sheet lies in that box before any zoom: left, top, width, height
uniform sampler2D uSky;
uniform sampler2D uLandD, uLandN, uForeD, uForeN;
uniform vec3 uLand;     // the land layer on this frame: shift x, y (px) and zoom about the middle
uniform vec3 uFore;
uniform float uLod;     // mip level of the sheets that is one texel to one canvas pixel
uniform float uNight;   // how far the night sheets have faded in over the day ones
uniform float uWarm;    // warm light on the snow
uniform vec4 uVeil;     // the polar dusk: its colour, and how much of it
uniform vec4 uFlake[${NEAR}];  // snowflakes near the pill: x, y (px of the frame), radius, opacity
uniform vec3 uFlakeC;
uniform vec3 uLight;    // towards the light, y down
uniform vec4 uA[${MAX}];     // centre x, y, half length, radius
uniform vec4 uB[${MAX}];     // cos, sin, squash, 1 for a pill with eyes
uniform vec4 uC[${MAX}];     // tint rgb, amount
uniform vec4 uE[2];     // gaze x, y, blink, squint
uniform vec3 uCard;     // 1 on a glass card, then the card's frost in mip levels: of the sheets (over uLod), of the sky
out vec4 o;

// Soft light, as CSS blends it (mix-blend-mode: soft-light).
float soft(float b, float s) {
  float d = b <= .25 ? ((16. * b - 12.) * b + 4.) * b : sqrt(b);
  return s <= .5 ? b - (1. - 2. * s) * b * (1. - b) : b + (2. * s - 1.) * (d - b);
}
// A point of the frame, in the box of a layer before its shift and zoom.
vec2 unzoom(vec2 v, vec3 m) { return (v - m.xy - uScene * .5) / m.z + uScene * .5; }
// One sheet at that point: the night version faded in over the day version. Premultiplied.
vec4 sheet(sampler2D day, sampler2D night, vec2 q, float lod) {
  vec2 uv = clamp((q - uCover.xy) / uCover.zw, 0., 1.);
  vec4 d = textureLod(day, uv, lod), n = textureLod(night, uv, lod) * uNight;
  return n + d * (1. - n.a);
}
// The painting at a point of the canvas, layer by layer, as it is shown on this frame. The second number softens it by
// that many mip levels: where the lens stretches the picture, the pastel grain would otherwise be drawn out into streaks.
vec3 paint(vec2 p, float blur) {
  float lod = max(uLod + blur, 0.);
  vec2 v = p + uOff;
  // The sky has mip levels only under a card's frost; elsewhere this reads it as the landing does, at full size.
  vec3 c = textureLod(uSky, clamp(v / uScene, 0., 1.), uCard.z).rgb;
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
  for (int i = 0; i < ${NEAR}; i++) {
    vec4 f = uFlake[i];
    if (f.z <= 0.) break;
    c = mix(c, uFlakeC, f.w * (1. - smoothstep(f.z - .7, f.z + .7, length(v - f.xy))));
  }
  vec4 f = sheet(uForeD, uForeN, unzoom(v, uFore), lod);
  c = c * (1. - f.a) + f.rgb;
  return c * mix(vec3(1.), uVeil.rgb, uVeil.a);
}
// What stands behind the glass: the painting, or on a glass card the card, which is the painting frosted
// (backdrop-filter: blur(10px) saturate(1.5)) under its ultramarine at 0.76.
vec3 back(vec2 p, float blur) {
  if (uCard.x < .5) return paint(p, blur);
  vec3 c = paint(p, max(blur, uCard.y));
  c = clamp(mix(vec3(dot(c, vec3(.213, .715, .072))), c, 1.5), 0., 1.);
  return mix(c, vec3(10., 16., 54.) / 255., .76);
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

/** One capsule of glass, in px of the frame from the top-left of the canvas it is drawn into. */
export type Capsule = { x: number; y: number; half: number; r: number; angle: number; eyes: boolean; tint: readonly number[] };
export type GlassJob = {
  /** Where the canvas's top-left is in the frame (px), and its pixels per px of the frame. */
  x: number; y: number; dpr: number;
  pill: Capsule;
  drops: Capsule[];
  /** Gaze x, y (in the pill's own frame), blink, squint. */
  eyes: readonly number[];
  /** Towards the light, y down. */
  light: readonly number[];
  /** The pill stands on a glass card, and sees the card behind it. */
  card: boolean;
};

type Glass = {
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  U: Record<string, WebGLUniformLocation | null>;
  tex: (WebGLTexture | null)[];
  /** The sky read with its mip levels, for the frost of a card. */
  frost: WebGLSampler | null;
  sheetW: number;
  /** scene.frame of the sky in texture unit 0, and of its mip levels. */
  sky: number;
  skyMips: number;
};
let glass: Glass | null | undefined; // undefined until first asked for, null where WebGL 2 is missing
let loading: Promise<boolean> | null = null;
let ready = false;

function compile(gl: WebGL2RenderingContext) {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn("Pilvi's glass shader:", gl.getShaderInfoLog(sh));
      return null;
    }
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  return gl.getProgramParameter(prog, gl.LINK_STATUS) ? prog : null;
}

function open(): Glass | null {
  if (glass !== undefined) return glass;
  glass = null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false });
  const prog = gl && compile(gl);
  if (!gl || !prog) {
    console.warn("Pilvi: no WebGL 2 here, so the drawn Pilvi stands in for the glass.");
    return null;
  }
  gl.useProgram(prog);
  const U: Glass["U"] = {};
  for (const n of ["uRes", "uDpr", "uOff", "uScene", "uCover", "uSky", "uLandD", "uLandN", "uForeD", "uForeN", "uLand", "uFore", "uNight", "uWarm", "uVeil", "uFlakeC", "uLight", "uLod", "uCard"]) U[n] = gl.getUniformLocation(prog, n);
  for (const n of ["uA", "uB", "uC", "uE", "uFlake"]) U[n] = gl.getUniformLocation(prog, `${n}[0]`);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const tex = ["uSky", "uLandD", "uLandN", "uForeD", "uForeN"].map((n, unit) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.uniform1i(U[n], unit);
    return t;
  });
  const frost = gl.createSampler();
  gl.samplerParameteri(frost, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.samplerParameteri(frost, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.samplerParameteri(frost, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.samplerParameteri(frost, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // A context the browser takes away (a GPU reset) is not won back: the drawn Pilvi stands in from then on.
  canvas.addEventListener("webglcontextlost", () => { ready = false; });
  glass = { gl, canvas, U, tex, frost, sheetW: SHEET.w, sky: -1, skyMips: -1 };
  return glass;
}

// Remotion Studio loads this module again on each edit. The old context is let go then, or every edit would leave one
// behind until Chrome evicts the oldest, which is the painting's sky.
(import.meta as unknown as { webpackHot?: { dispose(f: () => void): void } }).webpackHot?.dispose(() => {
  glass?.gl.getExtension("WEBGL_lose_context")?.loseContext();
});

// The painted sheets, the same files the painting shows, no larger than the frame can show them through a lens (the
// landing's rule), with mip levels so the pastel grain does not shimmer as a pill bobs.
async function loadSheet(g: Glass, name: string, unit: number) {
  const { gl } = g;
  const img = new Image();
  img.src = staticFile(`art/${name}.webp`);
  await img.decode();
  const want = Math.max(W / SHEET.w, H / SHEET.h) * SHEET.fore * Math.min(devicePixelRatio || 1, 2) * 1.3;
  const k = Math.min(1, Math.max(0.36, want));
  let source: TexImageSource = img;
  try {
    source = await createImageBitmap(img, { resizeWidth: Math.round(img.naturalWidth * k), resizeHeight: Math.round(img.naturalHeight * k), resizeQuality: "high", premultiplyAlpha: "premultiply" });
  } catch { /* an older browser: the image itself, full size */ }
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, g.tex[unit]);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  g.sheetW = "width" in source ? (source.width as number) : SHEET.w;
  if ("close" in source) source.close();
}

/** The glass has its sheets and can draw. */
export const glassReady = () => ready;

/**
 * Loads the sheets, once per tab. Resolves true when the glass can draw, false where it cannot (the drawn Pilvi stands
 * in). Asked again later, it answers for now: a context lost since then is false.
 */
export function loadGlass(): Promise<boolean> {
  loading ??= (async () => {
    const g = open();
    if (!g) return false;
    await Promise.all(SHEETS.map((name, i) => loadSheet(g, name, i + 1)));
    // A Pilvi measures where it stands on the page; once the typefaces are in, nothing moves under it any more.
    await document.fonts.ready;
    ready = !g.gl.isContextLost();
    return ready;
  })().catch((e) => {
    console.warn("Pilvi: the glass could not load the painted sheets, so the drawn Pilvi stands in.", e);
    return false;
  });
  return loading.then(() => ready);
}

const fA = new Float32Array(MAX * 4), fB = new Float32Array(MAX * 4), fC = new Float32Array(MAX * 4), fE = new Float32Array(8), fF = new Float32Array(NEAR * 4);

/**
 * Draws one Pilvi into `target`, a 2D canvas the caller has sized and placed. Reads the painting of this frame, so
 * it is called after the painting has painted (a layout effect of a later part of the tree). False where the glass
 * cannot draw: no WebGL 2, no live sky behind it, or a lost context.
 */
export function drawGlass(target: HTMLCanvasElement, job: GlassJob): boolean {
  const g = glass, now = scene.now, sky = scene.sky;
  if (!ready || !g || !now || !sky || !sky.width || g.gl.isContextLost()) return false;
  const ctx = target.getContext("2d");
  if (!ctx) return false;
  const { gl, U, canvas } = g;
  const cw = target.width, ch = target.height;
  if (!cw || !ch) return true;
  if (canvas.width < cw) canvas.width = cw;
  if (canvas.height < ch) canvas.height = ch;

  // The sky is fetched again only when the painting has painted a new one, and given mip levels only for a card.
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, g.tex[0]);
  if (g.sky !== scene.frame) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sky);
    g.sky = scene.frame;
  }
  if (job.card && g.skyMips !== scene.frame) {
    gl.generateMipmap(gl.TEXTURE_2D);
    g.skyMips = scene.frame;
  }
  gl.bindSampler(0, job.card ? g.frost : null);

  // The painting's own numbers for this frame, so the lens shows what is behind it and nothing else.
  const q = job.dpr;
  gl.viewport(0, 0, cw, ch);
  gl.uniform2f(U.uRes, cw / q, ch / q);
  gl.uniform1f(U.uDpr, q);
  gl.uniform2f(U.uOff, job.x, job.y);
  gl.uniform2f(U.uScene, W, H);
  gl.uniform4f(U.uCover, COVER.x, COVER.y, COVER.w, COVER.h);
  gl.uniform3f(U.uLand, now.land[0], now.land[1], SHEET.land);
  gl.uniform3f(U.uFore, now.fore[0], now.fore[1], SHEET.fore);
  gl.uniform1f(U.uLod, Math.log2(g.sheetW / (COVER.w * SHEET.land * q)));
  gl.uniform1f(U.uNight, now.night);
  gl.uniform1f(U.uWarm, now.warm);
  gl.uniform4f(U.uVeil, VEIL_RGB[0] / 255, VEIL_RGB[1] / 255, VEIL_RGB[2] / 255, now.veil);
  // A Gaussian blur of sigma s is about mip level log2(2 s) over one texel per pixel.
  gl.uniform3f(U.uCard, job.card ? 1 : 0, Math.log2(2 * FROST * q), job.card ? Math.log2((2 * FROST * sky.width) / W) : 0);

  // The snowflakes passing behind the pill (the lens reaches about three radii out). Under a card's frost they are gone.
  const p = job.pill;
  fF.fill(0);
  let nf = 0;
  for (let i = 0; !job.card && i < now.flakes && nf < NEAR; i++) {
    const f = flakeAt(FLAKES[i], now.t);
    if (Math.hypot(f.x - job.x - p.x, f.y - job.y - p.y) < p.half + p.r * 3.2) fF.set([f.x, f.y, f.r, FLAKES[i].a], nf++ * 4);
  }
  gl.uniform4fv(U.uFlake, fF);
  gl.uniform3f(U.uFlakeC, now.flakeBlue ? 0.847 : 1, now.flakeBlue ? 0.886 : 1, 1);
  const [lx, ly, lz] = job.light, ln = Math.hypot(lx, ly, lz);
  gl.uniform3f(U.uLight, lx / ln, ly / ln, lz / ln);

  // The pill in place 0 and its drops in 2 to 4, where the landing puts its first pill.
  fA.fill(0);
  fB.fill(0);
  fC.fill(0);
  fE.fill(0);
  const put = (c: Capsule, at: number) => {
    fA.set([c.x, c.y, c.half, c.r], at * 4);
    fB.set([Math.cos(c.angle), Math.sin(c.angle), 0, c.eyes ? 1 : 0], at * 4);
    fC.set(c.tint, at * 4);
  };
  put(p, 0);
  job.drops.forEach((d, k) => put(d, 2 + k));
  fE.set(job.eyes, 0);
  gl.uniform4fv(U.uA, fA);
  gl.uniform4fv(U.uB, fB);
  gl.uniform4fv(U.uC, fC);
  gl.uniform4fv(U.uE, fE);
  gl.drawArrays(gl.TRIANGLES, 0, 3);

  // Copied at once, before the next Pilvi of the frame is drawn over it. The corner drawn is the bottom left of the
  // GL canvas, which is the bottom of its picture.
  ctx.clearRect(0, 0, cw, ch);
  ctx.drawImage(canvas, 0, canvas.height - ch, cw, ch, 0, 0, cw, ch);
  return true;
}
