# Sentinella consultations as an input to the Swiss flu forecast (ARC-87, part C)

**Question.** Does adding BAG's Sentinella series of flu-like-illness consultations improve the two-week flu forecast of the Swiss illness model (`pipeline/surge_model.py` on BAG data)?

The model audit (`docs/course/model-audit-switzerland.md`, section 7, source 10) named this series as a cheap test: it is already downloaded (`INFLUENZA_sentinella`, loaded as `flu_consult` by `experiments/tslm/fetch_idd.py`) and has never been scored as an input. Consultations may be a closer proxy for over-the-counter demand than lab-confirmed cases.

## Rule (written 8 Dec 2026, committed before any run)

Nothing below was scored before this file and its line in `docs/DECISIONS.md` were committed.

**Data.** BAG IDD data version 20261202 (`data/ch/idd/` in the main checkout): `INFLUENZA_oblig` (lab-confirmed flu cases, CH and 26 cantons) and `INFLUENZA_sentinella` (extrapolated flu-like-illness consultations, CH and six Sentinella regions), read with `fetch_idd.load`.

**Rows and target.** Exactly the Swiss flu test rows and target of the existing backtest (`surge_model.backtest` on the national series, horizon 2): walk-forward by season 2019/20 to 2026/27, 2020/21 left out, ISO weeks 40–20, target `y = log(cases t+1..t+2 / cases t-1..t)` with K = 5. That is 205 rows; the runner asserts that variant 0 reproduces the backtest's flu error (0.355).

**Variants.** Nothing else is tuned (same ridge penalty 1.0, no intercept, same training rule: rows whose target window ended before the test season starts).

| Variant | Prediction |
|---|---|
| 0 | The surge model as it is: `a·g + b·s` (`surge_model.fit` and `predict`, unchanged) |
| 1 | `a·g + b·s + c·g_c`, where `g_c = log((consult t-1..t + K) / (consult t-3..t-2 + K))`, the consultations' own growth term, same form as the case term (`surge_model.growth` on the consultation series) |
| 2 | `a·g_c + b·s`: consultations instead of cases as the growth term |

`g_c` uses consultation weeks up to and including week t only. Sentinella weeks ran Saturday to Friday until 27 May 2024 and are keyed on the Monday of the ISO week with the same number (`experiments/tslm/README.md`), so an old Sentinella week ends two days before its ISO week: it never reaches past week t.

**Missing values.** BAG lists the consultations of 2020-W11 and W12 as NA (nationally and in every region), so 5 of the 205 test rows (9 Mar – 6 Apr 2020) have no `g_c`. They stay in the test set with `g_c = 0` (no information) for variants 1 and 2; training rows without `g_c` are left out of the fit for variants 1 and 2. The same comparison on the 200 rows with `g_c` is reported as a check, not instead.

**Measure.** Mean absolute error of the target (log ratio).

**Decision rule.** Variant 1 is worth pursuing **only if the 95 % interval of (its MAE − the surge model's MAE) lies entirely below zero**: paired bootstrap with ISO weeks as blocks (all rows of a forecast week are drawn together), 2,000 resamples, seed 20261206, 2.5th to 97.5th percentile. Variant 2 is reported with the same interval and does not decide anything. A tie or a loss is reported as plainly as a win.

**National and regional rows, apart.** The national rows decide. Regional rows are reported separately and do not decide: for each of the six Sentinella regions, flu cases summed over the region's cantons (a week counts only if every canton in it has a value) against that region's consultations, one model pooled over the six regions, same walk-forward, rows, variants and bootstrap (a block is one ISO week with its six region rows). Canton-to-region mapping used: region 1 GE, NE, VD, VS; region 2 BE, FR, JU; region 3 AG, BL, BS, SO; region 4 LU, NW, OW, SZ, UR, ZG; region 5 AI, AR, GL, SG, SH, TG, ZH; region 6 GR, TI. **This mapping is BAG's usual Sentinella grouping as we know it; it could not be confirmed on a BAG page on 8 Dec 2026** (the Sentinella page returned 404, the dashboard is a script-only app), so the regional rows carry that caveat.

**Freshness: what a live system would have.** The surge nowcast forecasts from the last complete ISO week on the Wednesday BAG publishes. Checked before this rule was written (not a score): in the release of 2 Dec 2026 and in six older releases (15 Oct 2025, 3 Dec 2025, 14 Jan, 4 Mar, 21 Oct and 25 Nov 2026; Sentinella files re-downloaded from `/export/<version>/INFLUENZA_sentinella/csv` into a scratch folder), the newest consultation week was the same week as the newest case week every time, marked `dataComplete` TRUE. So a live system has `g_c` at week t, as in variant 1. A lagged variant (`g_c` at t-1) is scored as a sensitivity only and does not decide.

**Compute.** Pure Python and numpy on the CPU; the run time is printed.

## Result (run of 8 Dec 2026): do not pursue

```
<main>/.venv/Scripts/python -m experiments.sentinella.run --idd <main>/data/ch/idd [--vintages <dir>] [--out <json>]
python -m unittest discover -s experiments/sentinella -t .
```

Output kept in `experiments/sentinella/results_20261202.json`. Run time 1.6 s on the CPU (development laptop), the tests 0.3 s.

**National flu, two weeks ahead, 205 rows (the rule's comparison).** Mean absolute error of the log ratio; difference with its 95 % interval (paired bootstrap, 205 ISO-week blocks, 2,000 resamples, seed 20261206).

| Variant | MAE | Minus the surge model (95 % interval) |
|---|---|---|
| 0 Surge model as it is | **0.355** | |
| 1 + consultations' growth term | 0.358 | +0.0023 (−0.0016 to +0.0063) |
| 2 Consultations instead of cases | 0.380 | +0.0242 (+0.0053 to +0.0457) |
| "No change" | 0.634 | |

**Rule outcome: variant 1 is not worth pursuing.** Its interval is not below zero; the point estimate is slightly worse than the surge model. Variant 2 is clearly worse: lab-confirmed cases carry more about the next two weeks of cases than consultations do.

Checks, none of which changes the outcome:

| Check | Variant 1 minus variant 0 (95 %) |
|---|---|
| The 200 rows with consultations (without the five 2020 rows set to zero) | +0.0017 (−0.0019 to +0.0053) |
| Not pre-registered: variant 0 refitted on the same flu-only rows as variant 1, to separate the term from the change of training set (variant 0 also trains on COVID and RSV rows; variant 0 flu-only scores 0.357) | +0.0012 (−0.0026 to +0.0050) |
| Sensitivity: consultations one week older than cases (not what a live system has) | +0.0054 (+0.0006 to +0.0105) |

Per season (variant 0 / variant 1): 2019/20 0.448 / 0.455, 2021/22 0.399 / 0.403, 2022/23 0.424 / 0.426, 2023/24 0.316 / 0.314, 2024/25 0.233 / 0.226, 2025/26 0.336 / 0.346, 2026/27 (7 weeks) 0.244 / 0.247. Variant 1 is ahead in two of seven seasons.

Why, as far as the run shows: the consultations' growth moves with the case growth (correlation 0.68 on the test rows), and the fitted weight on it is small (0.035 in the fit used for 2026/27, against 0.32 for case growth and 0.55 for the seasonal term). The extra term mostly adds noise.

**Regional rows, reported apart (do not decide).** Six Sentinella regions, flu cases summed over their cantons (mapping not confirmed on a BAG page), one pooled model, 1,230 rows in 205 week blocks.

| | Variant 0 | Variant 1 | Variant 2 | No change |
|---|---|---|---|---|
| MAE, all regions | **0.403** | 0.403 | 0.427 | 0.569 |
| Variant minus variant 0 (95 %) | | +0.0001 (−0.0017 to +0.0019) | +0.0235 (+0.0084 to +0.0394) | |

Per region, variant 0 / variant 1: region 1 0.393 / 0.393, region 2 0.405 / 0.405, region 3 0.377 / 0.376, region 4 0.397 / 0.398, region 5 0.398 / 0.398, region 6 0.451 / 0.451. Regional counts are small (median in-season two-week cases 10 to 55), so a tie is the most these rows can show.

**Freshness: what a live system would have.** In all seven Wednesday releases checked (15 Oct 2025 to 2 Dec 2026), the newest consultation week was the same ISO week as the newest case week, so a live system would have variant 1 as scored (not the lagged sensitivity). The newest consultation week was later revised by −3 % to +9 % (2025-W41: 2,209 then, 2,403 now; three of six releases within ±1 %), in both directions and mostly less than the 5–18 % upward revisions of the newest case week. Older Sentinella files were re-downloaded from BAG's versioned export (`/export/<version>/INFLUENZA_sentinella/csv`) into a scratch folder; they are not kept in the repo or in `data/`.

**What was not checked.** The canton-to-region mapping against a BAG page; a real-time backtest on the values each release showed at the time (seven releases are too few); consultations as a demand signal for pharmacy sales (no Swiss sales data, audit source 4).
