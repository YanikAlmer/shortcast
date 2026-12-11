// npm run voice: (re)makes the scratch voice of every segment whose lines or voice changed.
//   node scripts/scratch-voice.mjs          only what is missing or out of date
//   node scripts/scratch-voice.mjs --all    everything again
// Writes public/scratch/<id>.wav and <id>.words.json (word → seconds, from the speech engine's own events).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT, SCRATCH, hashOf, loadScript, readJson, segmentsOf, voiceOf } from "./lib.mjs";

export async function ensureScratch({ all = false, quiet = false } = {}) {
  const { PARTS, VOICES } = await loadScript();
  mkdirSync(SCRATCH, { recursive: true });
  const todo = segmentsOf(PARTS).filter((seg) => {
    const have = readJson(join(SCRATCH, `${seg.id}.words.json`));
    return all || !have || have.hash !== hashOf(seg, voiceOf(seg, VOICES)) || !existsSync(join(SCRATCH, `${seg.id}.wav`));
  });
  if (!todo.length) return 0;
  if (process.platform !== "win32") throw new Error("The scratch voice needs Windows (System.Speech). Film the clips, or copy public/scratch from a Windows machine.");

  const jobs = join(tmpdir(), `shortcast-voice-${process.pid}.json`);
  writeFileSync(jobs, JSON.stringify(todo.map((seg) => ({ id: seg.id, voice: voiceOf(seg, VOICES).name, rate: voiceOf(seg, VOICES).rate, lines: seg.lines }))));
  const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "scripts", "scratch-voice.ps1"), "-Jobs", jobs, "-Out", SCRATCH], { encoding: "utf8" });
  rmSync(jobs, { force: true });
  if (r.status !== 0) throw new Error(`Scratch voice failed:\n${r.stdout}\n${r.stderr}`);

  for (const seg of todo) {
    const raw = join(SCRATCH, `${seg.id}.sapi.json`);
    const events = JSON.parse(readFileSync(raw, "utf8"));
    const words = events.map((e) => ({ w: seg.lines[e.line].substr(e.c, e.n), t: e.t, line: e.line, c: e.c, n: e.n }));
    writeFileSync(join(SCRATCH, `${seg.id}.words.json`), JSON.stringify({ hash: hashOf(seg, voiceOf(seg, VOICES)), voice: voiceOf(seg, VOICES), words }));
    rmSync(raw, { force: true });
    if (!quiet) console.log(`scratch voice  ${seg.id}  (${VOICES[seg.who].name}, ${words.length} words)`);
  }
  return todo.length;
}

if (process.argv[1] && process.argv[1].endsWith("scratch-voice.mjs")) {
  const n = await ensureScratch({ all: process.argv.includes("--all") });
  if (!n) console.log("Scratch voice is up to date.");
}
