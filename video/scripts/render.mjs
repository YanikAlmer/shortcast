// npm run render: scans the clips, checks the length, and renders out/shortcast-course-video.mp4.
// Warns above 4:55, refuses above 5:00. Never more than three browser tabs (ARC-115); run nothing heavy beside it.
//   npm run render -- --from 0 --to 900     a range of frames, for a quick look (writes out/preview.mp4)
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { OUT, ROOT, clock, durationOf } from "./lib.mjs";
import { scan } from "./scan.mjs";

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
let timing;
try {
  timing = await scan({ strict: true });
} catch (e) {
  console.error(`\n  ERROR: ${e.message}\n  Nothing was rendered.`);
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });
const range = opt("--from") !== null || opt("--to") !== null;
const output = join(OUT, range ? "preview.mp4" : "shortcast-course-video.mp4");
const cli = [
  join(ROOT, "node_modules", "@remotion", "cli", "remotion-cli.js"), "render", "src/index.ts", "Shortcast", output,
  "--concurrency=3", "--gl=angle", "--codec=h264", "--crf=18", "--pixel-format=yuv420p", "--audio-codec=aac", "--audio-bitrate=192k",
  ...(range ? [`--frames=${opt("--from") ?? 0}-${opt("--to") ?? timing.totalFrames - 1}`] : []),
];
console.log(`\n  Rendering ${range ? "a preview" : `${clock(timing.seconds)} (${timing.totalFrames} frames)`} with 3 tabs …\n`);
const r = spawnSync(process.execPath, cli, { cwd: ROOT, stdio: "inherit" });
if (r.status !== 0) process.exit(r.status ?? 1);

const seconds = durationOf(output);
console.log(`\n  ${output}\n  length ${clock(seconds)}`);
if (!range && seconds > 300.05) { console.error("  ERROR: the file is longer than 5:00."); process.exit(1); }
