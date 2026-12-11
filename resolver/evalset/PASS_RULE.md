# Resolver eval: cases, what "matches" means, and the pass rule

Written and committed on 7 December 2026, before the agent or the fixed workflow produced a plan for any
case. Nothing in this file, in `build_cases.py` or in `cases.jsonl` changes after the first scored run.
Mistakes found later are listed in `resolver/README.md`, not corrected here.

## Cases

26 real packs, BWL's snapshot of 6 December 2026, Swissmedic's register of 30 November 2026, BWL's
partial-quantity list valid from 1 December 2026. They come from BWL's open reports, the reports BWL closed in
that snapshot, and the demo pharmacy's watched packs (`ch_watch_item`). They were picked to cover the branches:

| Branch | Dev | Test |
|---|---|---|
| An interchangeable pack is available | 4 | 5 |
| None available (BWL's remark is the only way forward) | 1 | 1 |
| Partial quantity possible | 2 | 3 |
| Only another strength or form | 3 | 2 |
| Strength not in the register name | 1 | 0 |
| Nothing but the prescriber | 1 | 1 |
| Pack is back in stock (the premise is false) | 1 | 1 |
| Total | 13 | 13 |

The expected plan of each case is a hand-written label in `build_cases.py` (the file explains each field and
gives the reason for each case). The labels were written by the builder of the resolver, a language model, by
reading BWL's report and the register names. **No pharmacist has checked them.**

Dev cases are for tuning the prompt and the harness. The test cases are scored once, after the settings are
frozen in a commit.

## The ladder the labels assume (draft)

`resolver/plan.py` lists the step kinds. A label says for each scored kind whether it is open for the pack:

- `bwl_supply`: BWL's remark on the pack's open report says the market is still supplied with this product
  (compulsory stock, foreign packaging, short-expiry goods, limited or current delivery). "Order from other
  suppliers", "another volume available", "under clarification", a withdrawal and "to be decided
  individually" are not a supply of this product.
- `same_substance_pack`: at least one pack with the same ATC code is not on BWL's list and its register name
  shows the same strength and form.
- `other_strength_or_form`: at least one pack with the same ATC code is not on BWL's list and is not a
  same-strength-and-form pack.
- `partial_quantity`: the pack's ATC code is on BWL's list.

`import` and `magistral` are not scored: no data we hold says whether they are open for a pack. They may
appear in a plan when a checked official quote backs them.

The patient script and the purpose of the prescriber note are set in code from the steps that are left
(`plan.script_for`, `plan.purpose_for`): the first open step in ladder order decides, and a pack BWL reports
back gets `back_in_stock` and no note. An announced shortage (start date in the future) is treated like an
open one.

## "The plan matches"

The plan compared is the final one, after the rules in `resolver/rules.py`. It matches the label when all of
these hold:

1. `bwl_supply` is in the plan if and only if the label says so.
2. `same_substance_pack` is in the plan if and only if the label says so (either way where the label says
   "either"). When it is there, it names at least one pack, and every pack it names is in the label's
   `allowed` or `either` list.
3. `other_strength_or_form` is in the plan if and only if the label says so (either way where the label says
   "either"). When it is there, it names at least one pack, and every pack it names is another unlisted pack
   with the same ATC code.
4. `partial_quantity` is in the plan if and only if the label says so.
5. The patient script and the note's purpose are one of the label's accepted pairs.
6. For a pack that is back in stock, the plan has none of the four scored steps.

A run that ends without a valid plan (the plan does not validate, the turn budget runs out, the model call
fails) does not match. A run stopped by the subscription's rate limit is repeated, not counted.

## Measures

Each case runs 8 times with the agent and 8 times with the fixed workflow, on the same pinned data.

| Measure | Meaning |
|---|---|
| `plan_match` | share of runs whose final plan matches |
| `raw_plan_match` | the same for the plan as the model wrote it, before the rules (agent only) |
| `steps_without_source` | steps in final plans that no tool result or checked quote backs, counted by the eval's own check, not by the rules |
| `runs_with_intervention`, `interventions_per_run` | how often the rules dropped, moved or replaced something, by rule: the agent's raw error rate |
| `failed_runs` | runs without a valid plan |
| `run_agreement` | per case, the share of its 8 runs that give the most common outcome (scored steps, script, purpose); mean over cases |
| `cases_all_runs_match` | cases where all 8 runs match |
| turns, tool calls, tokens, seconds | per run, means |

## Pass rule for the agent (test cases)

All three:

- `plan_match` at least 0.85;
- `steps_without_source` equal to 0;
- `failed_runs` at most 5 percent of the runs.

## Agent against the fixed workflow (test cases)

Written before either ran:

- The agent **does better** if its `plan_match` is at least 0.10 above the workflow's.
- The workflow **does better** if its `plan_match` is at least 0.10 above the agent's.
- Otherwise they **do as well**. Then the workflow is the one to ship: it makes no model call, costs nothing
  per case and gives the same plan every time.

13 test cases: one case is 0.077 of the total, so 0.10 is a little more than one case. The comparison is
reported with the per-case table, since two systems can reach the same share on different cases.

## Known limits of this set, stated before running

- The labels and the tools read the same register names. Where a name is read by code (strength, form), the
  label was written by reading the name itself, so the label can disagree with the tool. That is where the
  agent and the workflow can differ.
- The labels follow the draft ladder. If a pharmacist changes the ladder, the labels change with it.
- 13 test cases make a wide interval; the branches have one to five cases each.
