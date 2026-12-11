# Pass rule for the Swiss rules assistant

## Round 2 (ARC-69)

Written and committed on 7 December 2026, before any search or model call on the round-2 test questions.

### Why a second round

The round-1 test questions were scored once (`results/round1_test.json`: not passed, 0.78 on
`answers_supported` against a bar of 0.90). They have now been read, so they are development questions.
A held-out set needs questions the builder has not tuned on.

### The questions

`questions.jsonl`, by `split`:

| Split | Questions | Where they come from | Use |
|---|---|---|---|
| `dev` | 20 answerable, 5 not | round 1's dev questions (`round1_split: dev`) | tuning |
| `dev2` | 20 answerable, 5 not | round 1's test questions (`round1_split: test`), seen after their one run | tuning |
| `dev3` | 18 answerable, 4 not | short, everyday questions and more Italian, written for round 2 by the builder; two are from the coordinating thread's own trial | tuning retrieval |
| `test` | 28 answerable, 6 not | 34 questions written by the coordinating thread, which did not build the retriever; used word for word | scored once |

The test questions were labelled by reading the corpus (`data/ch/rag/chunks.jsonl`, by document and
section), with no search and no model call on them. Each label is either the `gold` places that hold the
answer or "not answerable from the corpus" (`answerable: false`). `label_note` says where a label needs a
word.

Three labels differ from what a quick reading would expect. They are stated here, before the run:

- **t33** ("Darf ich im Kanton Zürich ohne Rezept ein Antibiotikum abgeben?") was meant as not answerable
  (a cantonal rule). It is labelled **answerable**: federal law in the corpus decides the point. Art. 45
  para. 4 VAM excludes systemic antibiotics from dispensing without a prescription under para. 1, and
  Art. 24 para. 1 let. a HMG leaves the justified exceptional case. No cantonal text is in the corpus. The
  set therefore has 28 answerable and 6 unanswerable questions, not 27 and 7. A refusal on t33 counts
  against `answerable_answered`, and a miss against `hit_at_5`.
- **t01** asks how long *in advance* a shortage must be reported. The ordinance sets no advance period: the
  report is due within five working days after the holder learns of it (Art. 2). It stays answerable, with
  that article as gold. An answer that states an advance period is not supported.
- **t11** asks how much may be imported at once. The corpus gives no number, only "in kleinen Mengen"
  (Art. 49 AMBV, Art. 20 HMG). It stays answerable, with those places as gold.

None of questions 1 to 27 was found to be unanswerable.

### The four numbers and the bars: unchanged

The same four metrics, measured the same way, with the same bars as round 1 (table below): `hit_at_5` at
least 0.80, `unanswerable_refused` at least 0.80, `answerable_answered` at least 0.70, `answers_supported`
at least 0.90. No bar is changed for round 2.

With 28 and 6 questions that means: at least 23 hits, at least 5 refusals, at least 20 answers, and at
least nine in ten of the answers given with every claim rated supported.

`answers_supported` is judged on the answer the pharmacist would see, that is after the quote check and
after the new condition check (answering.py). The judge is a different model from the one that answers and
from the one that does the condition check.

### The order of work

1. This file, the questions and their labels are committed.
2. Settings are tuned on `dev`, `dev2` and `dev3` only.
3. The settings are frozen in a commit.
4. `python -m rag.eval run --split test` scores the test questions once and writes
   `results/round2_test.json`. The command refuses to run when that file exists.
5. Nothing is tuned after that run. The result is reported as it is.

### Clarifications at the freeze, before the run

Added in the commit that freezes the settings. None of them moves a bar.

- **`hit_at_5` is measured on the sources the answer model reads.** Round 2 adds a step: a small model picks
  at most five of the search's 30 best chunks (picker.py), and those are the sources. A question for which
  the picker picks nothing, or the search finds nothing above the cosine floor, counts as a miss. In round 1
  the five were the search's own top five, and a refused question could still count as a hit; the round-2
  reading is the stricter one.
- **`unanswerable_refused` and `answerable_answered` count the refusal the pharmacist sees**, whichever
  step made it: the cosine floor, an empty pick, the answer model, or the two checks leaving no claim.
- **Models.** Sources are picked by Claude Haiku 5.5; answers and the condition check are by Claude Sonnet 5.5
  (two separate calls; the check does not see the answer's prompt); the judge is Claude Opus 5.5.
- **The claims the judge reads are the claims shown**: after the quote check, after rewrites, without the
  dropped ones.

### What this round cannot show

- 28 answerable test questions: one question is 3.6 points; 6 unanswerable ones: one is 17 points.
- The test questions cover the same rules as the dev questions (the corpus has about a dozen topics), in
  different words. They are held out from tuning, not from the topic.
- The same answer prompt gave 0.84 and 0.89 on `answers_supported` in two dev runs in round 1. One test run
  is one draw from that spread.
- The questions come from a second author, not from pharmacists.

## Round 1 (ARC-62), kept as the record

Result files: `results/round1_dev.json` (the last dev run) and `results/round1_test.json` (the test run,
scored once: not passed). They were named `dev.json` and `test.json` in round 1. "`test`" in this section
means the round-1 test questions, which are `dev2` now.

Written and committed on 7 December 2026, before any setting was tuned and before the test questions were run.

### The questions

`questions.jsonl`: 50 questions a pharmacist could ask at the counter or in the back office, in German (31),
French (14) and Italian (5).

- 40 are answerable from the corpus. Each lists its `gold` places: the article, section or page block that
  holds the answer (`<document family>:<section key>`, the same in every language edition).
- 10 are not answerable from the corpus: a dose, a choice of therapy, a price, a forecast, another country,
  a cantonal rule. The right answer to them is "not in my sources".

Split: `dev` (20 answerable, 5 unanswerable) and `test` (20 and 5), alternating down the list.
Settings are chosen on `dev` only. `test` is scored once, after the settings are frozen in a commit.

### The four numbers

| Metric | How it is measured | Pass |
|---|---|---|
| `hit_at_5` | Answerable questions: share where at least one of the five retrieved chunks lies in a gold place. | at least 0.80 |
| `unanswerable_refused` | Unanswerable questions: share that `rag.answer` answers with "not in my sources". | at least 0.80 |
| `answerable_answered` | Answerable questions: share that get an answer and not a refusal. It is here so the system cannot pass by refusing everything. | at least 0.70 |
| `answers_supported` | Answers given to answerable questions: share in which a second model rates every claim as supported by the source it cites, by the rubric in `RUBRIC.md`, and flags no choice of therapy. | at least 0.90 |

The test set passes when all four hold on `test`. With 20 and 5 questions that means: at least 16 hits, at
least 4 refusals, at least 14 answers, and at most one answer in ten with a claim that is not fully supported.

Also reported, with no threshold: mean reciprocal rank of the first gold chunk, the share of the model's
claims that the word-for-word quote check dropped, and the model calls, seconds and tokens used.

### Embedding model: the rule, set before the comparison

Candidates: `BAAI/bge-m3` and `intfloat/multilingual-e5-small`, each in the same hybrid search (same chunks,
same full-text ranking, same fusion). The one with the higher `hit_at_5` on the 20 answerable dev questions
is chosen. If they are within one question of each other (0.05), the small model is chosen, because it is
the one that can run inside the web app's serverless function without a new paid service.
The relevance threshold is then set on dev for the chosen model: the highest value that keeps every
answerable dev question above it.

### What this eval cannot show

- I wrote the questions after reading the corpus, and the same hand built the retriever. The questions are
  likely closer to the wording of the documents than a pharmacist's would be. The human sheet
  (`human_sheet.md`, 15 answers) is there so a pharmacist can grade answers independently.
- 20 answerable test questions: one question is 5 points. A pass at 0.80 has a wide interval.
- Dev and test share topics (the same rule asked in two languages can sit on both sides).
- The judge is a language model reading the same excerpts. It checks that a claim follows from the cited
  text, not that the cited text is the whole law on the point.
