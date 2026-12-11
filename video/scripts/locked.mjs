// node scripts/locked.mjs <scan|typecheck|stills|render> [args]: runs one of this folder's scripts while holding a
// lock, so that only one heavy process runs on this machine at a time (ARC-115: it crashes under all-core load).
// Several people or agents can call this at once; each waits its turn.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.mjs";

const LOCK = join(ROOT, ".heavy.lock");
const STALE = 25 * 60 * 1000, GIVE_UP = 45 * 60 * 1000;
const RUN = {
  scan: [join(ROOT, "scripts", "scan.mjs")],
  typecheck: [join(ROOT, "node_modules", "typescript", "bin", "tsc"), "--noEmit", "-p", ROOT],
  stills: [join(ROOT, "scripts", "stills.mjs")],
  render: [join(ROOT, "scripts", "render.mjs")],
};
const [name, ...args] = process.argv.slice(2);
if (!RUN[name]) { console.error(`Usage: node scripts/locked.mjs <${Object.keys(RUN).join("|")}> [args]`); process.exit(2); }

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const started = Date.now();
let waited = false;
for (;;) {
  try { mkdirSync(LOCK); break; } catch {
    let age = 0;
    try { age = Date.now() - statSync(LOCK).mtimeMs; } catch { continue; }
    if (age > STALE) { rmSync(LOCK, { recursive: true, force: true }); continue; }
    if (Date.now() - started > GIVE_UP) { console.error("Gave up waiting for the lock (.heavy.lock)."); process.exit(3); }
    if (!waited) { console.log("Waiting for another heavy run to finish …"); waited = true; }
    sleep(1500);
  }
}
const release = () => rmSync(LOCK, { recursive: true, force: true });
process.on("SIGINT", () => { release(); process.exit(130); });
let status = 1;
try {
  writeFileSync(join(LOCK, "who.txt"), `${name} ${args.join(" ")}\npid ${process.pid}\n`);
  status = spawnSync(process.execPath, [...RUN[name], ...args], { cwd: ROOT, stdio: "inherit" }).status ?? 1;
} finally { release(); }
process.exit(status);
