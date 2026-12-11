# Run 6: what does the fine-tuned OpenTSLM read, the curve or the numbers in its prompt?

Asked on 8 Dec 2026. Linear: ARC-85. Background: two independent fine-tunes of OpenTSLM were found to follow the mean and std that the code writes into the prompt more than the curve itself ([opentslm-usecases.md](../../docs/course/opentslm-usecases.md), section 2 and option 3 in section 4). Our run 4 fine-tune reached the same score as a logistic regression on the z-scored values plus mean and std ([run4.md](run4.md)). This run asks which of the two inputs the fine-tune's answers follow. It explains a result; it is not a use case, and nothing ships from it.

## Design and reading rule (committed before any run)

Nothing below this heading is changed after the first result. Anything added later is in its own section and marked as not planned.

### What the model is given

From `readers/opentslm_common.py` (`trend_sample`, as in OpenTSLM's `TSQADataset`) and `run4.py` (`series`, form `w16x128`):

1. The 16 weekly counts of the case are stretched to 128 points by linear interpolation.
2. The mean and the sample std of those 128 points are computed.
3. The encoder gets the 128 points z-scored with them: `(x - mean) / (std + 1e-8)`.
4. The text in front of the series is `This is the time series, it has mean {mean:.4f} and std {std:.4f}.` The rest of the prompt (the TSQA trend question and `Predict the Trend Answer:`) is the same for every case.

So the prompt holds exactly two numbers that depend on the case, the mean and the std. There are no others to treat.

### Conditions

Every condition builds the input in two separate parts: the curve that goes to the encoder (always z-scored on its own 128 points, as in step 3) and the two numbers written into the text.

| Condition | Curve (encoder) | Mean and std (text) |
|---|---|---|
| c0 unchanged | as is | as is |
| c1 curve shuffled | the 16 weekly values permuted in time, then stretched and z-scored | as is (those of the unchanged case) |
| c2 statistics swapped | as is | those of the partner case (see below) |
| c3 both | shuffled as in c1 | swapped as in c2 |
| c4 curve flat | every point set to the case's mean, so the z-scored curve is all zeros | as is |

- **c0 is exactly `trend_sample(series(case, "w16x128"))`** of run 4. A unit test checks that the c0 builder gives the same sample.
- **Shuffle.** Per case, `random.Random("20261206-run6-shuffle-<case id>").shuffle` on the 16 values. The mean and std of the 16 values do not change. The mean and std of the 128 stretched points can change a little, because interpolation between other neighbours gives other in-between points; that is why the text numbers are set explicitly to the unchanged case's numbers and not recomputed.
- **Pairing.** Within each test set separately: the case ids in file order are shuffled with `random.Random("20261206-run6-pair-<A|B>")`, and each case takes the mean and std of the next case in that order (the last takes the first's). No case is paired with itself; the pairing is the same in c2 and c3.
- **Flat.** The case's mean is the mean of its 16 values; the stretched flat line has std 0, so the encoder gets 128 zeros.

### Checkpoints, test sets, decoding

- `data/tslm/run4_ckpt_recent-w16x128.pt` scored on `recent`, `data/tslm/run4_ckpt_window-w16x128.pt` on `window` (the reported run 4 models, 3 epochs, encoder and projector of the kept epoch on top of `OpenTSLM/llama-3.2-1b-tsqa-sp`). The 8-epoch `recent` model is not part of this run.
- Test A: the 110 Swiss cases of `cases.jsonl` from 2023/24 on. Test B: the 300 Finnish cases. As in `run4.test_sets`.
- Greedy decoding, 20 new tokens, the first `(a)`, `(b)` or `(c)` is the answer, an unparsed answer counts as wrong. Macro-F1 as in `score.py`. No training.

### Simple model for comparison

The run 4 `logreg` (scikit-learn `LogisticRegression(max_iter=2000)`), refitted exactly as run 4 did on `run4_train_<label>.jsonl`, with the run 4 features: the 16 values z-scored within the case, plus log10(mean + 1) and log10(std + 1) of the 16 values. Under c1 the z-scored values are taken in the shuffled order (same permutation as for the fine-tune); under c4 they are all 0; mean and std are those of the unchanged case. Its c0 must reproduce run 4 (Test A 0.83 / 0.96, Test B 0.78 / 0.84). c2 and c3 are also run for it, since they cost nothing.

### Order

1. Condition c0 first, both checkpoints. It must reproduce run 4: Test A `recent` 0.77, `window` 0.96; Test B 0.79 and 0.87 (two decimals). If it does not, the run stops there and that is reported.
2. Then c1 to c4.

### Reading rule

- **c1.** Under c1 the labels no longer describe the input, so a model that reads the curve falls to about the majority-class score (Test A 0.18 / 0.20, Test B 0.17 / 0.23 for `recent` / `window`). Gain = macro-F1 minus the majority-class score. **If the fine-tune keeps more than half of its c0 gain under c1, it does not rely on the order of the curve.** Same rule for the logistic regression, as the check that the condition works: it does see the order (its features are the values in time order) and should fall.
- **c2.** Report the share of answers that differ from c0, with a 95% interval from a bootstrap over cases (2,000 resamples, `random.Random(20261206)`), and the macro-F1. The same share is reported for c1, c3 and c4.
- **c4.** Reported as it comes: what the model answers when the curve carries no information at all.
- There is no pass or fail. The write-up states which input the answers follow, in three or four plain sentences.

### Files

`experiments/tslm/run6.py`, this file, `experiments/tslm/test_run6.py`. Predictions go to the main checkout's `data/tslm/` as `run6_pred_<model>-<label>-<condition>.jsonl` (id, answer, raw, seconds), notes as `run6_note.json`. The `run6_` prefix keeps them out of `score.py`, which reads every `pred_*.jsonl` in that folder as a reader of the main table. Nothing existing is overwritten.

Compute is measured and reported: peak GPU memory, seconds per case, total run time.

## Results

Measured on 8 Dec 2026 on the RTX 4070 SUPER, after the section above was committed (`698ed90`). `python -m experiments.tslm.run6 report` prints the tables. Test A is the 110 Swiss cases from 2023/24 on, Test B the 300 Finnish cases. Each checkpoint is scored on its own label.

### What the fine-tune reads

**It reads the curve, not the numbers in its prompt.** Writing another case's mean and std into the prompt changed none of the 410 answers of the `recent` model and none of the `window` model; that other case's mean differed from the case's own by a factor of 6 to 8 at the median. Shuffling the 16 weeks in time takes the fine-tune from 0.77 to 0.96 down to 0.20 to 0.34, between the majority-class score and what three-way guessing scores, and a flat curve makes it answer "constant" for every case. So the earlier finding from two other fine-tunes does not hold for ours, and it does not explain why our fine-tune only ties a logistic regression: both models learned the label rule from the shape of the curve.

### Macro-F1 per condition

| Model | Condition | Test A `recent` | Test A `window` | Test B `recent` | Test B `window` |
|---|---|---|---|---|---|
| majority class | - | 0.18 | 0.20 | 0.17 | 0.23 |
| OpenTSLM fine-tuned, `w16x128` | c0 unchanged | 0.77 | 0.96 | 0.79 | 0.87 |
| OpenTSLM fine-tuned, `w16x128` | c1 curve shuffled | 0.34 | 0.30 | 0.30 | 0.20 |
| OpenTSLM fine-tuned, `w16x128` | c2 statistics swapped | 0.77 | 0.96 | 0.79 | 0.87 |
| OpenTSLM fine-tuned, `w16x128` | c3 both | 0.35 | 0.30 | 0.30 | 0.20 |
| OpenTSLM fine-tuned, `w16x128` | c4 curve flat | 0.18 | 0.12 | 0.17 | 0.08 |
| `logreg` | c0 unchanged | 0.83 | 0.96 | 0.78 | 0.84 |
| `logreg` | c1 curve shuffled | 0.38 | 0.36 | 0.30 | 0.29 |
| `logreg` | c2 statistics swapped | 0.73 | 0.89 | 0.72 | 0.80 |
| `logreg` | c3 both | 0.39 | 0.35 | 0.28 | 0.24 |
| `logreg` | c4 curve flat | 0.21 | 0.22 | 0.24 | 0.21 |

c0 reproduces run 4 exactly: the fine-tune and the logistic regression give the same answer as in run 4 on all 410 cases, for both labels.

### Reading rule for c1: share of the c0 gain over the majority class that is kept

| Model | Test A `recent` | Test A `window` | Test B `recent` | Test B `window` |
|---|---|---|---|---|
| OpenTSLM fine-tuned | 27% | 13% | 22% | −4% |
| `logreg` | 31% | 21% | 22% | 10% |

Below half in every cell, so by the rule fixed beforehand the fine-tune relies on the order of the curve. It loses at least as much as the logistic regression, which sees the values in time order by construction. What is left above the majority class (0.20 to 0.34) is about what a model scores that answers each class about equally often without reading the input; under c1 the fine-tune gives "constant" for about half of the cases (210 and 242 of 410, against 104 and 58 under c0).

### Share of answers that differ from c0 (95% bootstrap interval over cases, 2,000 resamples)

| Model | Condition | Test A `recent` | Test A `window` | Test B `recent` | Test B `window` |
|---|---|---|---|---|---|
| OpenTSLM fine-tuned | c1 | 65% (56 to 75) | 66% (57 to 75) | 70% (65 to 75) | 77% (72 to 82) |
| OpenTSLM fine-tuned | **c2** | **0% (0 to 0)** | **0% (0 to 0)** | **0% (0 to 1)** | **0% (0 to 0)** |
| OpenTSLM fine-tuned | c3 | 65% (55 to 74) | 66% (57 to 75) | 70% (65 to 75) | 78% (73 to 82) |
| OpenTSLM fine-tuned | c4 | 72% (64 to 80) | 78% (70 to 85) | 76% (71 to 81) | 89% (85 to 92) |
| `logreg` | c1 | 58% (49 to 68) | 65% (56 to 75) | 57% (52 to 63) | 62% (56 to 67) |
| `logreg` | c2 | 23% (15 to 31) | 9% (5 to 15) | 23% (18 to 28) | 12% (8 to 16) |
| `logreg` | c3 | 60% (51 to 69) | 67% (58 to 75) | 66% (60 to 71) | 74% (69 to 79) |
| `logreg` | c4 | 57% (48 to 66) | 74% (65 to 82) | 54% (48 to 59) | 71% (66 to 76) |

Under c2 one answer of the `recent` model changed (falling to flat, Test B); none of the `window` model. The logistic regression uses the two statistics more than the fine-tune does: swapping them changes 9% to 23% of its answers. Under c4 the fine-tune answers "constant" for all 410 cases with both checkpoints.

### Compute

| | |
|---|---|
| GPU | RTX 4070 SUPER, 12 GB; peak memory allocated 2.4 GB (inference only, one case at a time) |
| Per case | 0.07 to 0.11 s (greedy, 20 new tokens) |
| Fine-tune runs | 10 runs of 410 cases: 359 s of inference; wall time 69 s for c0 and 306 s for c1 to c4, both including model load (the base model was in the Hugging Face cache) |
| `logreg` | refit 0.1 s per label on the CPU, all conditions in under a second |

The card was free before and after (677 MB used by the desktop).

### What this could not check

- One fine-tuned run per label (seed 20261206), the reported `w16x128` checkpoints only; the 8-epoch `recent` model and the `w16` models were not tested.
- The two third-party fine-tunes of the research note were not rerun; why they lean on the statistics and ours does not is open. One difference is visible: our labels are a rule on the shape of the curve, and the mean and std carry little about that rule, so training had little reason to use them.
- c2 shows that the numbers in the text do not move the answers. It does not show that the language model ignores them in general; with another question they might matter.
