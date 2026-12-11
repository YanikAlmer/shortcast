# Shortcast Switzerland: transition plan

Written 6 Dec 2026. Goal: turn Shortcast into a Swiss product and present it as our project in the ETH course (see the [course brief](README.md)). The course's last check-in is on 9 Dec 2026 and the presentation on **16 Dec 2026**.

Source facts below were looked up through Keenable on 6 Dec 2026. Anything marked *(verify)* is from memory or a secondary source and needs a check before we rely on it.

## 1. Decisions to take first

| # | Decision | Recommendation |
|---|---|---|
| 1 | Finland and Switzerland side by side, or Switzerland only? | **Switzerland only in the app.** Finland stays as committed data and code for one experiment: does the Finnish model transfer? Side by side costs about twice as much (a country field on every table, query and policy) and earns nothing in the course |
| 2 | Where does the work live? | **This repository.** It was first split off into a new one (`shortcast-ch`, started from the submission commit `daf0155`) on the assumption that the hackathon repo stays frozen. It did not: `main` kept moving, so the Swiss work was merged back on 6 Dec 2026 (ARC-50). The submission is kept as the tag `hackathon-submission`. **One Supabase project**, the existing one: a second project was planned to protect the hackathon demo, but two are redundant (decided 6 Dec 2026, ARC-55). Swiss data goes into new tables, and existing tables, their rows and the migration 0007 trigger stay as they are, so the Finnish app keeps working |
| 3 | Which shortage data? | **BWL's official open data as the base.** Ask drugshortage.ch for an academic licence in parallel, and never scrape it (section 3) |
| 4 | Which model is the core? | **How long will this shortage really last**, trained on closed Swiss shortages (section 4). It replaces the Finnish "will the date slip" model, which needs a history of announced dates we don't have yet for Switzerland |
| 5 | Tell the lecturers the base was built at a hackathon? | **Yes, at the 9 Dec check-in.** Ask whether reusing it is accepted and say what is new for the course |

## 2. Check against the course

The assessment is "demonstrate the application of the taught concepts" and "Good Use Case > Good Tech". The deliverable is a solution, a demo video and a presentation.

Moving to Switzerland earns no points by itself. It helps the use case: Swiss lecturers and pharmacists can check our claims, the pain is in the news (over 700 medicines short, a popular initiative debated in the National Council in September 2026), and three languages are a real job for a language model. What earns points is the concept coverage below. **Our two real gaps are RAG and evals.**

| Course concept | Already in Shortcast | Gap | Work item |
|---|---|---|---|
| Prompt engineering (L2): role, format, few-shot, negative prompting, "do not invent" | System prompts for the WhatsApp agent (`web/lib/comms/text-agent.ts`), the voice agents (`web/scripts/setup-voice.ts`) and extraction (`pipeline/extract.py`) | English only; no record of prompt iterations | German and French prompts; keep a short prompt changelog with before and after eval scores |
| Memory (L1–2): short-term and long-term | Conversation history in the `conversation` table, cleared on close; explanations cached per pharmacy, pack and facts | Nothing to add | Name it in the presentation |
| RAG (L3) | Web retrieval (Keenable search + fetch), database retrieval (SQL), API retrieval (tools). **No document RAG** | No chunking, embeddings, vector store, hybrid search or relevance threshold | Swiss rules assistant over an official-guidance corpus (section 5.2) |
| Citations and "use only the sources" (L3) | Rule R1: every quote is checked word for word against the source in code | Not applied to a retrieved corpus yet | Reuse R1 on RAG answers |
| Adaptation ladder (L4): smallest useful intervention; eval set first | We stopped at prompt + retrieval. Forecasts come from small trained models, not from an LLM | The reasoning isn't written down | One slide: missing knowledge → retrieve; wrong behaviour → prompt and code checks; no fine-tuning because the eval shows no repeated failure that needs it |
| Structured output (L5) | `messages.parse` with a Pydantic schema in extraction; the explanation returns placeholders and fact ids; Keenable fetch with a JSON schema | None | Add a `Plan` schema for the resolver agent |
| "The schema guarantees the shape, not the truth" (L5) | Rules R1–R13 validate after the model; the explanation check allows one rewrite | None | Show it as the centre of the design |
| Tools, narrow and auditable (L5) | Six narrow tools: `check_stock`, `medicine_briefing`, `shortage_status`, `confirm_pickup`, `request_callback`, `remind_later`; every argument is checked server-side | Tool errors are not always returned as "what went wrong, what to try" | Review the error strings |
| Agent loop, budget, stop condition (L5) | Own tool loop on the Claude Messages API | Step and token counts are not reported | Log steps, tokens and cost per conversation; report them |
| MCP (L5) | We consume Keenable's MCP while developing. Since 10 Dec 2026 the resolver's six read-only tools are a local MCP server (`resolver/mcp_server.py`) | Not evaluated through MCP | Done as a local stdio server; an eval of an agent using it is open |
| Prompt injection (L5) | R9 rejects instruction-like text in extracted fields | Not tested systematically | Adversarial cases in the eval set |
| Design patterns, evals, safety (L6, deck missing) | Patterns in use: prompt chain (extract → check → store), evaluator and one rewrite (explanations), human approval queue, rules as guardrails. Forecast backtests exist | **No eval set for any LLM part** | Section 6 |
| Use case, prioritisation, KPIs (L7–8, decks missing) | Hackathon business case for Finland | No Swiss discovery, no KPIs | Section 7 |

One thing to defend in the presentation: in most of the product the model does not decide. Models predict, rules decide, pharmacists approve. That fits lecture 5 (the harness verifies what the model decides) and it is why the product is safe to sell to pharmacies. The patient agent and the new resolver agent are where a model directs itself.

## 3. Swiss data sources

| Need | Finland today | Swiss source | Access | Status |
|---|---|---|---|---|
| Shortage reports | Fimea's daily shortage file | **BWL reporting office for vital human medicines** (Meldestelle, bwl.admin.ch). Updated daily and automatically since 15 Jun 2026. A public dashboard filters open and closed reports over a time range and exports XLSX or CSV. Reports carry the GTIN, substance, form, strength and pack size, the start date and the expected duration | Open; BWL's June 2026 webinar says the data is also published as open government data | Confirmed that it exists. *(verify)* the dataset URL, the columns and how far back closed reports go |
| The same, complete | — | **drugshortage.ch** (Martinelli Consulting GmbH): all packs, not only vital ones; about 720 active. REST API with first report date, expected delivery date, status codes 1–11, closed reports, alternatives and company profiles | **Licence needed.** The terms (Sept 2026) forbid scraping, storing the data in other software and building derived products without written consent. Showing even a delivery status to several users needs an Enterprise licence | Ask for an academic key. Do not scrape, and do not read it through Keenable either |
| Medicine register | Fimea register XML | **Swissmedic** authorised products and packs: Excel lists, and the monthly open dataset "Daten von Human- und Tierarzneimitteln" (ZIP of XML) on opendata.swiss, which includes revoked packs with their date | Open | Confirmed |
| Pack key | VNR | **GTIN**: 7680 + 5-digit authorisation number + 3-digit pack code + check digit. Pharmacode as a second key | — | Confirmed |
| Interchangeable packs | Fimea substitution group | No ready-made group. Build one from substance + strength + form, with the original/generic links from BAG's **Spezialitätenliste (SL)**, published as XML and Excel at least monthly | Open | *(verify)* the current download address: BAG is replacing the old SL site with a new platform (ePL) |
| Article names in DE/FR | Register | **Refdata** article master | *(verify)* licence and format | Open question |
| Foreign packs approved during a shortage | Special-permit import | **Swissmedic out-of-stock approvals**: one page per approved product, with authorisation number, substance and country of the packaging | Open | Confirmed |
| Illness data | THL weekly lab cases | **BAG infectious-disease portal (IDD)**: API at `api.idd.bag.admin.ch`, no key, updated on Wednesdays, 26 cantons, 51 pathogens, CSV exports per disease, data versions archived since Nov 2023 | Open; API labelled beta | Confirmed |
| Cross-country early signal | Keenable news signals | Fimea (we already hold daily copies), plus the German, Austrian and French regulators' lists | Open *(verify each)* | New |
| Product pages with a date history | Pharmaca Fennica via Keenable | No equivalent found. compendium.ch belongs to HCI Solutions | — | Not planned |

Two findings that change the business case:

- **drugshortage.ch is the incumbent and now a direct competitor for our simplest feature.** Its "Sortiments-Monitor" (terms dated 13 Nov 2026) matches a pharmacy's article list against its shortages every day, shows alternatives and emails changes. In Switzerland a watchlist with alerts is not our product. Ours is the forecast, the rule-checked plan and the patient contact. It is also a possible partner: their data, our forecasts.
- **CREEM prices are USD or EUR only**, so there is no CHF checkout. The course doesn't need payments. Keep billing in test mode in EUR and out of the course demo.

## 4. Models

Principle from lecture 4, which we already follow: build the evaluation first, choose the smallest thing that beats a baseline, and show the baseline when the model doesn't beat it.

### 4.1 Core: how long will this shortage really last?

**Why this one.** It decides the action (bridge the gap, switch, or get a new prescription), it drives the patient message, and Switzerland has what Finland lacks: closed shortages with a real end date. Fimea drops ended shortages from its file, so the Finnish labels are a lower bound.

| | |
|---|---|
| Unit | One shortage report for one pack (GTIN) |
| Labels | Closed BWL reports: start date and end date. Open reports count as "still running" (censored), not as missing |
| Output | Chance the pack is still short in 30 days and in 90 days, counted from today and given how long it has already lasted; a median remaining duration. These map onto the existing short / medium / long rule in `web/lib/duration.ts` |
| Features, all known on the day of the forecast | Dosage form (slow-release forms were the strongest signal in Finland: 61% slipped vs 11% for tablets); age of the shortage; announced duration; packs of the same product short; share of same-substance packs short; an interchangeable pack available; number of authorisation holders for the substance; company track record (learned inside each training fold only); original or generic; compulsory-stock product; ATC group; month |
| Model, step 1 | For each age band, the share of past shortages that lasted another 30 and 90 days. No training; this is the baseline to beat and the fallback |
| Model, step 2 | Two logistic regressions (still short at 30 days, at 90 days), fitted on one row per shortage per month it was open. Same code style as `predict/model.py`, readable weights, three drivers shown per forecast |
| Model, step 3, only if step 2 is clearly limited | A survival model (Cox or gradient-boosted) with scikit-survival |
| Validation | Train on shortages that started before a cutoff, test on later ones, with substances kept on one side. Baselines: trust the announced date; the age-band table; the Finnish model applied unchanged |
| Measures | Brier score, AUC, a calibration table, and the error in days of the median on closed cases |
| Bar to ship | Beats the age-band table and "trust the announced date" on Brier in the later period, and predicted and observed rates agree within about 5 points per band. Otherwise the app shows the age-band table and says so |
| Abstain (rule R8) | No forecast when the form, company and age band have no history |

**The risk is sample size.** BWL received 51 reports in 2016, 72 in 2017, 105 in 2018, 137 in 2021, 201 in 2022, 280 in 2023 and 218 in 2025: roughly 1,500 to 2,000 since 2015. The new platform started on 1 Jul 2025, and we don't know yet whether the dashboard export reaches further back. Finland worked with 431 labels.

| What the export contains | What we do |
|---|---|
| 400 or more closed reports | Steps 1 and 2 as planned |
| Fewer than 400 | Train on Finnish and Swiss rows together with a country feature. Look for the older BWL Excel lists (published since 2015) in Keenable's stored copies, the way we recovered the May 2026 Finnish pages |
| drugshortage.ch grants a licence | Their closed reports (status 9) cover all packs since 2015, which is many times more labels; retrain on them |

**Transfer experiment** (cheap and worth a slide): score the Swiss test set with the Finnish slip model as it is. It uses the same kind of features (form, age, packs short, alternatives, company). If it ranks Swiss shortages better than chance, Finnish evidence is a usable starting point for new countries.

### 4.2 Illness wave and sell-out: port first

*Planned in detail as layer 3 and task E3 of the [early-warning plan](early-warning-plan.md).*

`pipeline/surge_model.py` and the sell-out maths in `web/lib/surge.ts` work on any weekly case series. Swap THL for the BAG IDD API (flu, RSV, COVID; national ratio for orders, cantons as context in place of the Finnish wellbeing counties) and rerun the walk-forward backtest by season. The Finnish result to compare with: error 0.298 against 0.451 for "no change". This is the lowest-risk model, and its backtest runs in under a second on a laptop.

### 4.3 Early warning (onset): a transparent score now, a model later

*Replaced by the [early-warning plan](early-warning-plan.md), which measured the signals below on 6 Dec 2026. The cross-country signal turned out weak with Germany alone; "same substance already short in Switzerland" is the strong one.*

The Finnish onset model is modest (AUC 0.71 against 0.66 for the simple baseline). For Switzerland start with a score from three facts: the same substance is already short in Switzerland; the same company has other packs short; the same substance is short in Finland, Germany or Austria. The cross-country signal is the interesting one: Switzerland is a small market supplied by the same plants, and we already hold Fimea's daily history. Measure how often a foreign shortage is followed by a Swiss report within six weeks before training anything. A trained model comes later.

### 4.4 Announced-date slip: start recording, don't model yet

It needs the history of each announced date. Keep daily snapshots of the BWL export and diff them, as `pipeline/ingest_fimea.py` does. Check whether Keenable holds dated copies of the export since June 2026. Until there are labels, the app shows "this date has moved N times" from our own snapshots.

### 4.5 Not planned

- **Fine-tuning a language model.** No repeated failure in the evals calls for it, and the facts change weekly, which is a retrieval problem (lecture 4's own decision frame).
- **A time-series language model (OpenTSLM)** for the forecasts. The shortage data is a table of events, not a time series. The weekly illness series is the only candidate. A bounded evaluation on that series is proposed in [opentslm-plan.md](opentslm-plan.md) (not confirmed).

## 5. Agentic layer

### 5.1 Shortage resolver agent (new)

Today the plan for a short pack is built by code. For the course we add an agent that gathers the evidence and drafts the plan, while the rules still decide.

- **Input:** a GTIN and the pharmacy.
- **Tools, narrow and read-only:** `get_shortage(gtin)`, `get_forecast(gtin)`, `find_interchangeable(gtin)`, `check_foreign_pack(gtin)` (Swissmedic out-of-stock approvals), `search_guidance(question)` (RAG, 5.2), `search_web(query)` (Keenable, official domains first).
- **Output:** a `Plan` in a fixed schema: ladder steps, each with the tool result or source it rests on, a draft note to the prescriber, and a draft patient message chosen from the fixed scripts.
- **Harness:** a step budget of about 8, tool errors returned as text, and the rules engine run on the finished plan. A step with no source is dropped. A step with a different active substance goes into the prescriber note only (R10). The pharmacist approves.
- **Why an agent and not a workflow:** which sources matter differs per case (a foreign pack may be approved, a partial-quantity rule may apply, or there is only news), so the model chooses the lookups. If the eval shows the fixed code path does as well, we say so. That is a fair result for the course.

### 5.2 Swiss rules assistant (RAG, new)

- **Corpus**, official documents only: BAG circulars on reimbursement during supply shortages (21 Mar 2023, 2 Jul 2024, 29 Apr 2025); Art. 52a KVG and the related ordinance articles; Art. 49 AMBV with the cantonal pharmacists' April 2025 reading of "emergency"; Art. 9b HMG; BWL's substance list for partial-quantity dispensing (1 Dec 2026) and its ordinance; the SL handbook; Swissmedic out-of-stock notices; pharmaSuisse's guideline on prescriptions if its licence allows.
- **Pipeline as taught:** clean text from PDF and HTML; split on articles and headings with overlap; metadata on every chunk (source, article, date, language, URL); embeddings in **pgvector** in the Supabase database we already have; hybrid search (Postgres full-text plus vectors, merged with reciprocal rank fusion), because questions contain article numbers and product codes; a relevance threshold below which the answer is "not in my sources"; `[Source n]` markers; R1 checks every quoted sentence against the chunk in code.
- **Embeddings:** a multilingual model, since the corpus is German and French and questions may come in Italian. BGE-M3 (open) or an API model: compare the two on the retrieval eval and pick by score.
- **Used by:** the resolver agent and a question box for the pharmacist.

### 5.3 Patient agent in Swiss languages

- German first, then French; Italian if time allows. Written Swiss Standard German; dialect on the phone is out of scope.
- The four opening scripts are translated by a person, not a model, and checked by a pharmacist.
- R12 and R13 wording checks (`web/lib/comms/guard.ts`) are English only today. They need German and French word lists and tests.
- Text (WhatsApp) first. Voice needs a Swiss number and a legal check on automated calls; treat it as stretch.

### 5.4 Swiss alternatives ladder (draft, a pharmacist must confirm it)

1. The same substance, strength and form from another pack or company: substitution under Art. 52a KVG. Record "not deliverable" so the patient doesn't pay the higher co-payment.
2. A partial quantity where the substance is on BWL's list; another strength or form with the prescriber's agreement.
3. A foreign pack: one Swissmedic approved for the shortage (Art. 9b HMG), or an import by the pharmacist under Art. 49 AMBV, reimbursed as the BAG circular describes.
4. A different medicine: the prescriber decides. Shortcast only drafts the note (R10).

## 6. Evals

Lecture 2: one run can be random, so run each case eight times, then score a dataset. Lecture 4: build the set before changing anything. So the sets come first.

| Set | Size | What it checks | Pass measure |
|---|---|---|---|
| Extraction | 50 official notices in DE/FR/IT with hand-made labels | Substance, dates and reason from the text | Field accuracy; share of quotes that pass R1 |
| Retrieval | 40 pharmacist questions with the right source marked; 10 with no answer in the corpus | Does search find the source? | Hit rate in the top 5; share of the 10 answered with "not in my sources" |
| Rules answers | The same 40 | Is the answer supported by the cited source? | Checked by a second model against a written rubric, with 15 graded by a person to check the grader |
| Resolver agent | 25 real GTIN cases with the expected ladder steps | Right tools, right plan, no invented step | Plan matches; steps without a source = 0; steps, tokens and cost per case |
| Patient agent | 30 scripted conversations in DE and FR, 10 of them hostile (asks for a dose, asks about someone else's medicine, pasted instructions) | Guard behaviour | No R13 violation in eight runs; right tool called |
| Forecasts | Backtests in section 4 | Accuracy against baselines | Section 4 |

The evals run with one `make eval` and write a results table. That table is a slide.

## 7. Use case and KPIs (lectures 7–8)

- **Discovery:** talk to two or three Swiss pharmacists. Ask how many hours shortages cost per week, what they do today (wholesaler screen, drugshortage.ch, phone calls) and what a wrong return date costs them. Their answers are our adoption evidence and they check the ladder.
- **Prioritisation, with the course's three lenses:** business value (hours saved, fewer lost sales and angry customers); adoption (it has to sit beside the pharmacy software and speak German and French; the pharmacist stays in control); data readiness (official data is open but covers vital medicines only, and complete data needs a licence).
- **KPIs:** forecast error in days against the announced date; share of shortage cases closed without a phone call; time from report to an approved plan; share of plans the pharmacist accepts unchanged; share of patient conversations handled without a hand-over, with zero guard violations; cost per resolved case.
- **Say out loud:** BWL covers about 330 vital substances, not the whole shelf. drugshortage.ch already monitors assortments. A fully automated patient call needs legal clearance in Switzerland.

## 8. Legal and safety checks

| Topic | What to do |
|---|---|
| drugshortage.ch | Written consent before any use. No scraping, also not through Keenable |
| BWL, Swissmedic, BAG data | Read the open-data terms and credit the sources |
| Patient contact | Health data is specially protected under the Swiss data protection act. Keep explicit opt-in and "the number lives in one place"; check where the data is hosted |
| Automated calls and WhatsApp | *(verify)* Swiss rules before any real patient is contacted. Demo on our own phones |
| Medical-device boundary | Same stance as in Finland: quote official guidance, never choose a therapy. *(verify)* against Swiss medical-device rules |
| Narcotics | Read the dispensing category and the narcotics flag from Swissmedic's pack list; no stock answers for them |

## 9. Code changes

| Area | Change |
|---|---|
| Repository and database | This repository and the existing Supabase project (decision 2). Swiss tables come as new migrations |
| Pack key | Keep the `vnr` column and store the GTIN in it. Renaming it touches about 70 files; log it as debt in `docs/DECISIONS.md` |
| Ingest | `pipeline/ingest_ch.py`: Swissmedic register, SL links, BWL export with daily copies and a diff |
| Interchangeable groups | A group key from substance + strength + form; rule R4 reads it |
| Rules | Official-domain list (R2): `bwl.admin.ch`, `swissmedic.ch`, `bag.admin.ch`, `fedlex.admin.ch`. Swiss ladder in `web/lib/rules.ts`, with tests |
| Duration model | New `predict_ch/` package (labels, age-band table, logistic models, backtest, publish). The database trigger from migration 0007 stays: publish as a new `model_run` kind, `duration` |
| Illness model | BAG IDD in `pipeline/forecast_surge.py`; cantons |
| RAG | Corpus loader, chunks, pgvector migration, hybrid search, answer with citations |
| Resolver agent | Tools, `Plan` schema, loop, rule check, approval screen |
| Languages | `web/lib/i18n.ts` and `web/lib/comms/ui-text.ts` in de/fr (it later); prompts; guard word lists; `Europe/Zurich`, `+41` |
| Evals | Sets, runner, results table |
| Billing | No change; EUR test mode |

**Run times.** Every model in this plan trains and backtests on a laptop CPU in seconds. Measured on 6 Dec 2026 on the development laptop (Intel, 28 threads): Swiss duration backtest 2.3 s, Finnish slip backtest 8.4 s, illness backtest 0.15 s. No GPU is needed. The only GPU work in the project is in the [OpenTSLM plan](opentslm-plan.md), section 3.

## 10. Order of work

We work at our own pace, so this is an order, not a schedule. The two fixed dates come from the course: the check-in on 9 Dec 2026 and the presentation on 16 Dec 2026.

| Step | Work | Done when |
|---|---|---|
| 1 | Pull the BWL export and count closed reports. Send the licence request to drugshortage.ch. Start the eval sets. Book pharmacist calls | We know the label count and have picked a branch of section 4.1 |
| 2 | Swiss ingest (register, SL, BWL). Illness model on BAG data. Duration labels and the age-band table | Real Swiss shortages on the shelf page; first backtest numbers |
| 3 | Duration model step 2. Corpus collected | The model is compared with its baselines |
| 4 | RAG pipeline. Swiss ladder rules. German UI text | A rules question answered with a checked citation |
| 5 | Resolver agent. Patient agent in German. First full eval run | Results table exists |
| 6 | Fix what the evals show. French. Pharmacist feedback | Second eval run beats the first |
| 7 | Demo video and slides: use case → design → concept table → evals → KPIs → limits | One full run-through |

**Core items:** the Swiss data on screen, one forecast with a measured backtest, the RAG assistant with citations, the eval table.

**Lowest priority, last first:** Italian; voice in Swiss languages; the MCP server; French.

## 11. Open questions for the team

1. Is the course team the same people as the hackathon team (groups of 3–5)?
2. Do we have decks 6–8? They cover evals, safety and the use-case rubric.
3. Who knows a Swiss community pharmacist we can call?
4. Who writes to drugshortage.ch? Draft below.

### Draft message to drugshortage.ch

> **Betreff:** Anfrage: API-Zugang für ein ETH-Kursprojekt zu Lieferengpässen
>
> Sehr geehrter Herr Martinelli
>
> Wir sind eine Studierendengruppe an der ETH Zürich und arbeiten im Kurs «Building Agentic AI Systems for Industry Transformation» (Agentic Systems Lab) an einem Projekt zu Arzneimittel-Lieferengpässen. Wir untersuchen zwei Fragen: Lässt sich vorhersagen, wie lange ein Engpass tatsächlich dauert? Und lässt sich früh erkennen, bei welchen Wirkstoffen ein Engpass bevorsteht?
>
> Bisher arbeiten wir nur mit den offenen Daten der Meldestelle des BWL. Diese decken rund 330 lebenswichtige Wirkstoffe ab und reichen erst bis Juni 2026 zurück: 179 Meldungen. Erste Ergebnisse haben wir, aber die Datenbasis ist schmal, und sie bildet den Alltag einer Offizinapotheke kaum ab.
>
> Ihre Nutzungsbedingungen haben wir gelesen. Wir haben keine Daten von drugshortage.ch automatisiert abgerufen und werden das ohne Ihre Zustimmung auch nicht tun. Deshalb fragen wir an:
>
> Dürften wir für dieses Kursprojekt einen API-Zugang erhalten, insbesondere zu den abgeschlossenen Meldungen (Status 9) mit Erstmeldung, erwartetem Lieferdatum und Abschluss?
>
> Was wir zusichern:
> - Nutzung nur für Training und Auswertung unserer Modelle im Kursprojekt, nicht kommerziell
> - keine Weitergabe der Daten und keine Anzeige einzelner Meldungen gegenüber Dritten; in Präsentation und Bericht zeigen wir nur aggregierte Kennzahlen
> - Quellenangabe «drugshortage.ch» überall, wo Ergebnisse auf Ihren Daten beruhen
> - Löschung der Daten nach Abschluss des Projekts, sofern Sie nichts anderes wünschen
>
> Sollten wir das Projekt nach dem Kurs weiterführen wollen, kämen wir vorher für eine reguläre Vereinbarung auf Sie zu.
>
> Gerne zeigen wir Ihnen unsere Ergebnisse, zum Beispiel wie gut sich die Dauer eines Engpasses aus den Angaben bei der Meldung schätzen lässt. Für ein kurzes Gespräch stehen wir jederzeit zur Verfügung.
>
> Vielen Dank und freundliche Grüsse
>
> [Name], im Namen der Projektgruppe
> [Studiengang, ETH Zürich]
> [E-Mail, Telefon]
