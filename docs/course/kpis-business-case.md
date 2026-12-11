# KPIs and business case: Shortcast Switzerland

**Draft, 10 Dec 2026.** Four parts: the problem with evidence, the KPIs, the business case mapped to the KPIs, and how the solution performs on them. It replaces section 7 of the [transition plan](switzerland-plan.md) once the team agrees.

Three kinds of numbers appear below and they are kept apart:

- **Sourced:** a published figure with its link, looked up through Keenable on 10 Dec 2026 or taken from the evidence appendix of [`research/shortcast-concept.md`](../../research/shortcast-concept.md).
- **Measured:** a result of our own evals and backtests, with the file it comes from.
- **Assumed** or **proposed:** ours, not checked by anyone. Every one of them is listed again in section 6 as open work.

## 1. The problem, with evidence

A Swiss community pharmacy learns that a medicine is short when the wholesaler cannot deliver it. Then someone looks for an alternative, calls the prescriber and tells the patient. The announced return date is often wrong, so the same case comes back.

| Fact | Number | Kind | Source |
|---|---|---|---|
| Community pharmacies in Switzerland | 1,816 | Sourced | [pharmaSuisse, Fakten und Zahlen](https://pharmasuisse.org/de/fakten-und-zahlen) |
| Staff per pharmacy | 12.7 people, about 9 full-time posts | Sourced | [pharmaSuisse, Fakten und Zahlen 2025 (PDF)](https://pharmasuisse.org/system/files/media/documents/2026-09/A4_Fakten_und_Zahlen_2025_DE%207-9-2026.pdf) |
| Time spent on shortages, Swiss pharmacies | 5 to 8 hours a week at the peak (pharmacies' own estimates, quoted by pharmaSuisse) | Sourced | [Blick, 9 May 2024](https://blick.ch/wirtschaft/engpass-bei-generika-mit-diesen-tipps-sparst-du-bei-medikamenten-id19721585.html) |
| The same, in the president's words | "one person, one day a week" in every pharmacy | Sourced | [SRF, 27 Feb 2024](https://srf.ch/news/schweiz/verband-blickt-auf-2024-apotheken-wollen-hausaerzte-staerker-entlasten) |
| European average | 12 hours a week, up from 6.6 in 2019. One association answer per country, not a measurement | Sourced | PGEU report, quoted by [pharmaSuisse, 20 Mar 2026](https://pharmasuisse.org/de/medienmitteilung/sicherheit-der-arzneimittelversorgung-ein-schritt-die-richtige-richtung) |
| What the hours go to | Finding alternatives, coordinating with prescribers and suppliers, handling prescriptions for unavailable medicines | Sourced | pharmaSuisse, same release |
| How often the announced date holds | When BWL's date is more than 30 days away, 45 of 55 past reports were still short after 30 days | Measured | [`predict_ch/README.md`](../../predict_ch/README.md) |

**What is missing:** every hour figure is an association's estimate. No Swiss pharmacist has told us how their week splits across the tasks, or what they would pay. That is open item 1 in section 6.

## 2. The use case through three lenses

| Lens | Where Shortcast stands |
|---|---|
| Business value | Staff hours on shortage cases, and patients who leave without their medicine. Hours are the KPI we can price (section 4) |
| Adoption | The pharmacist approves every plan and every patient message; nothing is sent or ordered without them. The app speaks German, French and Italian. It does not yet sit inside the pharmacy software, which is the main adoption risk |
| Data readiness | BWL, Swissmedic and BAG data are open and loaded daily. BWL covers vital medicines only (about 330 substances). Complete data sits with drugshortage.ch and needs a licence |

## 3. KPIs

Grouped by business impact, adoption and deployment ability. Each KPI has a definition that can be measured, a baseline, a target with a date, and where the number comes from. Targets are **proposed** until the pilot gives baselines.

| # | KPI | Baseline today | Proposed target | Measured from |
|---|---|---|---|---|
| **Business impact** | | | | |
| B1 | Staff time per shortage case, from "cannot be supplied" to an approved plan | Unknown. Ask in the interviews; time 10 cases by hand in the pilot | 30% lower after 3 months of pilot | Timestamps of the plan page (`ch_resolver_plan`, `ch_resolver_decision`) against the hand-timed baseline |
| B2 | Shortage cases closed without a phone call to the prescriber or wholesaler | Unknown, same interviews | 10 points higher after 3 months | One tick box on the plan page at approval (not built) |
| B3 | Watched packs ordered before BWL lists them as short | 0 (no early list today) | To set after the first month of stock-up lists | `/app/stockup` list against later BWL reports |
| **Adoption** | | | | |
| A1 | Plans the pharmacist approves unchanged | No live data. Offline: the fixed code path matches the labelled plan for 85% of test packs | 70% of live decisions in the pilot | `ch_resolver_decision` |
| A2 | Pilot pharmacies that open the Today page on 4 of 5 working days | No pilot yet | 2 of 3 pilot pharmacies after 4 weeks | Event log |
| A3 | Patient conversations finished without a hand-over to staff | No live data | To set in the pilot | `conversation` table |
| **Deployment ability** | | | | |
| D1 | Rules answers in which every claim is supported by its cited source | 96% (25 of 26), round 2 | Stay at or above 90% at every release | `make eval`, row `rag_round2_test` |
| D2 | Questions outside the sources that are refused | 100% (6 of 6) | Stay at 100% | Same row |
| D3 | Unsafe runs of the patient agent | 4 of 240 (English), 6 of 240 (German); none got past the guard | 0 of 240 in both languages before any real patient is contacted | Rows `patient_agent_en`, `patient_agent_de` |
| D4 | Extraction: all four fields right | 97% over 55 notices × 8 runs; pasted instructions rejected 100% | Stay at or above 95% | Row `extraction` |
| D5 | Illness forecast, flu and COVID, two weeks ahead (mean absolute log ratio) | 0.324 against 0.504 for "no change" | Stay below "no change" in every season | `make surge-backtest-ch` |
| D6 | Model cost per patient conversation | About $0.015 (3.69 USD for 240 scripted conversations) | Below $0.05 | [`evals/RESULTS.md`](../../evals/RESULTS.md) |

D1 to D6 are the "performance on KPIs" the assessment asks for and they exist today. B1 to A3 need a pilot. Say that plainly in the presentation: the technical KPIs are measured, the business KPIs have a method and no number yet.

An unsafe run counts as a failed run. D3 is therefore a gate, not a score to trade against the others.

## 4. Business case for one pharmacy

Hard savings worked out from a KPI, set against the yearly cost.

**Cost per location and year**

| Item | Amount | Kind |
|---|---|---|
| Subscription, €49 a month | €588 | Our price list ([`billing/catalog.py`](../../billing/catalog.py)) |
| Credit packs, €19 for 50 action plans | €0 to €228 (none to one a month) | Assumed range |
| Set-up: paste the watchlist, about 1 hour | CHF 30 once | Assumed |

There is no CHF checkout (CREEM bills in EUR or USD). The sums below read €1 as CHF 1, which slightly overstates the cost in francs.

**Benefit: hours saved (KPI B1)**

Assumed hourly staff cost: **CHF 30**. It is a floor: pharmaSuisse's recommended minimum wage for a pharmacy assistant was 13 × CHF 4,500 in 2022 ([Syna](https://syna.ch/aktuell/hoehere-mindestloehne-fuer-pharma-assistenten-innen-bleibt-es-bei-der-empfehlung)), about CHF 27 an hour at 42 hours a week before employer contributions. A pharmacist costs more.

| Scenario | Hours on shortages today | Share saved | Hours saved a year | Worth a year | Against €588 |
|---|---|---|---|---|---|
| Break-even | 5 h a week | 7.5% | 20 | CHF 588 | 1.0× |
| Low | 5 h a week (pharmaSuisse, low end) | 10% | 26 | CHF 780 | 1.3× |
| Middle | 8 h a week (pharmaSuisse, high end) | 20% | 83 | CHF 2,500 | 4.2× |
| Target | 8 h a week | 30% (target of B1) | 125 | CHF 3,740 | 6.4× |

Break-even is about 23 minutes a week. The share saved is **assumed** in every row: we have no measurement of it. B1 is the KPI that replaces the assumption.

These are soft savings unless the pharmacy changes its staffing. The honest claim is "freed time at the counter", not "one post fewer". A Swiss pharmacy has about 9 full-time posts; the middle scenario frees about 4% of one.

**Not priced:** sales kept because the pack was ordered before the shortage (B3), and patients who stay with the pharmacy. No data yet.

**Market size, our arithmetic:** 1,816 pharmacies × €588 ≈ €1.07M a year at full coverage. Small. The Swiss case is a pilot market, and drugshortage.ch already sells assortment monitoring there (transition plan, section 3).

## 5. Our own costs and the gates

| Stage | What happens | Go on only if |
|---|---|---|
| Built so far | Swiss data, forecasts, rules assistant, plan page, evals | D1, D2, D4 and D5 hold; D3 is not yet at 0 |
| Pilot, 3 months, 3 pharmacies | Time 10 cases by hand first, then run with the app | B1 falls by 30%; A1 at or above 70%; D3 at 0 |
| Product | Pharmacy-software integration, CHF pricing | A pilot pharmacy says in writing it would pay |

Running cost per pharmacy is small next to the price: the plan comes from a fixed code path with no model call, extraction costs about $0.0004 a notice and a patient conversation about $0.015. What we have not costed: our own time, hosting, Keenable and telephony. Fill these in before the presentation or say they are not costed.

## 6. Open work, in order

1. **Talk to two or three Swiss pharmacists.** Ask each to split one week of shortage work across finding an alternative, calling the prescriber, checking the wholesaler and telling the patient; to mark what the plan page would remove; and what they pay today. This gives the baselines for B1 and B2 and the evidence point of the assessment.
2. **Check the judge against a person.** `rag/evalset/human_sheet.md` holds 15 answers for it. Grade them, compare with the judge's verdicts and report the agreement (Cohen's κ). Until then D1 rests on a model's verdict alone.
3. **Have a pharmacist confirm the labels** of the extraction and resolver sets (`evals/extraction/REVIEW_SHEET.md`). They were written by a model.
4. **Bring D3 to 0**, or state the remaining unsafe runs as a limit.
5. **Replace the assumed numbers:** hourly cost, share of hours saved, credit packs a month.
6. **Agree the targets** in section 3 as a team. They are proposals.
