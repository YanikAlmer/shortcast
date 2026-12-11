"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { onFrame } from "@/components/frame";
import { isStill, onMotionChange, restoreMotionChoice } from "@/components/motion";
import { alpenOf, FRAG, isStage, lookOf, mixStage, skyCss, STAGES, swissStage, VERT, type Stage, type StageName } from "./sky-shader";
import { Life } from "./life";
import { SwissLife } from "./swiss-life";
import { scene, SCENE_EVENT, SHEET } from "./state";
import { useScenery } from "./scenery";
import type { Scenery } from "@/lib/scenery";

// The painting behind every public page: a snowy Finnish village under the polar sky, alive. From back to front:
//   1. the sky, painted every frame by the fragment shader in sky-shader.ts (a plain gradient in the same colours
//      stands behind it: that is the sky before script runs, without WebGL, and on a lost context);
//   2. the land, a transparent layer by day with the same layer by night faded over it, so the windows light up,
//      and a wash of warm light over the snow at dusk and dawn;
//   3. falling snow on a 2D canvas;
//   4. the foreground, which moves most when you scroll or move the pointer;
//   5. the polar dusk: one ultramarine layer the whole sheet is multiplied by, deepest at noon, so white type and
//      the glass in front keep their contrast at every hour.
// The weather follows the page: every element with data-stage names the weather of its part of the story, and the
// scene glides from one to the next as you scroll. With reduced motion, or the page's pause switch, nothing moves:
// one still frame per section, changed only when you arrive at a new one.
//
// The scenery (lib/scenery.ts) swaps land and foreground for the Swiss Alps (public/art/ch, painted by
// scripts/swiss-art.mjs): they cross-fade over the Finnish ones, the village's life gives way to the Swiss one
// (swiss-life.tsx: gondolas, a train, skiers, skaters, smoke, a flag), and the northern light fades, since it is not
// a Swiss sky. The sky, the snow and the hours of the day stay the same.
//
// The scene comes from the Pollen option (ui/pollen). New here: the dusk layer, the pause switch, the still that
// needs no WebGL, and components/scene/state.ts, where every frame's numbers are left for the glass to read.

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => { const k = clamp01((x - a) / (b - a)); return k * k * (3 - 2 * k); };

/**
 * `stage` is the weather shown first, and all there is unless `follow` is set: then the page's [data-stage]
 * sections take over as they scroll by (give `stage` the first section's, so the first paint already matches).
 */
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

/** `scenery` is the landscape the server picked; give it only where the page has the switch (useScenery). */
export function Painting({ stage = "night", follow = false, scenery: picked }: { stage?: StageName; follow?: boolean; scenery?: Scenery }) {
  const scenery = picked ?? "fi";
  const root = useRef<HTMLDivElement>(null);
  const sky = useRef<HTMLCanvasElement>(null);
  const snow = useRef<HTMLCanvasElement>(null);
  const land = useRef<HTMLDivElement>(null);
  const fore = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  const [gen, reboot] = useReboot();
  const first = lookOf(STAGES[stage]);
  const now = useScenery(picked);
  // A landscape's sheets are fetched once it has been on show, so a visitor who never switches loads only one.
  const [shown, setShown] = useState<Record<Scenery, boolean>>({ fi: scenery === "fi", ch: scenery === "ch" });
  if (!shown[now]) setShown({ ...shown, [now]: true });
  // How Swiss the sky should be (0 or 1), read by the running loop; `relink` tells it new sheets are in the page.
  const swiss = useRef(scenery === "ch" ? 1 : 0);
  const relink = useRef<(() => void) | null>(null);
  useEffect(() => {
    swiss.current = now === "ch" ? 1 : 0;
    scene.scenery = now;
    relink.current?.();
  }, [now, shown]);

  useEffect(() => {
    const el = root.current, canvas = sky.current, flakesCanvas = snow.current;
    if (!el || !canvas || !flakesCanvas) return;
    restoreMotionChoice();
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const still = () => reduced.matches || isStill();
    const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;

    // ---- the live sky (the rest works without it) ----
    // The buffer is kept after each frame: the liquid-glass kit takes its pictures of the page whenever it likes.
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power", preserveDrawingBuffer: true });
    const U: Record<string, WebGLUniformLocation | null> = {};
    let skyUp = false;
    if (gl) {
      const shader = (type: number, src: string) => {
        const s = gl.createShader(type);
        if (!s) return null;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
      };
      const vs = shader(gl.VERTEX_SHADER, VERT), fs = shader(gl.FRAGMENT_SHADER, FRAG), prog = gl.createProgram();
      if (vs && fs && prog) {
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          gl.useProgram(prog);
          gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
          const loc = gl.getAttribLocation(prog, "p");
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
          for (const n of ["uRes", "uTime", "uFront", "uDusk", "uAurora", "uDawn", "uHorizon", "uSun", "uSwiss"]) U[n] = gl.getUniformLocation(prog, n);
          skyUp = true;
        }
      }
    }

    const ctx = flakesCanvas.getContext("2d");
    let nights = [...el.querySelectorAll<HTMLElement>("[data-night]")];
    const warm = el.querySelector<HTMLElement>("[data-warm]");
    let alpen = el.querySelector<HTMLElement>("[data-alpen]");
    const veil = el.querySelector<HTMLElement>("[data-veil]");

    let w = 0, h = 0, horizon = 0.4;
    const flakes = scene.flakes;
    const resize = () => {
      w = el.clientWidth;
      h = el.clientHeight;
      // The sky is drawn small and stretched: soft edges suit pastel, and an ordinary laptop keeps its fans off.
      const k = Math.min(0.7, 1100 / Math.max(w, h));
      canvas.width = Math.max(2, Math.round(w * k));
      canvas.height = Math.max(2, Math.round(h * k));
      if (gl && skyUp) gl.viewport(0, 0, canvas.width, canvas.height);
      flakesCanvas.width = w;
      flakesCanvas.height = h;
      // Where the painted horizon lands on screen under object-fit: cover, so the live sky meets the land exactly.
      const s = Math.max(w / SHEET.w, h / SHEET.h) * SHEET.land;
      horizon = 1 - (h / 2 - (SHEET.h * s) / 2 + SHEET.horizon * s) / h;
      const n = Math.round(Math.min(190, (w * h) / 6500));
      flakes.length = 0;
      for (let i = 0; i < n; i++) flakes.push({ x: Math.random(), y: Math.random(), r: 0.8 + Math.random() * 2.2, v: 0.05 + Math.random() * 0.09, w: Math.random() * 6.28, a: 0.45 + Math.random() * 0.5 });
    };

    // The weather the page asks for right now: the two story sections around the middle of the window, blended.
    const sections = follow ? [...document.querySelectorAll<HTMLElement>("[data-stage]")] : [];
    let progress = 0, at: number[] = [], tall = 1, measuredAt = -1e9;
    // Where each section's middle lies on the page. Measured again a few times a second, not on every frame:
    // the page only grows when a lookup answers or a font arrives.
    const measure = () => {
      measuredAt = performance.now();
      at = sections.map((s) => { const b = s.getBoundingClientRect(); return b.top + scrollY + b.height / 2; });
      tall = Math.max(1, document.documentElement.scrollHeight - innerHeight);
    };
    const wanted = (): Stage => {
      if (!sections.length) return STAGES[stage];
      if (performance.now() - measuredAt > 400) measure();
      const mid = scrollY + innerHeight * 0.5;
      progress = clamp01(scrollY / tall);
      const name = (i: number) => { const n = sections[i].dataset.stage; return STAGES[isStage(n) ? n : stage]; };
      if (mid <= at[0]) return name(0);
      for (let i = 0; i < at.length - 1; i++) {
        if (mid < at[i + 1]) {
          const k = (mid - at[i]) / (at[i + 1] - at[i]);
          if (still()) return name(k < 0.5 ? i : i + 1);
          return mixStage(name(i), name(i + 1), smooth(0.15, 0.85, k));
        }
      }
      return name(at.length - 1);
    };

    // The front and the snow come in after the page has opened.
    let cur: Stage = still() ? wanted() : { ...wanted(), front: 0, snow: 0 };
    let time = 20, px = 0, py = 0, tx = 0, ty = 0, ch = swiss.current;
    let skyCssNow = "", landNow = "", foreNow = "";

    /** The sky and the snow: the slow layers. */
    const paintSky = (dt: number, moving: boolean) => {
      const sky = swissStage(cur, ch);
      if (gl && skyUp) {
        gl.uniform2f(U.uRes, canvas.width, canvas.height);
        gl.uniform1f(U.uTime, time);
        gl.uniform1f(U.uFront, sky.front + (moving ? Math.sin(time * 0.07) * 0.035 : 0));
        gl.uniform1f(U.uDusk, sky.dusk);
        gl.uniform1f(U.uAurora, sky.aurora);
        gl.uniform1f(U.uDawn, sky.dawn);
        gl.uniform1f(U.uHorizon, horizon);
        gl.uniform1f(U.uSun, sky.sun);
        gl.uniform1f(U.uSwiss, ch);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        scene.frame++;
      } else {
        const css = skyCss(sky);
        if (css !== skyCssNow) el.style.background = skyCssNow = css;
      }
      const count = Math.round(flakes.length * clamp01(sky.snow));
      scene.flakeCount = count;
      scene.flakeBlue = cur.dusk > 0.6;
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = scene.flakeBlue ? "#d8e2ff" : "#ffffff";
      for (let i = 0; i < count; i++) {
        const f = flakes[i];
        if (moving) {
          // Snow comes with the front, so it falls on a wind from the east.
          f.y += f.v * dt * (0.7 + f.r * 0.25);
          f.x -= (0.035 + f.r * 0.012) * dt + Math.sin(time * 0.9 + f.w) * 0.0006;
          if (f.y > 1.02) { f.y = -0.02; f.x = Math.random() * 1.15; }
          if (f.x < -0.02) f.x = 1.02;
        }
        ctx.globalAlpha = f.a;
        ctx.beginPath();
        ctx.arc(f.x * w, f.y * h, f.r, 0, 6.2832);
        ctx.fill();
      }
    };
    /** The layers the browser moves and fades for us, and the numbers the glass reads. */
    const paintLayers = (moving: boolean) => {
      const look = lookOf(swissStage(cur, ch));
      // Alpenglow: the peaks blush pink just before sunrise and after sunset (Swiss scenery only).
      const glow = (alpenOf(cur) * 0.85).toFixed(3);
      if (alpen && alpen.style.opacity !== glow) alpen.style.opacity = glow;
      const night = look.night.toFixed(3);
      for (const n of nights) if (n.style.opacity !== night) n.style.opacity = night;
      const warmth = look.warm.toFixed(3), dusk = look.veil.toFixed(3);
      if (warm && warm.style.opacity !== warmth) warm.style.opacity = warmth;
      if (veil && veil.style.opacity !== dusk) veil.style.opacity = dusk;
      const r = (v: number) => Math.round(v * 10) / 10;
      const l = moving ? [r(-px * 7), r(-py * 3 - progress * 12)] : [0, 0];
      const f = moving ? [r(-px * 20), r(-py * 7 + progress * 26)] : [0, 0];
      const lt = `translate3d(${l[0]}px, ${l[1]}px, 0) scale(${SHEET.land})`, ft = `translate3d(${f[0]}px, ${f[1]}px, 0) scale(${SHEET.fore})`;
      if (land.current && lt !== landNow) land.current.style.transform = landNow = lt;
      if (fore.current && ft !== foreNow) fore.current.style.transform = foreNow = ft;
      Object.assign(scene, { w, h, night: +night, warm: look.warm, veil: look.veil, land: l, fore: f });
    };

    // ---- one loop, shared with the glass (components/frame.ts) ----
    let off: (() => void) | null = null, last = 0, slow = 1;
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      time += dt;
      const ease = 1 - Math.exp(-dt * 2.2);
      cur = mixStage(cur, wanted(), ease);
      ch += (swiss.current - ch) * (1 - Math.exp(-dt * 1.6));
      px += (tx - px) * ease;
      py += (ty - py) * ease;
      // Thirty frames a second is plenty for drifting cloud and snow; the layers that follow the pointer move on every frame.
      slow += dt;
      if (slow >= 0.03) { paintSky(slow, true); slow = 0; }
      paintLayers(true);
    };
    const stop = () => { off?.(); off = null; };
    const stillFrame = () => {
      cur = wanted();
      ch = swiss.current;
      px = py = 0;
      paintSky(0, false);
      paintLayers(false);
      dispatchEvent(new Event(SCENE_EVENT));
    };
    /** Start, stop or hold still, whichever the reader and the tab ask for now. */
    const sync = () => {
      stop();
      if (still()) stillFrame();
      else if (!document.hidden) { last = performance.now(); off = onFrame(frame, 0); }
    };

    const onPointer = (e: PointerEvent) => { tx = (e.clientX / innerWidth) * 2 - 1; ty = (e.clientY / innerHeight) * 2 - 1; };
    const onResize = () => { resize(); measuredAt = -1e9; if (still()) stillFrame(); };
    let shown = "";
    const onScroll = () => {
      if (!still()) return;
      const s = JSON.stringify(wanted());
      if (s !== shown) { shown = s; stillFrame(); }
    };
    const onLost = (e: Event) => {
      e.preventDefault();
      skyUp = false;
      scene.live = false;
      setLive(false);
      reboot(canvas);
      paintSky(0, false);
      dispatchEvent(new Event(SCENE_EVENT));
    };

    relink.current = () => {
      nights = [...el.querySelectorAll<HTMLElement>("[data-night]")];
      alpen = el.querySelector<HTMLElement>("[data-alpen]");
      if (still()) stillFrame();
    };
    resize();
    scene.sky = canvas;
    scene.live = skyUp;
    paintSky(0, false);
    paintLayers(false);
    setLive(skyUp);
    sync();
    const offMotion = onMotionChange(sync);
    reduced.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    addEventListener("resize", onResize);
    canvas.addEventListener("webglcontextlost", onLost);
    if (follow) addEventListener("scroll", onScroll, { passive: true });
    if (finePointer) addEventListener("pointermove", onPointer, { passive: true });
    return () => {
      stop();
      offMotion();
      reduced.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      removeEventListener("resize", onResize);
      removeEventListener("scroll", onScroll);
      removeEventListener("pointermove", onPointer);
      canvas.removeEventListener("webglcontextlost", onLost);
      scene.live = false;
      scene.sky = null;
      scene.flakeCount = 0;
      relink.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reboot only changes with gen
  }, [stage, follow, gen]);

  const art = { fill: true, unoptimized: true, sizes: "100vw", className: "scene-art" } as const;
  return (
    <div ref={root} aria-hidden="true" className="scene" style={{ background: skyCss(STAGES[stage]) }}>
      <canvas key={gen} ref={sky} className="scene-sky" data-on={live ? "" : undefined} />
      <div ref={land} className="scene-sheet" style={{ transform: `scale(${SHEET.land})` }}>
        {shown.fi && (
          <div className="scene-land" data-fresh={scenery === "fi" ? undefined : ""} style={{ opacity: now === "fi" ? 1 : 0 }}>
            <Image {...art} alt="" src="/art/land-day.webp" preload={scenery === "fi" && first.night < 0.5} />
            <Image {...art} alt="" data-night="" src="/art/land-night.webp" preload={scenery === "fi" && first.night >= 0.5} style={{ opacity: first.night }} />
            <Life />
          </div>
        )}
        {shown.ch && (
          <div className="scene-land" data-fresh={scenery === "ch" ? undefined : ""} style={{ opacity: now === "ch" ? 1 : 0 }}>
            <Image {...art} alt="" src="/art/ch/land-day.webp" preload={scenery === "ch" && first.night < 0.5} />
            <Image {...art} alt="" data-night="" src="/art/ch/land-night.webp" preload={scenery === "ch" && first.night >= 0.5} style={{ opacity: first.night }} />
            <div data-alpen="" className="scene-alpen" style={{ opacity: alpenOf(STAGES[stage]) * 0.85 }} />
            <SwissLife />
          </div>
        )}
        <div data-warm="" className="scene-warm" style={{ opacity: first.warm }} />
      </div>
      <canvas ref={snow} className="scene-snow" />
      <div ref={fore} className="scene-sheet" style={{ transform: `scale(${SHEET.fore})` }}>
        {shown.fi && (
          <div className="scene-land" data-fresh={scenery === "fi" ? undefined : ""} style={{ opacity: now === "fi" ? 1 : 0 }}>
            <Image {...art} alt="" src="/art/fore-day.webp" />
            <Image {...art} alt="" data-night="" src="/art/fore-night.webp" style={{ opacity: first.night }} />
          </div>
        )}
        {shown.ch && (
          <div className="scene-land" data-fresh={scenery === "ch" ? undefined : ""} style={{ opacity: now === "ch" ? 1 : 0 }}>
            <Image {...art} alt="" src="/art/ch/fore-day.webp" />
            <Image {...art} alt="" data-night="" src="/art/ch/fore-night.webp" style={{ opacity: first.night }} />
          </div>
        )}
      </div>
      <div data-veil="" className="scene-veil" style={{ opacity: first.veil }} />
    </div>
  );
}
