# Model audit, Switzerland

Written 8 Dec 2026 (ARC-83). A read-only audit of the Swiss models behind the core features, and a search for data that would make them better. No model, label, eval case or pre-registered rule was changed, and nothing was published.

**Note of 9 Dec 2026 (ARC-136).** This audit describes the app as it stood on 8 Dec, before ARC-86. What has changed since: the plan page and the stock-up page show BWL's date read with its track record (with the range the label choice gives), a withdrawal is stated as a fact, and `get_forecast` no longer returns model probabilities (resolver run 2, stock-up runs 6 and 7). Of the ranked fixes in section 6, numbers 1, 2, 5, 6 and 7 are done. Sentences below that describe what a page prints (sections 1, 2 and 3, each under "In the app") are the state of 8 Dec. Three corrections were made in the text on 9 Dec and are marked "(corrected 9 Dec)": the outcome counts in section 2, the range of the calibrated rates in section 2, and the first row of section 8. The numbers themselves were recomputed by a second reader on 9 Dec and all reproduce.

**How to read the numbers.** **(R)** means recomputed for this audit from the code on `main` (commit `2cd8133`) and the data in the main checkout (`data/ch/`, BWL snapshots 12 Jun – 6 Dec 2026, BAG data version 20261202). **(C)** means copied from a file in the repo and not recomputed. Everything marked (R) comes from one script:

```
<main checkout>/.venv/Scripts/python tools/model_audit_ch.py <main checkout> [duration|layer1|illness]
```

It prints and writes nothing. It stops if the BWL data reaches past 6 Dec 2026, so no week of the pre-registered layer 2b test was looked at.

## 1. Verdicts

| Model | What we claim | What the evidence supports | In the app? | Verdict |
|---|---|---|---|---|
| **Duration** (`predict_ch/duration.py`) | Chance a BWL shortage is still running in 30 and 90 days. Brier 0.120 against 0.246 for the date as written; "halves the error" | The numbers reproduce exactly. But 44 of the 141 reports are withdrawals, which the label rule sets to "still short" and which the data marks plainly (every report without an end date is a withdrawal). On the 97 real shortages the model scores 0.177 against 0.244 for the date as written and 0.182 for a calibrated reading of the date. On the 43 reports that were new in the window, at the first week we saw them, it scores 0.159 against 0.163 and 0.119: no gain over the date as written, and worse than the calibrated date | Yes: the plan page (`/app/stockup/[gtin]`, "Duration model", with the backtest text) and a reason line on the stock-up page. In the live run 5 of 36 demo packs carry it | **Usable with a stated limit.** The supported product is the calibrated reading of BWL's date (three rates). The logistic model on top is not shown to add anything |
| **Early warning, layer 1** (`early_warning/score.py`) | Ranks 353 substances by the chance of a new BWL report in six weeks. 99 weekly hits against 73 for the sibling rule and 29 for random; 21% of the top 10 get a report | The numbers reproduce exactly. Two rankings with no measured lifts do as well or better: "most recent report first" gets 114 weekly hits, "most reports in 90 days first" gets 108. The 21% rests on 9 substances (90% interval 13–29%). It catches 0 of the 41 new shortages on the last list before them | Yes: risk level and rank on the stock-up page | **Usable with a stated limit:** it says "more packs of an already-short substance will follow". The lift score is not supported as better than the simplest rule, and it does not warn of new shortages (the page already says so) |
| **Stock-up list** (`early_warning/stockup.py`, `web/lib/stockup.ts`) | A weekly list with a risk level, a reason with a source, an alternative, and a capped quantity | The parts are wired correctly and every reason has a source. The supplier level inherits layer 1's limit. The shelf level rests on elasticities taken from the Finnish app with no Swiss sales data. The quantity is a rule (30 days of need, anti-hoarding cap), not a prediction. Nothing measures whether acting on the list would have helped | Yes, for one demo pharmacy with made-up stock and usage (the page says so) | **Usable with a stated limit:** a demonstration of the design, not a validated ordering aid |
| **Swiss illness model** (`pipeline/surge_model.py` on BAG data) | Two-week forecast of flu and COVID cases; error 0.320 against 0.428 for "no change" | Reproduces exactly. The model wins in every season for both pathogens. Flu is strong (0.355 against 0.634). COVID beats "no change" on error (0.289 against 0.356) but its surge alerts are weak: 4 of 15 caught, precision 0.24. Late reporting moves the newest week by 5–18%, which is small against the error | Yes: it drives the shelf dates on the stock-up page | **Sound for flu, usable with a limit for COVID.** The step from cases to pack sales is **not supported** by any Swiss data |

Negative results on record (structure flags, Germany's list, the scout agent as detector and as explainer, recalls, wastewater, OpenTSLM) were not reopened. Nothing found here contradicts them.

## 2. Duration model

**1. What it predicts, for whom, which decision.** For a pack with an open BWL report: the chance it is still unavailable 30 and 90 days from today. It is for the pharmacist deciding between bridging a gap, switching the patient, or asking for a new prescription. On 8 Dec it changed no decision in the app: the plan page showed the two percentages and the backtest text, and the ladder steps did not depend on them (see the note at the top for what the pages show now).

**2. Data.** (R) 161 daily snapshots, 12 Jun – 6 Dec 2026, 179 reports, 2,014 report-weeks. The four outcomes do not overlap as follows: 77 closed and back, 23 closed as withdrawn, 27 not closed with a withdrawal remark, 52 not closed without one. "Not closed" is not the same as "still on the list" (corrected 9 Dec): of the 27, 11 are on the list on 6 Dec and 16 left the cube without a closing row; of the 52, 49 and 3. (The README's "77 back, 50 withdrawn, 79 open" adds to 206 because the 27 are counted twice.) 107 of the 179 reports were already running on the first day, so their beginning is not observed. Those 16 and 3 are the 19 reports that left the cube without a closing row. The cube has a 15-day hole before 12 Nov.

Usable for scoring: 141 reports at 30 days (about 103 "still short" and 38 "back" in report units) and 122 at 90 days (69 and 53). Of the 141, **44 are withdrawals** and 98 were already running on 12 Jun. Only **43 reports are new ones observed from their start**, and at 90 days only 24, six of them still short.

**3. How it is tested.** Five-fold cross-validation with ATC level-4 groups kept on one side, each report weighted to count once, and a time split. Features are taken as of the forecast day: no lookahead was found. The regularisation strength was picked on the same folds (0.1 to 3 differ by 0.002 at 30 days, so this does not matter).

Headline, recomputed: every figure in the README table and the time split matches to the last digit (R).

What the headline hides (all R):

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

Brier score, lower is better. Three things follow.

- **The withdrawals do a third of the work.** The label rule says a withdrawn pack is "still short" for ever. In the data, the 44 reports without an announced end are exactly the 44 withdrawals. So "no date means 100% still short" is the label rule read back, not a finding. The "date as written" baseline gives these reports 0.5, which no pharmacist would do after reading "Marktrückzug". Reading the remark puts that baseline at 0.172, not 0.246.
- **The gain sits in long-running reports.** Where the model beats the calibrated date with an interval that excludes zero (+0.005 to +0.047), the test reports are ones it had already seen in earlier weeks. On reports it had not seen, and on new reports generally, the calibrated date is as good or better, with wide intervals (model minus calibrated date on new reports: −0.041 to +0.026).
- **What holds up is the calibrated date.** A date after the horizon: 82% still short at 30 days (55 reports). A date before the horizon: 33% still short (42 reports). At 90 days: 76% and 17%. These two rates are the real content, and they are useful: BWL's date is right about four times in five when it says "not yet", and wrong one time in three when it says "back by then". These shares depend on how the unclear closures are labelled (corrected 9 Dec; the sensitivity run of fix 5, `calibrated.sensitivity`): for a date before the horizon, the share still short lies between 28% and 51% at 30 days and between 15% and 46% at 90 days across the label variants. The app shows the range; a single figure without it overstates what the data gives.

Label quality, not tested further: 27 of the 77 "back" closures carry a closing remark other than "available" (11 "order from another supplier", 6 stockpile, 3 limited, 2 under clarification, 1 foreign pack, 4 other). A report that closes with "order from another supplier" may not mean the pack is back.

**4. In the app (state of 8 Dec; see the note at the top).** It is shown. The coordinating thread expected otherwise, so to be exact: `resolver/tools.py:get_forecast` returns the two probabilities with an accuracy sentence built from `duration_backtest.json`, the published plan carries them, and the plan page prints "Duration model: x chance it is still short in 30 days, y in 90 days" with the backtest sentence, which already says the gain over the calibrated date is not significant. The stock-up page adds one reason line for a watched pack that is itself on BWL's list. Live demo run 5 (R, read-only query): 5 of 36 packs have it, among them one withdrawal shown as "100% … 99%".

**5. Verdict and smallest fix.** Usable with a stated limit. Smallest fix that makes it sound: show the calibrated-date table as the forecast ("BWL's date says back before then: in the past one in three were still short"), treat a withdrawal as a fact with no probability ("leaves the market, will not return"), and keep the logistic model as a backtest line until it beats the calibrated date on new reports. That is a text and plumbing change in `resolver/tools.py`, `early_warning/stockup.py` and the i18n strings, with the 43-report table above as the stated accuracy.

## 3. Early warning, layer 1

**1. What it predicts.** For each notifiable substance each week: will BWL publish a new report for it in the next 42 days? The stock-up page turns the weekly rank into a level (top 10 high, 11–30 watch). The decision it is meant to change is ordering other packs of the substance earlier.

**2. Data.** (R) 353 substances × 26 weekly dates, 72 new reports on 49 substances, 344 positive substance-weeks, 20 weeks with a closed 42-day window. 39 of the 72 are anti-infectives. 41 of the 72 are for a substance with no open report at the time.

**3. How it is tested.** Walk-forward: features from snapshots up to the date, lifts from labels already closed. No lookahead was found, and the section 2 self-check reproduces (179 / 72 / 49 / 36 / 55). All README figures reproduce (R): 99 weekly hits in 780 slots, 27 reports caught by any of six lists, 23 by the last list, 3 of 41 new shortages by any list and 0 by the last, and the rank-band table (42 of 200, 43 of 400, 27 of 600, 181 of 5,860).

What the README does not say (all R):

| Ranking | Weekly hits (of 780 slots) | Caught by the last list (of 72) | Top 10, closed weeks | Ranks 11–30 |
|---|---|---|---|---|
| Layer 1 (measured lifts) | 99 | 23 | 42 of 200 | 43 of 400 |
| Most reports in the last 90 days first, no lifts | **108** | 24 | 40 of 200 | 51 of 400 |
| Most recent new report first, no lifts | **114** | **25** | 30 of 200 | 66 of 400 |
| Sibling rule, random tie-breaks (README baseline) | 72.8 (C) | 16.5 (C) | | |

- **The baseline in the README is too weak.** "Sibling alone" breaks ties at random among about 50 flagged substances. Layer 1's own tie-breaks (report count, then recency), used alone with no lifts, already beat the score on weekly hits. The lifts earn a slightly better top 10 (42 against 40 or 30) and nothing else. With 72 events none of these differences is established; the point is that the score is not shown to beat a one-line rule.
- **The 21% is nine substances.** The 42 hits in the top 10 come from 9 substances out of 17 that ever sat there in closed weeks; over all 26 weeks, 21 substances ever reached the top 10 and one stayed 22 weeks. Resampling substances gives a 90% interval of 13–29% for the top 10 and 4–17% for ranks 11–30. The cut-off of 10 was chosen after seeing the table (the README says so). The top-10 rate is stable across the two halves of the closed weeks (20% and 22%); the 11–30 rate is not (6.5% and 15%).
- **A hit is a report for the substance, usually another pack.** The page's sentence "got a new BWL report within six weeks" is right, but a pharmacist will read it as "this pack". 24 of the 27 caught reports were for substances already on the list.
- **Hits are counted per week.** One report can be a hit on up to six weekly lists, so 99 hits are about 27 reports.

**4. In the app (state of 8 Dec; the note was reworded since, see the note at the top).** Yes: level, rank and a note with the band's hit rate, plus "this ranking works for substances that already have reports; it does not foresee brand-new shortages".

**5. Verdict and smallest fix.** Usable with a stated limit. Smallest fix: add the two plain rankings to `backtest.py` as baselines and report them next to the score; on the page, give the top-10 rate as "about one in five (nine substances, six months)" and say "another pack of this substance". If the plain ranking stays level, ship it in place of the lifts: it is easier to explain.

## 4. Stock-up list

**1. What it is.** Per watched pack: a risk level (the higher of supplier and shelf), reasons with sources, whether another holder has the same substance, strength and form, and a draft quantity.

**2. Data.** One demo pharmacy, 36 watched packs, 32 with made-up usage (R, read-only query of `ch_watch_item`). Live run 5 of 7 Dec: 13 high (9 supplier, 4 shelf), 10 watch (6 supplier, 4 shelf), 13 low. Reasons: 20 packs with a BWL sibling reason, 14 with an illness reason, 3 announced, 5 with the duration line.

**3. How it is tested.** Unit tests for parsing, the cap and the alternatives. There is no outcome test, and there cannot be one yet: no pharmacy has followed the list.

What each part rests on:

| Part | Rests on | Limit |
|---|---|---|
| Supplier level | Layer 1 rank, or "this pack is on BWL's list" | As section 3. A pack on the list is a fact, not a forecast |
| Shelf level | BAG two-week forecast × elasticity × the pharmacy's stock and usage | Elasticities (0.5 to 1.0) and the illness-to-medicine map are the Finnish assumptions. No Swiss sales data. The page says "draft" |
| Quantity | Supplier risk: 30 days of need minus stock. Shelf risk: 19 days (lead + two weeks + safety). Capped by R5; a pack short at the supplier gets none | A rule. It is the same for "watch" and "high", and it does not use the duration forecast. That is defensible (the cap is the product), but it should not be described as a model output |
| Alternative | Register name parsing: same ATC, strength and form, other holder, not on BWL's list | The forms table was written by a model and not checked by a pharmacist (README). Wholesaler stock is not checked |

**4. In the app.** Yes, `/app/stockup`, for the demo pharmacy.

**5. Verdict and smallest fix.** Usable with a stated limit. The smallest thing that would change the verdict is not code: one real pharmacy's watchlist and twelve months of its dispensing history (section 7, source 4). Until then, present it as the design and say the usage numbers are invented.

## 5. Swiss illness model

**1. What it predicts.** The ratio of lab-confirmed flu and COVID cases in the next two weeks to the last two, for Switzerland; four weeks shown as context. It moves the sell-out and order-by dates of packs in the illness map.

**2. Data.** (R) Flu: 726 weeks from 2013, 205 scored in-season weeks, median 141 cases per two weeks. COVID: 353 weeks from 2020, 181 scored. RSV: Sentinella detections only, median 3 per two weeks. Seven seasons scored, 2020/21 left out.

**3. How it is tested.** Walk-forward by season, fitted only on earlier seasons, against "no change", last year's pattern and raw growth. Every README figure reproduces (R): flu 0.355 against 0.634, COVID 0.289 against 0.356, RSV 0.309 against 0.260, all three 0.320 against 0.428; four weeks 0.545 against 0.768.

Added checks (R):

- **The "all three" figure includes RSV, which the app does not forecast.** For the two validated pathogens together: model 0.324, "no change" 0.504, raw growth 0.359, last year's pattern 0.384.
- **The model wins in every scored season for both pathogens** (flu 0.233–0.448 against 0.368–0.733; COVID 0.162–0.758 against 0.202–0.872). This is the best-supported model of the four.
- **COVID alerts are weak:** 4 of 15 surges caught at precision 0.24 (flu: 52 of 63 at 0.61). COVID's ratio is fine as a number and poor as an alarm.
- **Late reporting.** The backtest uses final counts. In the six stored older data versions the newest week was later revised up by 5–18% (for example flu 2026-W47: 215 then, 242 now), which shifts the growth input by 0.01–0.09 on the log scale against a model error near 0.3. Real-time forecasts will run slightly low. Small, but the claim should say "on final counts".

**4. In the app.** Yes: flu ×1.76 and COVID ×1.11 for the two weeks after 2026-W48 (R), RSV held at 1.0, shown on the stock-up page with BAG's source link.

**5. Verdict and smallest fix.** Sound for flu; usable with a limit for COVID. Not supported: that a pack's sales follow the forecast by the assumed elasticity. Smallest fix for the presentation: quote the flu and COVID figure (0.324 against 0.504), and say COVID is used as a ratio, not as an alarm. Smallest fix for the product: fit the elasticity on one pharmacy's sales.

## 6. Ranked fixes

Done since this was written (9 Dec): 1, 2, 5, 6 and 7. Open: 3 and 4.

| # | What to do | Expected effect | Effort | Opus agent from a brief? |
|---|---|---|---|---|
| 1 | Duration: show the calibrated-date rates as the forecast, state withdrawals as a fact, and change the accuracy sentence to the new-report figures (section 2) | The app stops showing a model that is not better than the table beside it; "100% chance" on a withdrawn pack disappears | Half a day: `resolver/tools.py`, `early_warning/stockup.py`, i18n, tests | Yes |
| 2 | Layer 1: add "most recent report first" and "most reports first" as baselines in `backtest.py`; reword the page note (interval, "another pack of this substance") | The claim matches the evidence; possibly a simpler score | Half a day | Yes |
| 3 | Duration README: add the rows of the table in section 2 and correct the outcome counts (77 / 23 / 27 / 52) | The headline can no longer be misread | One hour | Yes |
| 4 | Illness: report flu + COVID without RSV, add the per-season table and the revision note | Honest headline | One hour | Yes |
| 5 | Duration labels: a sensitivity run that drops, or relabels, the 27 "back" closures without an "available" remark and the 19 reports that vanished | Shows whether the calibrated rates depend on the label choice | Half a day; the rule for what counts as "back" must be written before the run | Yes, with the rule fixed in the brief |
| 6 | Keep monthly copies of the Swissmedic register and the SL, as `fetch_bwl` does for BWL | Structure features become time-correct, which removes the leak Gate A names. Needed before layer 2 is ever revisited | One hour plus a schedule | Yes |
| 7 | Schedule `predict_ch.fetch_bwl` daily and back up `data/ch/bwl/` | Closed reports leave the cube after about a week. A missed week loses labels for good (one 15-day hole exists already) | One hour; a person must own the machine it runs on | Partly |

Not proposed: a survival model, more features, or more layers. With 43 new reports observed from the start, the limit is data, not method.

## 7. More data to ingest, ranked

Terms were read where a page could be reached. Three fetches failed and are marked. The verbatim text of opendata.swiss's terms page could not be retrieved (HTTP 403 to the fetch tool), so for Swiss open data the table gives the terms identifier that the catalogue attaches to each dataset, read from the catalogue's API on 8 Dec 2026, and not a quoted sentence. **Someone should open the terms page once and paste the sentences into this table before anything is ingested.**

| # | Source | What it is, who publishes it | Terms | History, format, rhythm | Join | Expected gain | Effort | Needs a person? |
|---|---|---|---|---|---|---|---|---|
| 1 | **BWL's closed reports from before June 2026** | The reporting office holds every report since 2015: roughly 1,500–2,000 (C, transition plan), of which the new platform holds those since 1 Jul 2025. The public dashboard is said to filter closed reports over a time range and export XLSX or CSV (C, plan, marked "verify" there and still not verified) | Same publisher as the cube we use. No licence statement was seen in the cube's metadata (R, LINDAS query); ask when asking for the data | 2015 or mid-2025 onward; export or a one-off file | GTIN from mid-2025; Pharmacode and ATC before | **The largest by far.** Ten times the labels for the duration model, and a ten-year base rate per substance for layer 1 | An hour to try the dashboard export by hand; an e-mail to BWL otherwise | **Yes.** Try the export first, then write to the Meldestelle |
| 2 | **Archived copies of BWL's old Excel list** | "AZM_Publikation Versorgungsengpässe.xlsx", linked from BWL's old "Aktuelle Versorgungsstörungen" page. One copy read for this audit: 5 Feb 2024, 126 rows, columns publication date, last update, Pharmacode, ATC code, product, start date, expected duration, remark (R) | A federal publication reached through the Internet Archive; same caveat on BWL's terms as source 1 | The Internet Archive holds only 3 copies of the file (Jul 2022, 2023, Feb 2024) and about 15 captures of the page, Oct 2020 – Sep 2023 (R). Keenable's Time Machine may hold more; not checked (no Keenable tools in this session) | ATC directly; Pharmacode to GTIN needs a mapping (Refdata, terms unverified) | Small for the duration model (three cross-sections give no closing dates). **Useful for layer 1's weak spot:** which substances had reports in 2022–24 is a ranking signal for substances with no open report, where the score today falls back to alphabetical order | Half a day | No |
| 3 | **Our own daily copies, kept going** | The cube we already download | As today | About 12 new reports a month (C) | As today | Slow but certain: about 85 more new reports by mid-2027. Also the only way to get announced-date histories | Fix 7 | Someone owns the schedule |
| 4 | **A pharmacy's own dispensing history** | Line-level sales and stock from the pharmacy's software | The pharmacy's data; needs a data agreement and no patient identifiers | Typically years, daily | GTIN or Pharmacode | Turns the shelf model from assumed to measured: elasticity per category, real usage, real run-outs. Also the first source of failed orders | A day for one export, once a pharmacy agrees | **Yes.** Which systems are common in Switzerland and what they export was not verified in this audit (searches returned nothing usable); ask the pharmacists we talk to which system they run |
| 5 | **drugshortage.ch** | All packs, not only vital ones, with closed reports since 2015 (C, plan) | Its terms forbid reuse without written consent (C, plan). **Not opened for this audit** | — | GTIN / Pharmacode | Large, and the only source that covers a community pharmacy's shelf | Licence talk | **Yes**, a licence agreement; draft letter is in the transition plan |
| 6 | **Australia's shortage database (TGA)** | Current, anticipated and resolved shortages and discontinuations. The search page says: "You can also download an extract of all shortages and discontinuations", with an export of archived reports, and warns that "some historical medicine shortages and discontinuations may be missing from the archived report" (read 8 Dec 2026, apps.tga.gov.au/prod/MSI/search) | **Not verified:** the copyright page timed out | Fields seen: product, active ingredient, AUST R number, expected supply, availability, updated. Start and end dates as separate fields: not confirmed | Substance name to ATC; no shared pack key | A foreign history with ended shortages, to test whether "announced date against real end" transfers. Different market, so a prior at best | A day, after the terms are read | No, once terms are confirmed |
| 7 | **Canada's shortage site** (healthproductshortages.ca) | Mandatory reports since 2017 with a public API (search result only). A Canadian government study found 55% resolved within three months and 74% within six (C, PMPRB) | **Not verified:** the site refused the fetch | Not verified | DIN and ingredient; ATC not confirmed | As source 6, likely larger | A day, after terms | Someone must read the API terms in a browser |
| 8 | **Swissmedic register on opendata.swiss** | Authorised packs, and packs no longer authorised with their revocation date. Already used | Catalogue terms id `terms_open` (R) | Monthly ZIP of XML; the catalogue holds only the current file, so history starts when we start keeping copies (R) | Authorisation number, GTIN, ATC | Withdrawals as dated events: a withdrawal is a third of BWL's reports. Time-correct holder counts | Fix 6 | No |
| 9 | **Spezialitätenliste (BAG)** | Reimbursed packs with ex-factory prices; monthly Excel and XML, now on sl.bag.admin.ch with a FHIR export (search result, bag.admin.ch) | **Not verified** | Monthly. Whether older editions can be downloaded was not found | GTIN, authorisation number | Price cuts and deletions as a cause of withdrawals. Gate A found "cheap" was the one flag pointing the expected way (lift 1.79, C) | A day; archives uncertain | Maybe: ask BAG for past editions |
| 10 | **BAG Sentinella consultations** for flu-like illness | Already downloaded (`INFLUENZA_sentinella`, loaded as `flu_consult`, not scored) | CC BY (catalogue, R) | Weekly since 2013 | By week | A closer proxy for over-the-counter demand than lab-confirmed cases. Cheap to test with the existing backtest | Half a day | No |
| 11 | **MeteoSwiss pollen** | 16 automatic stations, hourly and daily, with history in ten-year files | Catalogue terms id `terms_by`: source must be named (R) | Since the network began; CSV through a STAC API | By week and region | A second demand wave (antihistamines, eye drops, nasal sprays) outside the infection season. Only useful with sales data to fit it on (source 4) | A day | No |
| 12 | **BAG antibiotic use and prescriptions** | ANRESIS consumption in defined daily doses; Sentinella antibiotic prescriptions by indication | CC BY (catalogue, R) | **Yearly only**, 2010–2025 and 2017–2025, J01 as one group (R: 352 and 189 rows) | None at pack or substance level | **Low.** No weekly or monthly series and no single substances. Good for one sentence of context, not for a model | — | No |
| 13 | EMA shortages catalogue | EU-level shortages | Not read | 87 rows, 54 resolved, no end dates (R) | INN | Low: too few, no closing dates | — | No |
| 14 | US FDA (openFDA) | Drug shortages API | Not read | 1,597 rows, only 59 resolved (R): ended ones drop out | Generic name | Low | — | No |
| 15 | Spain (AEMPS CIMA) | Supply problems API | Not read | 929 rows, all active, start and expected end (R): ended ones drop out, as in Germany's file | National code | Low for history. Could be a second "abroad" flag, with the bias the README describes for Germany | — | No |
| 16 | Sweden, Austria, France, Italy, Norway | National lists | Not verified; Sweden's page did not render | A Swedish government document says ended shortages are moved to a separate Excel list (search result). Not confirmed at the source | — | Sweden would be the first European list with ended reports, if confirmed | — | Someone opens the page in a browser |

Other BAG series: the catalogue lists 19 infectious-disease datasets (R). None is a weekly series for strep A, Mycoplasma or whooping cough, so the two "context only" rows of the illness map stay without a forecast.

### Ingestion plans for the top three

**Source 1, BWL closed reports before June 2026.**
- *Files:* the dashboard's export or the file BWL sends, kept unchanged in `data/ch/bwl_history/<date>/`. A loader `predict_ch/fetch_bwl_history.py` that writes one row per report: id, GTIN or Pharmacode, ATC, start, announced end at first publication, closing date, closing remark.
- *Tables:* none needed for the backtests (they read files). If the app shows it: `ch_bwl_report_history` (one row per report).
- *Join:* GTIN where present; else ATC for layer 1, and Pharmacode to GTIN through the register for the duration model.
- *Test, rule fixed before the run:* the duration model and the calibrated-date table are fitted on history only and scored on the 43 new reports of the current window at their first week. **The model is kept only if the 90% interval of (calibrated date Brier − model Brier) on those reports lies above zero.** If the history has only a first announced date and no weekly states, score one row per report at publication, which is the comparable case. For layer 1: add "reports for the substance in the previous three years" as the ranking for substances without an open report, and read it by layer 2b's rule (new shortages caught by the last new-only list against 1,000 random lists), on weeks after the day the feature is frozen.

**Source 2, archived Excel lists.**
- *Files:* the three Internet Archive copies and any Time Machine copies, in `data/ch/bwl_history/archive/<capture date>.xlsx`, read with `early_warning/xlsx.py` (it read the 2024 file for this audit).
- *Tables:* none.
- *Join:* ATC code to the 353 units.
- *Test, rule fixed before the run:* one feature, frozen before any score is seen: "the substance appears in at least one archived list". Same reading rule as layer 2b, on weeks after the freeze. Because all 26 backtest weeks have been looked at, a backtest on them may be shown as description only, with the count of new shortages caught by the last new-only list against random's 4.0 of 41 (C).
- *Caveat:* each file holds only reports open on its day, so the feature is "was short at one of three moments", biased towards long shortages. With three files this is a weak prior. It becomes a real history only with source 1.

**Source 4, one pharmacy's dispensing history.**
- *Files:* one export, pack × day: GTIN or Pharmacode, units sold, stock where the system has it. No patient or prescriber fields; drop them before the file leaves the pharmacy.
- *Tables:* `ch_pharmacy_sales` (pharmacy, GTIN, day, units), row-level security by pharmacy, like `ch_watch_item`.
- *Join:* GTIN to `ch_pack`; category through `category_for` in `stockup.py`.
- *Test, rule fixed before the run:* for each illness category with at least 26 weeks of sales, regress weekly log units on the log of BAG's two-week case ratio, walk-forward by season. **A category keeps a shelf forecast only if the forecast with the fitted elasticity has a lower mean absolute error on held-out in-season weeks than "same as the last four weeks".** Categories that fail are shown as context, as strep A and Mycoplasma are now.

## 8. What not to say in the presentation

| Don't say | Why | Say this |
|---|---|---|
| "Our model halves the error of BWL's date" | The 0.246 baseline gives 0.5 to withdrawals; read sensibly it is 0.172. On real shortages the model and the calibrated date are level, and on new reports the model is not better than the date as written | "BWL's date, read with its track record, is a usable forecast: when it says 'back within 30 days', about one in three is still short (between 28% and 51%, depending on how unclear closures are counted; corrected 9 Dec). A model on top does not add to that yet, with 43 new reports" |
| "No end date means 100% still short" | All 44 such reports are withdrawals, which we label "still short" by rule | "A third of BWL's reports are withdrawals. Those packs do not come back" |
| "AUC 0.89" as the headline | It includes the withdrawals; on real shortages it is 0.80 against 0.71–0.75, on new reports 0.77 against 0.75–0.79 | Give the Brier table of section 2, or leave AUC out |
| "Our score finds three times more shortages than chance" without the next sentence | True against random (99 against 29), but "most recent report first" gets 114 | "Substances with a recent report get more reports: about one in five of the top ten within six weeks, against one in 25 overall. A simple rule shows it as well as our score" |
| "Early warning" for layer 1 without qualification | It caught 0 of 41 new shortages on the last list before them | "A follow-on warning: more packs of an already-short substance. For brand-new shortages we tested five ideas and none worked; here is what we learned" (the negative results are the honest and interesting part) |
| "21% of our high-risk packs go short" | It is substances, not packs; nine substances; chosen after seeing the table | "About one in five high-ranked substances got another report (13–29%, nine substances, six months)" |
| "The illness model predicts demand" | It predicts cases. The link to sales is assumed from Finland | "It predicts flu and COVID cases two weeks ahead, better than 'no change' in every season (0.32 against 0.50). How sales follow is an assumption until a pharmacy gives us its history" |
| "Error 0.320 against 0.428" for the illness model | That average includes RSV, which loses to "no change" and is not forecast in the app | "0.324 against 0.504 for flu and COVID" |
| "The stock-up list tells a pharmacy how much to order" | The quantity is a cap rule on invented usage | "It drafts a capped quantity; the pharmacist decides. The cap is there so that an alert cannot cause the shortage" |

## 9. Not checked

- The dashboard on bwl.admin.ch: whether its export reaches closed reports before June 2026. This decides source 1 and takes a person five minutes.
- Keenable's Time Machine for older copies of BWL's Excel list (no Keenable tools in this session).
- The verbatim reuse sentences on opendata.swiss, TGA, Canada's site, Sweden's agency and the SL platform: the pages refused or timed out for the fetch tool. No workaround was tried.
- Swiss pharmacy software and its exports.
- swissmedic.ch and drugshortage.ch were not opened, as agreed.
- The web app was traced in code and in the database (read-only), not clicked through in a browser.
- The resolver's and the rules assistant's evals: outside this audit.
- Layer 2b: untouched, and no BWL data after 6 Dec 2026 was read at report level. One aggregate query of BWL's second cube (daily counts of open and closed reports, 12 Jun – 7 Dec) was run to see whether it held older history. It does not.
