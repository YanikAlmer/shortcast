// npm run sync: listens to the filmed clips with a local Whisper (whisper.cpp, on this machine, no API) and writes
// when each word is said to public/clips/<id>.words.json. `npm run scan` then places every graphic on its cue
// words in the real voice, and trims the silence before the first word and after the last.
//
//   npm run sync                         every talking-head clip in public/clips/ that has no transcript yet
//   npm run sync -- --all                again for all of them
//   npm run sync -- --only yanik-problem one clip
//   npm run sync -- --test               checks the method on the scratch voice, where the true word times are known
//   npm run sync -- --model small.en     another model (default base.en, 148 MB; tiny.en is faster, small.en hears names better)
//
// The first run downloads whisper.cpp and the model into video/.whisper/ (gitignored). Whisper runs on 3 threads
// (ARC-115): run nothing heavy beside it.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadWhisperModel, installWhisperCpp, toCaptions, transcribe } from "@remotion/install-whisper-cpp";
import { CLIPS, ROOT, SCRATCH, clipOf, ffmpeg, loadScript, matchCues, readJson, segmentsOf } from "./lib.mjs";
import { scan } from "./scan.mjs";

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const WHISPER = join(ROOT, ".whisper");
// The installer only installs into a folder that does not exist yet, so whisper.cpp gets its own beside the models.
const CPP = join(WHISPER, "cpp");
const VERSION = "1.5.5";
const MODEL = opt("--model") ?? "base.en";

async function ready() {
  mkdirSync(WHISPER, { recursive: true });
  await installWhisperCpp({ to: CPP, version: VERSION, printOutput: false });
  await downloadWhisperModel({ model: MODEL, folder: WHISPER, printOutput: false });
}

/** The words of an audio or video file with their start times, in seconds. */
async function hear(file) {
  const wav = join(tmpdir(), `shortcast-sync-${process.pid}.wav`);
  const r = ffmpeg(["-y", "-hide_banner", "-loglevel", "error", "-i", file, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav]);
  if (r.status !== 0) throw new Error(`ffmpeg could not read ${file}:\n${r.stderr}`);
  try {
    const whisperCppOutput = await transcribe({
      inputPath: wav, whisperPath: CPP, whisperCppVersion: VERSION, model: MODEL, modelFolder: WHISPER,
      tokenLevelTimestamps: true, splitOnWord: true, language: "en", printOutput: false, additionalArgs: ["-t", "3"],
    });
    const { captions } = toCaptions({ whisperCppOutput });
    // Whisper's own word start counts the pause before the word, so a word after a breath starts up to a second
    // early. Its DTW time is closer. Where a measured pause in the audio ends next to that time, the word starts there.
    const quiet = ffmpeg(["-hide_banner", "-nostats", "-i", wav, "-af", "silencedetect=noise=-36dB:d=0.18", "-f", "null", "-"]).stderr;
    const pauseEnds = [...quiet.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
    const words = captions.map((c) => {
      const from = c.startMs / 1000, to = c.endMs / 1000;
      const dtw = c.timestampMs === null || c.timestampMs === undefined ? null : c.timestampMs / 1000;
      const base = dtw ?? from;
      const pause = pauseEnds.filter((p) => Math.abs(p - base) <= 0.35).sort((a, b) => Math.abs(a - base) - Math.abs(b - base))[0];
      return { w: c.text.trim(), t: +(pause ?? base).toFixed(3), end: +to.toFixed(3), raw: +from.toFixed(3), dtw };
    }).filter((w) => w.w);
    return { model: MODEL, end: words.length ? words[words.length - 1].end : 0, words };
  } finally {
    rmSync(wav, { force: true });
  }
}

const { PARTS } = await loadScript();
const segs = segmentsOf(PARTS);

if (args.includes("--test")) {
  // The scratch voice knows when it said each word. Whisper hears the same file; the cues should land in the same places.
  await ready();
  const id = opt("--only") ?? "05-yannik-solution";
  const seg = segs.find((s) => s.id === id);
  const truth = matchCues(seg.cues, readJson(join(SCRATCH, `${id}.words.json`)).words);
  const started = Date.now();
  const heard = await hear(join(SCRATCH, `${id}.wav`));
  const got = matchCues(seg.cues, heard.words);
  if (args.includes("--compare")) {
    for (const [label, pick] of [["whisper's own start", (w) => w.raw], ["whisper's DTW time", (w) => w.dtw ?? w.raw]]) {
      const alt = matchCues(seg.cues, heard.words.map((w) => ({ ...w, t: pick(w) })));
      const errs = Object.entries(truth.times).map(([k, t]) => Math.abs((alt.times[k] ?? t) - t));
      console.log(`  ${label}: mean error ${(errs.reduce((a, b) => a + b, 0) / errs.length).toFixed(2)} s, worst ${Math.max(...errs).toFixed(2)} s`);
    }
  }
  console.log(`\n  ${id}: ${heard.words.length} words heard in ${((Date.now() - started) / 1000).toFixed(1)} s (${MODEL})`);
  console.log(`  heard: ${heard.words.slice(0, 22).map((w) => w.w).join(" ")} …\n`);
  if (args.includes("--heard")) console.log(heard.words.map((w) => w.w).join(" "));
  console.log("  cue            speech engine   whisper    off by");
  let worst = 0, sum = 0, n = 0;
  for (const [name, t] of Object.entries(truth.times)) {
    const w = got.times[name];
    const d = w === undefined ? null : w - t;
    if (d !== null) { worst = Math.max(worst, Math.abs(d)); sum += Math.abs(d); n++; }
    console.log(`  ${name.padEnd(14)} ${t.toFixed(2).padStart(9)} s ${(w === undefined ? "missed" : `${w.toFixed(2)} s`).padStart(11)} ${d === null ? "" : `${d >= 0 ? "+" : ""}${d.toFixed(2)} s`.padStart(10)}`);
  }
  console.log(`\n  ${n} of ${Object.keys(truth.times).length} cues found. Mean error ${(sum / Math.max(1, n)).toFixed(2)} s, worst ${worst.toFixed(2)} s.`);
  process.exit(got.missed.length || worst > 0.5 ? 1 : 0);
}

const only = opt("--only");
const todo = segs.filter((s) => !only || s.id === only).map((s) => ({ seg: s, clip: clipOf(s.id) }))
  .filter((x) => x.clip && (args.includes("--all") || only || !existsSync(join(CLIPS, `${x.seg.id}.words.json`))));
if (!todo.length) {
  console.log("Nothing to sync: no talking-head clip in public/clips/ is waiting for a transcript. (--all does them again.)");
} else {
  await ready();
  for (const { seg, clip } of todo) {
    const started = Date.now();
    const heard = await hear(clip.file);
    writeFileSync(join(CLIPS, `${seg.id}.words.json`), JSON.stringify(heard));
    const { missed } = matchCues(seg.cues, heard.words);
    console.log(`synced  ${clip.name}: ${heard.words.length} words in ${((Date.now() - started) / 1000).toFixed(0)} s, ${Object.keys(seg.cues).length - missed.length} of ${Object.keys(seg.cues).length} cues heard${missed.length ? ` (not heard: ${missed.join(", ")})` : ""}`);
  }
}
await scan();
