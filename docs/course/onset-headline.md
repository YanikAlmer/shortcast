# Onset headline: definition, fixed before computing (ARC-90)

Written and committed on 8 December 2026 before any number below was computed. It is not changed after seeing the
numbers. If it ever has to change, add a dated section below and keep this one.

The single test date of live run 17 (22 October) gives a count that moves between 5 and 18 with the training seed
(audit, `model-audit-finland.md` section 2). This headline averages over seeds and over 13 weekly test dates, and
gives a range.

**Data.** A read-only dump of the three tables `pipeline/forecast_onset.py` `load()` reads (`pack_index`,
`shortage_current`, `signal`), taken on 8 December 2026. "Today" is fixed at 3 December 2026, the date of the only
Fimea snapshot in the database. Features and labels come from `forecast_onset.features()` unchanged.

**Model.** The configuration live run 17 chose and stored in `params`: `HistGradientBoostingClassifier` with learning
rate 0.1, 7 leaves, 300 iterations, balanced class weights; the 18 `BASE_FEATURES` (no Keenable signal); trained on
the eligible rows of 10 fortnightly cutoffs before each test date (`forecast_heavy.window`, history 10). No model
selection is redone.

**Seeds.** 0 to 9. A pack's score at a test date is the mean of the ten predicted probabilities.

**Test dates.** 13 weekly dates: 22 October 2026 minus 0, 7, ..., 84 days, so 30 July to 22 October 2026.

**Comparisons.** The rule of thumb as coded: `short_same_substance * 1000 + short_same_atc4 * 10 + new30_same_mah`. A
random list: AUC 0.5 and 100 × positives ÷ packs expected hits.

**Metrics per date.** AUC of the model and of the rule; hits in the top 100 (sorted by score descending, stable sort,
ties in the order of the eligible frame) for both; expected random hits. The per-date table is kept in the output.

**Headline numbers.**

1. Mean AUC over the 13 dates for the model and for the rule, and the mean of the per-date difference.
2. Lift over a random list: sum over the 13 dates of the model's top-100 hits divided by the sum of expected random
   hits. The same for the rule. The mean hits per date are reported beside it.

**Range.** 95% percentile bootstrap (2.5th and 97.5th percentiles), 1,000 replicates, `numpy.random.default_rng(90)`.
Resampling unit: the substance cluster, i.e. packs with the same `substance_key` (a pack without active substances is
its own cluster), because shortages cluster by substance. Each replicate draws clusters with replacement once and
applies the same draw to all 13 dates; a pack enters a date as often as its cluster was drawn. Models are not refitted:
the range covers which packs fall in the test set, the seed mean covers training noise. In a replicate the list length
at a date is round(100 × packs in the replicate ÷ packs at that date). A replicate in which some date has no positive
or no negative is dropped, and the number dropped is reported.

**Seed spread (reported, not the headline).** The same two headline numbers for each single seed, min to max over the
ten seeds.

**Code.** `pipeline/onset_headline.py`; run with `--dump <pickle> --today 2026-12-03`. Dry run only: it never connects
to the database for writing.

## Result, 8 December 2026 (computed after the definition above was committed)

`pipeline/onset_headline.py --dump <dump> --today 2026-12-03`, and identical inside `forecast_heavy.py --dry-run`:

| | Shortcast (run 17's configuration) | Rule of thumb | Random list |
|---|---|---|---|
| Mean AUC over 13 dates | **0.711** (95% range 0.675 to 0.749) | 0.660 (0.608 to 0.705) | 0.5 |
| Mean AUC difference | +0.051 (0.007 to 0.099) | | |
| Top-100 lift over a random list | **4.0 times** (2.6 to 5.6) | 4.2 times (1.4 to 6.7) | 1 |
| Top-100 hits per date | 4.5 | 4.8 | 1.1 |

1,000 of 1,000 replicates kept. Seed spread (single seeds): AUC 0.693 to 0.707, lift 3.5 to 4.8.

So the ranking beats the rule of thumb on AUC on average, while its top-100 list does no better than the rule's.
In the four newest dates the model's list holds more (13, 7, 9, 9 against 3, 2, 3, 3); in the six oldest the rule's
does (for example 0 and 1 against 8 and 8). Older test dates have fewer surviving positives (ARC-19).

| Test date | Packs | Positives | AUC model | AUC rule | Hits model | Hits rule | Random |
|---|---|---|---|---|---|---|---|
| 2026-10-22 | 8341 | 160 | 0.755 | 0.661 | 13 | 3 | 1.92 |
| 2026-10-15 | 8371 | 137 | 0.744 | 0.662 | 7 | 2 | 1.64 |
| 2026-10-08 | 8387 | 130 | 0.706 | 0.664 | 9 | 3 | 1.55 |
| 2026-10-01 | 8401 | 112 | 0.712 | 0.678 | 9 | 3 | 1.33 |
| 2026-09-24 | 8394 | 101 | 0.703 | 0.645 | 1 | 4 | 1.20 |
| 2026-09-17 | 8413 | 85 | 0.694 | 0.641 | 4 | 4 | 1.01 |
| 2026-09-10 | 8412 | 77 | 0.690 | 0.628 | 3 | 3 | 0.92 |
| 2026-09-03 | 8429 | 82 | 0.675 | 0.614 | 2 | 5 | 0.97 |
| 2026-08-27 | 8435 | 81 | 0.690 | 0.629 | 5 | 6 | 0.96 |
| 2026-08-20 | 8433 | 71 | 0.691 | 0.642 | 2 | 7 | 0.84 |
| 2026-08-13 | 8424 | 67 | 0.734 | 0.679 | 3 | 6 | 0.80 |
| 2026-08-06 | 8433 | 67 | 0.706 | 0.705 | 0 | 8 | 0.79 |
| 2026-07-30 | 8429 | 66 | 0.742 | 0.729 | 1 | 8 | 0.78 |

## Run 17 reproduced (dry run from a read-only dump, 8 December 2026)

`forecast_heavy.py --dry-run --dump <dump> --today 2026-12-03 --forecast-csv <file>`, compared field by field with
the stored `params` and `metrics` of `model_run` 17:

- **Same:** chosen configuration (`hgb_lr0.1_l7_i300`, `no_keenable`, history 10, 10 seeds, 54 configurations,
  selection weeks 1, 8 and 15 Oct); AUC 0.755, rule 0.661; average precision 0.073 and 0.036; 13 of 160 in the top
  100, median 21 days; base rate 0.0192; train 84,296 rows with 479 positives; test 8,341 rows; all four `per_origin`
  rows; all four `ci95` ranges; `random.expected_caught` 1.92; the ten calibration deciles; the no-Keenable ablation
  arm; signal counts 5,677 and 3,369. The 8,244 published chances match to within 5e-7, so the Watch (1,255) and
  High (819) groups are the same.
- **Different:** the rule of thumb's top-100 count is 3 here and 4 in run 17, and with it its precision, recall,
  median days and `p_random_at_least_baseline` (tied rule scores are ordered differently; ARC-20). The "all features"
  arm of the selection and of the Keenable ablation (AUC 0.786 and 8 hits here, 0.777 and 6 in run 17), and so
  ranks 2 to 5 of the selection's top five: `main`'s `forecast_onset.py` has three signal features, PR #4's branch
  had sixteen, and those were not ported. Compute fields (host, CPUs, seconds).
