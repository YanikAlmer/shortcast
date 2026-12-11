# Swiss rules assistant (`rag/`)

A pharmacist asks what they may do when a medicine is short. The assistant searches official Swiss documents,
answers in the pharmacist's language, marks every statement with `[Source n]`, and shows the passage each
statement rests on. A program checks each passage word for word against its source; a statement whose passage
is not there is dropped. A second check compares each statement with the whole excerpt it cites; a statement
that left out a condition of the source is rewritten to carry it, or dropped. When the sources do not answer
the question, the answer is "not in my sources".

It quotes official guidance. It does not choose a medicine or a dose, and it is not legal advice.

Transition plan 5.2, Linear ARC-62. It becomes the `search_guidance` tool of the resolver agent (ARC-65).

**Status, 7 December 2026: the round-2 test set passed its rule.** 34 held-out questions written by the
coordinating thread, scored once: a gold passage among the sources for 26 of 28 answerable questions (0.93),
all 6 unanswerable ones refused, 26 of 28 answered (0.93), every claim rated supported in 25 of 26 answers
(0.96, bar 0.90). Round 1's test set did not pass (0.78 on that last number). See [Results](#results).

## Use

```python
import rag
rag.search("Darf ich Amoxicillin in Teilmengen abgeben?", k=5)   # list of chunks with metadata and scores
rag.answer("Darf ich Amoxicillin in Teilmengen abgeben?")        # answer, sources, checked quotes, or a refusal
```

```bash
python -m rag.ask "Wie rechne ich eine Teilabgabe in der Apotheke ab?"
python -m rag.ask --search "remise partielle facturation"     # the retrieved chunks only, no model call
python -m rag.ask --json "..."
```

`search` returns dicts with `id`, `ref`, `doc_id`, `family`, `lang`, `label` ("Art. 52a", "Ziff. 4.2"),
`heading`, `path`, `context`, `text`, `title`, `publisher`, `url`, `doc_date`, and the scores `score` (fused),
`similarity` (cosine, or None), `vector_rank`, `keyword_rank`.

`answer` returns a dict: `refused`, `reason` (`""`, `below_threshold`, `sources_do_not_answer` or
`no_checked_quote`), `answer` (text with `[Source n]` markers, or the refusal sentence), `claims` (`text`,
`source`, `quote`), `quotes` (each found word for word in its source), `sources` (the cited ones), `dropped`
(statements that failed a check), `retrieved` (the sources the answer model read, numbered as in
`[Source n]`), `note`, `usage`. These keys are the ones round 1 had; the app's rules page reads them.

Added in round 2, nothing renamed or removed:

| Key | What |
|---|---|
| `claims[].condition_check` | `ok` (passed the condition check as written), `rewritten` (rewritten to carry a condition; its `quote` is the rewrite's quote, checked word for word) or `skipped` |
| `dropped[].stage` | `quote_check` or `condition_check` |
| `revised` | one entry per rewrite: `source`, `before` and `after` (each `text`, `quote`), `why` |
| `retrieval` | `candidates` (chunks the picker read), `selected` (chunks it kept), `gate` (`""`, `similarity` or `selection`: which check refused) |
| `calls` | every model call made for the answer: `purpose`, `model`, `seconds`, `tokens` |

`search` needs the database and the embedding model (about 120 MB, downloaded once from Hugging Face, runs on
CPU) and calls no language model. `answer` also needs the `claude` command: its three or four model calls go
through `claude -p` on the Claude subscription, with `ANTHROPIC_API_KEY` removed from the subprocess
(`llm.py`).

## Sources and terms

67 documents in 25 families, fetched on 7 December 2026 in one pass, two seconds apart, with a user agent
that says what it is. `corpus.csv` lists each one: title, publisher, URL, language, document date, date
fetched, sha256, bytes, terms. The raw copies are in `data/ch/rag/raw/` of the main checkout (gitignored,
34 MB) and are not in the repository.

| Document | Publisher | Languages | Document date | Chunks |
|---|---|---|---|---|
| `kvg` Krankenversicherungsgesetz (KVG), SR 832.10 | Fedlex | de, fr, it | in force 2026-07-01 | 504 |
| `kvv` Verordnung über die Krankenversicherung (KVV), SR 832.102 | Fedlex | de, fr, it | in force 2026-10-22 | 834 |
| `klv` Krankenpflege-Leistungsverordnung (KLV), SR 832.112.31 | Fedlex | de, fr, it | in force 2026-08-01 | 382 |
| `hmg` Heilmittelgesetz (HMG), SR 812.21 | Fedlex | de, fr, it | in force 2025-01-01 | 474 |
| `ambv` Arzneimittel-Bewilligungsverordnung (AMBV), SR 812.212.1 | Fedlex | de, fr, it | in force 2025-03-15 | 280 |
| `vam` Arzneimittelverordnung (VAM), SR 812.212.21 | Fedlex | de, fr, it | in force 2026-01-01 | 320 |
| `meldestelle-vo` Verordnung über die Meldestelle für lebenswichtige Humanarzneimittel, SR 531.215.32 | Fedlex | de, fr, it | in force 2026-06-15 | 74 |
| `bag-rs-engpass` BAG circular of 29 April 2025 on reimbursement during shortages | BAG | de, fr, it | 2025-04-29 | 47 |
| `bag-rs-selbstbehalt` BAG circular of 5 December 2023 on the differentiated co-payment | BAG | de, fr | 2023-12-05 | 22 |
| `bag-alt` Arzneimittelliste mit Tarif (ALT), annex 4 KLV: general provisions, pages 2 to 6 | BAG | de, fr | 2026-07-01 | 30 |
| `bag-sl-handbuch` Handbook on the Spezialitätenliste: chapters I (shortages) and J (individual cases) | BAG | de, fr | 2025-01-01 | 30 |
| `bag-faq-einzelfall` FAQ on reimbursement in individual cases | BAG | de | none shown | 101 |
| `bag-selbstbehalt` page: differentiated co-payment, with its questions and answers | BAG | de, fr, it | none shown | 78 |
| `bag-einzelfall`, `bag-einzelfall-dringend` pages: reimbursement in individual cases | BAG | de, fr, it | none shown | 41 |
| `bag-versorgung`, `bag-sicherheit`, `bag-faq-versorgung` pages: supply of medicines | BAG | de, fr, (it) | none shown | 108 |
| `bag-alt-seite` page: ALT | BAG | de, fr, it | none shown | 10 |
| `bag-mm-art49` press release of 29 April 2025: wider reading of "emergency" in Art. 49 AMBV | BAG | de, fr, it | 2025-04-29 | 9 |
| `bwl-teilmengen-liste` list of substances for partial quantities, valid from 1 December 2026 | BWL | de, fr, it | 2026-12-01 | 3 |
| `bwl-massnahmen`, `bwl-meldestelle` pages: measures, reporting office | BWL | de, fr, it | none shown | 33 |
| `bwl-mm-teilabgabe` press release of 22 March 2023: task force recommends partial quantities | BWL | de, fr, it | 2023-03-22 | 3 |
| `bwl-faktenblatt` fact sheet: measures of national economic supply, March 2026 | BWL | de, fr | 2026-03-20 | 11 |

3,394 chunks: 1,215 German, 1,124 French, 1,055 Italian. Standing web pages show no date; the date fetched
is the only one they have. `python -m rag.corpus fedlex` asks Fedlex's SPARQL endpoint whether each law's
consolidation is still the one in force.

### Terms, as read on 7 December 2026

| Source | Terms | What we do |
|---|---|---|
| **Fedlex** (`fedlex.admin.ch`, `fedlex.data.admin.ch`) | Federal law texts are not protected by copyright (Art. 5 URG). Fedlex offers them for free download and reuse (Art. 19 PublG, Art. 48 and 49 PublV). robots.txt allows fetching. | The consolidated HTML of seven acts, found through the SPARQL endpoint. |
| **BAG and BWL** (`bag.admin.ch`, `bwl.admin.ch`) | Both sites link to the legal notice of admin.ch. It says reproducing any element needs the written consent of the copyright holder in advance. It does not forbid automated access, and both robots.txt files allow fetching. Official enactments and reports of authorities are not protected (Art. 5 URG); whether a circular or a web page counts as one has not been decided for us by anyone. | Raw copies stay private. The repository holds the manifest only. The assistant shows short quotes with the source's title and link. The database holds the chunk texts and is readable by signed-in users only. **Open point for a person: ask BAG and BWL for written consent before this is shown outside the course.** |

### Left out, and why

- **Swissmedic**: its terms forbid automated querying and our permission covers the batch-recall pages only.
  So the out-of-stock notices, the list of approved applications under Art. 9b HMG and Swissmedic's process
  description (also the copy hosted on bwl.admin.ch) are not in the corpus. This is the largest gap: what
  Swissmedic has approved for a given product cannot be answered.
- **drugshortage.ch**: not allowed, also not through a search service.
- **Cantonal pharmacists (KAV)**: `kav-apc.ch` states no reuse terms, so the KAV interpretation of Art. 49
  AMBV and its position paper are out. The BAG press release that reports the interpretation is in.
- **pharmaSuisse**: no clear licence found.
- **Cantonal law**: dispensing by doctors, cantonal permits and inspections are cantonal. Nothing cantonal is in.
- **Superseded BAG circulars** of 21 March 2023 and 2 July 2024: replaced by the one of 29 April 2025. A BAG
  page in the corpus still points to the 2023 one for the screenshot rule; the 2025 circular has the same rule.
- **SL handbook**: chapters I and J only (four pages). **ALT**: the general provisions only, not the tariff
  tables.
- **Italian**: we found no Italian edition of the 2023 circular, the handbook, the FAQ on individual cases
  and two BAG pages, and the Italian ALT was still the edition of 1 January 2026. Italian questions fall back
  to the German text there.
- BWL's explanatory report on the reporting-office ordinance, and BAG's PDF FAQ on the co-payment (the web
  page has the same questions).

## Rebuild

```bash
pip install -r rag/requirements.txt          # torch: the CPU wheel is enough
python -m rag.corpus fetch                   # downloads what is missing into data/ch/rag/raw/, one polite pass
python -m rag.corpus verify                  # sha256 of every raw copy against the manifest
python -m rag.build chunks                   # raw copies -> data/ch/rag/chunks.jsonl
python -m rag.build embed                    # -> data/ch/rag/emb_me5-small.npy (about 90 s on CPU)
python -m rag.build load                     # -> ch_rag_document, ch_rag_chunk (replaces their rows)
python -m unittest discover -s rag/tests -t .
```

`fetch` refuses any host outside `fedlex.admin.ch`, `fedlex.data.admin.ch`, `bag.admin.ch`, `bwl.admin.ch`.
A document that changed since the manifest was written is reported, not silently accepted: BAG and BWL
replace files in place (the substance list changes monthly), so a rebuild months later will differ, and the
sha256 says where.

Database: `DATABASE_URL` from the environment or the main checkout's `.env`. For development set
`RAG_DATABASE_URL` to a local Postgres with pgvector and `RAG_SCHEMA` to a scratch schema;
`store.init_scratch(dim)` creates the tables there from the migration file. Data directory: `RAG_DATA`.

## How it works

| Step | Choice | Why |
|---|---|---|
| Clean (`clean.py`) | Fedlex HTML: one section per article, paragraph numbers kept, footnotes removed. PDFs (pypdf): sections on numbered headings ("4.4.1 Apotheken", "FAQ 12:"), repeated page headers and page numbers removed, words split at line ends joined. Web pages: sections on h2 to h4; tables of contents, link lists and contact boxes dropped. | A citation should name the article or section a pharmacist can look up. |
| Chunk (`chunk.py`) | One section is one chunk when it fits 1,600 characters. A longer one is cut at paragraph boundaries; each further part repeats the last paragraphs of the part before (up to 300 characters). | Sizes 800 and 2,400 scored lower on dev (table below). The overlap keeps a rule that spans a cut whole in one part. |
| Metadata | Document, family, language, title, publisher, URL (for Fedlex the article's anchor on fedlex.admin.ch), document date, section key and label, heading, the headings above. A context line ("KVG ... > Art. 52a Substitutionsrecht") is embedded and indexed with the text. | Questions name the law and the article. |
| Embed (`embed.py`) | `intfloat/multilingual-e5-small`, 384 dimensions, normalised, on CPU. | Chosen on dev by a rule written beforehand; see below. |
| Store (`store.py`, migration 0021) | Postgres: `vector(384)` with an HNSW index, and a `tsvector` built with the chunk's own language dictionary (german, french, italian). | The project's database; no new service. |
| Search (`retrieval.py`) | The question's language is guessed from its function words. Each document is searched in one edition: the question's language if there is one, else German, French, Italian. Top 40 by cosine and top 40 by full-text rank (the question's word stems joined with OR) are merged by reciprocal rank fusion, k = 60. | One edition per document keeps an article from filling the list three times. Ranks are merged because a cosine and a ts_rank are not on one scale. |
| Floor (`retrieval.above_floor`) | If the best cosine among the 30 best chunks is under 0.80, the answer is "not in my sources" and no model is called. | It stops "hallo" and the weather. It is not the relevance check: see "The threshold" below. |
| Pick (`picker.py`, round 2) | Claude Haiku 5.5 reads the 30 best chunks and picks at most five that hold the rule asked about. They are the sources, numbered in the order picked. No pick: "not in my sources", no answer call. | The right passage is in the top 30 far more often than in the top 5. Reading beats rank arithmetic: see "Round 2: retrieval". |
| Answer (`answering.py`) | Claude Sonnet 5.5 through `claude -p` gets the question and the numbered sources and returns claims: a statement, a source number and a quote. JSON schema enforced. It may answer "not answerable". | The model's own chance to say the sources do not cover the question. |
| Quote check (`quotes.py`) | Each quote must be a substring of its source's text after normalising Unicode form, quotation marks, dashes and white space; at least 25 characters. A passage in quotation marks inside a statement is checked the same way. A claim that fails is dropped. | "Word for word" is decided by code, not by the model. |
| Condition check (`review.py`, round 2) | Claude Sonnet 5.5, in a separate call, compares each claim with the whole excerpt it cites: `ok`, `rewrite` or `drop`. A rewrite must bring a quote, which the quote check verifies in code. The rewritten claims are then checked once more in a new call; only `ok` passes, anything else is dropped. If no claim is left the answer is a refusal. | The quote check cannot see what a claim leaves out. See "Round 2: claims keep their conditions". |

### Embedding model

Rule, written in `evalset/PASS_RULE.md` before the comparison: the higher hit rate in the top 5 on the 20
answerable dev questions wins; within one question, the small model wins, because it can run inside the web
app's serverless function without a new paid service.

| Model | Dimensions | Embedding the corpus on CPU | Hybrid hit@5 (MRR) | Embedding only | Full text only |
|---|---|---|---|---|---|
| `intfloat/multilingual-e5-small` | 384 | 85 s | **0.90** (0.63) | 0.80 (0.58) | 0.70 (0.32) |
| `BAAI/bge-m3` | 1024 | 11 min 50 s | **0.90** (0.61) | 0.90 (0.67) | 0.70 (0.32) |

A tie in hybrid search, so the small model was chosen. What the table also shows: on its own BGE-M3 is the
better retriever (0.90 against 0.80), and the fusion with full-text search is what brings the small model
level. BGE-M3 also separates unanswerable questions better: four of the five unanswerable dev questions
score below every answerable one, by 0.04 to 0.11; with the small model the same four are below by 0.006 to
0.02.

How the web app can embed a question later (decision in `docs/DECISIONS.md`):

- A hosted API with the keys we hold does not exist. The Hugging Face Inference API answered HTTP 402 for
  both models with our `HF_TOKEN` (it needs paid credits). Anthropic has no embeddings API.
- The small model as ONNX (about 120 MB, quantised) can be loaded by transformers.js in a Node function on
  Vercel. **Not tested in this PR.** BGE-M3 (2.2 GB) cannot.
- For the course demo, `rag.search` runs in Python on the laptop next to the app.
- Without any embedding, `search(..., mode="keyword")` still works: 0.70 on dev.

### Chunk size (dev, hybrid, small model)

| Max characters | Chunks | hit@5 | MRR |
|---|---|---|---|
| 800 | 5,047 | 0.80 | 0.54 |
| **1,600** | 3,394 | **0.90** | 0.63 |
| 2,400 | 3,058 | 0.85 | 0.61 |

## Results

Two rounds. Each had its questions, labels and pass rule committed before any run on its test questions, its
settings frozen in a commit, and its test set scored once. The four bars are the same in both.

| Metric | Pass at | Round 1 test (25 questions, by the builder) | **Round 2 test (34 questions, by the coordinating thread)** |
|---|---|---|---|
| `hit_at_5`: a gold place among the sources | 0.80 | 0.90 (18 of 20) | **0.93** (26 of 28) |
| `unanswerable_refused` | 0.80 | 1.00 (5 of 5) | **1.00** (6 of 6) |
| `answerable_answered` | 0.70 | 0.90 (18 of 20) | **0.93** (26 of 28) |
| `answers_supported`: every claim rated supported by the judge | 0.90 | 0.78 (14 of 18) | **0.96** (25 of 26) |
| Mean reciprocal rank | none | 0.64 | 0.91 |
| **Pass rule** | all four | **not passed** | **passed** |

### Round 2 (ARC-69)

Questions, labels and pass rule: commit `a059682`. Settings frozen: commit `6710abe`. Then
`python -m rag.eval run --split test`, once, on 7 December 2026 (`evalset/results/round2_test.json`).

The round-2 pipeline on every question set (dev sets were tuned on; they are not evidence):

| Metric | Pass at | dev (round 1's dev, 25) | dev2 (round 1's test, 25) | dev3 (short and Italian, 22) | **test (34)** |
|---|---|---|---|---|---|
| `hit_at_5` | 0.80 | 0.95 (19 of 20) | 0.95 (19 of 20) | 0.89 (16 of 18) | **0.93** (26 of 28) |
| `unanswerable_refused` | 0.80 | 1.00 (5 of 5) | 1.00 (5 of 5) | 1.00 (4 of 4) | **1.00** (6 of 6) |
| `answerable_answered` | 0.70 | 0.95 (19 of 20) | 1.00 (20 of 20) | 0.89 (16 of 18) | **0.93** (26 of 28) |
| `answers_supported` | 0.90 | 1.00 (19 of 19) | 1.00 (20 of 20) | 1.00 (16 of 16) | **0.96** (25 of 26) |
| Mean reciprocal rank | none | 0.93 | 0.95 | 0.83 | 0.91 |
| Claims rewritten by the condition check | none | 11 of 72 | 16 of 90 | 10 of 69 | 15 of 120 |
| Claims dropped by the condition check | none | 0 | 3 | 0 | 3 |
| Claims dropped by the quote check | none | 0 | 0 | 0 | 1 |

The same questions before round 2, for comparison: round 1's pipeline scored 0.90 / 1.00 / 0.90 / 0.94 on dev
(the last of four tuning runs) and 0.90 / 1.00 / 0.90 / 0.78 on what is now dev2 (its one test run).

What happened on the round-2 test set:

- **The judge rated 115 of 116 shown claims "supported" and one "partly".** That one (t04) quoted Art. 38a
  para. 7 KLV correctly and explained "paragraph 1" as the higher co-payment. The excerpt it cited does not
  contain paragraph 1, so the explanation is not in it; the claim's bracket also left out "nachweisbar". The
  condition check had passed the claim.
- **Two answerable questions were refused.** t01 asks how long *in advance* a shortage must be reported. The
  ordinance sets no advance period (five working days after learning of it), and the answer model said the
  sources do not answer the question, with the right article among its sources. t11 asks how much may be
  imported at once. The corpus says only "in small quantities"; the picker picked nothing. Both labels were
  written before the run and both refusals count against `answerable_answered`.
- **Two misses**: t11, and t16 (prior approval for a medicine not on the SL), where the picker took the
  handbook's sections on the individual case and not Art. 71b or 71d KVV. The question was answered from
  those sections and the answer was rated supported.
- **All six unanswerable questions were refused**: four by an empty pick, two by the answer model.
- **t33** (antibiotic without prescription in Kanton Zürich), which the brief meant as unanswerable and the
  labels made answerable: answered from Art. 45 para. 4 VAM, rated supported.
- By language: German 17 of 19 hits, French 6 of 6, Italian 3 of 3.

One test run is one draw. Round 1 showed 0.79 to 0.94 on `answers_supported` across four dev runs of nearly
the same prompt. Round 2's four runs lie between 0.96 and 1.00; that is a narrower spread on more answers
(81 in all, one partly supported claim), not a proof.

#### Round 2: claims keep their conditions

Every one of round 1's five faulty claims had a correct quote. The quote check proves the passage exists; it
does not see that the sentence around it is broader than the passage. `review.py` adds the check that reads:

1. One call: each claim next to the whole excerpt it cites. Verdict `ok`, `rewrite` or `drop`.
2. A rewrite must bring a quote. `quotes.check_claim` verifies it word for word, as for a first claim.
3. A second call reads only the rewritten claims, without being told they are rewrites. `ok` passes,
   anything else is dropped. No second rewrite.

**Rewrite, not drop.** The claims that lost a condition were the ones that answered the question. Dropping
them leaves the answer without its main statement, or turns it into a refusal, although the source holds the
rule. Drop remains what happens when the repair cannot be verified.

Tried on 92 stored round-1 answers that already had the judge's verdicts (dev only: round 1's four dev runs
and its test run), then re-judged:

| Checker | Of 16 partly supported claims: rewritten / dropped / missed | Of 326 supported claims: rewritten / dropped | Answers fully supported, before to after |
|---|---|---|---|
| Claude Haiku 5.5 | 5 / 8 / 3 | 55 / 23 | 0.85 to 0.91 |
| **Claude Sonnet 5.5** | 12 / 2 / 2 | 30 / 11 | 0.85 to 0.95 |

Sonnet was chosen. The check is strict: it rewrites about one claim in eight that the judge would have let
pass, usually to add a condition from the same paragraph, and it drops a few correct claims (3 of 120 on
test). That is the price; a pharmacist loses a sentence, not a rule.

What it does not catch: a claim that explains a cross-reference from outside the excerpt (t04), and anything
that would need a second chunk to see.

#### Round 2: retrieval for short questions and Italian

The finding that decided it: on the 58 answerable dev questions the hybrid search has a gold passage in its
top 30 for 54, and in its top 5 for 43. The passages are found; they are ranked too low. Short questions in
everyday words and Italian questions lose most (dev3: 7 or 8 of 18 in the top 5; Italian 6 of 12).

Everything below was measured on the dev questions only (dev, dev2, dev3; 58 answerable), same chunks, same
embedding model:

| Tried | Gold passage among the five | Italian (12) |
|---|---|---|
| Round 1 search (cosine and full text, fused by rank) | 43 of 58 | 6 |
| Fusion weights 2:1 either way, 20 or 60 candidates, RRF constant 10 or 30 | 43 to 44 | 6 to 7 |
| Cosine only / full text only | 42 / 37 | 8 / 5 |
| Also searching every language edition, mapped back to the question's edition | 44 | 6 |
| The question rewritten by a model into official German (for French and Italian a cross-language second query), fused | 41 | 6 |
| The question rewritten by a model into official wording in its own language, fused as two more rankings | 45 | 8 |
| Both rewrites together, with several weights and constants | 42 to 46 | 6 to 8 |
| **A model reads the 30 best chunks and picks at most five** (Haiku, about 2 s) | **54** (53 with 20 chunks) | **11** |

The rewrites help the short questions (dev3 from 8 to 11 or 12 of 18) and cost long ones (dev and dev2 from 35
to 34 with one rewrite, to 31 with both, of 40): a rewritten question pulls its own neighbours into the fusion. The picker does not have that trade, and
it was chosen. The two examples from the coordinating thread's trial, "Wer bezahlt den Import eines nicht
lieferbaren Arzneimittels?" and "Posso dispensare quantità parziali di un antibiotico?", moved from no gold
passage in the top five to rank 1.

Still missed on dev after the picker: questions whose gold passage is not in the top 30 at all (the order of
alternatives asked in French and Italian; "auseinzeln"; "Darf der Arzt selber importieren?").

#### The threshold

The coordinating thread's observation holds: with this embedding model the cosine does not separate. Best
similarity on dev: unanswerable questions 0.83 to 0.88, answerable ones 0.80 to 0.91. Round 1's threshold of
0.85 refused two answerable test questions and would refuse six of the short dev questions.

What refuses now, in order:

1. **A cosine floor of 0.80** (the round-1 rule on all dev questions: the highest value that keeps every
   answerable dev question above it). It stops "hallo" (0.78) and the weather (0.79) before any model call.
   It does not stop a dose question, and not every off-topic input either (a recipe scored 0.82).
2. **The picker.** No passage picked: "not in my sources". Four dev runs: no pick for 10 to 12 of 14
   unanswerable questions, and for none of 58 answerable ones. On test: 4 of 6 unanswerable, and one
   answerable question (t11).
3. **The answer model's own "the sources do not answer this"**, which caught the rest (2 of 6 on test).

So the real nets are two model judgements, not the similarity score. The floor only saves calls.

`retrieval.relevant()` keeps round 1's 0.85 as its default. The resolver's `search_guidance` tool calls it on
`rag.search` results, without the picker, and was scored with that value; changing it is the resolver's call.
What is said above about 0.85 applies there: it turns away short answerable questions.

#### Cost and time

One answer now makes three or four model calls: pick, answer, condition check, and a second check when a
claim was rewritten (14 of 26 answers on test). Model time per answer given, on test: 17.7 seconds on
average, 32 at most (round 1: about 12). The app's rules page waits 60 seconds.

Round 2 in total, all through `claude -p` on the subscription, `ANTHROPIC_API_KEY` removed: 1,173 calls,
about 5,600 seconds of model time, 9.6 million tokens recorded (the 108 judge calls of the condition-check
trial were not metered). Of that: the test run 129 calls, 659 seconds, 1.14 million tokens, 229 seconds of
wall time; the three dev runs 270 calls and 2.35 million tokens; the picker trials 288 calls; the two
condition-check trials 293 calls plus their re-judging; the rewrite trial 72 calls. Most tokens are cache
writes of print mode's own fixed prompt.

`evalset/human_sheet.md` holds 15 round-2 answers (test questions first) with each claim, its quote and its
source, and boxes for a pharmacist to grade. Nobody has graded it yet.

`rag/eval.py` exposes `run(limit=None) -> {"set", "cases", "metrics", "notes"}`. It scores dev questions and
refuses to score the test questions a second time. The shared eval table (`make eval`, ARC-63) does not call
it: its two rows for the rules assistant are read from `round1_test.json` and `round2_test.json`.

### Round 1 (ARC-62), kept as the record

Questions, split, pass rule and rubric were committed before any setting was tuned (`evalset/`, commit
`b719198`). Settings were frozen in commit `c617754`; then the test questions were run, once.
50 questions: 40 answerable with the right place marked, 10 not answerable; German 31, French 14, Italian 5.

| Metric | Pass at | Dev (25 questions) | Test (25 questions) |
|---|---|---|---|
| `hit_at_5`: a gold place among the five chunks | 0.80 | 0.90 (18 of 20) | **0.90** (18 of 20) |
| `unanswerable_refused` | 0.80 | 1.00 (5 of 5) | **1.00** (5 of 5) |
| `answerable_answered` | 0.70 | 0.90 (18 of 20) | **0.90** (18 of 20) |
| `answers_supported`: every claim rated supported by the judge | 0.90 | 0.94 (17 of 18) | **0.78** (14 of 18) |
| Mean reciprocal rank | none | 0.63 | 0.64 |
| Claims dropped by the quote check | none | 1 of 70 | 0 of 70 |
| **Pass rule** | all four | passed | **not passed** |

Dev numbers are from the last of four dev runs and were tuned on; they are not evidence. The test numbers are.

What happened on test:

- **The judge rated 65 of 70 claims "supported", 5 "partly" and none "unsupported".** The five sit in four
  answers, and one such claim fails the whole answer. In four of them the claim left out a condition that
  stands in the same passage (the duty to ship under GDP rules in Art. 49 para. 5 AMBV; "including letters c,
  d and e" in ALT 1.9; "after review by the medical-adviser service"; "in small quantities" in Art. 49
  para. 4). In the fifth the model added a sentence of its own ("the sources set no order as such").
- **Two answerable questions were refused by the threshold** (best similarity 0.8495 and 0.8456 against
  0.85). Both were about partial quantities, which the corpus covers.
- **Two retrieval misses**, both French: the order of alternatives (the circular's section 2 was not in the
  top five) and replacing an original by a generic.
- All five unanswerable questions were refused: three by the threshold, two by the model.

The same prompt gave 0.84 and 0.89 on two dev runs, and a stricter one 0.79, before the final one gave 0.94:
with 18 answers, one answer is 5 to 6 points, and the judge and the answering model both vary between runs.
The test result of 0.78 is inside that spread. It does not show the final prompt is better than the first.

Model calls for the whole evaluation, all through `claude -p` on the subscription: 197 calls (four dev runs,
one test run, one trial), about 1,120 seconds of model time, 1.11 million tokens, of which about two thirds
are cache writes (print mode's own fixed prompt, written again on each call). One full run of 25 questions: about 39 calls, 85
seconds of wall time with four calls at once. One question from the command line: about 12 seconds.

`evalset/human_sheet.md` holds 15 answers (test questions first) with each claim, its quote and its source,
and boxes for a pharmacist to grade. Nobody has graded it yet.

Round 1's result files are `evalset/results/round1_dev.json` and `round1_test.json` (named `dev.json` and
`test.json` then). Its test questions are the `dev2` split now.

## What the corpus says, against the plan's draft ladder (5.4)

The plan's ladder: 1 same substance, strength and form under Art. 52a KVG; 2 partial quantity where the
substance is on BWL's list, another strength or form with the prescriber's agreement; 3 a foreign pack
through Art. 9b HMG or an import under Art. 49 AMBV; 4 a different medicine, prescriber decides.

1. **BAG prescribes a different order.** Circular of 29 April 2025, section 2: first a Swiss-authorised
   alternative on the SL ("anderes Präparat mit gleichem Wirkstoff, andere Dosisstärke, andere Packungsgrösse
   oder geeignete Darreichungsform, alternatives Arzneimittel"), second an imported medicine if the import is
   allowed and it arrives in time, third a **magistral preparation**. Another strength or form is in step 1,
   and the magistral preparation (ALT 1.9) is missing from the draft ladder.
2. **Art. 52a KVG is narrower than the ladder uses it.** It allows a *cheaper* medicine with the same active
   substances when the prescriber has not insisted on the original, and the pharmacist must tell the
   prescriber. It is not a general right to substitute in a shortage. The rule that a patient pays 10 and not
   40 percent when the cheaper product cannot be delivered is on BAG's co-payment page and in the circular of
   5 December 2023, with a duty to document ("Substitution nicht möglich", a screenshot of the wholesaler's
   order window).
3. **Partial quantities have no ordinance.** They are a recommendation of the task force and BWL since
   23 March 2023. The law treats the work as manufacturing (Art. 4 para. 1 let. c HMG), it is billed as a
   magistral preparation under ALT 1.10 (tariff type 410, tariff number 3060), only patient by patient and not
   in advance, and only while the substance is on the list, plus the month after it is removed. On
   1 December 2026 the list has five substances: amoxicillin, phenoxymethylpenicillin, co-amoxicillin,
   cefuroxime, levofloxacin.
4. **Art. 9b para. 2 HMG is not something a pharmacist does.** The authorisation holder applies to Swissmedic
   to sell the identical product in foreign packaging. The pharmacist's own route is Art. 49 AMBV.
5. **Art. 49 AMBV "emergency" was widened on 29 April 2025** by the cantonal pharmacists with BAG and
   Swissmedic, as an interim reading until the ordinance is revised: import and limited stock without a named
   patient. Imported stock is reimbursed under Art. 69b KVV, and for 30 more days after the Swiss product
   is back.

These are readings of the corpus by the builder, not legal advice; a pharmacist or lawyer should confirm them.

## Limits

- **A pass on 34 questions is a small sample.** One answerable question is 3.6 points, one unanswerable one
  17. The round-2 questions come from a second author, not from pharmacists, and cover the same dozen topics
  as the dev questions in other words. Nobody has graded the human sheet.
- **The checks are models.** The picker, the condition check and the judge are language models reading the
  same excerpts. Only the quote check is code. The condition check let one claim through on test that the
  judge rated partly supported, and it rewrites or drops some claims that were fine.
- **A premise the sources do not share ends in a refusal, not a correction.** "How long in advance must a
  shortage be reported?" was refused, although the ordinance's real time limit was among the sources.
- **"How much" without a number is refused.** The corpus says "in small quantities"; the picker found no
  passage that answers "how much at once".
- **The similarity score does not separate answerable from unanswerable questions** (see "The threshold").
  Refusals rest on the picker and the answer model.
- **Slower than round 1**: 18 seconds of model time per answer on average, up to 32.
- **Lists rank poorly.** "Which substances are on the list now?" missed the list itself in German (dev): the
  list is five names, and prose about the list outranks it.
- **Section labels from PDFs can be wrong.** Headings are found by numbering; a long heading is missed and its
  text is labelled with the section before (the 2023 circular's section 4 is labelled "Ziff. 3"). The quote
  and the link are still right. Some FAQ headings in the individual-case FAQ are cut.
- **BWL's French PDFs** carry a font that extracts é, è, ê as Ø, Ł, Œ; `clean.py` maps them back for French
  PDFs. A quote from these files matches the repaired text, not the bytes of the PDF.
- **Currency.** The corpus is a snapshot of 7 December 2026. The substance list changes monthly and nothing
  refreshes it yet. Laws carry their in-force date; standing web pages carry none.
- **Not in the corpus, so not answerable:** Swissmedic's decisions, cantonal rules, pharmaSuisse and tariff
  (LOA) questions, prices, and anything clinical.
- The assistant never names a substitute medicine. A question that asks for one is refused.

## Database

Migration `supabase/migrations/0021_ch_rag.sql`: pgvector in the `extensions` schema (it was not installed),
`ch_rag_document`, `ch_rag_chunk`, their indexes, row-level security (signed-in users may read, nobody writes
through the API), grants. Nothing that existed is altered. Applied to the live project on 7 December 2026 and
loaded with 67 documents and 3,394 chunks (25 MB).

## Files

| File | What |
|---|---|
| `corpus.csv`, `corpus.py` | The manifest, and fetch, verify, Fedlex currency check |
| `clean.py`, `chunk.py`, `build.py` | Raw copy to sections to chunks; the build commands |
| `embed.py`, `store.py`, `retrieval.py` | Embeddings, Postgres, hybrid search with reciprocal rank fusion |
| `picker.py` | Round 2: a small model picks the sources from the search's best chunks |
| `answering.py`, `quotes.py`, `review.py`, `llm.py` | The answer, the quote check, the condition check (round 2), the `claude -p` call |
| `ask.py`, `serve.py` | Command line; the local HTTP service for the app's rules page (ARC-68) |
| `eval.py`, `evalset/` | Questions, pass rule, rubric, results of both rounds, the human sheet |
| `tests/` | Unit tests: chunker, fusion, quote check, picker, condition check, local service (92 tests, no network, no database, no model) |

## Credits

Federal law from Fedlex (Swiss Federal Chancellery). Circulars, lists and pages of the Federal Office of
Public Health (BAG) and the Federal Office for National Economic Supply (BWL).
`intfloat/multilingual-e5-small` (MIT) and, for the comparison, `BAAI/bge-m3` (MIT), run with
sentence-transformers (Apache 2.0) on PyTorch (BSD-3). pgvector (PostgreSQL licence), psycopg (LGPL),
pypdf (BSD-3), Beautiful Soup (MIT), NumPy (BSD-3). Answers and grading: Claude Sonnet 5.5 and Claude Opus 5.5
through Claude Code print mode. Reciprocal rank fusion: Cormack, Clarke and Büttcher, SIGIR 2009.
