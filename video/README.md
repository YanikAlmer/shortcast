# Shortcast course video

The 5-minute video for ETH Zürich, "Building Agentic AI Systems for Industry Transformation", made with [Remotion](https://www.remotion.dev/). 1920×1080, 30 fps, at most 5:00. Due 11 Dec 2026.

The script is the team's plan, [`docs/course/video-plan.md`](../docs/course/video-plan.md): the timeline, every spoken line and what the screen shows. [`SCRIPT.md`](SCRIPT.md) is the earlier script; its table of numbers with sources and its "what we must not say" list still apply. This folder turns the plan into a video.

Three things are filmed: one short clip per spoken row of the plan, five screen recordings for the demo, and three recordings of the landing page. Everything else is motion design in the landing page's look. Everyone appears through a speaker card in the bottom right corner; on five rows the speaker fills the frame for the first two seconds. Subtitles are burned in at the bottom. Until a clip exists, its place shows a placeholder and a computer voice reads the lines, so the video is watchable today.

## Finish the video

1. Film one clip per row and put them in `public/clips/`. Phone, landscape, face filling most of the frame, a quiet room. The lines are in the plan and in `src/script.ts`.

   | File | Who | Row of the plan |
   |---|---|---|
   | `01-adrien-intro.mp4` | Adrien | Part 0, "Hi, we're A-star in Paris …" |
   | `02-adrien-quiz.mp4` | Adrien | Part 1, the quiz question (fills the frame at the start) |
   | `03-yanik-reveal.mp4` | Yanik | Part 1, "We checked 431 …" |
   | `04-yanik-hours.mp4` | Yanik | Part 1, "Meanwhile …" |
   | `05-yannik-solution.mp4` | Yannik | Part 2 (fills the frame at the start) |
   | `06-yannik-value.mp4` | Yannik | Part 3, value and price |
   | `07-yannik-whyus.mp4` | Yannik | Part 3, why us |
   | `08-yannik-kpis.mp4` | Yannik | Part 3, three KPIs |
   | `09-yannik-market.mp4` | Yannik | Part 3, unit cost and market |
   | `10-benni-wall.mp4` | Benni | Part 3b, the feature wall |
   | `11-benni-ask.mp4` | Benni | Part 4, Ask (fills the frame at the start) |
   | `12-benni-slip.mp4` | Benni | Part 4, Forecast, Finland |
   | `13-benni-stockup.mp4` | Benni | Part 4, Forecast, Switzerland |
   | `14-benni-plan.mp4` | Benni | Part 4, Plan and Approve |
   | `15-benni-patient.mp4` | Benni | Part 4, Patient |
   | `16-adrien-models.mp4` | Adrien | Part 5a (fills the frame at the start) |
   | `17-adrien-components.mp4` | Adrien | Part 5b |
   | `18-yanik-opentslm.mp4` | Yanik | Part 5c (fills the frame at the start) |
   | `19-yanik-callback.mp4` | Yanik | Part 6, "So, back to June 29th …" |
   | `20-yannik-credit-scout.mp4` | Yannik | Part 6, credits: the Scout agent (voice only) |
   | `21-benni-credit-chronos.mp4` | Benni | Part 6, credits: Chronos-2 (voice only) |
   | `22-adrien-credit-resolver.mp4` | Adrien | Part 6, credits: the Resolver agent (voice only) |
   | `23-yanik-credit-opentslm.mp4` | Yanik | Part 6, credits: OpenTSLM (voice only) |
   | `24-yanik-last.mp4` | Yanik | Part 6, "Shortcast. A weather forecast for medicine shortages." |

   The five screen recordings, 1920×1080, without sound: `demo-1-ask.mp4`, `demo-2-slip.mp4`, `demo-3-stockup.mp4`, `demo-4-plan.mp4`, `demo-5-patient.mp4`. Each is played over the length of its spoken row (rows 11 to 15), faster or slower as needed, so record about as long as the row is planned (16 s for the first, 15 s for the others).

   The three recordings of the landing page, 1920×1080, without sound, each with a `.marks.json` beside it (moments in the file, in seconds, which `scan` reads):

   - `landing-scroll.mp4`: the hero, one throw of the glass pills (`grab`, `throw`), then one even scroll from the top to the Swiss section (`scroll` to `stop`). Part 2 plays it in pieces, so the sections pass while the line names them.
   - `landing-price.mp4`: the "What it costs" section, held still. It slides in over the business case on "We charge forty-nine", with a ring on the €49 plan.
   - `landing-footer.mp4`: the footer with the ice fisher, held for 24 s from the moment it comes into view (`visible`). The last shot picks the stretch that ends with the fish out of the water.

   They were recorded from the dev server with a headless Chrome at 1280×720 and a device scale of 1.5, with a drawn cursor. Until a file exists, Part 2 shows what to record, and the business case and the last shot keep their drawn graphics.

   `.mov`, `.m4v`, `.webm` and `.mkv` work too, with the same base name. Optional: a photo per person for the intro, `public/team/yanik.jpg`, `yannik.jpg`, `benni.jpg`, `adrien.jpg`.

2. Run:

   ```
   npm run sync
   npm run render
   ```

   `sync` listens to the clips and puts every graphic and subtitle on its words. `render` writes `out/shortcast-course-video.mp4`.

3. Watch it once. If a graphic comes early or late, or a clip starts too soon, change that one number in `timing.overrides.json` and render again.

A row lasts as long as its clip (a demo row at least its planned length). `render` warns above 4:55 and refuses above 5:00. The computer voice reads fast, at the plan's pace: 4:44 in all. Real voices will be slower, so expect to cut. The plan's cut list is built in: add row ids to `skip` in `timing.overrides.json`, in this order: `09-yannik-market` (7 s), two of the credit rows `20` to `23` (about 10 s), `11-benni-ask` (16 s). Or trim a clip (`trimStart`, `trimEnd`).

You can drop in clips one at a time. The others stay placeholders.

## Commands

Run them in `video/`. Node 22.18 or newer (the scripts import `src/script.ts` directly).

| Command | What it does |
|---|---|
| `npm install` | Installs the pinned packages. The first render or still also downloads Remotion's headless browser. |
| `npm run studio` | Opens Remotion Studio to scrub through the video. Runs `scan` first. |
| `npm run scan` | Looks at `public/clips/`, works out each part's length and every cue's time, writes `src/timing.generated.json` and prints the lengths and what is still a placeholder. |
| `npm run sync` | Runs a local Whisper (whisper.cpp) on the talking-head clips and writes `public/clips/<name>.words.json`, then scans. `-- --all` does every clip again, `-- --only 02-yanik-quiz` one, `-- --test` checks the method on the scratch voice (`--only <id>` picks the part, `--heard` prints what Whisper heard). |
| `npm run render` | Scans, checks the length, renders `out/shortcast-course-video.mp4`. `-- --from 0 --to 900` renders a range to `out/preview.mp4`. |
| `npm run stills` | One PNG per part in `out/stills/`. `-- --all` renders every beat into `out/stills/all/` (`--part demo` for one part), `-- --frames 120,400` chosen frames. |
| `node scripts/locked.mjs <scan\|typecheck\|stills\|render> [args]` | The same scripts behind a lock, for when several people or agents work here at once: each run waits for the one before. |
| `npm run voice` | Makes the scratch voice again (`-- --all` to force). `scan` does this by itself when a line changes. |
| `npm run typecheck` | TypeScript check. |

**One heavy process at a time.** This machine crashes under all-core load (ARC-115). The render uses three browser tabs, Whisper three threads, stills one tab. Don't run two of them at once, and no builds or test suites beside them.

## How the timing works

Nothing in the composition is timed in seconds. Each graphic is keyed to cue words in the spoken line.

- `src/script.ts` has the lines (from the plan) and, per clip, the cues: a name and a short phrase from the line, such as `twelve: "Twelve hours a week"`.
- `npm run scan` finds when each phrase is said. For the scratch voice the word times come from Windows' speech engine. For a filmed clip they come from Whisper (`npm run sync`), matched loosely so a misheard name still lands. A cue Whisper didn't hear is placed where the scratch voice says it, stretched to the clip, and scan tells you.
- A clip that hasn't been synced still works: its length is used, the silence at both ends is measured and cut, and the cues are estimated. Scan marks it `clip*`.
- A demo recording is used whole, played over the length of its spoken row.
- The subtitles come from the same lines: `scan` cuts each line into two-line pieces and times each on its first word.

### `timing.overrides.json`

The one file to edit by hand. Times are seconds; a clip's cues count from its trimmed start.

```json
{
  "pad": { "lead": 0.1, "tail": 0.15 },
  "music": { "volume": 0.12, "ducked": 0.045 },
  "skip": ["09-yannik-market"],
  "segments": {
    "02-yanik-quiz": { "trimStart": 1.8, "trimEnd": 12.2, "volume": 1.2, "cues": { "trust": 6.4 } }
  }
}
```

- `pad`: the breath before and after each clip.
- `skip`: rows left out of the video (the cut list).
- `segments.<clip>`: where the clip starts and ends, its volume, and any cue you want to move. The cue names are in `src/script.ts`.

## Placeholders

- **Spoken clips:** the speaker card shows the person's initial and the file to film; the subtitles show the line the scratch voice is reading.
- **Demo recordings:** the screen frame shows the file to record, about how long, and what to show.
- **Name labels:** nobody introduces themselves, so the card does it: the full name, and under it the part ("Yanik Almer" over "The problem"). It stays when the real clips go in.
- **Photos in the intro:** a card with the initial until `public/team/<name>.jpg` exists.
- **Scratch voice:** Windows' built-in speech (System.Speech, offline), one WAV per clip in `public/scratch/`. Three voices are installed on this machine, so Yanik and Benni share one. It only works on Windows.

## Music

Put a track at `public/music.mp3` and it plays quietly under the speech and a little louder at the very end (`music` in the overrides). No file, no music. None is included.

## Layout

```
SCRIPT.md                 the earlier script: numbers with sources, what we must not say
timing.overrides.json     the one file to edit by hand (made by the first scan)
public/art/               the landing page's painting, copied from web/public/art
public/clips/             the filmed clips and the screen recordings go here (gitignored)
public/scratch/           the scratch voice (generated, gitignored)
scripts/                  scan, sync, render, stills, scratch voice, the lock
src/script.ts             lines and cue words
src/Main.tsx              the composition: painting, one sequence per part, subtitles, music
src/scene/                the painting: the landing's sky shader, land, snow, polar dusk
src/ui/                   speaker card, subtitles, demo rail, the A* map, the quiz card, Pilvi, the block of ice, the landing recordings
src/parts/                one file per part: Intro, Problem, Solution, Business, Wall, Demo, Models, Components, Tslm, Ending
```

The design is ported from the web app, not imported: the sky shader (`web/components/scene/sky-shader.ts`, unchanged), the painting's layers, Pilvi, the logo mark, the ice block and the ice fisher, and the tokens and type of `web/app/globals.css`. The glass cards are the kit's CSS look (ultramarine tint `#0a1036`, frost, a bright rim), without its WebGL lens, to keep the render light.

Pilvi is the landing hero's liquid glass (`web/components/glass-pills.tsx`, its shader's optics unchanged): one WebGL 2 context per tab paints the painting again inside each capsule, or the frosted card under a Pilvi that stands on one (`src/scene/glass.ts`). Without WebGL 2 the drawn Pilvi stands in.

## Known limits

- The live sky needs WebGL, so renders use `--gl=angle` (set in `remotion.config.ts` and in the scripts). Without WebGL the sky falls back to a plain gradient in the same colours.
- The villagers and animals that walk through the landing's painting are not ported.
- Tested on the scratch voices (`npm run sync -- --test`), Whisper found every cue, on average within 0.1 s and at worst 0.3 s late. A real voice in a real room may do worse. The first run downloads whisper.cpp and the `base.en` model (about 150 MB) into `.whisper/`. Where a number must land exactly on its word, set the cue in `timing.overrides.json`.

## Credits

Remotion 4 (its licence is free for individuals and small teams; read it before a company uses this commercially), React, whisper.cpp through `@remotion/install-whisper-cpp`, Fontsource builds of Big Shoulders, IBM Plex Sans and IBM Plex Mono (SIL Open Font License), ffmpeg, Windows System.Speech for the scratch voice. The painting and Pilvi are Shortcast's own.
