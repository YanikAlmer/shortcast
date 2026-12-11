# early_warning: will BWL report a new shortage for this substance?

Code for the [early-warning plan](../docs/course/early-warning-plan.md). Each task adds its own section here.

## Stock-up list (task E6)

One list per pharmacy per week: which watched packs to order earlier, and why (plan, section 7). It is built only from the three parts that passed their tests; the rejected layers (structure, scout agent, other countries, OpenTSLM) are never risk reasons.

```
.venv/Scripts/python -m early_warning.seed_stockup_demo        # demo pharmacy + 36 watched packs (loads ch_pack if empty)
.venv/Scripts/python -m early_warning.stockup --dry-run        # build and print, write data/ch/early_warning/stockup.json
.venv/Scripts/python -m early_warning.stockup                  # build and write a run to ch_stockup_run / ch_stockup_item
.venv/Scripts/python -m early_warning.stockup --check-cutoffs  # the hit-rate table behind the risk cut-offs
.venv/Scripts/python -m early_warning.stockup --load-packs      # reload the Swissmedic register into ch_pack
.venv/Scripts/python -m unittest early_warning.tests.test_stockup
```

The job needs `psycopg` and `python-dotenv` (both in `pipeline/requirements.txt`) and reads `DATABASE_URL` from the environment, this checkout's `.env`, or the main checkout's `.env` when run from a worktree. Tables: migration `supabase/migrations/0020_ch_stockup.sql` (new `ch_` tables only). The page is `/app/stockup` (`web/app/app/stockup/page.tsx`, `web/lib/stockup.ts`).

**What one row holds** (`ch_stockup_item`):

| Field | From |
|---|---|
| `risk` low / watch / high | The higher of the supplier risk and the shelf risk |
| `kind` | `supplier`, `shelf` or `both`; empty when the risk is low |
| Supplier risk | The pack itself has an open BWL report: **high**, and no quantity. Otherwise this week's layer-1 rank of its substance: top 10 **high**, ranks 11–30 **watch**, the rest **low** (cut-offs below). Packs whose substance is not notifiable get no supplier forecast |
| Shelf risk | Packs in the draft illness map with known stock and usage: the BAG two-week forecast (flu and COVID; RSV held at today's level) turned into a sell-out and order-by date, a port of `web/lib/surge.ts`. "Order now" **high**, "order this week" **watch**; low when no wave moves demand |
| `reasons[]` | `bwl_sibling` (another pack or a related medicine on BWL's list, a withdrawal), `bwl_announced` (a shortage with a future start), `bwl_duration` (this pack is short: BWL's announced end and how many past reports with such a date were still short after 30 and 90 days, `predict_ch/calibrated.py`; a withdrawal or a missing end date is stated as a fact), `illness_wave` (BAG counts and forecast). Each has a plain sentence and a source link: the report's observation on LINDAS, or the pathogen's page on BAG's Infectious Diseases Dashboard (RSV: the respiratory-viruses page). The CSV export the forecast uses stays in the reason as `data_url` |
| `order_by`, `sellout_date` | From the shelf part, where the illness map gives one |
| `alternative_available` | Another authorised pack of the same ATC code, strength and form from another holder (co-marketing copies don't count), not on BWL's list today. Strength and form are read from the register's product name, split at the first comma that is not a decimal comma ("Fraxiparine 0,3 mL, Injektionslösung" is 0.3 ml, form "Injektionslösung"). A combination keeps both parts ("300/12,5 mg" is 300 mg/12.5 mg). `null` when the name has no strength or no form. A plain fact: it never changes the risk |
| `suggested_units` | Not stored: `web/lib/stockup.ts` computes it through rule R5 (`r5SurgeCap`). A supplier risk stocks up to the 30-day forecast need minus stock on hand, a shelf run-out to the next delivery after the wave (19 days). A supplier-short pack gets no quantity; without usage the pharmacist sets it |

**Risk cut-offs** (`RANK_HIGH = 10`, `RANK_WATCH = 30` in `stockup.py`). From the layer-1 walk-forward backtest, 20 weekly lists whose 42-day window had closed:

| Weekly rank | Substance-weeks | New BWL report within 6 weeks |
|---|---|---|
| 1–10 | 200 | 42 (21%) |
| 11–30 | 400 | 43 (11%) |
| 31–60 | 600 | 27 (4.5%) |
| 61+ | 5,860 | 181 (3.1%) |
| All | 7,060 | 293 (4.2%) |

These are the numbers `python -m early_warning.stockup --check-cutoffs` gives on the frozen 6 Dec copy (`data/ch/bwl/frozen-2026-12-06/`); a test (`test_band_rates_match_the_frozen_copy`) keeps the table and `BAND_RATES` equal to them. The pilot's audit once gave 44 for ranks 11–30: that run read the running copy on 8 Dec, before it was frozen, and the file state it saw cannot be rebuilt. It is not tie order: the ranking breaks ties by score, report count, recency and ATC code, and every rerun on the frozen copy (old and current code, any hash seed) gives 43.

30 is the list size the backtest used from the start; 10 was chosen on 6 Dec 2026 after reading this table, so the 21% is in-sample. A substance with no active signal is never above low.

**Run of 6 Dec 2026** (BWL to 6 Dec, register of 30 Nov, BAG data version 20261202): 36 demo packs, 13 high, 10 watch, 13 low; 15 supplier, 8 shelf, none both. Flu ×1.76 and COVID ×1.11 for the next two weeks. Context 3.1 s, whole run 3.6 s; seeding the demo (with the 18,198-pack register) 7.0 s, on the development laptop.

**Run of 7 Dec 2026** (run 2, after the demo change below): the same 13 high, 10 watch, 13 low. Seed 3.1 s, job 4.9 s.

**Run 5, 7 Dec 2026** (forms compared through the table, ARC-77): identical to run 4 item by item. On the 6 Dec context no watched pack changes; across the 13,852 register packs with a strength, 922 gain an alternative (6,970 → 7,892), none lose one, and no risk level changes. Job 5.0 s.

**Limits:**

- **Layer 1 knows only substances that already have reports.** 24 of the 27 reports it caught had an open report already. The page calls it a follow-on warning, gives the top-10 rate with its evidence (9 substances, 90% interval 13–29%) and says it does not foresee shortages of substances with no open report.
- **BWL covers vital substances only.** Paracetamol and ibuprofen tablets, cough syrups and salbutamol are mostly not on it, so for them only the shelf part speaks.
- **The illness-to-medicine map is a draft** and the elasticities are the Finnish assumptions of `web/lib/surge.ts` (salbutamol takes the fever-and-pain value). No Swiss sales data. Strep A and Mycoplasma have no Swiss weekly series: their rows are context only.
- **The duration model (`duration_now`) is no longer shown** (ARC-86); it is kept as the tested alternative. It is applied on the last snapshot with rows built on a 7-day grid ending that day (the first `(last − first) mod 7` days are left out of the prediction rows only).
- **Alternatives compare names**, not declared quantities: the register's declarations are missing for many dosage strengths. Forms compare through the table in `early_warning/forms.py`, shared with the resolver: "comprimés pelliculés", "compresse rivestite con film" and "Filmtabletten" are one form. A name the table does not know only equals itself as written ("granulato per soluzione orale in bustina" does not match "granulato per soluzione orale"), and a pack without a form name gets `null`. The table was written by a model; no pharmacist has checked it. A combination of three or four substances keeps every part ("5mg/10mg/1.25 mg", "5/160/12.5 mg"), and micrograms compare in every spelling ("μg", "µg", "mcg", "ug"). A combination written without any unit ("Symbicort 200/6") still reads as its first number. Wholesaler stock is not checked.
- **Demo data.** There are no Swiss pharmacies yet: the demo pharmacy's stock and usage are made up, and the page says so. Four demo packs have unknown usage. One of them is chosen by a rule so that the "you set the quantity" case shows on a high-risk pack: of the packs BWL does not report short, the one with the best supplier rank in the run of 6 Dec (Ciproxin 500, rank 2; the lower GTIN broke a tie).

## Scout agent and replay eval (task E4)

Layer 4: for one substance, an agent searches the web for dated evidence of a coming shortage (recall, production problem, discontinuation, foreign shortage, ingredient problem, demand shift) and returns events with a word-for-word quote. Plan, section 5. E4 built the cases, the agent and its tests, ran 10 pilot runs, fixed four rules (commit 445fe77, before any further run), then ran the full replay (144 runs) and a stability subset (160 runs) for **Gate B**.

```
.venv/Scripts/python -m early_warning.scout_eval --build-cases     # -> data/ch/early_warning/scout_cases.jsonl (committed)
.venv/Scripts/python -m early_warning.scout_eval --run 144         # all 144 cases -> data/ch/early_warning/scout_runs.jsonl
.venv/Scripts/python -m early_warning.scout_eval --stability 160   # 20 cases x 8 runs -> scout_stability.jsonl
.venv/Scripts/python -m early_warning.scout_eval --summary         # Gate B tables, costs, stability
.venv/Scripts/python -m unittest early_warning.tests.test_scout
```

### Gate B: does the scout flag clearly more real cases than controls? (6 Dec 2026)

**No.** Under the main flag (a fresh event from any source that is not an aggregator site), the scout flagged 22 of 72 real cases and 26 of 72 controls (exact McNemar p = 0.62), and 10 of 41 against 14 of 41 among the pairs with no open report (p = 0.54); no flag definition and no subset gives real cases more flags than controls, and the 8 repeat runs point the same way.

Pairs: real case and its matched control, same replay date (30 days before BWL's report). Real / control = cases flagged. Discordant = real flagged and control not / control flagged and real not. p = exact McNemar (sign test on the discordant pairs), two-sided; p (one-sided) tests "real flagged more often".

| Set | Flag | Pairs | Real | Control | Discordant | p | p (one-sided) |
|---|---|---|---|---|---|---|---|
| All 72 | any fresh event | 72 | 37 | 38 | 15 / 16 | 1.00 | 0.64 |
| All 72 | **not aggregator (main)** | 72 | **22** | **26** | 16 / 20 | **0.62** | 0.80 |
| All 72 | official only | 72 | 13 | 16 | 12 / 15 | 0.70 | 0.78 |
| All 72 without the 5 pilot pairs | any | 67 | 34 | 35 | 13 / 14 | 1.00 | 0.65 |
| | not aggregator | 67 | 21 | 23 | 15 / 17 | 0.86 | 0.70 |
| | official | 67 | 12 | 15 | 11 / 14 | 0.69 | 0.79 |
| 41 with no open report | any | 41 | 20 | 21 | 8 / 9 | 1.00 | 0.69 |
| | **not aggregator (main)** | 41 | **10** | **14** | 10 / 14 | **0.54** | 0.85 |
| | official | 41 | 7 | 9 | 7 / 9 | 0.80 | 0.77 |
| 41 without the pilot pairs | any | 36 | 17 | 18 | 6 / 7 | 1.00 | 0.71 |
| | not aggregator | 36 | 9 | 11 | 9 / 11 | 0.82 | 0.75 |
| | official | 36 | 6 | 8 | 6 / 8 | 0.79 | 0.79 |
| All 72 without the 5 leak-risk pairs | any | 67 | 35 | 36 | 13 / 14 | 1.00 | 0.65 |
| | not aggregator | 67 | 20 | 25 | 14 / 19 | 0.49 | 0.85 |
| | official | 67 | 11 | 15 | 10 / 14 | 0.54 | 0.85 |

**Flag rules** (in scoring code, `scout.flags` and `scout_eval.rescore`, fixed before the full replay):

- An event counts only if it is dated within **180 days before the replay date**, and so is its page's publication date where Time Machine knows it. Older or undated events stay in the runs file marked `stale`. 45 of 169 kept events were stale.
- **Aggregator sites** are their own source class (`AGGREGATORS`: mobidoctor.eu, eusafetywatch.com, medfinder.com, rxstat.ca, shortagetracker.com.au, raremedication.com, voxsanity.com.au, medtree.com.au, idkrx.com, medikamio.com, drugs.com), fixed from the pilot's domains. Three definitions: **any** fresh event; **not aggregator** (main); **official** = regulator or company domain list.
- Other hosts behind counting events, reported and not reclassified: ashp.org (2 real, 2 control), coldchaincheck.com, theintelligent.ch and tara24.at (1 real each), plus news and society sites.

**Where the flags came from.** Fresh events by source: regulators 14 on real cases against 23 on controls, companies 2 against 1, aggregators 24 against 23, other 20 against 17. Official sources do not favour real cases either: foreign regulators list shortages of many substances that never reach BWL.

**Lead time.** The replay date is 30 days before the report by construction, so a flag on a real case is 30 days' lead. The earliest counting event on the 22 flagged real cases (main flag) was dated a median of 124.5 days before the report (34 to 195).

**False alarms among controls:** 26 of 72 (36 %) under the main flag, 38 of 72 with any fresh event, 16 of 72 from official sources.

**Stability** (`scout_stability.jsonl`): 10 seeded pairs from the 41, outside the pilot and with no leak risk, 8 runs each (160 runs).

| Flag | Cases with all 8 runs agreeing (of 20) | Real flag rate | Control flag rate | Per run: real / control flagged (of 10) |
|---|---|---|---|---|
| any | 7 | 37.5 % | 53.8 % | |
| not aggregator (main) | 9 | 18.8 % | 42.5 % | 2/5, 1/4, 1/3, 3/4, 0/4, 2/7, 3/3, 3/4 |
| official | 15 | 3.7 % | 32.5 % | |

The same case flips between runs often (11 of 20 cases are not unanimous under the main flag), so one run per case is noisy, but in no repeat did real cases get more flags than controls.

**Leak risk.** Model `claude-sonnet-5-5`, training-data cutoff June 2026 (below). The 5 pairs with report dates 15 Apr, 15 Jun, 19 Jun, 29 Jun and 29 Jun 2026 have leak risk. Main flag on them: real 2 of 5 (the two 29 Jun reports), control 1 of 5. Dropping them changes nothing (table above).

**Time and tokens per run** (144 replay runs): median 22.8 s and 25,951 tokens (mean 23.3 s, 29,807), 4.1 steps and 3.5 Keenable Time Machine calls on average. Notional cost $12.61 for the 144 (about $0.09 per run, billed to the subscription), $13.10 for the 160 stability runs. Wall time at 5 at once: 680 s for the replay (17:53–18:05 UTC), 737 s for the stability runs (18:05–18:17 UTC). No rate limit and no error.

**Rules in the full replay:** R1 dropped 4 events; R9 dropped no line; the block list removed 345 search results (drugshortage.ch, BWL, swissmedic.ch); the date gate dropped 1 result (12 in the stability runs); no fetch was refused. No swissmedic.ch page or snippet is in either runs file.

**Swissmedic.** swissmedic.ch is blocked since 445fe77: its terms of use (Nutzungsbeschränkungen) forbid automated querying and storage without express permission (RSS excepted). One pilot run (fluconazole, `R-J02AC01-10143db2`) had fetched a swissmedic.ch page; its text and 10 swissmedic.ch search snippets were deleted from the local pilot file (`scout_runs_pilot_v1.jsonl`, not in git).

**Who does what.** Our code runs the loop (`early_warning/scout.py`): a budget of 8 steps, three read-only tools, the date gate and rules R1, R2 and R9. The model only picks the next step and writes events. Each step is one `claude -p` call on the Claude subscription with a fixed JSON schema: no Claude tools, no MCP, no settings, no session, `ANTHROPIC_API_KEY` removed from the subprocess, at most 5 runs at once, stop on a rate-limit error, no retries (as `experiments/tslm/readers/claude_text.py`). The last step's schema allows only `finish`. Model: **`claude-sonnet-5-5`**.

| Tool | What it does |
|---|---|
| `search_official(query)` | Keenable search; keeps results from the regulator and company domain lists only |
| `search_news(query)` | Keenable search; every result that is not blocked |
| `fetch_page(url)` | A page that one of this run's searches returned. Any other URL is refused (`fetch_refused`) |

`get_reports(atc)` from the plan is **not** a tool in the replay: BWL's data is the answer, and the layer-1 score already covers it.

**The date limit, and how it is enforced.** A run replays the web as of 30 days before the report (`as_of`, 00:00 UTC).

1. Every search is a Keenable **Time Machine search** (`/v1/time-machine/search` with `as_of`), which only returns pages stored by then. Every page is a **Time Machine fetch** (`/v1/time-machine/fetch` with `as_of`), never a live read. Live search and live fetch are not reachable from the replay.
2. In code, on top: a search result or page whose `acquired_at` or `published_at` is after `as_of` is dropped before the model sees it or R1 checks it (`date_dropped`). In the 10 runs it dropped nothing; Time Machine had already held the line.
3. Blocked domains: drugshortage.ch always (licence terms) and swissmedic.ch always (terms of use, see above); in the replay also BWL's pages and data (`bwl.admin.ch`, the LINDAS cube, its dashboard). Dropped from results, refused as pages, and an event citing them is dropped.

What this does not cover: a page *stored* before `as_of` can still describe things dated later, for example an announced end date. That is not leakage. And the model's own training data is the other path, below.

**Rules, in code** (`scout.py`, tested in `tests/test_scout.py`):

- **R1**: an event is kept only if its quote, at least 25 characters, is on the Time Machine copy of the cited page. Whitespace, typographic quotes and dashes, and markdown marks are normalised. If the model did not fetch the page, the harness fetches it at `as_of` to check.
- **R2**: the source kind (regulator, company, aggregator, other) comes from the domain lists, never from the model. The summary recomputes it from the URL, so a list change applies to old runs too.
- **R9**: lines that read like instructions to a model are removed from every snippet and page before the model sees them, and an event whose quote reads like one is dropped.

**Cases** (`scout_cases.jsonl`, 144 lines):

- **72 real.** The new BWL reports. The report date is the earlier of BWL's publication date and the first daily snapshot that holds it; `pub` often precedes `first_seen` by two weeks. `no_open_report` marks the **41** whose substance had no open report in the last snapshot before the report, the set layer 1 misses.
- **72 controls.** One per real case, on the same `as_of` date: a notifiable substance that never appears in BWL's cube, from the same ATC level-4 subgroup where possible. Match levels: ATC-4 29, ATC-3 25, ATC-2 13, ATC-1 5. All 72 control substances are distinct.
- **Same inputs for both kinds**: register substance name, ATC code and up to 12 Swiss brand names. Nothing in the prompt says which kind a case is.

**Leak check.** Training-data cutoff of `claude-sonnet-5-5`: **June 2026** (also its reliable knowledge cutoff; month only), from Anthropic's [models overview](https://platform.claude.com/docs/en/models/overview), read 6 Dec 2026. Opus 5.5, Haiku 5.5 and Fable 5.2 have the same cutoff. A case has `leak_risk` when its report date (for a control, its pair's) is on or before 30 Jun 2026. That is **5 of the 72 pairs**: the reports dated 15 Apr, 15 Jun, 19 Jun, 29 Jun and 29 Jun 2026, all first seen between 16 and 30 Jun. They stay in the file, and the full eval reports them separately or drops them. The pilot drew only cases without leak risk.

### The 10 pilot runs (6 Dec 2026, first rules)

These ran before the four rule changes; their pairs were rerun in the full replay, and the Gate B table also reports every set without them.

Selection: 5 real cases drawn with a fixed seed from the 41 with no open report and no leak risk, each with its matched control. `as_of` is 30 days before the report.

| Case | Kind | Substance | as_of | Steps | Seconds | Events kept |
|---|---|---|---|---|---|---|
| R-J06BB03 | real | varicella immunoglobulin (Varitect CP) | 25 Oct | 3 | 15.6 | 2: production problem and Austrian shortage since 18 Sep 2026 (aggregator page) |
| C-J06BB04 | control | hepatitis B immunoglobulin | 25 Oct | 7 | 36.8 | 0 |
| R-J02AC01 | real | fluconazole | 24 Jun | 4 | 27.0 | 2: New Zealand (PHARMAC, manufacturing issue, 24 Mar) and Australia (TGA, limited availability from 7 May 2026) |
| C-J02AC05 | control | isavuconazonium (Cresemba) | 24 Jun | 5 | 24.1 | 0 |
| R-J07BG01 | real | rabies vaccine (Rabipur) | 9 Sep | 5 | 32.7 | 2: UK supply disruption (gov.uk, 4 Mar 2026); a BAG notice from **Feb 2024** (old) |
| C-J07BX02 | control | Ebola vaccine (Ervebo) | 9 Sep | 3 | 15.4 | 1: 70,000 doses released to the DRC (news, Aug 2026), a demand shift |
| R-H02AB02 | real | dexamethasone | 13 Sep | 4 | 25.0 | 2: German and Swedish pack shortages from Jun/Jul 2026 (aggregator page) |
| C-H02AB04 | control | methylprednisolone | 13 Sep | 5 | 29.7 | 4: BfArM entry 5 Aug 2026 (official), Solu-Medrone and Depo-Medrol shortages abroad (aggregator) |
| R-J01XX01 | real | fosfomycin | 13 Oct | 4 | 19.3 | 0 |
| C-J01XA02 | control | teicoplanin | 13 Oct | 4 | 25.3 | 2: an aggregator's own summary sentences, not a dated event |

| | Real (5) | Control (5) |
|---|---|---|
| Flagged (any kept event) | 4 | 3 |
| Flagged by an official source (R2) | 2 | 1 |
| Events kept / dropped by R1 or R9 | 8 / 0 | 7 / 0 |
| Mean steps | 4.0 | 4.8 |
| Mean seconds per run | 23.9 | 26.3 |
| Mean tokens per run | 28,701 | 32,691 |
| Mean cost per run (print mode's notional `total_cost_usd`; billed to the subscription) | $0.086 | $0.099 |

Ten runs, 5 at once: 74 s wall time in total (one run, then nine in 58 s). Tokens per run: mostly cache writes and reads of the growing prompt (all 10 runs: 120 fresh input, 182,665 cache-write, 107,651 cache-read and 16,523 output tokens); Claude Code adds its own context to each call, so these are not API token counts. Keenable: 37 Time Machine calls for the 10 runs.

**What R1, R2 and R9 did:**

- **R1** dropped 0 of 15 proposed events: every quote was on its page.
- **R9** dropped 0 lines and 0 events.
- **The block list** removed 20 search results. In 3 runs the model put "drugshortage.ch" in a query, and once "BWL", so those steps were wasted.
- **The date gate** dropped 0 results and pages.
- **R2** marked 4 events official: TGA, gov.uk, a BAG PDF, and BfArM's database. BfArM's database is on `pharmnet-bund.de`, which was missing from the list; it is now added, as are PHARMAC and Medsafe for New Zealand.

**Reading the 10 (not a result, n = 10):** a web agent nearly always finds *some* foreign shortage, which is why the eval has controls. Here 3 of 5 controls were flagged against 4 of 5 real cases. Official sources separate a little better (2 vs 1). Two weaknesses, fixed in 445fe77 before the full replay:

- **Stale evidence counts.** The Rabipur flag rests partly on a 2024 BAG notice. An event-age limit, for example events within 180 days of `as_of`, should be a scoring rule, not a model instruction.
- **Aggregator commentary passes R1.** The teicoplanin "events" are an aggregator's generated summary sentences. They are on the page, so R1 keeps them. The event types need a dated source line, or such sites need their own domain class.

The prompt now also says that drugshortage.ch, BWL's pages and swissmedic.ch are not available. The model still named Swissmedic in 2 of the 144 replay runs' queries; the code removed those results.

## Other countries (task E5, layer 5)

**Answer: the abroad layer does not earn its place yet.** Germany adds no new shortage on the main list (3 of 41 with or without it; shuffle p = 0.53) and costs 14 weekly hits. On the new-only list it adds 2 catches over six lists (6 against 4), but shuffled German rows do as well 39 % of the time, and random alone catches 18. It stays out of the score until daily copies have removed the survivorship bias below and there are more reports; the German flag was on for only 9 of the 41 new shortages.

```
make bfarm-copy                                       # or: .venv/Scripts/python -m early_warning.fetch_bfarm
.venv/Scripts/python -m early_warning.backtest        # layer 1 vs layer 1+abroad, both lists, shuffle
.venv/Scripts/python -m early_warning.backtest --layer2   # the Gate A comparison (layer 1 vs layer 1+2)
```

### Countries

| Country | In? | Source and terms |
|---|---|---|
| Germany | **Yes** | BfArM's public list of shortages for human medicines (no vaccines), CSV at <https://anwendungen.pharmnet-bund.de/lieferengpassmeldungen/public/csv>. BfArM's page offers this link for automated retrieval ("csv Datei automatisiert über folgenden Link abzurufen"), and `robots.txt` does not exclude it. **No licence is stated** and the list is not on GovData; it is published under § 52b AMG. Cite "BfArM, Lieferengpassmeldungen" and confirm reuse terms with BfArM before German data appears in the product |
| Finland | **No** | Fimea's shortage history exists only in the hackathon database. `pipeline/ingest_fimea.py` writes dated copies to `data/fimea/<date>/`, but no checkout has them, and E5 may not read the database. Fimea's open data is CC BY 4.0, so a file export of that history would be enough to add it |
| Austria, France, Italy | Not tried | Plan section 3 marks access and terms as unverified |

### Germany's flags

Fixed and committed before any hit was looked at (`docs/DECISIONS.md`, commit `8f253e7`):

- A **report chain** is the rows sharing "Referenzierte Erstmeldung" (an initial report's own number when that is empty). Its **first notice** is the earliest "Datum der Erstmeldung": the day the shortage was public in Germany. Its ATC-5 codes (some rows carry several) are matched **exactly** to our 353 units.
- `de_open`: a chain for the substance had its first notice on or before t.
- `de_new`: that first notice fell in the 90 days before t.

The copy of 6 Dec 2026 has 950 rows, 515 chains and 231 ATC-5 codes; 69 of our 353 substances appear in it.

### The bias, stated

**BfArM's file holds only reports that are open on the day it is downloaded.** "Listed in Germany on date t" can therefore be rebuilt only for German shortages that were still open on 6 Dec 2026. A German shortage that ended in, say, August is invisible, so the flag is a lower bound, and the further t lies before 6 Dec the more is missing (June is thinner than November). It is also selected on an outcome from after t ("still open on 6 Dec"). We cannot tell which way these biases push the result; both disappear only with copies taken at the time.

**Older copies:** I looked for dated older copies of the file. The Internet Archive was offline when checked (6 Dec 2026), and BfArM publishes no history. None was used. If archived copies turn up later, `abroad.load()` reads every `bfarm_<date>.csv` in `data/ch/abroad/de/` and keeps each chain once, so they can just be dropped in.

**Starting a history:** `python -m early_warning.fetch_bfarm` (`make bfarm-copy`) saves `data/ch/abroad/de/bfarm_<date>.csv` byte for byte and leaves an existing copy for that day alone. It is **not scheduled**. To run it daily at 07:00:

- Windows: `schtasks /Create /SC DAILY /ST 07:00 /TN shortcast-bfarm-copy /TR "cmd /c cd /d <repo> && .venv\Scripts\python -m early_warning.fetch_bfarm"`
- Linux: `0 7 * * * cd <repo> && .venv/bin/python -m early_warning.fetch_bfarm` in the crontab

`data/` is not in git, so the folder needs a backup.

### Result

353 substances × 26 weeks, top 30 a week, 72 new reports, 41 of them for a substance with no open report at that moment. Baselines are 1,000 draws (mean, 5–95 %).

**Main list (all substances):**

| | Layer 1 | Layer 1+abroad | Sibling alone | Random |
|---|---|---|---|---|
| Weekly hits, summed | **99** | 85 | 72.3 (63–82) | 29.2 (21–38) |
| Reports caught, any of the 6 lists before (of 72) | 27 | 26 | **34.2** (31–37) | 28.1 (20–36) |
| … by the last list before | **23** | 19 | 16.4 (11–21) | 6.1 (2–11) |
| Median lead days | 36 | 36 | 30.7 | 23.2 |
| False alarms per week (20 closed weeks) | **25.8** | 26.3 | 27.0 | 28.8 |
| **New shortages caught, any list (of 41)** | 3 | 3 | 7.2 (6–8) | **16.6** (11–22) |
| … by the last list before | 0 | 0 | 2.7 (1–5) | 3.5 (1–7) |

**New-only list** (30 a week, ranked by the same score, from substances with no open Swiss report that week; the random list draws from the same substances):

| | Layer 1 | Layer 1+abroad | Random |
|---|---|---|---|
| New shortages caught, any of the 6 lists before (of 41) | 4 | 6 | **18.0** (12–24) |
| … by the last list before | 4 | 4 | 4.0 (1–7) |
| Weekly hits, summed | 13 | 12 | **21.0** (14–28) |
| False alarms per week | 29.6 | 29.6 | 29.1 |

**Shuffle test** (`de_open` and `de_new` rows permuted across the 353 substances, the same permutation for every week, 1,000 times; gain = layer 1+abroad minus layer 1):

| | Real gain | Shuffled gain, mean (5–95 %) | p (one-sided) |
|---|---|---|---|
| Weekly hits | −14 | −8.8 (−27 to +5) | 0.74 |
| Reports caught, any list | −1 | −1.6 (−6 to +1) | 0.56 |
| **New shortages caught, any list** | 0 | −0.5 (−2 to +1) | 0.53 |
| … by the last list before | 0 | +0.2 (0 to +1) | 1.00 |
| New-only list: new shortages caught | +2 | +1.3 (−1 to +5) | 0.39 |
| … by the last list before | 0 | +0.5 (−1 to +3) | 0.87 |

At the last list before each report, `de_open` was on for 16 of the 72 substances and 9 of the 41 new shortages (`de_new`: 8 and 4). Lifts on the last week: `de_open` 1.20, `de_new` 1.30.

Run time 3.4 s on the development laptop: 2,000 baseline draws and 1,000 shuffles, each ranking both lists.

**Reading it:**

- **The deciding row does not move.** Germany never put one of the 41 new shortages into the main top 30 that layer 1 had missed: both variants catch the same three (J07AJ52, N02AA03, L04AX04). Its lifts (1.2–1.3) are too small to lift a substance with no Swiss signal past the already-short ones.
- **The new-only list is the honest test, and nothing beats random there.** On the last list before a report, every variant catches 4 of 41, exactly random's 4.0. Over six lists random catches 18, because it rotates through the 301–310 eligible substances while the score keeps the same order. Until labels are known (the first six weeks) the score has nothing to rank these substances by, so the list falls back to its tie-break, alphabetical ATC order.
- **What it means for the product:** layers 1, 2 and 5 as built cannot warn about a substance BWL has not listed yet. That is the job left for the scout agent (E4), and for Germany again once daily copies give it an unbiased history.

## Layer 2b (pre-registered, prospective)

**Not readable by the presentation on 16 Dec 2026.** The variants below were fixed on 6 Dec 2026, before anything was scored, and are scored only on forecast dates after that day. On 16 Dec 2026 no such date has a closed 42-day window: the first one, 11 Dec 2026, closes on 22 Jan 2027.

Why: Gate A found that single-holder substances get *fewer* reports (lift 0.43), likely because BWL reports per pack, so a substance with more packs has more chances. E5 showed that the new-only list has nothing to rank by and falls back to ATC order. All 26 backtest weeks have been looked at, so a rule built from them can only be tested fairly on weeks that come later.

| Variant | Definition (frozen in `early_warning/layer2b.py`, commit `5d65f95`) |
|---|---|
| Layer 2b | Layer 1 + per-pack exposure: authorised packs per unit in Swissmedic's register of 30 Nov 2026 (opendata.swiss), frozen in `early_warning/exposure_20261130.csv`. Three quartile flags over the 353 units: `packs_q2` (3–4 packs), `packs_q3` (5–13), `packs_q4` (more than 13); 2 or fewer is the reference. Each flag gets a walk-forward lift like the layer-1 signals. On the new-only list, score ties are broken by pack count (more first) instead of ATC order |
| Layer 2c | Layer 2b + Gate A's `cheap` flag (63 units). Named separately because its lift (1.79) was seen on the backtest weeks |

```
.venv/Scripts/python -m predict_ch.fetch_bwl                 # new BWL snapshots (make ch-fetch-daily)
$env:BWL_DATA="live"                                          # PowerShell; the default is the frozen 6 Dec copy
.venv/Scripts/python -m early_warning.backtest --prospective  # layer 1, 2b, 2c and random, weeks after 6 Dec 2026 only
```

Since ARC-88 every BWL loader reads `data/ch/bwl/frozen-2026-12-06/` unless `BWL_DATA=live` (see `predict_ch/README.md`). Without it the prospective run sees no week after 6 Dec and says "Nothing to score". The live stock-up command (`python -m early_warning.stockup`) is the exception: it reads the running copy by default and prints which copy it used.

With no closed week it prints one line saying so and nothing else. Lifts are still measured on every label known by t, the backtest weeks included; only the scored weeks are new.

**Reading rule, fixed now.**
- **Primary measure:** new shortages (a new report for a substance with no open report) caught by the last new-only list before them, layer 2b against 1,000 random new-only lists.
- **When to read:** only once **50 new shortages** have appeared after 11 Dec 2026; the output says "NOT READABLE YET" until then. With 50, a catch rate of about 0.24 is detected against random's 0.10 (backtest: 4 of 41) with 80 % power at one-sided 5 %; it takes 10 or more catches.
- **What it takes:** in the backtest, 41 of 72 new reports were new shortages. At that share, 50 new shortages take about 88 new reports. BWL publishes about 12 new reports a month, so that is roughly seven months of new weeks.
- **Secondary measures,** reported but not deciding: main-list weekly hits on closed weeks, and reports caught by the last main list. Layer 2c and layer 1 are reported alongside the primary measure.

## Archived BWL lists (ARC-88, pre-registered, prospective)

`early_warning/history.py`: one flag, `archived` = the unit's ATC code is in at least one of the 16 BWL Excel lists the Internet Archive holds (2022 – Apr 2026; 154 of 353 units, frozen in `archived_20261208.csv`). Rule committed before any run; details and the numbers in [`docs/course/bwl-history.md`](../docs/course/bwl-history.md).

```
.venv/Scripts/python -m early_warning.history --describe                    # 26 backtest weeks, description only: 5 of 41 vs layer 1's 4 and random's 4.0
$env:BWL_DATA="live"; .venv/Scripts/python -m early_warning.history --prospective   # the test: weeks after 8 Dec 2026, read after 50 new shortages
.venv/Scripts/python -m early_warning.history --slip                        # BWL's announced dates across consecutive lists: 32% / 91% still listed
```

Reading rule as layer 2b: new shortages caught by the last new-only list, layer 1 + archived against 1,000 random lists, pass at one-sided p < 0.05.

## Gate A: does layer 2 add hits over layer 1?

**Answer: no.** Adding the four structural flags costs 18 of layer 1's 99 weekly hits and 4 of its 27 caught reports, and structure rows shuffled at random across the substances cost about as much (p = 0.63 for weekly hits), so the real features carry no signal the backtest can see. Layer 2 stays out of the score, by the plan's own bar (section 10); with 72 reports this is weak evidence either way, not proof that structure doesn't matter.

```
.venv/Scripts/python -m early_warning.structure     # E2's table -> data/ch/early_warning/structure.csv
.venv/Scripts/python -m early_warning.backtest --layer2   # both variants, baselines, shuffle -> data/ch/early_warning/backtest_gate_a.json
```

**Layer-2 flags**, cut-offs fixed and committed before any hit was looked at (`docs/DECISIONS.md`; commit `ebc2144` precedes the backtest code). They come from the feature distribution over the 353 units only:

| Flag | Rule | Units flagged |
|---|---|---|
| `single_holder` | `n_holders_independent == 1` | 164 |
| `injectable` | `share_injectable >= 0.5` | 219 |
| `no_generic` | `orig_gen` is `no_generic_listed` or `original_only` | 157 |
| `cheap` | `min_fap_chf` in the lowest quarter of notifiable units with an SL price (≤ 6.37 CHF) | 63 |

343 of 353 units have a structure row; the other 10 (5 annex codes no longer in the register, the 4 group-level units, V08AA01) get no layer-2 flag. The flags enter the score exactly like the layer-1 signals: walk-forward lifts, shrunk towards 1, no training.

**Result** (353 substances × 26 weeks, top 30 a week, 72 new reports; baselines are 1,000 draws, mean and 5–95 %):

| | Layer 1 | Layer 1+2 | Sibling alone | Random |
|---|---|---|---|---|
| Weekly hits, summed | **99** | 81 | 72.8 (63–83) | 29.4 (21–38) |
| Reports caught by any of the 6 lists before (of 72) | 27 | 23 | **34.2** (31–37) | 28.2 (21–36) |
| … by the last list before | **23** | 19 | 16.5 (11–22) | 6.2 (2–11) |
| Median lead days | 36 | 36 | 30.9 (27–35) | 23.2 (15–29) |
| False alarms per week (20 closed weeks) | **25.8** | 26.6 | 27.0 (27–27) | 28.8 (28–29) |

**Shuffle test.** The structure rows were permuted across the 353 substances 1,000 times and layer 1+2 rerun each time. Gain is layer 1+2 minus layer 1.

| | Real gain | Shuffled gain, mean (5–95 %) | Share of shuffles ≥ real |
|---|---|---|---|
| Weekly hits | −18 | −15.7 (−27 to −3) | 0.63 |
| Reports caught, any list | −4 | −3.2 (−6 to 0) | 0.75 |
| Reports caught, last list | −4 | −3.2 (−6 to 0) | 0.75 |
| New shortages caught (below) | −1 | −1.2 (−3 to 0) | 0.63 |

Any extra flag pushes some sibling-flagged substances out of the 30 slots, so even random flags cost hits; the real flags cost the same. The intervals are wide: with 72 reports a real but small structural effect would not show.

Lifts on the last week: `single_holder` 0.43, `no_generic` 0.58, `injectable` 0.88, `cheap` 1.79. Single-holder substances get *fewer* new reports. One likely reason, not tested: BWL reports per pack, so a substance with many holders and packs has more chances of a report. A per-pack exposure term would be the fix to try if layer 2 is revisited.

**New shortages (for the check-in slide; analysis only, not a score).** 41 of the 72 new reports were for a substance with **no open report** in the last snapshot before the report appeared. Those are the warnings that tell a pharmacist something new.

| | Layer 1 | Layer 1+2 | Sibling alone | Random |
|---|---|---|---|---|
| New shortages caught by any of the 6 lists before (of 41) | 3 | 2 | 7.2 (6–8) | 16.6 (11–22) |
| … by the last list before | 0 | 1 | 2.6 (1–5) | 3.6 (1–7) |

Layer 1's strength is almost entirely the already-short substances: of its 27 caught reports, 24 were for a substance that already had an open report. For genuinely new shortages it does worse than a random list, because its 30 slots are full of substances that are already short. This is the case for layers 4 and 5 (scout agent, other countries), which can see a substance before BWL lists anything for it.

**Limits of Gate A, stated and not fixed:**

- **The structure table is today's register** (Swissmedic 30 Nov 2026, SL 2 Dec 2026), not the register on each forecast date. A holder count may already reflect a withdrawal that the shortage itself caused, which would leak the outcome into the feature. The direction found (single holder → fewer reports) is the opposite of what such a leak would produce, but the leak is not ruled out.
- **353 units against BWL's "about 330" stays unexplained** (see the substance list below).

Run time: 2.1 s for the whole backtest (panel 0.6 s, 2,000 baseline draws and 1,000 shuffles the rest), on the development laptop.

## Layer-1 backtest (task E1)

A transparent score over BWL's own data, backtested week by week. Later layers have to beat it.

```
.venv/Scripts/python -m predict_ch.fetch_bwl            # BWL cube -> data/ch/bwl/ (backtests read data/ch/bwl/frozen-2026-12-06/)
.venv/Scripts/python -m early_warning.panel             # section 2 self-check: 179 / 72 / 36 / 55
.venv/Scripts/python -m early_warning.backtest          # weekly top 30 with hits (*), totals vs both baselines
.venv/Scripts/python -m unittest discover -s early_warning/tests -t .
.venv/Scripts/python -m early_warning.substances --refresh   # rebuild the substance list from Fedlex and Swissmedic's register on opendata.swiss
```

### Notifiable substances (the denominator)

`notifiable_substances.csv`, 353 units, one per line with its source.

- **Legal source:** the annex ("Wirkstoffliste") of the *Verordnung über die Meldestelle für lebenswichtige Humanarzneimittel*, SR 531.215.32, of 28 May 2025, in force since 1 Jul 2025. It replaced the ordinance of 12 Aug 2015. Fedlex: <https://fedlex.data.admin.ch/eli/cc/2025/402>. The consolidated version in force over the whole cube window is 15 Jun 2026; its annex is identical to the version of 15 Jan 2026 (diffed), so nothing changed on 12–14 Jun.
- **The annex has 216 entries, not 330:** 199 single substances (ATC level 5) and 17 group codes (J01 systemic antibiotics "ohne J01Z", J02, J04A, J07 vaccines, A07A, A10A insulins, A11DB, B02BD clotting factors, B05DB, B05XC, B05ZB, N01AH, V08AA, V08AB, V08BA, V08CA, V08DA). BWL's "about 330 vital substances" only works out with the groups spelled out.
- **Groups are expanded** into the ATC-5 codes in Swissmedic's register of authorised human-medicine packs (opendata.swiss dataset [Daten von Human- und Tierarzneimitteln](https://opendata.swiss/de/dataset/daten-von-human-und-tierarzneimitteln), ZL172@swissmedic, data as of 30 Nov 2026; see Sources below): 149 codes. Four groups whose products Swissmedic classifies only at group level stay one unit each. One code BWL reports that the register no longer lists (V08AA01) is added from the cube.
- **How it was checked:** the annex was read from Fedlex's official HTML of each consolidated version (found through Fedlex's SPARQL endpoint), and the entry-into-force and repeal were confirmed in the ordinance text (Art. 17, 18). The 2015 annex (newsd.admin.ch PDF, version of 15 Jan 2024) was compared: the 2025 annex is that list plus esmolol, six H02AB corticosteroids and midazolam (added 15 Jan 2026). All 87 ATC codes in BWL's cube fall inside the list. 199 + 149 + 4 + 1 = 353 lies close to BWL's "about 330". We found no published expanded list from BWL to compare against, so the exact gap is not explained.
- **Caveat:** the register is today's (30 Nov 2026), not June's. A code withdrawn from the register before then is missing from group expansions unless BWL reported it.

### Panel, score and backtest

| | |
|---|---|
| Unit | Substance × weekly forecast date t (every 7 days from 12 Jun 2026; 26 dates) |
| Label | A new report for the substance is first seen in (t, t + 42 days]. Reports already in the first snapshot are history only |
| Event date | The first daily snapshot holding the report. This reproduces section 2 exactly (36 of 72 had a report of the same substance in the 90 days before; 55 of the same ATC-4 subgroup) |
| No look-ahead | Features on t come from snapshots with `validFrom <= t` only (`as_of`, asserted in `features_at`, and tested: cutting the data at T changes no feature before T) |
| Signals | `sib_open` a report for the substance is open now; `sib_recent` one in the last 90 days, none open; `sub_open` another substance of the ATC-4 subgroup is open; `withdrawal` a withdrawal remark in 90 days; `future_start` an open report starts after t |
| Score | Sum of log lifts. Each lift is measured walk-forward on rows whose label was already known on t, shrunk towards 1 with 20 pseudo-rows. Before six weeks have passed every lift is 1 and the ranking falls back to the tie-breaks (reports in 90 days, recency, ATC) |
| Baselines | Random 30 a week; "another pack already short" (`sib_open` or `sib_recent`) with random tie-breaks. 1000 draws each, mean and 5–95 %. Two plain rankings with no lifts (`early_warning/plain_rank.py`, from the model audit, ARC-87): **most reports** (reports for the substance in the 90 days to t, more first; then recency; then ATC) and **most recent** (days since the last new report, fewer first; then report count; then ATC). They use the same as-of-t columns as the score and are deterministic |

#### Result (6 Dec 2026)

353 substances × 26 weeks, top 30 a week, 72 new reports, 344 substance-weeks with a new report in the next 42 days.

| | Layer 1 | Most reports (no lifts) | Most recent (no lifts) | Sibling alone | Random |
|---|---|---|---|---|---|
| Weekly hits, summed over 26 weeks | 99 | 108 | **114** | 72.8 (63–83) | 29.4 (21–38) |
| Reports caught by any of the six lists before them (of 72) | 27 | 27 | 29 | **34.2** (31–37) | 28.2 (21–36) |
| Reports caught by the last list before them (of 72) | 23 | 24 | **25** | 16.5 (11–22) | 6.2 (2–11) |
| Median lead, first flag to report (days) | 36 | 36 | 36 | 30.9 (27–35) | 23.2 (15–29) |
| False alarms per week (20 weeks with a closed window) | 25.8 | 25.4 | **25.2** | 27.0 (26.6–27.4) | 28.8 (28.4–29.1) |
| Top 10, closed weeks: hits of 200 slots | **42** (21 %) | 40 (20 %) | 30 (15 %) | | |
| Ranks 11–30, closed weeks: hits of 400 slots | 43 (11 %) | 51 (13 %) | **66** (17 %) | | |
| New shortages (41 with no open report) caught by the last list before them | 0 | 2 | 2 | 2.6 (1–5) | 3.6 (1–7) |

Run time 1.2 s on the development laptop (panel 0.6 s, the 2,000 baseline draws the rest). The two plain rankings add well under a second; the whole `early_warning.backtest` run with them, the abroad layer and its 1,000 shuffles took 6.3 s on the CPU (8 Dec 2026). The plain columns are deterministic and reproduce the model audit's figures exactly (`docs/course/model-audit-switzerland.md`, section 3).

**Reading it:**

- **Each weekly list is clearly better than both random baselines.** 99 hits against 73 for the sibling rule and 29 for random; caught by the last list before the report, 23 of 72 against 16.5 and 6. Both lie above the sibling rule's 95th percentile, but only just for the last-list count (22).
- **The lift score is not shown to beat a one-line rule.** Ranking by the score's own tie-breaks, with no lifts at all, gives more weekly hits: 108 for "most reports first" and 114 for "most recent report first", against 99. The lifts earn a slightly better top 10 (42 hits against 40 and 30) and nothing else. With 72 reports none of these differences is established. All 26 weeks have been looked at, so the score that the stock-up list uses is **not** switched on this table; the comparison is pre-registered on later weeks (below).
- **Over six weeks the sibling rule catches more distinct reports (34 vs 27).** Our list is stable: long-running shortages with several packs and withdrawals stay on top week after week, while a list with random tie-breaks rotates through about 50 flagged substances and gets six tries at each. Random alone reaches 28 the same way. For a pharmacy a stable list is the one to act on, but the trade-off should be stated: a "new this week" slot or a cap on weeks at the top would recover coverage.
- **Lead days are long because the window is.** A substance flagged throughout counts from the first list in the 42 days before; 36 days says the flag was there early, not that it was specific.
- **Most of the 30 slots are still false alarms (about 26 a week).** BWL publishes about 3 new reports a week across 353 substances; 99 hits in 780 slots is about 1 in 8, three times random (29 in 780).
- **Lifts on the last week:** sib_open 2.55, sib_recent 2.07, withdrawal 2.54, future_start 2.95, sub_open 1.42. With 72 events, every one of these is uncertain; Gate A should read them as counts.

Results per week (top 30, hits marked `*`) are printed by the backtest and written to `data/ch/early_warning/backtest.json`.

#### Lift score against the plain rankings, prospective (pre-registered 8 Dec 2026)

**Not readable by the presentation on 16 Dec 2026.** The three rankings were frozen in `early_warning/plain_rank.py` (commit `a440060`, before anything below was scored) and are scored only on forecast dates after 8 Dec 2026. The first, 11 Dec 2026, closes on 22 Jan 2027.

```
.venv/Scripts/python -m early_warning.backtest --prospective-plain
```

**Reading rule, fixed now** (also in `docs/DECISIONS.md`, 8 Dec):
- **Measure:** weekly top-30 hits on prospective forecast dates whose 42-day window has closed. Layer 1's lifts are still measured walk-forward on every label known by t.
- **When to read:** once, at the first run where **50 new reports have closed windows** (first seen after 11 Dec 2026 and within 42 days of the last closed prospective date). At about 12 new reports a month that is roughly four to five months. Later runs are reported but do not reopen the decision.
- **Switch:** the list shown in the app switches to a plain ranking **only if it has more weekly top-30 hits than the lift score and the 90 % interval of the difference (2,000 bootstrap resamples of weeks, seed 20261208) lies above zero.** If both plain rankings pass, the larger difference wins, a tie going to "most reports". Otherwise the lift score stays.

### Limits

- 72 events in six months. Every comparison above has wide intervals; the backtest reports counts for that reason.
- The last six weekly dates have label windows that run past 6 Dec: their hits are real, their misses are not final. False alarms use the 20 closed weeks only.
- The cube has no snapshots for the 15 days before 12 Nov 2026; a report that appeared in that gap is dated to 12 Nov.
- BWL covers vital substances only, and 113 of its 179 reports are injectables (plan, section 13).

## Structural features (task E2, layer 2)

`structure.py` builds one row per substance (ATC level 5) for **every** substance in Swissmedic's register of authorised human medicines, not only the roughly 330 notifiable ones. E1 owns the notifiable list and the backtest; the two are joined on `atc` after both branches are merged.

```
.venv/Scripts/python -m early_warning.structure            # download the four files, then build (about 4 s)
.venv/Scripts/python -m early_warning.structure --offline  # rebuild from data/ch/early_warning/raw/ (about 3 s)
.venv/Scripts/python -m unittest discover -s early_warning/tests -t .
```

Writes `data/ch/early_warning/structure.csv` and `structure_sources.json` (coverage, dropped rows, source URLs, the BWL match). `data/` is not in git.

### Columns

| Column | Meaning | Source |
|---|---|---|
| `atc` | ATC level 5, as Swissmedic assigns it | Swissmedic packs |
| `substance` | Most frequent active-substance text | Swissmedic packs |
| `n_authorisations` | Authorised products (Zulassungsnummern) | Swissmedic packs |
| `n_holders` | Distinct authorisation holders (legal suffixes such as AG, SA, Schweiz/Suisse removed) | Swissmedic packs |
| `n_holders_independent` | The same, without co-marketing copies whose base product has the same ATC code: a copy is the same product under another name and adds no independent supply | Swissmedic packs + co-marketing list |
| `n_packs` | Authorised packs | Swissmedic packs |
| `share_injectable` | Share of packs whose pharmaceutical form is parenteral (injection, infusion, pre-filled syringe or pen; German, French and Italian) | Swissmedic product name, the form after the first comma |
| `main_category` | Most frequent Heilmittelcode (Synthetikum, Biotechnologikum, Impfstoff, Blutprodukt, …) | Swissmedic packs |
| `first_authorised` | Earliest first-authorisation date of any product: how old the substance is on the Swiss market | Swissmedic packs |
| `in_sl`, `n_sl_packs` | Has packs on the Spezialitätenliste (reimbursed) | BAG SL |
| `orig_gen` | `original_and_generics`, `generics_only`, `original_only`, `no_generic_listed`; empty if not on the SL | BAG SL, Charakteristikum |
| `n_original_auth`, `n_generic_auth` | Products tagged O, and G or BioS | BAG SL |
| `min_fap_chf`, `median_fap_chf`, `min_fap_pack` | Lowest and median ex-factory price (Fabrikabgabepreis, CHF excl. VAT) of a listed pack, and which pack is cheapest | BAG SL |

`orig_gen` needs care. BAG tags a product O or G only where a generic is listed, because the tag sets the 10% or 40% co-payment. A substance without tags has no generic on the list. 680 of those 869 substances have a single independent holder, so `no_generic_listed` means "no generic competitor", not "unknown".

The price is per pack, not per dose. It shows cheap off-patent substances (a few francs) against expensive specialities. Pack prices are not comparable across strengths and pack sizes.

### Coverage (run of 6 Dec 2026)

| | Substances | Share |
|---|---|---|
| All rows (ATC-5 in the register) | **1738** | |
| `n_holders`, `n_holders_independent`, `n_packs`, `share_injectable`, `main_category`, `first_authorised` | 1738 | 100% |
| `orig_gen` (on the SL) | 1249 | 72% |
| … of which tagged O or G (`original_and_generics` 289, `generics_only` 89, `original_only` 2) | 380 | 22% |
| … `no_generic_listed` | 869 | 50% |
| `min_fap_chf` (on the SL with a price above 0) | 1237 | 71% |

1062 substances have a single independent holder. 650 have at least one injectable pack.

**Match with BWL's reports** (`data/ch/bwl/supply_disruptions.csv`, 12 Jun – 6 Dec 2026), joined on the ATC code:

| | Matched |
|---|---|
| Substances with a new report (first seen after the first snapshot) | **49 of 49**. All have holders and injectable share; 40 have an SL price and `orig_gen` (27 tagged O or G) |
| All reported substances | 86 of 87. V08AA01 (amidotrizoate, authorisation 27620) is no longer in the register: withdrawn |
| Reported packs (GTIN → 8-digit Swissmedic pack code) | 204 of 227 still in the register; the others are withdrawn packs. Where a pack matches, BWL's ATC code equals Swissmedic's in every case |

### What did not fit

- **1877 of 18198 register packs have no ATC level-5 code** (1070 with only level 4, 147 with level 3, 50 with level 2, 610 with none, mostly homoeopathics, allergens and herbal mixtures). They are left out. Combination products have their own ATC-5 code (e.g. J01CR02) and are kept as their own substance.
- **Old ATC codes.** Swissmedic still uses some retired codes (e.g. everolimus L01XE10, now L01EG02). BWL uses the same codes, so the join works, but a join with a foreign list needs the WHO crosswalk.
- **694 of 10324 SL packs are not in the register** by pack code (for example withdrawn packs or changed pack codes). For these the SL's own ATC code is used.
- **The SL covers reimbursed medicines only**: no price and no original/generic for 489 substances (mostly hospital-only or OTC products).
- **Injectable is read from the form text.** "Lyophilisat" or "Pulver" without a stated route counts as not injectable. The Swissmedic pack list has no separate route field.
- **Export-only authorisations** (Exportzulassung) are dropped: they do not supply the Swiss market. The pack list already omits most; 3 packs remained.
- **No compulsory-stock flag yet.** The plan lists compulsory stock (Pflichtlager) as a structural feature. Neither Swissmedic's lists nor the SL carry it, and this task found no open dataset for it. Left for later.

### Sources

| File | URL | Downloaded | Terms |
|---|---|---|---|
| Swissmedic register, `swissmedic_ogd.zip` (data as of 30 Nov 2026) | `https://ogd.swissmedic.cloud/ogd-arzneimittel/Daten/OGD.zip`, the file of the opendata.swiss dataset [Daten von Human- und Tierarzneimitteln](https://opendata.swiss/de/dataset/daten-von-human-und-tierarzneimitteln) (ZL172@swissmedic, monthly). `swissmedic_ogd.py` turns its XML tables into the packs, extended and co-marketing tables the Excel lists used to give | 6 Dec 2026 | **Open use** (`terms_open`): free use, also commercial; attribution not required (we cite "Swissmedic, via opendata.swiss" anyway) |
| Spezialitätenliste, current publication (2 Dec 2026) | `https://epl.bag.admin.ch/static/sl/publication/excel/foph-sl-publication-20261202-de.xlsx`, listed by `https://epl.bag.admin.ch/api/sl/public/resources/current` (BAG's new ePL platform, which replaced spezialitätenliste.ch) | 6 Dec 2026 | **Not stated.** The ePL site shows no terms and the SL is not on opendata.swiss. It is BAG's official public list; cite "Bundesamt für Gesundheit, Spezialitätenliste" and confirm the terms with BAG before showing prices in the product |

**Why not swissmedic.ch.** Until 6 Dec 2026 the register came from the Excel lists on swissmedic.ch ("Verzeichnisse Humanarzneimittel"). Swissmedic's [terms of use](https://www.swissmedic.ch/de/impressum/terms-and-conditions) forbid reproducing the site's information without express permission, "insbesondere jegliche Form von automatisierten Abfragen und Speicherung von Informationen (Scraping/Data Mining)", except in areas meant for automated queries such as RSS feeds. The list pages are not such an area, so the code no longer fetches anything from swissmedic.ch and the local copies were deleted. The open file gives the same 18,198 packs, the same ATC codes, dosage strengths, first-authorisation dates and 339 co-marketing pairs, so `notifiable_substances.csv` and every feature column of `structure.csv` rebuilt identically. Two texts differ and exist only on swissmedic.ch:

- **Holder names are cut short** in the open file (e.g. "Amino AG, Fabrikation"). Holder counts do not change: each name still maps to one holder.
- **Herbal active substances lack the botanical source in brackets** in the declarations (1,405 packs). Only the descriptive `substance` column changes, for 59 herbal substances; nothing is computed from it.

The index endpoint returns empty file links without an `Accept-Language` header; `structure.py` sends `de`. No drugshortage.ch data and no Keenable reads are used.

## Recall monitor (ARC-53)

Swissmedic's batch recalls of human medicines as a table, mapped to substances, and a count of how often a recall came before a new BWL report.

```
.venv/Scripts/python -m early_warning.recalls             # today's pass (skipped if today's copy exists), then parse
.venv/Scripts/python -m early_warning.recalls --offline   # parse the stored copies only
.venv/Scripts/python -m early_warning.recalls_analysis    # recall-before-shortage counts
.venv/Scripts/python -m unittest discover -s early_warning/tests -t .
```

Both take `--data <dir>` (default `data/ch/recalls/`). They write `recalls.csv` (one row per recalled product), `recalls_unreadable.csv` (notices the parser could not read; none so far) and `recalls_analysis.json`. Raw pages stay in `data/ch/recalls/raw/<day>/`, which is gitignored. The analysis also needs `data/ch/bwl/` and `data/ch/early_warning/raw/swissmedic_ogd.zip`.

### Source, terms and permission

| | |
|---|---|
| Source | Swissmedic, [Chargenrückrufe Humanarzneimittel](https://www.swissmedic.ch/de/product-safety/medicines-market-surveillance/batch-recalls-human-medicines). One HTML page per notice, with a table (product, authorisation number, substance, authorisation holder, batches), a text that names the level ("bis auf Stufe Detailhandel / Patient") and the reason, and the publication date |
| Downloaded | 6 Dec 2026, 25 notices (8 Jan – 30 Nov 2026) |
| Terms | Swissmedic's [terms of use](https://www.swissmedic.ch/de/impressum/terms-and-conditions) ("Nutzungsbeschränkungen") forbid reproducing the site's information without express permission, including any automated querying and storage, except for areas meant for it such as RSS feeds. The recall section has no feed |
| Permission | Yanik reports a verbal go-ahead from Swissmedic staff on 6 Dec 2026 for these recall pages; written confirmation has been requested (`docs/DECISIONS.md`). Nothing else on swissmedic.ch is fetched; the register comes from opendata.swiss (`swissmedic_ogd.py`) |
| Footprint | At most one pass a day; a day that already has a copy is left alone. A pass reads robots.txt, the sitemap index robots.txt names, the German sitemap, and only the recall pages not stored before, one request every 3 seconds (first pass: 28 requests, 88 s). Never the `/.rest/` JSON endpoint the list page uses: robots.txt disallows `/.*`. User-Agent `shortcast-ch recall monitor (research project; at most one pass a day)` |
| Stops | On any non-200 answer, a robots.txt that disallows a recall page (read with wildcards, unlike Python's `robotparser`), a sitemap that lists no recall page, or a page that looks like a block. A stopped pass writes nothing for the day |
| Each row | Product, authorisation number, substance text, holder, batches, level, the reason as a verbatim quote (cut at 400 characters), date, the notice URL, `source = Swissmedic` |

One point to state: read with wildcards, robots.txt's `Disallow: /*/sitemap` also matches `/de/sitemap.xml`, while its own `Sitemap:` line points crawlers to the index that lists that file. We read the sitemap because robots.txt declares it for crawlers and the permission names the recall pages it lists; if Swissmedic's written answer says otherwise, the list has to come from somewhere else.

**History: only 2026.** The site was relaunched in late 2026. The old list (seen in Wayback Machine copies of June and October 2026) held notices from 2018 on, plus an archive for 2003–2017. The new site carried over only the 2026 notices: its "Archiv" page is empty and the old notice URLs return 404. Every 2026 notice on the old list is on the new site. The 2018–2025 notices are not available from the source any more, and we did not take them from the Wayback Machine.

### The table (6 Dec 2026)

| | |
|---|---|
| Notices | 25 (Jan 2, Feb 4, Mar 4, Apr 4, May 2, Jun 2, Jul 0, Aug 2, Sep 3, Oct 0, Nov 2) |
| Recalled products | 27 (two notices name two products each) |
| Level | Retail (Detailhandel) 20 notices, patient 5, wholesale 0 |
| Mapped to a substance (ATC-5) through the register | 20 of 27 |
| Not mapped | 3 not in today's register (Gastrografin 27620, Tannosynt 32238, Oculac 53634/53635: no authorised pack today), 1 without an ATC code (Similasan globuli), 1 with a group code only (Allergovit), 2 without an authorisation number on the notice (Viscum album Qu, Qu-F) |
| Of a notifiable substance | **3 of 27**: Accupaque (V08AB02) and Visipaque (V08AB09), both 20 Mar; Mycostatin (A07AA02), 25 Jun |
| Unreadable notices | 0 |

Most recalls hit eye drops, homoeopathics and other products outside BWL's list of vital substances, so few can be followed by a BWL report at all.

### Does a recall come before a BWL report?

Definitions fixed and committed before the overlap was looked at (`docs/DECISIONS.md`, commit `5c268ca`): match by product (authorisation number in the report's GTIN), substance (ATC-5) and subgroup (ATC-4); outcome a new BWL report first seen within 42 or 90 days after the recall date; a recall counts only if that window lies inside BWL's data (12 Jun – 6 Dec 2026) and it is of a notifiable substance. The comparison is every notifiable unit without a 2026 recall, on each weekly date whose window has closed.

| Level | Window | Recalls followed by a new report | Units without a recall: share of unit-weeks (95 % CI) |
|---|---|---|---|
| Product | 42 days | 0 of 1 | 1.2 % (1.1–1.4 %); 307 of 25,120 |
| Product | 90 days | 0 of 1 | 2.6 % (2.3–2.8 %); 420 of 16,328 |
| Substance | 42 days | 0 of 1 | 4.2 % (3.7–4.7 %); 293 of 7,000 |
| Substance | 90 days | 0 of 1 | 8.3 % (7.5–9.1 %); 376 of 4,550 |
| Subgroup | 42 days | 0 of 1 | 7.8 % (7.0–8.8 %); 267 of 3,420 |
| Subgroup | 90 days | 0 of 1 | 14.5 % (13.1–16.0 %); 322 of 2,223 |

The one evaluable recall is Mycostatin (25 Jun, patient level, glass fragments): no BWL report followed for nystatin or its subgroup. 0 of 1 has a 95 % interval of 0–79 %. The backward question (recalls since 12 Jun of a notifiable substance, followed by a new report within six weeks) is the same row: 0 of 1. The two March recalls fall before BWL's first snapshot and do not count.

**Outside the rule, one case worth noting.** Gastrografin (amidotrizoate, V08AA01, authorisation 27620) was recalled on 5 Mar 2026 for a nitrosamine risk. BWL published a report for it on 23 Apr 2026, 49 days later, with the remark "Marktrückzug" (market withdrawal). It counts neither way: it lies before BWL's data window, and the product has left the register, so the mapping finds no substance. That is a weakness of the rule: a recall that ends in a withdrawal drops out of today's register, which is exactly the path from recall to shortage.

**Answer.** With 25 recalls in 2026, three of them of notifiable substances and one inside BWL's data window, this data cannot show whether a recall is an early signal for a shortage report. The one suggestive case (Gastrografin, recall 49 days before a withdrawal report) sits outside the window, so recalls should be collected from now on and the count repeated, not put into the score.

### Limits

- **Few events.** 3 recalls of notifiable substances in eleven months; 1 inside BWL's window. Every number above is a count, not a rate to rely on.
- **No pack level.** Notices name batches, not packs; the finest match is the authorisation number.
- **Today's register.** Products withdrawn since the recall do not map. Using BWL's own GTIN or a dated register would fix this; it was not done, because the rule was fixed before the counts.
- **No 2018–2025 history** from the source (above).
- **The comparison is per unit-week, the recall count per recall.** Both answer "a new report within W days after a date", but the comparison includes units of every size; a recalled product's substance may simply have more packs.

### Proposal for the product (not built)

| Piece | What it does | What it needs |
|---|---|---|
| Alert on a watched pack | When a new notice names an authorisation number a pharmacy watches, show the batches, level and reason with the Swissmedic link. Patient-level recalls first | The daily pass on a schedule; the watchlist's packs mapped to authorisation numbers (GTIN digits 5–9); E6's tables; written confirmation from Swissmedic before anything shows in the app |
| `recall` reason on the stock-up list (plan, section 7) | A recall of a watched pack, or of another product of the same substance, adds a reason with a plain sentence and the notice link. Context only, no weight in the score until a count supports it | A new reason type next to `bwl_sibling`, `scout_event` and the others; the substance mapping above, extended to withdrawn products |
| Read-only tool for the scout agent (E4) | `get_recalls(atc, since)` returns this table's rows for a substance, so the scout reads Swissmedic's recalls from our copy instead of fetching swissmedic.ch, which stays blocked for it | The table kept current by the daily pass; the scout's tool list and its rule R2 marking the rows as official |

## Scout as explainer (ARC-60)

The scout failed as a predictor (Gate B, above). Here the same agent gets a different job: for a shortage BWL has **already listed**, find why it happened and when the product is expected back, with quotes that a pharmacist can open and that code checks. Code: `early_warning/scout_explain.py` (agent, schema, checks) and `early_warning/scout_explain_eval.py` (cases, runs, summary); tests in `tests/test_scout_explain.py`.

```
.venv/Scripts/python -m early_warning.scout_explain_eval --build-cases   # -> data/ch/early_warning/explain_cases.jsonl (committed)
.venv/Scripts/python -m early_warning.scout_explain_eval --pilot         # 10 pilot runs -> explain_runs_pilot_v2.jsonl
.venv/Scripts/python -m early_warning.scout_explain_eval --run 120       # the scored replay -> explain_runs.jsonl
.venv/Scripts/python -m early_warning.scout_explain_eval --summary       # tables and the pass rule -> explain_summary.json
.venv/Scripts/python -m unittest early_warning.tests.test_scout_explain
```

Run files go to the main checkout's `data/ch/early_warning/` (gitignored).

### Method

**Agent.** E4's harness unchanged: up to 8 steps, Keenable Time Machine search and fetch at the as-of date, the date gate, the block list (drugshortage.ch and swissmedic.ch always; BWL's pages and data in replay) and R9. Same model (`claude-sonnet-5-5`), one `claude -p` call per step on the Claude subscription, no tools, no MCP, no settings, no session, `ANTHROPIC_API_KEY` removed. The prompt goes in on stdin, because a prompt holding several fetched pages is longer than Windows allows on a command line. Input: pack name, GTIN, substance, ATC, authorisation holder, start date, BWL's announced end as it stood on the as-of date. Output (JSON schema): a cause category (manufacturing problem, quality or regulatory, raw material, higher demand, logistics, market withdrawal, not stated), an expected return date, and claims with URL, page date and a verbatim quote. "Nothing found" is a normal answer.

**Checks, in code, after the model.** A claim that fails one is dropped and counted under its name (`scout_explain.check_claim`):

| Check | Drops a claim when |
|---|---|
| R9 | the quote reads like an instruction to a model |
| blocked, aggregator | the domain is blocked, or is one of E4's aggregator sites |
| no_copy, after_as_of, undated | Keenable holds no copy of the page from on or before the as-of date, or the copy has no date |
| quote_not_on_page | R1: the quote (≥ 25 characters, whitespace and typography normalised) is not on that copy |
| product_not_on_page | the page names neither the brand (first word of the pack name) nor a stem of an active substance (Latin endings and salt words removed) |
| stale | the page is dated more than 365 days before the shortage started |
| no_category | a cause claim without a category |
| bad_return_date, return_before_start, date_not_in_quote | a return claim without a YYYY-MM-DD date, dated before the start, or whose year and month (or quarter, week, "end of year") are not in its own quote |

A cause or return date counts only if a kept claim backs it.

**Cases** (`explain_cases.jsonl`, seed 20261206):

- **Real.** BWL reports that closed as back in stock (not withdrawn) and were still open on their as-of date: 72 of the 77 closed-back reports. The as-of date is 14 days after the report appeared (the earlier of BWL's publication date and the first snapshot holding it). The real end is BWL's last update on the closing row, else the first closed snapshot.
- **Controls.** One per real case: a pack from Swissmedic's register (opendata.swiss, 30 Nov 2026) whose substance is notifiable but has no BWL report at any time, with the same dosage form and from the deepest shared ATC level (ATC-4 20, ATC-3 23, ATC-2 18, ATC-1 4). It takes its pair's start date, announced end and as-of date, so the prompt looks the same. A notifiable substance with no report has no Swiss shortage to explain; anything the agent claims for it is a false finding.
- **Sets.** Pilot: 5 real cases with leak risk and their controls, never scored. Scored: all 20 real cases without leak risk plus 40 seeded leak-risk cases, and their 60 controls.
- **Leak risk.** The shortage started or was reported on or before 30 Jun 2026, the model's training cutoff month. That covers 45 of the 65 real cases used, because BWL's open data starts on 12 Jun 2026 and many reports in the first snapshot are older.

**Pass rule**, committed (8dd38de) before any run, in `docs/DECISIONS.md`: at least 30 of 60 real cases get a checked cause, **and** fewer than 6 of 60 controls do.

**Pilot.** Ran twice on the same 10 cases, 1 of 5 real and 0 of 5 controls both times. Changes before the scored run, each logged in `docs/DECISIONS.md`: fetch pages instead of answering from snippets, try other languages and regulators, and a line saying the agent acts only through its JSON action (in 5 of 10 second-pilot runs it had stopped, saying its tools were "unavailable"). That last change was not tested on a pilot, because the budget had no room for a third. Checks, aggregator list, cases and the rule did not change. Frozen at e4cc373.

### Result (6 Dec 2026): did not pass

| Set | Pairs | Real with a checked cause | Real with a checked return date | Controls with a checked cause | Controls with a checked return date | Rule |
|---|---|---|---|---|---|---|
| **All scored** | 60 | **2 (3 %)** | 1 (2 %) | **0** | 1 (2 %) | **not passed** (needs ≥ 30 and < 6) |
| Without leak risk | 20 | 2 (10 %) | 1 (5 %) | 0 | 1 (5 %) | not passed |
| Leak risk only | 40 | 0 | 0 | 0 | 0 | |

- **Claims.** 5 proposed in 120 runs (4 on real cases, 1 on a control). The checks dropped 1 (`product_not_on_page`) and kept 4. All 4 kept claims come from regulators: 3 from the Danish Medicines Agency, 1 from ANSM. None comes from a Swiss site or the manufacturer.
- **Return date against the real end.** Only 1 case (Oxynorm 5 mg): the scout's date was 23 days late, and so was BWL's announced end on the same case. One case says nothing about which is better.
- **Leak risk did not help.** The 40 leak-risk pairs gave nothing at all, and both checked causes are on cases after the cutoff.
- **Time and cost per run** (120 scored runs): median 28.3 s and 56,524 tokens (mean 27.8 s, 58,398), 6.5 steps, 5.5 Keenable Time Machine calls, 67 page fetches in total (55 runs fetched at least one page). Notional cost $19.46 for the 120 (about $0.16 a run, billed to the subscription), plus $0.83 and $1.07 for the two pilots. Wall time 679 s at 5 at once (21:38–21:49 UTC). No error and no rate limit.
- **Runs used:** 140 of the 150 budget (10 + 10 pilot, 120 scored). On top of that, one pilot run failed on the command-line limit and was rerun, and a first start of the scored run was stopped within seconds (wrong timeout) before any run finished.
- **Block list and date gate:** 505 search results removed (drugshortage.ch, BWL, swissmedic.ch), 0 dropped by the date gate, 0 R9 lines.

**The three explanations behind the numbers:**

1. **Kept: Oxynorm 5 mg Schmelztabletten** (real; as of 17 Sep 2026; BWL start 28 Aug, back on 22 Sep). Danish Medicines Agency notice for OxyNorm Dispersa 5 mg: *"Forventet periode: Slut september - midt oktober 2026 Årsag: Øget salg/efterspørgsel Virksomhed: Mundipharma A/S"*. Cause: higher demand; expected return 15 Oct 2026. The quote is about Denmark, not Switzerland. EpiPen (real) got the same kind of Danish notice, *"Årsag: Øget salg/eftersprøgsel"*, for a Danish shortage from June to August, before the Swiss one began.
2. **Dropped: HBVAXPRO 40** (real; as of 15 May 2026). TGA page "hepatitis-b-surface-antigen-recombinant": *"Availability: Limited Availability Reason: Unexpected increase in consumer demand"*. The quote is on the page, but `product_not_on_page` dropped it: the page names neither "HBVAXPRO" nor the stem "hepatitid" built from Swissmedic's Latin name "hepatitidis B viri antigenum". The page may well be about MSD's 40 µg vaccine, so this is probably a false drop caused by the name check. Counted as dropped, as the frozen rule requires. Kept, it would make 3 of 60.
3. **Control: Diprophos** (betamethasone; never short in Switzerland; as of 27 Oct 2026). ANSM availability page: *"Date de remise à disposition prévue : fin octobre 2026."* It passed every check as a return date of 15 Oct 2026, a false finding: the agent attached a French shortage to a Swiss pack that was never short. The other 59 controls got "nothing found".

### Reading

- **The explainer is honest but mostly empty.** It almost never invents: 0 of 60 controls got a cause, the checks dropped 1 claim of 5, and R1 dropped none. But it found a checked cause for 2 of 60 listed shortages, far below the 30 the rule asked for. As a pharmacist's "why, and how long?" it would answer nothing most of the time.
- **Why it finds so little** (from the runs, not tested separately): Swiss shortages of generics and hospital products rarely get a public statement of cause. Manufacturers' availability pages, such as Mepha/Teva's, load their product table in the browser, so the stored copy is empty (checked: the 8 Sep 2026 copy has 4,281 characters and none of the products). The pages that do state a cause are foreign regulators' notices (Danish, French, Australian, Italian) about their own markets.
- **A foreign notice is not the Swiss cause.** All 4 kept claims are foreign. A Danish "higher demand" may share a root with a Swiss shortage, as with the same manufacturer, but nothing in the data shows it. The Diprophos control shows the risk: a correct quote about France, attached to a Swiss pack that was never short.
- **What this shows:** under strict checks, web search at the time of listing yields a checked cause for only a few percent of BWL's listed shortages, and the checks keep false findings on never-short packs near zero (1 return date in 60).
- **What it does not show:** that causes don't exist, or that a source with Swiss coverage (BWL's own remarks, manufacturer notices sent to pharmacies, drugshortage.ch under licence) would fail the same way. Keenable's Time Machine copies are the limit here. With 2 hits, every rate has a wide margin of error.
