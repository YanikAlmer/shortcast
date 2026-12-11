// The sky of the living painting, drawn every frame as oil pastel: long strokes laid across a gradient, wind-drawn pink
// cloud, a slate snow front that comes in from the east, and at night stars and curtains of northern light.
// Plain WebGL 1, one triangle, no library. All the story lives in five numbers: front, dusk, aurora, dawn and time.
// (From the Pollen option, ui/pollen. Changed here: the northern light is no longer one band but five curtains that
// run toward us and open around the middle of the sheet, where this page's headline stands, and every stage carries
// how deep the polar dusk lies over it.)

export const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;

export const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime, uFront, uDusk, uAurora, uDawn, uHorizon, uSun, uSwiss;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
}
float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++){ s += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= .5; } return s; }
vec3 three(vec3 a, vec3 b, vec3 c, float k){ return k < .5 ? mix(a, b, k * 2.) : mix(b, c, (k - .5) * 2.); }

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  float asp = uRes.x / uRes.y;
  // Height above the horizon, 0 at the fells and 1 at the top of the sheet.
  float t = clamp((uv.y - uHorizon) / (1. - uHorizon), 0., 1.);
  // Strokes run a little downhill to the right, the way the hand drew them.
  vec2 q = vec2(uv.x * asp, uv.y);
  q = vec2(q.x * .992 - q.y * .125, q.x * .125 + q.y * .992);

  float warp = fbm(q * vec2(1.2, 3.) + uTime * .008);
  float long1 = noise(vec2(q.x * 2.4 + warp * 2.2, q.y * 46.));
  float long2 = noise(vec2(q.x * 6.5 - warp * 1.4, q.y * 105. + 3.7));
  float tooth = noise(gl_FragCoord.xy * .9) - .5;
  // The gradient is laid in bands of stroke, not blended smooth.
  float tb = floor((t + (long1 - .5) * .075) * 22. + long2 * .9) / 22.;
  tb = clamp(mix(t, tb, .7), 0., 1.);

  // Three skies: winter afternoon, dusk, night.
  vec3 dayC = mix(vec3(.62, .79, .95), vec3(.17, .40, .92), smoothstep(0., .42, tb));
  dayC = mix(dayC, vec3(.075, .16, .55), smoothstep(.36, 1., tb));
  vec3 duskC = mix(vec3(.99, .62, .45), vec3(.44, .30, .62), smoothstep(0., .34, tb));
  duskC = mix(duskC, vec3(.07, .09, .30), smoothstep(.28, 1., tb));
  vec3 nightC = mix(vec3(.13, .22, .46), vec3(.045, .075, .24), smoothstep(0., .5, tb));
  nightC = mix(nightC, vec3(.018, .028, .11), smoothstep(.45, 1., tb));
  vec3 col = three(dayC, duskC, nightC, uDusk);

  // The Swiss sun (uSwiss 1): uSun 0 is rising on the left, .5 the top of its arc, 1 setting on the right behind the
  // peaks, less than 0 or more than 1 under the horizon. Its height is a share of the sky above the horizon.
  float sunE = sin(uSun * 3.14159) * .56;
  vec2 sunP = vec2(mix(.1, .9, uSun), uHorizon + sunE * (1. - uHorizon));
  float sunR = length((uv - sunP) * vec2(asp, 1.)) + (long1 - .5) * .008;
  float lowSun = 1. - smoothstep(.12, .54, sunE);

  // Low sun on the left: apricot along the fells by day, stronger at dawn. In Switzerland it follows the sun.
  float lowX = mix(smoothstep(1.05, .05, uv.x), smoothstep(.75, 0., abs(uv.x - sunP.x)), uSwiss);
  float low = (1. - smoothstep(0., .26, tb)) * lowX;
  col = mix(col, vec3(.99, .80, .70), low * .55 * (1. - smoothstep(.2, .7, uDusk)));
  col = mix(col, vec3(1., .74, .52), (1. - smoothstep(0., .5, tb)) * uDawn * .7);
  col = mix(col, vec3(.98, .62, .66), smoothstep(.2, .55, tb) * (1. - smoothstep(.5, .8, tb)) * uDawn * .22);

  // Sunrise and sunset in Switzerland: a band of fire along the horizon under a low sun, there before the sun is up
  // and still there after it has gone; then the sun itself, warm white high up, orange low down, with its halo.
  if (uSwiss > .002) {
    float band = (1. - smoothstep(0., .42, tb)) * exp(-abs(uv.x - sunP.x) * 2.4) * lowSun * smoothstep(-.22, -.02, sunE);
    col = mix(col, vec3(1., .58, .36), band * .62 * uSwiss);
    col = mix(col, vec3(.98, .52, .62), (1. - smoothstep(.2, .6, tb)) * smoothstep(.15, .5, tb) * band * .3 * uSwiss);
    float up = smoothstep(-.04, .01, sunE) * uSwiss;
    vec3 sunC = mix(vec3(1., .96, .84), vec3(1., .40, .12), lowSun);
    col += sunC * exp(-sunR * mix(6., 3., lowSun)) * (.22 + .3 * lowSun) * up;
    col = mix(col, sunC, smoothstep(.041, .035, sunR) * up);
    col = mix(col, vec3(1.), smoothstep(.03, .012, sunR) * up * (1. - lowSun) * .6);
  }

  // Stars, only where the night is clear.
  float night = smoothstep(.6, 1., uDusk);
  vec2 sg = gl_FragCoord.xy / 5.;
  vec2 cell = floor(sg);
  vec2 sp = fract(sg) - .5 - (vec2(hash(cell + 7.), hash(cell + 11.)) - .5) * .6;
  float star = step(.972, hash(cell)) * smoothstep(.2, .02, length(sp)) * (.55 + .45 * sin(uTime * 1.3 + hash(cell + 3.) * 40.));

  // Northern light: five curtains that rise behind the fells and run toward us, over our heads and off the top of
  // the sheet. Each is a sheet of light standing on a winding line in the sky, seen in perspective: thin and close
  // together far away, wide apart overhead. The sheet is sampled at eighteen heights (the lower hem green, the top
  // violet), and each sample is shifted by the tooth of the paper so the steps read as pastel, never as bands.
  vec3 aur = vec3(0.);
  if (uAurora > .002 && t > 0.) {
    // On an upright phone the sky is a narrow slot: the fan of curtains is drawn in so it still fits between the edges.
    float sx = (uv.x - .47) * max(asp, 1.45);
    float el = .04 + t * .96;
    float jit = hash(gl_FragCoord.xy * .731 + 3.1);
    for (int i = 0; i < 18; i++) {
      float hh = (float(i) + jit) / 18.;
      float H = 1. + hh * .78;
      float Z = H / el;
      if (Z > 13.) continue;
      float X = sx * Z;
      // Far light sinks into the haze over the fells.
      float far = exp(-Z * .30) * smoothstep(13., 6., Z);
      vec3 tint = mix(vec3(.10, 1., .50), vec3(.12, .80, .95), smoothstep(.05, .38, hh));
      tint = mix(tint, vec3(.78, .30, 1.), smoothstep(.32, .95, hh));
      float hem = exp(-hh * 2.1) * (1. + 1.2 * exp(-hh * 14.));
      for (int k = 0; k < 5; k++) {
        float fk = float(k);
        float o = fk < .5 ? -2.15 : fk < 1.5 ? -1.42 : fk < 2.5 ? -.80 : fk < 3.5 ? .88 : 1.62;
        // The line the curtain stands on: it winds, and the windings drift.
        float m = .24 * sin(Z * .55 + fk * 2.1 + uTime * .12) + .13 * sin(Z * 1.7 - fk * 1.3 - uTime * .19)
                + .03 * sin(Z * 4.3 + fk * .7 + uTime * .27);
        float dx = X - o - m;
        float wd = .10 + .035 * sin(fk * 2.7 + 1.);
        float core = wd * wd / (dx * dx + wd * wd);
        // Rays hang along the curtain and shiver; brighter folds travel along it toward us.
        // (Only where we see the sheet from the side: end-on, rays would lie across it like rungs.)
        float side = smoothstep(.35, 1.3, abs(X));
        float rays = .5 + .5 * sin(Z * 19. + fk * 7. + 2.4 * sin(Z * 4.7 + uTime * .22 + fk * 3.));
        rays = 1. - side * .62 * (1. - rays * rays);
        float fold = .5 + .5 * sin(Z * 1.15 + uTime * .34 + fk * 1.9 + .8 * sin(Z * .31 - uTime * .05));
        aur += tint * (core * core * rays * (.3 + .7 * fold) * hem + core * .04 * exp(-hh * 1.5)) * far;
      }
    }
    // The light keeps to the sides and the top: it is held down in the middle of the sheet, where the white type stands.
    // (On a phone the headline stands lower, so the free sky above it is taller.)
    float top = mix(.50, .73, smoothstep(.6, 1.4, asp));
    float type = smoothstep(.74, .46, abs(sx - .05)) * smoothstep(top + .11, top - .11, t);
    aur *= .95 * (.90 + .20 * long1) * (1. - .72 * type);
    // Pastel has a brightest green and no brighter: the folds pile up to that and keep their colour.
    float peak = max(aur.r, max(aur.g, aur.b));
    aur *= uAurora * 1.08 * (1. - exp(-peak * 1.5)) / max(peak, .0001);
  }

  // Wind-drawn cloud: thin, long, pink underneath where the low sun reaches it.
  vec2 c1 = vec2(q.x * .85 - uTime * .011, q.y * 4.2);
  float cl = fbm(c1 + vec2(warp * .9, 0.));
  float cloud = smoothstep(.55, .63, cl + (long1 - .5) * .14) * smoothstep(.03, .2, t) * (1. - smoothstep(.72, .98, t) * .6);
  // A northern-light night is a clear night: the cloud thins away as the light comes out.
  cloud *= 1. - .88 * uAurora;
  float under = smoothstep(.55, .70, cl);
  vec3 cDay = mix(vec3(.97, .63, .68), vec3(.99, .80, .72), under);
  cDay = mix(cDay, vec3(.68, .62, .90), smoothstep(.45, .95, t) * .55);
  vec3 cDusk = mix(vec3(.96, .42, .38), vec3(1., .66, .42), under);
  vec3 cNight = vec3(.10, .14, .33);
  vec3 cc = three(cDay, cDusk, cNight, uDusk);
  col = mix(col, cc, cloud * .92);

  // The snow front: slate cloud piled up from the east, ragged underneath, with a veil of falling snow below it.
  float fx = uv.x + (fbm(q * vec2(1.5, 2.1) + vec2(uTime * .016, 0.)) - .5) * .55 + (t - .5) * .22;
  float edge = 1.18 - uFront * 1.45;
  float mass = smoothstep(edge - .03, edge + .13, fx);
  float body = fbm(q * vec2(2.3, 3.4) - vec2(uTime * .022, 0.));
  float lit = smoothstep(.36, .7, body + (long1 - .5) * .22);
  vec3 fDay = mix(vec3(.13, .15, .37), vec3(.36, .33, .68), lit);
  vec3 fNight = mix(vec3(.03, .04, .13), vec3(.10, .12, .30), lit);
  vec3 fcol = mix(fDay, fNight, smoothstep(.3, 1., uDusk));
  float rim = smoothstep(edge - .03, edge + .04, fx) * (1. - smoothstep(edge + .04, edge + .2, fx));
  fcol = mix(fcol, three(vec3(.97, .64, .70), vec3(.98, .50, .40), vec3(.16, .2, .42), uDusk), rim * .75);
  float base = smoothstep(.17, .36, t + (body - .5) * .26);
  col = mix(col, fcol, mass * base);
  float veil = mass * (1. - base) * smoothstep(0., .05, t);
  float lines = noise(vec2((uv.x * asp + uv.y * .42) * 70., uv.y * 5. + uTime * 1.2));
  col = mix(col, mix(vec3(.50, .56, .82), vec3(.14, .18, .40), smoothstep(.3, 1., uDusk)), veil * .5);
  col += veil * smoothstep(.6, .85, lines) * .16;

  float clear = (1. - cloud) * (1. - mass * base);
  col += star * night * clear * smoothstep(.12, .4, t) * .9;
  col += aur * clear;

  // The grain of the paper and the unevenness of the hand.
  col *= 1. + (long1 - .5) * .15 + (long2 - .5) * .09;
  col += tooth * .045;
  // Under the horizon there is only land. The pastel of the land layer has tooth, and this shows through it, so it is
  // the colour of the snow in this light: the tooth reads as paper, never as static.
  vec3 ground = three(vec3(.88, .90, .98), vec3(.46, .46, .76), vec3(.25, .33, .64), uDusk);
  col = mix(ground, col, smoothstep(uHorizon - .012, uHorizon + .004, uv.y));
  gl_FragColor = vec4(clamp(col, 0., 1.), 1.);
}`;

/** The numbers of one moment of weather. `veil` is not the sky's: it is how deep the polar dusk lies over the whole sheet (0 none … 1). */
export type Stage = { front: number; dusk: number; snow: number; aurora: number; dawn: number; veil: number; sun: number };

// The day the landing page walks through. This far north the sun stays under the fells in December, so even noon
// is a blue hour: `veil` keeps the snow dim enough for white type at every stage.
export const STAGE_NAMES = ["day", "front", "dusk", "night", "dawn"] as const;
export type StageName = (typeof STAGE_NAMES)[number];
export const STAGES: Record<StageName, Stage> = {
  day: { front: 0.3, dusk: 0, snow: 0.05, aurora: 0, dawn: 0, veil: 0.62, sun: 0.4 },
  front: { front: 0.92, dusk: 0.16, snow: 1, aurora: 0, dawn: 0, veil: 0.6, sun: 0.66 },
  dusk: { front: 0.5, dusk: 0.5, snow: 0.35, aurora: 0, dawn: 0, veil: 0.5, sun: 0.8 },
  night: { front: 0.05, dusk: 1, snow: 0.06, aurora: 1, dawn: 0, veil: 0.2, sun: -0.2 },
  dawn: { front: 0, dusk: 0.12, snow: 0, aurora: 0, dawn: 1, veil: 0.62, sun: 0.05 },
};
export const isStage = (s: string | undefined): s is StageName => !!s && s in STAGES;

export const mixStage = (a: Stage, b: Stage, k: number): Stage => ({
  front: a.front + (b.front - a.front) * k, dusk: a.dusk + (b.dusk - a.dusk) * k, snow: a.snow + (b.snow - a.snow) * k,
  aurora: a.aurora + (b.aurora - a.aurora) * k, dawn: a.dawn + (b.dawn - a.dawn) * k, veil: a.veil + (b.veil - a.veil) * k,
  sun: a.sun + (b.sun - a.sun) * k,
});

/**
 * The same moment in the Swiss scenery, `ch` of the way (0 Finland … 1 Switzerland): no northern light, the snow
 * front thinned so the sun's arc stays in view, a little less polar dusk over the sheet. `sun` is only drawn there.
 */
export const swissStage = (s: Stage, ch: number): Stage => ch <= 0 ? s : ({
  ...s, aurora: s.aurora * (1 - ch), front: s.front * (1 - 0.7 * ch), snow: s.snow * (1 - 0.45 * ch), veil: s.veil * (1 - 0.18 * ch),
});

/** How strong the alpenglow on the peaks is (0 … 1): the sun just under or just over the horizon, at either end of the day. */
export function alpenOf(s: Stage) {
  const e = Math.sin(s.sun * Math.PI);
  return smooth(-0.3, -0.03, e) * (1 - smooth(0.1, 0.36, e));
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => { const k = clamp01((x - a) / (b - a)); return k * k * (3 - 2 * k); };

// The polar dusk: a deep ultramarine the finished sheet is multiplied by, `veil` of the way. Shared by the page (a
// blended layer over the painting) and by the glass (components/glass-pills.tsx), so both show the same light.
export const VEIL_RGB = [56, 70, 150] as const;

/** What the layers over the sky do at a moment of weather: how far the lit-window night versions have faded in, and how much warm light lies on the snow. */
export function lookOf(s: Stage) {
  return {
    night: smooth(0.2, 0.62, s.dusk),
    warm: Math.max(Math.sin(clamp01(s.dusk * 1.25) * Math.PI) * 0.85, s.dawn * 0.7),
    veil: clamp01(s.veil),
  };
}

// The same three skies as the shader, as plain colour stops from the fells to the top of the sheet: what stands
// behind the land where the live sky cannot be drawn (no WebGL, a lost context).
const SKIES = [
  [[158, 201, 242], [43, 102, 235], [19, 41, 140]],
  [[252, 158, 115], [112, 77, 158], [18, 23, 77]],
  [[33, 56, 117], [11, 19, 61], [5, 7, 28]],
];
export function skyCss(s: Stage) {
  const k = clamp01(s.dusk) * 2, i = k < 1 ? 0 : 1, f = k < 1 ? k : k - 1;
  const stop = (n: number) => `rgb(${SKIES[i][n].map((c, j) => Math.round(c + (SKIES[i + 1][n][j] - c) * f)).join(" ")})`;
  return `linear-gradient(0deg, ${stop(0)} 38%, ${stop(1)} 64%, ${stop(2)} 100%)`;
}
