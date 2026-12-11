# Model audit, Finland (ARC-82)

Audit date: 8 December 2026. Read-only: no model, label, eval case, product file or database row was changed, and
nothing was published. Code read at `main` 2cd8133. The live database was read through a read-only session
(`default_transaction_read_only = on`).

Every number below is marked **[R]** (recomputed in this audit) or **[C]** (copied from a file or from the live
`model_run` rows). The scripts are in [`docs/course/model_audit_fi/`](model_audit_fi/); the last section says how to
run them.

## Verdicts

| Model | What the app says | What the evidence supports | Verdict |
|---|---|---|---|
| **Slip** (will the announced return date move later; `predict/`, live run 18) | "{p} chance it comes later", a "We expect" return date, "Return date off by 140 days" against 194 | The ranking is better than chance: AUC 0.74, 95% range 0.65 to 0.81 [R]. The chances are calibrated up to 70% on one May-to-December window. It barely beats "look at the dosage form" on Brier (0.157 against 0.158) [R]. The 140-day figure compares with another announced date, not with a real return | **Usable with a stated limit**: a risk ranking for one half-year window, not a date forecast |
| **Onset, ranking** (will a pack go short within six weeks; live run 17) | "Our list of the 100 riskiest packs held 13 of the 160 that then went short. The usual rule of thumb held 4." | The model ranks better than the rule of thumb on AUC (0.75 against 0.66 in every recent window [R]; 0.77 against 0.69 on the 31 shortages that appeared after publication [R]). The count "13" is one draw: single training seeds give 5 to 18 [R], and over 13 weekly test dates the average is 6 against 5 for the rule [R] | **Usable with a stated limit** as a ranking; the "13 against 4" count is **not supported** |
| **Onset, lead time** | "21 days. Half of the shortages on our list were there at least this long before Fimea announced them." | All 160 shortages in the test window have a median of 21 days; a random list gives 21 [R]. The number is set by the test window | **Not supported** |
| **Onset, chance and risk level** | "{p} chance of a shortage in 6 weeks", levels Low / Watch / High, "95% range" on the outlook | The calibration step is not tested by the code. Emulated one window earlier, it predicted 110 shortages where 160 happened and put no pack in "High" [R]; the live run puts 819 packs (10%) in "High" [C]. In the five days since publication the levels did order the packs correctly [R] | Levels: **usable with a stated limit** (an order, not a percentage). The percentage and the 95% range: **not supported** |
| **Onset, "no lookahead"** | "with no lookahead: the model sees only what was published before the cutoff" | The backtest is rebuilt from the 3 December file. Fimea removes ended shortages: 35 of 742 rows left the file in five days [R] | **Not supported** (ARC-19 still holds) |
| **Illness wave** (flu, RSV, COVID two weeks ahead) | "Illness outlook for Finland, two weeks", a ratio per illness | Walk-forward over seven seasons, error 0.298 against 0.451 for "no change"; it wins in every season [R]. COVID is weak (9 of 18 surges, precision 0.43) [R] | **Sound** for flu and RSV; **usable with a stated limit** for COVID |
| **Sell-out date and order quantity** (`web/lib/surge.ts`) | "demand ×u over the next two weeks, so stock lasts N days" | The step from illness to sales uses assumed factors (the code says "assumed" for four of five categories). No sales data has ever tested it | **Not supported** as a forecast; fine as a labelled what-if |
| **Marketplace API** | `in_shortage` and the last ten signals | No prediction is returned | Nothing to audit |

Two facts apply to every row:

- **The live data is five days old.** The database holds one Fimea snapshot (3 December) and every model run is dated
  3 December [C]. Since then 32 new shortages appeared and 35 ended [R]; the app shows neither. The illness forecast
  covers 30 November to 13 December, so it will have expired by the presentation on 16 December unless `make surge`
  is run again.
- **The live onset run cannot be reproduced from `main`.** Run 17 was written by `pipeline/forecast_heavy.py`
  (`params.script`) [C], a file that exists only on the unmerged branch of PR #4. The track-record page says
  "Recomputed by `pipeline/forecast_onset.py`".

## 1. Slip forecast

**What it predicts and for whom.** For a pack that is short now, the chance that the announced return date moves
later by more than 14 days, and a "realistic" return date (the announced date plus a typical slip when the chance is
50% or more). The pharmacist uses it to choose between bridging the gap (30 days or less), switching pack or strength
(up to 90 days) and asking for a new prescription (longer). The live run scored 666 packs and flagged 53 [C].

**Data.** 431 announced end dates on 296 Pharmaca Fennica pages; 106 slipped (25%) [R, matches the README]. All but
one "before" capture is from May 2026 and every "after" capture is from 3 December 2026 [R], so there is one period
and one pair per page. The 431 rows fall into 209 substance groups, and only 53 groups contain a slip [R]. Packs of one
product move together, so the sample behaves more like 53 positives than 106.

**Is that enough for what the app claims?** Enough to say "some kinds of shortage slip more often". Not enough for a
percentage per pack to two digits, and not for anything above 70% (7 rows, 3 slipped [R]).

**How it is tested.** Ten-fold cross-validation grouped by active substance, which is the right grouping. The company
feature is computed from the training folds only (`predict/model.py:101`, `:123-131`). No time split is possible
with one capture pair, and the README says so. L2 was chosen on the same data (also stated).

**Recomputed.** `make slip-backtest` gives Brier 0.1567, AUC 0.741, base rate Brier 0.1879, 52 flags with 65%
precision, date error 140 against 194 days [R]. All match the README, `docs/DECISIONS.md` and live run 18. New in this
audit [R]:

| Check | Result |
|---|---|
| AUC, 95% range (bootstrap over substance groups) | 0.65 to 0.81 |
| Brier gain over the base rate, 95% range | 17% (5% to 28%) |
| Precision of the "likely to slip" flag, 95% range | 42% to 87% |
| "Dosage form only" (no model) | Brier 0.1583, AUC 0.68 |
| "Slow-release or not" (no model) | Brier 0.1588, AUC 0.60 |
| AUC with the 79 slow-release rows removed | 0.63 |
| Slow-release rows | 79 rows, 48 of the 106 slips; 13 of them from the quetiapine group |

So most of the skill is one fact: slow-release products slipped in this window (61% against 11% for plain tablets [C]).
That may be a lasting pattern or one long quetiapine and galantamine shortage. One window cannot tell.

**Three things the backtest does not show.**

1. *The date error is measured against another announcement.* The "truth" for the 127 still-short packs is the end
   date shown on 3 December, and all 127 of those dates were still in the future [R] (`predict/backtest.py:125-128`).
   The 140-against-194 comparison says the model is closer to the *next announced date*, not to the real return.
2. *The live features are not the training features.* Training reads alternatives from the Pharmaca Fennica page; the
   live run rebuilds them from the register (`predict/register.py:24-38`). "Same-substance product available" is true
   for 42% of training rows and 78% of live packs [R]. The model gives that feature a negative weight, so live chances
   are pushed down by a definition change. 95 of 666 live packs belong to a company with no label [R].
3. *A pack past its announced date gets 97%* (`predict/estimator.py:165-168`). No label supports that number: only one
   training row was overdue at capture [R]. It applied to no pack on 3 December [C]; with stale data 9 packs are now
   past their date [C].

**First real out-of-sample check [R].** Of the 634 scored packs still in Fimea's file on 8 December, 32 had their end
date moved more than 14 days later in five days. The model's chance for those averaged 0.30 against 0.24 for the rest
(AUC 0.63). Of the 53 flagged packs, 5 moved (9% against 5% overall). Of 12 packs due back between 3 and 7 December,
10 came back. This points the same way as the backtest, weaker, on a small sample.

**Claim against evidence.**

| App text | Evidence |
|---|---|
| "{p} chance it comes later" (`web/lib/i18n.ts:136`) | Calibrated in cross-validation up to 70% (10% → 11%, 21% → 21%, 37% → 37%, 60% → 69%) [R]. The window is fixed by the data, about four to seven months, and the app does not state it |
| "How far off the date is: 140 days against 194" (`web/app/track-record/page.tsx:231-236`) | Measured against the date announced later, see point 1 |
| "We expect" date on the pack page | The announced date plus a median slip of about seven months, bounded by the capture gap. 23 of 280 packs that had come back were pushed past the day they were already back [R] |

**Verdict: usable with a stated limit.** Smallest fix: say "more likely than average to move" and show the level
(low, uncertain, likely) in place of a percentage, cap at 70%, and rename the date-error card to "closer to the next
announced date". The real fix is more labels over more periods, which the daily Fimea file gives for free (fix 1).

## 2. Onset forecast

**What it predicts and for whom.** For a pack that is on the market and not on Fimea's list, the chance that a
shortage starts within 42 days. The pharmacist is meant to order earlier or line up an alternative. The app shows it
as a percentage, a level (Low under 3.5%, Watch to 6%, High above; `web/components/shelf/risk.ts`) and a top list.

**Data.** One copy of Fimea's shortage file (742 rows, 3 December) and the register of the same day. Test window:
8,341 eligible packs, 160 positives (1.9%). The live run trained on 84,296 pack-windows with 479 positives [C]; the
code on `main` trains on 25,271 with 225 [R].

**How it is tested, and what is wrong with it.** Past dates are rebuilt from today's file by filtering on the
notification date. This is not a record of what was public then:

- Fimea removes a shortage when it ends. In five days 35 of 742 rows disappeared, 19 of them shortages that had
  started in the previous six weeks [R]. Of the 228 shortages that started in the last 42 days, 77 were announced as
  shorter than 42 days; of the 112 that started 42 to 84 days ago, none [R]. Short shortages are missing from every
  older window. The test dates show it: 160 positives at the newest cutoff, 66 twelve weeks earlier [R].
- A row's notification date is not the day it became public. Of the 32 rows added since 3 December, 9 carry a
  notification date from 9 October to 2 December [R]. The backtest treats them as known from that date.
- Register fields (on the market, substitution group, company) are today's values.

**Recomputed [R]**, test cutoff 22 October, from a read-only dump of the three tables the script loads:

| Run | AUC | Top-100 hits of 160 | Median "days before notice" |
|---|---|---|---|
| Live run 17 as stored [C] | 0.755 | 13 | 21 |
| Same configuration, rerun (10 seeds averaged) | 0.755 | 13 | 21 |
| Same configuration, each seed alone | 0.73 to 0.75 | 5, 7, 10, 11, 11, 12, 13, 13, 15, 18 | |
| `main`'s `forecast_onset.py` as written (with Keenable signals) | 0.767 | 8 | 12 |
| `main`'s script without the signal features | 0.707 | 12 | 17.5 |
| Rule of thumb ("same substance already short") | 0.661 | 3 or 4 (ties) | 25 |
| Random list | 0.50 | 1.9 | 21 |

Where this differs from what is written:

- **README** ("AUC 0.71 vs 0.66; 12 of 160; baseline 4; median 17.5 days"): this is `main`'s script before any signal
  was in the database. Run today, the same script gives 0.767, 8 and 12 days. The README numbers describe neither the
  current code nor the live run.
- **App**: shows run 17 (13 of 160, 21 days).
- **The count is noise.** One training seed gives 5 hits, another 18. A bootstrap over the test packs gives 3 to 14
  for `main`'s model, and the gap to the rule of thumb runs from −1 to +11.
- **Over 13 weekly test dates** (30 July to 22 October), `main`'s script averages 6.1 hits, the same model without
  signals 4.8, the rule of thumb 4.8, a random list 1.1. In the four oldest windows the rule of thumb wins. AUC is
  steadier: 0.75 against 0.66.
- **Lead time.** Every positive is by construction notified after the cutoff and starts within 42 days. The median
  over all 160 is 21 days; random lists give 21 (5th to 95th percentile 6 to 36). The model's own lists give 12 to 21,
  no better than random. Also, Fimea publishes a shortage up to two weeks before it starts (32 rows in today's file
  are flagged as not yet started [R]), and 53% of the positives were notified on or after the day they started [R].
- **Label.** 198 eligible packs received a Fimea notice in the window. 160 count as positive; 27 are negative because
  they start later than 42 days, and 11 because they had already started unannounced [R] (`forecast_onset.py:108`).

**Keenable signals.** 80% of the substance-linked signals are about substances that are short today [R], because the
search starts from today's shortages (`pipeline/keenable_signals.py:35-43`). Packs with a signal went short 3.4% of
the time against 0.8% without [R], and the signal count alone scores AUC 0.67. Adding the signal features raises AUC
(0.71 to 0.77) and lowers the top-100 hits (12 to 8), which is what a feature that marks "we searched this because it
is short now" would do. The live run excluded them: its model selection chose the feature set without Keenable, and
its own ablation shows 6 hits with signals against 13 without [C]. **So the live onset forecast uses no Keenable
signal**, while the README says "gradient boosting on register, contagion and Keenable features".

**The published chance.** The probability comes from Platt scaling fitted on one model and applied to another
(`forecast_onset.py:166-173`), and no code checks it. Emulated one horizon earlier with `main`'s script (fit as if
"today" were 22 October, then compare with what happened): 110 shortages predicted, 160 observed; every pack below 6%;
138 packs in "Watch" with 4.3% observed against 1.9% for the rest [R]. The live run puts 1,255 packs in Watch and 819
in High and expects 208 new shortages [C]. One run of the method puts no pack in "High" and the other 819, so the level
thresholds are not stable.

**First real out-of-sample check [R].** 31 forecast packs appeared in Fimea's file between 3 and 8 December:

| | Packs | New shortages in 5 days |
|---|---|---|
| Low | 6,170 | 12 (0.19%) |
| Watch | 1,255 | 9 (0.72%) |
| High | 819 | 10 (1.22%) |

AUC 0.77 (95% range 0.70 to 0.84) against 0.69 for the rule of thumb; the difference ranges from −0.01 to +0.18. The
top 100 held 4, the rule of thumb 1, a random list 0.4. This is the best evidence the model has, and it is honest:
the forecasts were stored before the outcome existed. It is 31 events.

**Claim against evidence.**

| App text | Evidence |
|---|---|
| "held 13 of the 160 … The usual rule of thumb held 4." (`track-record/page.tsx:122-124`) | 5 to 18 depending on the seed; 6 against 5 on average over 13 dates |
| "21 days … before Fimea announced them" (`:146-147`) | Random list: 21 days |
| "with no lookahead" (`:172-173`) | Rebuilt from one file; ended shortages are gone from it |
| "Keenable signals available: 5,677" (`:181`) | True, and the model does not use them |
| "{p} chance of a shortage in 6 weeks" (`i18n.ts:136`) | Calibration step untested; an emulation was 31% too low |
| "95% range" on the outlook (`web/lib/insights.ts`, `sd: 1.96 * sqrt(variance)`) | Treats packs as independent and the chances as exact. Neither holds: shortages cluster by substance and company |

**Verdict.** Ranking: usable with a stated limit. Count, lead time, percentage, "no lookahead": not supported.
Smallest fix: on the track-record page show AUC with its range and "about N times a random list" (PR #4 commit
b449faf already does this), delete the days card and the "no lookahead" sentence, and show the level without the
percentage.

## 3. Illness wave

**What it predicts and for whom.** For flu, RSV and COVID, lab-confirmed cases in the next two weeks divided by the
last two. The shelf uses it to warn of a wave and to move sell-out dates.

**Data.** THL's weekly register, 466 weeks per illness from January 2018 to the end of November 2026 [R]. The backtest
scores 598 in-season weeks across three illnesses and seven seasons, with 125 surge events [R].

**How it is tested.** Walk-forward by season: the model for a season is fitted on earlier seasons only, and the
seasonal term uses earlier seasons only (`pipeline/surge_model.py:104-121`, `:212-216`). There is no leak of the
target. Three baselines. Two limits: the file holds final, revised counts, so late reporting is not tested (the README
says so), and the thresholds (1.25, 50 cases, smoothing 5) were set on the same seven seasons.

**Recomputed [R]** with `make surge-backtest` on the committed file: error 0.298 against 0.451 ("no change"), 0.391
(last year's pattern) and 0.339 (growth only); 94 of 125 surges caught at precision 0.69. These match the README and
live run 13 exactly. By season:

| Season | Weeks | Model | No change | Growth only |
|---|---|---|---|---|
| 2019/20 | 79 | 0.493 | 0.687 | 0.556 |
| 2021/22 | 99 | 0.350 | 0.498 | 0.342 |
| 2022/23 | 99 | 0.227 | 0.410 | 0.256 |
| 2023/24 | 99 | 0.308 | 0.454 | 0.373 |
| 2024/25 | 99 | 0.221 | 0.362 | 0.272 |
| 2025/26 | 99 | 0.233 | 0.360 | 0.276 |
| 2026/27 (so far) | 24 | 0.278 | 0.369 | 0.356 |

The model beats "no change" in all seven seasons and "growth only" in six. By illness: flu 51 of 61 surges at
precision 0.75, RSV 34 of 46 at 0.71, COVID 9 of 18 at 0.43 [R].

**What is not tested: the step to the shelf.** `web/lib/surge.ts` turns the illness ratio into demand with a factor
per category. The file's own comments call four of the five factors "assumed"; the fifth (macrolides, 0.17) hangs on
an illness the model does not forecast. For prescription paracetamol and ibuprofen the code notes that Kela data gives
0.06 while the app uses 0.5 for the over-the-counter packs. The county view applies the national model to counts as
low as 1 to 48 cases [C]; the 50-case floor holds most of them flat, which is the right behaviour.

**Claim against evidence.**

| App text | Evidence |
|---|---|
| "Illness outlook for Finland, two weeks" with a ratio | Supported for flu and RSV |
| "demand ×u over the next two weeks, so stock lasts N days instead of M" (`surge.ts:101`) | The ×u is an assumption multiplied by a forecast. No sales series has tested it |

**Verdict: sound** for the flu and RSV outlook, usable with a limit for COVID. The sell-out date is not supported as a
forecast. Smallest fix: one line next to the date, "assumes fever medicines sell about half as much more as illness
rises; not measured", and mark COVID alerts as less reliable.

## 4. Other numbers a Finnish user sees

- **Shelf risk score 0 to 100** (`web/components/shelf/risk.ts`): a fixed mapping of the onset chance (and, for short
  packs, 80 plus 20 times the slip chance). It inherits the onset calibration problem; the cut points 3.5% and 6% were
  chosen by hand. The five-day check supports the order of the levels.
- **Outlook chart** (`web/lib/outlook.ts`, `insights.ts`): sums of the chances above. See the "95% range" row.
- **Marketplace API** (`web/lib/marketplace.ts:108-123`): returns `in_shortage` and signals. No model output.
- **Keenable news on a pack**: extracted events with a verbatim-quote check. Not a prediction. The check still
  compares against a 700-character snippet only (`pipeline/extract.py:131`).

## 5. Known findings: do they still hold on `main`?

| Issue | Status today | Evidence |
|---|---|---|
| **ARC-19** onset backtest rebuilt from today's snapshot | **Holds.** | `forecast_onset.py:50` still reads only `shortage_current`. The database has one snapshot date [C]. 35 of 742 rows left the file in five days [R] |
| **ARC-20** "17.5 days" is set by the label window | **Holds**, and the number on the live page is now 21. | All positives: median 21; random lists: 21; rule of thumb: 25 [R]. Label line `:108` unchanged. One test date unchanged on `main`; the live run (from PR #4's script) has four dates and a bootstrap |
| **ARC-20** calibration mismatch | **Holds.** | `:166-173` unchanged; emulation 110 predicted against 160 [R] |
| **ARC-21** Keenable signals can leak the outcome | **Holds for `main`'s script; does not affect the live run.** | Search order `keenable_signals.py:35-43` unchanged; 80% of signals on substances short today [R]; live run 17 uses `no_keenable` [C] |
| **ARC-21** quote check on the snippet only | **Holds.** | `extract.py:131` |
| **ARC-22** slip model: false "available" labels, fold and time leakage | **Holds in the file, harmless in the app.** | `pipeline/forecast_slip.py:46`, `:108`, `:134` unchanged, but the script is parked and the trigger of migration 0007 rejects its runs. The live slip run comes from `predict/`, which does not have these faults. One sub-point no longer applies: the Fimea file has no open-ended rows (0 of 742 with an empty end date [R]) |
| **ARC-24** 64 pairs, 92% slip rate | **Closed** by `predict/` (431 pairs, 25%). | Recomputed above |
| **ARC-26** Time Machine history covers about 100 packs; two parsers | **Partly improved, still holds.** | `keenable_timemachine` rows: 310 on 224 packs (was 131 on about 100) [C]. Across all Keenable sources only 53 packs have two or more distinct end dates [R], so this history still cannot train a model. Both parsers still exist (`pipeline/keenable_history.py:39-60`, `predict/pf_parse.py`) |
| **ARC-13** review of the first push | Umbrella issue; its forecast sub-issues are the rows above. The tables it listed as missing from migrations still are: `keenable_monitor`, `keenable_monitor_result`, `manufacturer_search`, `product_manufacturer`, `site_event` exist in the database [C] and in no migration on `main` |

## 6. PR #4 (`origin/shortcast-data-fixes`, not merged, conflicts in six files)

| Part | On `main`? | Worth porting for the models? |
|---|---|---|
| Return-date history fixes: flattened Time Machine text, strict strength-and-size matching, "listed as available" readings | **Yes.** `pipeline/keenable_history.py` is identical on both branches | Nothing to do |
| `signal.via = timemachine` (migration 0004) | **Yes** | Nothing to do |
| `pipeline/forecast_heavy.py`: several test dates, model selection on older dates only, seed averaging, bootstrap ranges, random-list comparison, signal ablation | **No, and the live onset run was made with it** | **Yes, first.** Without it nobody can rerun what the app shows. Port the file and the split of `FEATURES` into `BASE_FEATURES` and signal features in `forecast_onset.py`. Run it with `--dry-run` only until the team agrees |
| Track record shows lift over a random list in place of warning days (commit b449faf) | **No.** `main` shows the days card again | **Yes.** It is the fix for the lead-time claim. `web/lib/insights.ts` on `main` already reads `ci95` and `random` from the run |
| Wider training history (10 fortnightly cutoffs) | Only inside `forecast_heavy.py` | Comes with it. Note that older cutoffs have fewer surviving positives (ARC-19) |
| Richer signal features (official, countries, domains, trend, kind) | **No** | **Not now.** The selection step rejected signal features, and they carry the selection leak. Revisit after signals are searched for all substances as of each cutoff |
| Time Machine backfill mode (`--tm-only`, `--offset`, `--threads`) | **No** | Useful later, for the same reason. Costs Keenable quota |
| Keenable Monitors (`pipeline/keenable_monitors.py`, migration `0007_keenable_monitor.sql`) | **No.** The tables exist in the database without a migration, and the PR's migration number collides with `0007_slip_publisher.sql` | Port the migration under a new number so the schema is reproducible. Not a model input |
| Slip: episode labels and the "observed rate" fallback in `forecast_slip.py` | **No** | **Obsolete.** The script is parked and `predict/` replaced it |
| CREEM reconcile job, `creem_listen.py` | **No** | Not a model matter; the billing owner decides |
| Verda scripts (`infra/verda/`) | **No** | Optional; the heavy run took 155 seconds on a laptop [C] |
| `docs/STATUS.md` | **No** | Superseded by Linear and this document |

## 7. Fixes, ranked

| # | What to do | Expected effect | Effort | Opus agent from a brief? |
|---|---|---|---|---|
| 1 | **Keep every daily copy of Fimea's shortage file, starting today, and backfill from the Internet Archive** (34 copies: one from November 2024, then every one to four days since 15 September 2026 [R]). Store them as `shortage_snapshot` rows with their real dates | Removes ARC-19. Gives true "appeared on the list" labels and true end-date changes: 35 end dates moved by more than 14 days in five days [R], so a month yields more slip labels than the 106 the model has now | Half a day | Yes. `make fimea` already stores a snapshot per day; the backfill is a loader for dated files. The first production load needs a person's OK |
| 2 | **Run the pipeline before 16 December** (`make fimea`, `make surge`; the onset and slip publish steps as the owners decide) | The app stops showing 3 December data and an expired illness window | An hour | No: it writes to the live database and the slip run is Benni's (ARC-24) |
| 3 | **Correct the track-record page and the README**: range and random-list lift in place of "13 of 160" alone, delete the days card and "no lookahead", name the script that made the run, replace the README's 0.71 / 12 / 17.5 | Removes the three unsupported claims | Two to three hours | Yes |
| 4 | **Port `forecast_heavy.py` to `main`** with a seed-averaged, multi-date headline (mean over the test dates, not the newest only) | The live run becomes reproducible; the headline stops moving between 5 and 18 | Half a day | Yes, dry run only |
| 5 | **A standing scoreboard**: score each published run against later Fimea files, as `prospective.py` does for five days | Real out-of-sample evidence that grows daily; by 16 December about 80 new shortages | Half a day after fix 1 | Yes |
| 6 | **Onset label and eligibility**: positive when a row *appears* in the file within 42 days; use the file's "not yet started" flag; drop the notification date as a proxy for publication | The forecast answers the question the app asks | One day after fix 1 | Yes |
| 7 | **Slip display**: level in place of percentage, cap at 70%, rename the date-error card, state the window ("over the next four to seven months"), remove the 97% rule or mark it "past its date" | Claims match the evidence | Two hours | Yes, with Benni's agreement |
| 8 | **Slip model on file history**: labels from daily end-date changes; report "dosage form only" as a baseline; align the live alternatives features with the training ones | A model tested across time, with far more labels | Two days, after three or more weeks of fix 1 | Yes for the code; the publish stays with Benni |
| 9 | **Sell-out wording**: state the assumption next to the date; mark COVID alerts | Honest what-if | One hour | Yes |
| 10 | **Signals without the selection leak**: search every watched substance as of each cutoff with Time Machine, then test the lift | Shows whether Keenable signals help the onset model at all | Quota and two days | Yes, after a quota decision |

## 8. Data sources, ranked

Terms were read on 7 and 8 December 2026 by a research sub-agent; the quotes are copied from its report. I rechecked
two items myself: the Internet Archive capture count (34) and that the Kanta file list answers without a key. Nothing
was ingested. Samples went to a temporary folder.

| # | Source | For | Terms | History and format | Join | Gain and effort |
|---|---|---|---|---|---|---|
| 1 | **Fimea shortage file, our own daily archive plus Internet Archive copies** of `data.pilvi.fimea.fi/avoin-data/Saatavuushairiot.txt` | Onset, slip | Fimea, CC BY 4.0: "The open data provided by Fimea is licensed under CC BY 4.0. … Indicate the name of the licensor, the name of the material and the date and time when the material was released by Fimea." Fimea also asks services to tell it they use the data. Internet Archive terms: not found (page could not be read) | 34 captures: 18 Nov 2024, then 15 Sep to 7 Dec 2026. Semicolon text, same columns as today | VNR | Largest gain: true history for both models. Half a day |
| 2 | **Kanta Lääketietokanta** (Kela), `kanta.fi/kantafi-rest/kantafi-laaketietokanta/files` | Onset, slip | "Lääketietokannan avoin data on lisensoitu CC BY 4.0 -lisenssillä. Kela on mainittava lähteenä ja lisäksi on merkittävä, mikäli tietosisältöön on tehty muutoksia." (CC BY 4.0; name Kela; mark changes) | A version before the 1st and 15th of each month; about 30 versions retrievable back to autumn 2025. Zipped XML | VNR; 698 of today's 739 shortage packs are in it | Twice-monthly shortage start and end per pack for a year, plus price, reference-price group, substitution group and a "being withdrawn" flag that the onset model lacks. One to two days |
| 3 | **Sweden, Läkemedelsverket historic shortage file** (`docetp.mpa.se/LMF/Reports/opendata-medicine-shortages-historic-3-0.xml`) | Slip, then onset | "Öppna data publiceras under licensen Creative Commons (CC) CC0 1.0 Universell eller Creative Commons Erkännande 4.0." The dataset page adds that visitors from other countries "kan begära tillgång … genom att skicka sin begäran till e-postadressen registrator@lakemedelsverket.se". **Ask before using it in the product** | 13,660 notifications since February 2018, about 16,000 pack intervals with forecast and actual end. 88 MB XML, nightly | Nordic article number (213 of 739 Finnish shortage packs match), else ATC, substance, company | The only large set with *forecast against actual* end dates: a prior for slip by form, company and cause, and "short in Sweden" as an onset feature. Two days plus the access question |
| 4 | **Norway, DMP shortage overview** (dmp.no) | Onset feature, slip prior | Terms for this page: not found. Do not ingest before asking | 1,732 records, ended ones included, mostly 2025 and 2026; a cause on every row. Table embedded in the page, no file | Varenummer (43 of 739 match), ATC, substance | "Short in Norway" by substance with a cause. One day; licence open |
| 5 | **THL weekly hospital-care cube** (`sampo.thl.fi/pivot/prod/fi/epirapo/respinfcare`) and wastewater results | Illness | "The license CC-BY-4.0 for THL's open data must be recognised when using the data." | Weekly since week 2 of 2020, by illness, age group and county. JSON or CSV. Wastewater: series breaks at method changes in 2024, RSV no longer published since December 2025 | Illness and county | A second weekly signal, most useful for COVID where the model is weakest. One day. Avohilmo primary-care visits are monthly, so of little use |
| 6 | **Germany, BfArM shortage CSV** (pharmnet-bund.de) | Slip feature, onset feature | No reuse licence found; the page offers automated retrieval ("automatisiert über folgenden Link abzurufen"), which is access, not a licence. The repo already saves a daily copy for Switzerland (`make bfarm-copy`) | Current snapshot, 940 rows, with a chain from first notice to change notices | ATC, substance, company | The only source with an explicit revision chain. Small, since the copy job exists |
| 7 | **EMA shortages table and Union list of critical medicines** | Onset feature | "Information and documents made available on EMA's webpages are public and may be reproduced and / or distributed … for non-commercial and commercial purposes, provided that EMA is always acknowledged as the source of the material." | About 87 shortages; the list is revised about yearly. XLSX | Substance name only | Small: a flag. The register already has an EU-critical flag. The ESMP platform has no public data |

Checked and not useful for the models:

- **Kela reimbursement statistics**: the open monthly data has no ATC code; ATC exists only in a quarterly interactive
  report; over-the-counter medicines are not covered at all. It cannot measure the fever-medicine factors.
- **Fimea consumption statistics**: annual, published as a report.
- **Denmark**: notices as web pages with dates in words ("start oktober"), no pack number.
- **Pollen**: open counts end in 2013 (Turku). Weather was already tried in the illness model and did not help.
- **Wholesalers and the pharmacy association**: no open sales or availability data found.
- **Pharmaca Fennica**: a filtered copy of Fimea; no terms of use found on the site.

**The gap that stays open:** no open weekly sales series exists for over-the-counter fever and cough medicines, so the
sell-out factors can only be measured from a pharmacy's own sales.

## 9. For the presentation

| Do not say | Why | Say this |
|---|---|---|
| "We catch 13 of 160 shortages; the rule of thumb catches 4" | 5 to 18 by seed; 6 against 5 over 13 test dates | "Our ranking beats the pharmacist's rule of thumb: AUC about 0.75 against 0.66 on past data, and 0.77 against 0.69 on the 31 shortages that appeared in the five days after we published" |
| "We warn 21 days (or 17.5 days) before Fimea" | A random list gives 21 days | "We publish a risk list six weeks ahead. How early it is in practice we are now measuring on live forecasts" |
| "Backtested with no lookahead" | The past is rebuilt from one file that drops ended shortages | "The backtest is rebuilt from one file, which flatters it; since 3 December every forecast is scored against what Fimea publishes afterwards" |
| "This pack has a 7% chance of going short" | The calibration is untested and moved by 31% in an emulation | "This pack is in our High group. In the first five days High packs went short six times as often as Low packs" |
| "Keenable signals power the shortage forecast" | The live onset model uses none | "Keenable gives us the page history behind the return-date forecast, the THL data, and the news shown with each pack. In the onset model the signals did not help yet, and we show that test" |
| "The return date is off by 140 days against 194 for Fimea's date" | Compared with a later announcement, not with a real return | "One in four announced return dates moved later, by a median of seven months. Slow-release products slipped most" |
| "62% chance the date slips" as a precise figure | 53 substance groups with a slip; the range is wide | "More likely than not to move; our 'likely' flags were right about two times in three, with a range of 42% to 87%" |
| "The model predicts when your shelf sells out" | The illness-to-sales factors are assumed | "We forecast the illness wave two weeks ahead, tested over seven seasons, and show what it would mean for your stock under a stated assumption" |
| The README's "AUC 0.71, 12 of 160, 17.5 days" | Matches neither the current code nor the live run | Use the live run's numbers with their ranges |

Three things that are safe and strong: the illness model's seven-season walk-forward result; the measured fact that
106 of 431 announced return dates moved later; and the five-day live check, which the team can extend every day until
the presentation.

## What I could not check

- Whether the slow-release pattern in the slip model holds in another period. There is one period.
- The size of the survivorship bias in the onset backtest. It needs old copies of the file (fix 1).
- The licence wording of the Internet Archive, of Norway's shortage page and of BfArM's list (not found); whether
  Sweden's "visitors from other countries" sentence restricts reuse. The other quotes were copied from the research
  report and not opened again by me.
- Late reporting in THL's register: the committed file holds final counts.
- County illness forecasts: no county history is in the repo.
- `pipeline/forecast_onset.py` and `pipeline/forecast_heavy.py` were not run as scripts, because both write to the
  database (the first has no dry-run switch). Their feature and label functions were imported and run on a read-only
  dump. `pipeline/forecast_slip.py` was read, not run.
- The app was not opened in a browser; app text is quoted from the source files.

## How to reproduce

From the repo root, with the main checkout's virtual environment as `PY` and its `.env` path in `SHORTCAST_ENV`. Dumps
and the downloaded file go to a temporary folder `$TMP`; nothing is written to `data/` or to the database.

```bash
D=docs/course/model_audit_fi
# Slip
PYTHONPATH=. $PY -m predict.backtest                              # headline numbers
PYTHONPATH=. $PY $D/slip_oof.py $TMP/oof.json                     # out-of-fold chances, taken from predict.backtest.run
PYTHONPATH=. $PY $D/slip_dump.py $D . $TMP/slip.pkl               # read-only: run 18 and the live pack features
PYTHONPATH=. $PY $D/slip_audit.py $TMP/oof.json $TMP/slip.pkl     # ranges, simple baselines, feature shift
# Onset
$PY $D/onset_dump.py $D pipeline $TMP/onset.pkl                   # read-only: the three tables forecast_onset.load() reads
$PY $D/onset_audit.py pipeline $TMP/onset.pkl                     # sections A to I
# Five-day check
curl -sfL -o $TMP/Saatavuushairiot.txt https://data.pilvi.fimea.fi/avoin-data/Saatavuushairiot.txt
$PY $D/prospective.py pipeline $TMP/onset.pkl $TMP/slip.pkl $TMP/Saatavuushairiot.txt
# Illness
$PY pipeline/forecast_surge.py --thl pipeline/fixtures/thl_weekly.csv --dry-run --today 2026-12-03
$PY $D/surge_audit.py pipeline pipeline/fixtures/thl_weekly.csv
```

Notes:

- `onset_audit.py` fixes "today" at 3 December 2026, the date of the only snapshot. Numbers from the live database
  will change once the pipeline runs again; the five-day check will change with every new Fimea file.
- On this machine Python 3.13.15 crashed (segmentation fault) when a helper script refitted the slip model in its own
  loop, while `python -m predict.backtest` ran every time. `slip_oof.py` therefore takes the chances from the
  project's own backtest. The cause was not found.
- The count of top-100 hits for the rule of thumb is 3 in my run and 4 in the stored run because tied scores are
  ordered differently (ARC-20 notes the ties).
- **The onset numbers in section 2 cannot be regenerated from the database any more** (checked read-only on
  9 Dec 2026, ARC-126). `onset_dump.py` reads `pack_index`, `shortage_current` and `signal` as they are on the day
  it runs. The 3 Dec shortage file is still in `shortage_snapshot` (742 rows, identical to the shortage rows of the
  dump named below) and the signal rows are unchanged, but `shortage_current` now holds the 8 Dec file, and `pack_index` is rewritten
  by every ingest, keeps no history and no longer holds the same set of packs. So `onset_dump.py` now writes a
  different dump, and "160 positives", "AUC 0.755", "5 to 18 hits" and "6.1 over 13 dates" will not reprint from it.
  A dump of the same three tables as of 3 Dec was made on 8 Dec, before the first daily ingest, for the scoreboard
  (`fimea_history/pins.py`). It is not in the repo (4.06 MB; register, shortage, signal and forecast rows, no
  personal data): the main checkout's `data/fi/dumps/onset-asof-2026-12-03-made-2026-12-08.pkl`, SHA-256
  `455bcc070aab90138674b745fe4b38ddfa546aeff9eccd4b5b36f55bf24d8621`. It holds the five frames `onset_dump.py`
  writes, so `onset_audit.py` and `prospective.py` take it in place of `$TMP/onset.pkl`, and
  `PYTHONPATH=pipeline $PY pipeline/forecast_heavy.py --dump <that file> --today 2026-12-03` is the dry run that
  reproduced run 17 (ARC-90). On it the 22 October cutoff gives 8,341 eligible packs and 160 positives, as above;
  the fits were not rerun for this note. Without that file the numbers stand as recorded here and cannot be
  recomputed.
