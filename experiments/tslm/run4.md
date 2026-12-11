# Run 4: fine-tuning OpenTSLM on our illness curves

Asked on 6 Dec 2026: does fine-tuning make OpenTSLM a lot better on our case? Off the shelf it is not usable ([README](README.md), section "OpenTSLM on the illness curves (T4)"). Linear: ARC-59.

## Design and pass rule (committed before any model was trained)

Nothing below this heading was changed after the first training result. Anything added later is in its own section and marked as not planned.

### Two questions

1. **Is the fine-tuned model a lot better?** That is rule 1.
2. **If it is, does its time-series encoder add anything?** Both labels are computed from the 16 weekly values by a few lines of code. A model that reaches a high score has learned that rule. So the same training cases also go to two simple models, and rule 2 compares the fine-tune with them.

### Data

All cases come from the existing builder (`cases.build`), in-season weeks only (ISO weeks 40 to 20), as in the test sample. Data version 20261202.

| Part | Cases | Use |
|---|---|---|
| Train | Swiss, seasons up to 2021/22 (9,038 in the pool; 2020/21 is left out by the builder) | fitting |
| Validation | Swiss, season 2022/23 (2,046 in the pool) | picking the epoch and the input form; nothing else |
| Test A | the 110 Swiss cases of `cases.jsonl` from seasons 2023/24 to 2026/27 | reported |
| Test B | the 300 Finnish cases of `cases.jsonl` | reported; also a transfer result |

- The 600 test cases and their prediction files are not changed. The 190 Swiss test cases of seasons up to 2022/23 lie in the training period; they are not reported here and may appear in the training sample.
- No week is shared between fitting and Test A: the last training or validation window ends in 2023-W20, the first Test A window starts in 2023-W26.
- Test B is another country but the same years, so a Finnish wave and a Swiss wave of the same winter can look alike. It tests transfer to another country, not to another time.
- Per label, the training sample is balanced: 1,500 cases per class (4,500), drawn with `random.Random("20261206-run4-<label>-train")` from the pool sorted by id. The validation sample is 300 per class (900), stream `…-val`.

### Labels and models

One model per label (`recent`, `window`) and model type. Every model of a label gets the same 4,500 training cases.

| Row | What it is |
|---|---|
| OpenTSLM fine-tuned | starts from `OpenTSLM/llama-3.2-1b-tsqa-sp`; trains the encoder and the projector, the language model stays frozen (as in the published checkpoint; no LoRA). Settings are OpenTSLM's own (`model_config.py`): AdamW, learning rate 2e-4 (encoder) and 1e-4 (projector), weight decay 0.01, gradient clipping 1.0, warm-up over 3% of the steps then linear decay, batch size 4. 3 epochs, seed 20261206, one run. The TSQA trend question and answer format are unchanged for both labels; only the right answer differs. |
| Input forms | `w16` (16 raw weeks) and `w16x128` (the same weeks stretched to 128 points, the length at which the checkpoint read straight lines). Both are trained; so 4 training runs. |
| Epoch and form | The epoch with the highest validation macro-F1 is kept. Per label, the form with the higher validation macro-F1 is the reported one; the other form's test score is shown next to it. |
| `logreg` | scikit-learn `LogisticRegression(max_iter=2000)`, default otherwise |
| `gbt` | scikit-learn `HistGradientBoostingClassifier()`, defaults, `random_state=20261206` |
| Features of both | what OpenTSLM is given: the 16 values z-scored within the case, plus log10(mean + 1) and log10(std + 1) of the case. No feature is built from the label rule. |
| Existing rows | majority class, Claude Haiku and Opus, and off-the-shelf OpenTSLM, rescored on Test A and Test B from their prediction files. |

Decoding is greedy; an unparsed answer counts as wrong. Measure: macro-F1 as in `score.py`.

Existing rows on the two test sets (already known when this was written; from the prediction files of T2 and T4):

| Reader | Test A `recent` | Test A `window` | Test B `recent` | Test B `window` |
|---|---|---|---|---|
| majority class | 0.18 | 0.20 | 0.17 | 0.23 |
| claude-haiku-5-5-w16 | 0.52 | 0.85 | 0.51 | 0.79 |
| claude-opus-5-5-w16 | 0.43 | 0.90 | 0.46 | 0.86 |
| opentslm-llama-1b-sp-w16 (off the shelf) | 0.18 | 0.12 | 0.17 | 0.08 |
| opentslm-llama-1b-sp-interp64 (off the shelf) | 0.29 | 0.39 | 0.26 | 0.42 |
| opentslm-llama-1b-sp-w16x128 (off the shelf, not planned in T4) | 0.35 | 0.44 | 0.29 | 0.56 |

### Rule 1: "a lot better"

The fine-tuned model of a label passes on a test set when its macro-F1 is

- `recent`: at or above **0.56** (Claude's best on all 300 Swiss cases, and above Claude on both test sets),
- `window`: at or above **0.80** (the Gate 1 threshold).

"A lot better" is said only if all four cells pass (two labels, two test sets) for the reported form. Otherwise the cells are reported one by one.

One thing is known beforehand and will be said with the result: Claude was not trained on these cases and was asked the TSQA question, which is about the whole series, so on `recent` this is a trained model against an untrained one that was asked something else. The like-for-like comparison is rule 2.

### Rule 2: does the encoder add anything?

Per label and test set, compare the fine-tuned model with the better of `logreg` and `gbt` (better on validation). The fine-tune **adds something** only if the 95% interval of the difference in macro-F1 lies above zero (paired bootstrap over the test cases, 2,000 resamples, seed 20261206). If the interval includes zero or lies below it, the result is written as: the fine-tune shows that OpenTSLM can learn the rule, not that its encoder adds anything.

### Limits

Local RTX 4070 SUPER (12 GB) only. If a training run does not fit in 12 GB or would take more than about two hours, it is stopped and what was measured is reported. Run times are measured, not estimated.

## Results

Measured on 6 Dec 2026 on the RTX 4070 SUPER, after the section above was committed (`0421634`). `python -m experiments.tslm.run4 report` prints the tables. Test A is the 110 Swiss cases from 2023/24 on, Test B the 300 Finnish cases. Macro-F1.

| Row | Trained for | Validation | Test A `recent` | Test A `window` | Test B `recent` | Test B `window` |
|---|---|---|---|---|---|---|
| majority class | - | - | 0.18 | 0.20 | 0.17 | 0.23 |
| claude-haiku-5-5-w16 | not trained | - | 0.52 | 0.85 | 0.51 | 0.79 |
| claude-opus-5-5-w16 | not trained | - | 0.43 | 0.90 | 0.46 | 0.86 |
| OpenTSLM off the shelf, `w16` | not trained | - | 0.18 | 0.12 | 0.17 | 0.08 |
| OpenTSLM off the shelf, `interp64` | not trained | - | 0.29 | 0.39 | 0.26 | 0.42 |
| OpenTSLM off the shelf, `w16x128` | not trained | - | 0.35 | 0.44 | 0.29 | 0.56 |
| **OpenTSLM fine-tuned, `w16x128`** (reported form) | `recent` | 0.725 | **0.77** | - | **0.79** | - |
| **OpenTSLM fine-tuned, `w16x128`** (reported form) | `window` | 0.866 | - | **0.96** | - | **0.87** |
| OpenTSLM fine-tuned, `w16` | `recent` | 0.281 | 0.28 | - | 0.27 | - |
| OpenTSLM fine-tuned, `w16` | `window` | 0.212 | - | 0.28 | - | 0.25 |
| `logreg` | `recent` | 0.719 | 0.83 | - | 0.78 | - |
| `gbt` | `recent` | 0.786 | 0.80 | - | 0.83 | - |
| `logreg` | `window` | 0.859 | - | 0.96 | - | 0.84 |
| `gbt` | `window` | 0.768 | - | 0.88 | - | 0.72 |

### Rule 1: met

With the reported form (`w16x128`, the higher validation score for both labels) all four cells pass: `recent` 0.77 and 0.79 against the 0.56 needed, `window` 0.96 and 0.87 against the 0.80 needed. Fine-tuning makes OpenTSLM a lot better on our cases: from 0.35 / 0.44 / 0.29 / 0.56 off the shelf with the same input form to 0.77 / 0.96 / 0.79 / 0.87.

As said beforehand: on `recent` this compares a model trained on 4,500 labelled cases with Claude, which was not trained and was asked about the trend of the whole series. It does not show that the fine-tuned model reads curves better than Claude.

### Rule 2: not met. The encoder adds nothing that these tests can show

| Label | Fine-tune | Better simple baseline (by validation) | Test | Fine-tune | Baseline | Difference | 95% interval |
|---|---|---|---|---|---|---|---|
| `recent` | `w16x128` | `gbt` | A (n=110) | 0.77 | 0.80 | −0.03 | −0.10 to +0.04 |
| `recent` | `w16x128` | `gbt` | B (n=300) | 0.79 | 0.83 | −0.04 | −0.09 to +0.01 |
| `window` | `w16x128` | `logreg` | A (n=110) | 0.96 | 0.96 | +0.00 | −0.05 to +0.05 |
| `window` | `w16x128` | `logreg` | B (n=300) | 0.87 | 0.84 | +0.03 | −0.03 to +0.09 |

Every interval includes zero. So the result is: **the fine-tune shows that OpenTSLM can learn the rule that makes the label, not that its time-series encoder adds anything.** A logistic regression or a tree model on the same 18 numbers reaches the same score. The fine-tuned model and the baseline give the same answer on 338 of 410 test cases for `recent` and 366 of 410 for `window`.

### Cost

| Model | Training | Peak memory | Per test case |
|---|---|---|---|
| OpenTSLM fine-tune, `w16x128`, 3 epochs of 4,500 cases | 316 to 327 s of training (41 to 43 cases per second); 541 to 606 s with the three validation passes and the test pass | 4.6 GB GPU | 0.08 to 0.09 s |
| OpenTSLM fine-tune, `w16` | 272 to 281 s of training; 870 to 887 s in all | 4.2 GB GPU | 0.16 to 0.18 s |
| `logreg` | 0.1 s on the CPU | - | 0.015 ms |
| `gbt` | 0.5 s on the CPU | - | 0.02 to 0.03 ms |

It fits the 12 GB card with room, and no run came near the two-hour limit. The trained part (encoder and projector) has 2.4 million parameters; the language model's 1.2 billion stay frozen. Kept epochs: `recent` `w16x128` epoch 3 (validation 0.58, 0.67, 0.72 over the epochs, still rising), `window` `w16x128` epoch 2 (0.85, 0.87, 0.86).

### Other things the runs show

- **Length still decides.** With 16 raw points the fine-tune does not learn to answer: after three epochs most outputs are not an answer at all (261 and 316 of 410 test outputs unparsed, typical text "definite of the following answ…"). The same weeks stretched to 128 points train without trouble. This fits the probes of T4: the checkpoint only works at the lengths it was trained on, and three epochs on 4,500 cases do not change that.
- **Transfer to Finland holds.** A model trained only on Swiss cases scores as high on Finnish cases (`recent` 0.79, `window` 0.87) as on later Swiss ones. This says little about the model: the label is a rule on the curve, and the rule is the same in both countries.
- **`flat` on `recent` is the hard class for every model.** Fine-tune, Test B: 34 of 100 flat cases called falling. `gbt`: 31 of 100. Nobody confuses rising with falling more than 4 times.
- **Low counts.** Fine-tune on `recent`: 0.75 (low) against 0.79 (not low) on Test A, 0.73 against 0.83 on Test B.

### Not planned: the `recent` model trained for 8 epochs

Added after the results above were seen, because the validation score of the `recent` model was still rising at epoch 3. Same data, same settings, 8 epochs instead of 3 (the learning-rate schedule stretches with it), epoch kept by validation. `python -m experiments.tslm.run4 finetune --label recent --form w16x128 --epochs 8`.

| Row | Validation | Test A `recent` | Test B `recent` | Difference to `gbt` (95% interval) |
|---|---|---|---|---|
| OpenTSLM fine-tuned, `w16x128`, 8 epochs, epoch 6 kept | 0.801 | 0.80 | 0.83 | A: +0.00 (−0.07 to +0.08); B: +0.00 (−0.05 to +0.05) |
| `gbt` | 0.786 | 0.80 | 0.83 | |

Validation per epoch: 0.32, 0.67, 0.69, 0.75, 0.78, 0.80, 0.78, 0.80. Training took 841 s (1,458 s with validation and test), 4.6 GB. Longer training brings the fine-tune level with the tree model and no further, so rule 2 reads the same.

### What this means for the project

- For the two direction labels there is no reason to use OpenTSLM: the label is computed by code in the product already, and where a learned model is wanted, a logistic regression does the same in a tenth of a second on a CPU.
- The test that could show a use for the encoder is one where the answer is **not** a function of the input curve. That is the `cases_2w` label of the wastewater cases (direction of lab-confirmed cases two weeks later, from 128 daily wastewater points), which is the next part of this work.
