# OpenTSLM: is there a valid use case in Shortcast?

Written 8 Dec 2026 (ARC-84). Research only: nothing here was run. It follows the three tests on record ([plan and Gate 1](opentslm-plan.md), [run 4](../../experiments/tslm/run4.md), [wastewater](../../experiments/tslm/ww_opentslm.md)).

## The answer

**No. With the data Shortcast has today there is no valid use case for OpenTSLM, and I am fairly sure of it.** Three things point the same way:

1. **It was built for another kind of data.** OpenTSLM targets dense sensor signals (accelerometer, EEG, ECG: hundreds to thousands of points per series, several series at once) where the answer is a label a person assigned (sleep stage, activity, ECG finding). Our series are weekly counts or sparse daily samples, and every label we can build is a rule on the curve or a value from the future.
2. **Its released models do not transfer.** Each checkpoint is trained for one dataset and one prompt. The maintainers say better generalisation is for a next generation, a user reports "gibberish" on other medical streams, and an independent benchmark puts the released model at chance on physiological questions it was not trained on. So every use needs a fine-tune, and a fine-tune needs thousands of labels that a rule cannot produce. We have none.
3. **Where others fine-tuned it and compared fairly, a small model tied or won.** Four independent projects from the authors' own hackathons (oil wells, satellite telemetry, a power-plant testbed, oil prices) report the same result as our run 4 and wastewater runs: gradient boosting or a logistic regression on a few features is level with or ahead of the fine-tuned OpenTSLM.

**One use could become valid, and it needs a pharmacy:** explaining a pharmacy's own daily dispensing curves, with labels a pharmacist wrote. It is option 2 below, with what would have to be true.

**What is worth a run before 14 Dec is a neighbour, not OpenTSLM:** Chronos-2, a numeric forecasting model, zero-shot on the illness forecast (ARC-28). It fits our problem by design (weekly counts, several regions at once, covariates), its authors tested it on European flu-like-illness data, and it runs on a CPU. Plan in section 5.

What would change the answer: the "more general" OpenTSLM models the maintainers announced are released and fit a 12 GB card, or a pharmacy gives us dispensing data and a pharmacist labels it.

**How to read the sources.** Each claim says where it comes from: *paper*, *repo* (GitHub, model cards, the project site) or *third party*. **(read)** means the text was read at the source on 8 Dec 2026. **(summary)** means it comes from an automatic summary of the source or a search result and was not checked word for word; treat those numbers as second-hand.

## 1. What OpenTSLM is built for

**The paper** (Langer et al., [arXiv 2510.02410](https://arxiv.org/abs/2510.02410), Stanford and ETH Zurich among others; accepted at ICML 2026 according to the [project site](https://www.opentslm.com/)):

- **Goal.** Add time series as an input type to a small pretrained language model, so it can answer in text about raw signals. The paper files itself under "text reasoning", not forecasting, and says time-series foundation models are "primarily designed for forecasting". *Paper (read).*
- **Two variants.** SoftPrompt turns the series into tokens placed between the text tokens; its memory grows with the length and number of series. Flamingo reads the series through cross-attention; its memory stays flat ("VRAM usage of OpenTSLM-Flamingo stays constant as the number of time-series N and the sequence length L increase"). *Paper (read).*
- **Input.** The series is cut into patches; the maintainer's arithmetic in [issue 33](https://github.com/StanfordBDHG/OpenTSLM/issues/33) (10 s × 100 Hz / 4 = 250 patches) gives a patch size of 4. So 16 weekly points are 4 patches and 128 points are 32, which fits what we measured: nothing works at 16 points. The values are normalised, and the scale reaches the model only as text ("mean=61 and std=12"). The authors list this as a limitation: "our method of encoding time-series may not be optimal, as we rely on including the mean and standard deviation in accompanying texts". *Repo (read), paper (read).*
- **Tasks and data.** *Paper (read), sizes partly (summary).*

| Dataset | Series | Length | Answer | Where the label comes from |
|---|---|---|---|---|
| TSQA | 1, synthetic | 64 to 512 points (our own check, run 0) | multiple choice: trend, seasonality, outliers, volatility | the generator |
| M4-Captions | 1 | 64 to 512 | a caption | ChatGPT, shown a plot |
| HAR-CoT | 3 accelerometer axes, 50 Hz | about 128 (2.56 s) | reasoning, then one of 8 activities | the study protocol; reasoning by GPT-4o from a plot and the right answer |
| Sleep-CoT | 1 EEG channel | about 3,000 (30 s) | reasoning, then a sleep stage | a sleep technician; reasoning by GPT-4o |
| ECG-QA-CoT | 12 leads | about 1,000 each (10 s at 100 Hz) | reasoning, then an answer | cardiologists' reports; reasoning by GPT-4o |

- **What the authors claim.** The models beat text-only language models that get the numbers as text (sleep staging macro-F1 69.9 against 9.1 for a fine-tuned text-only model and 15.5 for GPT-4o on text; activity 65.4 against 60.4 and 3.0). The reason given is length: 12 ECG leads of 10 s "tokenize to 80k tokens". Five cardiologists judged the ECG reasoning correct or partly correct in 92.9% of 84 examples. *Paper (read).*
- **What the paper does not show.** No classical time-series classifier and no task-specific deep model appears among the baselines (text-only models, plot images, random), and no zero-shot result on an unseen task. *Paper (read, main text and results table; not every appendix).*
- **Limits the authors state.** The reasoning texts were made by GPT-4o, "which we have shown to perform poorly on these plots alone"; and the training "does not ensure that the model prioritizes the correct label after presenting its rationale". *Paper (read).*
- **Released models.** 52 checkpoints, one per base model, dataset and variant; no dataset is published on Hugging Face ("None public yet"). The model cards have no intended-use or limits section. *Repo (read).* The maintainer confirmed in February 2026 that only per-dataset models are released, with all-dataset models to follow "soon"; I found none. *Repo (read).*

**What the group published since.**

- **TeeMoE** ([arXiv 2609.40265](https://arxiv.org/abs/2609.40265), 30 Sep 2026, [model](https://huggingface.co/OpenTSLM/TeeMoE)): forecasting with text context and series question answering. It is a different design: a frozen 27-billion-parameter language model plus an ensemble of eight numeric forecasting models (Chronos-2, TimesFM 2.5, Moirai 2, TiRex 2 and others), about 40 billion parameters in all. Inference "targets Linux with an NVIDIA 80 GB GPU". Its own comparison table lists the 2025 OpenTSLM model far behind on both tasks (context-aided forecasting error 0.779 against 0.115; series exam 26.8% against 78.6%), and a plain large language model given the series as text matches it on the context task (Gemini 2.5 Pro 0.108, a published figure the authors quote). *Paper and repo (read).*
- **TimeRLM** ([repo](https://github.com/OpenTSLM/TimeRLM)): for long recordings (16,000 to 131,000 samples) the series is not fed to the model at all. The language model writes Python against it in a sandbox and commits an answer. *Repo (read); no results in the README, and it does not name the language model.*
- **TimeNet** ([repo](https://github.com/OpenTSLM/TimeNet)): a common dataset format, and hackathons that ask participants to fine-tune "a Temporal AI Model (e.g. OpenTSLM)". *Repo (read).*

Read together: the group's newer work puts the numbers in numeric models or in code and uses the language model for the words. That is how Shortcast is already built.

## 2. What others do with it

**Open issues and forks** ([repository](https://github.com/StanfordBDHG/OpenTSLM): 1,280 stars, 132 forks, last push July 2026, 20 open items). *Repo (read).*

- **Flamingo is broken in the released package.** Issues [48](https://github.com/StanfordBDHG/OpenTSLM/issues/48) and [54](https://github.com/StanfordBDHG/OpenTSLM/issues/54) and the unmerged fix in pull request 47 match our run 0, where the Flamingo checkpoints reached 41% on their own test items.
- **Reproduction.** [Issue 33](https://github.com/StanfordBDHG/OpenTSLM/issues/33): "I could not reproduce your reported results (Table 2 in the paper)". The maintainers answered with uploaded checkpoints and demo scripts; the thread does not say whether the reporter then succeeded.
- **Transfer.** A user in [issue 27](https://github.com/StanfordBDHG/OpenTSLM/issues/27): the ECG models "prompted with other medical data streams or only slightly different prompts than the ones used during training will consistently output gibberish even when in-context examples are provided". The maintainer's reply promises "more powerful models with better generalization across datasets".
- **Extensions people proposed**: a Chronos-2 encoder (pull request 41, open; the paper reports it lifts sleep staging in the Flamingo variant, and I could not confirm that those checkpoints are released), irregular sampling (pull request 59, open), glucose monitoring on a private dataset (pull request 44, closed unmerged).

**Papers that use it as a baseline.** *Third party; numbers (summary) unless marked.*

| Paper | How OpenTSLM was used | Result |
|---|---|---|
| [PhysioBench](https://arxiv.org/abs/2609.20836) | released 1B model, zero-shot, on ECG, PPG, EEG and sleep questions | accuracy 0.407 where random gives 0.402 (read); time-series language models "remain close to or below the random baseline in macro-F1" (read) |
| [LEAP-LLM](https://arxiv.org/abs/2611.18809) | released 3B ECG model, no further training, on two other ECG sets | AUROC 50.9 and 52.9, near chance; the ECG-specific model has 80 and 89 |
| [SLIP](https://arxiv.org/abs/2603.11950) | both variants on the paper's own five datasets | the authors' model "outperforms both OpenTSLM variants across all metrics" (read) |
| [ELF](https://arxiv.org/abs/2601.18798) | baseline on ECG-QA-CoT | best OpenTSLM F1 40.3, best ELF 61.8 |
| [TimeCap](https://arxiv.org/abs/2610.21274) (an OpenTSLM author is a co-author) | fine-tuned on wearable data with rule-made captions | captions help on 29 of 32 tasks (read); per-user AUROC 59 to 71. The captions are made by rules "with no language model in the generation loop" (read) |

**Hackathon projects that fine-tuned it and kept a fair baseline.** These are small, self-reported and not reviewed, but they are the closest thing to our own tests, and they agree with them. *Third party (read, from each README).*

| Project | Task | OpenTSLM | Simple model |
|---|---|---|---|
| [WellRead](https://github.com/RenatoGallicola/wellread) | name the fault of an oil well it has not seen, 6 sensors, 180 points | macro-F1 0.35, false alarms on 59% of normal windows | XGBoost on shape features 0.40, false alarms 9% |
| [Perigee](https://github.com/eklavyagoyal/perigee) | does a 6-hour satellite telemetry window need a person? | 75.9% | logistic regression on the same four inputs 90.2% |
| [Night Shift](https://github.com/vid-t/night-shift) | attack on a power-plant control loop, 300 s | three models voting: 51 of 82 | gradient boosting 54 of 82 ("inside chance") |
| [Noise ceiling](https://github.com/sethlei/noise-ceiling) | hidden point above or below its neighbour, monthly series | "nothing we trained beats the rule on held-out series" | the neighbour rule |

Two of them also tested what the model reads. WellRead: "When the two channels disagree, on validation the answer follows the statistics about twice as often as the signal". Night Shift: "The model relies more on the numbers our code writes next to each curve than on the curve itself." Both name what the language model adds as text (a start time, a sentence), and Night Shift adds: "We did not measure how often the sentence is right." WellRead did measure it: 62% of the written claims were fully correct.

**The neighbours.**

| Model | What it is | Fit for our problem |
|---|---|---|
| **Chronos-2** (Amazon, [model card](https://huggingface.co/amazon/chronos-2), [paper](https://arxiv.org/abs/2610.41956)) | numeric forecaster, 120 million parameters, Apache 2.0, zero-shot, quantile output, up to 8,192 points of history, several related series at once, past and known-future covariates, "both GPU and CPU inference" (read) | **Good.** This is our illness forecast as a problem type. Its authors tested weekly flu-like illness in 31 European countries and report it competitive at one week and ahead of the forecast hub's ensemble at longer horizons (summary; figures only, no table). [EpiCastBench](https://arxiv.org/abs/2605.11598), 40 epidemic datasets, ranks it and TimesFM first (read; default settings, point forecasts only). Stated limits: weak under about 10 observations; on monthly data with short history, statistical baselines may win (summary) |
| TimesFM 2.5, Moirai 2, TiRex | other numeric forecasters | Same class as Chronos-2. Not read at the source; known here only as members of TeeMoE's ensemble and from EpiCastBench. One is enough for a first test |
| TeeMoE | OpenTSLM's successor, see above | Needs an 80 GB GPU. No |
| ChatTS ([paper](https://arxiv.org/abs/2412.03104)) | language model with a series encoder, trained on synthetic series; 8B and 14B versions appear in the papers above | Same role as OpenTSLM, larger. In TeeMoE's table its uncapped forecast error is 15.4 against 0.32 capped, which means some outputs are far off (read). Too large for our card at full precision. No |
| Time-LLM and similar | a language model reprogrammed to forecast | Tan et al., [NeurIPS 2024](https://arxiv.org/abs/2406.16964): removing the language model or replacing it with one attention layer gave the same or better accuracy (summary). No |
| A plain language model with the numbers as text | what Shortcast uses | On the [Context is Key](https://arxiv.org/abs/2410.18959) benchmark a large language model given the series and the context as text beats numeric models when the text matters, and loses to them without it; a few forecasts are off by more than five times the range (summary). Supports the split we have: numeric model for the number, Claude for the words |

**ARC-28.** The findings support it, with three changes: run it on the local machine (the Verda reason is gone and the model needs no GPU), add the Swiss series with the cantons given together, and fix the pass rule first. Section 5.

## 3. Where its strength could meet our data

OpenTSLM's real strengths are four: series too long to write as text, several series at once, an answer in words, and labels a rule cannot compute. Checked against what we have or could get:

| Data | Have it? | Long? | Several series? | A label that is not a rule or a future value? |
|---|---|---|---|---|
| Weekly cases, Finland (THL) and Switzerland (BAG, 26 cantons) | yes | 13 years is about 680 points, but only the last weeks matter and they fit in one line of text | yes | no. BAG's trend label is a rule; the future is a forecast |
| Daily wastewater, 11 plants, 4 viruses | yes | 128 used, about 1,750 available | yes | no. One candidate: the lab-method changes, known from metadata, but there are about 12 of them |
| BWL reports, Fimea history, the register | yes | events and tables, not series | no | not a series task |
| A pharmacy's own dispensing, stock and orders | **no, demo only** | yes: daily per pack, two to three years is 700 to 1,100 points | yes: sales, stock, orders, the illness curve, the shortage status | **possible**: a pharmacist's note on why a curve moved |

The first three rows are where the three tests ran, and nothing new came out of the search for them. Only the last row has the shape OpenTSLM was built for.

**What a real pharmacy would have** (general knowledge of pharmacy software, not checked with a Swiss vendor): every dispensed pack with a timestamp and whether it was on prescription, the stock per pack per day, orders and deliveries with dates, returns, and substitutions made during a shortage. That is thousands of packs with daily series over years. Per pack the counts are small (many zero days), which is the hard case for every model.

**The privacy argument.** It is real: a model on the pharmacy's own machine sends nothing out. But it argues for a *local model*, not for OpenTSLM. In Shortcast the numbers are computed by code and the language model only words them (`web/lib/explain-claude.ts` lets Claude write placeholders and never a digit). A small plain language model on the local GPU can do that wording from the computed facts, with the same check. The time-series encoder adds nothing to it, and the curves themselves never need to reach a language model.

## 4. Options, ranked

| # | Option | Data | Why a simple model or Claude on the numbers is not the obvious winner | Test, pass rule, baseline | Where it would sit | Compute | Main risk | Verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | **Chronos-2 zero-shot illness forecast** (a neighbour, not OpenTSLM) | have it | It sees all cantons and pathogens at once and was pretrained on many series; the surge model is fitted on a few hundred rows per country | Section 5. Baseline: the surge model in the same walk-forward backtest | the weekly illness job, feeding the sell-out date and the stock-up list's `illness_wave` reason | CPU or the local GPU, minutes a week | small-count cantons; it may tie, and a tie keeps the readable model | **try** |
| 2 | **Explain a pharmacy's own dispensing curves** ("why did this pack move": wave, shortage substitution, stock-out, one-off) | would need a pharmacy and a pharmacist's labels | The label is a judgement, the input is five series of 700+ points per pack, too long as text | Fine-tune on 3,000+ labelled windows; pass only if macro-F1 beats gradient boosting on hand-made features with a 95% interval above zero on held-out packs, and at least 90% of written claims pass a code check | the shelf briefing, as a reason line the pharmacist confirms | local GPU, a weekly job | the pattern in section 2: the simple model ties; and no pharmacy before 16 Dec | **maybe**, not now |
| 3 | Test what our own fine-tune reads (shuffle the curve, swap the mean and std in the prompt, as WellRead did) | have it, if the run 4 weights were kept; otherwise 10 minutes to retrain | not a use: it explains a result | Report the score drop per perturbation with intervals; no pass rule | the presentation only | local GPU, under an hour | takes the GPU and attention for one slide | **maybe**, only if the slide needs it |
| 4 | Words for a multi-series situation in the briefing (cases, wastewater, several cantons), every number checked in code | have it | it is the obvious loser: Claude with placeholders already invents no number, and OpenTSLM's captions invented theirs in 98% of cases | would need reference texts, which only Claude or a person can write, so the fine-tune could at best copy Claude | `web/lib/explain-claude.ts`, the stock-up reasons | n/a | a fluent text with wrong numbers reaches a pharmacist | **no** |
| 5 | Anomaly or regime description on the daily wastewater series | have it | the only non-rule label (lab-method change) has about 12 events; everything else is a threshold on the curve | none that can be fixed fairly with 12 events | a note on the illness reason | local GPU | no test set | **no** |
| 6 | A local reader for privacy | would need a pharmacy | see section 3: a plain local language model on computed facts does it | compare a plain local model with Claude on the existing explanation eval | the explanation step, as an on-premise mode | local GPU | not an OpenTSLM use | **no** for OpenTSLM; a fair product idea without it |
| 7 | TeeMoE for the forecast with text context (BAG bulletin text plus the curve) | have it | on its own benchmark a plain large language model matches it | same backtest as option 1 | the illness job | one 80 GB GPU on Linux, rented | cost and setup for a result Claude or Chronos-2 likely matches | **no** |
| 8 | Question answering over sales curves | would need a pharmacy | questions like "when did sales of X last double" are exact lookups | n/a | the resolver or a question box | none | a language model reading the curve gives approximate answers to exact questions | **no**: give the agent a query tool instead, as TimeRLM does |

## 5. The run worth doing before 14 Dec: Chronos-2 on the illness forecast (ARC-28)

**No OpenTSLM run deserves the time.** For one to exist, three things would have to be true: a pharmacy gives us two or more years of daily dispensing and stock data; a pharmacist labels a few thousand windows with a reason that code cannot derive; and either the simple model on hand-made features leaves clear room, or the purpose is the sentence and we have a code check for its claims. None of this can happen before 16 Dec.

The run below is small, uses data we hold, and answers a question the product has: is the illness forecast as good as a pretrained forecaster can make it?

**Question.** Does Chronos-2, with no training, forecast the two-week change in cases better than `pipeline/surge_model.py`?

**Fixed before any run** (commit this section's rule as a `docs/DECISIONS.md` line first):

- **Rows and target.** Exactly the test rows of `surge_model.backtest` in each country (Finland: THL, five pathogens; Switzerland: BAG flu and COVID, national and cantons as in E3, ARC-44), in-season weeks, season 2020/21 left out. Target as in `surge_model.target`: log((cases in weeks t+1 and t+2, plus 5) / (cases in weeks t−1 and t, plus 5)).
- **Input.** For each test week t, all weekly counts up to and including t, raw. No week after t.
- **Forecast to target.** Chronos-2's median for weeks t+1 and t+2, summed, then the same formula.
- **Variants.** `U`: each series alone. `G`: all series of the country in one call, so the model can use the others. `G` is the primary variant. `C` (Switzerland only, secondary): `G` plus the plant's wastewater as a past covariate, cut at t_end − 7 days, which is what BAG's release holds.
- **Measure.** Mean absolute error on the target, as in the existing backtest (Finland: surge model 0.298, "no change" 0.451). Secondary, no rule: the four-week horizon, direction macro-F1 on the wastewater test cases (`LR cases` has 0.51), and how often the realised two-week sum falls inside the 10% to 90% band.
- **Pass rule.** Chronos-2 `G` replaces nothing unless, in **both** countries, its error minus the surge model's error has a 95% interval entirely below zero (paired bootstrap with ISO weeks as blocks, 2,000 resamples, seed 20261206). If the interval includes zero, the result is "a pretrained forecaster ties our small regression" and the surge model stays, because its weights can be read.
- **Limits said beforehand.** Counts in the backtest are today's revised counts (the newest week grows 10 to 14% later), the same for both models. Cantons with fewer than 50 cases in two weeks are reported apart.

**Tasks for an Opus agent** (one branch, `experiments/chronos/`, nothing in `pipeline/` or `predict/` changes; Linear first, on ARC-28):

1. Add the DECISIONS line with the rule above and commit it before any model call.
2. Environment: a separate venv, `pip install "chronos-forecasting>=2.0"`; load `amazon/chronos-2` once and record the download size, load time and whether it runs on the CPU.
3. `experiments/chronos/backtest.py`: import `surge_model` for parsing, the test rows and the target; import `experiments/tslm/fetch_idd` for the Swiss series. Write one prediction row per test row and variant to `data/chronos/pred_<variant>.jsonl`, safe to resume.
4. A test that changes every value after week t and checks that no prediction for t moves.
5. `experiments/chronos/score.py`: the error table per country, pathogen and count group, the bootstrap interval, the secondary measures. Results into `experiments/chronos/README.md` and one row in `evals/RESULTS.md`.
6. State the rule's outcome in two sentences and move ARC-28.

Expected effort: half a day. Run time: minutes (a few thousand forecasts of two to four steps).

**If it passes**, integration is a separate issue: `pipeline/forecast_surge.py` gets a second forecaster behind a flag, run weekly after BAG's Wednesday release on the local machine; no model runs when a page is served. The quantiles would give the sell-out date a range. **When the model is wrong:** the job publishes the surge model's number instead whenever Chronos-2 returns nothing, or a two-week ratio outside 0.2 to 5; the page names the model that produced the number. The slip forecast is not touched (`AGENTS.md`).

## 6. What to say about OpenTSLM in the presentation

- **We tested the lecture's own example on our problem, three times, with the rules written down before each run.** Off the shelf it does not read our curves (0.35 against 0.52 for Claude Haiku). Fine-tuned it learns the rule and stops at the level of a logistic regression (0.77 against 0.83). On the one forecast where the answer is not a rule it has 0.54 against 0.56.
- **The reason is fit, not quality.** OpenTSLM is made for long, dense body signals where writing the numbers as text fails and a clinician supplied the label. A 16-week case curve fits in one line of text, and our labels are computed by code. Lecture 4's frame gives the same answer: the smallest thing that works here is a small regression.
- **Others found the same on other data.** Four independent fine-tunes with a fair baseline ended level with or behind gradient boosting; an independent benchmark has the released model at chance outside its training tasks. We can say our negative result is the common one, not a setup mistake: the one checkpoint that passed its own check reproduced the paper at 96.5%.
- **What it would take.** A pharmacy's own daily dispensing curves with a pharmacist's labels are the first data in this product with the right shape. That is the honest "future work" line.
- **Where the field went.** The same group's 2026 model pairs a large language model with numeric forecasters, and its long-series work lets the model write code against the data. Shortcast already works that way: code and small models make the numbers, Claude words them, code checks every number.
- If the Chronos-2 run is done by then: one row for it in the same table, whatever the result.

## What I could not confirm

- The Chronos-2 flu-like-illness result exists only as a figure and was read through a summary; no error numbers.
- Whether the OpenTSLM checkpoints with a Chronos-2 encoder (the paper's best sleep and TSQA rows) are released. The repository's naming scheme lists four base models without them; I saw 10 of the 52 model names.
- Whether Chronos-2 can be fine-tuned with the official package. The plan uses it zero-shot only.
- The paper's training hardware and some appendix tables; TimesFM 2.5, Moirai 2 and TiRex at their sources.
- TimeRLM's results, and which language model it runs on.
- What a Swiss pharmacy system exports. Ask a pharmacist or a vendor before planning option 2.
- The hackathon projects are self-reported and small (a few hundred to a few thousand test windows, one or two seeds).
