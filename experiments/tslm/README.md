# OpenTSLM eval: cases and labels

The test set for the OpenTSLM experiment in `docs/course/opentslm-plan.md` (hackathon repo), task T1. Readers (Claude in T2, OpenTSLM in T4) answer "rising, flat or falling?" about weekly illness curves; T5 scores them. Nothing here touches the database or the app.

## Run

From the repo root, with the project venv (standard library only):

```
python -m experiments.tslm.fetch_idd      # BAG download to data/ch/idd/ (latest data version; --force refetches)
python -m experiments.tslm.cases          # data/tslm/cases.jsonl and caption_cases.jsonl, prints the class balance
python -m unittest experiments.tslm.test_cases
```

`cases` downloads the BAG files first if `data/ch/idd/` is empty; otherwise it uses what is there. Both commands together take about 3 seconds.

## Data

| | Finland | Switzerland |
|---|---|---|
| Source | THL weekly lab-confirmed cases, `pipeline/fixtures/thl_weekly.csv`, read with `surge_model.parse_thl` | BAG infectious-disease portal, `https://api.idd.bag.admin.ch/api/v1/export/<version>/<name>/csv`, no key. Data version `20261202` (in `data/ch/idd/version.txt`) |
| Series | flu, rsv, covid, rhino, mycoplasma; national | `flu` (INFLUENZA_oblig, cases) and `covid` (COVID19_oblig, cases): CH and 26 cantons. `flu_consult` (INFLUENZA_sentinella, extrapolated consultations): CH and six Sentinella regions. `rsv` (RESPVIRUSES_sentinella, lab detections in Sentinella samples): CH only |
| Span | 2018-W01 to 2026-W49 | flu and flu_consult 2013-W01, covid 2020-W09, rsv 2020-W40; all to 2026-W48 |

**Mycoplasma and Strep A.** Finland has a Mycoplasma series (in the fixture). Switzerland has neither: the portal's disease list (read from the dashboard code on 6 Dec 2026) has no Mycoplasma or Strep A page, `RESPVIRUSES_sentinella` only holds influenza, RSV and SARS-CoV-2, and ten guessed export names returned 404. Neither country has a Strep A series.

`fetch_idd.py` is shared with the Swiss illness port (early-warning plan, E3). `fetch_idd.load()` returns `{region: {pathogen: {monday: value or None}}}`; each region's dict has the shape `parse_thl` returns, so `surge_model` takes it unchanged. `fetch_idd.load_trend()` gives BAG's own trend label in the same shape.

Row filters, per export (each export has its own columns, so the plan's single filter did not fit the Sentinella files):

| Export | Kept rows |
|---|---|
| INFLUENZA_oblig | `valueCategory=cases`, `temporal_type=iso_week`, `agegroup=all`, `sex=all`, `type=all` |
| COVID19_oblig | the same without `type`, plus `testResult=positive` (its only value) |
| INFLUENZA_sentinella | `valueCategory=consultations`, `temporal_type=week`, `agegroup=all`, `sex=all` |
| RESPVIRUSES_sentinella | `valueCategory=detections`, `temporal_type=week`, `pathogen=respiratory_syncytial_virus`, `type=all`, `subtype=all`, `testResult=positive` |

All four: `georegion` in CH, the 26 cantons, or `region_1`…`region_6`. The `CHFL` rows (Switzerland plus Liechtenstein, with 10-year min/median/max bands) are dropped.

**Weeks.** Every week is keyed on the Monday of its ISO week. Sentinella weeks ran Saturday to Friday until 2024-W21 and are ISO weeks since 27 May 2024, so an old Sentinella week sits two days off its key. A week BAG does not list is absent, and `NA` is `None`: neither is ever read as zero.

## A case

One JSON object per line. T2, T4 and T5 start from this format.

| Field | Type | Meaning |
|---|---|---|
| `id` | str | `{country}-{region}-{pathogen}-{week_end}`, e.g. `CH-ZH-flu-2023-W02`, `FI-FI-rsv-2024-W45` |
| `country` | str | `FI` or `CH` |
| `region` | str | `FI`; or `CH`, a canton code, or `region_1`…`region_6` |
| `pathogen` | str | `flu`, `rsv`, `covid`, `rhino`, `mycoplasma` (FI); `flu`, `covid`, `flu_consult`, `rsv` (CH) |
| `week_end` | str | ISO week of the last value, `YYYY-Www` |
| `w16` | list[int] | the last 16 weekly values, oldest first, ending at `week_end` |
| `w64` | list[int] | the last 64 weekly values; `w16 == w64[-16:]` |
| `recent` | str | `rising`, `flat` or `falling` from `surge_model.growth()` |
| `window` | str | the same three, from the fitted change over `w16` |
| `window64` | str | the same, over `w64` (extra; for run 0's 64-point input) |
| `bag_trend` | str or null | BAG's label for that week, mapped `stagnant` → `flat`; null in Finland and where BAG gives none |
| `low_counts` | bool | the last two weeks sum to fewer than 50 |
| `stratum` | str | `cases.jsonl`: the cell it was drawn for, `rising` (FI) or `rising/low`, `rising/not_low` (CH; `low` = `low_counts`). `caption_cases.jsonl`: `onset`, `growth`, `peak`, `decline`, `off_season` or `noisy_small` |
| `growth` | float | the log ratio behind `recent` (extra) |
| `unit` | str | what the values count, e.g. `lab-confirmed cases` (extra) |
| `season` | str | `2022/23`, ISO week 27 to week 26 (extra) |

Values are whole numbers; `flu_consult` is rounded from BAG's extrapolated figure, and all labels are computed from the rounded values, so a case can be relabelled from its own fields.

## Labels

All from the numbers, threshold log 1.25 (`surge_model.ALERT`) for every direction label:

- `recent`: `growth(series, t)` = log((last two weeks + 5) / (the two before + 5)). Rising at or above log 1.25, falling at or below −log 1.25, else flat. What the product needs.
- `window`: least-squares slope of log(value + 5) against the week index over `w16`, times 15 (the fitted change from the first to the last week). What the `tsqa` checkpoints were trained to answer. `window64` is the same over `w64`, times 63.
- `bag_trend`: BAG's `trend` column. Published for flu cases, flu consultations and COVID cases, so COVID gets one too.
- `low_counts`: reported as its own group.

A case is eligible only when all 64 weeks of `w64` are known. Season 2020/21 is left out, as in `surge_model.py`.

## Samples (seed 20261206, data version 20261202)

`cases.jsonl`: 600 direction cases, 300 per country, 100 per `recent` class, in-season weeks (ISO 40 to 20) only. Switzerland is also balanced over `low_counts`: 50 cases per `recent` × `low_counts` cell, so 150 with and 150 without. Without that, 171 of 300 Swiss cases were low-count (most Swiss series are small cantons), and the Swiss headline would have measured noisy small-canton curves instead of something comparable with national Finland. Each country has its own random stream, so the Finnish 300 are the same cases as before the rebalance. The file is shuffled with the seed, so its first 50 lines are a random subset for the consistency runs.

| | rising | flat | falling | pool (eligible, in season) |
|---|---|---|---|---|
| FI, `recent` | 100 | 100 | 100 | 1,043 |
| FI, `window` | 156 | 40 | 104 | |
| FI, `window64` | 109 | 50 | 141 | |
| CH not low-count, `recent` | 50 | 50 | 50 | 6,820 |
| CH not low-count, `window` | 108 | 12 | 30 | |
| CH not low-count, `window64` | 52 | 32 | 66 | |
| CH low-count, `recent` | 50 | 50 | 50 | 10,960 |
| CH low-count, `window` | 49 | 49 | 52 | |
| CH low-count, `window64` | 38 | 52 | 60 | |
| CH, `bag_trend` (66 cases have one) | 28 | 2 | 36 | |

- By pathogen: FI flu 67, rhino 70, rsv 64, mycoplasma 51, covid 48. CH flu 159, covid 84, flu_consult 55, rsv 2.
- `low_counts`: FI 114 of 300 (not balanced, as drawn), CH 150 of 300 (balanced). Score that group apart, as the plan says.
- `recent` and `window` agree on 46% of FI and 50% of CH cases; `bag_trend` agrees with `recent` on 45 of 66.

`caption_cases.jsonl`: 60 caption cases, five per stratum and country, at most one per series and season. The strata come from each case's own windows, first match wins: `off_season` (ISO 21–39, at least four distinct values), `noisy_small` (low counts; a canton in CH, any series in FI), `peak` (the 16-week maximum 2–5 weeks before the end, at least 80% of the 64-week maximum, and the last week lower), `onset` (rising, last week under 30% of the 64-week maximum), `growth` (rising, otherwise), `decline` (falling, peak at least three weeks back).

## Prediction files (T2 and T4 write these)

In `data/tslm/`, one file per reader and input, named so `score.py` finds them:

| File | Rows |
|---|---|
| `pred_<reader>.jsonl` | one per direction case: `id`, `answer`, `raw`, `seconds`, `tokens` |
| `pred_<reader>__consistency.jsonl` | the same plus `run` (0–7), eight rows per case of the consistency subset (the first 50 lines of `cases.jsonl`) |
| `pred_<reader>__caption.jsonl` | one per caption case; `answer` is the caption text |

`<reader>` names the model and the input, e.g. `claude-haiku-5-5`, `opentslm-gemma-270m-sp-interp64`; it must not contain `__`. `answer` may be `a`/`b`/`c`, `(a)`…, or `constant`/`upward`/`downward` (also `flat`/`rising`/`falling`); when it is none of these, `score.py` takes the first `(a)`, `(b)` or `(c)` in `raw`. Anything else is a parse failure: it counts as wrong and is reported. `tokens` is a number or a dict of numbers (summed); `seconds` is wall time per call. A rerun may append rows: the last row per `id` wins.

## Scoring

```
python -m experiments.tslm.score            # every pred_*.jsonl in data/tslm/ -> data/tslm/results.json and the tables below
python -m experiments.tslm.captions_sheet   # data/tslm/captions.csv (blind) and captions_key.csv
python -m unittest experiments.tslm.test_score
python -m experiments.tslm.score --dir experiments/tslm/fixtures --out <somewhere>/results.json   # the made-up files
```

- **Direction:** macro-F1, accuracy and the confusion matrix (with an `unparsed` column) against `recent` and `window`, split by country, by country and pathogen, and by country and `low_counts`. Macro-F1 averages over the classes that occur as label or answer, so a file cut to part of the cases is not punished for a class its cases lack. A file that covers only part of the cases is scored on those, and its coverage (`3/12`, per country in `results.json`) is printed next to it.
- **Majority class:** the baseline row; against each label it always answers that label's most common class (ties: flat).
- **Consistency:** per case, the share of its runs that give its most common answer, averaged over cases; also the share of cases where all runs agree.
- **Captions, in code:** *direction right* takes the direction word that comes last in the caption (where captions describe the latest weeks) and compares it with `recent`; *no invented number* checks that every number written in the caption is a value in `w64` ("1,234" and "1 234" read as one number; a week number or a percentage counts as invented). Both are heuristics; the two graders check all four questions by hand on the sheet.
- **Cost:** seconds and tokens per case, from the prediction rows. Peak GPU memory comes from T3/T4's notes, not from these files.

On the made-up fixture files `score.py` prints:

```
| Reader | F1 recent FI | F1 recent CH | F1 window FI | F1 window CH | Cases | Parse failures | Consistency | s / case | Tokens / case |
|---|---|---|---|---|---|---|---|---|---|
| majority class | 0.17 | 0.17 | 0.27 | 0.17 | 12/12 | 0 | - | - | - |
| fake-a | 0.82 | 0.89 | 0.39 | 0.72 | 12/12 | 1 | 88% | 1.17 | 105 |
| fake-partial | 1.00 | - | 0.40 | - | 3/12 | 0 | - | 2.00 | - |
```

## Claude baseline (T2)

```
python -m experiments.tslm.readers.claude_text --model claude-haiku-5-5 --limit 20   # first 20, then without --limit
python -m experiments.tslm.readers.claude_text --model claude-haiku-5-5 --consistency
python -m experiments.tslm.readers.claude_text --model claude-haiku-5-5 --caption
python -m unittest experiments.tslm.test_claude_text                                  # fake caller, no calls
```

Runs on the Claude subscription, not an API key: one `claude -p` call per case (Claude Code print mode) with `--output-format json`, `--json-schema` (`answer` is one of `(a)`, `(b)`, `(c)`), `--system-prompt "You are an expert in time series analysis."`, `--tools ""`, `--strict-mcp-config`, `--no-session-persistence`, `--setting-sources ""`, stdin closed, in an empty temporary directory. `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed from the subprocess environment, so no call is billed to the API. The answer comes from `structured_output`, tokens from `usage`, seconds from `duration_ms`.

- Input: the 16 counts (`--input w64` for the 64), as `This is the time series of 16 weekly counts, oldest first: …`, then the TSQA question of section 4 word for word. Captions: the same series line, then the caption closing.
- At most 5 calls at once. A rate-limit or usage-limit error stops the run and is printed; nothing is retried. Three other errors also stop it. Rerunning continues where it stopped: a case (and run) with a row is never called again.
- **Sampling.** Print mode cannot set the temperature, so every call, including the eight consistency runs, uses the model's default sampling. The plan asked for sampled runs anyway; the direction runs are not greedy.
- **Tokens.** About 1,600 of the ~2,000 tokens per call are Claude Code's own fixed context, written to the cache on every call (no session is kept); the case itself is a few hundred. Token counts are therefore not comparable with an API call.

Full run (data version 20261202, 6 Dec 2026): 1,060 calls per model, no errors, no rate limit; the first 20 direction cases ran earlier, the rest in one go.

| Model | Mode | Calls | Seconds per call (mean / max) | Tokens per call | Wall time, 5 at once |
|---|---|---|---|---|---|
| `claude-haiku-5-5` | direction | 600 | 2.07 / 14.04 | 1,984 | 6.5 min |
| | consistency | 400 | 2.07 / 12.18 | 1,978 | 4.3 min |
| | caption | 60 | 8.31 / 15.23 | 2,731 | 1.9 min |
| `claude-opus-5-5` | direction | 600 | 3.76 / 13.46 | 1,888 | 10 min |
| | consistency | 400 | 4.07 / 12.04 | 1,928 | 7.0 min |
| | caption | 60 | 12.29 / 19.64 | 2,204 | 2.7 min |

## Run 0: OpenTSLM setup check (T3)

`python -m experiments.tslm.run0 --repo <checkpoint>` in the separate environment of [setup.md](setup.md). Part A asks a checkpoint 60 items of its own test set (the first 60 of OpenTSLM's `TSQADataset("test")`; three answer options, so guessing gives 33%). Part B gives it 20 Finnish flu curves, balanced over `recent`, each in three forms: 16 raw weeks (`w16`), the same 16 weeks stretched to 64 points (`w16x64`), and 64 raw weeks (`w64`).

Measured on 6 Dec 2026, RTX 4070 SUPER (12 GB), greedy decoding, library versions from OpenTSLM's own lock file:

| Checkpoint | Own test items right | Paper's TSQA accuracy | Unparsed, own items | Flu curves right vs `recent` (best input) | Peak GPU memory | Seconds per case |
|---|---|---|---|---|---|---|
| `gemma-3-270m-tsqa-sp` | 35 of 60 (58%) | 27% | 19 | 9 of 20 (`w16x64`, 6 unparsed) | 2.1 GB | 0.6 |
| `gemma-3-270m-tsqa-flamingo` | 23 of 60 (38%) | 78% | 0 | 7 of 20 (answers "constant" for all 20, in every form) | 4.5 GB | 0.9 |
| `gemma-3-1b-pt-tsqa-sp` | 4 of 60 (7%) | 89% | 56 (54 empty outputs) | 0 of 20 | 4.8 GB | 0.07 |
| `gemma-3-1b-pt-tsqa-flamingo` | not finished | 92% | — | — | filled the 12 GB card | stopped after about 20 minutes without finishing 120 answers |
| `llama-3.2-1b-tsqa-sp`, `-flamingo` | not run: no access to the base model yet | 98%, 94% | — | — | — | — |

Paper: Langer et al., arXiv 2510.02410v2, results table, TSQA accuracy.

**What this says.**

- **The setup is not validated.** Two of the three checkpoints that ran score far below their published accuracy on their own test items, and the third scores above it. The cause is not found. It is not the PyTorch version (2.9.1 and 2.11.0 give the same numbers) and not missing weights (the Flamingo checkpoint loads with no missing keys).
- **No Gemma checkpoint reads the flu curves.** The best result is 9 of 20, where always answering one class gives 7.
- **No input form can be chosen yet.** `w16x64` is the only form where the 270M soft-prompt model gave mostly parseable answers, which is too little to decide on.
- **So T4 should not start on the Gemma checkpoints.** The Llama 3.2 1B checkpoints are the ones the paper reports at 94–98% and the package's default; they are next once access is granted. The 1B Flamingo checkpoints need more than 12 GB.
- **Run time is not the constraint.** A checkpoint loads in 3–35 seconds and answers in under a second, so 600 cases take under 10 minutes on this card.

Plain `pip install opentslm` installs transformers 5.x, with which the same checkpoint drops from 58% to 5%; see [setup.md](setup.md).

## Run 0 on Llama: pass rule (written before any Llama run)

Committed on 6 Dec 2026 before the first Llama checkpoint was loaded, so the rule cannot follow the result.

**Paper's numbers** (Langer et al., arXiv 2510.02410v2, section 4.3, Table 2, TSQA test split, read from the HTML version on 6 Dec 2026):

| Checkpoint | Paper: TSQA accuracy | Paper: TSQA macro-F1 | Passes at (of 600 own test items) |
|---|---|---|---|
| `OpenTSLM/llama-3.2-1b-tsqa-sp` | 97.54% | 97.50 | 556 or more right (92.54%) |
| `OpenTSLM/llama-3.2-1b-tsqa-flamingo` | 94.00% | 94.08 | 534 or more right (89.00%) |

**Rule.** A checkpoint passes if its accuracy on the first 600 items of OpenTSLM's own `TSQADataset("test")` is no more than 5 points below the paper's accuracy. Greedy decoding, an unparsed answer counts as wrong, the environment of [setup.md](setup.md). A checkpoint that does not finish the 600 items within 30 minutes on the 12 GB card does not pass.

**Why this rule and not an interval on 60 items.** The first proposal was: pass if the paper's accuracy lies inside the 95% interval of our accuracy on the 60 items used for Gemma. Three reasons against it:

- It is two-sided. A checkpoint that beats the paper would fail, and beating the paper is not a broken setup.
- On 60 items the interval is 8 to 12 points wide on each side in the middle of the range, so a checkpoint 10 points under the paper could pass.
- 600 items take a few minutes per checkpoint and bring the sampling error down to about 2 points, so a fixed 5-point allowance is well outside chance. The paper used the whole test split; the first 600 items are a sample of that same split.

The 60-item result and its 95% interval (Wilson) are still reported next to Gemma's, for comparison only.

**Fixed for runs 1 to 3 as well.** Only checkpoints that pass are run. Each is run on all three input forms (`w16`, `w16x64`, `w64`) on all 600 cases, so no form is picked after seeing results. Reader names: `opentslm-llama-1b-<sp|flamingo>-<w16|interp64|w64>`. Captions come from the `m4` checkpoint of the same base model and architecture.

## Run 0 on Llama: result

Measured on 6 Dec 2026 after the rule above was committed (`08d1608`). RTX 4070 SUPER (12 GB), greedy decoding, the environment of [setup.md](setup.md). `python -m experiments.tslm.run0 --repo <checkpoint>` now asks 600 own items (the first 60 are the ones the Gemma checkpoints got) and stops part A after 30 minutes.

| Checkpoint | First 60 own items (95% interval) | First 600 own items (95% interval) | Needed | Paper | Result | Peak GPU memory | Seconds per item | Load |
|---|---|---|---|---|---|---|---|---|
| `llama-3.2-1b-tsqa-sp` | 59 of 60, 98.3% (91.1–99.7%) | 579 of 600, 96.5% (94.7–97.7%) | 556 | 97.54% | **passes** | 2.4 GB | 0.08 | 27 s |
| `llama-3.2-1b-tsqa-flamingo` | 22 of 60, 36.7% (25.6–49.3%) | 246 of 600, 41.0% (37.1–45.0%) | 534 | 94.00% | **does not pass** | 7.0 GB | 0.70 | 275 s |

The "Paper" column is from the paper; everything else is measured here. No answer was unparsed. By task, the soft-prompt checkpoint got Outliers 147/147, Seasonality 132/143, Trend 135/138, Volatility 165/172.

- **The setup is valid for the Llama soft-prompt checkpoint.** The same code and library versions that gave 7–58% on the Gemma soft-prompt checkpoints give the paper's number here. So the Gemma soft-prompt results of run 0 are a property of those checkpoints in this setup, not of the install as a whole.
- **Flamingo does not work in this setup, on either base model.** Llama 1B Flamingo scores 41% and Gemma 270M Flamingo scored 38%, both near guessing (33%), while the paper reports 94% and 78%. The checkpoint loads with no missing weights (288 unexpected keys, the `old_decoder_blocks` copies). The released package cannot load a Flamingo checkpoint at all without the two workarounds of [setup.md](setup.md) (upstream pull request 47), so its Flamingo path is the first suspect. Not diagnosed further: the rule only asks for a diagnosis when no checkpoint passes.
- **Memory.** The 13.9 GB Llama Flamingo checkpoint now loads on the 12 GB card, because the loader stages it in system memory first (`opentslm_common.py`); before, the 9.5 GB Gemma 1B Flamingo checkpoint filled the card. It was not rerun: Flamingo fails on both base models that did run.
- **Gemma access.** No Gemma model was blocked before: `google/gemma-3-270m` and `google/gemma-3-1b-pt` were both reachable for run 0, and the Gemma 1B Flamingo run failed for GPU memory, not access. Access to the Google models changes nothing; access to `meta-llama/Llama-3.2-1B` is what was missing.

On the 20 Finnish flu curves of run 0 the soft-prompt checkpoint got 7, 6 and 4 of 20 against `recent` (`w16`, `w16x64`, `w64`) and 2, 6 and 12 of 20 against `window`; with 16 raw weeks it answered "constant" 20 times.

## OpenTSLM on the illness curves (T4)

```
python -m experiments.tslm.readers.opentslm_reader --repo OpenTSLM/llama-3.2-1b-tsqa-sp                # direction, 600 cases x 3 forms
python -m experiments.tslm.readers.opentslm_reader --repo OpenTSLM/llama-3.2-1b-tsqa-sp --consistency  # 50 cases x 8 sampled runs x 3 forms
python -m experiments.tslm.readers.opentslm_reader --repo OpenTSLM/llama-3.2-1b-m4-sp --caption        # 60 captions x 3 forms
```

In the environment of [setup.md](setup.md); from a worktree add `--data <main checkout>/data/tslm`. Only `llama-3.2-1b-tsqa-sp` passed run 0, so it is the only direction reader; captions come from `llama-3.2-1b-m4-sp`, as fixed. Direction and captions are greedy. The consistency runs sample with the base model's own settings (temperature 0.6, top-p 0.9), seeded with the run number. Measured on 6 Dec 2026, data version 20261202, RTX 4070 SUPER, peak GPU memory 2.4 GB in every run.

**Direction** (macro-F1, 300 cases per country, from `score.py`; the Claude and majority rows are T2's and T5's, copied for comparison):

| Reader | F1 recent FI | F1 recent CH | F1 window FI | F1 window CH | Parse failures | Consistency (all 8 agree) | s / case | 600 cases take |
|---|---|---|---|---|---|---|---|---|
| majority class | 0.17 | 0.17 | 0.23 | 0.23 | 0 | - | - | - |
| claude-haiku-5-5-w16 | 0.51 | 0.56 | 0.79 | 0.79 | 0 | 96% | 2.07 | |
| claude-opus-5-5-w16 | 0.46 | 0.47 | 0.86 | 0.87 | 0 | 97% | 3.76 | |
| opentslm-llama-1b-sp-w16 | 0.17 | 0.17 | 0.08 | 0.11 | 0 | 75% (0%), 84 of 400 unparsed | 0.22 | 130 s |
| opentslm-llama-1b-sp-interp64 | 0.26 | 0.28 | 0.42 | 0.31 | 0 | 98% (90%) | 0.08 | 46 s |
| opentslm-llama-1b-sp-w64 | 0.34 | 0.34 | 0.26 | 0.29 | 2 | 93% (78%) | 0.07 | 44 s |
| *opentslm-llama-1b-sp-w16x128* | 0.29 | 0.32 | 0.56 | 0.38 | 0 | not run | 0.07 | 44 s |
| *opentslm-llama-1b-sp-w64x128* | 0.34 | 0.30 | 0.29 | 0.28 | 0 | not run | 0.08 | 47 s |

The two rows in italics are **not in the plan**. They were added after the three fixed forms had been scored, because a probe showed that the checkpoint reads a straight line correctly at 128 points and not at 64 (below). They stretch the 16 or the 64 weeks to 128 points. Read them as a look at what is possible, not as a result.

A 64-week input is fairer to score against the 64-week label, which `score.py` does not print. Against `window64`: `w64` F1 0.46 (FI) and 0.35 (CH); `w64x128` 0.49 and 0.40; the majority class 0.21 and 0.20.

What the model answers (label → rising / flat / falling answers, both countries together):

| Reader, label | rising cases | flat cases | falling cases |
|---|---|---|---|
| `w16`, `window` | 0 / 313 / 0 | 0 / 101 / 0 | 0 / 186 / 0 |
| `interp64`, `window` | 35 / 9 / 269 | 10 / 26 / 65 | 2 / 4 / 180 |
| `w64`, `window64` | 62 / 19 / 118 | 49 / 34 / 49 | 59 / 37 / 171 |
| `w16x128`, `window` | 103 / 3 / 207 | 11 / 21 / 69 | 0 / 1 / 185 |
| claude-opus-5-5, `window` | 263 / 49 / 1 | 3 / 98 / 0 | 0 / 18 / 168 |

**Captions** (60 per form, `llama-3.2-1b-m4-sp`, up to 300 new tokens; seconds per caption 0.3 for `w16`, 2.3–2.6 for the others):

| Form | What came out | Direction right, in code | No invented number, in code |
|---|---|---|---|
| `w16` | 56 of 60 empty, 4 prose | 0% | 98% (an empty caption invents nothing) |
| `interp64` | 60 of 60 start with `def ` and are code-like text, not captions | 27% | 32% |
| `w64` | the same, 60 of 60 | 23% | 38% |
| *`w16x128`* (not in the plan) | 60 of 60 fluent captions | 63% | 2% |
| *`w64x128`* (not in the plan) | 60 of 60 fluent captions | 30% | 2% |

The fluent captions invent their numbers and their time axis. For the Finnish rhinovirus case with weekly counts between 0 and 20 the `w16x128` caption says "peaking around the 10th time unit at approximately 12,000 units … a notable dip around the 60th time unit". The model sees only the normalised curve and the mean and standard deviation in the prompt, and it counts stretched points, not weeks.

**Why the scores are low: three probes** (soft-prompt checkpoint, greedy; all measured on 6 Dec 2026):

1. **The input is built as in training.** Rebuilding the checkpoint's own test items from their raw values with `opentslm_common.sample` gives the same prompt and values as OpenTSLM's dataset class, and the same answer on 25 of 25 TSQA trend items; the same holds for the caption checkpoint on M4 items. The only difference found, "mean -0.0000" where the dataset prints "mean 0.0000", does not change an answer.
2. **Length.** TSQA series have 64, 128, 256 or 512 points; the four M4 test items looked at have 74 to 256. With 16 points the direction checkpoint answers "constant" to everything, also to a clean straight line up or down. The caption checkpoint fails on its own test series when they are cut to their last 64 points (code-like text) or 16 points (empty), and works at 128.
3. **Shape and noise.** A straight line that rises by 3 over the series, plus noise, 12 draws per noise level. At 64 points it is read as "falling" 12 of 12 times with noise of standard deviation 0 or 0.3, as "rising" 6 of 12 times at 0.6, and 9 of 12 times at 0.9, which is the noise level of TSQA's own trend items (correlation with time 0.71; TSQA's is 0.69). At 128 points the same lines are read as "rising" 12 of 12 times at all four noise levels. An exponential rise, a flat series with a late rise and a single wave are all read as "falling" at 64 and at 128 points. TSQA's trend items are noisy straight lines (correlation with time ±0.69); an illness wave is a smooth curve that is flat and then rises fast. Stretching 16 weeks to 64 points makes the series smoother still, which is why `interp64` answers "falling" 514 of 600 times. Giving the series z-scored first, as TSQA's raw data are, changes nothing (first 150 cases: F1 against `window` 0.35 for `interp64`, 0.28 for `w64`).

**What this says.**

- **Gate 1 is not met** (thresholds: plan, section 2). Direction: the best planned form reaches macro-F1 0.42 (FI) and 0.31 (CH) against `window`, where the gate asks for 0.80 and Claude has 0.79–0.87; against `recent` it reaches 0.34, where Claude has 0.46–0.56. The best form that was not planned reaches 0.56 and 0.38. Captions: none of the 180 captions of the planned forms is usable, and the fluent ones of the unplanned forms invent their numbers. The two graders' sheet is not needed to decide this.
- **The checkpoint is valid and still does not transfer.** It reproduces the paper on its own test set (96.5%) and cannot tell a clean rising line from a falling one at 64 points. What it learned is tied to the lengths and the noisy-line shapes of TSQA, not to trend in general.
- **Cost is not the issue.** 0.07 s per case and 2.4 GB on a 12 GB card, against 2–4 s per call for Claude.
- **What is left to try is run 4 (fine-tuning on our own curves), and its case is weaker now.** The off-the-shelf checkpoints give no sign that the time-series encoder helps on 16 weekly points, and a fine-tune would have to beat a Claude prompt that already reaches 0.79–0.87 with no training. The Flamingo path would have to be fixed first if Flamingo is wanted.

## Run 4: fine-tuning

Design, pass rule and results are in [run4.md](run4.md).

OpenTSLM on the wastewater cases (off the shelf and fine-tuned): [ww_opentslm.md](ww_opentslm.md).

## Results

From `python -m experiments.tslm.score` on 6 Dec 2026. This section has the Claude rows; the OpenTSLM rows (T4) are in the T4 section above. Every file covers all its cases.

**Direction** (macro-F1; 300 cases per country; consistency = mean share of the eight runs that give a case's most common answer, on the first 50 cases):

| Reader | F1 recent FI | F1 recent CH | F1 window FI | F1 window CH | Cases | Parse failures | Consistency | s / case |
|---|---|---|---|---|---|---|---|---|
| majority class | 0.17 | 0.17 | 0.23 | 0.23 | 600/600 | 0 | - | - |
| claude-haiku-5-5-w16 | 0.51 | 0.56 | 0.79 | 0.79 | 600/600 | 0 | 96% (all 8 agree on 82%) | 2.07 |
| claude-opus-5-5-w16 | 0.46 | 0.47 | 0.86 | 0.87 | 600/600 | 0 | 97% (all 8 agree on 88%) | 3.76 |

**By low_counts** (macro-F1):

| Reader | Label | FI not low | FI low | CH not low | CH low |
|---|---|---|---|---|---|
| claude-haiku-5-5-w16 | `recent` | 0.50 | 0.47 | 0.50 | 0.59 |
| | `window` | 0.84 | 0.68 | 0.65 | 0.85 |
| claude-opus-5-5-w16 | `recent` | 0.45 | 0.43 | 0.38 | 0.55 |
| | `window` | 0.90 | 0.80 | 0.78 | 0.89 |

Group sizes: FI 186 not low, 114 low; CH 150 and 150.

**Captions, checked in code** (60 per model):

| Reader | Direction right | No invented number |
|---|---|---|
| claude-haiku-5-5-w16 | 60% | 0% |
| claude-opus-5-5-w16 | 73% | 0% |

What the Claude numbers say:

- Claude answers the question it is asked. The TSQA question asks about the trend of the whole series, and Claude's answers match `window` (the fitted change over the 16 weeks, F1 0.79–0.87) far better than `recent` (the last two weeks against the two before, F1 0.46–0.56). Opus is better than Haiku against `window` and worse against `recent`. The product needs `recent`; the question does not ask for it, so a reader scored only against `recent` is being scored on a question it was not given.
- `flat` on `recent` is the hardest class: of its 200 cases, Opus calls 87 rising and 49 falling, Haiku 75 and 51.
- Against `window`, Claude almost never says the opposite direction (Opus: 1 of 313 rising cases called falling, none the other way); its errors are "flat" for a mild trend.
- Low counts do not hurt Claude in Switzerland: the balanced low-count half scores higher than the not-low half on both labels.
- The code checks on captions are too strict for Claude's style. Claude writes long captions that name week numbers ("weeks 1–6"), the window length (16), averages and percentages; each counts as a number not in the data (25–29 per caption on average), so no caption passes. The direction check reads the last direction word, which in a long caption is often not the final weeks. The two graders' sheet (`captions_sheet.py`) is the real measure here; a looser number check (only numbers presented as counts) would need a decision first.

> **Gate 1: not met (6 Dec 2026).** OpenTSLM's best planned form reaches a direction macro-F1 of 0.42 (FI) and 0.31 (CH) against `window`, far from the 0.80 the gate asks for and from Claude's 0.79–0.87. None of its 180 captions in the planned forms is usable, so the 80% caption threshold is not met either (thresholds: plan, section 2; numbers: T4 section above).

## Wastewater cases (ARC-58)

Two questions: does wastewater improve the two-week illness forecast over cases alone (product), and is there a case file on which a time-series model such as OpenTSLM has a fair chance (course)? This section builds that file and runs the code and Claude baselines; the OpenTSLM runs on it are ARC-59.

```
python -m experiments.tslm.fetch_ww                   # BAG wastewater export, pinned to data/ch/idd/version.txt
python -m experiments.tslm.ww_cases                   # data/tslm/ww/{cases,trend_cases,test_all,train_cases}.jsonl (10 s)
python -m experiments.tslm.ww_baselines               # code baselines and question 1 -> baselines.json, baselines_preds.jsonl (11 s)
python -m experiments.tslm.readers.claude_ww --model claude-haiku-5-5 --label cases_2w --input both   # see the module for all runs
python -m experiments.tslm.ww_score                   # every reader on the two test files -> ww_results.json
python -m experiments.tslm.fetch_ww --vintages 20251015 20251203 20260114 20260304 20261021 20261125
python -m experiments.tslm.ww_vintages                # reporting delay and revisions
python -m unittest experiments.tslm.test_ww
```

`ww_baselines` and the readers read the case files from `data/tslm/ww/`; from a worktree, link `data/ch/idd` and `data/tslm` to the main checkout's folders.

### Data

| | |
|---|---|
| Source | BAG infectious-disease portal, `https://api.idd.bag.admin.ch/api/v1/export/<version>/RESPVIRUSES_wastewater/csv`, no key. Data version `20261202`, the same release as the case exports (`ww_cases` stops if they differ). Analyses by Eawag (Switzerland) and an independent lab (Liechtenstein) |
| Terms | The portal's data page: the data "are publicly accessible and may be used with proper source attribution" (legal basis Epidemics Act Art. 9 and the federal Open Government Data strategy). The portal links the general admin.ch terms, whose copyright clause asks for consent to reproduce website content; the data page's own statement covers the data. Nothing forbids automated download (the portal offers an API and a Swagger page for it). We download weekly releases, keep them in the gitignored `data/`, and publish only derived numbers. Credit: "Source: Federal Office of Public Health FOPH, idd.bag.admin.ch; wastewater analyses by Eawag" |
| Plants | 11 treatment plants: Aire (GE), Altenrhein (SG), Basel (BS), Buholz (LU), Chur (GR), Laupen (BE), Lausanne (VD), Neuchâtel (NE), Lugano (TI), Werdhölzli (ZH), Liechtenstein. Liechtenstein has no case series in `fetch_idd` and is left out, so 10 plants in 10 cantons |
| Viruses | influenza A, influenza B, RSV, SARS-CoV-2; one row per plant, virus and day, 7 Feb 2022 to 30 Nov 2026 (77,352 rows) |
| Sampling | About four samples a week per plant since 2023 (Basel, Buholz, Lausanne, Neuchâtel from July 2023; flu and RSV at most plants from November 2022). Days without a sample have `value` NA |
| Below the limit of quantification | 86–98% of the flu and RSV samples and 6–27% of the SARS-CoV-2 samples are flagged `belowLoq` (Liechtenstein's lab flags none); BAG still reports a value (often 0) |
| Method changes | A new lab method at 10 plants on 3 Aug 2026, at Buholz also on 18 Feb 2025 (`methodDateFrom/To`) |
| Not used | `valueMean7d` is a centred 7-day mean (days t−3 to t+3; it matched our recomputation on every row checked), so it looks three days ahead. The last ten days of the release have no `valueMean7d` for that reason |

### A case

One plant, one virus, one ISO week t; t_end is the Sunday of week t. One JSON object per line, in `data/tslm/ww/`.

| Field | Meaning |
|---|---|
| `id` | `CH-{plant}-{virus}-{week}`, e.g. `CH-werdhoelzli-flu_a-2025-W45` |
| `region`, `plant`, `virus` | canton code, plant name, `flu_a` / `flu_b` / `covid` / `rsv` |
| `pathogen`, `cases_region` | the case series the label comes from: `flu` or `covid` in the plant's canton; `rsv` in `CH` |
| `week_end`, `day_end` | ISO week t and its Sunday t_end |
| `ww128` | 128 daily values ending t_end, oldest first: for each day, the mean of the samples dated in the 7 days up to and including that day. A day with no sample in its 7 days carries the previous mean forward. Billions of gene copies per day per 100,000 inhabitants, one decimal |
| `ww128_samples` | the raw sample values on the same 128 days, null on days without a sample |
| `n_samples`, `loq_share` | samples in the window, and the share of them below the limit of quantification (their reported value is kept) |
| `method_change`, `method_change_recent` | the latest lab-method start inside the window (not corrected; a level step can sit in the series), and whether one falls in the last 35 days |
| `w16` | the last 16 weekly counts of the case series, ending week t |
| `low_counts` | the last two weeks of `w16` sum to fewer than 50 |
| `ww_trend_now`, `bag_trend_raw` | label 1 and BAG's raw value |
| `cases_2w`, `cases_2w_log_ratio` | label 2 and the log ratio behind it |
| `feat` | the features the code baselines use: `g`, `g_prev`, `s`, `log_now` (cases) and `ww_d7`, `ww_d14`, `ww_d28`, `ww_level`, `ww_trend_num`, plus the same of day t_end − 7 with suffix `_lag7` |
| `split`, `in_season`, `season`, `stratum` | |

A case needs all 16 weeks of `w16`, the two weeks after t (for the label), at least 40 samples in the 128 days, one in the last 7 days, and a 7-day mean on t_end, t_end − 7, − 14 and − 28.

The wastewater features are log(7-day mean + 10⁹) differences: `ww_d7`, `ww_d14`, `ww_d28` against 7, 14 and 28 days earlier, `ww_level` against the median of the weekly values of the past year, and `ww_trend_num` BAG's trend on t_end as −2 … 2.

### Labels

- **`ww_trend_now`**: BAG's `trend` for that plant and virus on t_end, merged: rising and sharply rising → `rising`, falling and sharply falling → `falling`, stagnant → `flat`. **This is a reading test whose truth is a rule BAG computes**, not an outcome. BAG does not publish the rule; in the data it follows the change of the past week (Spearman 0.34 with the change of the last 7 days against the 7 before) and not the next week (−0.01), so it uses no future data. BAG calls 88% of all days stagnant.
- **`cases_2w`**: `surge_model.target(series, t, 2)` = log((cases in weeks t+1, t+2 + 5) / (cases in weeks t−1, t + 5)), rising at or above log 1.25, falling at or below −log 1.25, else flat: the thresholds of `recent`. **This label comes from the future.** Flu A and flu B both map to the canton's flu cases (`INFLUENZA_oblig`, all types), so the two flu cases of a plant and week share their label; SARS-CoV-2 maps to the canton's COVID cases.
- **RSV** has no canton series. Its cases come from the national Sentinella RSV detections, so every plant's RSV case in a week shares one national label, and that series is small (median 3 detections per two weeks in the test sample; a 3 → 5 change is "rising"). RSV is scored on its own and cannot say whether a plant's RSV signal predicts RSV in its canton.

### Split and samples (seed 20261206)

Fixed before any result: **train** = label window ended by 30 Jun 2025 (t_end + 14 days ≤ 30 Jun 2025), **test** = t_end after 30 Jun 2025; the two weeks between are dropped. The baselines and both test files use only *usable* cases: in season (ISO weeks 40–20) and no lab-method change in the last 35 days (the 3 Aug 2026 change falls in the off-season; the filter drops only Buholz's cases of late February and March 2025 from the train split).

| | Cases | Usable | Weeks | `cases_2w` rising / flat / falling (usable, per virus) |
|---|---|---|---|---|
| Train | 4,026 | 2,878 | 2022-W24 … 2025-W24 (seasons 2022/23, 2023/24, 2024/25) | flu 215 / 189 / 284, covid 119 / 346 / 349, rsv 172 / 314 / 202 |
| Test | 2,432 | 1,552 | 2025-W27 … 2026-W46 (season 2025/26 and the start of 2026/27) | flu 147 / 103 / 138, covid 95 / 175 / 118, rsv 74 / 228 / 86 |

| File | Cases | Drawn |
|---|---|---|
| `cases.jsonl` | 600 | 50 per virus × `cases_2w` class. `ww_trend_now` as drawn: 528 flat, 53 rising, 19 falling (flu B: 145 flat, 1 rising, 4 falling) |
| `trend_cases.jsonl` | 300 | 100 per `ww_trend_now` class, any virus |
| `test_all.jsonl` | 2,432 | every test case, usable or not |
| `train_cases.jsonl` | 4,026 | every train case (for fine-tuning in ARC-59) |

Both test files hold mostly small counts: in `cases.jsonl` the median of the last two weeks is 12 flu cases, 23 COVID cases and 3 RSV detections, and 482 of 600 cases are `low_counts`. 96 of the 600 have a lab-method change inside their 128 days (all from 2026-W40 on).

### Look-ahead, delay and revisions

Every input and feature of a case is dated on or before t_end. `test_ww.TestCases.test_no_look_ahead` multiplies every later sample by 50, sets every later trend to sharply rising, adds a method change the day after, multiplies every later case count by 9, and checks that no input or feature changes (only `cases_2w` moves).

The case files are built from today's release, which is today's version of history. Six archived weekly releases (BAG archives one per week since Nov 2023) against today's (`ww_vintages.py`, 3 s):

| Release | Newest wastewater sample, days before release (min / median / max) | Wastewater samples of the last 28 days unchanged today | BAG trend of the last 28 days unchanged today | Newest case week ends, days before release | Flu cases of the newest week, today / then |
|---|---|---|---|---|---|
| 20251015 | 9 / 9.5 / 10 | 100% of 464 | 98% of 1,040 | 3 | 1.14 |
| 20251203 | 9 / 9.5 / 10 | 99% of 436 | 94% | 3 | 1.11 |
| 20260114 | 9 / 10 / 11 | 97% of 400 | 91% | 3 | 1.10 |
| 20260304 | 9 / 10 / 10 | 100% of 476 | 94% | 3 | 1.11 |
| 20261021 | 9 / 9.5 / 10 | 100% of 452 | 97% | 3 | 1.11 |
| 20261125 | 9 / 9.5 / 10 | 100% of 440 | 96% | 3 | 1.13 |

What this means for the results:

- **Wastewater lags the cases by a week at release.** BAG publishes on Wednesday; the newest case week ended three days before, the newest wastewater sample nine to ten days before. A forecast made at release for week t has wastewater up to about t_end − 7. The primary comparison uses wastewater up to t_end, which no release ever held; the lag-7 variant is what can be used.
- **Case counts are revised up**: the newest week gains 10–14% (flu, summed over cantons; COVID 6–18%), the week before up to 4%; older weeks are unchanged except in the October release, where small early-season weeks three and four back gained 7% and 13%. Our `g` (the growth of the last two weeks) is computed on revised counts, so real-time growth is slightly lower than in these cases. It affects both LR models in the same way.
- **Wastewater samples are almost never revised** and no samples arrived late for days already in a release. BAG's trend labels for the last 28 days change in 2–9% of cases between releases, so `ww_trend_now` is today's label, not the one shown on the day.
- Using the archives for the whole test period would take one release per test week (about 37 releases of 18 MB); we measured six instead and state the limits above.

**Fixed before the results** (6 Dec 2026, commit `2ed0799`):

- Rule for question 1, "does wastewater help": `docs/DECISIONS.md`, 6 Dec, "Wastewater helps (ARC-58, question 1)". Primary comparison: logistic regression on cases alone against the same plus wastewater features dated up to t_end; secondary: wastewater lagged 7 days (what BAG's Wednesday release holds). RSV is judged on its own.
- Code baselines on `cases_2w`, all fitted on the train split: majority class, no change, the surge model (`surge_model.fit`), LR cases, LR cases+WW, LR cases+WW lag7. On `ww_trend_now`: majority class and LR on four wastewater slopes (`ww_baselines.py`).
- Claude readers (`readers/claude_ww.py`, prompts as committed): `claude-haiku-5-5` on all 600 cases of `cases.jsonl` for `cases_2w` with both inputs and with cases only, and for `ww_trend_now`; on all 300 cases of `trend_cases.jsonl` for `ww_trend_now`. `claude-opus-5-5` on the same, cut to the first 150 cases of each file if a file would take more than an hour. Cases-only against both inputs for Claude is a secondary comparison with no rule.
- The only numbers looked at before this commit: a validation run inside the train split (`python -m experiments.tslm.ww_baselines --validate`, cut 30 Jun 2024), the class balance of the files, and the reporting delay and revisions from six archived releases (`ww_vintages.py`).

### Results (6 Dec 2026, data version 20261202)

**Code baselines on `cases_2w`, all 1,552 usable test cases** (macro-F1; `python -m experiments.tslm.ww_baselines`, 11 s):

| Model | flu A + flu B + SARS-CoV-2 | flu A | flu B | SARS-CoV-2 | RSV | main, low counts | main, not low counts |
|---|---|---|---|---|---|---|---|
| majority (train, per virus) | 0.17 | 0.17 | 0.17 | 0.16 | 0.25 | 0.14 | 0.23 |
| no change | 0.16 | 0.14 | 0.14 | 0.21 | 0.25 | 0.18 | 0.12 |
| surge model | 0.47 | 0.50 | 0.50 | 0.31 | 0.25 | 0.47 | 0.47 |
| LR cases | 0.51 | 0.61 | 0.61 | 0.30 | 0.54 | 0.47 | 0.57 |
| LR cases+WW | **0.56** | 0.61 | 0.60 | **0.47** | 0.55 | 0.54 | 0.59 |
| LR cases+WW lag7 | 0.52 | 0.61 | 0.58 | 0.35 | 0.57 | 0.49 | 0.56 |
| cases | 1,164 | 388 | 388 | 388 | 388 | 845 | 319 |

Log loss (flu + SARS-CoV-2): LR cases 0.953, LR cases+WW 0.953, lag7 0.980. RSV: 0.995, 0.934, 0.922.

**Question 1, the committed rule** (macro-F1 of LR cases+WW minus LR cases, 95% week-block bootstrap, 2,000 resamples, 40 test weeks):

| Comparison | Difference | 95% interval | Rule |
|---|---|---|---|
| Flu A + flu B + SARS-CoV-2, wastewater up to t_end (primary) | +0.052 | +0.016 to +0.087 | **helps** |
| The same, wastewater of t_end − 7 (what the release holds) | +0.002 | −0.029 to +0.034 | not shown to help |
| RSV, up to t_end | +0.011 | −0.105 to +0.124 | not shown to help |
| RSV, t_end − 7 | +0.022 | −0.100 to +0.139 | not shown to help |

**Readers on the test files** (macro-F1; `python -m experiments.tslm.ww_score`). "majority class" always answers the file's most common class; the code rows are the same models as above, scored on the sampled cases. Claude ran through `claude -p` on the subscription, 5 calls at a time, no errors, no rate limit.

`cases_2w` on `cases.jsonl` (600, balanced, so not comparable with the table above):

| Reader | All | SARS-CoV-2 | flu A | flu B | RSV | Accuracy | s / call | Wall time, 600 calls |
|---|---|---|---|---|---|---|---|---|
| majority class | 0.17 | 0.17 | 0.17 | 0.17 | 0.17 | 0.33 | - | - |
| surge model | 0.40 | 0.26 | 0.51 | 0.53 | 0.17 | 0.42 | - | - |
| LR cases | 0.55 | 0.38 | 0.56 | 0.64 | 0.54 | 0.54 | - | - |
| LR cases+WW | 0.59 | 0.48 | 0.57 | 0.62 | 0.68 | 0.59 | - | - |
| LR cases+WW lag7 | 0.55 | 0.37 | 0.56 | 0.60 | 0.65 | 0.54 | - | - |
| claude-haiku-5-5, cases only | 0.49 | 0.35 | 0.59 | 0.61 | 0.34 | 0.51 | 3.57 | 9.5 min |
| claude-haiku-5-5, cases + wastewater | 0.51 | 0.43 | 0.62 | 0.54 | 0.41 | 0.53 | 4.48 | 11.3 min |
| claude-opus-5-5, cases only | 0.53 | 0.39 | 0.58 | 0.59 | 0.48 | 0.54 | 7.09 | 16.5 min |
| claude-opus-5-5, cases + wastewater | 0.59 | 0.53 | 0.59 | 0.57 | 0.67 | 0.60 | 7.70 | 17.7 min |

`ww_trend_now` on `trend_cases.jsonl` (300, 100 per class):

| Reader | All | SARS-CoV-2 | flu A | flu B | RSV | Accuracy | s / call | Wall time, 300 calls |
|---|---|---|---|---|---|---|---|---|
| majority class | 0.17 | | | | | 0.33 | - | - |
| LR WW (trend), four slopes | **0.71** | 0.71 | 0.66 | 0.55 | 0.71 | 0.71 | - | - |
| claude-haiku-5-5 | 0.59 | 0.65 | 0.52 | 0.31 | 0.60 | 0.68 | 2.86 | 4.0 min |
| claude-opus-5-5 | 0.69 | 0.67 | 0.71 | 0.42 | 0.68 | 0.74 | 3.24 | 4.4 min |

`ww_trend_now` on `cases.jsonl` (600 as drawn, 85% flat): majority class 0.31, LR WW (trend) 0.49, Haiku 0.27, Opus 0.37 (wall time 9.6 and 10.1 min). Every Claude model and file ran in full; no cut to 150 was needed. Tokens per call about 2,200–3,100, of which about 1,600 are Claude Code's fixed context.

What Opus answers on `trend_cases.jsonl` (label → rising / flat / falling answers): rising 98 / 2 / 0, flat 31 / 27 / 42, falling 0 / 4 / 96. The LR: rising 76 / 24 / 0, flat 23 / 52 / 25, falling 0 / 15 / 85.

### What this says

**Question 1 (product).** The wastewater carries information about the next two weeks of cases: under the rule committed in advance, adding it raises the forecast's macro-F1 from 0.51 to 0.56 (interval +0.02 to +0.09), and nearly all of the gain is SARS-CoV-2 (0.30 → 0.47), where the canton's case counts are small and testing is sparse; flu A and B gain nothing. But BAG publishes wastewater about a week after the cases, and with the wastewater the release actually holds the gain is gone (+0.002). So for Shortcast as it runs today, on BAG's weekly release, **wastewater does not improve the two-week forecast**; it would if the samples came out as fast as the cases, which is a question for BAG or Eawag, not for a model. RSV shows nothing either way, and with only a national RSV curve of a few detections a week this data cannot test the regional RSV signal we hoped for.

Claude tells the same story: Opus with both inputs (0.59) is as good as the best code model on the balanced file and better than Opus on cases alone (0.53), mostly on SARS-CoV-2 and RSV. That comparison uses wastewater up to t_end, like the primary one, and it has no interval.

**Question 2 (course).** Two tasks, two answers.

- `ww_trend_now` is a reading test with a hidden cut-off. Opus finds the direction almost perfectly (98 of 100 rising and 96 of 100 falling days) but calls only 27 of 100 stagnant days stagnant: it does not know how large a change BAG lets pass as stagnant. A logistic regression on four slopes, trained on BAG's labels, learns that cut-off and reaches 0.71, Opus 0.69, Haiku 0.59. A time-series model could only add something here if it is fine-tuned on these labels (ARC-59, `train_cases.jsonl`), and it would have to beat 0.71 from four numbers. The 128 points, noise and gaps give OpenTSLM a fairer input than the 16 weekly counts did, but the task itself is close to "compare this week with last week".
- `cases_2w` is a real forecast, and the ceiling is low: the best reader of any kind reaches 0.59 on the balanced file, most cases are small counts where a two-week change of a few cases decides the label, and the wastewater signal arrives late. A model that only sees the wastewater curve, as OpenTSLM's checkpoints do, misses the case curve that carries most of the information.

So this file is a fair test of whether a time-series encoder reads long noisy series better than text, but on neither label is there much room above a small model with a few hand-made features.

### Limits

- Ten plants, one test season and the start of a second (40 test weeks); intervals are wide, and flu A and B share their labels.
- `ww_trend_now` is today's label; 2–9% of recent trend labels change between releases.
- The primary comparison uses wastewater no release ever held on the day; the lag-7 variant is the deployable one. Case counts in the features are revised counts (the newest week grows 10–14% later), for both LR models alike.
- The lab-method change of 3 Aug 2026 sits inside the 128 days of 96 of the 600 test cases; it is flagged, not corrected.
- Nothing above was added after the results were seen, apart from this reading and the confusion counts.
