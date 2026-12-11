// The landing's painting (web/components/scene/painting.tsx), ported for a video: a snowy village under the polar
// sky. From back to front: the sky, painted by the landing's own fragment shader (sky-shader.ts, copied unchanged)
// at the frame's time; the land by day with the night version faded over it; warm light on the snow at dusk and
// dawn; falling snow; the foreground; and the polar dusk the whole sheet is multiplied by.
// Everything is a function of the frame (scene/state.ts), so any frame renders the same on any tab. Without WebGL
// the plain gradient in the same colours stands in (skyCss).
// Each time it paints, it leaves its numbers and its sky in scene/state.ts for the liquid glass of Pilvi
// (scene/glass.ts). Main.tsx puts the painting before the parts, so this layout effect runs before theirs and the
// glass always reads the sky of the same frame.
import { useLayoutEffect, useRef } from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { H, W } from "../theme";
import { FRAG, skyCss, VERT, type Stage } from "./sky-shader";
import { FLAKES, flakeAt, paintingAt, scene, SHEET } from "./state";

// Where the painted horizon lands under object-fit: cover, so the live sky meets the land exactly.
const S = Math.max(W / SHEET.w, H / SHEET.h) * SHEET.land;
const HORIZON = 1 - (H / 2 - (SHEET.h * S) / 2 + SHEET.horizon * S) / H;
// The sky is drawn small and stretched: soft edges suit pastel, and the render stays light.
const SKY_W = 1100, SKY_H = Math.round((1100 * H) / W);
const UNIFORMS = ["uRes", "uTime", "uFront", "uDusk", "uAurora", "uDawn", "uHorizon"] as const;

type Gl = { gl: WebGLRenderingContext; u: Record<string, WebGLUniformLocation | null> };
function setup(canvas: HTMLCanvasElement): Gl | null {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, preserveDrawingBuffer: true });
  if (!gl) return null;
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = shader(gl.VERTEX_SHADER, VERT), fs = shader(gl.FRAGMENT_SHADER, FRAG), prog = gl.createProgram();
  if (!vs || !fs || !prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, SKY_W, SKY_H);
  const u: Gl["u"] = {};
  for (const n of UNIFORMS) u[n] = gl.getUniformLocation(prog, n);
  return { gl, u };
}

const fill: React.CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%" };
const art: React.CSSProperties = { ...fill, objectFit: "cover", objectPosition: `${SHEET.at * 100}% 50%` };

/** `stage` is the weather at this frame, `time` the seconds since the video began (the sky and the snow drift on it). */
export const Painting: React.FC<{ stage: Stage; time: number }> = ({ stage, time }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const state = useRef<Gl | null | undefined>(undefined);
  const now = paintingAt(stage, time);

  useLayoutEffect(() => {
    // The sky canvas fills the painting, so its box is the painting's box on the page.
    scene.root = canvas.current;
    scene.now = now;
    if (!canvas.current) return;
    if (state.current === undefined) state.current = setup(canvas.current);
    const s = state.current;
    scene.sky = s ? canvas.current : null;
    if (!s) return;
    const { gl, u } = s;
    const t = now.t;
    gl.uniform2f(u.uRes, SKY_W, SKY_H);
    gl.uniform1f(u.uTime, t);
    gl.uniform1f(u.uFront, stage.front + Math.sin(t * 0.07) * 0.035);
    gl.uniform1f(u.uDusk, stage.dusk);
    gl.uniform1f(u.uAurora, stage.aurora);
    gl.uniform1f(u.uDawn, stage.dawn);
    gl.uniform1f(u.uHorizon, HORIZON);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.finish();
    scene.frame++;
  });
  useLayoutEffect(() => () => { scene.root = scene.sky = scene.now = null; }, []);

  const land = `translate3d(${now.land[0].toFixed(2)}px, ${now.land[1].toFixed(2)}px, 0) scale(${SHEET.land})`;
  const fore = `translate3d(${now.fore[0].toFixed(2)}px, ${now.fore[1].toFixed(2)}px, 0) scale(${SHEET.fore})`;

  return (
    <AbsoluteFill style={{ background: skyCss(stage), overflow: "hidden" }}>
      <canvas ref={canvas} width={SKY_W} height={SKY_H} style={fill} />
      <div style={{ ...fill, transform: land }}>
        <Img src={staticFile("art/land-day.webp")} style={art} />
        <Img src={staticFile("art/land-night.webp")} style={{ ...art, opacity: now.night }} />
        <div style={{ position: "absolute", inset: "38% 0 0 0", opacity: now.warm, mixBlendMode: "soft-light",
          background: "linear-gradient(180deg, rgba(255,150,120,0) 0%, rgba(255,140,120,0.55) 30%, rgba(214,120,170,0.4) 100%)" }} />
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={fill}>
        {FLAKES.slice(0, now.flakes).map((f, i) => {
          const at = flakeAt(f, now.t);
          return <circle key={i} r={at.r} fill={now.flakeBlue ? "#d8e2ff" : "#ffffff"} opacity={f.a} cx={at.x} cy={at.y} />;
        })}
      </svg>
      <div style={{ ...fill, transform: fore }}>
        <Img src={staticFile("art/fore-day.webp")} style={art} />
        <Img src={staticFile("art/fore-night.webp")} style={{ ...art, opacity: now.night }} />
      </div>
      <div style={{ ...fill, background: "rgb(56 70 150)", mixBlendMode: "multiply", opacity: now.veil }} />
    </AbsoluteFill>
  );
};
