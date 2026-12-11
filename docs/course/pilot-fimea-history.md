# Pilot: Fimea shortage file history (ARC-89)

Date: 8 December 2026. Local files only. Nothing was written to the database and nothing was published. The live
database was read through a read-only session (`default_transaction_read_only = on`) to dump the tables the audit
used. Code: [`fimea_history/`](../../fimea_history/). Every number is **[R]** (recomputed here from the copies listed
in [`fimea_history/manifests/`](../../fimea_history/manifests/)) or **[C]** (copied, with the source named).

## The answer

- **The file history gives about twice as many real onset labels as the one-file rebuild, and about five times as many
  slip labels as the slip model has now.** Per 30 days, about 220 shortages appear in Fimea's file and about 220 leave
  it [R]. About 190 announced return dates move later by more than 14 days, on about 140 packs [R]. In 12 weeks that
  is 535 moves on 392 packs in 210 substance groups. The slip model trains on 106 slips in 53 substance groups [C,
  audit section 1].
- **The one-file backtest overstates the onset model, but not by much on AUC.** At the 22 Oct test cutoff, the run-17
  ranking scores AUC 0.755 against the labels rebuilt from the 3 Dec file and 0.699 against the labels from the real
  copies [R]. The rule of thumb drops less (0.661 to 0.640) [R], so the model's lead over the rule shrinks from 0.094 to
  0.059. The top-100 list is 6.8 times better than a random list against the one-file labels (13 against 1.9) and 4.7
  times against the real ones (15 against 3.2) [R]. The ranking still works, and the published "13 of 160" understates
  how many shortages there were (264, not 160).
- **Rebuilding both models on file history is worth it.** For the onset model, the history already allows an honest
  test. A clean split (four weekly training cutoffs, then a test cutoff 42 days after the last one, with its own 42-day
  outcome) needs copies up to **29 December 2026: three more weeks of daily copies.** The slip model can then be
  retrained with a six-week label ("does the end move later by more than 14 days within 42 days") at the same date. Its
  current label covers four to seven months, and that horizon needs copies until spring 2027.
- **The scoreboard reproduces the audit's five-day check exactly** from today's copy: 31 new shortages; Low 12 of
  6,170, Watch 9 of 1,255, High 10 of 819; AUC 0.77 (0.70 to 0.84) against 0.69 for the rule [R]. The copy from the
  night of 3 December, the only other copy made after the runs, points the other way: 16 new shortages, AUC 0.71 for
  the model and 0.77 for the rule [R]. Both are small samples.

## 1. Copies and columns

| | |
|---|---|
| Internet Archive captures (CDX, status 200) | 34: 18 Nov 2024 01:53 UTC, then 15 Sep to 7 Dec 2026, mostly at about 23:45 UTC [R] |
| Our own copy | 1: 8 Dec 2026, Last-Modified 7 Dec 23:20 UTC, 739 rows. Byte-identical (same SHA-256) to the 7 Dec 23:49 capture [R] |
| Distinct copies | 34 (2024: 1; continuous run from 14 Sep 2026: 33) [R] |
| Gap between copies since September | median 2 days, longest 13 days (22 Sep to 5 Oct) [R] |
| Rows per copy | 670 to 772 [R] |
| Columns | Identical in every copy: `VNR; Voimassa; SaatavuushairioAlkupaiva; SaatavuushairioLoppupaiva; Ilmoituspaiva; Muokkauspaiva; Yritys`. No empty end date and no repeated VNR in any copy [R] |
| "Not yet started" | `Voimassa = E`: 16 to 41 rows per copy [R] |

**Date of a copy.** Fimea rewrites the file once a night at about 23:20 UTC, and the captures land at about 23:45 UTC. A
copy's date (`as_of`) is the last day whose changes it holds: the UTC date of (capture time minus 23 h 30 min), or the UTC
date of Fimea's Last-Modified time when we know it. (The pilot used "minus three hours", which gives the same date for every
copy here but the wrong day for a morning capture; ARC-92 changed it.) The
database's 3 Dec snapshot (742 rows, notices up to 2 Dec [R]) was downloaded on 3 December before that night's update.
No archive capture holds it.

## 2. Shortages appearing and ending

From the 33 continuous copies (14 Sep to 7 Dec 2026, 84 days) [R]. A "stay" is one unbroken run of a pack in the file.
A pack that leaves and comes back has two stays (68 packs did).

| Week starting | Appeared | Ended | Copies that week |
|---|---|---|---|
| 21 Sep | 48 | 44 | 1 |
| 5 Oct | 108 | 134 | 3 (after a 13-day gap) |
| 12 Oct | 49 | 36 | 3 |
| 19 Oct | 46 | 51 | 5 |
| 26 Oct | 61 | 65 | 3 |
| 2 Nov | 67 | 33 | 5 |
| 9 Nov | 35 | 33 | 3 |
| 16 Nov | 77 | 77 | 3 |
| 23 Nov | 61 | 40 | 2 |
| 30 Nov | 46 | 69 | 3 |
| 7 Dec | 22 | 32 | 1 |
| **84 days** | **620** (221 per 30 days) | **614** (219 per 30 days) | 33 |

- All 614 ended stays are missing from today's file, so a backtest built from one file never sees them [R].
- **276 of them lasted less than 42 days** (start date to the first copy without them) [R]. 212 of these started and
  ended inside the history.
- Real duration of ended stays: quartiles 20, 49 and 119 days [R].
- Survivorship over two years: of 670 packs in the 18 Nov 2024 file, 103 are in today's file [R].

These counts are a floor. A shortage that started and ended between two copies (up to 13 days apart) is missed.

## 3. Slip labels

End-date changes between consecutive copies in which the pack is listed, 14 Sep to 7 Dec 2026 [R]:

| | Count |
|---|---|
| All end-date changes | 908 |
| Later by more than 14 days | **535 moves on 392 packs, 210 substance groups** |
| Later by 1 to 14 days | 196 |
| Earlier | 177 |
| Moves made after the announced end had already passed | 64 |
| Median move (more than 14 days) | 36 days |

| Month of the move | Moves > 14 d | Packs | Substance groups |
|---|---|---|---|
| September (from the 22nd) | 37 | 37 | 33 |
| October | 275 | 231 | 139 |
| November | 171 | 166 | 103 |
| December (to the 7th) | 52 | 52 | 33 |

Per stay (end date at first sight against end date at last sight, like `predict/`'s t0/t1 pair): 385 of 1,353 stays
slipped by more than 14 days (28%), on 384 packs in 210 substance groups [R]. The slip model has 106 slips in 53
substance groups (431 rows, one capture pair) [C, audit section 1].

Substance groups here are `pack_index` substance keys; `predict/` groups by Pharmaca Fennica brand. 28 moves are on
packs not in `pack_index` [R]. The October count is high partly because of the 13-day gap. The labels are not like for
like: these moves happen over days to weeks, while the slip model's label covers four to seven months.

## 4. Onset labels at weekly cutoffs

At each cutoff T, the one-file rebuild is `pipeline/forecast_onset.features()` on the 3 Dec database snapshot
(eligible packs, `label`). Its functions were imported; the script was not run. "Real" means the pack is not in the
last copy dated on or before T and starts a stay in a copy dated in (T, T+42] [R].

| Cutoff | One-file positives | Real, same eligible packs | Both | One-file only | Real only | Eligible but already listed at T | Window complete |
|---|---|---|---|---|---|---|---|
| 15 Sep | 86 | 209 | 74 | 12 | 135 | 305 | yes |
| 22 Sep | 94 | 212 | 78 | 16 | 134 | 294 | yes |
| 29 Sep | 114 | 248 | 96 | 18 | 152 | 294 | yes |
| 6 Oct | 122 | 254 | 114 | 8 | 140 | 234 | yes |
| 13 Oct | 139 | 255 | 125 | 14 | 130 | 220 | yes |
| 20 Oct | 153 | 261 | 140 | 13 | 121 | 215 | yes |
| 27 Oct | 147 | 261 | 138 | 9 | 123 | 179 | no |
| 3 Nov | 121 | 209 | 113 | 8 | 96 | 149 | no |
| 10 Nov | 102 | 166 | 96 | 6 | 70 | 135 | no |
| 17 Nov | 69 | 110 | 67 | 2 | 43 | 115 | no |
| 24 Nov | 36 | 75 | 36 | 0 | 39 | 85 | no |
| 1 Dec | 5 | 41 | 5 | 0 | 36 | 19 | no |

- Over the six complete windows: 118 one-file positives on average, 240 real ones (2.0 times), 104 in both [R].
- The one-file rebuild loses more the older the cutoff: at 15 Sep it finds 86 of 209 real ones, at 20 Oct 153 of 261.
- **"Eligible but already listed"**: packs the one-file rebuild treats as fine at T that were in Fimea's file at T. Their
  shortage ended before 3 Dec, so it is gone from the one file (305 at 15 Sep, 215 at 20 Oct).
- **"One-file only"**: at 22 Oct all 12 such packs were already listed in the real 22 Oct file. They had an earlier
  shortage that ended, and the one-file rebuild saw only their second one [R].

## 5. How much the one-file backtest flatters the model (cutoff 22 Oct 2026)

Test packs: the 8,341 packs the one-file rebuild calls eligible. 197 of them were in fact listed in the real 22 Oct file
[R]. Real labels: 264 packs appeared between 23 Oct and 3 Dec (270 stays). By start date: 12 before the cutoff, 215
inside the 42 days, 43 later. 102 were marked "not yet started" when first seen [R]. 148 packs are positive under both
labels.

The ranking was rebuilt in memory with run 17's configuration (learning rate 0.1, 7 leaves, no Keenable features, 10
fortnightly training cutoffs, 10 seeds averaged; 84,296 training rows, 479 positives) [R]. That is training, but it
reproduces the stored backtest exactly (0.755, 13) and was neither stored nor published.

| Ranking | Labels | Positives | AUC (95% range) | Top-100 hits | Random list |
|---|---|---|---|---|---|
| Run-17 configuration | (a) one-file | 160 | **0.755** (0.719 to 0.788) | 13 | 1.9 |
| Run-17 configuration | (b) real copies | 264 | **0.699** (0.668 to 0.734) | 15 | 3.2 |
| Run-17 configuration | (b) real, without the 197 already listed | 264 | 0.705 (0.674 to 0.738) | 16 | 3.2 |
| Rule of thumb | (a) one-file | 160 | 0.661 (0.619 to 0.701) | 3 | 1.9 |
| Rule of thumb | (b) real copies | 264 | 0.640 (0.608 to 0.672) | 6 | 3.2 |
| Rule of thumb | (b) real, without the 197 already listed | 264 | 0.642 (0.611 to 0.679) | 8 | 3.2 |

The one-file backtest overstates AUC by about 0.05 and the lift over a random list by about a third (6.8 to 4.7 times).
It understates the number of shortages by 40%. The model still beats the rule of thumb on real labels; the ranges
overlap a little.

## 6. Scoreboard

`python -m fimea_history.scoreboard` scores run 17 (onset) and run 18 (slip) against every copy captured after the
runs were trained (14:34 and 14:40 UTC on 3 Dec [C, `model_run.trained_at`]). The base file is the database's 3 Dec
snapshot. The metric definitions are in [`fimea_history/scoring.py`](../../fimea_history/scoring.py) and were committed
(a95e3c9) before the first run on a later copy.

| Copy (as_of) | New shortages | Low | Watch | High | AUC model (range) | AUC rule | Top 100: model / rule / random |
|---|---|---|---|---|---|---|---|
| 3 Dec, night | 16 | 8 of 6,170 | 5 of 1,255 | 3 of 819 | 0.712 (0.606 to 0.806) | 0.774 | 1 / 0 / 0.19 |
| 7 Dec, night (= our 8 Dec copy) | 31 | 12 of 6,170 | 9 of 1,255 | 10 of 819 | **0.770** (0.700 to 0.839) | 0.687 | 4 / 1 / 0.38 |

Counting every pack that appeared in either copy gives 37 new shortages by 7 Dec. Six appeared and left again within
four days [R].

| Copy | Still listed | Ended | End moved > 14 d later | AUC (range) | Mean p movers / others | Flagged ≥ 50%: moved |
|---|---|---|---|---|---|---|
| 3 Dec, night | 656 | 10 | 9 | 0.58 (0.42 to 0.73) | 0.261 / 0.239 | 0 of 53 |
| 7 Dec, night | 634 | 32 | 32 | **0.625** (0.519 to 0.725) | 0.303 / 0.239 | 5 of 53 |

The 7 Dec rows match the audit's five-day check [C, audit section 2]: 31 new shortages, the three levels, AUC 0.77,
top-100 4 against 1, and for slip 32 of 634, AUC 0.63, 5 of 53 flags [R, same numbers].

### 6a. Daily scoreboard and its log (ARC-92)

One command, `make fimea-scoreboard` (`python -m fimea_history.daily`):

1. It fetches today's file into `data/fi/fimea/daily/`, unless a copy for today is already stored.
2. For each copy captured after the runs that is not in the log yet, it reads the pinned inputs through a read-only
   session: the forecasts of runs 17 and 18 by id, and the snapshot dated 3 Dec (not the latest one).
3. It scores them with `fimea_history/scoring.py` unchanged, and appends one row per copy date to
   [`fimea_history/scoreboard_log.csv`](../../fimea_history/scoreboard_log.csv).

The rule of thumb needs pack_index as of 3 Dec. Every ingest rewrites pack_index, so the command reads it from the dump
made before the first daily ingest (`data/fi/dumps/onset-asof-2026-12-03-made-2026-12-08.pkl`).

A date already in the log is never scored again. Running twice on one day adds nothing, and a later snapshot or a later
model run in the database cannot change a row; both are tested. If the database rows for runs 17 and 18 change (kind,
training time), the command refuses. Each row stores the SHA-256 of `scoring.py`, so a changed definition would show.
Unattended use: exit 0 when there is nothing to do, exit 1 with one `fimea-scoreboard: ERROR ...` line when the download,
the database or the scoring fails. A database error prints only its type, because connection errors can name the host.

**The log today** (backfilled from the copies captured after the runs; recomputed, identical to section 6):

| Copy holds changes up to | Available on | Days since forecast | New shortages | Low | Watch | High | AUC model (range) | AUC rule | Slip: moved > 14 d of listed | Slip AUC |
|---|---|---|---|---|---|---|---|---|---|---|
| 3 Dec | 4 Dec | 1 | 16 | 8 of 6,170 | 5 of 1,255 | 3 of 819 | 0.712 (0.606 to 0.806) | **0.774** | 9 of 656 | 0.58 |
| 7 Dec | 8 Dec | 5 | 31 | 12 of 6,170 | 9 of 1,255 | 10 of 819 | **0.770** (0.700 to 0.839) | 0.687 | 32 of 634 | 0.625 |

No copy exists for 4 to 6 Dec: the Internet Archive has none, and our daily copies start on 8 Dec.

**How to read it.**

- **Each row counts everything since 3 Dec, not that day alone.** A row compares one copy with the 3 Dec base file. The
  same new shortage stays in every later row, so consecutive rows overlap almost entirely and are not independent tests.
  Read the newest row. `new_cumulative` also counts packs that appeared and left again between copies.
- **The counts are small.** 16 and 31 events. The model ranks below the rule on the first row and above it on the
  second; both ranges are wide. The rows report what happened, and the 3 Dec row stays in.
- **It scores runs 17 and 18 only.** Their forecasts were made on 3 Dec for six weeks (onset). From about 14 Jan 2027 the
  onset window has closed, and later rows no longer measure that forecast. A new published run needs its own pinned
  base file, its own `trained_at` and its own log.
- **Levels are fixed.** Low under 3.5%, Watch to 6%, High above, on run 17's stored chances. A pack's level never moves.

**One archive.** All copies live in `data/fi/fimea/` in the main checkout. `daily/` holds our copies, `wayback/` the
Internet Archive's, and worktrees read the same folder (`FIMEA_DATA` overrides). `pipeline/ingest_fimea.py` downloads
the same URL each morning into `data/fimea/<date>/Saatavuushairiot.txt`, next to the register XML. `fimea_history`
reads those files too and dates them by file time. A copy with the same date and bytes as a daily copy counts once:
today's ingest copy matched our 8 Dec copy byte for byte. The ingest folder is a working folder; `data/fi/fimea/daily/`
is the archive to back up. Each day has a manifest line there, and the ingest copy fills a day the daily task missed.

## 6b. Onset rebuild on file history: prepared, rule fixed first (ARC-92)

**The rule.** The pass rule was committed in `docs/DECISIONS.md` ("Onset rebuild on file history: pass rule") in
**686f102**. No code that scores these labels existed before it. The first scoring code is **78094aa**, and 5e6b99e only
adds a test. In short:

- **Labels (audit fix 6).** A pack is eligible at a weekly cutoff T when it is on the market and has no row, K or E, in
  the latest copy on or before T. It is positive when it enters the file within 42 days. The notification date is not
  used.
- **Features.** `forecast_onset.features()` unchanged, fed only from copies dated on or before T. A shortage's
  notification date becomes the first copy that showed it.
- **Register fields** (on the market, market start, substitution group, company) are the frozen 3 Dec pack_index for
  every cutoff. This is a stated limitation, and the same for all three rankings.
- **Rankings compared:**
  - **New:** run 17's configuration trained on the new labels.
  - **Current:** run 17's configuration trained on one-file labels from the 3 Dec snapshot.
  - **Rule of thumb.**
  All three are scored on the same eligible packs and the same real labels.
- **Test dates: 10 and 17 Nov 2026.** Training cutoffs are the weekly ones from 15 Sep whose 42-day window closes before
  the test date.
- **Metric:** ARC-90's headline (seeds 0 to 9 averaged, mean AUC, top-100 lift, bootstrap over substance clusters,
  1,000 replicates, seed 90), plus the mean AUC difference new minus current with the same draws.
- **Replace** when new minus current is at least +0.01 and the new model's range against the rule lies above 0.
- **Keep** when new minus current is −0.01 or less, or when the new model does not beat the rule and the current one does.
- **Undecided** otherwise: repeat once with six test dates (10 Nov to 15 Dec) when a copy dated 26 Jan 2027 exists.

**One command on 29 Dec.** `python -m fimea_history.onset_rebuild` prints the verdict and the numbers as JSON and writes
nothing. Today it refuses: "needs a copy dated 2026-12-29 or later; newest is 2026-12-07", exit 2. It also refuses if
the daily copies from 8 Dec have a gap of more than 3 days. A run on 29 Dec needs the 29 Dec copy, which the 07:00 task
fetches on 30 Dec (Fimea publishes it in the night).

**Smoke test, named in the rule before any run:** train cutoff 15 Sep, test cutoff 29 Sep 2026. Its labels end on
10 Nov, before any test label window opens. `--smoke` ran end to end and prints counts only: 8,126 test packs, 283
positives, new-model training rows 8,134 (225 positive), current-model training rows 84,239. Both score matrices are
10 seeds × 8,126 packs. No AUC or lift was computed for it. The comparison step (headline twice, paired difference,
verdict) is tested on synthetic scores.

**A slip rebuild (not done; ARC-24 is Benni's)** would need:

- a label from the same history, for example "the announced end moves more than 14 days later within 42 days" (535
  moves in 12 weeks, section 3);
- features as of each cutoff, with the alternatives rebuilt the same way for training and live use (audit, section 1);
- a time split with its own rule fixed first. That is possible at the same date as the onset test.

The current four-to-seven-month label needs copies until spring 2027.

## 7. Loading the copies into `shortage_snapshot` (not done; for a person to approve)

What a loader would insert, using `pipeline/ingest_fimea.py:load_shortages` row by row:

- **34 snapshots, 24,933 rows** in `shortage_snapshot` (`snapshot_date, vnr, active, start_date, end_date,
  notified_date, modified_date, company`). The same number of rows goes to `end_date_observation` (source
  `fimea_file`), and `shortage_change` gets one diff per snapshot against the one before it.
- **Use `snapshot_date = as_of + 1 day`**, the day the file could be downloaded in Helsinki. That is the convention of
  the existing 3 Dec snapshot (notices up to 2 Dec). Then no archive copy collides with 3 Dec: the night-of-3-Dec copy
  becomes 4 Dec. `load_shortages` deletes a date's rows before it inserts, so a collision would overwrite the snapshot
  the live runs were made from.
- **Load in date order, oldest first**, because the change diff compares with the latest earlier snapshot. Loading the
  copies after the 3 Dec snapshot would put all their diffs against the wrong neighbour. The 3 Dec snapshot's own
  changes then need to be recomputed against the 1 Dec copy.
- **Load the November 2024 copy without change rows**, or skip it. Its diff against the September 2026 copy would
  record 22 months of changes as one day's.

## Not met / not checked

- **Internet Archive terms: not read.** `archive.org/about/terms` returns only a page title without JavaScript, and the
  web reader could not open the archived copy either. Nothing is quoted. The backfill kept to one request at a time,
  2.5 seconds apart, with a plain client name, and needed no retries.
- Fimea asks services to tell it when they use its data. Not done (a person's step, as the README says).
- **The real labels are a floor.** A shortage that started and ended between two copies (up to 13 days apart in
  September and October) is missed.
- **Two problems remain in the onset model's features and are not measured here:** register fields (on the market,
  substitution group, company) are today's values, and features at T still use the notification date as the date a row
  became public.
- Substance groups for slip use `pack_index` substance keys, not `predict/`'s brand groups, so the "210 against 53"
  comparison is approximate.
- The 22 Oct ranking needed an in-memory refit (see section 5). No ranking was stored for that cutoff.
- The scoreboard runs from the read-only dumps (`onset_dump.py`, `slip_dump.py`). Re-dump them before later runs only
  while runs 17 and 18 are still the newest. A new published run needs its own base file and `trained_at`.
- Daily scheduling: since 8 Dec the Windows task `shortcast-fimea-copy` runs `fimea_history.fetch` at 07:00. Pointing it
  at `fimea_history.daily` is one `schtasks /Create /F` line in the README, for the coordinator to run after merge. No CI
  runs these tests.
- ARC-92: the onset rebuild has not been scored. It cannot be until a copy dated 29 Dec 2026 exists, and only the
  smoke window was run (counts only). Peak memory of `fimea_history.daily` was not measured.
- Peak memory was not measured for the two download steps.

## How to reproduce

From the worktree root, with the main checkout's virtual environment as `PY`, `PYTHONPATH=.`, and the main checkout's
`.env` path in `SHORTCAST_ENV`. Dumps go to a temporary folder `$TMP`.

```bash
D=docs/course/model_audit_fi
$PY -m fimea_history.fetch                       # today's copy -> data/fi/fimea/daily/, manifests/daily.csv
$PY -m fimea_history.wayback                     # 34 captures -> data/fi/fimea/wayback/, manifests/wayback.csv
$PY -m fimea_history.history                     # summary of the history table
$PY $D/onset_dump.py $D pipeline $TMP/onset.pkl  # read-only dump (pack_index, 3 Dec snapshot, signals, run 17)
$PY $D/slip_dump.py $D . $TMP/slip.pkl           # read-only dump (run 18)
$PY -m fimea_history.measure $TMP/onset.pkl      # sections 1-5 (add --no-train to skip the 22 Oct refit)
$PY -m fimea_history.scoreboard $TMP/onset.pkl $TMP/slip.pkl
$PY -m unittest discover -s fimea_history/tests -t .
$PY -m fimea_history.daily                       # ARC-92: one command; make fimea-scoreboard
$PY -m fimea_history.onset_rebuild               # ARC-92: refuses until a copy dated 29 Dec 2026; --smoke for the named smoke window
```

The manifests hold each copy's SHA-256, so the files can be checked before a rerun. `wayback.py` skips a capture that is
already on disk with the manifest's hash.

**Daily copy (the user's step).** Windows, from the main checkout:

```
schtasks /Create /SC DAILY /ST 07:00 /TN fimea-daily-copy /TR "cmd /c cd /d <repo> && .venv\Scripts\python -m fimea_history.fetch"
```

Linux: `0 7 * * * cd <repo> && .venv/bin/python -m fimea_history.fetch` in `crontab -e`. Fimea updates the file at
about 01:20 Helsinki time, so any time in the morning gets that night's version.

## Measured compute

One Windows laptop, Python 3.13.15, CPU only (no GPU), 28 logical cores. Peak memory is the process peak, including
library imports.

| Step | Wall time | CPU time | Peak memory |
|---|---|---|---|
| `fetch` (one 63 KB download; rerun, copy already held) | 0.6 s | – | not measured |
| `wayback` (CDX list and 34 downloads, at least 2.5 s apart) | 293 s | – | not measured |
| Read-only dumps (onset, slip) | 4 s, 5 s | – | not measured |
| `measure` sections 1 to 3 (history, slip labels) | 0.7 s | 0.7 s | 190 MB |
| `measure` section 4 (12 cutoffs of `forecast_onset.features`) | 39 s | 37 s | 205 MB |
| `measure` section 5 (22 Oct, 10-seed in-memory refit) | 31 s | 89 s | 290 MB |
| `scoreboard` (2 copies, 2,000 bootstraps each) | 19 s | 19 s | 187 MB |
| Unit tests (10) | 7 s | – | – |
| ARC-92: `daily`, first run (read-only session, rule features, 2 copies scored) | 35 s | – | not measured |
| ARC-92: `daily`, second run on the same day (nothing to do) | 0.9 s | – | not measured |
| ARC-92: `onset_rebuild --smoke` (2 × 10 seeds fitted, features at 12 cutoffs) | 30 s | 168 s | 352 MB |
| ARC-92: unit tests `fimea_history` (24) and `pipeline` (33) | 46 s, 52 s | – | – |
