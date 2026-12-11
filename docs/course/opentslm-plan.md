# OpenTSLM for the illness wave: plan

Written 6 Dec 2026. **Status: proposal, not confirmed by the team.** It extends section 4.5 of the [transition plan](switzerland-plan.md), which lists OpenTSLM as "not planned" and names the weekly illness series as the only candidate.

Nothing in this plan has been run. The data sources, checkpoints and hardware needs below were checked on 6 Dec 2026; the run times and memory figures are estimates.

## 1. What we want to learn

Can a model from the OpenTSLM family read or forecast the weekly illness curve well enough to earn a place in Shortcast?

"Well enough" is measured against two things we already have: Claude given the same numbers as text, and our own illness model in `pipeline/surge_model.py`. Either answer is a result for the course. Lecture 4 asks for an evaluation set first and the smallest intervention that works, and OpenTSLM is the lecturers' own example in that deck.

OpenTSLM never becomes the source of a number in the app. The numbers come from code; a language model only describes them, and code checks the description.

## 2. Stages and gates

| Stage | What | Compute | Continue only if |
|---|---|---|---|
| A. Prepare | Swiss and Finnish curves, test cases with labels, Claude baseline, scoring | Laptop CPU, Claude API | — |
| B. Zero-shot reading (runs 0–3) | Pretrained OpenTSLM checkpoints answer "rising, flat or falling?" and write captions | The local RTX 4070 SUPER (12 GB) | Hugging Face access has arrived |
| **Gate 1** | Read the results table | — | — |
| C. Check-in | Show the table at the course check-in, ask the lecturers the questions in section 7 | — | — |
| D. Fine-tune (run 4, stretch) | Train on Swiss curves up to 2023, test on later Swiss curves and on Finland | Local GPU; one rented A100 if it runs out of memory | Zero-shot failed but the model runs fine, and the core items of the transition plan work |
| E. TeeMoE forecast (run 5, optional) | Forecast the next two weeks, same backtest as our model | One rented 80 GB GPU on Linux, 6–10 hours | The lecturers think it is worth a run |
| F. Product | Weekly job writes a checked caption; the explanation and the resolver agent use it | Local GPU, minutes per week | Gate 1 passed |
| G. Slides | One slide: three readers, one table, what we chose and why | — | — |

**Gate 1 thresholds (proposal).** Keep OpenTSLM as a reader if its direction macro-F1 is at least 0.80 and within 5 points of Claude, and at least 80% of its captions have the right direction with nothing invented. Otherwise report a negative result and keep the current Claude explanation.

**Expectation.** Claude on the plain numbers will probably be near the ceiling, because a short weekly curve is easy to read as text. OpenTSLM's published advantage is on long, dense sensor series. Run 4 is where it has a fair chance.

**Priority.** This track comes after the core items of the transition plan (Swiss data on screen, one forecast with a measured backtest, the RAG assistant, the eval table). Lowest priority, last first: run 5, run 4, stage F, captions (run 3).

## 3. Compute for the whole project

| Part | Needs | Where |
|---|---|---|
| Duration model, illness model, backtests | CPU, seconds to minutes | Laptop |
| Agents, extraction, explanations, eval graders, the Claude baseline here | Claude API | Anthropic credits |
| RAG embeddings (BGE-M3 or an API model) | Small; the corpus is a few hundred pages | Laptop, or the API |
| OpenTSLM runs 0–3 | A few GB of GPU memory for the 270M and 1B base models | Local RTX 4070 SUPER |
| OpenTSLM run 4 (fine-tune) | Should fit in 12 GB for the 1B model on short windows; unverified | Local; fallback one A100 on Verda |
| TeeMoE run 5 | Linux, one 80 GB GPU (H100 or A100 80 GB), roughly 150–200 GB disk, CUDA toolkit and a C++ compiler | Verda |
| App and database | — | Vercel and Supabase, as today |
| Patient contact | — | ElevenLabs and Twilio, as today |
| In production, if adopted | About 80 curves a week (26 cantons, three pathogens); no GPU when a page is served | Any small GPU, weekly |

Notes:

- **Verda** is the hackathon supporter that fits: `docs/hackathon/event.md` lists €500 of compute with code `ARCTIC-EXPRESS-2026`. Its product pages show about $2.29/h for an H100 and $1.29/h for an A100 80 GB, so run 5 costs roughly $15–25. The credit was given for the hackathon: check that the code still redeems and that course use is fine.
- **Nebius** works and costs about twice as much. **Google Colab** is a fallback for runs 0–3 only.
- The 3B Llama checkpoints are skipped locally: at full precision they do not fit in 12 GB.
- One GPU means one GPU job at a time. Only one agent uses it.

## 4. The experiment

### Data (checked 6 Dec 2026)

| | Finland | Switzerland |
|---|---|---|
| Source | THL weekly lab-confirmed cases; `pipeline/fixtures/thl_weekly.csv` | BAG infectious-disease portal, `https://api.idd.bag.admin.ch/api/v1/export/latest/<name>/csv`, no key |
| Span | 2018 week 1 to 2026 week 49 | 2013 week 1 to 2026 week 48 (data version `20261202`) |
| Series | Five pathogens, national | Flu cases (`INFLUENZA_oblig`) and COVID cases (`COVID19_oblig`), national and 26 cantons. Flu consultations (`INFLUENZA_sentinella`), national and six sentinel regions. RSV only as national sentinel lab detections (`RESPVIRUSES_sentinella`, about six years) |
| Not found | — | A weekly Mycoplasma or Strep A export. The names were guessed, so check the dashboard before ruling them out |
| Extra label | — | BAG's own `trend` column (rising, stagnant, falling): about 2,300 rows on flu cases and about 5,200 on flu consultations |

Rows to keep from a BAG export: `valueCategory=cases`, `temporal_type=iso_week`, `agegroup=all`, `sex=all`, `type=all`, and `georegion` in `CH` plus the 26 cantons.

### A case

One curve ending at week *t*: country, region, pathogen, and the weekly counts for the last 16 and the last 64 weeks. No week after *t* is in the window.

### Labels, all computed from the numbers

- **`recent`**: `growth()` from `surge_model.py`, the log ratio of the last two weeks to the two before. Rising at or above log 1.25, falling at or below −log 1.25, else flat. This is what the product needs.
- **`window`**: the fitted change of log(cases + 5) over the whole window, with the same threshold. This matches what the checkpoints were trained to answer, so it is the fair test.
- **`bag_trend`**: BAG's label, Swiss flu only.
- **`low_counts`**: a flag when the last two weeks have fewer than 50 cases (small cantons, off-season). Reported as its own group.

### Sample

300 Finnish and 300 Swiss cases for direction, balanced over the three `recent` classes, fixed seed, in-season weeks only, season 2020/21 left out as in `surge_model.py`. 60 cases for captions (30 per country): onset, growth, peak, decline, off-season, noisy small canton.

### Readers

| Reader | Input | Output |
|---|---|---|
| Majority class | — | Baseline |
| Claude, `claude-haiku-5-5` and `claude-opus-5-5` | The counts as a list of integers | (a), (b) or (c) in a fixed schema; a caption |
| OpenTSLM `tsqa` checkpoints, soft-prompt and Flamingo, on `gemma-3-270m` and `llama-3.2-1b` | The raw series | (a), (b) or (c) |
| OpenTSLM `m4` checkpoints on `llama-3.2-1b` | The raw series | A caption |

The `tsqa` checkpoints were trained on series of 64 to 512 points and on this exact question, which every reader gets word for word:

```
Given the following definitions:
Constant trend: The time series does not show any significant increase or decrease over time.
Upward trend: The time series consistently increases over time.
Downward trend: The time series consistently decreases over time.
Select one of the following answers that best describes the provided time series:
(a) This time series has a constant trend.
(b) This time series has an upward trend.
(c) This time series has a downward trend.
Only answer (a), (b), or (c).
```

In OpenTSLM's training code the series is normalised to mean 0 and standard deviation 1, the series text is `This is the time series, it has mean {mean:.4f} and std {std:.4f}.`, and the closing prompt is `Predict the Trend Answer:`. For captions the opening is `You are an expert in time series analysis.` and the closing is `Please generate a detailed caption for this time-series, describing it as accurately as possible.` Mirror these exactly.

Because 16 weekly points are shorter than anything in training, run 0 compares three inputs and picks one: 16 raw points, 16 points stretched to 64 by linear interpolation, and 64 raw points.

### Measures

- Direction: macro-F1, accuracy and a confusion matrix, against `recent` and against `window`, split by country, pathogen and `low_counts`. Unparseable answers count as wrong and are reported.
- Consistency: 50 cases, eight sampled runs each (lecture 2).
- Captions: direction right, peak mentioned when it is in the window, no number that is not in the data, usable in a pharmacist explanation. The first and third are checked in code; all four are graded by two people on 20 captions each.
- Cost: seconds per case, peak GPU memory, Claude tokens.

## 5. Next steps for agents

### Rules for every agent

1. **Linear first** (`AGENTS.md`). Check team ARC for overlap, above all with the Swiss illness port (transition plan, section 4.2), which will need the same BAG download. If someone has it, stop and tell the person you work for. Then log an issue before writing code.
2. **Work in this repo.** The Swiss work moved here from the separate `shortcast-ch` repo on 6 Dec 2026 (ARC-50). Each task gets its own branch from `origin/main` (`tslm-eval-t4`, …) in its own git worktree under `.claude/worktrees/`, so agents can work at the same time. Push the branch and open a pull request to `main`. Do not merge it yourself: Yanik or the coordinating thread merges it after rerunning the tests and the numbers. `predict_ch/` belongs to the duration model: leave it alone. `data/` and `.venv` are not in git, so a new worktree has neither: run with the main checkout's `.venv\Scripts\python` and copy the folders you need from the main checkout's `data/`.
3. **All code goes in `experiments/tslm/`.** Nothing is added to `pipeline/requirements.txt`. Import `pipeline/surge_model.py`; do not edit it.
4. **No database.** This track reads files and writes files. The `DATABASE_URL` in the main checkout's `.env` is the one Supabase project the live app reads (ARC-55): do not write to it.
5. **Downloads and outputs** go to `data/ch/idd/` and `data/tslm/`, which `.gitignore` already covers. The results table is committed in `experiments/tslm/README.md`.
6. **Secrets.** `HF_TOKEN` and `ANTHROPIC_API_KEY` are in the main checkout's `.env`. The Claude baseline runs on the Claude subscription through `claude -p`, not on the API key (`docs/DECISIONS.md`, 6 Dec). Never print or commit a key.
7. **Decisions** that are not obvious get a line in `docs/DECISIONS.md`.
8. Fable agents may hand mechanical, well-specified parts to an Opus subagent.

### Order

```mermaid
flowchart LR
  P0[P0 person: access] --> T3
  T1[T1 cases and labels] --> T2[T2 Claude baseline]
  T1 --> T4
  T1 --> T5[T5 scoring and report]
  T3[T3 GPU setup, run 0] --> T4[T4 OpenTSLM runs 1-3]
  T2 --> T5
  T4 --> T5 --> G[Gate 1]
```

T1 can start now. T2 and T5 start once T1 has fixed the case format. T3 waits for Hugging Face access. Agent 1 takes T1 then T5, agent 2 takes T2, and one agent alone takes T3 then T4 because it owns the GPU.

### P0. A person, first

- Request access on Hugging Face to `google/gemma-3-270m` and `meta-llama/Llama-3.2-1B`, and create a read token. The Llama approval is manual and may take hours, which is why Gemma is tried first.
- Put `HF_TOKEN` and `ANTHROPIC_API_KEY` in `.env`.
- Give the agents a Linear key, or do the overlap check and create the issue by hand.

### T1. Cases and labels

No GPU, not blocked. Uses the main checkout's `.venv` (Python 3.13, standard library is enough).

| | |
|---|---|
| Files | `experiments/tslm/fetch_idd.py`, `cases.py`, `test_cases.py`, `README.md` |
| Steps | 1. Download the four BAG exports of section 4 and the data version to `data/ch/idd/`. Look on the dashboard for Mycoplasma and Strep A series; if none is found, note it and go on. 2. Parse them into the same shape `parse_thl` returns (`{pathogen: {monday: cases or None}}`), per region. 3. Load the Finnish fixture with `parse_thl`. 4. Build every eligible case with its 16- and 64-week windows and the four labels of section 4. 5. Draw the two samples with a fixed seed and write `data/tslm/cases.jsonl` and `data/tslm/caption_cases.jsonl` |
| Case fields | `id`, `country`, `region`, `pathogen`, `week_end`, `w16`, `w64`, `recent`, `window`, `bag_trend`, `low_counts`, `stratum` |
| Tests | Labels on hand-made rising, flat and falling series; no value after `week_end` in any window; a missing week is handled, not counted as zero; the same seed gives the same sample |
| Done when | `python -m experiments.tslm.cases` writes both files and prints the class balance per country, and the tests pass |

Write `fetch_idd.py` so the Swiss illness port can reuse the download and the parser.

### T2. Claude baseline

No GPU. Needs `ANTHROPIC_API_KEY` and T1's case format.

| | |
|---|---|
| Files | `experiments/tslm/readers/claude_text.py` |
| Steps | 1. Send the question of section 4 with the counts as integers, one call per case, using structured output with the three answers as an enum (`messages.parse`, as in `pipeline/extract.py`). 2. Run 20 cases, print the token use, then run the rest. 3. For the caption cases, ask for a caption with the caption prompt of section 4. 4. Run the 50-case consistency subset eight times |
| Output | `data/tslm/pred_<reader>.jsonl`: `id`, `answer`, `raw`, `seconds`, `tokens`; one file per reader and input, safe to resume |
| Done when | Both Claude models have a prediction for every case and no call is repeated on a rerun |

### T3. GPU setup and run 0

Blocked on P0. One agent only.

| | |
|---|---|
| Files | `experiments/tslm/setup.md`, `experiments/tslm/readers/opentslm_common.py`, `run0.py` |
| Steps | 1. Create a separate Python 3.12 environment in `experiments/tslm/.venv` with `uv`; install the CUDA build of PyTorch that matches the driver, then `opentslm` (0.1.0). 2. Load `OpenTSLM/gemma-3-270m-tsqa-sp` with `OpenTSLM.load_pretrained` and run the README quickstart on 20 items of its own test set. It must get most of them right; if not, the setup is wrong. 3. Repeat with `OpenTSLM/llama-3.2-1b-tsqa-sp` once that access has arrived. 4. Read `QADataset._format_sample` and `TSQADataset` in the installed package and build one sample from our own counts in exactly that format. 5. Run 20 Finnish flu cases in the three input variants of section 4 and print answer against label |
| Record | Whether the install worked on Windows and what had to change, accuracy on the model's own items, peak GPU memory (`torch.cuda.max_memory_allocated`), seconds per case, and which input variant to use |
| Fallback | If the install fails on Windows (the `open-flamingo` and `wfdb` dependencies are the likely cause), try WSL2, then a Colab T4. Write down which one worked |
| Done when | `setup.md` lets a teammate repeat the install, and run 0's numbers are in the README |

### T4. OpenTSLM runs 1–3

After T1 and T3. Same agent as T3.

| | |
|---|---|
| Files | `experiments/tslm/readers/opentslm_mcq.py`, `opentslm_caption.py` |
| Steps | 1. Direction on all 600 cases with the `tsqa` checkpoints: soft-prompt and Flamingo, on each base model that loaded. Greedy decoding. Take the first `(a)`, `(b)` or `(c)` in the output; anything else is a parse failure. 2. The 50-case consistency subset, eight sampled runs. 3. Captions for the 60 caption cases with the `m4` checkpoints |
| Output | The same prediction files as T2 |
| Done when | Every checkpoint that loaded has a full prediction file, and the ones that did not load are listed with the reason |
| Run-time limit | If a checkpoint needs more than an hour on the GPU for 600 cases, cut it to 150 and say so |

### T5. Scoring and report

No GPU. Can be built against made-up prediction files while T2 and T4 run.

| | |
|---|---|
| Files | `experiments/tslm/score.py`, `captions_sheet.py`, the results section of `README.md` |
| Steps | 1. Compute the measures of section 4 for every prediction file and write `data/tslm/results.json`. 2. Print one markdown table: readers in rows; macro-F1 against `recent` and `window` per country, parse failures, consistency, seconds per case in columns. 3. For captions, check in code whether the direction words agree with `recent` and whether every number in the caption occurs in the window. 4. Write `captions.csv` for two people: case, the counts, each caption without the reader's name, four yes/no columns |
| Done when | `python -m experiments.tslm.score` rebuilds the table from the files, and the README states the Gate 1 result in two sentences |

## 6. After Gate 1, in outline

- **Run 4.** Fine-tune the soft-prompt 1B model on Swiss cases up to the 2022/23 season with `recent` as the answer. Test on later Swiss seasons and on all Finnish cases. The Finnish test is also a transfer result, like the one planned for the duration model.
- **Run 5.** One A100 80 GB on Verda, Ubuntu with CUDA, 200 GB disk. `TeeMoE.forecast` with a horizon of two weeks inside the walk-forward loop of `surge_model.backtest`. Compare with 0.298 (our model) and 0.451 (no change) on Finland, then on Switzerland.
- **Stage F.** `pipeline/tslm/` runs after the weekly illness job, writes one caption per curve next to the illness forecast, and drops any caption whose direction disagrees with the computed growth. The caption becomes one more fact for `web/lib/explain-claude.ts` and a read-only tool for the resolver agent. This needs a migration and its own Linear issue.

### Link to the early-warning design

The early-warning design (five layers, now written up in the [early-warning plan](early-warning-plan.md), whose section 8 lists who owns what) meets this plan in its layer 3, the illness waves. Nothing else in it is a time series: layers 1, 2, 4 and 5 and the onset model are tables and text, and OpenTSLM has no place there.

- **One BAG download for both.** T1's `fetch_idd.py` is layer 3's data step. One person owns it.
- **Same curves.** The eval uses the curves the stock-up list needs, so its result says something about the product.
- **Longer horizon in run 5.** Layer 3 asks for a forecast two to four weeks ahead; our model covers two. Run 5 scores TeeMoE at two and at four weeks.
- **Where a caption would show.** In stage F the checked caption is one of the "reasons" on the weekly stock-up list, next to the linked source.
- **Not a model feature.** The onset model takes the computed growth of the curve. A language model's reading of the same numbers adds nothing to it.

## 7. Questions for the course check-in

1. Which checkpoint would you use for weekly case counts, and do you expect the zero-shot `tsqa` models to transfer to 16-point series?
2. Is there a smaller or hosted way to try TeeMoE than an 80 GB GPU?
3. Is a comparison that ends with "Claude on the numbers is enough" an acceptable result for the project?

## 8. Risks

| Risk | What we do |
|---|---|
| Llama access is slow | Start with Gemma 270M; its access is requested at the same time |
| The install fails on Windows | WSL2, then Colab |
| The trained question does not fit an epidemic curve | Score against `window` as well as `recent`, and say which one the product needs |
| The track competes with the core items of the transition plan | The priority order in section 2 |
| The Verda code no longer redeems | Pay for the hours; the amount is small |

## Sources

- OpenTSLM: <https://github.com/StanfordBDHG/OpenTSLM>, paper <https://arxiv.org/abs/2510.02410>
- Checkpoints: <https://huggingface.co/OpenTSLM>
- TeeMoE: <https://huggingface.co/OpenTSLM/TeeMoE>, <https://github.com/OpenTSLM/OpenTSLM-TeeMoE>
- TSQA training questions: <https://huggingface.co/datasets/ChengsenWang/TSQA>
- BAG flu export: <https://api.idd.bag.admin.ch/api/v1/export/latest/INFLUENZA_oblig/csv>
- Verda prices: <https://verda.com/products>
