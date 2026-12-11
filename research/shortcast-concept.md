# Shortcast: concept, business case and evidence

Working name. Written 3 Dec 2026. This is the single source of truth: the concept first, then the evidence and sources in the appendix (A1–A7).

## One line

**A weather forecast for medicine shortages.** A pharmacy sees which of its medicines will run short, why, and what to do now. Shortcast prepares the next step; the pharmacist approves it.

**The principle on the slide: models predict, rules decide, pharmacists approve.**

## The spine: five stages, and every feature sits on one

```
SENSE (Keenable) → PREDICT (forecast) → GUARD (rules) → ACT (agents draft, pharmacist approves) → BILL (CREEM)
```

| Stage | What happens | Keenable / CREEM features | In the demo? |
|---|---|---|---|
| **Sense** | Collection agents read national registers, EMA, regulator rules and news, then normalise each item to `{product, country, status, start, expected_end, cause_quote, rule_quote, source_url, fetched_at}` | `search` (`site:` official domains, multilingual, `objective`, 50 results); `fetch` with `schema`; `max_age_hours` 0 (live) vs −1 (stored copy, which gives the "before" snapshot); **Monitors** for manufacturing problems, discontinuations and export bans (3 created 3 Dec 09:42 UTC); SELECT `evidence := true` + HTML report as the shareable dossier | search, fetch and max_age: **yes**. Monitors: show the results collected so far. SELECT: stretch |
| **Predict** | How long a shortage will last (realistic end date, slip probability) plus an early-warning score, each with its evidence | Keenable stored vs live snapshots for slip labels; cross-country signals and Monitor hits for the early warning | **yes** |
| **Guard** | A deterministic rules engine checks every claim and every action. LLMs never decide | (our code) | **yes, visible as rule badges** |
| **Act** | Agents draft an action plan; the pharmacist clicks approve. **Heads-up call:** opted-in regular patients get an automatic call before their medicine runs out (below). Later: a voice agent phones the wholesaler when ordering systems can't answer | (our agents); mock wholesalers shaped like MSV3; phone service + text-to-speech; Keenable realtime search (wholesaler call, later) | **yes, the Heads-up call is the hero moment**. Wholesaler call: later |
| **Bill** | A subscription grants credits; each action plan and each deep forecast debits one credit | CREEM checkout, webhooks, subscription `units`, Customer Credits, `credits.exhausted`, usage events | **yes** |

## Predict: forecast how long a shortage lasts, and warn early

**Why forecast at all.** "Is it short now?" is a fact (the Fimea file, read live). Onset needs only light help: in Finland manufacturers must report two months ahead and Fimea publishes two weeks ahead. **The question nobody answers is "how long will it last?"** Official end dates slip: Ketipinor depot 50 mg read **29 Jun 2026** in Keenable's May copy and **19 Apr 2027** live. That duration estimate decides what the pharmacy does, and which Heads-up call the patient gets:

| Expected duration | Pharmacy action | Heads-up call script |
|---|---|---|
| Short | Wait; set the next pack aside | "We've set your next pack aside" |
| Medium | Change pack size or strength (§57 f in Finland) | "The pharmacist has a solution ready" |
| Long | New prescription via the doctor (ladder step 4) | "Please see your doctor about a new prescription" |

**The core: duration and slip estimate (forecast B, ~1 h).**
- **Question:** will the announced end date hold, and what is the realistic end?
- **Method (on stage: "empirical-Bayes slip estimator"):** of past notices from the same company, or the same type of medicine, how many had their end date moved, and by how much? Small counts are pulled towards the overall average, so one notice never gives 100%.
- **Data:** Keenable's stored copy (`max_age_hours: -1`) vs a live fetch (`max_age_hours: 0`) of Fimea's daily file and Pharmaca Fennica pages, for about 30 products. Each moved date is a label.
- **Output on screen:** "Official end: February. Realistically: May (74% chance it slips), because this company moved 3 of its last 4 dates and it's still short in Germany."
- **Proof on the slide (measured, not modelled):** "X of 30 checked end dates slipped, by Y months on average."

**Early warning: onset risk score (forecast A, ~30 min).**
- **Question:** will a medicine that isn't short here yet become short?
- **Method:** a transparent weighted score or a small logistic regression. Points for: same active ingredient already short in N other countries (BfArM, ANSM, EMA, FDA via Keenable); a Monitor hit for a factory problem, discontinuation or export ban; only 1–2 suppliers in Finland (Pharmaca Fennica); short before. Every point is shown with its source.
- **Why not a big model:** openFDA's 1,819 records are US data and uneven by year (2023: 317, 2024: 11). Transferring a model trained on them to Finland would not survive "how accurate is it here?". At most, use openFDA as a side check that past shortages predict future ones.

**Optional, only with spare time:**
- **Chronos-2** (Amazon's time-series foundation model, `pip install chronos-forecasting`): forecast monthly new shortages per drug group for a "shortage weather" curve in the radar header.
- **Verda:** run the small forecast service (`/forecast`, returning the `Forecast` contract) on a Verda instance. That's enough for Verda's bounty; heavy models aren't needed.
- **Dropped:** OpenTSLM / TeeMoE. Untested, trained on sensor data, and setting it up would eat the time the Heads-up call needs. Claude writes the plain-language rationale from the computed features.

**Pitch line:** "We don't just list shortages, we forecast how long they'll last. Official end dates slip: Ketipinor's moved from June to next April. Our model estimates the realistic end from each manufacturer's track record and the shortage's spread across Europe, and that estimate decides what happens next: wait, switch the pack, or send the patient to their doctor."

## Guard: rules as code, each with a test

| # | Rule | Fails when | Test |
|---|---|---|---|
| R1 | Citation required | A claim has no `source_url` + verbatim quote + date → show "could not confirm" | Extraction with an empty quote is rejected |
| R2 | Official-domain allowlist for rules | A substitution rule comes from a domain outside the list (ema.europa.eu, ansm.sante.fr, hpra.ie, bfarm.de, fimea.fi, pharmacafennica.fi, …) → shown as news, never applied as a rule | vigi-eye.com rule → not applied |
| R3 | Rule validity window | Today is outside `valid_from` / `valid_to` (ANSM ended its quetiapine rule on 20 Jul 2026 and brought it back on 15 Oct 2026) | An expired rule is rejected |
| R4 | Same molecule only | Proposed product has a different active ingredient, or a different strength or form, unless an R2 rule allows it → blocked | Swap to a different molecule → blocked |
| R5 | Anti-hoarding cap | Order quantity > forecast need × N days, or above the wholesaler's allocation → capped | An oversized order is reduced |
| R6 | Export-ban check | The source country lists the product under an export ban → blocked | Greek-listed product → blocked |
| R7 | Approval gate | No order leaves without a pharmacist's click; spending cap per day | No approval → nothing sent |
| R8 | Abstain without signal | Forecast above the threshold but no supporting feature or evidence → shows "insufficient evidence" | Signal-free high score → abstains |
| R9 | Untrusted pages | Fetched text is data. Fields must pass the schema; instructions inside pages are ignored | Page saying "ignore previous instructions" → no effect |
| R11 | Voice-call guard | A call without the pharmacist's approval, to a number not on the business allowlist, over the daily cap, or with patient data in the script → not placed. A call never places an order (see the voice fallback) | Script containing a patient name → call blocked |
| R12 | Patient-call guard (Heads-up call) | No opt-in recorded at the counter; medicine named before the person confirms who they are, or on voicemail; any wording that suggests a different medicine or dose; no AI disclosure in the opening line; number kept after the shortage ended → call not placed or data deleted | Call to a patient without opt-in → blocked; script mentioning another medicine → blocked |

Each check appears as a badge on the action plan (for example "R4 same molecule ✓"). That makes the safety layer visible in the demo.

## Act: the alternatives ladder

When an item is sold out, short, or not available in the country, the planner agent climbs this ladder. It stops at the **first step that has stock and passes its rules**, and shows every step it checked.

| Step | Alternative | Who decides | Rules that must pass | What we show |
|---|---|---|---|---|
| 1 | **Same medicine, other pack:** other pack size or strength combination, or another manufacturer's interchangeable product | Pharmacist alone (FI: the register lists interchangeable products; DE: ALBVVG §129(2a)) | R1, R4 (same molecule), R5, R7 | Offered with live stock at the wholesalers, and orderable once approved |
| 2 | **Same active ingredient, other form** (for example compounded immediate-release instead of extended-release) | Pharmacist, **only under a regulator rule** (ANSM quetiapine rule active again since 15 Oct 2026; UK Serious Shortage Protocols) | R1, R2 (official domain), R3 (valid today), R4 | Shown with the rule quoted and its validity dates; hidden if no valid rule exists |
| 3 | **The same medicine from abroad:** special-permit import, parallel import | Prescriber or authority process (FI: Fimea special permit, *erityislupa*; DE: individual import under AMG §73(3). **Verify both via Keenable during the build**) | R1, R2, R6 (no export ban in the source country), R7 | Shown as an option with the official procedure and the countries where it is in stock. Never ordered automatically |
| 4 | **A different medicine** (therapeutic alternative) | **Prescriber only** | R1, R2. **R10:** never offered for dispensing and never generated by an LLM | Quoted only from official lists (ANSM's alternatives list for prescribers, EMA's "consider an alternative treatment", UK Medicine Supply Notifications). Goes **into the doctor note only** |

**New rule R10, "prescriber-only step":** a step-4 item can never appear in an order or a dispensing suggestion. It may only appear in the prescriber note, with its official source. Test: a step-4 item placed in an order is blocked.

**Demo case:** Ketipinor depot 300 mg, Finland.
- **Step 1, real data today:** Pharmaca Fennica lists **Biquetan depot** and **Seroquel Prolong** as available.
- **Step 2, cross-border example:** ANSM's compounded immediate-release rule.
- **Step 4:** ANSM's alternatives list, quoted in the doctor note.

**Credits:** one ladder run, with its action plan, debits **1 credit**.

## Heads-up call: we call regular patients before the shelf is empty

**Pitch line:** "Patients on long-term medicines shouldn't discover a shortage at the counter. When our forecast sees their medicine running short, Shortcast calls them first: weeks before the shelf is empty, with a pack already set aside."

**The emotional line:** "Last month a Finnish patient drove over 200 km to find her antipsychotic (Ilta-Sanomat, 2 Nov 2026). With Shortcast, her phone would have rung three weeks earlier." In the demo, use a made-up patient, never the real one.

**Why it matters for the pitch:** it is where the forecast becomes something a person feels. The model predicts, the rules decide who may be called and what may be said, the pharmacy sets stock aside, and the patient gets a calm call instead of a shock at the counter.

**How it works:**
1. **Opt-in at the counter.** "Do you want us to call you if your regular medicine might run short?" The pharmacist taps yes. We store a phone number and the product number, nothing else.
2. **Trigger:** a new Fimea notice appears, the early-warning score turns red, or the duration estimate says the end date will slip. The expected duration picks the call script (see Predict).
3. **The pharmacist taps "Notify 3 regular patients"** and the pharmacy sets their packs aside.
4. **The call** depends on what the ladder found. Each is a scripted call with keypresses, not a free conversation:

| Situation (from the ladder) | What the call says | Keys |
|---|---|---|
| Stock can be secured (step 1: same medicine, another pack or brand) | "Hello, this is the AI assistant of Apteekki Otaniemi. Your regular prescription may be hard to get in the coming weeks, so we've set your next pack aside." | 1: pick it up this week · 2: the pharmacist calls you back |
| The pharmacist may adjust it (step 2, e.g. another pack size or strength under §57 f) | "Your regular prescription is affected by a shortage. Our pharmacist has a solution ready and would like to go through it with you." | 1: book a pickup and a short talk with the pharmacist · 2: the pharmacist calls you back |
| **Only a new prescription will help** (no step 1 or 2 possible; step 4 only) | "Your regular prescription is affected by a longer shortage. **Please book an appointment with your doctor to discuss a new prescription.** We've prepared a note for your doctor with the official information. You can pick it up at the pharmacy." | 1: the pharmacist calls you back · 2: remind me in a week |
| The medicine is back | "Good news: your regular prescription is back in stock, and yours is waiting." | 1: pick it up this week |

5. **The answer lands on the pharmacist's screen** ("Reserved, pickup Thursday" or "Wants a call back"), 1 credit is debited, and the CREEM event shows in the live log.

**The doctor referral, kept safe:** the call never names or suggests a different medicine. It only says "please see your doctor about a new prescription". The doctor note (ladder step 4, R10) carries the official information from the regulator, and the doctor decides. That keeps us outside medical advice and medical-device rules.

**Rule R12, "patient-call guard" (see the Guard table), in full:**
- **Opt-in only**, recorded at the counter with a timestamp. No opt-in means no call.
- **The medicine is never named** before the person confirms who they are ("Am I speaking with …? Press 1 for yes"), and **never on voicemail**: voicemail only says "please call Apteekki Otaniemi". The medicine name alone can reveal a diagnosis.
- **No medical advice ever:** only "set aside", "the pharmacist will call you" or "please see your doctor". Any change of medicine stays with the pharmacist or the doctor (R10).
- **The AI says it's an AI** in the first sentence (EU AI Act Art. 50).
- **Minimal data:** a phone number and a product number. No name or diagnosis is needed. The number is deleted in four ways: at once when the pharmacy removes the patient on the medicine's page; at once when the patient sends STOP on WhatsApp; by the nightly clean-up one day after a "back in stock" message went out; and by the nightly clean-up once the medicine has been off Fimea's shortage list for 7 days (migration 0024). That last rule runs only when the newest Fimea snapshot is at most 3 days old, only for medicines Fimea listed as short, and only for opt-ins older than 7 days. The contact history stays, without the number.
- The pharmacist approves each batch of calls (R7), with a daily cap.

**Stack:** a phone number (Twilio) plus a natural text-to-speech voice and keypress input. Scripted, so about 1–1.5 h for one person and far less risky on stage than a free AI conversation. *Untested so far.*

**Credits:** 1 credit per patient call.

**Demo (the hero moment, 25 s):** the forecast for the demo product turns red → the pharmacist taps "Notify regular patients" → a teammate's phone rings in the room, on speaker → the AI voice plays the "set aside" script → the teammate presses 1 → the screen shows "Reserved, pickup Thursday", credits drop by 1 and the CREEM event appears in the log. Record a backup clip in case the call fails.

## Voice fallback (later): the agent phones the wholesaler when systems can't answer

**When:** only after the ordering system (MSV3 or a web portal) says "not available" with no date, or when the supplier has no ordering system at all (small wholesalers, parallel importers, manufacturers' shortage hotlines). In Finland this is how it works today: three main wholesalers (Tamro, Oriola, Magnum Medical), and pharmacists phone them. Voice is the last step of Act, never the first.

**What the call asks:** the expected delivery date, whether stock is rationed and how much this pharmacy gets, and whether the wholesaler can hold the next delivery for this pharmacy. **The call never places an order.** Any order still goes through the normal channel after the pharmacist approves it (R7).

| Moment | What happens | Platform |
|---|---|---|
| Before | Keenable finds the number from official sources (register contact, manufacturer's shortage contact); it must be on the business allowlist (R11) | Keenable search + fetch |
| During | The agent speaks the wholesaler's language. When the wholesaler asks something back (product number, the regulator notice, an import procedure), it looks it up live | Keenable `mode: realtime` (<250 ms p95) as a tool in the call |
| After | The answer is pulled from the transcript into `{eta, allocation, hold_possible, said_by, called_at}` and shown to the pharmacist with its rule badges | Our schema; R1 treats the call as the source |
| Learning | The delivery date the wholesaler gave is a label for the **slip forecast**: we later see whether it held. Each call is sensor data, not only a convenience | Predict |
| Billing | One call debits **5 credits**; call minutes go to CREEM as usage events; when the balance runs out, `customer_credits.exhausted` prompts a top-up. Phone and voice cost a few cents a minute, so the margin holds | CREEM Customer Credits, usage events |

**Rule R11, "voice-call guard" (see the Guard table), in full:**
- The pharmacist taps "approve call" first.
- The agent opens with "I'm an AI assistant calling for Apteekki X". EU AI Act Art. 50 requires that disclosure.
- No patient data in any call; the script contains product, quantity and pharmacy only.
- Business numbers from the allowlist only; a daily call cap per pharmacy.
- No recording unless the other side agrees at the start. In Germany, recording a call without consent is a crime (§201 StGB). Without consent we keep only the extracted structured result.
- No orders by voice and no calls to doctors. Calls to patients only as Heads-up calls under R12.

**Stack:** an outbound phone number (Twilio) plus a realtime voice model (OpenAI Realtime, ElevenLabs Agents or Vapi; pick one and log it in DECISIONS), with Keenable search exposed as a tool. *Untested so far.*

**Demo (stretch, 20 s):** a live call to a teammate's phone; the teammate plays the wholesaler. The transcript streams, the delivery date lands in the forecast, the credits counter drops by 5 and the CREEM event shows in the live log. It's the most memorable moment of the pitch and the riskiest (venue Wi-Fi, audio), so record a backup clip and play that if the call fails.

## Agents: involved, not the selling point

- **Collector agents** (background) run Sense on a schedule and when Monitors report new results.
- **Planner agent** (on demand) turns a red forecast or a sold-out item into a draft plan. It runs the alternatives ladder, then drafts a capped pre-order, a prescriber note and the Heads-up call script for opted-in regular patients. Later: if the systems give no date, it proposes a wholesaler call for the pharmacist to approve.
- **Agents as customers:** pharmacy-software vendors' agents call our API and pay with CREEM credits. They can onboard themselves through the CREEM sandbox and MCP; this is CREEM's own favourite idea.

## Customer, price, market

**Customer:** community pharmacies, both independents and chains. Chains pay per location.

| Product | Price | CREEM |
|---|---|---|
| Free radar | 10 products, onset risk only | (lead capture) |
| Pharmacy | Up to 500 products, both forecasts, weekly digest, 100 action credits per renewal | **€49 per location per month**: subscription with `units`; the renewal webhook grants credits |
| Credit pack | 50 action plans | €19: one-time product → Customer Credits |
| Heads-up call | One automatic call to an opted-in regular patient | 1 credit per call |
| Later: wholesaler call | One wholesaler call with a structured answer | 5 credits per call + call minutes as usage events |
| API / agents | Forecast or action plan as JSON | Credits debit + usage events |
| Later: hospitals | Multiple sites, planning-grade forecasts | €290 per site per month |
| Later: Shortage Outlook | Monthly EU report for wholesalers and manufacturers | One-time product with file delivery |

**Other CREEM features, each placed on the spine:**
- License keys for the stock-system connector (Act).
- Discount codes and a revenue split for pharmacy associations (Bill: go-to-market).
- Catalog as code (Bill).
- Bonus credits for pharmacies that share their stock-outs (Sense: the data network; in-product credits, not cash).

**Market, without inflation:**
- **Pharmacy software:** 160,000+ EU pharmacies × €49 ≈ **€94M ARR at full coverage** (our arithmetic).
- **The "very big" part comes later and is labelled as later:** hospitals, then the forecast data sold to wholesalers, manufacturers and agencies.
- **The pain we address:** about €3B a year of EU pharmacy staff time (our estimate: 12 h a week × 160k pharmacies × an assumed €30 an hour). We save only part of it; see below.

**What the hours are made of, and what we cut.** Neither survey splits the hours by task. ABDA's 2025 survey asked German owners for the biggest burdens when finding an alternative (several answers allowed), so the shares are how many owners named each task, not shares of the time:

| Task | Owners naming it (DE, 2025) | What Shortcast does |
|---|---|---|
| Calling the doctor | 72.4% | **Shortens it:** pre-filled prescriber note with official sources (ladder step 4). **Removes it** where the law lets the pharmacist swap alone (ladder step 2; Germany's ALBVVG) |
| Checking availability with wholesalers | 68.8% | **Automates it:** stock checks across wholesalers, plus the voice call as a fallback. Our clearest win |
| Talking to patients | 67.2% | **Shortens it:** the Heads-up call tells regular patients before the shelf is empty, sets their pack aside, and sends them to the doctor when only a new prescription will help |
| Checking reimbursement and insurer rules | 53.2% | **Possible later:** reimbursement rules as code (Kela in Finland, insurer discount contracts in Germany). Not built |
| Organising deliveries | 32.0% | Not ours |

**Claim:** "we take out the hunt and shorten the calls", **not** "we save 12 hours". Get the real number from the pharmacist interviews: ask each one to split one week across these five tasks and mark which ones we'd remove.

**Problem wording for the pitch:**
- **Say:** "European pharmacy associations estimate 12 hours a week per pharmacy, and German owners report 17. Finland has over 700 products on its shortage list. Pharmacies get that list two weeks ahead at best, and the end date is often wrong."
- **Don't say:** "they only find out when the shelf is already empty". In Finland, manufacturers must notify Fimea two months ahead, Fimea publishes two weeks before the start, and wholesalers must tell the pharmacy when an order can't be delivered.
- **Don't state 12 h as measured:** it's one estimate per national association.
- **Use PGEU's own call for forecasting:** Europe must "move from reactive management of shortages to predictive prevention" (PGEU press release, March 2026).

## Ready to sell tomorrow (pitch slide)

**Pitch sentence:**

> "We could sell this tomorrow. A pharmacy owner pastes their watchlist, pays €49 by card, and gets their first forecast and alternatives in a minute. There's no integration, no patient records, no sales call, and nothing to certify."

| Usually takes months | Why it doesn't for us |
|---|---|
| **Integration with the pharmacy's systems** | Day one is standalone: paste or upload a watchlist. The stock-system connector (sold with license keys) comes later |
| **Health-data compliance** (GDPR special-category data, security reviews) | **No patient records.** Inputs are product names and quantities. The only patient data is an opt-in phone number per medicine for the Heads-up call, given at the counter, deleted 7 days after the medicine leaves Fimea's shortage list, and removable by the pharmacy at any time (R12). *Say "minimal, opt-in, deleted after the shortage", not "no patient data"* |
| **Medical-device certification** (MDR, CE marking) | By design we quote official guidance and the pharmacist decides. We never recommend a different drug (rule R10). *Say "designed to stay outside the MDR", not "certified exempt". Get a lawyer's check before launch* |
| **Sales, contracts, tax, invoicing** | Self-serve card checkout. CREEM is the legal seller and handles EU VAT, invoices and payouts. **CREEM confirmed on 3 Dec that we may sell this.** The pricing is defined in code and moves from test to live with one command |

**Not ready on day one (say it before a judge asks):**
- **Automatic ordering.** It needs a contract and credentials with each wholesaler. On day one the agent drafts the order, and the pharmacist places it through their usual wholesaler. Direct ordering comes in month 2–3, through existing ordering-gateway providers (for example pharmazie.com and tiger.PHARMA in Germany).
- **Forecast accuracy** starts from today's measured slip rate (about 30 products) and improves with every snapshot we store.

**First buyers:** pharmacy owners. They decide on their own and pay by card, with no procurement committee. Hospitals come later.

**Optional proof on stage:** after the test-mode demo, show the one command that moves the catalog to live: "One command and it's live, so tomorrow's first customer pays here." **Don't take real payments on stage.**

**Don't say:** "fully compliant", "no regulation applies", or "automatic ordering works today".

## Two-minute demo

1. **Opener** (10 s): your sold-out moment from yesterday, told as it happened.
2. **Radar** (20 s): paste a watchlist. Three items show red, each with probability, cause quote and source. Quetiapine XR's return date is flagged "likely to slip". **The Keenable calls are visible.**
3. **Paywall** (20 s): CREEM test checkout for 1 location → verified webhook → 100 credits.
4. **Act** (25 s):
   - Open the red item. The planner agent's draft appears with the alternatives ladder: step 1 shows Biquetan and Seroquel Prolong in stock; step 4 goes into the doctor note only. Each step carries its rule badges.
   - The pharmacist approves → mock wholesaler order. One credit is debited idempotently.
   - Replay the same request and show that no second credit is taken.
5. **Heads-up call, the hero moment** (25 s): "And the patients who take this every month?" The pharmacist taps "Notify regular patients". A teammate's phone rings in the room, on speaker: the AI introduces itself and says the next pack is set aside. The teammate presses 1, and the screen shows "Reserved, pickup Thursday", credits −1 and the CREEM event in the log. If time allows, show the "please see your doctor" variant on screen.
6. **Tech proof** (15 s): the measured slip number ("X of 30 end dates slipped, by Y months") and the stack in one line: Keenable live + stored snapshots of 20+ registers → duration estimate + early-warning score → rules → agents and calls.
7. **Close** (10 s): "Models predict, rules decide, pharmacists approve, and patients hear it first. €49 a month per pharmacy; hospitals and the data network next."

## Score boosters (to go from ~87 to ~92)

Ordered by points gained per hour of work. Effort is a rough estimate for one person.

### Creativity (16 → 18): lead with what nobody else has

| Booster | Why it scores | Effort |
|---|---|---|
| **Lead with the slip forecast: "We forecast when shortages end."** The official date says February; our model says May; here's what to do today | No competitor we found forecasts return dates. It's the most original part, so make it the first thing judges see | Pitch only |
| **Shortage weather map:** an animated map of Europe showing a molecule spreading across countries over time | One memorable visual that makes the "weather forecast" metaphor literal | 1 h |
| **Pharmacies as sensors, shown live:** the demo pharmacy reports "sold out", and the map and the risk score update | Shows the network effect (the moat) in five seconds | 0.5 h |
| **Prescriber note in the doctor's language,** built from rules quoted from other countries | Cross-border intelligence nobody else offers | 0.5 h |

### Integration (18 → 20): make both platforms drive the system, not just appear in it

| Booster | Why it scores | Effort |
|---|---|---|
| **Two signed webhook systems, both verified and idempotent.** A Keenable Monitor webhook triggers a re-score and an alert; a CREEM webhook triggers credits. Show both arriving in a live log | CREEM's CTO probes webhooks. "Every event in our system is a verified webhook" is a line no other team will have | 1 h |
| **"No answer, no charge":** if the rules abstain (R8) or nothing passes R1, the credit is reversed through the ledger, so no money goes to the customer | Uses an advanced ledger feature (reversal), and also earns business-logic points (see below) | 0.5 h |
| **Agents as paying customers:** the same API as an MCP tool. Without credits it returns **HTTP 402 with a CREEM checkout link**, and after the webhook the agent's key works | CREEM's own favourite idea, "an agent that sells to agents", at almost no extra cost | 1 h |
| **SELECT dossier unlocked by purchase:** a shareable cross-country HTML report linked in CREEM Private Notes | Puts a niche Keenable feature and a niche CREEM feature on the paid path | 1 h |
| **Point-in-time balance** (ledger `?at=`) shown on the pharmacy's usage page | Audit trail; shows the depth of the ledger | 0.25 h |

### Technical execution (18 → 19): prove it, don't claim it

| Booster | Why it scores | Effort |
|---|---|---|
| **A check script in the repo that judges can rerun** (`make backtest`). It compares our duration estimate with the naive "trust the official date" baseline on the stored snapshots and prints the gain | Turns "the forecast works" into a measured improvement over a baseline | 1 h |
| **Show the test count on screen** (for example "48 tests"): rules R1–R12, webhook signature, duplicate events, credit idempotency | Shows solid code at a glance | 1 h |
| **Calibration:** a "70% risk" should come true about 70% of the time. One small reliability plot | Separates a real forecaster from a score | 0.5 h |
| **Failure handling, demonstrated:** a Keenable 429 or 422 triggers retry or skip; a CREEM webhook retry is deduplicated; when the network drops, the app falls back to stored copies (`max_age_hours: -1`) | The "what can fail?" answer, ready for the Q&A | 1 h |

### Business logic (18 → 19+)

| Booster | Why it scores | Effort |
|---|---|---|
| **Written proof of demand:** 2–3 pharmacists' quotes, and ideally one "I would pay €49" in writing (email or a message) | Evidence beats every survey statistic. Sales earn no points, but proof of demand does | Lunch break |
| **"No answer, no charge" as the pricing promise** | Removes the buyer's risk and shows confidence in the product | Same as above |
| **Value per credit, in one line:** "One case costs the pharmacist about 20 minutes. One credit costs €0.38." Use the time from your pharmacist interviews | Price clearly anchored to value | Pitch only |
| **Expansion with sourced numbers:** US hospitals spend $894M a year on shortage labour (Vizient); the forecast data later sells to wholesalers and manufacturers | Answers "how big?" without inflating the core market | Pitch only |
| **Germany handled:** "Local ordering tools there are our API customers" | Turns the strongest competitor objection into a channel | Pitch only |

### Demo (17 → 19): engineer the 90 seconds

| Booster | Why it scores | Effort |
|---|---|---|
| **Demo mode:** caches warmed, stored copies as fallback, one-click path, big fonts | Removes stage risk (wifi, slow calls) | 0.5 h |
| **Live event log on screen:** Keenable calls, CREEM webhook, credit debit, rule badges | Judges see the integration happen | Part of the webhook booster |
| **Two scripts, rehearsed:** 85 s for round 1 and 2:25 for the final, each timed three times | The cleanest 90 seconds wins rooms at this level | 1 h of team time |
| **Backup video cued on the laptop** | Insurance; submission requires it anyway | Part of the video |

**If you can only do five:** lead with the slip forecast · two verified webhook systems in a live log · "no answer, no charge" · the rerunnable backtest against a baseline · pharmacist proof in writing.

## Build split (4 people, freeze at 16:30)

| Who | Until 14:30 | 14:30–16:30 |
|---|---|---|
| A: Sense | Keenable search and fetch → normalised records for about 30 products (FI, EU, FR, IE); stored vs live snapshots | Monitors → feature store; SELECT dossier (stretch) |
| B: Predict | Stored vs live snapshots for ~30 products → slip labels → duration and slip estimate → measured slip number | Early-warning score; `/forecast` service on Verda; Chronos-2 curve (optional) |
| C: Bill | CREEM products as code, checkout, webhook (raw-body HMAC, dedupe on event `id` + `checkout_id`), credits grant and debit, exhausted → top-up | Renewal grants; API metering |
| D: Guard + Act + UI | Rules R1–R12 with tests; radar UI; ladder steps 1 and 4 | Planner agent; ladder steps 2 and 3; mock wholesalers; pitch and video |
| C after billing (from ~15:00) | | **Heads-up call (1–1.5 h):** phone number + text-to-speech + keypress input, the four scripts, opt-in list, 1-credit debit, result back on screen. Rule R12 with tests goes to D. Record the backup clip as soon as it works once |
| Later | | Wholesaler voice call (2–3 h), only after everything else works |

**Cut order if time runs short:** wholesaler voice call → SELECT dossier → Chronos-2 → Verda service (run locally instead) → ladder step 3 → early-warning score → the "see your doctor" and "back in stock" call variants. Never cut: the paid flow, the duration and slip estimate with its measured number, ladder steps 1 and 4, the rule badges, and **one working Heads-up call** (with its backup clip).

---

## Appendix: evidence and sources

Everything below was gathered with live Keenable calls on 3 Dec 2026. It's what you need for the Q&A.

### A1. The problem in numbers

| Fact | Number | Source |
|---|---|---|
| German pharmacy time spent on shortages | **17 h per week per pharmacy** (Apothekenklima-Index, Sept 2026, 500 owners). An earlier ABDA survey said 20.1 h | [ABDA, 30 Sep 2026](https://abda.de/aktuelles-und-presse/pressemitteilungen/detail/lieferengpaesse-in-apotheken-17-stunden-mehraufwand-pro-woche-in-jedem-team), [ABDA ZDF 2026](https://abda.de/fileadmin/user_upload/assets/ZDF/ZDF-2026/ZDF_2026_55_56_57_Management_von_Lieferengpaessen.pdf) |
| What eats the time (Germany, 2026) | Calls with doctors (68.0%), talking to patients (63.4%). Share of owners naming the task, not share of hours | ABDA, same survey |
| What eats the time (Germany, 2025) | Biggest burdens when finding an alternative, several answers allowed: doctors 72.4%, wholesaler availability checks 68.8%, patients 67.2%, reimbursement and insurer rules 53.2%, deliveries 32.0%. Average 20.1 h a week | [ABDA ZDF 2026](https://abda.de/fileadmin/user_upload/assets/ZDF/ZDF-2026/ZDF_2026_55_56_57_Management_von_Lieferengpaessen.pdf) (Apothekenklima-Index 2025, July–Aug 2025, IQVIA) |
| European average | **12 h per week per pharmacy**, more than double five years ago (about 11 h in the 2024 report). One association answer per country, 27 EU and EFTA countries, surveyed 15 Jan–15 Feb 2026. Not a measurement | [PGEU Shortages Report 2025](https://pgeu.eu/publications/pgeu-medicine-shortages-report-2025) |
| What eats the time (Europe) | No split. PGEU lists sourcing alternatives, contacting prescribers, counselling patients, preventing medication errors and paperwork; the 2024 report adds negotiating reimbursement | [PGEU press release, Mar 2026](https://pgeu.eu/wp-content/uploads/2026/03/Press-Release-Medicine-Shortages.pdf), [PGEU press release, Jan 2025](https://pgeu.eu/wp-content/uploads/2025/01/PGEU-Press-Release-Pharmacists-ask-for-actions-and-support-in-mitigating-shortages.pdf) |
| Community pharmacies in the EU | **over 160,000** | [PGEU Annual Report 2025](https://pgeu.eu/wp-content/uploads/2026/02/Annual-Report-2025_.pdf) |
| Substitutions caused by unavailability in Germany | about **18 million a year** in statutory insurance, plus about 2 million for self-payers | ABDA statement on ALBVVG, citing DAPI ([BMG PDF](https://bundesgesundheitsministerium.de/fileadmin/Dateien/3_Downloads/Gesetze_und_Verordnungen/Stellungnahmen_WP20/ALBVVG/Bundesvereinigung_Deutscher_Apothekerverbaende_e._V.__ABDA_.pdf)) |
| Finland | **over 700 products** on Fimea's list, about 7% of medicines sold. 2,783 shortage notices in 2025. 98% of patients still get their prescription or a substitute on the same visit | [IS, 17 Oct 2026](https://is.fi/taloussanomat/art-2000012342106.html), [Iltalehti, Jan 2026](https://iltalehti.fi/terveysuutiset/a/e4ecc923-df73-410e-a92c-ef134242855e) |
| Patient story (Finland) | "Tiina", 28, drives over 200 km for Ketipinor | [IS, 2 Nov 2026](https://is.fi/taloussanomat/art-2000012369353.html) |
| US hospitals | **20.2M hours and $894M a year** in labour, 2.5× the 2019 figure | [Vizient, June 2025](https://vizientinc.com/newsroom/news-releases/2025/new-vizient-survey-finds-drug-shortages-cost-hospitals-nearly-900m-annually-in-labor-expenses) |
| US active shortages | **225** in Q3 2026 (peak 323 in Q1 2024). 48% of new 2026 shortages are sole-source | [ASHP](https://ashp.org/drug-shortages/shortage-resources/drug-shortages-statistics), [Bluesight](https://bluesight.com/news/not-every-drug-shortage-deserves-the-same-panic) |
| openFDA shortage history (forecast training data) | **1,819 presentation records**, first posted 2012–2026. Status: 1,116 current, 400 to be discontinued, 59 resolved. Uneven by year (2023: 317, 2024: 11), so clean the labels first | Live calls on 3 Dec to `api.fda.gov/drug/shortages.json` |

**Our estimates, not sourced:**
- 160,000 pharmacies × 12 h × 52 weeks ≈ 100M hours a year. At an assumed €30 an hour, that is about **€3B a year**.
- 18M substitutions ÷ about 17,000 German pharmacies ≈ **88 cases per pharmacy per month**. The 17,000 count is unsourced.

### A2. Competitors (for "isn't this X?")

| Player | What it does | Who buys | Our difference |
|---|---|---|---|
| [Bluesight ShortageCheck](https://bluesight.com/shortages) | Predicts up to 90 days ahead (42 days on average) from data on 2,500+ hospitals | US hospitals | US hospitals and their purchasing data; we use public EU data for pharmacies |
| [Premier CognitiveRx](https://pharmacypracticenews.com/PrintArticle/73568) | Machine-learning vulnerability score; claims 76% early detection | US health systems | Same |
| LogicStream Shortage Navigator, Vizient | Track shortages inside hospitals | US hospitals | Same |
| [MaaTRx](https://medscape.com/viewarticle/ai-tool-offers-early-warning-system-drug-shortages-2026a1000mzm) | Prediction, substitution guidance, stock sharing. 25% of its high-risk flags became real shortages | Canada | One country |
| [Pharmovo](https://pharmovo-ai.com) | "Shortage Mapper", 6-week warning | NHS trusts | UK, enterprise sales |
| [Dónvara](https://donvara.com/overview) | Public-data forecast from registers in 23 countries | Australia | One market. Its lead times are its own marketing claims |
| [shortagewatch.org](http://shortagewatch.org/medicine/quetiapine) | Per-medicine timelines across 16 countries | Public | A list: no forecast, no alternatives, no action |
| [MPA Search](https://mpa-search.com/resources/explainers/medicine-shortage-registers-in-europe) | EU registers, export bans, licences | Parallel traders | Supply side |
| [pharmazie.com](https://go.pharmazie.com/de/product/msv3-schnittstelle), [tiger.PHARMA](https://tiger-pharma.com/deutsch/apotheken/apothekeninhaber/lieferengpass-management) | MSV3 ordering cascade, alternatives, proof records, BfArM monitor | German pharmacies | National ordering, no causes, no forecast. **Our API customers, not our competitors** |

**No competitor found forecasts whether an announced return date will slip.**

### A3. CREEM's rule, word for word (approved for us on 3 Dec)

- **Prohibited list** ([Account Reviews](https://docs.creem.io/merchant-of-record/account-reviews/account-reviews)): "Physical goods of any kind, including, but not limited to, illegal or age-restricted products such as drugs, alcohol, tobacco, vaping products, or weapons, as well as pharmacy, pharmaceutical, and nutraceutical products".
- **ToS 6.4.6** ([creem.io/terms](https://creem.io/terms)): no products "subject to licensing, authorization or registration requirements (including but not limited to financial services, gambling, medical services etc)".
- **An older FAQ** ([Prohibited Products](https://docs.creem.io/faq/prohibited-products)) words it more broadly: "Pharmacies, pharmaceuticals and nutraceuticals".
- **"API resellers"** are restricted (allowed with guardrails) in [SKILL.md](https://creem.io/SKILL.md). Our API returns processed forecasts and plans, not raw search results.

**How we stay inside the rule:**
- Software only; no drug money and no patient data through CREEM.
- No marketplace and no cash payouts; data sharing is rewarded with in-product credits.
- Not a licensed medical service: rule R10, and the pharmacist decides.

### A4. Legal hook in Germany (ALBVVG, §129 SGB V)

- A swap needs documented unavailability: **two availability requests at two wholesalers**, with timestamp and product number (PZN).
- Without that proof, the pharmacy loses its fee. The swap pays **€0.50** (special PZN 17717446).
- German stock systems already log the proof through MSV3.
- Sources: [pharmatorium](https://pharmatorium.de/3-staatsexamen-pharmazie/recht/gkv/nichtverfuegbarkeit-apotheke-austausch), [DAP fact sheet](https://deutschesapothekenportal.de/download/public/arbeitshilfen/dap_merkblatt_ALBVVG.pdf), [pharmazie.com on MSV3](https://go.pharmazie.com/de/msv3-meldet-defekt-was-pharmahaendler-und-apotheken-jetzt-tun-koennen).

### A5. Demo case evidence: quetiapine and Ketipinor

- **EMA** ([shortage page](https://ema.europa.eu/en/medicines/human/shortages/quetiapine)):
  - 22 countries affected, including FI, DE, FR and SE.
  - Cause: "an increase in demand" plus "the manufacturer that supplies this formulation to several companies in the EU has faced a production issue".
  - Expected to last through Q2 2027.
  - Guidance: "other extended-release quetiapine products may be available… Immediate-release quetiapine products may also be available, depending on the country."
- **Finland, Pharmaca Fennica** ([live fetch, 3 Dec](https://pharmacafennica.fi/spc/2955617)):
  - Ketipinor depot 50 mg: short 8 Dec 2025 → 19 Apr 2027.
  - 200 mg: 25 Jul 2025 → 19 Apr 2027.
  - 300 mg: 7 Oct 2025 → 15 Feb 2027.
  - 400 mg: 8 Jan 2025 → 24 May 2027.
  - Available interchangeable products for 300 mg: **Biquetan depot**, **Seroquel Prolong**.
  - **Slip example:** the May 2026 stored copy said 50 mg would return on 29 Jun 2026.
- **France** ([ANSM, official](https://ansm.sante.fr/actualites/quetiapine-lp-50-mg-des-mesures-de-gestion-pour-faire-face-aux-nouvelles-tensions)):
  - From 15 Oct 2026, the pharmacist may replace quetiapine LP 50 mg with compounded immediate-release capsules, without a new prescription.
  - The pharmacist follows ANSM's equivalence table and must inform the prescriber.
  - The earlier version of this rule ended on 20 Jul 2026.
  - A plant at Pharmathen in Greece is named in a report of the ANSM notice ([vigi-eye](https://vigi-eye.com/news/item/u/3f9eb371b42c7bae), a secondary source).
- **Ireland** ([HPRA](https://hpra.ie/regulation/human-medicine/patients-and-healthcare-professionals/medicines-shortages/product-specific-updates)): patients "should not stop treatment" and should discuss alternatives with their healthcare professional.

### A6. What Keenable could and couldn't do (tested 3 Dec)

| Test | Result |
|---|---|
| Fetch with an extraction prompt on EMA, HPRA and vigi-eye | Clean JSON: status, cause quote, expected end, official rule quote |
| `site:ansm.sante.fr` search | Found the official ANSM rule with its full text |
| Pharmaca Fennica, live (`max_age_hours: 0`) | Dates and interchangeable products returned |
| Fimea's own shortage list | **Empty table** (rendered with JavaScript). Use Pharmaca Fennica instead |
| `query_time` search as of May 2024 | **Nothing useful.** Don't rely on it |
| Quetiapine cross-country timeline | **No lead shown:** Finland was short at the same time as the others |
| Monitors | 3 created at 09:42 UTC (manufacturing problems, discontinuations, export bans). The "EU regulator notices" monitor was blocked by a permission check |

### A7. Risks

- **Medical-device classification:** stay with quoting official guidance and R10. Get a lawyer's check before launch.
- **Hoarding:** ordering could amplify shortages, so R5 caps quantities and R6 checks export bans. Say this proactively.
- **Coverage gaps:** JavaScript-rendered registers (Fimea); the UK's Medicines Supply Tool needs an NHS login. Show "not found" honestly.
- **Germany is crowded:** sell there through the API.
- **The duration estimate is unproven** until the ~30-product snapshot check gives a number. If few dates slipped, say so.
- **Data-network ethics:** opt-in only, aggregated, no patient data, rewarded with credits rather than cash.
- **Voice calls:** wholesalers may not welcome AI calls, and a live call can fail on stage. Keep calls rare (fallback only, daily cap), always disclosed, never recorded without consent; keep a backup clip for the demo.
- **Heads-up calls to patients bring in health data:** a phone number linked to a medicine is special-category data under GDPR. Keep it opt-in, minimal (number + product), deleted after the shortage, never on voicemail, never advice (R12). The pharmacy stays the controller and we act as its processor (a data processing agreement before launch). CREEM still sees only the pharmacy's subscription.
