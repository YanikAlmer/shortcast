# Chronos-2 pilot: does a pretrained forecaster beat the surge model? (ARC-28)

**Outcome of the rule.** Chronos-2 with all series of a country in one call (`G`) has a *larger* error than the surge model in both countries: +0.076 in Finland (95% interval +0.042 to +0.110) and +0.039 in Switzerland (+0.019 to +0.058), so the interval is entirely above zero, not below. The rule says Chronos-2 replaces nothing, and the surge model stays.

Plan: [`docs/course/opentslm-usecases.md`](../../docs/course/opentslm-usecases.md), section 5. Rule, rows and seed were committed to [`docs/DECISIONS.md`](../../docs/DECISIONS.md) (8 Dec 2026, commit `0f5e296`) before any model call and were not changed afterwards.

## What was run

- **Rows**: exactly the test rows of `surge_model.backtest` as the code builds them: in-season ISO weeks 40–20, seasons 2019/20 to 2026/27, 2020/21 left out. Finland: `pipeline/fixtures/thl_weekly.csv`, flu, RSV and COVID (598 rows). Switzerland: BAG data version 20261202, national flu, RSV and COVID as `forecast_surge.run_bag` scores them (558 rows) plus the 26 cantons' flu and COVID with the pooled canton model of `forecast_surge.canton_backtest` (10,036 rows).
- **Baseline reproduced first**: `rows.py` rebuilds the surge model's prediction for every row and gets the published numbers exactly: Finland 0.298 against 0.451 for "no change", n = 598 (also per pathogen, the Swiss national and canton aggregates, and at four weeks). `test_backtest.BaselineTest` checks this.
- **Model**: `amazon/chronos-2`, zero-shot, deterministic quantile output. For week t the input is every weekly count up to and including t, raw, with missing weeks as NaN. The forecast is the median for t+1 and t+2, each clipped at 0, summed, then put through `surge_model.target`'s formula.
- **Variants**: `U`, each series alone; `G` (primary), all series of the country as one multivariate item (Finland: the 5 THL series; Switzerland: 55 series, CH flu/RSV/COVID and 26 cantons × flu/COVID); `C` (secondary), `G` plus the plant's wastewater as a past covariate (weekly mean of the samples, last week used t−1, i.e. cut at t_end − 7 days), on the 1,552 usable wastewater test cases of `experiments/tslm/ww_cases`.
- **Leak test**: `test_backtest.LeakTest` changes every value after week t (and every wastewater sample after the cut) and checks that no forecast for t moves. It runs with a fake model that reads its whole input, and with Chronos-2 itself (G, U, C) when the tests run in the Chronos venv. A control test checks that changing week t itself does move the forecast. All pass.

## Errors (mean absolute error of the two-week log ratio)

| Country | Group | Rows | Surge model | No change | Chronos-2 U | Chronos-2 G |
|---|---|---:|---:|---:|---:|---:|
| FI | **all rule rows** | 598 | **0.298** | 0.451 | 0.361 | 0.374 |
| FI | flu | 206 | 0.355 | 0.550 | 0.440 | 0.446 |
| FI | RSV | 206 | 0.257 | 0.436 | 0.273 | 0.269 |
| FI | COVID | 186 | 0.281 | 0.357 | 0.371 | 0.410 |
| FI | rhinovirus (outside the rule) | 206 | 0.379 | 0.317 | 0.289 | 0.292 |
| FI | mycoplasma (outside the rule) | 206 | 0.283 | 0.227 | 0.214 | 0.221 |
| CH | **all rule rows** | 10,594 | **0.347** | 0.386 | 0.353 | 0.385 |
| CH | flu, national (≥ 50 cases) | 205 | 0.355 | 0.634 | 0.376 | 0.377 |
| CH | flu, cantons (< 50 cases) | 5,330 | 0.350 | 0.409 | 0.310 | 0.298 |
| CH | COVID, national (≥ 50 cases) | 181 | 0.289 | 0.356 | 0.525 | 0.655 |
| CH | COVID, cantons ≥ 50 cases | 2,715 | 0.357 | 0.380 | 0.447 | 0.552 |
| CH | COVID, cantons < 50 cases | 1,991 | 0.333 | 0.320 | 0.331 | 0.379 |
| CH | RSV, national (< 50 detections) | 172 | 0.309 | 0.260 | 0.258 | 0.257 |

Count group = the series' median in-season two-week count, below or at least 50 (the "dense" split of `canton_backtest`). Every Finnish rule series is above 50. All Swiss canton flu series are below 50, and all dense canton series are COVID.

**Rule interval** (paired bootstrap, ISO weeks as blocks, 2,000 resamples, seed 20261206):

| Country | Difference | Mean | 95% interval | Weeks | Entirely below 0 |
|---|---|---:|---|---:|---|
| FI | **G minus surge** | +0.076 | [+0.042, +0.110] | 206 | no |
| CH | **G minus surge** | +0.039 | [+0.019, +0.058] | 205 | no |
| FI | U minus surge | +0.063 | [+0.032, +0.093] | 206 | no |
| CH | U minus surge | +0.006 | [−0.010, +0.021] | 205 | no |

## Secondary measures (no rule)

**Four weeks ahead** (weeks 3–4, the h=4 backtest rows):

| Country | Rows | Surge model | No change | U | G | G − surge, 95% interval | U − surge, 95% interval |
|---|---:|---:|---:|---:|---:|---|---|
| FI | 592 | 0.583 | 0.852 | 0.625 | 0.620 | +0.037 [−0.010, +0.081] | +0.042 [−0.004, +0.086] |
| CH | 10,484 | 0.577 | 0.654 | 0.524 | 0.559 | −0.019 [−0.043, +0.005] | −0.053 [−0.075, −0.032] |

**10–90% band**: the realised two-week sum lies inside the band (the sum of the per-step 10% and 90% quantiles) in 76.6% (FI) and 75.1% (CH) of rows for `G`, and 78.1% / 79.6% for `U`, against 80% nominal. The bands are slightly too narrow, though summing per-step quantiles already makes them wider than a true band for the sum.

**Wastewater test cases** (Switzerland, direction of the canton's cases in two weeks; baselines read from `data/tslm/ww/baselines.json`):

| Cases | C (with wastewater) | G | U | LR cases | LR cases+WW lag7 | Surge model |
|---|---:|---:|---:|---:|---:|---:|
| flu A + flu B + SARS-CoV-2 (1,164) | 0.526 | 0.527 | 0.534 | 0.511 | 0.516 | 0.471 |
| RSV (388) | 0.686 | 0.686 | 0.687 | 0.543 | 0.569 | 0.247 |

Macro-F1. The wastewater covariate changes nothing measurable (C 0.526 against G 0.527; MAE 0.440 against 0.442). On direction, Chronos-2 is at or slightly above the logistic regressions, with no interval computed.

## Reading

- The surge model is better where the counts are large and the series long (national Finland, Swiss COVID). Chronos-2 is better on small, noisy series: Swiss canton flu, RSV, and the two Finnish pathogens where the surge model loses to "no change". There it behaves like a well-damped "little change" forecast.
- Its worst rows are COVID, in both countries and in every Swiss group. The COVID series start with the 2020–2022 waves, which are an order of magnitude above today's level.
- Giving the model all series at once (`G`) is worse than each series alone (`U`) in both countries, most of all on Swiss COVID. Cross-series information does not help here.
- The one interval below zero is `U` at four weeks in Switzerland (−0.053). That is a secondary measure picked out after seeing the results, so it is a lead for a new pre-registered test on weeks after 8 Dec 2026, not a finding.

## Compute

| What | Number |
|---|---|
| Download | 478 MB (`model.safetensors`), 119.5 M parameters; first run including download, import and load 9.5 s |
| Load time | 0.7 s on CPU (cached), 0.8 s to the GPU |
| Peak RAM | 0.83 GB (Finland) to 1.0 GB (Switzerland, 55 series) on CPU; 1.3 GB process RSS when using the GPU |
| Peak GPU memory | 470 MB (G, FI), 567 MB (G, CH), 996 MB (C, ~40 items of 56 variates per call) |
| Seconds per forecast, CPU (20 cores) | 0.011 s per series; one G call: 0.05 s (FI, 5 series), 0.59 s (CH, 55 series) |
| Seconds per forecast, GPU (RTX 4070 SUPER) | 0.0007–0.004 s per series; one G call: 0.019 s (FI), 0.039 s (CH) |
| Total run time | U and G for both countries on CPU: 4 min 54 s (about 24,000 series forecasts). C on GPU: 5 min 34 s, of which 85 s model time (the rest is building the covariates in Python). C on CPU was stopped after 240 of 1,552 cases because it was too slow (~30 s per weekly call of ~40 items in the smoke test, slower in the full run) |
| CPU vs GPU | the medians agree within 0.01% relative (10,594 G forecasts, 240 C forecasts) |
| Weekly production run, both countries | one G or U call per country on the newest week: under 1 s of model time on CPU, about 10 s including Python start-up, import and load. No GPU needed, no measurable cost on this machine |

So this project does not need serious compute: the model fits in 1 GB of RAM and a weekly run takes seconds on a CPU. The GPU only mattered for the 1,552-case covariate backtest.

## What I could not check

- Real-time data: the counts are today's revised counts (the newest week later grows 10–14%), the same for both models. A forecast made on the day would see smaller last weeks.
- The C covariate is a weekly mean of the samples at the 7-day cut. Other encodings (log scale, the 7-day trailing mean of `ww_cases`, several plants per canton) were not tried, by design.
- Chronos-2 fine-tuning, other context lengths, and `cross_learning=True` across series were not tried; the plan is zero-shot only.
- C ran on the GPU with torch 2.14.1+cu130, and U/G on the CPU with torch 2.15.0. The agreement check above covers the difference.

## Files and how to run

Chronos needs its own venv (not the main `.venv`). On Windows, put it on a short path, because torch's files exceed the 260-character limit inside a worktree:

```
python -m venv <venv>
<venv>/Scripts/python -m pip install "chronos-forecasting>=2.0" psutil
<venv>/Scripts/python -m experiments.chronos.backtest --variant G --country FI   # also U; CH; C
python -m experiments.chronos.score              # numpy only: data/chronos/results.json + tables
python -m evals --set tslm_chronos               # the stored row in evals/RESULTS.md
python -m unittest discover -s experiments/chronos -t .    # in the Chronos venv the Chronos leak test runs too
```

- `rows.py`: test rows with the surge model's per-row prediction, and the reproduction check (`python -m experiments.chronos.rows`). Standard library only.
- `backtest.py`: inputs (`context`, `ww_weekly`, `items_for_week`), the model wrapper with timing, resumable output to `data/chronos/pred_<variant>_<country>.jsonl` and `compute_*.json`.
- `score.py`: errors, the week-block bootstrap, bands, wastewater macro-F1.
- `test_backtest.py`: leak test, target formula, baseline reproduction.

`data/` lives in the main checkout (gitignored). `data/chronos/pred_C_CH.cpu_partial.jsonl` holds the 240 C forecasts from the stopped CPU run, kept for the CPU/GPU comparison.

## If one wanted to pursue it

Not as a replacement: it lost the pre-registered test in both countries. The open lead is U on small Swiss series and at four weeks. A follow-up would fix a new rule (for example, U against the surge model on Swiss canton flu at h=4) and score it only on forecast weeks after 8 Dec 2026. Integration would follow section 5 of the plan: a second forecaster behind a flag in `pipeline/forecast_surge.py`, run weekly on the CPU after BAG's Wednesday release, falling back to the surge model when Chronos returns nothing or a ratio outside 0.2–5. It would add about 1 GB of RAM, a 478 MB model file and torch to the pipeline's dependencies.
