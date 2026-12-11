# Shortcast course video: plan and shooting script

> **10 Dec 2026, evening: the video now follows the team's plan, [`docs/course/video-plan.md`](../docs/course/video-plan.md).** The lines, the timeline and the clips to film are there and in [`README.md`](README.md). This file is the earlier script. Its table of numbers with sources and its "what we must not say" list still apply.

ETH Zürich, Building Agentic AI Systems for Industry Transformation. **Upload to Polybox by 11 Dec 2026, end of day.** Linear: ARC-163.

- **Length:** at most 5:00. The script is timed at about 4:41 in the slow computer voice, which leaves room for slower speech.
- **Format:** 1920×1080, 30 fps. Motion design made with Remotion in this folder, in the landing page's look: the night painting, glass cards, Big Shoulders titles.
- **Only two things are filmed:** the talking-head clips below, and the demo screen recordings. Everything else is in the Remotion video already. Until a clip arrives, its place shows a placeholder with a computer voice reading the lines.
- **The course rule we follow:** "Good business case > good tech." The problem and the business case get more time than the architecture, and as much as the architecture and the demo together.
- **Finland is the story, Switzerland is the port** (revision of 10 Dec). We built Shortcast at a hackathon in Finland, the live forecast and every measured result are Finnish, and Finland is the first market. Switzerland appears as "the same tool, adapted in a few days": demo steps 3 to 5.

## Timeline

| # | Part | Who | About | Starts | What it covers (course criterion) |
|---|---|---|---|---|---|
| 0 | Title | motion only | 0:06 | 0:00 | Shortcast, the course, the team |
| 1 | The problem | **Yanik** | 0:37 | 0:06 | Industry problem with evidence; where we started |
| 2 | The business case | **Yannik** | 1:12 | 0:43 | Customer, the three KPIs with targets and dates, value against price, first market and ceiling, payment |
| 3 | How it works | **Adrien** | 0:40 | 1:55 | The agents, their tools, the models we trained, the MCP server |
| 4 | Demo | **Benni** | 0:56 | 2:35 | Proof of concept, end to end: Finland, then the Swiss port |
| 5 | Results on the KPIs | **Adrien** | 0:45 | 3:31 | What is measured today, what the pilot measures, what we tested and left out |
| 6 | Close | **Yanik** | 0:19 | 4:16 | What it is, what's next |
| 7 | End card | motion only | 0:06 | 4:35 | Team with full names, sources |

Everyone appears on camera, as the course requires. Nobody introduces themselves: a name label with the full name and the part sits on every clip and stays when the real clips go in. If a clip runs long, the demo gets shorter. The render warns above 4:55.

---

## 1. The problem: Yanik (about 37 s)

**Lines** (read as written; the words in [brackets] are what the screen shows meanwhile):

> [Face, full frame] It's Monday morning in a pharmacy. A regular patient comes in for her medicine, and it isn't there.
>
> [**12 h a week** per pharmacy, Europe; then **17 h**, Germany] Europe's pharmacies now spend an estimated twelve hours a week on shortages. German owners report seventeen.
>
> [Three bars: calling doctors 72%, checking wholesalers 69%, talking to patients 67%] The time goes to calling doctors, checking wholesalers and talking to patients.
>
> [Finland card: "Where Shortcast started: NS27 Arctic Express hackathon, Espoo, 3 Dec 2026", then **700+** products short. Small, beside it: "Second country, ported: Switzerland, about 720 active shortage reports"] We built Shortcast in Finland, at the Arctic Express hackathon. There, over seven hundred medicines are short.
>
> [The moving return date of Ketipinor depot 50 mg: announced 29 Jun 2026, now 19 Apr 2027] And the return date is a guess: one in four announced dates moved later, by a median of seven months.
>
> [Face; PGEU quote card: "from reactive management of shortages to predictive prevention"] So pharmacies can only react. Shortcast lets them act first.

## 2. The business case: Yannik (about 1:12)

> [Face] Our customer is the pharmacy owner: they carry the cost of shortages and can buy on their own.
>
> [Stakeholder map: owner in the middle; pharmacists, patients, doctors, regulators, wholesalers around] Around them: pharmacists, patients, doctors and regulators.
>
> [Title "Three KPIs", three empty slots] We track the value with three KPIs, each with a target.
>
> [KPI 1, **Hours on shortages** per week, arrow down. 12 h × €30 ≈ €1,560 a month. **Target: 2 h a week less per pharmacy, after 3 months of pilot** ≈ €260 a month. Price €49. On screen only: it pays for itself at 23 minutes saved a week. Caption: measured with a weekly time log, the question PGEU and ABDA ask] First, hours on shortages. Twelve a week at thirty euros an hour is over fifteen hundred euros a month. Our target: two hours less a week after three months of pilot, worth about two hundred and sixty euros. We charge forty-nine.
>
> [KPI 2, **Prescriptions saved**, arrow up. A pack bought ahead or set aside on our advice → dispensed. **Target: traced packs per pharmacy per month, set after pilot month 1.** Caption: measured from the pharmacy's dispensing data] Second, prescriptions saved: packs bought ahead on our advice and then dispensed. The target is set after the first pilot month.
>
> [KPI 3, **Days of warning**, arrow up. A timeline from "on our High list" to "official notice", the gap marked "days of warning". **Target: the median of that gap. First reading: March 2027, after 3 months of the nightly log.** No number of days anywhere] Third, days of warning before the official notice, the lever behind both. First reading in March.
>
> [Market. First market, Finland: 800+ pharmacy outlets, the product runs on live data, about €0.47M a year. Ported: Switzerland. Ceiling, EU: 160,000+ pharmacies × €49 ≈ €94M a year] We start in Finland, with over eight hundred pharmacy outlets and a product running on live data. Switzerland is already ported. The EU's hundred and sixty thousand pharmacies are the ceiling: ninety-four million euros a year.
>
> [Payment tile: checkout → signed webhook → credits and plan → unlocked; "No usable answer, no charge"; "CREEM, test mode". Small, beside it: one credit under €0.50, model cost under 2 cents per patient conversation] And payment is built in: checkout, credits and refunds, tested end to end.

**The targets are proposed, to confirm in the pilot.** On screen each is labelled "Target", never shown as a result. The €30 an hour is labelled as an assumption. Under the three KPIs, a small tag: "Guardrail: safe and sourced" (Adrien reports on it in part 5).

| KPI | What is measured | Target (proposed) | By when |
|---|---|---|---|
| Hours on shortages | Hours a week per pharmacy, from a weekly time log | 2 hours a week less than the pharmacy's own baseline | After 3 months of pilot |
| Prescriptions saved | Packs bought ahead or set aside on our advice and then dispensed, per pharmacy per month, from dispensing data | Set after month 1, once the baseline is counted. **TODO (team): a number, if we want one. None is invented here.** | Baseline in pilot month 1 |
| Days of warning | Median days between a pack entering our High list and Fimea's notice | The first reading itself; no number of days is claimed | March 2027, after 3 months of the nightly log |

**Why these KPIs** (9–10 Dec rethink). Hours carry the money and have the best outside evidence (PGEU, ABDA). Prescriptions saved counts only packs we can trace to our advice: in Finland 98% of patients already get their prescription or a substitute on the same visit (Iltalehti, Jan 2026), at the cost of those hours, so "patients we'd otherwise lose" would overclaim. Days of warning is the lever behind both and the one KPI we can measure from day one. Dropped: cases closed without a call (a proxy for hours), plans approved (an adoption metric), cost per case (our margin, shown as unit economics).

## 3. How it works: Adrien (about 40 s)

The screen shows five small workflow graphs, drawn like `docs/shortcast-agent-workflows-2026-12-09.pdf`: nodes on a wire from left to right, and under each agent its model, memory and tools on dashed wires.

> [Graph 1, "Every night": Fimea's file → database. Keenable Search → extraction (Haiku 5.5) → quote check in code (R1, R2, R9) → web signal] Every night, Shortcast reads Fimea's shortage list, and a language model reads the web through Keenable. Code checks every quote against its source.
>
> [Graph 2, "Three models we trained": shortage within 6 weeks (gradient boosting, 18 features); return date slips (logistic regression, trained on 431 return dates read from the web through Keenable); illness wave (ridge regression, refit every day). A wire back: each new Fimea file scores the forecast. A dashed wire from the web signals: "tested as features, no gain, left out of the live model; shown beside the forecast with their source"] Three small models we trained ourselves forecast which packs run short, which return dates slip, and the illness wave. Each new Fimea file scores the forecast.
>
> [Graph 3, "The plan": short pack → fixed workflow (ships) → rules.apply, every legal step in code → plan → pharmacist approves. The resolver agent (Sonnet 5.5) beside it, "tested, not shipped". Six tools on dashed wires, with a small tag "MCP server, local, read-only"] For a short pack, code builds the plan and rules check every step. The Swiss plan's six tools also run as an MCP server, so other agents can use them.
>
> [Graph 4, "After approval": WhatsApp → identity and STOP → patient agent (Opus 5.5, up to 5 steps; memory; six tools) → reply guard → send, or hand off to the pharmacist. A second node: voice agent, Haiku 5.5 in ElevenLabs, transcript audited after the call] After the pharmacist approves, a patient agent answers on WhatsApp with six narrow tools and a guard on every reply.
>
> [Graph 5, small, "Rules assistant": question → search in 67 documents → picker (Haiku 5.5) → answer (Sonnet 5.5) → quote check in code → review (Sonnet 5.5) → answer with sources, or a refusal] A rules assistant answers legal questions with sources, or says it doesn't know.

The line "Models predict, rules decide, pharmacists approve" sits under the graphs here and is spoken in the close.

## 4. Demo: Benni (about 56 s)

**Benni on camera (about 5 s):**

> Let's open Shortcast the way a Finnish pharmacist does, first thing in the morning.

**Screen recordings with Benni's voice.** An outline, not a script: say in your own words what the screen shows. Record each beat as its own file, voice included. Steps 1 and 2 are the Finnish product. Steps 3 to 5 are the same tool, adapted to Switzerland in a few days.

| Step | File | About | Show | Say, roughly |
|---|---|---|---|---|
| 1 | `demo-1-today.mp4` | 7 s | Finnish app, Today: the packs on this shelf that need attention, by risk | What the night shift found for this pharmacy |
| 2 | `demo-2-pack.mp4` | 14 s | One pack at risk: the chance of a shortage within six weeks, the reasons, the announced return date next to "we expect", the sources. Then "What can I give instead?": the ladder, each step with its rule badges and source. Let the credit count be seen | The forecast and why; the plan of what may be given, checked by rules; it costs one credit |
| 3 | `demo-3-plan.mp4` | 11 s | Switzerland in German: Stock-up, then the plan for Azithromycin Spirig HC (GTIN 7680676540036): BWL's quote, the steps, the note for the prescriber. Click "Approve plan" | The same tool, adapted to Switzerland in a few days; the pharmacist approves the whole plan |
| 4 | `demo-4-patient.mp4` | 10 s | Same page, patients: add the demo patient, send (demo mode, nothing reaches a phone), type the patient's reply "Ja", show the agent's answer | The patient hears it before the shelf is empty; every reply passes the guard first |
| 5 | `demo-5-rules.mp4` | 8 s | Rules CH: ask one German question, for example "Was gilt für die Abgabe von Teilmengen bei einem Versorgungsengpass?", show the answer with its sources | Answers from official documents only, with sources |

**Before recording:**
- Record from the team server on :3100, which has the keys, or from a production build (`next build` and `next start`); the dev server shows a "1 Issue" badge. Run one heavy process at a time (ARC-115).
- The Swiss plans must be fresh, or the pages show an "Old data" notice. Refreshing them writes to the team database, so it needs Yanik's OK (steps in `docs/demo-switzerland.md`, ARC-128). Then approve the Azithromycin plan with the account you record with.
- Start the rules assistant (`make rules-serve`, `RAG_SERVICE_URL` set) and rehearse the question once. It allows 30 questions a day.
- The demo pharmacy needs credits for the ladder in step 2.
- Browser at 1920×1080, zoom 110–125%, no bookmarks bar, notifications off. OBS or the Windows screen recorder at 30 fps, microphone on.

**Keep out of the recording** (known issues from the 9 Dec review):
- The Actiq and Monuril plans (ARC-148).
- Finnish packs whose shortage Fimea has announced but that hasn't started yet: their page wrongly says "No shortage reported" (ARC-146).
- The patient briefing of older Finnish plans (ARC-147), and any patient reply in Finnish (ARC-145).
- Real phone numbers, and a live CREEM payment.

## 5. Results on the KPIs: Adrien (about 45 s)

> [Face] Does it work?
>
> [KPI **Days of warning**: 16 of 43 new shortages were on our High list before Fimea announced them; the High list holds 1 pack in 10, so chance gives about 4. Smaller, below: in the backtest the forecast ranks packs better than the rule of thumb, AUC 0.71 against 0.66 over 13 weekly tests. And the nightly log: "Every Fimea file since the forecast of 2 Dec. First reading of the days of warning: March 2027"] Early warning: in the forecast's first live week, Fimea announced forty-three new shortages. Sixteen were already on our High list, which holds one pack in ten. By chance, about four would be.
>
> [**Guardrail, safe and sourced**: plan steps without a source 0; conversations with an unsafe reply 50 → 4 of 240 in English, 46 → 6 in German, right tool 100%; rules assistant on 34 unseen questions: 93% answered, 96% supported by the source, 6 of 6 refused] The guardrail holds: every plan step has a source, conversations with an unsafe reply fell from one in five to under three percent, and the rules assistant refused every question outside its sources.
>
> [Plan tile: agent 92% against fixed workflow 85%, inside our 10-point margin, so the workflow ships: no model cost, 20 ms. Then "Tested and left out": OpenTSLM (fine-tuned, no better than logistic regression or boosted trees), Chronos-2, the early-warning scout, web signals as forecast features] Where an agent didn't beat plain code, plain code ships. And OpenTSLM, a time-series language model, didn't beat simple models on our data, so we left it out.
>
> [Two columns. "Measured today": early warning, safe and sourced. "Measured in the pilot": **Hours on shortages**, target 2 h a week less after 3 months; **Prescriptions saved**, target set after month 1. Under them: "against each pharmacy's own baseline"] The technical KPIs are measured today. Hours and prescriptions saved get measured in the pilot, against each pharmacy's own baseline.

Newer row, not used: Fimea's file of 9 Dec, a full week after the forecast, gives 25 of 54 on the High list (about 5 by chance). Switching means changing the second line and the tile.

## 6. Close: Yanik (about 19 s)

> [Face; then the block of ice from the landing page] So that's Shortcast: a forecast, a checked plan and a message to the patient, before the shelf is empty. Next: a pilot with Finnish pharmacies, with Switzerland already prototyped as the second country. Models predict, rules decide, pharmacists approve. Thanks for watching.

---

## Filming the clips

| File | Who | Lines |
|---|---|---|
| `yanik-problem.mp4` | Yanik Almer | Part 1 |
| `yanik-close.mp4` | Yanik Almer | Part 6 |
| `yannik-business.mp4` | Yannik Holenstein | Part 2 |
| `adrien-how.mp4` | Adrien Zaradez | Part 3 |
| `adrien-results.mp4` | Adrien Zaradez | Part 5 |
| `benni-intro.mp4` | Benjamin Stieger | Part 4, the one line |
| `demo-1-today.mp4` … `demo-5-rules.mp4` | Benjamin Stieger | Screen recordings with voice, part 4 |

- **Camera:** landscape, 1080p or 4K, 25 or 30 fps. Phone on a tripod or a stack of books at eye level, about 1 m away. Frame from mid-chest up with space around you; the video crops.
- **Light:** face a window or a lamp. No window behind you.
- **Sound:** a quiet room, no music or fan. Earbuds with a microphone beat the phone across the room. Two seconds of silence at the start and end.
- **Delivery:** look into the lens and read from a teleprompter app close to it. Speak a bit slower than feels natural. One clean take per file; if you slip, start the sentence again and tell Yanik which take to use.
- **Looks:** plain clothes without fine stripes; a calm, dark or neutral background suits the night palette.
- **Deliver:** to Yanik, by **11 Dec at 12:00** so there's time to place them and render. Files go into `video/public/clips/`.
- Don't introduce yourself; the name label does it. Check its spelling in the first render.

## Numbers on screen and their sources

| Number or claim | Source |
|---|---|
| 12 h a week per pharmacy (Europe, an estimate per national association) | PGEU Medicine Shortages Report 2025, survey 15 Jan–15 Feb 2026 |
| 17 h a week (Germany, 500 owners) | ABDA, Apothekenklima-Index, 30 Sep 2026 |
| Doctors 72%, wholesalers 69%, patients 67% (share of German owners naming the task) | ABDA ZDF 2026 (Apothekenklima-Index 2025) |
| Built at the NS27 Arctic Express hackathon, Espoo, 3 Dec 2026 | `docs/hackathon/event.md`; first commit 55483eb, 3 Dec 09:44 |
| Finland: over 700 products short, about 7% of medicines sold | Ilta-Sanomat, 17 Oct 2026 |
| Switzerland: about 720 active shortage reports | drugshortage.ch, public count as of 6 Dec 2026 (we only cite the number; we never read their data) |
| One in four announced return dates moved later (106 of 431), median about 7 months | Our measurement: Pharmaca Fennica pages through Keenable, May vs Dec 2026 (`docs/course/model-audit-finland.md`) |
| Ketipinor depot 50 mg: 29 Jun 2026 → 19 Apr 2027 | Keenable's stored May copy vs the live page (`research/shortcast-concept.md`) |
| "Move from reactive management of shortages to predictive prevention" | PGEU press release, March 2026 |
| €49 per location per month, €19 for 50 credits | Our price list (`billing/catalog.py`, landing page) |
| €30 an hour | **Assumption**, to be measured in the pilot |
| Break-even at 23 minutes saved a week | Our arithmetic: €49 ÷ €30 an hour = 1.63 hours a month |
| Targets: 2 h a week less after 3 months of pilot; prescriptions saved set after month 1; days of warning first read in March 2027 | **Proposed**, to confirm in the pilot. The nightly log's first file is 3 Dec 2026 (`fimea_history/scoreboard_log.csv`) |
| Finland: more than 800 pharmacies, subsidiary pharmacies or pharmacy service points; about €0.47M a year | Ministry of Social Affairs and Health of Finland, "Value chain for pharmacotherapy" (stm.fi, read 10 Dec 2026; the page gives no year). The €0.47M is our arithmetic (800 × €49 × 12) |
| 160,000+ community pharmacies in the EU; €94M a year at full coverage | PGEU Annual Report 2025; the €94M is our arithmetic (160,000 × €49 × 12). The ceiling, not a forecast |
| Payment built in and tested end to end, in test mode | `billing/README.md`, `web/lib/creem.ts` (CREEM test API by default), `web/app/api/creem/` |
| Model cost per patient conversation under 2 cents | Our eval: $3.69 for 240 scripted English conversations (`evals/RESULTS.md`) |
| Shortage within 6 weeks: gradient boosting, 18 features; AUC 0.71 vs 0.66, 13 weekly tests | `pipeline/forecast_heavy.py`, `docs/course/onset-headline.md` |
| Return date slips: logistic regression trained on 431 return dates read from the web through Keenable | `predict/README.md` |
| Illness wave: ridge regression on THL case counts, refit every day | `pipeline/surge_model.py`; daily task `shortcast-fi-daily` (`tools/daily_status.py`) |
| Web signals tested as forecast features and left out of the live model | `README.md` ("the live run's model selection left the Keenable signal features out"), `docs/course/model-audit-finland.md` |
| The resolver's six read-only tools as a local MCP server | Commit 4975e91, `resolver/mcp_server.py`, `make ch-resolver-mcp` (merged in PR #139) |
| Patient agent: Opus 5.5, up to 5 steps, six tools on WhatsApp; voice agent: Haiku 5.5 in ElevenLabs | `web/lib/comms/text-agent.ts`, `web/lib/comms/tools.ts`, `web/scripts/setup-voice.ts` |
| Rules assistant: 67 documents; Haiku 5.5 picks, Sonnet 5.5 answers and reviews | `rag/README.md`, `rag/llm.py` |
| 16 of 43 new shortages on the High list before Fimea's notice; the High list is 819 of 8,244 packs (1 in 10), so chance gives about 4 | `fimea_history/scoreboard_log.csv`, Fimea file of 8 Dec, onset run 17 (forecast as of 2 Dec) |
| Conversations with an unsafe reply 50 → 4 / 240 (EN), 46 → 6 / 240 (DE), right tool 100% | `evals/RESULTS.md`; measured on the cases we tuned on, so an upper bound |
| Rules assistant: 93% answered, 96% supported, 6 of 6 refused (34 unseen questions) | `evals/RESULTS.md`, round 2 |
| Plans: agent 92%, workflow 85%, 0 steps without a source | `evals/RESULTS.md`, resolver |
| OpenTSLM: fine-tuned, no better than logistic regression or boosted trees (every interval includes 0); off the shelf 38% against 54% for Claude Haiku | `evals/RESULTS.md`, `experiments/tslm/run4.md` |
| Chronos-2 and the scout failed their pass rules | `evals/RESULTS.md` |

## What we must not say

Checked against the code on 9 and 10 Dec (`data/logs/full-review-2026-12-09/course-concepts.md`). Don't say or imply that:

- Shortcast is a multi-agent system, or the live app calls its tools over MCP. (The MCP server exists and is local and read-only; the app does not use it.)
- An AI agent writes the plans. Code does; the Swiss resolver agent was tested and wasn't better.
- Pharmacists or customers validated Shortcast, in Finland or in Switzerland. We have no interviews, pilot or letter of intent on record. What is validated is the forecast, on live Finnish data.
- Our models are retrained on data found by agents, or that web signals feed the live forecast. They were tested as features and left out; they show beside the forecast with their source. The return-date model's training dates were read from the web through Keenable, once.
- A pharmacy can pay today, or that Shortcast is live in production. Payment runs end to end in CREEM's test mode; going live needs the provider's business check and a live store.
- Shortcast covers all Swiss medicines (BWL covers about 330 vital substances), or that each plan step is approved separately.
- The patient agent was tested on Swiss or Finnish conversations (the eval is English and German), or runs live in Switzerland (it's demo-only there). On the phone the guard audits after the call, not before each reply.
- A model predicts Swiss shortage durations, or shelf sell-out from sales.
- OpenTSLM or Chronos-2 runs in Shortcast. They were tested and left out, which is worth saying.
- A number of days of warning. The backtest's "21 days" was found unsupported (`docs/course/model-audit-finland.md`: random lists give the same), and the live log only starts in December.
- That we keep patients who would otherwise be lost. In Finland 98% already get their medicine or a substitute on the same visit; we count packs traced to our advice.
- A target as a result. The three KPI targets are proposed and always labelled "Target".
