# Shortcast course video: plan and script

Written 10 Dec 2026, voice-over reworded for natural speech the same day. Length 4:58 planned, about 745 spoken words, 2 seconds under the 5:00 limit.
The pace is fast: up to 2.8 words per second in the technical part, slower in the quiz, the business case and the ending.
Every voice-over line below is the script for its row. Graphics and screen recordings are generated; a computer voice holds each line's place until the speaker's own clip arrives.

## Where this stands

**Direction (Benni, 10 Dec): this structure is the spine, and everyone appears through a speaker card in the corner.** It is built inside the team's Remotion project ([`video/`](../../video/), Yanik, ARC-163), so the finished scenes there are reused.
The team script, [`video/SCRIPT.md`](../../video/SCRIPT.md), has not been changed. The team has not yet agreed to this version.

| Fixed by the team script | How this plan meets it |
|---|---|
| Upload to Polybox by 11 Dec 2026, end of day; clips to Yanik by 12:00 | Scenes are built on the computer voice first, clips drop in |
| At most 5:00; the render refuses above it, and a part lasts as long as its real-voice clip | 4:58 planned, plus the cut list below. With the intro there are only 2 seconds of slack, so expect to use the first cut |
| Everyone appears on camera, as the course requires | The speaker card, and two seconds of full frame per speaker |
| "What we must not say" | Followed: no "multi-agent system", the Swiss plan comes from a fixed workflow, no number of days of warning, OpenTSLM and Chronos-2 are tested and rejected |

### What comes from the team script

| Taken over | Where |
|---|---|
| The three KPIs, the value arithmetic, the unit cost and the market line | Part 3 |
| The Ketipinor example and the ABDA bars | Part 1 |
| The demo pack (Azithromycin Spirig HC), the recording rules and the keep-out list | Part 4 |
| The live-week result, 16 of 43 | Part 5a |
| The table of numbers and sources, and the must-not-say list | Apply unchanged |
| Speaker assignment | The speaker card section |

### What is new against the team script

The A* in Paris intro in place of the title card, the quiz opening, the feature wall before the demo, the origin line (a hackathon in Finland, then extended to Switzerland), Lumi in the demo, the half-dose turn, a tag on every demo click, the eight component cards labelled workflow or agent, the eval strip, the OpenTSLM section, the credits ending. Left out from the team script: the stakeholder map, the Today page and the Finnish ladder in the demo, the rules question in the demo, the pilot as the closing line.

### Cut list, in this order, if a clip runs long

| # | Cut | Saves |
|---|---|---|
| 1 | The last row of the business case (unit cost and market) | 7 s |
| 2 | The wastewater row and the shuffle animation in the OpenTSLM section | 5 s |
| 3 | Two of the four lines in the credits | 6 s |
| 4 | The Lumi beat in the demo (Lumi keeps its card) | 12 s |

## The path in one line

Who we are → a question to the viewer → what we built → who pays and how we measure it → everything it does, narrowed to five → one shortage followed from a question to the patient → how it is built and what we measured → the things we cut, as closing credits.

Each part hands over to the next with one spoken sentence. The opening question is answered twice: in the demo (1:58) and in the last 30 seconds.

| # | Part | Time | Tone | Technical depth |
|---|---|---|---|---|
| 0 | Intro: A* in Paris presents Shortcast | 0:00–0:06 | Playful | a wink: a real A* search |
| 1 | Problem, as a quiz | 0:06–0:34 | Playful | none |
| 2 | Solution | 0:34–0:56 | Clear | low |
| 3 | Business case | 0:56–1:36 | Confident | low |
| 3b | Feature wall: everything, then the five we show | 1:36–1:42 | Quick | none |
| 4 | Demo: one shortage, start to finish | 1:42–2:58 | Calm, concrete | rising: a tag on every click names the model and the rule |
| 5 | Under the hood | 2:58–4:33 | Dense, fast, precise | high: four models, eight components, evals, OpenTSLM |
| 6 | Ending | 4:33–4:58 | Funny | callback |

## The speaker card

Everyone appears on camera through one small card in the bottom right corner: the speaker's clip, a name and the part ("YANIK · THE PROBLEM"). It is the same idea as a taped photo in a hand-drawn explainer, drawn here as one of the app's glass cards so it sits in the night painting.

| | |
|---|---|
| Size and place | About a fifth of the frame width, bottom right, the same spot in every scene. Graphics, tags and subtitles keep out of that corner; the "what just ran" tag stays bottom left |
| In the demo | The screen recording is scaled to leave the corner free, so the card never covers the app |
| When it is hidden | During the three-second countdown and while the credits roll |
| Full frame | Each speaker fills the frame for their first two seconds, then shrinks into the corner. That way nobody is only ever a thumbnail |
| Subtitles | Burned in at the bottom centre, as fast speech needs them |
| Filming | Phone, landscape, face filling most of the frame, a quiet room. Sound matters more than the picture at this size. One file per row of the tables below |

| Part | Speaker | Airtime |
|---|---|---|
| 0 Intro | Adrien speaks; all four are on screen as taped photos | 6 s |
| 1 The quiz question, up to the countdown (0:06–0:17) | Adrien | 11 s |
| 1 The reveal and the rest of the problem (0:17–0:34) | Yanik | 17 s |
| 2 Solution, 3 Business case | Yannik | 62 s |
| 3b Feature wall, 4 Demo | Benni | 82 s |
| 5a The four models, 5b The eight components and their evals | Adrien | 63 s |
| 5c OpenTSLM (he ran the experiments) | Yanik | 32 s |
| 6 Ending: the callback and the last line | Yanik | 13 s |
| 6 Credits, one line each | OpenTSLM: Yanik · Resolver: Adrien · Scout and Chronos-2: Yannik and Benni | 12 s |

Adrien opens the video with the intro and the quiz question and speaks 80 seconds in all; Yanik answers the question after the countdown, closes the video and speaks 62. Nobody speaks more than 82 or less than 62. Against the team script, two things moved: the solution went from Yanik to Yannik, because it runs straight into the business case, and OpenTSLM went from Adrien to Yanik.

## Part 0: the intro (0:00–0:06)

The team is called A* in Paris, so the intro runs the A* algorithm on a map of Paris. It replaces the six-second title card (`video/src/parts/Title.tsx`). Unlike the title card it is spoken, so the title part needs a segment in `video/src/script.ts`. The sky stays at night, as in the quiz that follows.

**The picture.** A glass card holds Paris from above as a grid of small cells, about 43 by 16.

| Element | How it looks |
|---|---|
| The Seine | A blue arc across the card, high in the middle and low at both ends. It blocks the search |
| Bridges | Three short gaps in the river. They are the only way across |
| Blocks | A handful of dark rectangles on both banks that the search has to go around |
| Start | A ring on the right bank, top right |
| Goal | The Eiffel Tower as a line drawing on the left bank, bottom left, dim at first |
| Readout | A small label in the corner of the card: "A* search · f(n) = g(n) + h(n)", with two counters, open and closed, that run up. When the path is found it reads "path found" |

**The search is real.** Run A* in code when the scene loads (eight directions, the straight-line distance as the estimate) and animate the order in which it visits the cells: cells on the frontier are outlined, visited cells are filled. It spreads from the start towards the tower, piles up against the river, finds a bridge and crosses. Then the shortest path lights up in gold and a five-pointed star travels along it. Draw a classic five-pointed star, not a four-point sparkle.

| Time | On screen | Voice-over | Asset |
|---|---|---|---|
| 0:00–0:02 | The map card is there from the first frame and the search starts spreading. Under the map, the team name rises in display type: **A★ in Paris**, the star in gold. Four taped photos drop in along the bottom, one per person, each with a name. | "Hi, we're A-star in Paris," | Map card, team name, four photo cards |
| 0:02–0:06 | The search reaches a bridge and crosses. The gold path draws from the start to the tower and the star runs along it. A line appears next to the team name: "presents its agentic AI project". On the word "Shortcast" the star lands on the tip of the tower, the tower lights up, and the logo and the word **Shortcast** pop in. The course line from the title card stays small along the top: "ETH Zürich · Building Agentic AI Systems for Industry Transformation". | "and this is our agentic AI project: Shortcast." | Path and star animation, logo |

Say "A-star", not "A asterisk". The line is 13 words in six seconds, so it starts on the first frame.

Everyone is on screen here at once, which also helps with the course's on-camera rule (open point 2).

Handover: the map card slides out to the left and the shortage notice slides in.

## Part 1: the problem (0:06–0:34)

The viewer plays the pharmacist. No logo, no intro.

| Time | On screen | Voice-over (draft) | Asset |
|---|---|---|---|
| 0:06–0:17 | A shortage notice card slides in, stamped "May 2026": Ketipinor depot 50 mg, "Expected back: 29 June". Two big buttons: **Trust it** / **Don't**. A 3-second countdown ring runs out. | "You run a pharmacy. This medicine is out of stock, and the notice says it's back on June 29th. Do you trust it? You've got three seconds." | Animated card (HTML) |
| 0:17–0:25 | The date flips forward month by month and lands on 19 April of the next year. Counter: "431 announced dates checked. 106 moved." Then "Median slip: 7.1 months". | "We checked 431 of these return dates. One in four got pushed back, typically by about seven months." | Number animation; the Ketipinor dates and the 431 are in the team script's source table |
| 0:25–0:34 | Three bars: calling doctors 72%, checking wholesalers 69%, talking to patients 67%. A clock fills to 17 h. | "Meanwhile there's a patient at your counter and your wholesaler has you on hold. German pharmacy owners say this costs them seventeen hours a week." | Bars and 17 h from ABDA |

Two speakers: Adrien asks the question in the first row. The speaker card is hidden during the countdown, and when it comes back it shows Yanik, who speaks the second and third row.

Handover: "So we built the forecast that's missing from the notice."

## Part 2: the solution (0:34–0:56)

The landing page is our best screen, so this part is a recording of the real page, not a still. The page is scrolled once from top to bottom at an even pace, and its sky passes from night to day as it scrolls. The voice-over names the whole product while the matching section is on screen.

| Time | On screen (landing page section) | Voice-over |
|---|---|---|
| 0:34–0:38 | The hero: "Know what runs short before it does", the lookup box, the glass forecasters floating in the night sky. As the speaker shrinks into the corner, the big forecaster is grabbed and thrown once; it knocks the small one, and both float back home | "Shortcast is like a weather forecast for medicine shortages." |
| 0:38–0:42 | Scroll to "Tonight's bulletin" | "Every night it reads the official data and predicts which medicines will run short," |
| 0:42–0:46 | Scroll to "When is it really back?" with the moving date chart; the sky turns to dawn | "whether the return date will hold, and when a flu wave will empty your shelf." |
| 0:46–0:53 | Scroll through "Meet the night shift" and "How it works", where the steps move with the scroll, into the Swiss section | "It checks what you're legally allowed to give instead, drafts a plan, tells your patients and answers your questions." |
| 0:53–0:56 | The scroll stops. One line fills the screen over the page: **Models predict. Rules decide. Pharmacists approve.** | "Models predict, rules decide, pharmacists approve." |

The full line, spoken in one take by one speaker: "Shortcast is like a weather forecast for medicine shortages. Every night it reads the official data and predicts which medicines will run short, whether the return date will hold, and when a flu wave will empty your shelf. It checks what you're legally allowed to give instead, drafts a plan, tells your patients and answers your questions. Models predict, rules decide, pharmacists approve."

Four labels, **Sense → Predict → Guard → Act**, stand in the column over the speaker card and light up in turn (rows two to four, Guard and Act both in row four). The band along the bottom is the subtitles', as in the demo. The feature lists that used to stand under them are gone from this part: the feature wall before the demo carries them now.

Asset: one recording of `/`, 1920×1080, from the production build or the team server, with a scripted smooth scroll (`landing-scroll.mp4`). The recording is scaled to leave the speaker card's corner free, as in the demo. The section order is taken from the page's code; scroll it once by hand before recording and adjust the rows to what is really there.

The landing page appears twice more: its "What it costs" section in the business case, and its footer in the last shot.

Handover: "And that's also why pharmacies would pay for it."

## Part 3: the business case (0:56–1:36)

The lines follow Yannik's part of the team script. The €30 an hour and the two hours saved are labelled on screen as assumptions to measure in the pilot.

| Time | Topic | On screen | Voice-over |
|---|---|---|---|
| 0:56–1:08 | Value and price | 12 h a week × €30 ≈ €1,560 a month. Save 2 h a week ≈ €260. On "We charge forty-nine": the landing page's "What it costs" section, recorded (check that it shows €49 per location per month; if not, keep the figure as a graphic). | "Who pays? The pharmacy owner, who carries the cost and can buy on their own. Twelve hours a week is over fifteen hundred euros a month. Saving just two of those hours is worth about two hundred and sixty. We charge forty-nine." |
| 1:08–1:17 | Why us | Four tiles: "Lists and alerts: exist" (greyed) / "Forecast" / "Checked plan" / "Patient message" (lit). | "Shortage lists and alerts already exist. What nobody offers yet is a forecast, a checked plan and a message to the patient." |
| 1:17–1:29 | Three KPIs | Hours on shortages ↓ (measured in the pilot) · Prescriptions saved ↑ (measured in the pilot) · Days of warning ↑ (measured every night). Small tag under them: "Guardrail: safe and sourced". | "We track three KPIs: hours spent on shortages, prescriptions saved, and days of warning before the official notice. That last one we can measure from day one." |
| 1:29–1:36 | Unit cost and market | Credit under €0.50 · model cost per patient conversation under 2 cents · "No usable answer, no charge". Then 160,000+ EU pharmacies × €49 ≈ €94M a year, and two arrows: pharmacy software through the signals API, hospitals. | "A credit costs under fifty cents, and with over a hundred and sixty thousand pharmacies in the EU, that's a ninety-million-euro market." |

Handover: the feature wall.

## Part 3b: the feature wall (1:36–1:42)

One screen that shows how much there is, and then narrows it down. It is the bridge into the demo.

On screen: twenty-six glass tiles drop in over two seconds and fill the frame, grouped under the four stages. Then twenty-one of them dim, five stay lit, and those five slide up to become the demo's progress rail: **Ask → Forecast → Plan → Approve → Patient**. A counter in the corner reads "26 features · 5 in this demo".

| Stage | Tiles (lit ones in bold) |
|---|---|
| Sense | Nightly read of the official lists · live read of the product page · news signals with sources · return-date history |
| Predict | Shortage radar, six weeks ahead · **return-date slip forecast** · illness-wave forecast · **sell-out date on your own shelf** · Swiss early-warning list |
| Guard | Finnish legal alternatives ladder · **Swiss plan with quoted sources, to approve** · draft note to the prescriber · rules question box in three languages |
| Act | Today page · shelf of up to 500 medicines · order draft with a capped quantity · explanation in plain language · **Lumi, the shelf assistant** · **patient messages** · patient phone calls · opt-in, STOP and automatic deletion |
| Around it | Forecast overview charts · track record page · four interface languages · credits, billing and refunds · signals API for other software |

Voice-over: "Shortcast has more than twenty features. We can't show them all, so here are five."

Handover: "Let's follow one shortage, from the first question to the patient's phone."

## Part 4: the demo (1:42–2:58)

One thread: **Ask → Forecast → Plan → Approve → Patient**. The progress rail that formed out of the feature wall sits at the top of the screen, and the current step lights up.
The country changes once, and both the start and the change are spoken, so nobody has to wonder why there are two. Finland is where the project began and where the evidence is: the regulator publishes its shortage list as open data every day, so the forecasts are trained and scored there, and the assistant lives there. Switzerland is where the engine was extended to: the stock-up list, the checked plan and the patient step. A corner tag shows the country throughout.
Say "extended to Switzerland", never that both versions do the same: the Swiss patient step is not live and no model predicts how long a Swiss shortage lasts.
Bottom left, a "what just ran" tag names the model and the rule behind each click. That tag is how the demo gets more technical without stopping.

| Time | Step | On screen | Voice-over (draft) | "What just ran" tag |
|---|---|---|---|---|
| 1:42–1:58 | Ask | Finland, any `/app` page. Lumi the reindeer hops in the corner. Click, type "Which of my medicines will come back later than announced?" The answer lists medicines with links. | "We started at a hackathon in Finland, because Finland publishes its shortage list as open data every day. So let's ask Lumi, our shelf assistant: which of my medicines will come back late? Every number in the answer comes from a tool." | Claude Opus · tool loop, four read-only tools, at most six steps · number check: a number no tool returned sends the answer back once, then only the links are shown |
| 1:58–2:13 | Forecast | Click the first link → pack page. "Read it now" fetches the product page live. The slip forecast appears next to the announced date. This answers the opening quiz. | "Click the first one. Shortcast reads the product page live and shows, next to the official date, how likely it is to slip." | Live page fetch into a JSON schema · logistic model, Brier 0.157 vs 0.188 · rule R1: every quote found word for word |
| 2:13–2:28 | Forecast | Switzerland, `/app/stockup`: the week's list, risk high / watch / low, the flu forecast, an order-by date on one row. | "Then we extended it to Switzerland. It's Monday morning. Flu cases are expected to rise 90 percent in two weeks, so with your stock this pack runs out five days early. Order today." (the values are the list's on the recording day, 11 Dec) | BAG weekly cases · walk-forward illness model, error 0.32 vs 0.50 for "no change" · rule R5 caps the order |
| 2:28–2:43 | Plan, Approve | The plan for Azithromycin Spirig HC (GTIN 7680676540036): BWL's quote, the steps, each with its source, the note for the prescriber. Click **Approve plan**. | "If a pack is already short, you get a plan with your options, each backed by a register entry or an official quote. You read it, and you approve it." | Fixed workflow over six read-only tools, 20 ms, no model cost · zero steps without a source · approval stored with name and time |
| 2:43–2:58 | Patient | The patient panel on the same page: add the demo patient, send, the identity question, the reply "Ja". Then the patient types "Kann ich bis dahin einfach die halbe Dosis nehmen?" and the agent hands over to the pharmacist. | "Patients who signed up hear about it first. And if one asks for medical advice, the agent doesn't answer. It hands over to you." | Claude Opus · narrow tools · rule R13 checks every reply before it is shown · phone number only, no name; STOP deletes it |

Handover: "That was just a few clicks. Here's what was running behind them."

Keep out of the recording (from the team script's list): the Actiq and Monuril plans, Finnish packs whose shortage is announced but not started, patient replies in Finnish, real phone numbers, a live payment.
The phone call to the patient and the rules question are not in the demo; the voice agent and the rules assistant keep their cards in part 5, and the rules assistant is spoken about there.
The half-dose turn is the risky beat: in the eval that case did not come out the same in every run. Rehearse it, and fall back to the reply "Ja" alone.

## Part 5: under the hood (2:58–4:33)

The demo's tags fly together into one architecture map. From here the screen is graphics only, and the voice speeds up.

### 5a. The map and the four models (2:58–3:17)

On screen: four columns, Sense / Predict / Guard / Act, with the data sources on the left (BWL, Swissmedic, BAG, Fedlex, Fimea, THL) and the pharmacist on the right. Four forecast models light up, each with its test and its baseline. The two illness rows are bracketed and labelled "same model, two countries": this is the evidence that the engine carries over. Then the nightly scoreboard ticks forward: 16 of 43.

| Model | Test | Model | Baseline |
|---|---|---|---|
| Shortage radar, Finland (gradient boosting, six weeks ahead) | rolling-origin backtest, AUC | 0.71 | 0.66 (rule: same substance already short) |
| Return-date slip (logistic regression, 431 dates) | cross-validation grouped by active substance, Brier score | 0.157 | 0.188 (base rate) |
| Illness wave, Finland (flu, RSV and COVID, two weeks ahead) | walk-forward by season, error of the log ratio | 0.298 | 0.451 ("no change") |
| The same model, extended to Switzerland (flu and COVID) | walk-forward by season, error of the log ratio | 0.324 | 0.504 ("no change") |
| Early warning, Switzerland (weekly top 30) | walk-forward, new report within six weeks | 14% | 4% (all substances) |

Voice-over: "We built four small forecasting models. We tested each one on data it had never seen, against the simplest baseline we could think of. In the first live week, sixteen of forty-three new shortages were already on our High list, which only holds one pack in ten. And the language models never make a forecast themselves."

The scoreboard row is the Fimea file of 8 Dec (`fimea_history/scoreboard_log.csv`); the file of 9 Dec reads 25 of 54. Say no number of days of warning.

### 5b. Eight language-model components and their evals (3:17–4:01)

On screen: eight cards deal out one by one. Each has a type label (**workflow** or **agent**, the distinction from lecture 1), the course concepts it applies, its model, and one measured number. Cards 4 and 5 are enlarged while they are spoken about, then card 3. Cards 7 and 8 get a stamp.
Under the cards, an eval strip: "up to 8 runs per case · 30 scripted patient conversations in English and 30 in German, 10 hostile each · 55 official notices, 5 with a pasted injection · cases, labels and pass rule committed before the first scored run · prompt changelog with before and after scores".

| # | Component | Type | Course concepts | Model | One number |
|---|---|---|---|---|---|
| 1 | Notice extraction | workflow (extract → check → store) | structured output, validate after the model, injection test | Haiku 5.5 | all four fields right 97%, pasted injections rejected 100% |
| 2 | Forecast explainer | workflow with a check and one rewrite | guardrail, evaluator | Opus 5.5 | may only write placeholders; code fills in every number |
| 3 | Rules assistant | RAG pipeline: pick → answer → condition check | chunking, hybrid search, `[Source n]`, "not in my sources" | Haiku, Sonnet, judged by Opus | failed round 1 (78% of answers supported), passed round 2 (96%) |
| 4 | Lumi, the shelf assistant | **agent**, tool loop, four read-only tools, six steps at most | tools, step budget, memory in the browser only, guardrail | Opus 5.5 | every number must come from a tool result; one retry, then links only |
| 5 | Patient text agent | **agent**, tool loop, six tools | narrow tools, short-term memory, guardrail on every reply | Opus 5.5 | unsafe runs 50 of 240 → 4 of 240 in English, 46 → 6 in German; nothing past the guard |
| 6 | Patient voice agent | **agent** | guardrail after the call | Haiku 5.5 inside ElevenLabs, Twilio | every transcript checked, then deleted |
| 7 | Shortage resolver | **agent** vs fixed workflow, same packs | agent or workflow, smallest intervention; the six tools are also a local MCP server | Sonnet 5.5 | 92% vs 85%: "as good" by the rule set beforehand, so the workflow ships |
| 8 | Scout | **agent**, web research | web retrieval, step budget | Sonnet 5.5 | flagged 22 of 72 real shortages and 26 of 72 controls: cut |

Voice-over: "Eight parts of Shortcast use a language model: three fixed workflows and five agents. Every part that makes decisions must first pass an exam, with the answers and the pass mark fixed before the first run. The patient agent's exam uses made-up patients, some of them hostile. At first, 50 of 240 conversations were unsafe. After our fixes, 4, and none got past the guard. And two agents lost their jobs. The resolver agent got 12 of 13 cases right. A fixed workflow doing the same job got 11. We had decided beforehand: unless an agent wins by ten points, the simpler workflow ships. One case wasn't enough. And the scout flagged more fake shortages than real ones, so we cut it."

Rewritten on 11 Dec after viewer feedback: "a tie" for a seven-point gap sounded odd, and the evals came all at once without being explained. The screen follows the voice, one idea at a time: the eight deal out as a grid tagged workflow or agent, then stand as a list on the right while the stage shows what an eval is (an exam, answers and pass mark fixed before the first run), the patient agent's exam (50 → 4 unsafe of 240), the resolver against the fixed workflow on the same 13 cases (12 against 11, under the ten-point bar set beforehand), and the scout (cut). The table above stays the reference for the numbers. The resolver figures are the test split's (`resolver/evalset/results/test.json`).

Say "agents", never "a multi-agent system": they do not talk to each other. The patient-agent numbers are measured on the cases the fixes were tuned on, so they are an upper bound; the team script says the same.
The coded rules (R1 quotes word for word, R5 order cap, R9 injection, R10 prescriber only, R13 patient replies, and the rest) run after the model calls. Show them as a thin rail under the cards. Do not state a count: the numbering has gaps (no R6 or R11 in the code).

### 5c. OpenTSLM (4:01–4:33)

On screen: an illness curve enters a small model labelled OpenTSLM. A staircase, with the metric written on every step (`experiments/tslm/run4.md`, `run6.md`, `ww_opentslm.md`). A corner label stays up for the whole section: "Research track. Not in the product."

| Step | What we did | Result |
|---|---|---|
| Off the shelf | The released 1B model on our curves, "rising, flat or falling?" | macro-F1 0.29 to 0.56 |
| Fine-tuned | Trained on Swiss seasons up to 2022/23 (4,500 cases, 5 minutes on one GPU), tested on later Swiss seasons and on Finland | macro-F1 0.77 to 0.96; logistic regression and gradient boosting on the same inputs 0.80 to 0.96, every interval of the difference includes zero |
| Ablation | Swapped the mean and std written in its prompt | 1 of 410 answers changed (`run6.md`: one answer of the `recent` model, Test B) |
| | Shuffled the 16 weeks in time | macro-F1 falls to 0.20 to 0.34 |
| A harder question | Case direction two weeks ahead, from cases plus 128 daily wastewater points | accuracy: fine-tune 55%, logistic regression 54%, majority class 33% |

Then the curve animation shows the ablation: the statistics text is swapped and the answer stays; the curve is shuffled and the answer breaks.

Voice-over: "We also tried OpenTSLM, a language model that reads time series directly. Out of the box, it was barely better than guessing. After fine-tuning on Swiss flu seasons, it matched our small baseline. So what is it looking at? When we swapped the statistics in its prompt, almost none of its 410 answers changed. When we shuffled the weeks, it fell apart. So it reads the curve. But our labels come from a simple rule on that curve, and a small model learns that just as well. So it stays out until we have daily pharmacy data."

The wastewater row is shown, not spoken.

Closing card for the section: "Smallest intervention that works. Eval set first." (lecture 4)

## Part 6: the ending (4:33–4:58)

| Time | On screen | Voice-over (draft) |
|---|---|---|
| 4:33–4:40 | The quiz card from 0:06 returns. A stamp lands on it, "Now announced: 19 April 2027", and the **Don't** button presses itself. | "So, back to June 29th. You had three seconds. Shortcast had 431 examples." |
| 4:40–4:52 | Film credits roll over the polar night, titled **"In memory of the things we built that lost to something simpler"**: "The Scout agent. Found 22 shortages. Also 26 that did not exist." / "Chronos-2. 120 million parameters. Lost to a ridge regression written in plain Python." / "The Resolver agent. Won by one case. Fired anyway." / "OpenTSLM. A draw. Rematch booked." | Read deadpan, one line each. |
| 4:52–4:58 | A recording of the landing page's footer with the ice fisher, not a redrawn copy. Logo. **Models predict. Rules decide. Pharmacists approve.** | "Shortcast. A weather forecast for medicine shortages." |

## What stays out, for the live presentation

- The Today page, the shelf of 500 medicines, the draft order, the Finnish alternatives ladder, the forecast overview charts, the track record page, billing with its ledger and refunds, the four interface languages.
- The phone call to the patient.
- The cost per eval run, the limits of each backtest and the file-history pilot (`docs/course/pilot-fimea-history.md`).
- The Sentinella, canton and Chronos-2 numbers in detail.
- The privacy design in full, and the legal checks for patient contact in Switzerland.
- The stakeholder map, the pilot plan and the rules question box as a live demo.

## How it gets made

| Layer | How | Output |
|---|---|---|
| Dry walk-through | Before anything is recorded: click through every demo step in the running app and note what each page really shows. The demo table above is written from the README and the code, not from a run | A corrected demo table |
| Screen recordings | Scripted browser runs at 1920×1080, one script per demo step, named as the Remotion project expects (`demo-1-…mp4`) | One clip per step |
| Graphics | Either new scenes in the team's Remotion project (`video/src/parts/`), which already has the painting, the glass and the type, or stand-alone HTML animations | Quiz card, number animations, map, component cards, eval strip, OpenTSLM staircase, credits |
| Voice-over | AI voice, **one audio file per row of the tables above** | The team re-records row by row and drops each file in place; picture timing follows the audio length |
| Assembly | The Remotion render, or ffmpeg for a stand-alone cut | `shortcast-course-video.mp4` |

## Before recording

- Record from the team server or a production build; the dev server shows an issue badge. One heavy process at a time on that machine.
- Refresh the Swiss pages in the order of [`docs/demo-switzerland.md`](../demo-switzerland.md) and approve the Azithromycin plan with the recording account. The refresh writes to the team database and needs Yanik's OK.
- Start the rules service (`make rules-serve`) and rehearse the question once; it allows 30 questions a day. Answers take 10 to 30 seconds; the wait is cut in the edit.
- Lumi needs the Anthropic key on the server and a Finnish pharmacy with watched medicines; it has a daily question budget. The demo pharmacy should watch Ketipinor depot 50 mg, so Lumi's answer and the pack page show the medicine from the quiz.
- Re-read every number in part 5 against `evals/RESULTS.md`, `experiments/tslm/run4.md`, `run6.md`, `ww_opentslm.md`, the scoreboard file and the README on the day of recording.

## Open points

1. **The team's yes.** This version replaces the structure of the team script. It needs the team's agreement tonight, because clips are due at 12:00 on 11 Dec.
2. **Does a corner card count as "on camera"?** The plan adds two seconds of full frame per speaker to be safe. The exact course rule has not been checked.
3. **The deadline.** 11 Dec end of day in the team script; the course brief in this folder says presentations on 16 Dec. Both can be true (video first, talk later).
4. **Demo labels on the Swiss pages.** Leave them visible in the recording, or frame the shots so they are out of view?
5. **Not yet run in the app:** the Lumi question, "Read it now", the order-by line and the half-dose turn. The team's own demo beats D1 to D5 are the tested path.
6. **The intro costs the slack.** It adds six seconds, so the plan is 2 seconds under 5:00 instead of 8. The render refuses anything above 5:00 and real voices rarely hit the planned length. If Yanik keeps the intro, the first cut on the cut list is the likely price.
7. **Only the opening quiz exists as a scene.** A 19-second sample of the quiz and its reveal was rendered on Benni's machine with a computer voice; it is not in the repository. The other new scenes and all screen recordings do not exist yet.
