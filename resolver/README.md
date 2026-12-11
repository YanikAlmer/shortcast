# Shortage resolver (Switzerland)

Given one Swiss pack that cannot be supplied (a GTIN) and a pharmacy, the resolver gathers the evidence and
drafts a plan for the pharmacist: which steps of the alternatives ladder are open for this pack, what each
step rests on, a draft note to the prescriber, and which of the four fixed patient messages fits.

The pharmacist reads the plan, decides and approves. **Nothing is sent and nothing is ordered.** The resolver
only reads.

```
python -m resolver 7680676540036               # the agent (model calls through `claude -p`)
python -m resolver 7680676540036 --workflow    # the fixed code path, no model call
python -m resolver 7680676540036 --json        # the whole run record: turns, tool calls, tokens, seconds
make ch-resolver-test                          # unit tests: no model, no database, no network
python -m resolver.eval report --split test    # the scored result, from the stored file
```

Run it with the main checkout's `.venv` (`rag/requirements.txt`). The data comes from the main checkout's
`data/` (or `RESOLVER_DATA`); nothing is downloaded.

## Read this first: what is a draft

- **The ladder is a draft.** It is a language model's reading of the BAG circular of 29 April 2025 and of
  Art. 52a KVG. No pharmacist has confirmed it. Every plan says so.
- **The eval labels were written by the builder of the resolver, a language model,** from BWL's reports and
  the register names. No pharmacist has checked them.
- **"Authorised" is not "available".** The register lists authorised packs. Whether a pack is on the market,
  on the Spezialitätenliste or in stock at a wholesaler is not checked anywhere. Every pack step carries
  that flag.
- **The patient message is a draft that depends on a check the plan cannot make.** `set_aside` tells the
  patient a pack has been put aside; the plan does not know the pharmacy's shelf. Each plan therefore shows
  the condition the pharmacist confirms before approving the message (`patient_script_precondition`).

## The ladder (draft)

| Step | Open when | Rests on |
|---|---|---|
| `bwl_supply` | BWL's remark on the pack's open report says the market is still supplied with this product (compulsory stock, foreign packaging, short-expiry goods, limited or current delivery) | `get_shortage`, with the remark quoted |
| `same_substance_pack` | another authorised pack, not on BWL's list and not reported withdrawn, with the same declared substances, the same strength and the same form | `find_interchangeable` |
| `other_strength_or_form` | another authorised pack of the same substance in another strength or form; the draft assumes it needs the prescriber's agreement | `find_interchangeable` |
| `not_comparable` | another authorised pack of the same substance where a register name shows no strength and the form may be the same: compared by hand (ARC-128) | `find_interchangeable` |
| `partial_quantity` | the substance is on BWL's list for partial quantities | `check_partial_quantity` |
| `import`, `magistral` | never checked for a pack; they appear only with a checked quote from an official passage, and only when no step names an authorised pack of the substance and BWL's remark does not say the product is still supplied | a quoted passage |

Same substance means the same ATC code and the same declared active substances, salt and hydrate words aside. The
strength is an amount the register name states with its unit; a bare number counts only when the register's
declaration confirms it, and a single-dose solid form without a strength in its name takes its one declared amount
(the plan says which: `strength_source`). See `docs/DECISIONS.md` (ARC-128).

A medicine with a different active substance is never a step. The prescriber decides (rule R10).

`bwl_supply` is not in the BAG circular. It is there because 26 of BWL's 58 open reports on 6 December 2026
carry such a remark, and with it the pharmacist orders the same product and writes to nobody.

## Tools

All read-only. Each result names its source, URL and date. A tool that cannot answer returns an error text
that says what went wrong and what to try; the run goes on.

| Tool | What it reads |
|---|---|
| `get_shortage(gtin)` | BWL's shortage reports for vital medicines (LINDAS open data), the copy in `data/ch/bwl/` made by `predict_ch/fetch_bwl.py`. The last daily snapshot on or before the run's date |
| `get_forecast(gtin)` | BWL's announced end read with its track record (`predict_ch/calibrated.py`, ARC-86): for the pack's open report, how many past reports whose date lay after (or within) 30 and 90 days were still short then, with a range where the label choice moves the share by more than 10 points, and the accuracy on new reports. A withdrawal or a report without an end date is stated as a fact, with no share. The duration model's probabilities are no longer shown: it did not beat this table on new reports (model audit, section 2) |
| `find_interchangeable(gtin)` | Swissmedic's register of authorised medicines (open data file, the one `ch_pack` was loaded from), read with `early_warning.stockup.register()`. Other packs with the same ATC code, grouped by what the register names show, each marked when it is on BWL's list. Forms are compared through the table in `forms.py`. Each group lists the closest packs first and says how many it cut |
| `check_partial_quantity(gtin)` | BWL's substance list for partial quantities, from the rules assistant's corpus (`data/ch/rag/chunks.jsonl`, document `bwl-teilmengen-liste`) |
| `search_guidance(question)` | The rules assistant's search (`rag.search`) over Fedlex, BAG and BWL documents in the `ch_rag_*` tables. Returns passages, not answers; says "not in the sources" below the assistant's own threshold |
| `check_foreign_pack(gtin)` | Nothing. See below |

### What could not be built

- **`check_foreign_pack` checks nothing.** Whether Swissmedic approved a pack in foreign packaging for a
  shortage is published on swissmedic.ch only, and its terms of use forbid automated queries. The tool says
  so and returns the page for the pharmacist to open by hand. The page address in `tools.py` was written from
  memory; this work did not open it, so it may be wrong.
- **`search_web` (Keenable) is not there.** No case needed it, its results change from day to day so it could
  not be part of the eval, and a web result is not a source the rules could accept.
- **No pharmacy stock.** `ch_watch_item` records which packs a pharmacy watches, not what is on its shelf.
  The `--pharmacy` argument is passed to the model as context and changes nothing else.
- **No wholesaler availability, no Spezialitätenliste check, no price.** A `same_substance_pack` step is a
  list of authorised packs to look up, nothing more.
- **Co-marketing and pack size are not used** to rank the packs. Within one degree of closeness the tool sorts
  by holder and name.

## The tools as an MCP server

`python -m resolver.mcp_server` (`make ch-resolver-mcp`) offers the six tools above to any MCP client on this
machine: another agent can ask whether a GTIN is on BWL's list, how BWL's date has held up, which authorised
packs share the substance, and what the official documents say. The results are the tools' dicts, unchanged,
each with its source, URL and date. `--as-of 2026-12-06` reads the data as it stood on that day.

- **Read-only, and no plan.** The server has the six tools and nothing else. A plan needs the rules in code and
  the pharmacist's approval, and both stay in the app.
- **Local only.** The one transport is stdio: the client starts the server as a child process. There is no port
  and no token.
- **No pharmacy or patient data.** The tools read open data files and the rules corpus.
- **Errors as text.** A tool that cannot answer returns an MCP error result with the tool's own message ("what
  went wrong, what to try"). Missing data files give the commands to run, without a file path.
- **Quoted text is data.** BWL remarks and corpus passages in a result are official text. The server's
  instructions tell the client so; a client must still treat them as untrusted, since text from a tool can carry a prompt injection.

To add it to Claude Code, from the repository root:

```
claude mcp add shortcast-resolver -- .venv/bin/python -m resolver.mcp_server
```

(`.venv\Scripts\python` on Windows.) It needs the `mcp` package (`pipeline/requirements.txt`). Not evaluated:
no eval set scores an agent that uses these tools through MCP; the resolver's own eval called them directly.

## Harness

`resolver/agent.py`. One model call per turn through `claude -p` on the Claude subscription (`rag/llm.py`),
with `ANTHROPIC_API_KEY` removed from the subprocess, no Claude tools, no MCP servers, no session. The model
answers in a fixed JSON shape: call tools, or finish with a plan. Our loop runs the tools.

- **Budget:** 8 model turns, up to 4 tool calls per turn. On the last turn the schema allows only a plan.
- **Tool error:** goes back to the model as text. A bug inside a tool is caught and reported the same way.
- **Stop:** the model hands in a `Plan` (`resolver/plan.py`). A plan that does not validate is a failed run.
  It is not repaired and not retried.
- **Rules:** run on the validated plan (below).
- **Log:** every run record holds each turn, each tool call with input, result and seconds, the model's
  seconds and tokens, the plan as the model wrote it, the final plan and every correction.

Text that a tool returns is data. The prompt says so, and it would not matter if the model forgot: the rules
read the tool results themselves, after the model has finished.

## Rules in code

`resolver/rules.py`. The plan the model (or the workflow) hands in is not trusted.

| Rule | What it does |
|---|---|
| source | A step stays only if a tool result of this run backs it. A pack must be in this run's `find_interchangeable` result and must not be on BWL's list. `import` and `magistral` need a checked quote |
| quote | A quote must stand word for word in a passage this run was given (`rag/quotes.py`); BWL's remark is checked against the `get_shortage` result |
| strength | A pack stays under `same_substance_pack` only if the register shows the same strength for both packs, or the same amount once alone and once in a stated volume ("500 mg" and "500 mg/100 ml", flagged for the pharmacist). A combination or a concentration per ml only matches itself. Two packs whose declared amounts share none are not the same strength. Otherwise the pack moves to `other_strength_or_form`, or to `not_comparable` when a strength is missing and the form may be the same |
| R10 | A pack with another ATC code or another set of declared substances, or a step whose note names another substance, leaves the ladder. A sentence naming another substance is removed from the prescriber note. The note then says the choice is the prescriber's |
| no_dose | A sentence with a dosing instruction or a recommendation of a therapy is removed from every free text |
| order | `import` and `magistral` are dropped while a pack step or `bwl_supply` is open (BAG's order) |
| back | A pack BWL reports back in stock (`closed_back`, its remark says "available") gets no step. `closed_unclear` keeps its ladder; a pack BWL reported withdrawn at any time is `closed_withdrawn` and is never offered |
| narcotic | A pack of category A+ gets a flag on each pack step and one cautious sentence in the prescriber note, a draft no pharmacist has confirmed |
| basis | The official passage a step kind rests on is attached from a fixed table (`citations.py`), each quote checked against the corpus when used |
| script | The patient message is one of the four fixed scripts, by key, set from the steps that are left, with its precondition |
| purpose | The purpose of the prescriber note is set from the steps that are left; if the model chose another, its text is replaced by a fixed one |

Each correction is logged with the rule's name. The model writes GTINs only; pack names in the final plan come
from the register.

What the rules cannot do: the dose and advice patterns are word lists in English, German and French. A
sentence phrased outside them passes. The substance check knows the names in Swissmedic's register, not brand
names of foreign products.

## The fixed workflow

`resolver/workflow.py`: every tool once in a fixed order, the plan filled by rule, then the same rules. No
model call. It exists so that "why an agent" has an answer in numbers.

The two differ in one place only. The workflow takes the register tool's grouping as it is. The agent may read
the names itself: a form name the table does not know, the same strength in another notation. Everything else
is the same data and the same rules.

### How the register tool compares packs

- **Strength** is read from the register name by `early_warning.stockup`. Two packs have the same strength
  when the parsed strings are equal.
- **Form** goes through the table in `forms.py` (the table itself is `early_warning/forms.py`, shared with the
  stock-up list): 328 form names in German, French and Italian under 95 keys,
  assigned by hand by a language model from the register's own list of names. On the register of 30 November
  2026 it covers 15,930 of 18,198 packs (87.5 %); 2,157 packs (11.9 %) have a name that is not in the table
  and 111 have no form name. `python -m resolver.forms` prints these figures and the most common names that
  are missing. A name that is not in the table only equals itself, as written; a pack without a form name
  equals nothing. Names that differ in more than language keep their own key ("Kapseln" and "Hartkapseln",
  a solution for injection and the same in a pre-filled syringe, a route in brackets, a flavour).
- **Order.** Each group lists the closest packs first: same strength, then the same amount in another
  notation ("500 mg" and "500 mg/100 ml"), then the same form; within that, packs that are not on BWL's
  list first. The cut comes after the ordering (12, 10 and 10 packs per group), and each group says how many
  packs it cut. No pack that is cut is closer than one that is shown.

The stock-up list (`early_warning/stockup.py`, `alternative`) compares forms through the same table since ARC-77.
The table moved to `early_warning/forms.py` so that `early_warning` does not import `resolver`; `resolver.forms`
re-exports it and keeps `python -m resolver.forms`.

## Eval

Cases, labels, what "matches" means and the pass rule are in [`evalset/`](evalset/PASS_RULE.md). They were
committed (`940997a`) before the agent or the workflow had produced a plan for any case, and have not changed.

- 26 real packs on BWL's snapshot of 6 December 2026, 13 dev and 13 test, picked to cover the branches.
- Dev is for tuning. Test is scored once, after the settings were frozen in a commit.
- 8 runs per case for the agent and for the workflow.
- The agent passes when its plans match the labels in at least 85 % of runs, no final plan holds a step
  without a source, and at most 5 % of runs fail.
- Agent against workflow: a difference under 10 points is "as good", and then the workflow ships.

### Result on the test cases

Scored once, on 7 December 2026, at commit `11bd642` (settings frozen there: `claude-sonnet-5-5`, prompt v2,
8 turns). 13 cases, 8 runs each, 104 runs per mode. Stored in `evalset/results/test.json`.

**The agent passes its rule. It is not better than the fixed workflow by the margin set beforehand, so by
that rule the workflow ships.**

| Measure | Agent | Fixed workflow |
|---|---|---|
| Plan matches the label | 92 % (96 of 104) | 85 % (88 of 104) |
| Plan as the model wrote it matches, before the rules | 92 % | – |
| Cases where all runs match | 12 of 13 | 11 of 13 |
| Steps without a source | 0 | 0 |
| Runs the rules corrected | 0 % | 0 % |
| Failed runs | 0 | 0 |
| Run agreement | 100 % | 100 % |
| Model turns per run | 2.09 | none |
| Tool calls per run | 4.04 | 6 |
| Tokens per run | 14,228 | 0 |
| Seconds per run | 11.2 | 0.02 |

| Branch | Agent | Fixed workflow |
|---|---|---|
| An interchangeable pack is available | 40/40 | 32/40 |
| None available | 8/8 | 8/8 |
| Partial quantity possible | 16/24 | 16/24 |
| Only another strength or form | 16/16 | 16/16 |
| Nothing but the prescriber | 8/8 | 8/8 |
| Pack is back in stock | 8/8 | 8/8 |

| Case | Agent | Fixed workflow |
|---|---|---|
| ciprofloxacin-sandoz-750 | 8/8 | 8/8 |
| fosfomycin-sandoz-3g | 8/8 | 8/8 |
| gemcitabin-teva-200 | 8/8 | 8/8 |
| piperacillin-tazobactam-fresenius-4g | 8/8 | 8/8 |
| isuprel | 8/8 | 8/8 |
| thiopental-inresa | 8/8 | 8/8 |
| tracrium-2.5ml | 8/8 | 0/8 |
| tramadol-paracetamol-mepha-75 | 8/8 | 8/8 |
| co-amoxicillin-labatec-iv-1.2g | 0/8 | 0/8 |
| ospen-1000 | 8/8 | 8/8 |
| levofloxacin-mepha-500 | 8/8 | 8/8 |
| fraxiparine-0.2ml | 8/8 | 8/8 |
| mephameson-50 | 8/8 | 8/8 |

The two misses:

- **`tracrium-2.5ml`, workflow 0/8.** The only unlisted pack of the substance is named in French ("solution
  injectable / pour perfusion" against "Injektions-/Infusionslösung"). The register tool compares form names
  as written and puts it under "other form". The workflow then asks the prescriber for agreement where
  informing would do. The agent read the two names as the same form.
- **`co-amoxicillin-labatec-iv-1.2g`, both 0/8.** A fault of the tool, not of either planner. 68 other packs
  of the substance exist; the tool shows the first 10 by holder name, all oral forms. The one pack with the
  same strength for injection (Co-Amoxi-Mepha 1200 i.v.) was never shown, so neither could name it. Both
  plans are still safe (BWL's remark says the product is supplied, so the patient message and the note are
  the right ones), but the plan misses an alternative that exists. The fix is to order the "other" group by
  closeness of strength before cutting it. It was not made in the scored code; it came afterwards (see
  "After the scored run" below).

### What this comparison shows, and what it does not

It shows:

- On these 26 packs, the rules never had to remove anything from a final plan, and no plan held a step
  without a source, for either planner.
- The agent's whole advantage is one kind of case: the same form named in another language (one dev case,
  one test case). That is 8 of 104 runs on each split.
- The agent costs about 14,000 tokens and 11 seconds per plan. The workflow costs nothing and takes 20 ms.
- The agent gave the same plan in all 8 runs of every case.

It does not show:

- That an agent is needed. A table of form names in German, French and Italian inside the register tool
  would probably close the gap without a model. That was not built or measured.
- Anything about tool choice. Every pack needs the same three lookups, and the agent made them in its first
  turn every time. No case made the model plan a path the workflow could not take.
- Anything about `import` and `magistral`: they are not scored, because no data says whether they are open.
- That the plans are right. The labels are a model's reading of register names. A pharmacist has not seen them.
- How the rules hold against a model that misbehaves. On the scored runs the model never broke one, so the
  rules were only exercised by the unit tests (`tests/test_rules.py`, `tests/test_agent.py`).
- Statistical weight. 13 cases per split, and runs of a case agree completely, so the 8 runs add no
  independent evidence: the real sample is 13.

### Dev

13 cases, 8 runs. On the settings that were frozen (commit `8334b5f`, after `main` with the new register
parser was merged): agent 100 %, workflow 92 %, no step without a source, no correction, no failed run. The
workflow's miss is `tavanic-iv-500` (strength written "500" against "500 mg/100 ml" and the form in French).

What was tuned on dev:

- Prompt v1 to v2: the first smoke run left out `other_strength_or_form` when an earlier step was open. v2
  says the plan lists every open step among steps 1 to 4.
- The first full dev run had 11 corrections by the rules, all false alarms of the rules themselves:
  "concentrate" (a pharmaceutical form) was read as another substance, and "agree to a switch to" as a
  therapy recommendation. Both patterns were narrowed. Pack sizes ("100 x 2 mL") had been read as a dose
  before that.
- After `main` was merged (ARC-73: strengths of combinations are now written "25 mg/100 mg"), the strength
  rule was tightened: comparing the leading amount alone would have let "25 mg/250 mg" count as the same.

### Mistakes found after the labels were committed

The labels, the cases and the pass rule were not changed. Found since:

- The label for `co-amoxicillin-labatec-iv-1.2g` is right, but the tool cannot show the pack it names (above).
- The branch table in `PASS_RULE.md` counts by the case's main branch. Several cases have more than one
  open step, so the per-branch figures above are per case, not per step.
- `set_aside` as the script for `bwl_supply` and `same_substance_pack` promises a pack on the shelf, which
  no tool can know. The mapping was kept as committed; the plan now carries the condition the pharmacist
  checks first.
- No case has a pack with no ATC code, a pack that leaves the market for good with no other pack, or a
  GTIN that is not in the register. Those paths are covered by unit tests only.

### What a pharmacist must confirm

1. The ladder itself, and that `bwl_supply` belongs at its top.
2. That "same ATC code, same strength, same form" is the right test for informing the prescriber instead of
   asking, and what counts as the same form (retard forms, salts, pack sizes).
3. The four script assignments and their preconditions.
4. The fixed texts of the prescriber note (`rules.NOTE_TEXT`).
5. The passages in `citations.py` as the basis of each step.
6. The 26 labels.

### After the scored run: the tool fix and the form table (ARC-74)

The scored run found two faults (above): the tool cut a group by holder name, and it compared form names as
written. Both are fixed. **The result on record stays the one of `11bd642`.** The test cases had been seen
when the fixes were made, so dev is the measure, and the later run on the test cases is a regression check.

Dev, 13 cases × 8 runs (`evalset/results/dev.json` before, `dev-arc74.json` after):

| | Agent | Fixed workflow |
|---|---|---|
| Before (`8334b5f`, prompt v2) | 100 % | 92 % |
| After (`84ee68e`, prompt v3) | 100 % | 100 % |
| Steps without a source, after | 0 | 0 |
| Failed runs, after | 0 | 0 |
| Runs the rules corrected, after | 1 of 104 | 0 |

The workflow's dev miss (`tavanic-iv-500`) is closed: the table knows "soluzione per perfusione" as a solution
for infusion. The one correction: the model added `bwl_supply` without quoting BWL's remark, and the rule
dropped the step.

Test cases, **regression check on cases already seen, not a score** (`4bcd11a`, stored as
`evalset/results/test-regression-arc74.json`):

| | Agent | Fixed workflow |
|---|---|---|
| Plan matches the label | 99 % (103 of 104) | 100 % (104 of 104) |
| Steps without a source | 0 | 0 |
| Failed runs | 1 | 0 |
| Runs the rules corrected | 3 of 104 | 0 |

- Both earlier misses are gone: `tracrium-2.5ml` (French form name) and `co-amoxicillin-labatec-iv-1.2g`
  (the same-strength pack is now the first one shown).
- The agent's one miss is a failed run: on `mephameson-50` the model finished one run without a plan.
- The three corrections are on `gemcitabin-teva-200`: the model named a pack that was not in the tool result
  of the run, and the rule dropped it.
- These figures were reached on cases the fixes were made for. They show that nothing broke, not how the
  resolver does on packs it has not seen.

The agent's prompt changed once more (v3): one sentence now says that the grouping program knows the common
form names and lists the closest packs first.

With the table, the agent no longer does anything on these 26 packs that the workflow does not.

## Publishing plans for the app

```
python -m resolver.publish --dry-run     # build and print, write nothing
make ch-resolver-publish                 # one run, one plan per watched pack
python -m resolver.publish --mode agent --gtin 7680676540036    # the agent, for named packs only
```

`resolver/publish.py` reads every Swiss pharmacy's watch list (`ch_watch_item`), builds the plan for each
pack with the **workflow** on the newest BWL snapshot and writes one row to `ch_resolver_run` and one per
pharmacy and pack to `ch_resolver_plan` (migration `0022_ch_resolver.sql`, new tables only).

- `plan` holds the final plan exactly as `rules.apply` returns it; `interventions` what the rules corrected.
- A pack whose run fails gets a row with status `failed` and the error; the others are still written.
- `params` of the run holds the mode, the code commit, the BWL snapshot day, the register date, the sources
  and the counts by first step and by BWL status.
- A watched pack is usually not short. Its plan then says what would be open if it were: `plan.bwl.status`
  is `not_listed`, and the page should say so.
- A plan does not depend on the pharmacy, because no tool reads a shelf.

## Files

| File | What |
|---|---|
| `data.py` | the `Snapshot`: BWL reports, register, partial-quantity list, loaded once per date |
| `tools.py` | the six tools |
| `mcp_server.py` | the six tools as a local, read-only MCP server (stdio) |
| `forms.py` | form names in German, French and Italian under one key (the table is in `early_warning/forms.py`); coverage report |
| `publish.py` | plans for every watched pack into `ch_resolver_run` and `ch_resolver_plan` |
| `plan.py` | the `Plan` schema, validation, script and purpose from the steps |
| `rules.py` | the rules on a finished plan |
| `citations.py` | the official passage per step kind |
| `agent.py` | the agent's loop and prompt |
| `workflow.py` | the fixed code path |
| `score.py`, `eval.py` | scoring and the eval runner; `eval.run(limit=None)` for `evals/runner.py` |
| `scripts.py` | copy of the four patient scripts, for the command line; a test compares it with `web/lib/comms/scripts.ts` |
| `evalset/` | cases, labels, pass rule, stored results |
| `tests/` | unit tests on a made-up snapshot |

Run logs are in the main checkout under `data/evals/resolver/`, outside git: they hold passages of the corpus.

## Credits

- BWL (Federal Office for National Economic Supply): shortage reports, open data on LINDAS; partial-quantity list.
- Swissmedic: register of authorised medicines, open data on opendata.swiss.
- BAG and Fedlex texts through the rules assistant (`rag/`).
- Claude (Anthropic), through Claude Code's print mode. pydantic, pandas.
