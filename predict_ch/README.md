# predict_ch: Swiss shortage duration

Will this Swiss shortage still be running in 30 and in 90 days? Section 4.1 of the [transition plan](../docs/course/switzerland-plan.md).

**In short (8 Dec 2026):** the app answers with BWL's own announced end, read with its track record (`calibrated.py`): when BWL's date is more than 30 days away, 45 of 55 past reports were still short after 30 days; when it says the pack is back within the horizon, a third to a half were still short, depending on how the closures are labelled. A withdrawal is stated as a fact. The logistic model in `duration.py` was tested against that table and did not beat it on the 43 reports that were new in the window, so the app does not show it. It stays here as a tested alternative.

## Data

BWL's reporting office for vital human medicines publishes every report as open data: the cube `https://health.ld.admin.ch/fones/supply-disruptions` on LINDAS (SPARQL at `https://lindas.admin.ch/query`). It is the same data as the dashboard on bwl.admin.ch. There is one row per report per day since **12 Jun 2026**, with status (open/closed), GTIN, ATC code, start date, announced end, last update and BWL's remark. Closed reports drop out of the cube after about a week, so nothing before June 2026 can be recovered from it (what history exists elsewhere: [`docs/course/bwl-history.md`](../docs/course/bwl-history.md)).

As of 6 Dec 2026 the cube holds 161 daily snapshots and 179 reports, in four groups that do not overlap: **77 closed and back, 23 closed as withdrawn, 27 still open with a withdrawal remark, 52 open without one.** (An earlier version said "77 back, 50 withdrawn, 79 open", which adds to 206: the 27 were counted twice.) 107 of the 179 were already running on the first day, so their start is not observed; only 72 are new reports, and 43 of those can be scored at 30 days. 19 reports left the cube without a closing row (16 of them withdrawals). That's far fewer than the 400 the plan hoped for. About 12 new reports arrive per month.

```
make ch-fetch-daily                            # = .venv/Scripts/python -m predict_ch.fetch_bwl, once a day
.venv/Scripts/python -m predict_ch.duration    # labels, baselines, model, backtest → data/ch/duration_backtest.json
.venv/Scripts/python -m predict_ch.calibrated  # the calibrated-date table the app shows, label sensitivity run; writes nothing
```

### Our copy of the cube (ARC-88)

The cube forgets: a closed report drops out after about a week, and our copy already has a 15-day hole (28 Oct – 12 Nov 2026). So the download keeps everything (`predict_ch/fetch_bwl.py`):

| Where (all under `data/ch/bwl/`, gitignored) | What |
|---|---|
| `frozen-2026-12-06/` | The download of 6 Dec 2026, read-only. **Every backtest on record reads this copy by default** (`predict_ch/bwl_data.py`; `duration.py`, `early_warning/panel.py`, `substances.py`, `structure.py`, `tools/model_audit_ch.py`), so the numbers in the READMEs and the audit reproduce whatever arrives later. |
| `daily/<date>/` | Each day's download as the endpoint returned it (gzip, about 1.3 MB a day), with a `COMPLETE` marker. |
| `supply_disruptions.csv`, `products.csv` | The running copy: every observation ever downloaded, keyed by its `obs` URI, plus `first_fetched` and `last_fetched`. A report that leaves the cube stays, with the last day we saw it. A gap stays a gap. `--rebuild` recreates it from the frozen copy and the daily copies. |

A second run on the same day downloads nothing and changes nothing. The live products read the running copy without being told: the stock-up list command (`python -m early_warning.stockup`, which prints the copy and the last snapshot day it used) and the resolver. Anything else that needs today's data (the prospective layer 2b scoring, a backtest on new weeks) must say so: `BWL_DATA=live` (PowerShell: `$env:BWL_DATA="live"`).

**Scheduling (the owner's step).** On Windows, create a daily task with `schtasks /Create /SC DAILY /ST 07:30 /TN shortcast-bwl-daily /TR "cmd /c cd /d <main checkout> && .venv\Scripts\python -m predict_ch.fetch_bwl >> data\ch\bwl\fetch.log 2>&1"`, on a machine that is on every morning (a missed day only costs something if a closed report leaves the cube before the next run, so a few missed days are fine, a missed week is not). Back up `data/ch/bwl/` as a whole, at least `frozen-2026-12-06/` and `daily/`, since the running copy can be rebuilt from those two with `--rebuild` and nothing else can bring them back.

## Label choices

- A report that closes as a **withdrawal or discontinuation** ("Marktrückzug", "Vertriebseinstellung") counts as *still short*. The pack never comes back, so for a pharmacist it isn't resolved.
- A row is only used when its whole 30- or 90-day horizon lies inside the data. Keeping rows that resolved early while dropping those still open biased the first run towards short shortages.
- Each report counts once. Rows are weighted 1 / (rows of that report) in training and in every score.

## What counts as "back in supply": label sensitivity (ARC-86)

Written on 8 Dec 2026, before the sensitivity run, and committed alone. The model audit ([section 2](../docs/course/model-audit-switzerland.md#2-duration-model)) found that 27 of the 77 reports labelled "back" closed with a remark other than "available", and that 19 reports left the cube without a closing row.

**Today's labels** (`duration.rows`): back = the report closed with any remark that is not a withdrawal. A report that vanished without closing is unknown after the day it was last seen.

**Main variant of the sensitivity run:** a report counts as back only if it closed with a remark of the kind `available` ("Wieder lieferbar", "aktuell lieferbar"; `remark_of` on its first closed row). The closing-remark kinds are: 50 available, 23 withdrawal, 11 other supplier, 6 stockpile, 4 other, 3 limited, 2 clarifying, 1 foreign pack. The 27 closures without an `available` remark and the 19 reports that vanished are

- **variant 1:** dropped, the whole report;
- **variant 2:** counted as still short (a vanished report as open until the last snapshot).

Withdrawals are "still short" in every variant and are reported apart, as a fact. Nothing else changes: the same weekly rows, the same horizon rule, each report counting once.

**Reported:** the calibrated-date rates (BWL's date after the horizon, before the horizon) at 30 and 90 days under today's labels and both variants, each with the number of reports behind it and a 90 % interval from a bootstrap over reports (2,000 resamples, seed 20261206).

**Reading rule:** if a rate moves by more than 10 points between today's labels and either variant, the app shows the range, not one number.

### Result (run on 8 Dec 2026, BWL data to 6 Dec 2026)

`python -m predict_ch.calibrated` (about two seconds, writes nothing). Share still short, 90 % interval in brackets, then the reports behind it (each report counts once in total, split over the buckets its weeks fell in, so the counts are rounded weights).

| Still short after | BWL's date | Today's labels | Variant 1: dropped | Variant 2: still short | Largest move | App shows |
|---|---|---|---|---|---|---|
| 30 days | after the horizon | 82 % (76–88), 55 | 86 % (79–92), 40 | 89 % (84–94), 55 | 7.4 pts | one number: 45 of 55 |
| 30 days | before the horizon | 33 % (25–42), 42 | 28 % (18–38), 29 | 51 % (40–61), 42 | **18.0 pts** | range 28–51 % |
| 90 days | after the horizon | 76 % (64–86), 25 | 87 % (78–95), 21 | 89 % (82–96), 25 | **13.3 pts** | range 76–89 % |
| 90 days | before the horizon | 17 % (9–24), 56 | 15 % (7–24), 36 | 46 % (36–57), 57 | **29.8 pts** | range 15–46 % |

Withdrawals, as a fact: every report with no announced date was a withdrawal and stayed short, 44 of 44 at 30 days and 41 of 41 at 90 days under today's labels (28 and 25 in variant 1, which drops the 16 withdrawals that left the cube without a closing row).

How to read it:

- **"Not yet" holds; "back by then" depends on the labels.** When BWL's date is more than 30 days away, four in five packs were still short after 30 days under every label choice (82–89 %). When BWL's date says the pack is back within the horizon, the share still short is 33 % or 51 % at 30 days depending on whether a closure with "order from another supplier", "stockpile release" and the like counts as back. The label question moves the "before" rates most, which are exactly the rates a pharmacist would act on.
- **Variant 1 barely moves anything** (−5 to +11 points); variant 2 moves three rates by 13 to 30 points. Dropping the doubtful reports and counting them as "back" give similar shares; counting them as still short is the pessimistic bound.
- **So the app shows the range** for the three rates that moved, as the rule says, and one number for "date after 30 days".
- Of the 19 reports that vanished without closing, 16 had a withdrawal remark while open: BWL's cube drops withdrawals without a closing row as often as it closes them.
- Three reports carry BWL's placeholder end date (2030); the table puts them under "after the horizon", as `duration.fit_predict` does.

## Result (6 Dec 2026)

Cross-validation keeps chemical subgroups (ATC level 4, e.g. J01CR) on one side. The 90% interval is a bootstrap over reports.

**Read this table with the next one.** 44 of the 141 reports at 30 days are withdrawals, which the label rule sets to "still short", and they are exactly the 44 reports without an announced date. So "no date means 100% still short" is the label rule read back, and the "date as written" column gives these reports 0.5, which no pharmacist would do after reading "Marktrückzug". The headline gain over the date as written comes mostly from there.

| Still short after | Reports | Trust the date as written | Age-band table | Announced date, calibrated | **Model** | Model gain vs calibrated date (90% CI) |
|---|---|---|---|---|---|---|
| 30 days, all reports | 141 | Brier 0.246, AUC 0.75 | 0.186, 0.64 | 0.125, 0.84 | **0.120, 0.89** | −0.009 … +0.019 |
| 30 days, no withdrawals | 97 | 0.244, 0.75 | 0.240, 0.54 | 0.182, 0.71 | **0.177, 0.80** | −0.016 … +0.026 |
| 90 days, all reports | 122 | 0.209, 0.84 | 0.228, 0.64 | 0.110, 0.88 | **0.107, 0.92** | −0.024 … +0.028 |
| 90 days, no withdrawals | 81 | 0.189, 0.78 | 0.205, 0.69 | 0.168, 0.71 | **0.140, 0.87** | −0.009 … +0.066 |

What the table above hides (model audit, [section 2](../docs/course/model-audit-switzerland.md#2-duration-model); all recomputed, Brier score, lower is better):

| Check | Date as written | Calibrated date | Model |
|---|---|---|---|
| 30 days, all 141 reports (the headline) | 0.246 | 0.125 | 0.120 |
| The same, with a withdrawal remark read as "stays short" in the written-date baseline | **0.172** | 0.125 | 0.120 |
| 30 days, 97 real shortages (no withdrawals) | 0.244 | 0.182 | 0.177 |
| 30 days, 43 new reports, first week seen | 0.163 | **0.119** | 0.159 |
| 30 days, 43 new reports, all their weeks | 0.229 | **0.162** | 0.170 |
| 90 days, 24 new reports, first week seen | **0.177** | **0.148** | 0.200 |
| Time split, 77 test reports that were also in training (older weeks) | 0.265 | 0.097 | **0.072** |
| Time split, 26 test reports not in training | 0.269 | **0.180** | 0.204 |

The model's gain sits in long-running reports it has already seen in earlier weeks. On new reports, which is where a forecast matters, the calibrated date is as good or better (model minus calibrated date on new reports, 30 days: −0.041 to +0.026).

Time split, 30 days (train on labels known by 15 Sep, test on 18 Sep–23 Oct, 103 reports): model 0.106, calibrated date 0.118, age-band table 0.151, date as written 0.266. The gain against the age-band table is clear (+0.021 … +0.073). Against the calibrated date it is not significant (−0.009 … +0.035).

Calibration at 30 days: the model predicts 0.27, 0.65 and 0.96, and the observed shares are 0.27, 0.67 and 0.94. That's within 2 points in each band. At 90 days the middle band (14 reports) is off: 0.68 predicted vs 0.42 observed.

**Verdict (revised 8 Dec 2026, after the model audit):**

- **BWL's date, read with its track record, is the forecast.** At 30 days: a date more than 30 days away means 82% still short (55 reports); a date within 30 days or already past still means 33% (42 reports; 28–51% depending on the labels, see the sensitivity run above). At 90 days: 76% (25 reports) and 17% (56). Report counts are report weights: each report counts once in total, split over the buckets its weeks fell in.
- **Withdrawals are a fact, not a forecast.** Every report without a date is a withdrawal; the app says "withdrawn from the market; no return is announced" with no percentage.
- **The model does not beat the table where it matters.** On the 43 reports that were new in the window, at the first week each was seen: table 0.119, date as written 0.163, model 0.159. Its gain on the full table comes from reports it had already seen.
- **Reading BWL's date literally is still the worst option,** but by less than the headline row suggests: 0.172 against 0.125 once a withdrawal remark is read as "stays short", not 0.246.
- **What we ship:** the calibrated-date table (`calibrated.py`), with the range where the label choice moves a rate by more than 10 points, and the new-report figures as the stated accuracy. The model stays in `duration.py` and is rerun with `python -m predict_ch.duration`; it would replace the table only if it beats it on new reports.

## Strongest drivers (30 days)

Days left to the announced end (+), no announced date (+), withdrawal remark (+), start date still in the future (+), announced date already passed (+). Remarks "order from another supplier", "stockpile release" and "foreign pack" point to an earlier return (−).

The dosage form, which was the strongest signal in Finland, barely matters here. 113 of BWL's 179 reports are injectables, so the forms barely vary.

## Limits

- 179 reports from six months, and vital medicines only (about 330 substances). Every interval is wide.
- The cube has no snapshots for the 15 days before 12 Nov 2026, which blurs a few closing dates.
- drugshortage.ch's closed reports since 2015 would multiply the labels, but they need a licence (plan, section 3).
