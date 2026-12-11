# OpenTSLM on the wastewater cases

Linear: ARC-59, part B. The cases, the code baselines and the Claude readers are ARC-58's (`ww_cases.py`, `ww_baselines.py`, `readers/claude_ww.py`, branch `tslm-wastewater`).

Why this is worth a run after [run 4](run4.md): the wastewater input has 128 daily points, the length at which the checkpoint read straight lines, and the `cases_2w` label comes from the future. It is not a rule on the input curve, so a simple model cannot reach it by learning that rule.

## Design and pass rules (committed before any OpenTSLM run on these files)

Nothing below this heading is changed after the first OpenTSLM output on a wastewater case. Anything added later goes in its own section, marked as not planned. **No run starts before ARC-58's pull request is merged and its files are final.** The sha256 of every case file read is written to the run notes.

### What was known when this was written (6 Dec 2026)

- The case format and the class counts of ARC-58's files as they stood in `data/tslm/ww/` (not final).
- The test-split scores of ARC-58's code baselines on `cases_2w` in that folder's `baselines.json`: pooled flu A + flu B + SARS-CoV-2, macro-F1 0.51 for `LR cases` and 0.56 for `LR cases+WW`.
- No Claude score on these files and no OpenTSLM output on any wastewater case.

### Part 1: off the shelf

`OpenTSLM/llama-3.2-1b-tsqa-sp`, unchanged. Input: `ww128` (128 daily values, each the mean of the samples of the 7 days up to that day), built with `opentslm_common.trend_sample`, so normalised and worded as in the checkpoint's training. Question: the TSQA trend question, word for word, the only one the checkpoint was trained on. Greedy decoding; an unparsed answer counts as wrong.

| Label | File | Reader name |
|---|---|---|
| `ww_trend_now` | `trend_cases.jsonl` (300, balanced on this label) | `opentslm-llama-1b-sp-ww128` |
| `ww_trend_now` | `cases.jsonl` (600) | the same |
| `cases_2w` | `cases.jsonl` (600, balanced on this label) | the same |

Prediction files as `ww_score.py` reads them: `pred_opentslm-llama-1b-sp-ww128__<label>[__trend].jsonl`.

**Rule Z (reading).** The checkpoint "reads the wastewater curve" if its macro-F1 on `ww_trend_now` in `trend_cases.jsonl` is no more than 0.05 below the best other reader on that file (the Claude readers and ARC-58's `LR WW (trend)`). Known beforehand: BAG's trend describes about the last week, the TSQA question asks about the whole series of 128 days, so a low score can come from the question and not from the reading. It is reported either way.

**`cases_2w` off the shelf has no pass rule.** The checkpoint is asked about the trend of the wastewater series and scored against what the cases do two weeks later. It is reported next to the majority class.

### Part 2: fine-tune for `cases_2w`

**Cases.** The usable cases of ARC-58 (`ww_cases.usable`: in season, no lab-method change in the last 35 days), the same ones its code baselines use.

| Part | Cases | Use |
|---|---|---|
| Fit | train split, label window ended by 30 Jun 2024 | choosing the number of epochs and the form |
| Validation | train split, t_end after 30 Jun 2024 (ARC-58's validation cut) | the same; nothing else |
| Train | the whole train split (label window ended by 30 Jun 2025) | the reported model, trained again with the chosen number of epochs |
| Test | every usable case of `test_all.jsonl` (t_end after 30 Jun 2025) | reported once |

One model for all four viruses, with the virus named in the prompt.

**Three input forms, all trained.**

| Form | Series given to the model |
|---|---|
| `ww` | `ww128` |
| `cases` | the 16 weekly case counts (`w16`) stretched to 128 points by linear interpolation (16 raw points do not train, run 4) |
| `both` | the two series above, cases first |

**Prompt.** Pre-prompt: `You are an expert in time series analysis. The data are for {virus} in one Swiss region.` then ARC-58's `CASES_QUESTION` word for word (the question its Claude readers get). Each series is introduced by `This is the wastewater series, it has mean {mean:.4f} and std {std:.4f}.` or `This is the weekly case series, it has mean … and std ….`, values normalised as in `opentslm_common.sample`. Post-prompt: `Answer:`. Target: `(a)`, `(b)` or `(c)` and the end-of-sequence token; (a) flat, (b) rising, (c) falling.

**Training.** Starts from `OpenTSLM/llama-3.2-1b-tsqa-sp`; encoder and projector are trained, the language model stays frozen, no LoRA. OpenTSLM's own settings as in run 4 (AdamW, learning rates 2e-4 and 1e-4, weight decay 0.01, clipping 1.0, 3% warm-up then linear decay, batch size 4). Up to 8 epochs. Each epoch draws, with replacement, as many cases per class as the largest class has (the code baselines use balanced class weights). Seed 20261206, one run. The epoch with the highest validation macro-F1 is kept; the reported model is then trained on the whole train split for that number of epochs and run on the test cases once.

**Simple models on the same input** (new here, fitted on the same cases, validation as above):

| Row | What it is |
|---|---|
| `logreg-raw-<form>` | `LogisticRegression(max_iter=2000, class_weight="balanced")` |
| `gbt-raw-<form>` | `HistGradientBoostingClassifier(class_weight="balanced", random_state=20261206)` |
| Features | what OpenTSLM is given: per series the z-scored 128 points, log10(mean + 1) and log10(std + 1), plus the virus as four 0/1 columns. No feature built from the label rule. |
| ARC-58's rows | `LR cases`, `LR cases+WW` and the others, from `baselines_preds.jsonl`; and its Claude rows on the 600 cases of `cases.jsonl` |

**Measure and groups.** Macro-F1 on `cases_2w`. Primary group: pooled flu A + flu B + SARS-CoV-2 usable test cases, as in ARC-58's rule. RSV is reported separately (its label is the national curve). The comparison with Claude is on the 600 cases of `cases.jsonl`.

**Intervals.** Every difference is a paired bootstrap on the same test cases: 2,000 resamples, seed 20261206, both models scored on each resample. The resampled unit is the ISO week, not the case, as ARC-58 fixed it: cases of one week share their label across plants and viruses, so resampling cases would overstate the sample size.

**Reported fine-tune.** Of `ww` and `both`, the form with the higher validation macro-F1.

**Rule 1: is the fine-tuned model useful?** Yes only if, on the primary group, the reported fine-tune minus ARC-58's `LR cases` (cases alone, four features) has a 95% interval above zero. This asks whether OpenTSLM with wastewater beats the plain forecast from cases.

**Rule 2: does the encoder add anything?** As in run 4. The reported fine-tune is compared with the better simple model, which is the one with the highest validation macro-F1 among `LR cases`, `LR cases+WW`, and the `logreg-raw` and `gbt-raw` models of all three forms. The encoder **adds something** only if the 95% interval of the difference on the primary group lies above zero. If it includes zero or lies below, the result is written as: OpenTSLM does not do better on 128 daily points than a simple model on the same numbers.

**Also reported, no rule:** `both` minus `cases` among the fine-tunes (does wastewater help inside OpenTSLM), every row on RSV, training time, peak GPU memory, seconds per case.

### Limits

Local RTX 4070 SUPER (12 GB) only, one GPU job at a time, no rented compute. A training run that does not fit or would take more than about two hours is stopped and what was measured is reported. Run times are measured, not estimated.

## Results

Measured on 7 Dec 2026 on the RTX 4070 SUPER, after ARC-58 was merged (pull request 63) and after the section above was committed (`5213da2`). Case files read (sha256, first 16 characters): `cases.jsonl` 0fa359fcbdaf76d5, `trend_cases.jsonl` b26e6105a89297f3, `test_all.jsonl` 154d5bec42497ae7, `train_cases.jsonl` 0db46b0b525a310f. `python -m experiments.tslm.ww_opentslm report` prints the tables of part 2. Rows of ARC-58 (code baselines, Claude) are from its prediction files, unchanged.

### Part 1: off the shelf. Rule Z is not met

Macro-F1.

| Reader | `ww_trend_now`, `trend_cases.jsonl` (300, balanced) | `ww_trend_now`, `cases.jsonl` (600) | `cases_2w`, `cases.jsonl` (600) | Note |
|---|---|---|---|---|
| majority class | 0.17 | 0.31 | 0.17 | The third cell read 0.25 until 7 Dec 2026: that was the per-virus majority of the code baselines, a different row in `ww_score` |
| `LR WW (trend)`, four slopes | 0.71 | 0.49 | - | |
| claude-haiku-5-5 | 0.59 | 0.27 | 0.51 (both inputs) | |
| claude-opus-5-5 | 0.69 | 0.37 | 0.59 (both inputs) | |
| `LR cases` / `LR cases+WW` | - | - | 0.55 / 0.59 | |
| **opentslm-llama-1b-sp-ww128** | **0.33** | **0.15** | **0.37** | answers "falling" for 194 of the 300 trend cases |

- **Rule Z:** the checkpoint needed 0.66 on the balanced file (0.05 below the best other reader, 0.71). It has 0.33. It does not read the wastewater curve, at the length where it read straight lines in T4.
- On the 300 balanced cases it calls 69 of 100 rising curves falling. Daily wastewater values are a noisy curve with spikes, not a noisy straight line.
- 600 cases take 46 s (0.08 s per case), peak GPU memory 2.4 GB.

### Part 2: fine-tune for `cases_2w`. Rule 1 and rule 2 are not met

Macro-F1. Validation: 1,256 cases (train split after 30 Jun 2024). Test: the 1,552 usable cases after 30 Jun 2025, of which 1,164 flu A + flu B + SARS-CoV-2 (the primary group, 40 weeks) and 388 RSV.

| Row | Validation | Test, primary group | Test, RSV |
|---|---|---|---|
| majority | 0.30 | 0.17 | 0.25 |
| surge model | 0.55 | 0.47 | 0.25 |
| `LR cases` (ARC-58, four case features) | 0.58 | 0.51 | 0.54 |
| `LR cases+WW` (ARC-58) | 0.60 | 0.56 | 0.55 |
| `logreg-raw-ww` / `gbt-raw-ww` | 0.53 / 0.51 | 0.49 / 0.45 | 0.44 / 0.56 |
| `logreg-raw-cases` / `gbt-raw-cases` | 0.51 / 0.54 | 0.57 / 0.55 | 0.72 / 0.55 |
| `logreg-raw-both` / `gbt-raw-both` | 0.53 / 0.55 | 0.51 / 0.57 | 0.54 / 0.49 |
| OpenTSLM fine-tuned, `ww` | 0.48 | 0.44 | 0.47 |
| OpenTSLM fine-tuned, `cases` | 0.55 | 0.52 | 0.43 |
| **OpenTSLM fine-tuned, `both`** (reported form) | 0.55 | **0.54** | 0.49 |

Reported form: `both` (validation 0.552 against 0.483 for `ww`). Better simple model on validation: `LR cases+WW` (0.602).

| Comparison | Group | a | b | b minus a | 95% interval (weeks resampled) | Above zero |
|---|---|---|---|---|---|---|
| **Rule 1:** fine-tune `both` minus `LR cases` | primary, 1,164 cases, 40 weeks | 0.51 | 0.54 | +0.03 | −0.03 to +0.08 | no |
| **Rule 2:** fine-tune `both` minus `LR cases+WW` | primary | 0.56 | 0.54 | −0.03 | −0.07 to +0.02 | no |
| Wastewater inside OpenTSLM: `both` minus `cases` | primary | 0.52 | 0.54 | +0.02 | −0.02 to +0.06 | no |
| Rule 1 comparison on RSV | 388 cases | 0.54 | 0.49 | −0.05 | −0.31 to +0.21 | no |
| Rule 2 comparison on RSV | 388 cases | 0.55 | 0.49 | −0.06 | −0.25 to +0.15 | no |

- **Rule 1 is not met.** Fine-tuned OpenTSLM with wastewater and cases is not shown to beat a logistic regression on four case features (+0.03, interval includes zero).
- **Rule 2 is not met.** Against the better simple model the fine-tune is 0.03 lower, interval includes zero. As written beforehand: OpenTSLM does not do better on 128 daily points than a simple model on the same numbers.
- **Wastewater alone is the weakest input for OpenTSLM** (0.44; validation peaks after one epoch and then falls). The cases carry most of what can be predicted.
- On the 600 cases of `cases.jsonl`, where Claude was run: fine-tune `both` 0.50, `cases` 0.50, `ww` 0.40; Claude Opus with both inputs 0.59, Claude Haiku 0.51, `LR cases+WW` 0.59, `LR cases` 0.55.
- By virus, fine-tune `both` against `LR cases+WW`: flu A 0.55 / 0.61, flu B 0.57 / 0.60, SARS-CoV-2 0.42 / 0.47, RSV 0.49 / 0.55.
- Everyone is far from a good forecast here: the best row on the primary group is 0.57. The intervals are wide because 40 weeks are the real sample size.

### Cost

| Model | Choosing the epochs (fit on 1,622 cases, 8 epochs, validation after each) | Final training on 2,878 cases | Peak GPU memory | Per test case |
|---|---|---|---|---|
| fine-tune `ww` | 1,128 s; kept 1 epoch | 198 s (1 epoch) | 4.9 GB | 0.07 s |
| fine-tune `cases` | 1,134 s; kept 7 epochs | 685 s (7 epochs) | 4.9 GB | 0.07 s |
| fine-tune `both` | 1,268 s; kept 8 epochs | 982 s (8 epochs) | 5.8 GB | 0.07 s |
| `logreg-raw`, `gbt-raw` | 0.3 to 18.5 s per fit on the CPU (two fits per model) | | - | under 1 ms |

Training speed: 41 cases per second with one series, 31 with two. One seed, one run per model. The validation score of `both` was still rising at epoch 8 (0.46, 0.49, 0.48, 0.42, 0.50, 0.53, 0.54, 0.55); 8 was the limit set beforehand.

### Not planned: wastewater lagged by 7 days

Added on the coordinating thread's request after ARC-58 reported that the gain of `LR cases+WW` over `LR cases` disappears when the wastewater is as old as on BAG's Wednesday release. Form `both_lag7`: the case series as before, and the wastewater series cut to the 121 days up to t_end − 7. Same procedure as the planned forms (8 epochs kept on validation, then trained on the whole train split). Run after the planned results were seen.

| Row | Validation | Test, primary group | Test, RSV |
|---|---|---|---|
| `LR cases+WW lag7` (ARC-58) | 0.56 | 0.52 | 0.57 |
| `logreg-raw-both_lag7` / `gbt-raw-both_lag7` | 0.52 / 0.54 | 0.51 / 0.56 | 0.50 / 0.51 |
| OpenTSLM fine-tuned, `both_lag7` | 0.54 | 0.56 | 0.47 |

| Fine-tune `both_lag7` minus … (primary group) | Difference | 95% interval |
|---|---|---|
| `LR cases` | +0.053 | −0.001 to +0.105 |
| `LR cases+WW lag7` (1,146 cases) | +0.045 | +0.001 to +0.088 |
| `gbt-raw-both_lag7` (a tree model on the same raw points) | +0.007 | −0.036 to +0.048 |
| fine-tune `both` (the same model with wastewater 7 days newer) | +0.027 | −0.014 to +0.064 |

How to read it:

- The lagged fine-tune scores higher than the unlagged one although it is given less. Nothing explains that except the variation between two training runs, so differences of this size (0.03) are inside what one run with one seed can show.
- One interval lies just above zero (against `LR cases+WW lag7`, lower end +0.001). It is one of several comparisons made after the planned results, on an unplanned run, and the same fine-tune is level with a tree model on the same raw points (+0.007). It does not change rule 1 or rule 2.
- Validation phase 1,270 s, final training 984 s, peak 5.8 GB.

## What this means for the project

- **OpenTSLM has no use shown on our data.** Off the shelf it reads neither the weekly illness curves nor the daily wastewater curves. Fine-tuned it reaches the level of a logistic regression or a tree model on the same numbers, on the direction labels ([run 4](run4.md)) and on the two-week forecast from wastewater, and never clearly more.
- **The reason is not the length any more.** At 128 points fine-tuning works technically. The limit is the task: with about 2,900 training cases and 40 test weeks, what can be predicted from these curves is small, and a simple model already takes it.
- **What was not tried:** the Flamingo variant (its path does not reproduce the paper here), the 3B base model, more than one seed, a wastewater training set larger than Switzerland's three seasons, and TeeMoE (the forecasting model, which needs an 80 GB card).
