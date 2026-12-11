"""Run 0, the smoke test of the OpenTSLM eval (docs/course/opentslm-plan.md, task T3).

    python -m experiments.tslm.run0                                  # default checkpoint
    python -m experiments.tslm.run0 --repo OpenTSLM/llama-3.2-1b-tsqa-sp

Part A: does the checkpoint answer items of its own test set (TSQA) correctly? If not, the setup is wrong.
Part B: 20 Finnish flu curves, each given in three ways, to pick the input for runs 1 to 3:
    w16      the last 16 weekly counts as they are
    w16x64   the same 16 weeks stretched to 64 points by linear interpolation
    w64      the last 64 weekly counts
Writes data/tslm/run0_<checkpoint>.json and prints a summary. Needs HF_TOKEN in the environment.
"""
from __future__ import annotations

import argparse
import collections
import json
import random
import time
from pathlib import Path

import torch

from experiments.tslm import cases
from experiments.tslm.readers import opentslm_common as oc

DEFAULT_REPO = "OpenTSLM/gemma-3-270m-tsqa-sp"
N_OWN = 600         # items of the model's own test set; the first 60 are the ones the Gemma checkpoints got
BUDGET = 30 * 60    # seconds for part A; a checkpoint that needs longer does not pass
N_CURVES = 20       # Finnish flu curves
VARIANTS = ("w16", "w16x64", "w64")
WINDOW_LABEL = {"w16": "window", "w16x64": "window", "w64": "window64"}


def own_test_items(model, n: int) -> list[dict]:
    """The first n items of TSQA's test split, built by OpenTSLM's own dataset class."""
    from opentslm.time_series_datasets.TSQADataset import TSQADataset
    data = TSQADataset("test", EOS_TOKEN=model.get_eos_token())
    return [data[i] for i in range(min(n, len(data)))]


def part_a(model, n: int, **gen) -> dict:
    items = own_test_items(model, n)
    texts, seconds = oc.generate(model, items, max_new_tokens=20, budget_seconds=BUDGET, **gen)
    rows = []
    for item, text in zip(items, texts):
        task = item["post_prompt"].removeprefix("Predict the ").removesuffix(" Answer:")
        want, got = oc.parse_choice(item["answer"]), oc.parse_choice(text)
        rows.append({"task": task, "want": want, "got": got, "right": got is not None and got == want, "raw": text[:120]})

    def summary(part: list[dict]) -> dict:
        right = sum(r["right"] for r in part)
        lo, hi = oc.wilson(right, len(part))
        by_task = collections.defaultdict(lambda: [0, 0])
        for r in part:
            by_task[r["task"]][0] += int(r["right"])
            by_task[r["task"]][1] += 1
        return {"n": len(part), "right": right, "accuracy": right / max(len(part), 1), "ci95": [round(lo, 4), round(hi, 4)],
                "unparsed": sum(r["got"] is None for r in part),
                "by_task": {k: {"right": v[0], "n": v[1]} for k, v in sorted(by_task.items())}}

    return {"asked": len(items), "finished": len(rows) == len(items), "seconds_per_item": seconds,
            "all": summary(rows), "first60": summary(rows[:60]), "rows": rows}


def finnish_flu_cases(n: int, seed: int = cases.SEED) -> list[dict]:
    """n in-season Finnish flu cases, balanced over the `recent` label, from the committed fixture only."""
    fi = cases.sm.parse_thl(cases.THL_FIXTURE.read_text(encoding="utf-8"))
    pool = [c for c in cases.build([("FI", "FI", fi, {}, {})])
            if c["pathogen"] == "flu" and cases.sm.in_season(cases.fetch_idd.week_monday(c["week_end"]))]
    rng = random.Random(f"{seed}-run0")
    out = []
    for i, cls in enumerate(cases.CLASSES):
        mine = sorted((c for c in pool if c["recent"] == cls), key=lambda c: c["id"])
        out += rng.sample(mine, min(n // 3 + (1 if i < n % 3 else 0), len(mine)))
    return out


def part_b(model, n: int, **gen) -> dict:
    curves = finnish_flu_cases(n)
    inputs = {"w16": [c["w16"] for c in curves],
              "w16x64": [oc.stretch(c["w16"], 64) for c in curves],
              "w64": [c["w64"] for c in curves]}
    result = {"n": len(curves), "variants": {}, "rows": []}
    answers = {}
    for v in VARIANTS:
        texts, seconds = oc.generate(model, [oc.trend_sample(x) for x in inputs[v]], max_new_tokens=20, **gen)
        got = [oc.TREND_CHOICE.get(oc.parse_choice(t)) for t in texts]
        answers[v] = (got, texts)
        result["variants"][v] = {
            "seconds_per_case": seconds,
            "unparsed": sum(g is None for g in got),
            "right_recent": sum(g == c["recent"] for g, c in zip(got, curves)),
            "right_window": sum(g == c[WINDOW_LABEL[v]] for g, c in zip(got, curves)),
            "answers": dict(collections.Counter(str(g) for g in got)),
        }
    for i, c in enumerate(curves):
        result["rows"].append({"id": c["id"], "recent": c["recent"], "window": c["window"], "window64": c["window64"],
                               "w16": c["w16"], **{v: answers[v][0][i] for v in VARIANTS},
                               **{f"{v}_raw": answers[v][1][i][:80] for v in VARIANTS}})
    return result


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--repo", default=DEFAULT_REPO)
    ap.add_argument("--own", type=int, default=N_OWN)
    ap.add_argument("--curves", type=int, default=N_CURVES)
    ap.add_argument("--sample", action="store_true", help="sample with the base model's own settings instead of greedy decoding")
    args = ap.parse_args()

    t0 = time.perf_counter()
    model = oc.load(args.repo)
    load_seconds = time.perf_counter() - t0
    gen = {"do_sample": True} if args.sample else {}
    a = part_a(model, args.own, **gen)
    b = part_b(model, args.curves, **gen)
    out = {"repo": args.repo, "decoding": "sampled" if args.sample else "greedy", "torch": torch.__version__,
           "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu",
           "load_seconds": round(load_seconds, 1), "peak_gpu_mb": round(oc.peak_gpu_mb()), "own_test": a, "finnish_flu": b}
    path = cases.OUT_DIR / f"run0_{args.repo.split('/')[-1]}{'_sampled' if args.sample else ''}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, indent=1), encoding="utf-8")

    print(f"\n{args.repo} on {out['gpu']}: load {load_seconds:.0f} s, peak GPU memory {out['peak_gpu_mb']} MB")
    for name in ("first60", "all"):
        r = a[name]
        print(f"A. own test set, {name}: {r['right']} of {r['n']} right ({r['accuracy']:.1%}, 95% interval "
              f"{r['ci95'][0]:.1%} to {r['ci95'][1]:.1%}), {r['unparsed']} unparsed; "
              + ", ".join(f"{k} {v['right']}/{v['n']}" for k, v in r["by_task"].items()))
    print(f"   {a['seconds_per_item']:.2f} s per item, finished: {a['finished']}")
    print(f"B. {b['n']} Finnish flu curves (labels: recent {dict(collections.Counter(r['recent'] for r in b['rows']))})")
    for v in VARIANTS:
        r = b["variants"][v]
        print(f"   {v:7s} right vs recent {r['right_recent']}/{b['n']}, vs window {r['right_window']}/{b['n']}, "
              f"unparsed {r['unparsed']}, answers {r['answers']}, {r['seconds_per_case']:.2f} s per case")
    print(f"wrote {path}")


if __name__ == "__main__":
    main()
