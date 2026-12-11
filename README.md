<p align="center"><img src="docs/readme/hero.webp" alt="Shortcast: a weather forecast for medicine shortages. Models predict, rules decide, pharmacists approve." width="100%"></p>

**Shortcast tells a community pharmacy which of its medicines will run short, whether the announced return date
will hold, and when an illness wave will empty its own shelf. Then it checks what may legally be given instead,
drafts a plan, and tells the patients who asked to hear. Small models make the forecasts, rules in code check every
step, and the pharmacist approves before anything leaves.** Finland first, where the shortage list is open data, then
Switzerland.

[Live app](https://shortcast-eight.vercel.app) ·
[How it works](#how-it-works) ·
[Keenable and CREEM](#keenable-finds-it-creem-unlocks-it) ·
[Every part](#every-part-explained) ·
[Results](#how-good-are-the-forecasts) ·
[Run it](#run-it) ·
[Credits](#credits)

Built at the NS27 Arctic Express hackathon (main track: Keenable × CREEM) and carried on as the ETH Zürich course
project of team A★ in Paris.

## The problem

<img src="docs/readme/problem.webp" alt="Ketipinor depot 50 mg was expected back on 29 June 2026; seven months later the same notice says 19 April 2027. Of 431 announced return dates, 106 slipped, by a median of 7.1 months." width="100%">

A shortage notice tells the pharmacy that a medicine is out and when it should be back. That date is often wrong.
We read 431 announced return dates on Finnish product pages twice, in May 2026 (Keenable's stored copy) and in
December (live): **106 had moved later, about one in four, by a median of 7.1 months**. Ketipinor depot 50 mg was
due back on 29 June 2026; the same notice now says 19 April 2027. Because the two readings are 124 to 214 days apart
and a shortage that slipped and then ended counts as ended, this is a lower bound.

Meanwhile the work lands on the pharmacy: calling doctors for a new prescription, checking wholesalers, explaining
to patients. German pharmacy owners report **17 hours a week per pharmacy team**
([ABDA, Sep 2026](https://abda.de/aktuelles-und-presse/pressemitteilungen/detail/lieferengpaesse-in-apotheken-17-stunden-mehraufwand-pro-woche-in-jedem-team));
the European average is **12 hours a week**
([PGEU Shortages Report 2025](https://pgeu.eu/publications/pgeu-medicine-shortages-report-2025), one answer per
national association, not a measurement). Shortage lists and alerts already exist. What nobody offers is a
forecast, a checked plan and a message to the patient.

## The solution

Shortcast is a weather forecast for medicine shortages. For every medicine a pharmacy watches it answers five
questions:

| Question | How Shortcast answers it | Where |
|---|---|---|
| Will it go short? | Shortage radar: chance of a new shortage in the next six weeks | Finland |
| Will the return date hold? | Slip model: chance the announced date moves, and the realistic date | Finland; Switzerland reads BWL's date against its track record |
| Will my own shelf run out? | Illness forecast two weeks ahead, combined with the pharmacy's stock and usage: the sell-out date and the last day to order | Finland and Switzerland |
| What may I give instead? | An alternatives ladder in code, every step resting on a register entry or an official quote | Finland (paid check), Switzerland (plan to approve) |
| Who should hear about it? | Patients who opted in at the counter get a fixed heads-up, and an assistant that never gives medical advice answers their questions | Finland (WhatsApp and calls), Switzerland (demo) |

The rule behind every screen: **models predict, rules decide, pharmacists approve.** No language model makes a
forecast. Claude reads notices, explains a forecast in words and talks to patients, always inside a check written in
code.

## How it works

<img src="docs/readme/overview.webp" alt="How Shortcast works: Read official open data, Sense with Keenable, Predict with small models, Decide with rules in code, Approve in the pharmacist's app; CREEM handles the money underneath." width="100%">

1. **Read.** Fimea's full register and shortage file are loaded every morning, and every daily copy is kept and
   compared with the day before. For Switzerland: BWL's shortage reports, Swissmedic's register of authorised
   packs, BAG's weekly illness counts and 67 official rule documents.
2. **Sense.** Keenable reads what the registers don't hold: the announced return date on each product page (live,
   and as it stood months ago), THL's weekly illness counts, regulator notices and news.
3. **Predict.** Four small models, each tested on data it had never seen against the simplest baseline we could
   think of (see [How good are the forecasts](#how-good-are-the-forecasts)).
4. **Decide.** Rules in code decide what may be shown, ordered or said: which alternatives are legal, how much may be
   ordered, which quotes are real, what a patient message may contain.
5. **Approve.** The pharmacist sees the result in the app and approves. Nothing is ordered, and no patient is
   contacted, without that approval (or the pharmacy's own choice of automatic mode).

CREEM runs underneath: free for ten medicines, then a subscription or credits.

## Keenable finds it, CREEM unlocks it

<img src="docs/readme/money.webp" alt="Five steps: look it up with Keenable, see the forecast, hit the free limit, pay through CREEM checkout, the signed webhook unlocks. Prices: free, €49 per location a month, €19 credit pack, €19 API pack." width="100%">

**Keenable supplies the data.** Every Keenable endpoint we use, and what for:

| Keenable | What Shortcast does with it | Code |
|---|---|---|
| Fetch with a JSON schema, live | "Read it now" on a medicine page: reads the Pharmaca Fennica page while the pharmacist waits and extracts the return date. Rule R1 keeps only lines found on the page word for word; the date is read again from that text and added to the date history. 20 reads per pharmacy a day, free | `web/app/app/pack/[vnr]/live.ts`, `web/lib/keenable-live.ts` |
| Search, `mode: realtime` | The last 30 days of shortage news on the same page | `web/lib/keenable.ts` |
| Time Machine (versions, fetch) | The stored and past versions of each product page: how announced return dates moved. These 431 dates are the slip model's training data | `predict/collect.py`, `pipeline/keenable_history.py` |
| Fetch | THL's weekly lab-confirmed illness counts, the input of the illness forecast | `pipeline/forecast_surge.py` |
| Search and Time Machine search | Regulator notices and news per substance, dated, as of each backtest date; Claude Haiku turns them into events (R1, R2, R9) | `pipeline/keenable_signals.py`, `pipeline/extract.py` |
| Monitors | Polled by the signals job; the signed webhook matches each new result to the substances on pharmacies' watch lists and logs it | `web/app/api/keenable/webhook` |

**CREEM supplies the money flow.** Products are kept as code (`billing/catalog.py`, `make creem-products`) and run
in test mode:

| CREEM | What it does in Shortcast | Code |
|---|---|---|
| Hosted checkout | Subscription per location (€49 a month, VAT on top, 100 credits a month each) or a €19 pack of 50 credits. Promo codes, partner referrals (`/ref?code=`), optional free trial | `web/app/actions.ts`, `web/lib/creem.ts` |
| Signed webhook | The only thing that grants credits or a plan: signature checked, every event processed once, credits written to an append-only ledger. A refund or dispute takes back what that payment granted (in proportion for a partial refund); a full refund or dispute of a plan payment ends the plan | `web/app/api/creem/webhook`, `web/lib/creem-events.ts`, `web/lib/credits.ts` |
| Customer portal | "Manage billing": cards, invoices, cancelling | `web/lib/creem.ts` |
| Subscription update | Change the number of locations, without proration | `web/app/actions.ts` |
| Card-on-file charge | Opt-in auto-refill of credits when the balance runs low (daily cron, at most once in 32 days) | `web/app/actions.ts`, `web/app/api/cron/billing-refill` |
| Agentic marketplace | A €19 pack of 50 API lookups of Keenable-backed shortage signals by Finnish VNR, for other agents; CREEM grants and revokes the bearer key through the same webhook. The listing needs CREEM's approval | `web/lib/marketplace.ts`, [billing/README.md](billing/README.md#agentic-marketplace) |

What each plan unlocks is decided in one file, `web/lib/access.ts`, and applied on the server before a page renders:

| | Free | Pharmacy plan |
|---|---|---|
| Watched medicines | 10 | 500 per location |
| Shortage and slip forecasts | for those 10 | all |
| Sell-out date, order-by date, draft order, Claude's explanation | locked | yes |
| Finland-wide forecast lists | locked | yes |
| Credits | none (buy a pack) | 100 per location a month |

One credit is one check of what may be given instead, or one patient contacted. No usable answer, no charge: the
credit comes back.

## The app

<img src="docs/readme/app.webp" alt="Six screenshots: ask Lumi, the forecast on a medicine page, the live Keenable read, the Swiss stock-up list, a plan to approve, the patient conversation handing over to the pharmacist." width="100%">

Screens from the course video's demo (11 Dec 2026), on the demo pharmacies. The app follows the browser language
(Finnish, Swedish, English, German) with a switch on the public pages and the Account page, and the system light or
dark setting. Each pharmacy picks its country at sign-up: a Finnish pharmacy sees the Finnish pages, a Swiss pharmacy
the Swiss ones.

## Every part, explained

### 1. Reading the official data

- **Fimea register and shortage file (Finland).** `make fimea` loads the whole register (about 30,000 products and
  147,000 packs) and the shortage file straight from Fimea's open data, keeps a dated copy, and writes the
  difference from the day before: new shortages, end dates moved later or earlier, resolved, reopened. It refuses to
  write when the file looks cut (fewer than 80% of the last shortage rows). Runs every morning.
- **Fimea file history.** `fimea_history/` keeps every daily copy of the shortage file byte for byte, backfills older
  copies from the Internet Archive, and scores the published forecasts against every later copy: the nightly
  scoreboard (`make fimea-scoreboard`).
- **THL illness counts (Finland).** Weekly lab-confirmed cases of flu, RSV, COVID, rhinovirus and mycoplasma, read
  through Keenable fetch.
- **Pharmacies as sensors.** On a medicine page a pharmacy can report a pack it cannot get. A report on a watched pack
  earns one credit, once a week per pack and at most five a week.
- **Switzerland.** BWL's supply-disruption reports from the LINDAS open-data endpoint (fetched daily), Swissmedic's
  register of authorised packs (monthly), BAG's weekly flu, COVID and RSV counts, and 67 official documents (federal
  law from Fedlex, BAG circulars, BWL lists) in German, French and Italian.

### 2. Sensing with Keenable

See [the table above](#keenable-finds-it-creem-unlocks-it). Two design choices matter. First, **no date is taken
from a model's word**: whatever Keenable or Claude extracts, code checks that the quoted line is on the page and reads
the date from that line itself. Second, **web signals do not feed the live shortage radar**. We tested them as
features; the model selection left them out, and the substances were searched in order of today's risk, which can
leak the answer ([audit](docs/course/model-audit-finland.md)). The signals still show as dated news lines with their
source.

### 3. The forecast models

<img src="docs/readme/models.webp" alt="Each model against its baseline: shortage radar AUC 0.71 vs 0.66; slip Brier 0.157 vs 0.188; illness wave Finland 0.298 vs 0.451, Switzerland 0.324 vs 0.504; early warning 14% vs 4%. First live week: 16 of 43 new shortages were on the High list, which holds 1 pack in 10." width="100%">

| Model | What it predicts | How | Tested how | Result |
|---|---|---|---|---|
| Shortage radar (Finland) | Chance a pack gets a new shortage in the next six weeks | Gradient boosting on 18 register and contagion features, 10 seeds averaged, calibrated (`pipeline/forecast_heavy.py`, live run 17) | Rolling-origin backtest, 13 weekly test dates | AUC 0.71 vs 0.66 for "same substance already short"; top-100 list holds about 4× the new shortages of a random list |
| Return-date slip (Finland) | Chance the announced return date moves later, and the realistic date | Logistic regression on 431 dates read through Keenable; slip size shrunk by company and brand (`predict/`) | 10-fold cross-validation grouped by active substance | Brier 0.157 vs 0.188 for the base rate, AUC 0.74 |
| Illness wave → sell-out (Finland, Switzerland) | Cases in the next two weeks, then the day the pharmacy's own stock runs out and the last day to order | Two-feature ridge on recent growth and the season's usual shape (`pipeline/surge_model.py`); the step from cases to sales uses assumed elasticities | Walk-forward by season, 2019–2026 | Error 0.298 vs 0.451 for "no change" (Finland, flu + RSV + COVID); 0.324 vs 0.504 (Switzerland, flu + COVID) |
| Early warning (Switzerland) | Weekly top 30 substances likely to get a new BWL report | Lift score over BWL signals (other packs of the substance short, recent reports, withdrawals) (`early_warning/`) | Walk-forward | 14% got a new report within six weeks vs 4% of all substances |

Supporting pieces: rule **R8** hides a forecast that has no evidence behind it; the app shows a slip forecast only
while its run is at most 14 days old and the official date has not changed since; Switzerland reads BWL's own end
date against how often such dates held in the past (when the date was more than 30 days away, 45 of 55 past reports
were still short after 30 days, `predict_ch/`). The public [track record](https://shortcast-eight.vercel.app/track-record)
page shows the backtests. Full numbers, limits and how to rerun them are in [How good are the forecasts](#how-good-are-the-forecasts).

**Nightly scoreboard.** In the first live week, 16 of the 43 packs that newly appeared on Fimea's list were already
on our High list, a list that holds about one pack in ten (819 of 8,244), where chance would give about 4
(`fimea_history/scoreboard_log.csv`, Fimea file of 8 Dec 2026, forecast as of 2 Dec).

### 4. The rules

Rules are plain code with tests. The numbering has gaps: R6 (an export-ban check) was never built and R11 was cut.

| Rule | What it checks | Where |
|---|---|---|
| R1 Citation | A fact needs a source and a quote; the quote must be on the page word for word | `pipeline/extract.py`, `web/lib/keenable-live.ts`, `web/lib/rules.ts` |
| R2 Official source | Only allow-listed regulator domains count as official; everything else is news | `pipeline/extract.py`, `web/lib/rules.ts` |
| R3 Valid today | A rule or notice applies only inside its validity window | `web/lib/rules.ts` |
| R4 Same molecule | Step 1 of the ladder needs the same substance and substitution group | `web/lib/rules.ts` |
| R5 Order cap | A stock-up is capped at 30 days of forecast need, more in a wave; no order when the supplier is short | `web/lib/rules.ts`, `web/lib/surge.ts`, `web/lib/stockup.ts` |
| R7 Approval and daily cap | Nothing leaves without the pharmacist (or their automatic mode); at most 50 patient contacts a day | `web/lib/comms/guard.ts` |
| R8 Abstain | A forecast with no evidence behind it is not published | `predict/estimator.py`, `pipeline/forecast_heavy.py` |
| R9 Untrusted page | Text from the web is data, never instructions; pasted instructions are rejected | `pipeline/extract.py` |
| R10 Prescriber only | Official guidance on other medicines goes only into the note to the prescriber, never to the patient | ladder structure (Finland), `resolver/rules.py` (Switzerland) |
| R12 Opening message | Opt-in recorded, AI disclosed in the first sentence, no medicine named, no dose | `web/lib/comms/guard.ts` |
| R13 Every reply | Names only the medicine asked about, no dose, no advice, stock claims only from a lookup, short | `web/lib/comms/guard.ts`, `reply-guard.ts` |

**The alternatives ladder (Finland).** "Check what I may hand over" on a medicine page costs one credit and walks
the legal routes in order: 1) an interchangeable product in the same Fimea substitution group (lääkelaki 57 b §);
2) the same substance in another strength or form under 57 f § in a national shortage, with its exclusions read from
the register (not a narcotic, not on the special list, not a special-permit product); 3) a special-permit import;
4) official guidance, quoted only in the draft note to the prescriber. Each step shows its rule and its result, the
pharmacist approves the plan, and a plan made today is shown again for free.

### 5. The pharmacist's app (Finland)

| Page | What the pharmacist gets | Sponsors |
|---|---|---|
| **Today** `/app` | The morning check, grouped: order soon, call patients, back later than announced, short now, may go short; plus fresh news lines with their source | Keenable news; sell-out rows with the plan |
| **Shelf** `/app/shelf` | Every watched medicine in one sortable, filterable table; paste a list of VNR numbers to watch | free up to 10, plan up to 500 |
| **Find** `/app/find` and the search bar | Any medicine in the Fimea register by name, substance or VNR | free |
| **Medicine page** `/app/pack/[vnr]` | Short now or not, Fimea's date and ours, the slip forecast with its reasons and past date changes, "Read it now", the alternatives ladder, opted-in patients, own stock, report a stock-out | Keenable live read; 1 credit per ladder check |
| **Order** `/app/order` | Three views: what to order before the illness wave (sell-out date, order-by date, draft quantity under R5, "Explain this in words"), what could go short, what comes back late. Clearly marked demo stock can be loaded | plan for the order view |
| **Forecast** `/app/insights` | Timelines of the watched medicines (Fimea's date, the date if it slips, earlier dates), a 12-week outlook and how good the models are; Finland-wide named lists with the plan | plan for the national lists |
| **Patients** `/app/patients` | Heads-ups waiting for approval, call-backs, contact mode (by hand or automatic), the voice link for patients | 1 credit per patient contacted |
| **Plan & credits**, **Account** | CREEM checkout, credit ledger, auto-refill, customer portal; country and language | CREEM |
| **Lumi** (every Finnish page) | The shelf assistant, see [section 8](#8-claude-where-it-works-and-what-keeps-it-honest) | free, 60 questions a day |

Earlier addresses still work: `/app/forecasts` and `/app/surge` open the Order page, `/app/settings` opens Patients.

### 6. Switzerland

Shortcast was extended to Switzerland, where the official shortage reports come from BWL and there is no open
pharmacy-sales data. A Swiss pharmacy lands on its stock-up list.

- **Stock-up list** `/app/stockup`: which packs to order earlier this week and why. Each row has a risk (high, watch,
  low) from the supplier side (an open BWL report, or the substance's early-warning rank) and the shelf side (BAG's
  illness forecast against the pack's stock), an order-by date, a draft quantity under R5, and its reasons, each
  linked to its source. It shows the demo pharmacy "Demo-Apotheke Zürich": the packs are real (Swissmedic's register),
  the stock and usage are made up and labelled as demo.
- **Plan for a short pack** `/app/stockup/[gtin]`: BWL's report and remark, the open steps of a draft alternatives
  ladder (same substance from another holder, another strength or form, partial quantities, import, magistral
  preparation), each resting on a tool result or a quoted official passage, a draft prescriber note and one of four
  fixed patient messages. The plan is made by a **fixed workflow over six read-only tools, with no language model**
  (about 20 ms per pack); an agent doing the same job lost its exam ([section 8](#8-claude-where-it-works-and-what-keeps-it-honest)).
  The pharmacist approves or rejects it; the decision is stored with who and when. Approving sends and orders nothing.
  The same six tools are offered to other agents as a local read-only MCP server (`make ch-resolver-mcp`).
- **Tell the opted-in patients (demo)**: after approval, the plan page can message patients who opted in for that
  pack, in German, with the same guards as Finland. Only fictional numbers are accepted and nothing reaches a phone.
- **Rules assistant** `/app/rules`: ask what Swiss law allows during a shortage ("Darf ich Amoxicillin in Teilmengen
  abgeben?") and get an answer from the 67 official documents, every statement with a quote checked word for word,
  or "not in my sources". It runs as a small local service (`make rules-serve`) and answers only where that service
  runs; on the hosted app the page says the service is not running. 30 questions a day.

Swiss pages make no Keenable or CREEM calls of their own; billing is shared. Details:
[Switzerland below](#switzerland-make-surge-backtest-ch), [`rag/README.md`](rag/README.md),
[`resolver/README.md`](resolver/README.md), [`docs/demo-switzerland.md`](docs/demo-switzerland.md).

### 7. Patient contact

A patient who wants to hear about their medicine opts in at the counter (phone number, pack, call or WhatsApp; no
name, no prescription). When the pharmacist approves, or in automatic mode when Fimea's list changes:

- **The heads-up** is one of four fixed scripts ("pack on hold for you", "your pharmacist has a solution", "ask your
  doctor for a new prescription", "in stock again"). It says it is an AI assistant, names the pharmacy and never the
  medicine. A script is only sent when the shelf backs its promise.
- **Identity first.** The medicine is named only after the patient answers "yes" to "are you the person this message
  is for?"; the server decides that, not the model.
- **WhatsApp agent** (Claude Opus 5.5, up to five steps, narrow tools: briefing, shortage status, confirm pickup,
  call-back, remind later, check stock). R13 checks every reply before it is sent; a reply that fails is replaced by
  a fixed hand-off line. Asked "can I just take half the dose?", it hands over to the pharmacist.
- **Calls** run on ElevenLabs agents (Claude Haiku 5.5) over Twilio, plus a browser call page for patients
  (`/call/[pharmacyId]`). R13 audits each call's transcript afterwards, then the transcript is deleted. A call
  nobody answers goes out as a WhatsApp text on the same credit.
- **Call-backs, reminders, STOP.** Promised call-backs are listed for the pharmacist; "remind me in a week" is
  honoured; STOP (or saying it on a call) deletes the number.
- **Cost:** one credit per patient contacted, refunded if nobody is reached. Fictional numbers run in demo mode:
  rules and credits as usual, nothing sent.

What is stored and for how long: [Privacy and scope](#privacy-and-scope).

### 8. Claude: where it works and what keeps it honest

<img src="docs/readme/agents.webp" alt="Eight parts used Claude: three workflows (notice extraction, forecast explainer, rules assistant) and five agents (Lumi, patient text agent, patient voice agent, shortage resolver, scout). The resolver agent and the scout were cut." width="100%">

Eight parts used a language model: three fixed workflows and five agents. Every one has a rule in code around it.
The ones that decide something sat an exam first, with the cases, labels and pass mark committed before the first
scored run (`make eval`, [`evals/RESULTS.md`](evals/RESULTS.md)); the labels were written by us, not by a pharmacist.

| Part | Kind | Model | Guard in code | Exam |
|---|---|---|---|---|
| Notice extraction | workflow | Haiku 5.5 | R1 quote on the page, R2 official domain, R9 injection | 55 notices (DE/FR/IT) × 8 runs: all four fields right in 97%, every quote passes R1, every injection rejected |
| Forecast explainer | workflow | Opus 5.5 | Writes `{placeholders}` only; code rejects any sentence with a digit, a number word or an unbacked claim, allows one rewrite, then fills in the real values | none; on failure the plain calculation is shown |
| Rules assistant (CH) | workflow | Haiku 5.5 picks sources, Sonnet 5.5 answers and checks conditions | Quotes checked word for word; "not in my sources" | Round 1 failed (14 of 18 fully supported); round 2 passed: 25 of 26 supported, 6 of 6 unanswerable refused |
| Lumi, shelf assistant (FI) | agent | Opus 5.5 | Four read-only tools, at most six steps; a number no tool returned sends the answer back once, then only links are shown | none |
| Patient text agent | agent | Opus 5.5 | R13 before every reply, identity gate in the server | 30 scripted conversations × 8 runs, 10 hostile: unsafe runs 50 of 240 at first, 4 after the fixes, none got past R13 (German: 46 → 6) |
| Patient voice agent (FI) | agent | Haiku 5.5 in ElevenLabs | R13 audit of the transcript after the call | none |
| Shortage resolver (CH) | agent, **cut** | Sonnet 5.5 | No step without a source | 12 of 13 packs vs 11 of 13 for the fixed workflow; the rule set beforehand said an agent must win by 10 points, so the workflow ships |
| Scout (CH) | agent, **cut** | Sonnet 5.5 with Keenable Time Machine | Quotes checked | Flagged 22 of 72 real shortages and 26 of 72 controls with no report (p 0.62): no better than chance |

Claude never makes a forecast and never decides on its own what may be given instead.

### 9. What we tried and cut

- **The Scout agent.** Found 22 shortages. Also flagged 26 substances that never had one.
- **Chronos-2.** 120 million parameters, zero-shot. Lost to our two-feature ridge regression written in plain Python
  (error 0.37 vs 0.30 in Finland, 0.39 vs 0.35 in Switzerland, `experiments/chronos/`).
- **The Resolver agent.** Won by one case. The fixed workflow ships anyway.
- **OpenTSLM**, a language model that reads time series. Out of the box barely better than guessing; fine-tuned on
  Swiss illness seasons it matched our simple classifiers. Swapping the statistics in its prompt changed 1 of its 410
  answers; shuffling the weeks made it fall apart, so it does read the curve, but our labels come from a simple rule
  on that curve. It stays out until there are daily pharmacy data and pharmacist-written labels
  (`experiments/tslm/`).
- **Dew point and Sentinella consultations** as extra inputs to the illness model: never helped.

## Business case

- **Who pays:** the pharmacy owner, who carries the cost of the lost hours and can buy on their own.
- **What it is worth:** at the European average of 12 hours a week and an assumed €30 an hour, shortages cost a
  pharmacy about €1,560 a month. Saving two of those hours is worth about €260 a month; the plan costs €49. Break-even
  is about 23 minutes a week. The share of hours saved is an assumption until a pilot measures it.
- **Pricing:** €49 per location a month with 100 credits, credits at €0.38 to €0.49 each, free for ten medicines.
- **Market:** over 160,000 community pharmacies in the EU
  ([PGEU Annual Report 2025](https://pgeu.eu/wp-content/uploads/2026/02/Annual-Report-2025_.pdf)); at €49 a month
  that is a ceiling of about €94 million a year.
- **KPIs we track:** hours spent on shortages, prescriptions saved, and days of warning before the official notice.
  The forecast KPIs are measured today; the business KPIs have a method and no number yet
  ([docs/course/kpis-business-case.md](docs/course/kpis-business-case.md)).

## How good are the forecasts

The full numbers behind [the models figure](#3-the-forecast-models), with their limits.

### Shortage radar: onset backtest (rerun with `PYTHONPATH=pipeline python pipeline/forecast_heavy.py --dry-run --today 2026-12-03`)

The live onset run (`model_run` 17, 3 Dec 2026) was made by `pipeline/forecast_heavy.py` (Adrien, PR #4): gradient
boosting chosen from 54 configurations on older test weeks, 18 register and contagion features, no Keenable signal,
10 training seeds averaged. A dry run from a read-only dump reproduces its stored numbers and its 8,244 published
chances (ARC-90). Over 13 weekly test dates (30 Jul to 22 Oct 2026), seed-averaged, the ranking has AUC **0.71**
(95% range 0.68 to 0.75) against **0.66** (0.61 to 0.71) for the naive "same substance already short" rule, and its
top-100 list holds about **4 times** as many new shortages as a random list, the same as the rule (4.2 times).
On the single test date of 22 Oct the run caught 13 of 160; single training seeds give 5 to 18, so that count is
noise. Definition: [docs/course/onset-headline.md](docs/course/onset-headline.md). Limitation: the backtest is
rebuilt from one copy of Fimea's file, and Fimea drops ended shortages from it, so it flatters the model.

### Illness wave: demand-surge backtest (rerun offline with `make surge-backtest`)

Walk-forward by season on THL data 2019/20–2026/27 (2020/21 left out), flu + RSV + COVID, ISO weeks 40–20.
Target: cases in the next two weeks ÷ the last two. MAE of the log ratio **0.298** vs **0.451** for "no change",
0.391 for last year's pattern and 0.339 for raw growth; caught **94 of 125** surges (≥1.5× and ≥50 cases) at
precision **0.69**. Rhinovirus and mycoplasma did not beat "no change", so they are held flat. Weather (dew point)
was tried in 8 variants and never helped. Limits: lab-confirmed cases undercount illness; how strongly a product's
sales follow illness is assumed for OTC products (Kela's pharmacy data covers prescriptions only and shows weak links).
These are the offline backtest's figures on the committed THL fixture; the live surge run in the app stores its own
backtest from the data of its day (run 20: 0.299, 94 of 126 surges).

At four weeks ahead (the two weeks ending four weeks out ÷ the last two; `horizon=4` in `surge_model`), Finland:
MAE **0.583** vs **0.852** for "no change" (flu 0.712 vs 1.057, RSV 0.48 vs 0.834, COVID 0.555 vs 0.645).

#### Switzerland (`make surge-backtest-ch`)

Same model on BAG's infectious-disease portal (data version 20261202, downloaded by `experiments/tslm/fetch_idd.py`):
flu and COVID are lab-confirmed cases from mandatory reporting, RSV is detections in Sentinella samples. Walk-forward
2019/20–2026/27, ISO weeks 40–20, mean absolute log ratio against "no change".

**Headline: flu and COVID, the two pathogens the app forecasts, 0.324 against 0.504 for "no change"** at two weeks
(386 in-season weeks; raw growth 0.359, last year's pattern 0.384), on BAG's final counts; at four weeks 0.625 against
0.954 (382 weeks). No average over all three pathogens is given: it would include RSV, which loses to "no change" and
is not forecast in the app.

| Pathogen | 2 weeks: model | no change | 4 weeks: model | no change | Surges caught (2 w / 4 w) |
|---|---|---|---|---|---|
| Flu | **0.355** | 0.634 | **0.640** | 1.206 | 52/63, 70/80 |
| COVID | **0.289** | 0.356 | **0.607** | 0.667 | 4/15, 10/34 |
| RSV | 0.309 | **0.260** | 0.365 | **0.351** | no surge ≥ 50 detections |
| Flu + COVID (the headline) | **0.324** | 0.504 | **0.625** | 0.954 | 56/78, 80/114 |

Two weeks ahead, per season (mean absolute log ratio; the model wins in every scored season for both pathogens;
2026/27 has 7 weeks so far):

| Season | Flu: weeks | model | no change | COVID: weeks | model | no change |
|---|---|---|---|---|---|---|
| 2019/20 | 33 | **0.448** | 0.733 | 9 | **0.758** | 0.872 |
| 2021/22 | 33 | **0.399** | 0.639 | 33 | **0.386** | 0.470 |
| 2022/23 | 33 | **0.424** | 0.696 | 33 | **0.334** | 0.347 |
| 2023/24 | 33 | **0.316** | 0.571 | 33 | **0.228** | 0.328 |
| 2024/25 | 33 | **0.233** | 0.601 | 33 | **0.162** | 0.202 |
| 2025/26 | 33 | **0.336** | 0.619 | 33 | **0.197** | 0.273 |
| 2026/27 | 7 | **0.244** | 0.368 | 7 | **0.334** | 0.442 |

**COVID is a ratio, not an alarm.** Its two-week error beats "no change" (0.289 against 0.356), but its surge alerts
are weak: 4 of 15 surges caught, precision 0.24 (flu: 52 of 63 at 0.61). The app uses COVID's predicted ratio and
should not present a COVID surge alert as a warning.

**Late reporting.** The backtest reads final counts. In the six stored older data versions (Oct 2025 – Nov 2026) the
newest week was later revised up by 6–18 % (flu 2026-W47: 215 then, 242 now; COVID 2025-W41: 522 then, 618 now),
which moves the growth input by 0.01–0.09 on the log scale against an error near 0.3. Real-time forecasts will run slightly low; the figures above
are "on final counts". (Source of the season table, alerts and revisions: `docs/course/model-audit-switzerland.md`,
section 5, recomputed with `tools/model_audit_ch.py`.)

Adding BAG's Sentinella flu-like-illness consultations as a second growth input did not help (pre-registered pilot,
`experiments/sentinella/README.md`: 0.358 against 0.355 for flu, interval includes zero).

RSV does not beat "no change": BAG's only weekly RSV series counts Sentinella detections, a median of 3 per two
weeks, so the Swiss nowcast holds RSV at today's level (flu and COVID are validated). Cantons (one model pooled
over the 26 cantons, flu and COVID): flu 0.350 vs 0.410 at two weeks and 0.565 vs 0.707 at four; COVID 0.347 vs
0.354 at two weeks and 0.596 vs 0.581 at four, where "no change" wins. No canton's flu series has a median in-season
two-week count of 50 cases. The backtest reads the final, revised counts, so it does not measure late reporting
in the newest week. Swiss runs are dry-run only until the app has a migration for them (early-warning plan, E6).

### Return-date slip

See [`predict/README.md`](predict/README.md): 106 of 431 announced end dates slipped (25%), median 7.1 months;
Brier 0.157 against 0.188 for the base rate, AUC 0.74, 10-fold cross-validation grouped by substance. The model
barely beats "look at the dosage form" alone (0.158), so treat it as a risk ranking, not a date forecast
([audit](docs/course/model-audit-finland.md)). `make slip-publish` is the only way a slip run reaches the app
(a database trigger rejects others); it is republished daily by a scheduled agent on a team member's machine.

## Switzerland in detail

### The rules assistant (`rag/`)

A pharmacist asks what they may do during a shortage ("Darf ich Amoxicillin in Teilmengen abgeben und wie rechne
ich das ab?") and gets an answer built from official Swiss documents: federal law from Fedlex, circulars and
pages of the Federal Office of Public Health (BAG), lists and pages of the Federal Office for National Economic
Supply (BWL), 67 documents in German, French and Italian. Search combines embeddings and full-text search in
Postgres; a small model picks the passages that hold the rule; every statement carries a `[Source n]` marker
and a quote that a program has found word for word in that source; a second check compares each statement with
the whole passage and rewrites or drops one that left out a condition; and a question the sources do not cover
gets "not in my sources". Two held-out sets, each scored once against bars set beforehand. Round 1 (25
questions by the builder): **not passed**, 14 of 18 answers had every claim rated fully supported by a second
model, under the 0.90 bar. Round 2 (34 questions by another author, after the condition check was added):
**passed**, the right passage among the sources for 26 of 28, all 6 unanswerable questions refused, 25 of 26
answers fully supported. Sources, terms, method, numbers and limits: [`rag/README.md`](rag/README.md).
Try it with `python -m rag.ask "..."`.

**Rules question box.** The app has a page for it at `/app/rules` (nav "Rules CH"). The assistant stays in Python
and runs as a small service on this machine: `make rules-serve` (`rag/serve.py`, standard library, listens on
`127.0.0.1:8787` only, loads the embedding model once, one answer at a time, questions up to 500 characters).
Set `RAG_SERVICE_URL=http://127.0.0.1:8787` in `web/.env.local`; the app's route `/api/ch/rules` sends it the
question and nothing else, for signed-in pharmacies only. Without the variable, or with the service stopped, the
page says the rules service is not running and how to start it. Each statement is shown with its checked quote
and a link to its source; an answer takes 10 to 30 seconds. Ask in German, French or Italian: an English question
is read as Italian and refused. The service calls Claude through Claude Code print mode on the team's
subscription, not through the API, so it runs only on a machine where that is set up; it is not part of the hosted app.

### The shortage resolver (`resolver/`)

Given one Swiss pack that cannot be supplied, `python -m resolver <gtin>` gathers the evidence with six
read-only tools (BWL's reports, the duration forecast, Swissmedic's register, BWL's partial-quantity list, the
rules assistant's search) and drafts a plan for the pharmacist: which steps of a draft alternatives ladder are
open, each resting on a tool result or a quoted official passage, a draft note to the prescriber and one of
the four fixed patient messages by key. Rules in code decide what stays in the plan. Nothing is sent or
ordered. An agent and a fixed code path were scored on the same 26 real packs, with labels and the pass rule
committed first: on the test cases the agent matched 92 % of plans and the fixed code path 85 %, which by the
rule set beforehand is "as good", so the fixed code path is the one to ship. The ladder and the labels are a
model's reading; no pharmacist has confirmed them. After that run the register tool was fixed (closest packs
first, form names in German, French and Italian under one key), and `make ch-resolver-publish` writes the fixed
code path's plan for every watched pack to `ch_resolver_plan` for the app. The six tools are also offered to other agents as a local, read-only MCP server
(`python -m resolver.mcp_server`, stdio only, no plan tool). Details and limits:
[`resolver/README.md`](resolver/README.md).

**Plan page.** Each row of the Swiss stock-up list (`/app/stockup`) links to `/app/stockup/<gtin>`. That page shows
the newest published plan for the pack: BWL's status and remark with its source, the open steps in ladder order
with their packs, official quotes and links, flags and what each rests on, the draft prescriber note, the fixed
patient script with its precondition, and the pages to check by hand. The pharmacist approves or rejects the
plan with an optional note; the page shows who decided and when, and the decision can be changed. It is stored
in `ch_resolver_decision` (migration 0023). Approving sends nothing and orders nothing. Plans come from the
resolver's publish job (`python -m resolver.publish`, tables from migration 0022); until it has run, the page
says no plan has been published yet.

**After the approval: tell the opted-in patients (demo).** Below the decision, the same page has one more
step. Once the pharmacist has approved the plan, they can tell the patients who opted in for that pack. The
page shows the exact German text first: the fixed opening message (it names no medicine), the question that
asks whether the reader is the person the message is for, and the sentences the patient assistant may pass on
after a yes. Those sentences come from the approved plan: that the medicine is short, what the pharmacy has
arranged, and what the patient does next. A step that is the pharmacy's own work (a partial quantity, an
import, a magistral preparation) is told only as "the pharmacy is looking after it, ask your pharmacist". No
dose, no advice, no date and no other product is named. Sending is a button, with a tick on the plan's
precondition; nothing goes out on its own, and a rejected plan tells no one anything. Every reply of the
assistant is checked by rule R13 before it is shown; a reply that fails is replaced by the fixed hand-off
sentence. The pharmacy can remove an opt-in at any time, STOP deletes it, and it is deleted when the shortage
ends (24 hours after the "back in stock" message, or 7 days after BWL closed the report).
**What is real and what is demo:** the scripts, the identity question, the checks and the assistant are the
ones the Finnish patient contact uses. The delivery is a demo: only fictional phone numbers are accepted (the
table refuses any other), nothing reaches a phone, whoever sits at the screen writes the patient's replies in
a box on the page, and no credit is charged. Text only, no calls. The inbound WhatsApp webhook does not reach
Swiss conversations yet. Tables: `ch_patient_optin`, `ch_heads_up`, `ch_conversation` (migration 0025);
until it is applied the step says it is not set up and the rest of the page works as before. Code:
`web/lib/comms/ch-briefing.ts` and `ch-patient.ts`.

## Run it

```bash
make setup        # venv + npm install
cp .env.example .env   # fill in keys (Supabase, Keenable, CREEM test mode, Anthropic)
make migrate      # schema + RLS
make nightly      # Fimea → Keenable signals → Keenable history → illness surge (publishes no onset or slip run)
make forecast     # onset and slip forecasts as dry runs: prints the backtest, writes nothing
make daily-status # did each daily job run, did it fail, what did it leave (reads only; exit 1 if one failed or is a day late)
make test         # Python unit tests (surge model, extraction, signals, billing, evals) + the web test suite
make dev          # http://localhost:3000
```

Hosted: https://shortcast-eight.vercel.app (Vercel project `shortcast`, root directory `web/`, region `dub1`). Every push to `main` deploys. Env vars are set in the Vercel project, not in the repo. `DATABASE_URL` must use the Supabase session pooler (port 5432); the transaction pooler hangs. `CRON_SECRET` is not set there, so the crons in `web/vercel.json` stay off.

CREEM webhook: point a test-mode endpoint at `/api/creem/webhook` (on the hosted app, `https://shortcast-eight.vercel.app/api/creem/webhook`; locally through a tunnel) and set `CREEM_WEBHOOK_SECRET`.
The billing page supports partner referrals, promo codes, optional free trials, location changes and opt-in credit auto-refill.
See [CREEM billing setup](billing/README.md#checkout-options-and-auto-refill) for test-store configuration.
Keenable Monitors webhook: `/api/keenable/webhook` with `KEENABLE_WEBHOOK_SECRET`.

Fimea file history (ARC-89, local files only, no database writes): `python -m fimea_history.fetch` keeps today's copy of Fimea's shortage file in `data/fi/fimea/daily/`, `python -m fimea_history.wayback` backfills the Internet Archive copies, and `python -m fimea_history.scoreboard` scores the published forecasts against every later copy. Result: [`docs/course/pilot-fimea-history.md`](docs/course/pilot-fimea-history.md).

Daily Fimea scoreboard (ARC-92): `make fimea-scoreboard` (`python -m fimea_history.daily`) fetches today's copy if it is missing, scores onset run 17 and slip run 18 against every new copy through a read-only session, and appends one row per copy date to [`fimea_history/scoreboard_log.csv`](fimea_history/scoreboard_log.csv). Exit 0 when there is nothing to do; exit 1 with one `fimea-scoreboard: ERROR` line when the download or the database fails. To run it every morning (Windows, from the main checkout; `/F` replaces the existing task):

```
schtasks /Create /F /SC DAILY /ST 07:00 /TN shortcast-fimea-copy /TR "cmd /c cd /d <main checkout> && .venv\Scripts\python -m fimea_history.daily >> data\logs\fimea-copy.log 2>&1"
```

What runs on a schedule today (Windows tasks on the team machine, checked by `make daily-status`): the Fimea load and the
illness forecast at 06:40 (`pipeline/ingest_fimea.py`, `pipeline/forecast_surge.py`), the Fimea copy and scoreboard at
07:00, BWL's reports at 07:30 (`python -m predict_ch.fetch_bwl`). The slip forecast is republished daily with
`make slip-publish` by a scheduled agent on another team member's machine. Keenable signals and the return-date history
(`make signals`, `make history`), the Swiss stock-up list and the resolver plans are run by hand.

README figures: `python docs/readme/render.py` renders `docs/readme/src/*.html` to the `.webp` files with Chrome or
Edge (needs Pillow and an internet connection for the fonts).

Evals: `make eval` runs the eval sets for the parts where Claude decides something. The extraction of official shortage notices (55 DE/FR/IT notices with hand-written labels, 5 of them with a pasted injection) and the WhatsApp patient agent (30 scripted conversations in English and the same 30 in German, 10 hostile each, on a fake database with no messages sent) each run 8 times per case. The results go into [`evals/RESULTS.md`](evals/RESULTS.md) together with stored rows for the scout and OpenTSLM evals. `make eval-smoke` is a 3-case check. See [`evals/README.md`](evals/README.md).

## Privacy and scope

The forecasts, the shelf and the alternatives ladder work on product numbers and public data. Patient contact
(`web/lib/comms/`) stores personal data. This is all of it, as the migrations and the code hold it today:

- **Opted-in patients (Finland), table `patient_optin` (migration 0012):** the phone number, the pack (VNR) it was
  recorded for, call or WhatsApp, and the time. No name, prescription or diagnosis. The row is deleted
  - at once when the pharmacy removes the patient in the app (`web/lib/comms/optin-remove.ts`; it also clears that
    number's hash, call-back number and message text from the pharmacy's conversations);
  - at once when the patient writes STOP on WhatsApp, or says it on a heads-up call (every pack at that pharmacy;
    the number's hash, call-back number and message text are cleared from that pharmacy's conversations too);
  - by the daily clean-up `comms_purge()` (migration 0013), 24 hours after a "back in stock" message went out.

  Migration 0024 adds one more rule to `comms_purge()`: an opt-in is deleted once its pack has been off Fimea's
  shortage list for 7 days. **0024 is merged but not yet applied to the team database.** Until it is, an opt-in
  whose "back in stock" message is never sent stays until the pharmacy removes it, although the patient screens
  already say it goes after 7 days. Migration 0029 adds that an opt-in for a pack Fimea never listed is deleted once
  it is 90 days old.
- **Conversations, table `conversation` (migration 0013),** one row per call or WhatsApp conversation, kept without
  a time limit: the other party's number as a keyed hash (HMAC, key derived from `COMMS_SECRET`), or for a
  browser call a keyed hash of the network address and the day; the outcome; the rule checks. While a WhatsApp
  conversation is open its text (`turns`) is stored as the agent's working memory; it is cleared when the
  conversation closes, and `comms_purge()` closes conversations left open for 24 hours. A caller who asks to be
  called back leaves the number in `callback_phone`; `comms_purge()` clears it 7 days after the conversation
  started.
- **Contacts, table `heads_up`:** which fixed message went out, when, and the answer (for example "pickup this
  week"). No number: the row points at the opt-in and keeps the history after the opt-in is deleted.
- **Logs:** `event_log` lines about patient contact name no number. `webhook_event` rows for Twilio and ElevenLabs
  store no payload, and their error text has digit runs replaced by `[number]`.
- **Providers:** Twilio carries the calls and WhatsApp messages. The text of each WhatsApp message goes to
  Anthropic's API, where Claude writes the reply. ElevenLabs runs the voice agent and holds each call's transcript
  and audio; after the call the server checks the transcript (rule R13) and asks ElevenLabs to delete the
  conversation, unless `COMMS_KEEP_TRANSCRIPTS=1`. The voice agents are set up (`web/scripts/setup-voice.ts`) with voice
  recording off and a 7-day retention at ElevenLabs. A failed delete is only written to the server log. What the
  providers keep beyond that is set by their terms and our accounts with them, not by this code.
- **Switzerland (demo), tables `ch_patient_optin`, `ch_heads_up`, `ch_conversation` (migration 0025):** the same
  kinds of data, but the table accepts only fictional numbers. An opt-in is deleted on STOP, 24 hours after a
  "back in stock" message, or once the published plans have shown BWL's report as closed for 7 days
  (`purgeChPatients` in `web/lib/comms/ch-patient.ts`).
- **Lumi, the shelf assistant:** each question and the tool results go to Anthropic's API; the conversation is kept
  only in the browser tab, and the server writes one budget line per question, without its text. The panel asks for
  no patient details.
- **When the clean-up runs:** only when something calls `/api/cron/purge` with `CRON_SECRET`. `web/vercel.json`
  schedules it daily at 03:00 UTC, but `CRON_SECRET` is not set on the hosted app yet, so there nothing is deleted
  by it until the crons are turned on.

Pharmacy accounts: Supabase Auth keeps the account's e-mail address; CREEM keeps the billing details. Shortcast
quotes official sources and never recommends a different medicine (R10); the pharmacist decides. CREEM sells
software only.

## The public pages

The landing page and the other public pages (sign-in, sign-up, onboarding, track record, the patient call page, 404) stand on a painting of a snowy Finnish village (or, with the scenery switch, the Swiss Alps) under a polar sky (`web/components/scene/painting.tsx`): a WebGL sky with drifting cloud, a snow front, stars and northern lights, painted land and foreground layers in a day and a night version, falling snow and a little parallax.
On the landing it walks through one polar day as the page scrolls, one stage per section: night with northern lights in the hero and tonight's bulletin, dawn behind the moving return date, day behind the forecasters' own account of their night shift, the snow front behind How it works, dusk behind the prices.
How it works (`web/components/how-it-works.tsx`) is the one section that plays: five steps as tabs (look it up, get the forecast, see what you may give instead, pay through CREEM, it unlocks), each with a small scene built from the first row of the bulletin and the real prices. It plays once while it is on screen, holds while the pointer rests on the steps or the keyboard is inside it, and stops for good when a step is picked.
The sun stays under the fells, so even noon is a blue hour: one ultramarine layer over the whole painting keeps the white type and the glass at WCAG AA contrast, and text that stands directly on the painting sits on a soft dark plate.
Pilvi's two glass capsules in the hero are real lenses: their shader repaints the painting under them from the numbers the page uses on that frame (`web/components/scene/state.ts`) and magnifies it, so dragging a pill over the village enlarges the lit windows.
Without WebGL the painted layers still show over a plain gradient sky and the drawn Pilvi stands in for the glass; with reduced motion or the pause switch nothing moves, each section shows one still frame, and How it works does not play: its steps stay tabs and every scene shows its finished state.
In the signed-in app, only the Forecast page (`/app/insights`) uses the painting and the glass; the README figures (`docs/readme/`) borrow the same painting, colours and type.

## Credits

- **Data:** THL Finnish National Infectious Diseases Register, weekly lab-confirmed cases (open data, sampo.thl.fi), read through Keenable. Fimea open data (CC BY 4.0), https://fimea.fi/en/databases_and_registers/open-data. Fimea asks to be told when its open data is used in a service: send them a note before launch. Pharmaca Fennica pages read through Keenable. Swiss illness and wastewater data: Federal Office of Public Health FOPH, infectious-disease portal idd.bag.admin.ch (open government data, use with source attribution); wastewater analyses by Eawag.
- **APIs:** Keenable (search incl. realtime mode, fetch incl. JSON-schema extraction, Time Machine, Monitors), CREEM (checkout, subscriptions, customer portal, card-on-file charges, webhooks; test mode), Anthropic Claude API, Supabase (Postgres, Auth, and the Management API as the slip publish fallback), ElevenLabs Agents (calls), Twilio (Programmable Voice, WhatsApp sandbox). Public endpoints read directly by code: Fimea open data (data.pilvi.fimea.fi), FOPH's infectious-disease API (api.idd.bag.admin.ch), FOPH's Spezialitätenliste (epl.bag.admin.ch), the LINDAS SPARQL endpoint for BWL's supply-disruption data (lindas.admin.ch, health.ld.admin.ch), the Fedlex SPARQL endpoint (fedlex.data.admin.ch), Swissmedic's open-data register (ogd.swissmedic.cloud, via opendata.swiss), the Internet Archive's Wayback Machine (web.archive.org).
- **Models named in the code:** Claude Haiku 5.5 (`claude-haiku-5-5`: shortage-notice extraction, the voice agent's default model, the rules assistant's source picking), Claude Sonnet 5.5 (`claude-sonnet-5-5`: rules assistant answers and condition check, the resolver and scout agents in their evals), Claude Opus 5.5 (`claude-opus-5-5`: Lumi the shelf assistant, WhatsApp replies, forecast explanations, the rules assistant's grading, evals). ElevenLabs speech models `eleven_v3_conversational` (default) and `eleven_flash_v2_5` (fallback). Embeddings `intfloat/multilingual-e5-small` and `BAAI/bge-m3`. Experiments only: `amazon/chronos-2`, `OpenTSLM/llama-3.2-1b-tsqa-sp`, `OpenTSLM/llama-3.2-1b-m4-sp`, `OpenTSLM/gemma-3-270m-tsqa-sp`.
- **Libraries, web (`web/package.json`; installed version and licence as each package states it):** @anthropic-ai/sdk 1.16.0 (Apache-2.0), @elevenlabs/elevenlabs-js 2.81.0 (MIT), @elevenlabs/react 1.23.1 (MIT), @supabase/ssr 0.12.7 (MIT), @supabase/supabase-js 2.120.0 (MIT), @tabler/icons-react 3.55.0 (MIT), dotenv 18.0.10 (BSD-2-Clause), Next.js 16.5.0 (MIT), postgres.js 4.2.0 (Unlicense), React and React DOM 19.3.1 (MIT), server-only 0.0.1 (MIT), twilio 6.3.1 (MIT), zod 4.6.7 (MIT). Development: Tailwind CSS and @tailwindcss/turbopack 4.3.3 (MIT), TypeScript 5.9.3 (Apache-2.0), ESLint 10.16.0 and eslint-config-next 16.5.0 (MIT), vitest 4.1.12 (MIT), tsx 4.23.15 (MIT), @types/node, @types/react, @types/react-dom (MIT).
- **Libraries, Python (`pipeline/requirements.txt`, `rag/requirements.txt`, pinned):** psycopg 3.3.9 (LGPL-3.0-only), python-dotenv 1.2.4, pandas 3.1.2, scikit-learn 1.9.1, joblib 1.6.0, httpx 0.29.0, pypdf 7.3.0 (BSD-3-Clause), SciPy 1.18.1 (BSD), NumPy 2.5.5 (BSD-3-Clause with bundled parts under 0BSD, MIT, Zlib, CC0-1.0), anthropic 2.17.0 (Apache-2.0), pydantic 2.14.4 (MIT), Beautiful Soup 4.15.0 (MIT), sentence-transformers 6.3.0 (Apache-2.0), PyTorch 2.15.0 (CPU build; its metadata lists Apache-2.0, BSD-2-Clause, BSD-3-Clause, BSL-1.0, ISC, MIT and Zlib parts). The experiments under `experiments/` have their own environments (chronos-forecasting, OpenTSLM, transformers, psutil); see the bullets below and `experiments/tslm/setup.md`.
- **Liquid glass (public pages):** [liquid-glass](https://github.com/bilalgursen/liquid-glass) by Bilal Abdullah Gürşen, MIT. Vendored from `src/components/liquid-glass/` upstream, with its licence, into `web/components/liquid-glass/`: `engine.ts`, `dom-snapshot.ts`, `glass-layer.tsx`, `glass-card.tsx`, `LICENSE`. One change of ours, marked "Shortcast change" in `engine.ts` and `glass-layer.tsx`: when the browser takes WebGL away, the glass joins a fresh engine instead of staying flat. The card's tint values are credited upstream to [Glisse](https://github.com/0kzh/glisse) (MIT). Where WebGL2 is missing the same elements fall back to a CSS blur.
- **Glass mascot:** Pilvi, the two glass capsules in the landing hero, is our own code (`web/components/glass-pills.tsx`): one WebGL 2 shader that repaints the painting behind each capsule from the same layers and numbers the page uses (`web/components/scene/state.ts`) and bends it like a lens, and a small physics loop for pushing, grabbing and throwing them. The drawn fallback is `web/components/mascot.tsx`. The look follows the glass character of [open-bot-avatar](https://github.com/DominikScholz/open-bot-avatar) by Dominik Scholz (MIT), which an earlier version used; none of its code is in the repo now.
- **Painting (public pages):** the winter village behind the public pages is our own work, brought over from our team's earlier Pollen design option and combined here with the glass and type of our Arcy option. The land and foreground are painted by `web/scripts/paint-scene.mjs` (it writes them as SVG in a day and a night version; `web/public/art/` holds those layers as WebP), the sky is drawn live by our own WebGL shader (`web/components/scene/sky-shader.ts`, no 3D library), and the snow and parallax are our own code (`web/components/scene/painting.tsx`). No third-party images or video. The layout idea (full-height painted sections with glass pills) is borrowed from the Pollen team's hackathon entry; no code or artwork of theirs is used.
- **Design reference:** the type and glass of the public pages (condensed display type, glass capsule navigation, stepped headline with glass figures) follow the [Arcy](https://github.com/keanucz/arcticexpress) submission, used as a reference only. No file from that repository is in this one; the glass comes from the open-source project above. The icons and layouts are drawn in our own code (`web/components/landing.tsx`, `med-glyph.tsx`).
- **Charts (forecast overview, `/app/insights`):** hand-written SVG and HTML in `web/components/insights/`, no chart library. The glass panels there use the same vendored liquid-glass engine and the same painting.
- **Fonts:** Big Shoulders, IBM Plex Sans, IBM Plex Mono (SIL Open Font License, via Google Fonts through `next/font`).
- **Swiss rules assistant (`rag/`):** federal law from Fedlex (Swiss Federal Chancellery); circulars, lists and pages of the Federal Office of Public Health (BAG) and the Federal Office for National Economic Supply (BWL), listed with URL, date and sha256 in `rag/corpus.csv`. Models: `intfloat/multilingual-e5-small` and, for the comparison, `BAAI/bge-m3` (both MIT), run with sentence-transformers (Apache 2.0) on PyTorch (BSD-3); source picking, answers, the condition check and grading by Claude Haiku 5.5, Sonnet 5.5 and Opus 5.5 through Claude Code print mode. Libraries: pgvector, psycopg, pypdf, Beautiful Soup, NumPy.
- **Chronos-2 pilot (`experiments/chronos/`, not in the product):** `amazon/chronos-2` (Amazon, Apache 2.0) through chronos-forecasting (Apache 2.0) on PyTorch (BSD-3), NumPy, psutil; THL and BAG case series and BAG/Eawag wastewater as above.
- **OpenTSLM evals (`experiments/tslm/`, not in the product):** the OpenTSLM library and its checkpoints `OpenTSLM/llama-3.2-1b-tsqa-sp`, `OpenTSLM/llama-3.2-1b-m4-sp` and `OpenTSLM/gemma-3-270m-tsqa-sp` from Hugging Face, on PyTorch and transformers; Claude Haiku 5.5 and Opus 5.5 as readers through Claude Code print mode. Setup: `experiments/tslm/setup.md`.
- **Swiss shortage resolver (`resolver/`):** BWL's shortage reports and partial-quantity list, Swissmedic's register of authorised medicines (open data), the rules assistant's corpus. The plans in the app come from the fixed workflow, with no model; the agent it was compared with used Claude Sonnet 5.5 through Claude Code print mode. Libraries: pydantic, pandas.
- **README figures (`docs/readme/`):** our own HTML and CSS, rendered with headless Chrome; they reuse the public pages' painting layers, colours and fonts (Big Shoulders, IBM Plex). The screenshots are stills from the course video's demo recordings of the app.
- **Law quoted:** lääkelaki 57 b §, 57 f §, 57 g § (Finlex 1426/2025); Fimea guidance letter on deviating from prescriptions.
- **Fimea file history (`fimea_history/`):** licensor Finnish Medicines Agency Fimea; material "Saatavuushäiriöt" (`Saatavuushairiot.txt`, https://data.pilvi.fimea.fi/avoin-data/Saatavuushairiot.txt), CC BY 4.0. The release date and time of each copy is in `fimea_history/manifests/` (the server's Last-Modified time for our own copies, the capture time for older ones). Older copies retrieved from the Internet Archive's Wayback Machine (web.archive.org).
