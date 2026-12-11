// Shared by the scripts in this folder: paths, the script's segments, ffprobe, and the fuzzy cue matcher.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PUBLIC = join(ROOT, "public");
export const CLIPS = join(PUBLIC, "clips");
export const SCRATCH = join(PUBLIC, "scratch");
export const TIMING = join(ROOT, "src", "timing.generated.json");
export const OVERRIDES = join(ROOT, "timing.overrides.json");
export const OUT = join(ROOT, "out");
export const FPS = 30;
export const VIDEO_EXT = ["mp4", "mov", "m4v", "webm", "mkv"];

/** Node strips the types of src/script.ts on import (Node 22.18+ or 23.6+). */
export const loadScript = () => import(new URL("../src/script.ts", import.meta.url).href);

export const segmentsOf = (parts) => parts.flatMap((p) => p.segments);
/** The scratch voice of a segment: the person's, at the segment's own speed when it has one. */
export const voiceOf = (seg, VOICES) => ({ name: VOICES[seg.who].name, rate: seg.rate ?? VOICES[seg.who].rate });
export const hashOf = (seg, voice) =>
  createHash("sha1").update(JSON.stringify([seg.lines, voice.name, voice.rate])).digest("hex").slice(0, 12);
export const readJson = (file, fallback = null) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")) : fallback);

/** The filmed file of a segment, whatever container the camera wrote. */
export function clipOf(id) {
  for (const ext of VIDEO_EXT) {
    for (const e of [ext, ext.toUpperCase()]) {
      const file = join(CLIPS, `${id}.${e}`);
      if (existsSync(file)) return { file, name: `${id}.${e}` };
    }
  }
  return null;
}

function tool(name) {
  const probe = spawnSync(name, ["-version"], { encoding: "utf8" });
  return probe.status === 0;
}
let ffprobeCmd = null;
/** ffprobe from the PATH, or the one that ships with Remotion. */
function ffprobe(args) {
  if (ffprobeCmd === null) ffprobeCmd = tool("ffprobe") ? "system" : "remotion";
  if (ffprobeCmd === "system") return execFileSync("ffprobe", args, { encoding: "utf8" });
  return execFileSync(process.execPath, [join(ROOT, "node_modules", "@remotion", "cli", "remotion-cli.js"), "ffprobe", ...args], { encoding: "utf8", cwd: ROOT });
}
export function ffmpeg(args, opts = {}) {
  const cmd = tool("ffmpeg") ? ["ffmpeg", args] : [process.execPath, [join(ROOT, "node_modules", "@remotion", "cli", "remotion-cli.js"), "ffmpeg", ...args]];
  return spawnSync(cmd[0], cmd[1], { encoding: "utf8", cwd: ROOT, maxBuffer: 64 * 1024 * 1024, ...opts });
}
export function durationOf(file) {
  const out = ffprobe(["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file]);
  const d = parseFloat(out.trim());
  if (!Number.isFinite(d)) throw new Error(`No duration for ${file}`);
  return d;
}
/** Where speech starts and ends in a clip: the silence the speaker leaves at both ends, measured, not assumed. */
export function speechSpan(file, duration) {
  const r = ffmpeg(["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "silencedetect=noise=-34dB:d=0.35", "-f", "null", "-"]);
  const starts = [...r.stderr.matchAll(/silence_start: ([\d.]+)/g)].map((m) => +m[1]);
  const ends = [...r.stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
  let from = 0, to = duration;
  if (starts.length && starts[0] < 0.15 && ends.length) from = Math.max(0, ends[0] - 0.25);
  const last = starts[starts.length - 1];
  if (last !== undefined && (ends.length < starts.length || ends[ends.length - 1] > duration - 0.15)) to = Math.min(duration, last + 0.4);
  if (to - from < 1) return { from: 0, to: duration };
  return { from, to };
}

// ---------- cue matching ----------
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function intWords(n) {
  if (n < 20) return [ONES[n]];
  if (n < 100) return [TENS[Math.floor(n / 10)], ...(n % 10 ? [ONES[n % 10]] : [])];
  if (n < 1000) return [ONES[Math.floor(n / 100)], "hundred", ...(n % 100 ? intWords(n % 100) : [])];
  if (n < 1e6) return [...intWords(Math.floor(n / 1000)), "thousand", ...(n % 1000 ? intWords(n % 1000) : [])];
  return [String(n)];
}
/** "12" → twelve, "0.71" → zero point seven one, "93%" → ninety three percent, "€49" → forty nine euros: a transcript writes numbers its own way. */
function numberWords(raw) {
  const m = raw.replace(/,(?=\d{3})/g, "").match(/^([€$])?(\d+)(?:\.(\d+))?(%)?$/);
  if (!m) return null;
  const out = intWords(parseInt(m[2], 10));
  if (m[3]) out.push("point", ...[...m[3]].map((d) => ONES[+d]));
  if (m[4]) out.push("percent");
  if (m[1] === "€") out.push("euros");
  return out;
}
/** Words → plain tokens, each keeping the time of the word it came from. */
export function tokens(words) {
  const out = [];
  for (const { w, t } of words) {
    for (const piece of String(w).toLowerCase().replace(/[’']/g, "").split(/[\s\-–—/]+/)) {
      const bare = piece.replace(/^[^\p{L}\p{N}€$]+|[^\p{L}\p{N}%]+$/gu, "");
      if (!bare) continue;
      const num = numberWords(bare);
      for (const x of num ?? [bare.replace(/[^\p{L}\p{N}]/gu, "")]) if (x) out.push({ x, t });
    }
  }
  return out;
}
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const sim = (a, b) => (a === b ? 1 : 1 - lev(a, b) / Math.max(a.length, b.length));

/**
 * When each cue phrase is said. Cues are searched in order, each from where the last was found, so a phrase
 * that occurs twice resolves to the right one. A phrase matches when its words are found in a row, give or take
 * a few letters (a transcript mishears names). Returns { times: {name: seconds}, missed: [names] }.
 */
export function matchCues(cues, words) {
  const toks = tokens(words);
  const times = {}, missed = [];
  let cursor = 0;
  for (const [name, spec] of Object.entries(cues)) {
    const atEnd = spec.endsWith("@end");
    const phrase = tokens([{ w: spec.replace(/@end$/, ""), t: 0 }]).map((p) => p.x);
    const find = (want) => {
      let best = -1, bestScore = 0;
      for (let i = cursor; i + want.length <= toks.length; i++) {
        let s = 0;
        for (let j = 0; j < want.length; j++) s += sim(want[j], toks[i + j].x);
        s /= want.length;
        if (s > bestScore) { best = i; bestScore = s; }
        if (s >= 0.85) break;
      }
      return { best, bestScore };
    };
    let { best, bestScore } = find(phrase);
    // A number can be written another way than it was said ("1500" for "fifteen hundred"). The words before it
    // still mark the start of the phrase, so the phrase is tried again without its last words.
    for (let keep = phrase.length - 1; !atEnd && (best < 0 || bestScore < 0.6) && keep >= 2; keep--) {
      const shorter = find(phrase.slice(0, keep));
      if (shorter.bestScore >= 0.9) ({ best, bestScore } = shorter);
    }
    if (best < 0 || bestScore < 0.6) { missed.push(name); continue; }
    const after = toks[best + phrase.length];
    times[name] = atEnd ? (after ? after.t : toks[best + phrase.length - 1].t + 0.35) : toks[best].t;
    cursor = best + 1;
  }
  return { times, missed };
}

export const clock = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
