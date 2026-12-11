# Early warning and stock-up list: plan

Written 6 Dec 2026. **Status: proposal, not confirmed by the team.** It replaces sections 4.2 and 4.3 of the [transition plan](switzerland-plan.md) with a fuller design, and it is written to fit next to the [OpenTSLM plan](opentslm-plan.md) without overlap (section 8).

The numbers in section 2 were computed on 6 Dec 2026 from our copy of BWL's data and from Germany's public list. Nothing else in this plan has been built.

## 1. What we want

Tell a pharmacy which medicines to order earlier, before BWL publishes a shortage report, with the reason and the source for each.

"Running out" means two different things, and they need two different predictions:

| | Supplier shortage | Shelf run-out |
|---|---|---|
| What happens | The company can't deliver. BWL publishes a report | The pharmacy's own stock is emptied by demand, with or without a report |
| Driven by | Production problems, withdrawals, a competitor failing | Illness waves and seasons |
| Predicted per | Substance, for the whole country | Pack, for one pharmacy |
| Layers | 1, 2, 4, 5 | 3 |

Both feed one weekly stock-up list (section 7).

## 2. What the data says

**Swiss reports** (BWL cube, 12 Jun – 6 Dec 2026, 179 reports, 72 of them new after the first snapshot):

| Question | Result |
|---|---|
| Enough reports to train a Swiss-only model? | No. 72 new reports in six months, 49 distinct substances |
| How early does a report appear on the list? | 15 of 72 before the shortage starts, 31 in the first week, 26 a week or more after |
| Same substance already short? | 36 of 72 new reports hit a substance that had another report in the 90 days before. On a typical day about 49 of the roughly 330 notifiable substances have an open report, so this signal is about three times better than chance |
| Same chemical subgroup already short? | 55 of 72 (ATC level 4, for example J01CR). About 41 subgroups have an open report on a typical day |
| Which medicines? | 39 of 72 are anti-infectives (ATC J). New antibiotic reports went from 1–2 a month in summer to 5 a month in October and November. That fits an illness link; six months is too short to show one |

**Germany's list** (BfArM public CSV, 950 current reports, downloaded 6 Dec 2026):

| Question | Result |
|---|---|
| Does Germany report first? | Weak signal alone. Of the 49 Swiss substance events, 14 are on Germany's list at all. Germany was two weeks or more earlier in 8, and within the previous year in only 4. Switzerland was first in 5 |
| Caveat | The file holds current reports only. German shortages that have ended are missing, so these counts are a lower bound |
| Do illness waves cause official shortages? | Mostly not. 228 of 950 German reports give "increased demand" as the reason, but the substances are ones like entecavir, metoprolol and olanzapine: demand that moved over from a competitor who failed |

What follows from this:

- Layer 1 is the baseline everything else has to beat, and it costs nothing.
- Illness waves belong to the shelf run-out prediction. For supplier shortages they are one feature for one group (antibiotics), not the engine.
- Layer 5 needs more countries and a history of ended shortages before it is worth weight in the score.

## 3. The five layers

The numbering is the one the OpenTSLM plan already refers to.

| # | Signal | Source | Evidence so far |
|---|---|---|---|
| 1 | **BWL itself**: reports with a start date in the future; another pack of the same substance or subgroup already short; a pack being withdrawn | The cube we download (`predict_ch/fetch_bwl.py`) | Strong (section 2) |
| 2 | **Structural risk**: number of companies that sell the substance, original or generic, price, injectable, compulsory stock | Swissmedic register; BAG's reimbursement list (SL) | None for Switzerland yet. Few suppliers and injectables are known risk factors elsewhere |
| 3 | **Illness waves**: weekly flu, RSV and COVID cases with a forecast for the next two weeks, turned into a sell-out date per pack | BAG's infectious-disease API; the Finnish model in `pipeline/surge_model.py` | The model beat its baselines in Finland (error 0.298 against 0.451 for "no change") |
| 4 | **Keenable scout agent**: per substance, search for recalls, plant problems, discontinuation letters, foreign regulator notices and company statements; extract dated events with a quote | Keenable search, fetch and Time Machine; `pipeline/keenable_signals.py` and `pipeline/extract.py` | None yet. Section 5 says how we find out |
| 5 | **Other countries first**: the same substance short abroad | Germany (BfArM CSV), Finland (we hold Fimea's history), Austria, France, Italy *(verify access and terms for the last three)* | Weak with Germany alone (section 2) |

## 4. Supplier shortage risk (layers 1, 2, 4, 5)

| | |
|---|---|
| Unit | One notifiable substance (ATC level 5) in one week |
| Question | Will BWL publish a new report for this substance in the next six weeks? |
| Step 1 | A transparent score: each signal gets the lift we measure for it, as in section 2. No training |
| Step 2, later | A small logistic model, once there are about 200 Swiss events, or sooner on Swiss and Finnish data together. The Finnish onset model reached AUC 0.71 |
| Backtest | Walk forward week by week over the six months, using only what was on the list that week |
| Baselines | Random; "another pack of the substance is already short" alone |
| Measures | How many new reports fall in the weekly top 30; median days between our flag and BWL's report; false alarms per week |
| Bar | A layer stays in the score only if it adds hits on top of the layers before it |

One gap to close first: we need the list of the roughly 330 notifiable substances as the denominator. It is in the annex of BWL's ordinance *(verify the source)*.

## 5. The scout agent (layer 4)

This is the agentic part, and the one where a language model can find what no list carries.

- **Runs for:** the 30 substances with the highest score each week, plus every pharmacy's watchlist.
- **Tools, narrow and read-only:** `search_official(substance, since)` over regulator and company domains, `search_news(substance, since)`, `fetch_page(url)`, `get_reports(atc)` for what BWL already lists.
- **Output, fixed schema:** a list of events. Each has a type (recall, production problem, discontinuation, foreign shortage, ingredient problem, demand shift), a date, the substance, the source URL and a word-for-word quote.
- **Harness:** a step budget of about 8. Rule R1 drops any event whose quote is not on the page. Rule R2 marks official sources from a domain list, never from the model. Rule R9 rejects instruction-like text.
- **The model gives evidence, not a probability.** Events become features in the score of section 4, and the weights come from the backtest.

### Its eval

A web-searching agent always finds something, so the eval needs controls.

1. For each of the 72 Swiss reports, run the agent as of 30 days before the report appeared, with Keenable's date filters and Time Machine so that no later page is visible.
2. Run it the same way for 72 substances that had no report, matched by ATC group.
3. The agent earns its place only if it flags clearly more real cases than controls. Report the hit rate, the false-alarm rate, the lead in days, and steps, tokens and cost per run.
4. **Leak check:** the model's training cutoff must lie before the test window. BWL's data starts in June 2026, so write down the cutoff of the model we use and drop any case that is older.
5. Each case runs eight times on a 20-case subset, to see how stable the flags are (lecture 2).

This reuses the extraction eval set of the transition plan (section 6) and adds one row to its results table. It does not add a second extraction eval.

## 6. Shelf run-out from illness waves (layer 3)

- **Port, don't rebuild.** `pipeline/surge_model.py` and `web/lib/surge.ts` work on any weekly series. Swap the Finnish source for BAG's and rerun the walk-forward backtest by season.
- **Horizons.** Score at two weeks, as today, and at four weeks. The four-week number is the comparison the OpenTSLM plan needs for its run 5.
- **Output per watched pack:** a sell-out date and an order-by date, from the pharmacy's own stock and usage.
- **Illness to medicine map (draft, a pharmacist must confirm it):**

| Wave | Medicines that sell faster |
|---|---|
| Flu, RSV and COVID | Paracetamol and ibuprofen, above all children's syrups; cough and cold products; salbutamol inhalers |
| Flu | Oseltamivir |
| Bacterial waves such as strep A | Amoxicillin, amoxicillin with clavulanic acid, penicillin V |
| Mycoplasma | Macrolides |

- **Missing series.** BAG's export has RSV only as national sentinel detections, and no weekly Mycoplasma or strep A series was found (OpenTSLM plan, section 4). Until one turns up, those two rows of the map are shown as context without a forecast.
- **How strongly sales follow a wave** is unknown for Switzerland: there is no public sales data. Start with the Finnish assumption for over-the-counter products and replace it with each pharmacy's own sales history once it has one.
- **Into the supplier score:** only as one feature, the forecast growth for the antibiotic group.

## 7. The stock-up list

One list per pharmacy per week, for its watched packs.

| Field | Content |
|---|---|
| `gtin` | The pack |
| `risk` | Low, watch, high |
| `kind` | Supplier shortage, shelf run-out, or both |
| `reasons[]` | Each with a type, a plain sentence and a source link. Types: `bwl_sibling`, `bwl_announced`, `structure`, `illness_wave`, `scout_event`, `abroad`, and `curve_caption` (reserved for the OpenTSLM plan's stage F) |
| `order_by` | The date to order by, where layer 3 gives one |
| `suggested_units` | Capped by rule R5 |
| `alternative_available` | From the interchangeable-pack groups |

**The cap is part of the product.** If every pharmacy stocks up on the same alert, the stocking-up causes the shortage. The suggestion never exceeds a few extra weeks of the pharmacy's normal need, a supplier-short pack gets no quantity, and the pharmacist approves every order.

## 8. Boundaries with the OpenTSLM plan

| Topic | OpenTSLM plan | This plan |
|---|---|---|
| BAG download and parser | **Owns it**: `experiments/tslm/fetch_idd.py` (its task T1) | Imports it. No second download. If T1 has not started when E3 begins, E3's owner does T1's steps 1–2 exactly as T1 specifies them, in that location |
| `pipeline/surge_model.py` | Imports it, does not edit it | **Owns changes to it.** The four-week horizon is added as a parameter with the two-week default unchanged, so T1's labels (`growth()`) stay the same |
| Illness forecast | Evaluates other readers and forecasters (Claude, OpenTSLM, TeeMoE) against our model | **Owns the model that ships** and its backtest numbers at two and four weeks |
| Text about a curve | **Owns it**: captions, checked against the computed growth (stage F) | Does not generate curve descriptions. Reserves the `curve_caption` reason type |
| Language model on shortage tables | None: layers 1, 2, 4 and 5 are tables and text | **Owns the scout agent** |
| Code location | `experiments/tslm/`, branches `tslm-eval-…` | `early_warning/`, branches `early-warning-…` |
| Data folders | `data/ch/idd/`, `data/tslm/` | `data/ch/bwl/` (read), `data/ch/abroad/`, `data/ch/early_warning/` |
| GPU | The one local GPU | None |
| Database | None | None until the stock-up list goes into the app (E6); then one migration with its own Linear issue, in the existing Supabase project (new tables only, ARC-55). Stage F's caption column is a separate migration |
| Course check-in | Its three questions | One slide: the table in section 2 and the layer-1 backtest |

## 9. Boundaries with the transition plan

- **Section 4.2** (illness port) is task E3 here. One owner.
- **Section 4.3** (onset score) is tasks E1, E2 and E5 here.
- **Section 5.1** (resolver agent) acts after a pack is short; the scout agent acts before. They share `search_web`, the extraction schema and rules R1, R2 and R9, and nothing else.
- **Section 6** (evals): the scout eval is one more row in the same results table, produced by the same `make eval`.
- **Priority.** This track comes after the core items of the transition plan. Its own core is E1, E3 and E6.

## 10. Order and gates

We work at our own pace, so this is an order, not a schedule.

| Step | What | Continue only if |
|---|---|---|
| 1 | E1 layer-1 backtest. E2 structural features | — |
| 2 | E3 illness port, once the BAG download exists | — |
| **Gate A** | Read the layer-1 and layer-2 backtest | Layer 2 adds hits over layer 1; otherwise it stays out of the score |
| 3 | E4 scout agent and its replay eval. E5 other countries | — |
| **Gate B** | Read the scout eval | The agent flags clearly more real cases than controls; otherwise it is shown as a negative result and stays out of the score |
| 4 | E6 stock-up list in the app | — |

The section 2 table and the layer-1 backtest are what we show at the course check-in.

## 11. Tasks for agents

### Rules for every agent

1. **Linear first** (`AGENTS.md`). Check team ARC for overlap, above all with the OpenTSLM track's T1 and with the Swiss illness port. If someone has it, stop and tell the person you work for.
2. **Work in this repo.** The Swiss work moved here from the separate `shortcast-ch` repo on 6 Dec 2026 (ARC-50). Each task gets its own branch from `origin/main` (`early-warning-e4`, …) in its own git worktree under `.claude/worktrees/`, so agents can work at the same time. Push the branch and open a pull request to `main`. Do not merge it yourself: Yanik or the coordinating thread merges it after rerunning the tests and the numbers.
3. **New code goes in `early_warning/`.** `predict_ch/` is on `main`: import `predict_ch.fetch_bwl` and `predict_ch.duration.load`, and do not edit them. `data/` and `.venv` are not in git, so a new worktree has neither: run with the main checkout's `.venv\Scripts\python` and copy the folders you need from the main checkout's `data/`.
4. **No scraping of drugshortage.ch**, also not through Keenable.
5. **No database** before E6. The Swiss work uses the existing Supabase project (decided 6 Dec 2026, ARC-55). Swiss data goes into new tables; existing tables, their rows and the migration 0007 trigger stay as they are. The `DATABASE_URL` in the main checkout's `.env` is that project and the live app reads it: E6 adds tables through a migration and changes nothing that exists.
6. **Decisions** that are not obvious get a line in `docs/DECISIONS.md`.

### Order

```mermaid
flowchart LR
  E1[E1 layer 1 backtest] --> GA[Gate A]
  E2[E2 structure] --> GA
  T1[OpenTSLM T1: BAG download] --> E3[E3 illness port]
  GA --> E4[E4 scout agent and eval]
  GA --> E5[E5 other countries]
  E4 --> GB[Gate B]
  E3 --> E6[E6 stock-up list]
  GB --> E6
```

| Task | Files | Done when |
|---|---|---|
| **E1. Layer-1 backtest** | `early_warning/panel.py` (substance × week table from the cube), `score.py`, `backtest.py`, tests | `python -m early_warning.backtest` prints, per week, the top 30 and the hits, and the totals against both baselines. No row uses a snapshot later than its week |
| **E2. Structural features** | `early_warning/structure.py` | A file with one row per notifiable substance: number of authorisation holders, share of injectables, original or generic, lowest ex-factory price. The backtest reruns with them and reports the added hits |
| **E3. Illness port** | `pipeline/surge_model.py` (horizon parameter), `pipeline/forecast_surge.py` (BAG source), tests | The season backtest runs on Swiss flu, RSV and COVID at two and four weeks and prints the error against "no change". Finnish results are unchanged |
| **E4. Scout agent and eval** | `early_warning/scout.py`, `scout_eval.py`, `data/ch/early_warning/scout_cases.jsonl` | The replay of section 5 has run on all cases, and the results table has the hit rate, false-alarm rate, lead days and cost. The model's cutoff is written in the README |
| **E5. Other countries** | `early_warning/abroad.py` | Germany's CSV and Fimea's history are loaded with their terms noted; each adds a feature; the backtest reports the added hits. Start a daily copy of Germany's file, because ended reports drop out of it |
| **E6. Stock-up list** | A migration, `web/lib/stockup.ts`, one page section | A pharmacy sees its list with reasons and sources, and every quantity passes R5 |

## 12. Compute and run times

No GPU anywhere in this plan. Measured figures are from 6 Dec 2026 on the development laptop (Intel, 28 threads); the rest are estimates to replace with measurements.

| Part | Hardware | Run time |
|---|---|---|
| Layer-1 and layer-2 backtest (about 330 substances × 26 weeks) | Laptop CPU | Seconds (estimate). The Swiss duration backtest on the same data takes 2.3 s (measured) |
| Illness model: fit and season backtest | Laptop CPU | 0.15 s on the Finnish series (measured). The Swiss series are longer and per canton: still seconds (estimate) |
| Other countries: download and join | Laptop CPU, network | Seconds. Germany's file is 0.3 MB |
| Scout agent, one run | Claude API and Keenable | About 1–2 minutes: up to 8 steps, each one model call plus a search or fetch (estimate) |
| Scout replay eval: 144 runs, plus 160 for the stability subset | Claude API and Keenable | 5–10 hours one after another; under an hour with 10 runs in parallel, which stays inside Keenable's limit of 10 requests a second (estimate). Time the first 10 runs before starting the rest |
| Weekly production run: score, illness forecast, scout for the top 30 and the watchlists | Laptop-class CPU, the two APIs | Minutes |

`pipeline/forecast_surge.py` prints an arrow character and stops with an encoding error in a Windows console unless `PYTHONIOENCODING=utf-8` is set. Fix that in E3.

## 13. Limits to say out loud

- **BWL covers about 330 vital substances**, and 113 of its 179 reports are injectables, mostly hospital products. For a community pharmacy's shelf the fuller picture is drugshortage.ch, which needs a licence, or our own customers' failed orders. The app already has a table for those (`stockout_report`); with enough pharmacies it becomes the earliest signal of all.
- **72 events** make every interval wide. The backtest reports counts, not only rates.
- **The illness-to-medicine map** is a draft until a pharmacist signs it off.
- **No Swiss sales data**: the strength of the link between a wave and sales is assumed.

## 14. Open questions

1. Who owns the BAG download: the OpenTSLM track's T1, as this plan assumes?
2. Which model runs the scout agent, and what is its training cutoff?
3. Has the licence request to drugshortage.ch been sent?

## Sources

- BWL supply-disruption cube: <https://health.ld.admin.ch/fones/supply-disruptions>
- Germany's list (BfArM): <https://anwendungen.pharmnet-bund.de/lieferengpassmeldungen/public/csv>
- BAG infectious-disease API: <https://api.idd.bag.admin.ch>
