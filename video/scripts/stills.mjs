// npm run stills: PNG stills for review, in out/stills/.
//   npm run stills                 one still per part (the frame the report links to)
//   npm run stills -- --all        every beat: a still shortly after each cue, and one at the end of each part
//   npm run stills -- --all --part demo     the same, one part only
//   npm run stills -- --frames 120,400,2210
// One browser tab, one frame at a time: light on the CPU (ARC-115).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { bundle } from "@remotion/bundler";
import { openBrowser, renderStill, selectComposition } from "@remotion/renderer";
import { OUT, ROOT } from "./lib.mjs";
import { scan } from "./scan.mjs";

const args = process.argv.slice(2);
const timing = await scan({ quiet: true });
const dir = join(OUT, "stills");
mkdirSync(dir, { recursive: true });

const shots = [];
if (args.includes("--frames")) {
  for (const f of args[args.indexOf("--frames") + 1].split(",")) shots.push({ frame: +f, name: `frame-${String(f).padStart(5, "0")}` });
} else {
  // --part <id> keeps to one part.
  const only = args.includes("--part") ? args[args.indexOf("--part") + 1] : null;
  timing.parts.forEach((p, i) => {
    if (only && p.id !== only) return;
    const n = String(i).padStart(2, "0");
    if (!args.includes("--all")) return shots.push({ frame: p.from + Math.round(p.frames * 0.6), name: `${n}-${p.id}` });
    const local = new Map([[20, "open"], [p.frames - 14, "end"]]);
    for (const s of p.segments) {
      // Shortly after each cue, when the build has settled; and just before the next, when the scene is fullest.
      const cues = Object.entries(s.cues).sort((a, b) => a[1] - b[1]);
      cues.forEach(([name, f], j) => {
        const next = cues[j + 1]?.[1] ?? s.frames;
        if (next - f >= 24) local.set(s.from + Math.min(f + 40, next - 6), `${s.id.slice(0, 2)}-${name}`);
      });
    }
    [...local.entries()].sort((a, b) => a[0] - b[0]).forEach(([f, name]) =>
      shots.push({ frame: p.from + Math.max(0, Math.min(f, p.frames - 1)), name: `all/${n}-${p.id}-${String(f).padStart(4, "0")}-${name}` }));
  });
  if (args.includes("--all")) mkdirSync(join(dir, "all"), { recursive: true });
}

console.log(`Bundling, then ${shots.length} still${shots.length === 1 ? "" : "s"} …`);
const serveUrl = await bundle({ entryPoint: join(ROOT, "src", "index.ts") });
const chromiumOptions = { gl: "angle" };
const browser = await openBrowser("chrome", { chromiumOptions });
const composition = await selectComposition({ serveUrl, id: "Shortcast", puppeteerInstance: browser, chromiumOptions });
for (const s of shots) {
  const output = join(dir, `${s.name}.png`);
  await renderStill({ composition, serveUrl, output, frame: s.frame, puppeteerInstance: browser, chromiumOptions, imageFormat: "png", overwrite: true });
  console.log(`  ${output}  (frame ${s.frame})`);
}
await browser.close({ silent: true });
