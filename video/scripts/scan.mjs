// npm run scan: looks at public/clips/, works out how long every part is, when each graphic appears and when
// each subtitle shows, and writes src/timing.generated.json, which the composition reads.
//
// For each segment (src/script.ts, one spoken row of the plan):
//   - a filmed clip in public/clips/ wins; its length is the clip's, minus the silence at both ends;
//     word times come from <clip>.words.json when `npm run sync` has made it, otherwise the cues are placed
//     where the scratch voice says them, stretched to the clip's length (and scan says so);
//   - without a clip, the scratch voice stands in (made here when missing) and a placeholder is shown.
// A demo row also looks for its screen recording (public/clips/demo-N-….mp4), which is played over the row.
// The landing page's recordings (public/clips/landing-scroll|price|footer.mp4, with .marks.json) are listed too.
// timing.overrides.json has the last word on everything: trims, any cue, the pads, and `skip` (rows left out).
//   --strict   exit with an error above 5:00 (used by `npm run render`)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLIPS, FPS, OVERRIDES, PUBLIC, SCRATCH, TIMING, clipOf, clock, durationOf, loadScript, matchCues, readJson, speechSpan, tokens } from "./lib.mjs";
import { ensureScratch } from "./scratch-voice.mjs";

const WARN_AT = 295, FAIL_AT = 300;
const DEFAULTS = {
  "//": "Edit by hand; `npm run scan` reads it. Times are seconds. A segment's cues count from its trimmed start. `skip` lists segment ids to leave out (the plan's cut list).",
  pad: { lead: 0.1, tail: 0.15 },
  music: { volume: 0.12, ducked: 0.045 },
  skip: [],
  segments: { "example-segment-id": { trimStart: null, trimEnd: null, volume: 1, cues: { exampleCue: null } } },
};
const SUB_MAX = 78; // characters of one subtitle: two lines of about 39
const LANDING = ["scroll", "price", "footer"];

/** A spoken line cut into subtitles: sentence by sentence, and a long sentence at the comma nearest its middle. */
export function chunksOf(line, max = SUB_MAX) {
  const sentences = [];
  let start = 0, m;
  const end = /[.?!]+["”']?\s+/g;
  while ((m = end.exec(line))) { sentences.push([start, m.index + m[0].length]); start = m.index + m[0].length; }
  if (start < line.length) sentences.push([start, line.length]);
  const split = ([a, b]) => {
    if (line.slice(a, b).trim().length <= max) return [[a, b]];
    const mid = (a + b) / 2;
    let best = -1;
    for (const sep of [/[,;:]\s+/g, /\s+/g]) {
      const s = line.slice(a, b);
      let mm;
      while ((mm = sep.exec(s))) {
        const pos = a + mm.index + mm[0].length;
        if (pos - a < 14 || b - pos < 14) continue;
        if (best < 0 || Math.abs(pos - mid) < Math.abs(best - mid)) best = pos;
      }
      if (best >= 0) break;
    }
    return best < 0 ? [[a, b]] : [...split([a, best]), ...split([best, b])];
  };
  return sentences.flatMap(split).map(([a, b]) => ({ c: a, text: line.slice(a, b).trim() })).filter((x) => x.text);
}

const photoOf = (name) => {
  for (const ext of ["jpg", "jpeg", "png", "webp"]) if (existsSync(join(PUBLIC, "team", `${name.toLowerCase()}.${ext}`))) return `team/${name.toLowerCase()}.${ext}`;
  return null;
};

export async function scan({ strict = false, quiet = false } = {}) {
  const { PARTS, TEAM } = await loadScript();
  await ensureScratch({ quiet });
  if (!existsSync(OVERRIDES)) writeFileSync(OVERRIDES, JSON.stringify(DEFAULTS, null, 2) + "\n");
  const ov = { ...DEFAULTS, ...readJson(OVERRIDES, {}) };
  const pad = { ...DEFAULTS.pad, ...ov.pad };
  const skip = new Set(ov.skip ?? []);
  const f = (s) => Math.round(s * FPS);
  const notes = [];

  const parts = [];
  let at = 0;
  for (const part of PARTS) {
    const segs = [];
    let inPart = 0;
    for (const seg of part.segments) {
      if (skip.has(seg.id)) continue;
      const o = ov.segments?.[seg.id] ?? {};
      const scratch = readJson(join(SCRATCH, `${seg.id}.words.json`));
      const scratchLen = durationOf(join(SCRATCH, `${seg.id}.wav`));
      const clip = clipOf(seg.id);
      let source, src, length, trimStart = 0, words, exact = true;

      if (clip) {
        const dur = durationOf(clip.file);
        const synced = readJson(join(CLIPS, `${seg.id}.words.json`));
        // A speaker leaves silence at both ends. Whisper's last word runs on through the silence after it, so the
        // end of the speech is measured in the audio.
        const loud = speechSpan(clip.file, dur);
        const span = synced?.words?.length ? { from: Math.max(0, synced.words[0].t - 0.25), to: Math.min(loud.to, (synced.end ?? dur) + 0.35) } : loud;
        trimStart = o.trimStart ?? span.from;
        const trimEnd = o.trimEnd ?? span.to;
        length = trimEnd - trimStart;
        source = "clip";
        src = `clips/${clip.name}`;
        if (synced?.words?.length) words = synced.words.map((w) => ({ ...w, t: w.t - trimStart }));
        else {
          // No transcript yet: put the cues where the scratch voice says them, stretched to this clip.
          exact = false;
          const k = length / scratchLen;
          words = scratch.words.map((w) => ({ ...w, t: w.t * k }));
          notes.push(`${seg.id}: clip found but not synced, cues and subtitles are estimated. Run "npm run sync".`);
        }
      } else {
        source = "scratch";
        src = `scratch/${seg.id}.wav`;
        words = scratch.words;
        length = scratchLen;
      }
      // The scratch voice's words stretched to this segment: the fallback for anything the transcript did not find.
      const stretched = scratch.words.map((w) => ({ ...w, t: (w.t * length) / scratchLen }));
      const byOffset = source === "scratch" || !exact;

      const { times, missed } = matchCues(seg.cues, words);
      if (missed.length) {
        const fallback = matchCues(seg.cues, stretched);
        for (const name of missed) times[name] = fallback.times[name] ?? 0;
        notes.push(`${seg.id}: cue${missed.length > 1 ? "s" : ""} not heard (${missed.join(", ")}), estimated. Set ${missed.length > 1 ? "them" : "it"} in timing.overrides.json if the graphic is off.`);
      }
      for (const [name, t] of Object.entries(o.cues ?? {})) if (typeof t === "number") times[name] = t;

      const speech = f(pad.lead + length + pad.tail);
      // A row never runs shorter than `min`: the intro's animation and a demo row's screen recording need their time.
      const frames = Math.max(speech + f(seg.hold ?? 0), f(seg.min ?? (seg.demo ? seg.planned : 0)));

      // Subtitles: each from the moment its first word is said until the next one starts.
      const chunks = seg.lines.flatMap((line, i) => chunksOf(line).map((c) => ({ ...c, line: i })));
      const startOf = (c) => stretched.find((w) => w.line === c.line && w.c >= c.c)?.t ?? 0;
      let starts;
      if (byOffset) starts = chunks.map((c) => (words.find((w) => w.line === c.line && w.c >= c.c) ?? { t: startOf(c) }).t);
      else {
        const asCues = Object.fromEntries(chunks.map((c, i) => [`s${i}`, tokens([{ w: c.text, t: 0 }]).slice(0, 4).map((x) => x.x).join(" ")]));
        const heard = matchCues(asCues, words);
        starts = chunks.map((c, i) => heard.times[`s${i}`] ?? startOf(c));
        // Subtitles never run backwards: one the transcript put before its neighbour falls back to the estimate.
        for (let i = 1; i < starts.length; i++) if (starts[i] <= starts[i - 1]) starts[i] = Math.max(starts[i - 1] + 0.4, startOf(chunks[i]));
      }
      const subs = chunks.map((c, i) => [Math.max(0, f(pad.lead + starts[i]) - 2), i + 1 < chunks.length ? f(pad.lead + starts[i + 1]) - 2 : speech, c.text]);

      const rec = seg.demo ? clipOf(seg.demo.file) : null;
      segs.push({
        id: seg.id, who: seg.who, source, src, exact,
        from: inPart, frames, speech, audioFrom: f(pad.lead), trimStart: +trimStart.toFixed(3), seconds: +length.toFixed(2), volume: o.volume ?? 1,
        full: !!seg.full,
        cues: Object.fromEntries(Object.entries(times).map(([k, t]) => [k, Math.max(0, f(pad.lead + t))])),
        subs,
        ...(seg.demo ? { screen: rec ? { src: `clips/${rec.name}`, seconds: +durationOf(rec.file).toFixed(2) } : null } : {}),
      });
      inPart += frames;
    }
    if (!segs.length) continue;
    parts.push({ id: part.id, from: at, frames: inPart, segments: segs });
    at += inPart;
  }

  const total = at / FPS;
  const music = existsSync(join(PUBLIC, "music.mp3"));
  const photos = Object.fromEntries(TEAM.map((m) => [m.name, photoOf(m.name)]));
  // The landing page's own recordings (public/clips/landing-*.mp4) with the moments the recorder marked in them
  // (<name>.marks.json, seconds into the file): the scroll for part 2, the price section for row 06, the footer for row 24.
  const landing = Object.fromEntries(LANDING.map((key) => {
    const rec = clipOf(`landing-${key}`);
    return [key, rec ? { src: `clips/${rec.name}`, seconds: +durationOf(rec.file).toFixed(2), marks: readJson(join(CLIPS, `landing-${key}.marks.json`), {}) } : null];
  }));
  const timing = { fps: FPS, totalFrames: at, seconds: +total.toFixed(2), music, musicVolume: { ...DEFAULTS.music, ...ov.music }, photos, landing, parts };
  const next = JSON.stringify(timing, null, 1) + "\n";
  if (!existsSync(TIMING) || readFileSync(TIMING, "utf8") !== next) writeFileSync(TIMING, next);

  if (!quiet) {
    console.log("\n  part          from   length   planned  source");
    for (const p of parts) {
      const plan = PARTS.find((x) => x.id === p.id).segments.filter((s) => !skip.has(s.id)).reduce((a, s) => a + s.planned, 0);
      const src = p.segments.map((s) => (s.source === "clip" ? (s.exact ? "clip" : "clip*") : "scratch"));
      const summary = [...new Set(src)].map((s) => `${src.filter((x) => x === s).length > 1 ? `${src.filter((x) => x === s).length}× ` : ""}${s}`).join(", ");
      console.log(`  ${p.id.padEnd(11)} ${clock(p.from / FPS).padStart(6)} ${clock(p.frames / FPS).padStart(8)}  ${clock(plan).padStart(7)}  ${summary}`);
    }
    console.log(`  ${"total".padEnd(11)} ${"".padStart(6)} ${clock(total).padStart(8)}  (limit 5:00.0)   music: ${music ? "public/music.mp3" : "none"}`);
    if (process.argv.includes("--rows")) {
      console.log("\n  row                         length  planned");
      for (const p of parts) for (const s of p.segments) console.log(`  ${s.id.padEnd(27)} ${(s.frames / FPS).toFixed(1).padStart(6)}  ${String(PARTS.flatMap((x) => x.segments).find((x) => x.id === s.id).planned).padStart(7)}`);
    }
    if (skip.size) console.log(`\n  Left out (timing.overrides.json, skip): ${[...skip].join(", ")}`);
    const all = parts.flatMap((p) => p.segments);
    const placeholders = all.filter((s) => s.source === "scratch").map((s) => s.id);
    console.log(placeholders.length ? `\n  Still to film (${placeholders.length}): ${placeholders.join(", ")}` : "\n  All spoken clips are in.");
    const recordings = all.filter((s) => s.screen === null).map((s) => PARTS.flatMap((x) => x.segments).find((x) => x.id === s.id).demo.file);
    if (recordings.length) console.log(`  Screen recordings to make (${recordings.length}): ${recordings.join(", ")}`);
    const noLanding = LANDING.filter((k) => !landing[k]).map((k) => `landing-${k}.mp4`);
    if (noLanding.length) console.log(`  Landing page recordings to make (${noLanding.length}): ${noLanding.join(", ")}; until then the old scenes stand in`);
    const noPhoto = Object.entries(photos).filter(([, p]) => !p).map(([n]) => `team/${n.toLowerCase()}.jpg`);
    if (noPhoto.length) console.log(`  Photos for the intro, optional (${noPhoto.length}): ${noPhoto.join(", ")}`);
    for (const n of notes) console.log(`  note: ${n}`);
  }
  if (total > FAIL_AT) {
    const msg = `The video is ${clock(total)}, over the 5:00 limit by ${(total - FAIL_AT).toFixed(1)} s. Leave a row out (skip in timing.overrides.json), shorten a clip (trimStart/trimEnd) or re-record the longest row.`;
    if (strict) throw new Error(msg);
    console.warn(`\n  ERROR: ${msg}`);
  } else if (total > WARN_AT) {
    console.warn(`\n  WARNING: the video is ${clock(total)}, above 4:55. Only ${(FAIL_AT - total).toFixed(1)} s of room left.`);
  }
  return timing;
}

if (process.argv[1] && process.argv[1].endsWith("scan.mjs")) {
  try {
    await scan({ strict: process.argv.includes("--strict") });
  } catch (e) {
    console.error(`\n  ERROR: ${e.message}`);
    process.exit(1);
  }
}
