// Pilvi, Shortcast's cloud forecaster, as the landing's hero shows it: a capsule of clear liquid glass, one half tinted
// by the weather, with rain drops of the same glass under it, one for calm, two for watch, three for storm. The glass
// is painted by scene/glass.ts; this places it. Everything that moves is a closed form of the frame, with the
// landing's numbers (web/components/glass-pills.tsx): the bob, the tilt, the light, a blink every few seconds, a gaze
// that wanders and comes back to rest, and a change of weather, eased over half a second from its cue.
// The glass capsule's body is the drawn capsule's at the same `size`, so nothing in a layout moves; its canvas reaches
// out of that box for the drops and the shadow.
// Without WebGL 2, or without the painting's live sky, the drawn Pilvi stands in (web/components/mascot.tsx, with the
// bob and the blink driven by the frame instead of CSS animation). The logo mark (web/components/ui.tsx) is here too.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { continueRender, delayRender, random, useCurrentFrame } from "remotion";
import { drawGlass, glassReady, loadGlass, type Capsule } from "../scene/glass";
import { scene } from "../scene/state";
import { FPS, ramp, W } from "../theme";

export type Mood = "calm" | "watch" | "storm";
/** The weather from a frame on (frames of the part). */
export type MoodCue = { at: number; mood: Mood };

// The landing's glass (web/components/glass-pills.tsx). The weather colours are taken from the painting: the cobalt
// of its sky, the light in its windows, the red of its houses.
const TINT: Record<Mood, readonly number[]> = {
  calm: [0.36, 0.58, 1.0, 0.5],
  watch: [1.0, 0.76, 0.3, 0.55],
  storm: [1.0, 0.36, 0.22, 0.55],
};
const DROPS: Record<Mood, number> = { calm: 1, watch: 2, storm: 3 };
const SQUINT: Record<Mood, number> = { calm: 0, watch: 0, storm: 0.34 };
const HOME_ANGLE = -0.244; // 14 degrees, the tilt of the logo's capsule
const DROP_X = [0, -0.62, 0.62], DROP_LEN = [0.56, 0.36, 0.78];
const REST = [0.25, 0.05]; // where the eyes rest: a little ahead, a little down
const CHANGE = 15; // frames a change of weather takes from its cue
// The drawn Pilvi's capsule is 72 × 36 in its 96-unit box, its middle at (48, 44): the glass one lies the same.
const RADIUS = 18 / 96, MID_X = 48 / 96, MID_Y = 44 / 96;
// How far the glass reaches from the capsule's middle, in radii, plus px for the bob and the soft edges: sideways
// the shader's own reach, upwards the shadow of the tilted capsule, downwards the longest drop.
const REACH = { side: 2.95, up: 1.6, down: 2.85, px: 10 };

/** Tint, squint and drop sizes at `frame`: each change of weather eases from wherever the one before had got to. */
function weatherAt(frame: number, cues: readonly MoodCue[]) {
  const of = (m: Mood) => [...TINT[m], SQUINT[m], ...[0, 1, 2].map((k) => (k < DROPS[m] ? 1 : 0))];
  let w = of("calm");
  for (const c of cues) {
    if (frame < c.at) break;
    const k = c.at <= 0 ? 1 : ramp(frame, c.at, CHANGE), to = of(c.mood);
    w = w.map((v, i) => v + (to[i] - v) * k);
  }
  return { tint: w.slice(0, 4), squint: w[4], drops: w.slice(5, 8) };
}
const moodAt = (frame: number, cues: readonly MoodCue[]) => cues.reduce<Mood>((m, c) => (frame >= c.at ? c.mood : m), "calm");

/** A blink every few seconds, in the landing's rhythm: the first 2 to 5 s in, then one 2.4 to 6 s after the last, each 0.15 s long. */
function blinkAt(t: number, seed: string) {
  let at = 2 + random(`${seed} blink 0`) * 3;
  for (let i = 1; t >= at; i++) {
    if (t < at + 0.15) return Math.sin((Math.PI * (t - at)) / 0.15);
    at += 0.15 + 2.4 + random(`${seed} blink ${i}`) * 3.6;
  }
  return 0;
}

/** Where the eyes look, in the pill's own frame: mostly at rest, now and then a glance elsewhere, held for a while. */
function gazeAt(t: number, seed: string) {
  const hold = 2.6;
  const start = (i: number) => i * hold + random(`${seed} glance at ${i}`) * 1.2;
  const look = (i: number) => (i < 0 || random(`${seed} glance ${i}`) < 0.45 ? REST
    : [REST[0] + (random(`${seed} glance x ${i}`) - 0.5) * 1.0, REST[1] + (random(`${seed} glance y ${i}`) - 0.5) * 0.6]);
  let k = Math.floor(t / hold);
  if (t < start(k)) k--;
  // The eyes move as the landing's do, easing in at 12 per second.
  const from = look(k - 1), to = look(k), e = 1 - Math.exp(-(t - start(k)) * 12);
  return [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e];
}

/**
 * `mood` is a fixed weather, `moods` a weather that changes on cues (frames of the part). `phase` shifts its clock in
 * seconds, so several Pilvis on one screen do not bob and blink together.
 */
export const Pilvi: React.FC<{ mood?: Mood; moods?: readonly MoodCue[]; size?: number; phase?: number }> = ({ mood = "calm", moods, size = 72, phase = 0 }) => {
  const frame = useCurrentFrame();
  const box = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cues = moods ?? [{ at: 0, mood }];
  // "wait" while the glass loads its sheets (the frame is held), then the glass, or the drawn Pilvi where it cannot draw.
  const [shown, setShown] = useState<"wait" | "glass" | "drawn">(() => (glassReady() ? "glass" : "wait"));
  const [hold] = useState(() => (glassReady() ? null : delayRender("Pilvi: loading the liquid glass")));
  const held = useRef(hold);

  useEffect(() => {
    if (shown !== "wait") return;
    let on = true;
    loadGlass().then((ok) => { if (on) setShown(ok ? "glass" : "drawn"); });
    return () => { on = false; };
  }, [shown]);
  useEffect(() => () => { if (held.current !== null) continueRender(held.current); }, []);

  // Drawn in a layout effect, after the painting's (Main.tsx puts it first), so the lens sees this frame's painting.
  const paint = (): boolean => {
    const el = box.current, cv = canvas.current, page = scene.root;
    if (!el || !cv || !page) return false;
    // Where this box is in the frame, and at what scale: the parts scale and lift things as they arrive, and Remotion
    // Studio shows the whole frame zoomed. A render is at zoom 1.
    const frameBox = page.getBoundingClientRect(), b = el.getBoundingClientRect();
    const zoom = frameBox.width / W, S = b.width / size, dpr = window.devicePixelRatio || 1;
    if (!(zoom > 0) || !(S * dpr > 0.02)) {
      cv.width = cv.height = 0; // scaled to nothing, as a pop starts
      return true;
    }
    const t = frame / FPS + phase, seed = `pilvi ${size} ${phase}`;
    const r = size * RADIUS, hx = size * MID_X, hy = size * MID_Y;
    const ang = HOME_ANGLE + Math.sin(t * 0.6 + r) * 0.035;
    const py = hy + Math.sin(t * 0.9 + r) * 5;

    // The canvas covers all the glass can reach around home, its pixels one to one with the screen's.
    const left = hx - REACH.side * r - REACH.px, top = hy - REACH.up * r - REACH.px;
    const wide = 2 * (REACH.side * r + REACH.px), tall = (REACH.up + REACH.down) * r + 2 * REACH.px;
    const unit = S * dpr; // device pixels per px of this box
    const x0 = (b.left + left * S) * dpr, y0 = (b.top + top * S) * dpr, X = Math.floor(x0), Y = Math.floor(y0);
    const cw = Math.ceil(x0 + wide * unit) - X, ch = Math.ceil(y0 + tall * unit) - Y;
    if (cv.width !== cw) cv.width = cw;
    if (cv.height !== ch) cv.height = ch;
    Object.assign(cv.style, { left: `${(X / dpr - b.left) / S}px`, top: `${(Y / dpr - b.top) / S}px`, width: `${cw / unit}px`, height: `${ch / unit}px` });

    // From here on in px of the frame, from the canvas's top-left.
    const s = S / zoom;
    const at = (x: number, y: number) => [(b.left + x * S - X / dpr) / zoom, (b.top + y * S - Y / dpr) / zoom];
    const weather = weatherAt(frame, cues);
    const [cx, cy] = at(hx, py);
    const pill: Capsule = { x: cx, y: cy, half: r * 1.05 * s, r: r * s, angle: ang, eyes: true, tint: weather.tint };
    // The drops hang where the landing's come to rest (dropAnchor), each eased in or out about its middle.
    const drops = [0, 1, 2].map((k): Capsule => {
      const n = weather.drops[k];
      const [x, y] = at(hx + DROP_X[k] * r - Math.sin(ang - HOME_ANGLE) * r, py + r * (1.5 + k * 0.06) + DROP_LEN[k] * r * 0.5);
      return { x, y, half: DROP_LEN[k] * r * 0.5 * n * s, r: r * 0.14 * n * s, angle: Math.PI / 2, eyes: false, tint: [...weather.tint.slice(0, 3), 0.85] };
    });
    const [gx, gy] = gazeAt(t, seed);
    return drawGlass(cv, {
      x: (X / dpr - frameBox.left) / zoom, y: (Y / dpr - frameBox.top) / zoom, dpr: zoom * dpr, pill, drops,
      eyes: [gx, gy, blinkAt(t, seed), weather.squint],
      light: [-0.44 + Math.sin(t * 0.5) * 0.08, -0.62, 0.65],
      card: el.closest(".glass") !== null,
    });
  };
  useLayoutEffect(() => {
    if (shown === "wait") return;
    if (shown === "glass" && !paint()) {
      // Not ready (Remotion Studio swapped the glass module on an edit, or the context was lost): ask the glass again,
      // which loads anew or answers no. Ready, but with nothing to draw from (no live sky): the drawn Pilvi.
      setShown(glassReady() ? "drawn" : "wait");
      return;
    }
    if (held.current !== null) {
      continueRender(held.current);
      held.current = null;
    }
  });

  return (
    <span ref={box} style={{ position: "relative", display: "inline-block", width: size, height: size, flexShrink: 0 }}>
      {shown === "glass"
        ? <canvas ref={canvas} style={{ position: "absolute", pointerEvents: "none" }} />
        : <DrawnPilvi mood={moodAt(frame, cues)} size={size} phase={phase} style={{ display: "block" }} />}
    </span>
  );
};

const TONE: Record<Mood, { a: string; b: string; rain: number }> = {
  calm: { a: "#9cc4ff", b: "#3f6fe0", rain: 0 },
  watch: { a: "#ffe08a", b: "#e49a2a", rain: 2 },
  storm: { a: "#ffb08a", b: "#e2531f", rain: 3 },
};

/** The drawn Pilvi, which stands in where the glass cannot be drawn. */
export const DrawnPilvi: React.FC<{ mood?: Mood; size?: number; phase?: number; style?: CSSProperties }> = ({ mood = "calm", size = 72, phase = 0, style }) => {
  const id = useId();
  const t = useCurrentFrame() / FPS + phase;
  const tone = TONE[mood];
  const bob = (1 - Math.cos((t / 5.5) * Math.PI * 2)) / 2;
  const blinkAt = (t % 6) / 6;
  const blink = blinkAt > 0.92 ? 1 - 0.9 * Math.sin(((blinkAt - 0.92) / 0.08) * Math.PI) : 1;
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" style={{ flexShrink: 0, overflow: "visible", ...style }}>
      <defs>
        <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#cfdcf7" /></linearGradient>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={tone.a} /><stop offset="1" stopColor={tone.b} /></linearGradient>
        <clipPath id={`${id}c`}><rect x="12" y="26" width="72" height="36" rx="18" /></clipPath>
      </defs>
      {[0, 1, 2].map((i) => (
        <rect key={i} x={30 + i * 15} y={72 + i * 1.5} width="5" height={8 + i * 4} rx="2.5" fill={i < tone.rain ? tone.a : "rgba(244,247,255,.28)"} />
      ))}
      <g transform={`translate(0 ${(-5 * bob).toFixed(2)}) rotate(${(-14 + 2 * bob).toFixed(2)} 48 44)`}>
        <ellipse cx="48" cy="66" rx="30" ry="3" fill="rgba(3,6,18,.35)" />
        <g clipPath={`url(#${id}c)`}>
          <rect x="12" y="26" width="38" height="36" fill={`url(#${id}f)`} />
          <rect x="50" y="26" width="34" height="36" fill={`url(#${id}t)`} />
          <rect x="49" y="26" width="2" height="36" fill="rgba(5,10,28,.22)" />
          <rect x="12" y="26" width="72" height="13" fill="rgba(255,255,255,.34)" />
          <rect x="12" y="54" width="72" height="8" fill="rgba(5,10,28,.14)" />
        </g>
        <rect x="12" y="26" width="72" height="36" rx="18" fill="none" stroke="rgba(255,255,255,.75)" strokeWidth="1.5" />
        <rect x="22" y="30.5" width="20" height="4" rx="2" fill="rgba(255,255,255,.9)" />
        <g transform={`translate(0 ${(45.5 * (1 - blink)).toFixed(2)}) scale(1 ${blink.toFixed(3)})`}>
          <ellipse cx="27.5" cy="45.5" rx="2.8" ry="4" fill="#0a1230" />
          <ellipse cx="39.5" cy="45.5" rx="2.8" ry="4" fill="#0a1230" />
          <circle cx="28.4" cy="44" r="0.9" fill="#fff" />
          <circle cx="40.4" cy="44" r="0.9" fill="#fff" />
        </g>
      </g>
    </svg>
  );
};

export const LogoMark: React.FC<{ size?: number }> = ({ size = 28 }) => {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" style={{ flexShrink: 0 }}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#071245" /><stop offset=".5" stopColor="#1f4fd6" /><stop offset="1" stopColor="#e0601f" /></linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <path d="M16 6.5h-5a5 5 0 0 0 0 10h5z" fill="#fff" />
      <path d="M16 6.5h5a5 5 0 0 1 0 10h-5z" fill="#0a1230" />
      <path d="M11 20.5v2M16 20.5v4M21 20.5v6" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
};
