"use client";

import { useEffect, useRef } from "react";
import { onFrame } from "@/components/frame";
import { isStill, onMotionChange } from "@/components/motion";

// Someone ice fishing on the bare end of the landing's block of ice (components/ice-footer.tsx), drawn like the
// villagers in the painting (components/scene/life.tsx: flat shapes, a dark ink head, a coat, a bobble hat, a lantern
// after dark, in the painting's dusk colours). The figure's box is 120 × 150; the block's top edge is y = 60, the hole
// is at x = 30, and everything below the edge is seen through the ice.
//
// One loop of CYCLE seconds, computed each frame so the line always runs from the rod tip to the hole and the hook:
//   0–8 s     waiting: breathing, a glance back at the lantern, the rod jigged now and then; a fish swims in from 4 s
//   8–9.1 s   the fish nibbles (the line twitches twice), then bites
//   9.1–10.4  the fisher leans back and lifts the rod with a quick tug, the line is reeled in, the fish rises to the hole
//   10.4–12.9 the fish comes out and wriggles on the line below the rod tip
//   12.9–14.6 the fish is let back: it drops through the hole and swims off; the rod comes down and the line goes back in
//   14.6–16   settled, waiting again (the pose at 16 s is the pose at 0 s)
// Under reduced motion, or with the page's pause switch, one still pose: waiting, the line in the hole, the fish near.
// The loop runs only while the footer is on screen.

const CYCLE = 16;
const STILL_AT = 6.6;
const HIP = [62, 47] as const;
const SHOULDER = [57.5, 31] as const;
const HOLE = [30, 60] as const;
const ARM = 11.5;
const ROD = 20.2;
const HANG = 13;
const INK = "rgb(52 58 100)";
const COAT = "rgb(150 56 52)";
const HAT = "rgb(176 138 66)";

type Ease = (x: number) => number;
const lin: Ease = (x) => x;
const out: Ease = (x) => 1 - (1 - x) ** 3;
const inn: Ease = (x) => x ** 3;
const inOut: Ease = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const back: Ease = (x) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;
const TAU = Math.PI * 2;

/** A value through keyframes [time, value, ease into it]; held before the first and after the last. */
function track(t: number, keys: [number, number, Ease?][]) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1, e = lin] = keys[i];
    if (t <= t1) {
      const [t0, v0] = keys[i - 1];
      return v0 + (v1 - v0) * e((t - t0) / (t1 - t0));
    }
  }
  return keys[keys.length - 1][1];
}
const window01 = (t: number, a: number, b: number) => (t < a || t > b ? 0 : Math.sin((Math.PI * (t - a)) / (b - a)));
/** A jig of the rod: up quickly, down slowly. */
const jig = (t: number, at: number) =>
  t < at ? 0 : t < at + 0.16 ? out((t - at) / 0.16) : t < at + 0.9 ? 1 - inOut((t - at - 0.16) / 0.74) : 0;

function rotate(x: number, y: number, cx: number, cy: number, deg: number) {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
}
const polar = (x: number, y: number, len: number, deg: number) => {
  const r = (deg * Math.PI) / 180;
  return [x + len * Math.cos(r), y + len * Math.sin(r)];
};
const n = (v: number) => v.toFixed(2);

function pose(t: number) {
  const jigs = jig(t, 1.4) + jig(t, 5.3) + jig(t, 6.9);
  const lean = track(t, [[0, 0], [9.12, 0], [9.35, 7, back], [10.9, 4, inOut], [12.3, 4], [12.9, 1.5, inOut], [15, 0, inOut]]);
  const breath = 1 + 0.012 * Math.sin((TAU * t) / 4);
  const head = track(t, [[0, 0], [3, 0], [3.35, 8, inOut], [4.5, 8], [4.85, 0, inOut], [9.12, 0], [9.3, -6, out], [10.2, 0, inOut]]);
  const armA = track(t, [[0, 137.5], [9.12, 137.5], [9.35, 200, out], [10.9, 196, inOut], [12.3, 196], [13.2, 150, inOut], [14.6, 137.5, inOut]]);
  const rodA =
    track(t, [[0, 195.5], [9.12, 195.5], [9.35, 236, back], [10.9, 232, inOut], [12.2, 232], [12.7, 214, inOut], [13.4, 200, inOut], [14.6, 195.5, inOut]]) +
    5 * jigs + 3 * Math.sin((TAU * (t - 9.5)) / 0.45) * window01(t, 9.5, 10.4);

  // The arm and rod hang off the shoulder, wherever the lean and the breath have put it.
  const [sx, sy] = rotate(SHOULDER[0], HIP[1] + (SHOULDER[1] - HIP[1]) * breath, HIP[0], HIP[1], lean);
  const [hx, hy] = polar(sx, sy, ARM, armA);
  const [tx, ty] = polar(hx, hy, ROD, rodA);

  // The hook: in the water below the hole at `depth`, or out of it (`k`) hanging below the rod tip.
  const depth =
    track(t, [[0, 118], [8, 118], [8.15, 120.5, out], [8.4, 118, inOut], [8.7, 121, out], [8.9, 118.5, inOut], [9.1, 124, out], [9.3, 121, inOut], [10.4, 60, inOut], [12.9, 60], [14.6, 118, inOut]]) -
    2 * jigs;
  const k = track(t, [[0, 0], [10.4, 0], [10.85, 1, back], [12.5, 1], [12.95, 0, inOut]]);
  const sway = depth > 61 ? 0.6 * Math.sin((TAU * t) / 4) : 0;
  const wx = HOLE[0] + sway, wy = Math.max(HOLE[1], depth);
  const kx = wx + (tx - wx) * k, ky = wy + (ty + HANG - wy) * k;
  const line = ky > HOLE[1] + 0.5 ? `M${n(tx)} ${n(ty)}L${HOLE[0]} ${HOLE[1]}L${n(kx)} ${n(ky)}` : `M${n(tx)} ${n(ty)}L${n(kx)} ${n(ky)}`;

  // The fish: its mouth is its origin, its body runs along +x (it faces left at 0°).
  let fx = 0, fy = 0, fa = 0, fo = 0, wag = 14 * Math.sin(TAU * 3 * t);
  if (t >= 4 && t < 8) {
    const u = (t - 4) / 4;
    fx = 112 - 80 * out(u);
    fy = 126 - 7 * u + 2 * Math.sin(u * TAU);
    fa = 4 * Math.sin(u * TAU * 1.5);
    fo = Math.min(1, (t - 4) / 0.8);
  } else if (t >= 8 && t < 9.1) {
    fx = kx + 1.5 + Math.sin((TAU * (t - 8)) / 0.5);
    fy = ky + 0.5;
    fa = 5 * Math.sin((TAU * (t - 8)) / 0.7);
    fo = 1;
  } else if (t >= 9.1 && t < 12.95) {
    fx = kx;
    fy = ky;
    const wriggle = k > 0 ? 24 * Math.sin(TAU * 6.5 * t) * (1 - 0.7 * Math.min(1, Math.max(0, (t - 11) / 1.5))) : 12 * Math.sin(TAU * 5 * t);
    fa = track(t, [[9.1, 0], [9.6, 75, out], [10.85, 85, inOut]]) + wriggle;
    wag = k > 0 ? 26 * Math.sin(TAU * 7 * t) : 18 * Math.sin(TAU * 5 * t);
    fo = 1;
  } else if (t >= 12.95 && t < 14.6) {
    fx = track(t, [[12.95, 30], [13.4, 30], [14.6, 10, inn]]);
    fy = track(t, [[12.95, 60], [13.4, 82, inn], [14.6, 104, out]]);
    fa = track(t, [[12.95, 85], [13.55, -25, inOut]]);
    fo = 1 - Math.min(1, Math.max(0, (t - 13.8) / 0.8));
  }

  const glow = 0.82 + 0.1 * Math.sin((TAU * t) / 1.3) + 0.08 * Math.sin((TAU * t) / 0.37);
  return {
    body: `rotate(${n(lean)} ${HIP[0]} ${HIP[1]}) translate(0 ${n(HIP[1] * (1 - breath))}) scale(1 ${breath.toFixed(4)})`,
    head: `rotate(${n(head)} 59 26.5)`,
    arm: `M${n(sx)} ${n(sy)}L${n(hx)} ${n(hy)}`,
    hand: [n(hx), n(hy)] as const,
    rod: `M${n(hx)} ${n(hy)}L${n(tx)} ${n(ty)}`,
    line,
    fish: `translate(${n(fx)} ${n(fy)}) rotate(${n(fa)})`,
    tail: `rotate(${n(wag)} 17 0)`,
    fishOpacity: n(fo),
    glow: n(glow),
  };
}
type Pose = ReturnType<typeof pose>;

/** One fish shape, mouth at the origin; drawn twice, under the ice and above it, each clipped to its side of the edge. */
function Fish({ above }: { above: boolean }) {
  return above ? (
    <>
      <ellipse cx="9" cy="0" rx="9" ry="3.4" fill="rgb(176 196 224)" />
      <path d="M2 -1.6C6 -3.4 12 -3.4 16 -1.6" stroke="rgb(90 118 168)" strokeWidth="1.2" />
      <circle cx="2.8" cy="-0.8" r=".75" fill={INK} />
    </>
  ) : (
    <ellipse cx="9" cy="0" rx="9" ry="3.4" fill="rgb(28 58 124)" fillOpacity=".38" />
  );
}

export function IceFisher() {
  const root = useRef<SVGSVGElement>(null);
  const first = pose(STILL_AT);

  useEffect(() => {
    const svg = root.current;
    if (!svg) return;
    const q = (s: string) => svg.querySelectorAll<SVGElement>(`[data-p="${s}"]`);
    const els = {
      body: q("body"), head: q("head"), arm: q("arm"), hand: q("hand"), rod: q("rod"), line: q("line"),
      fish: q("fish"), tail: q("tail"), glow: q("glow"),
    };
    const set = (list: NodeListOf<SVGElement>, name: string, value: string) => list.forEach((el) => el.setAttribute(name, value));
    const draw = (p: Pose) => {
      set(els.body, "transform", p.body);
      set(els.head, "transform", p.head);
      set(els.arm, "d", p.arm);
      set(els.hand, "cx", p.hand[0]);
      set(els.hand, "cy", p.hand[1]);
      set(els.rod, "d", p.rod);
      set(els.line, "d", p.line);
      set(els.fish, "transform", p.fish);
      set(els.fish, "opacity", p.fishOpacity);
      set(els.tail, "transform", p.tail);
      set(els.glow, "opacity", p.glow);
    };

    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false, stop: (() => void) | null = null, start = 0;
    const update = () => {
      const run = visible && !reduce.matches && !isStill();
      if (run && !stop) {
        start = performance.now() - STILL_AT * 1000; // pick up from the still pose, without a jump
        stop = onFrame((ms) => draw(pose((((ms - start) / 1000) % CYCLE + CYCLE) % CYCLE)));
      } else if (!run && stop) {
        stop();
        stop = null;
        draw(pose(STILL_AT));
      }
    };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; update(); });
    io.observe(svg);
    reduce.addEventListener("change", update);
    const off = onMotionChange(update);
    return () => {
      io.disconnect();
      reduce.removeEventListener("change", update);
      off();
      stop?.();
    };
  }, []);

  return (
    <svg ref={root} aria-hidden="true" className="ice-fisher" viewBox="0 0 120 150" fill="none">
      <defs>
        <radialGradient id="ice-lantern-glow">
          <stop offset="0" stopColor="rgb(255 214 120)" stopOpacity=".6" />
          <stop offset="1" stopColor="rgb(255 214 120)" stopOpacity="0" />
        </radialGradient>
        <clipPath id="ice-fisher-air"><rect x="-40" y="-40" width="200" height="100" /></clipPath>
        <clipPath id="ice-fisher-water"><rect x="-40" y="60" width="200" height="130" /></clipPath>
      </defs>

      {/* Under the ice: the line and the fish, faint, as seen through the block. */}
      <g clipPath="url(#ice-fisher-water)">
        <path data-p="line" d={first.line} stroke="rgb(20 44 110)" strokeOpacity=".5" strokeWidth=".8" />
        <g data-p="fish" transform={first.fish} opacity={first.fishOpacity}>
          <Fish above={false} />
          <path data-p="tail" transform={first.tail} d="M16.5 0l7-4v8z" fill="rgb(28 58 124)" fillOpacity=".38" />
        </g>
      </g>

      {/* The hole in the top of the block, with chips of ice kicked out of it. */}
      <ellipse cx="30" cy="60.4" rx="6.5" ry="1.7" fill="rgb(20 40 96)" fillOpacity=".55" />
      <path d="M21 60.2h3l-1.6-1.6zM38 60.2h3.4l-2-1.8zM43 60.2h2l-1-1z" fill="#ffffff" />

      {/* The lantern's light, under everything it lights. */}
      <circle data-p="glow" cx="76" cy="52" r="30" fill="url(#ice-lantern-glow)" opacity={first.glow} />

      {/* Their shadow, the upturned bucket they sit on, and their legs. */}
      <ellipse cx="64" cy="60.6" rx="24" ry="2.4" fill="rgb(10 14 50)" fillOpacity=".25" />
      <path d="M55 60h14l-1.8-13H56.8z" fill="rgb(60 92 130)" />
      <path d="M56.4 49h11.4" stroke="rgb(120 156 196)" strokeWidth="1" />
      <path d="M58 45.5 49.5 46.5 50 59" stroke={INK} strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" />
      <ellipse cx="48.6" cy="59.2" rx="3.2" ry="1.6" fill={INK} />

      {/* The body leans and breathes about the hip; the head turns on the neck. */}
      <g data-p="body" transform={first.body}>
        <rect x="55" y="25" width="14" height="22" rx="6" fill={COAT} transform="rotate(-10 62 47)" />
        <g data-p="head" transform={first.head}>
          <circle cx="57.6" cy="21.4" r="5" fill={INK} />
          <path d="M52 19.4a5.6 3.6 0 0 1 11.2 0z" fill={HAT} />
          <circle cx="57.6" cy="14.8" r="1.8" fill={HAT} />
        </g>
      </g>

      {/* Above the ice: the arm, the rod, the line and, once caught, the fish. */}
      <path data-p="arm" d={first.arm} stroke={COAT} strokeWidth="3.4" strokeLinecap="round" />
      <path data-p="rod" d={first.rod} stroke={INK} strokeWidth="1.5" strokeLinecap="round" />
      <circle data-p="hand" cx={first.hand[0]} cy={first.hand[1]} r="1.7" fill={INK} />
      <g clipPath="url(#ice-fisher-air)">
        <path data-p="line" d={first.line} stroke="#ffffff" strokeOpacity=".9" strokeWidth=".7" />
        <g data-p="fish" transform={first.fish} opacity={first.fishOpacity}>
          <Fish above />
          <path data-p="tail" transform={first.tail} d="M16.5 0l7-4v8z" fill="rgb(150 174 210)" />
        </g>
      </g>

      {/* The lantern on the ice: the same warm light as the windows in the village. */}
      <path d="M73 46.5a3 3 0 0 1 6 0" stroke={INK} strokeWidth=".9" />
      <rect x="72.5" y="47.5" width="7" height="11.5" rx="1.4" fill={INK} />
      <rect x="73.9" y="49.3" width="4.2" height="7.6" rx=".8" fill="rgb(255 226 150)" />
      <rect x="71.5" y="58.6" width="9" height="1.6" rx=".6" fill={INK} />
    </svg>
  );
}
