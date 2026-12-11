"""Run 6: does the fine-tuned OpenTSLM read the curve or the mean and std in its prompt? Design: run6.md.

    python -m experiments.tslm.run6 finetune --conditions c0           # the run 4 check first (GPU)
    python -m experiments.tslm.run6 finetune --conditions c1 c2 c3 c4  # the other conditions (GPU)
    python -m experiments.tslm.run6 logreg                             # the run 4 logistic regression, all conditions (CPU)
    python -m experiments.tslm.run6 report                             # the tables of run6.md

Runs in the environment of setup.md. From a worktree add `--data <main checkout>/data/tslm`. No training of
the fine-tune: the encoder and projector of the run 4 checkpoints are loaded onto the published model.
Files written to --data all start with `run6_` and are never overwritten:

    run6_pred_<model>-<label>-<condition>.jsonl     id, answer, raw, seconds
    run6_note_<model>-<label>-<condition>.json      run time, memory
"""

from __future__ import annotations

import argparse
import json
import math
import random
import statistics
import time
from pathlib import Path

from experiments.tslm import run4, score

SEED = run4.SEED                     # 20261206
LABELS = run4.LABELS
FORM = "w16x128"
N_POINTS = 128
CONDITIONS = ("c0", "c1", "c2", "c3", "c4")
SHUFFLED = {"c1", "c3"}
SWAPPED = {"c2", "c3"}
BOOTSTRAP = 2000
CKPT = {label: f"run4_ckpt_{label}-{FORM}.pt" for label in LABELS}
FT = {label: f"opentslm-ft-{label}-{FORM}" for label in LABELS}
# Run 4's numbers that condition c0 must reproduce (two decimals), and the majority-class scores.
RUN4 = {("opentslm-ft", "A", "recent"): 0.77, ("opentslm-ft", "A", "window"): 0.96,
        ("opentslm-ft", "B", "recent"): 0.79, ("opentslm-ft", "B", "window"): 0.87,
        ("logreg", "A", "recent"): 0.83, ("logreg", "A", "window"): 0.96,
        ("logreg", "B", "recent"): 0.78, ("logreg", "B", "window"): 0.84}


# ---------- condition builders (pure; no torch) ----------

def shuffled(case: dict) -> list[float]:
    """The 16 weekly values in a fixed random order of their own (same order for every model)."""
    v = [float(x) for x in case["w16"]]
    random.Random(f"{SEED}-run6-shuffle-{case['id']}").shuffle(v)
    return v


def pairing(rows: list[dict], test_set: str) -> dict[str, str]:
    """{case id: partner id}: one fixed cycle through a seeded order, so nobody is their own partner."""
    ids = [c["id"] for c in rows]
    random.Random(f"{SEED}-run6-pair-{test_set}").shuffle(ids)
    return {ids[i]: ids[(i + 1) % len(ids)] for i in range(len(ids))}


def build(case: dict, condition: str, partner: dict | None = None) -> dict:
    """The two parts of an input: `curve` goes to the encoder (z-scored on its own), `text_from` is the
    series whose mean and std are written into the prompt. Both stretched to 128 points as run 4 did."""
    own = [float(x) for x in case["w16"]]
    if condition == "c4":
        curve16 = [statistics.fmean(own)] * len(own)
    elif condition in SHUFFLED:
        curve16 = shuffled(case)
    else:
        curve16 = own
    if condition in SWAPPED:
        if partner is None or partner["id"] == case["id"]:
            raise ValueError(f"{condition} needs a partner case other than the case itself")
        text16 = [float(x) for x in partner["w16"]]
    else:
        text16 = own
    return {"curve": run4.stretch(curve16, N_POINTS), "text_from": run4.stretch(text16, N_POINTS),
            "curve16": curve16, "text16": text16}


def logreg_features(inp: dict) -> list[float]:
    """Run 4's features (run4.features), with the z-scored values taken from the curve and the two
    statistics from the text series of the condition."""
    curve, text = inp["curve16"], inp["text16"]
    cm, cs = statistics.fmean(curve), statistics.stdev(curve)
    tm, ts = statistics.fmean(text), statistics.stdev(text)
    return [(x - cm) / cs if cs > 0 else 0.0 for x in curve] + [math.log10(tm + 1), math.log10(ts + 1)]


def inputs(rows: list[dict], test_set: str, condition: str) -> list[dict]:
    by_id = {c["id"]: c for c in rows}
    pairs = pairing(rows, test_set)
    return [build(c, condition, by_id[pairs[c["id"]]]) for c in rows]


# ---------- model input (torch) ----------

def to_sample(inp: dict) -> dict:
    """The OpenTSLM sample, worded and normalised as opentslm_common.trend_sample. For c0 the two are equal."""
    import torch
    from opentslm.prompt.full_prompt import FullPrompt
    from opentslm.prompt.text_prompt import TextPrompt
    from opentslm.prompt.text_time_series_prompt import TextTimeSeriesPrompt

    from experiments.tslm.readers import opentslm_common as oc

    curve = torch.tensor(inp["curve"], dtype=torch.float32)
    c_mean, c_std = curve.mean().item(), curve.std().item()
    # a flat curve (c4) has std 0; float32 rounding of the mean must not be blown up by the 1e-8
    normalised = torch.zeros_like(curve) if max(inp["curve"]) == min(inp["curve"]) else (curve - c_mean) / (c_std + 1e-8)
    text = torch.tensor(inp["text_from"], dtype=torch.float32)
    mean, std = text.mean().item(), text.std().item()
    return FullPrompt(TextPrompt(oc.TREND_QUESTION.strip()),
                      [TextTimeSeriesPrompt(f"This is the time series, it has mean {mean:.4f} and std {std:.4f}.", normalised.tolist())],
                      TextPrompt(oc.TREND_POST.strip())).to_dict()


# ---------- runs ----------

def _out(data: Path, model: str, label: str, condition: str) -> tuple[Path, Path]:
    return (data / f"run6_pred_{model}-{label}-{condition}.jsonl", data / f"run6_note_{model}-{label}-{condition}.json")


def run_finetune(data: Path, conditions: list[str]) -> None:
    import torch

    from experiments.tslm.readers import opentslm_common as oc

    tests = run4.test_sets(data)
    for label in LABELS:
        for cond in conditions:
            for p in _out(data, FT[label], label, cond):
                if p.exists():
                    raise SystemExit(f"{p} exists; run 6 does not overwrite files")
    t_load = time.perf_counter()
    torch.cuda.reset_peak_memory_stats()
    model = oc.load(run4.REPO)
    load_seconds = time.perf_counter() - t_load
    model.eval()
    for label in LABELS:
        ckpt = torch.load(data / CKPT[label], map_location="cpu")
        model.encoder.load_state_dict(ckpt["encoder_state"])
        model.projector.load_state_dict(ckpt["projector_state"])
        for cond in conditions:
            rows, t0 = [], time.perf_counter()
            for s in ("A", "B"):
                for c, inp in zip(tests[s], inputs(tests[s], s, cond)):
                    texts, secs = oc.generate(model, [to_sample(inp)], max_new_tokens=20)
                    choice = oc.parse_choice(texts[0])
                    rows.append({"id": c["id"], "answer": oc.TREND_CHOICE.get(choice, "unparsed"), "raw": texts[0], "seconds": round(secs, 4)})
            total = time.perf_counter() - t0
            pred, note_path = _out(data, FT[label], label, cond)
            run4.write_jsonl(pred, rows)
            note = {"model": FT[label], "label": label, "condition": cond, "checkpoint": CKPT[label], "kept_epoch": ckpt["epoch"],
                    "cases": len(rows), "seconds": round(total, 1), "seconds_per_case": round(total / len(rows), 4),
                    "peak_gpu_mb": round(oc.peak_gpu_mb()), "model_load_seconds": round(load_seconds, 1),
                    "gpu": torch.cuda.get_device_name(0), "unparsed": sum(r["answer"] == "unparsed" for r in rows)}
            note_path.write_text(json.dumps(note, indent=1), encoding="utf-8")
            ans = {r["id"]: r["answer"] for r in rows}
            f1s = {s: score.macro_f1([(c[label], ans[c["id"]]) for c in tests[s]]) for s in ("A", "B")}
            print(f"{FT[label]} {cond}: Test A {f1s['A']:.3f}, Test B {f1s['B']:.3f}; {total:.0f} s, "
                  f"{note['seconds_per_case']} s per case, peak GPU {note['peak_gpu_mb']} MB")
            if cond == "c0":
                for s in ("A", "B"):
                    if round(f1s[s], 2) != RUN4[("opentslm-ft", s, label)]:
                        raise SystemExit(f"c0 does not reproduce run 4 on Test {s} {label}: {f1s[s]:.3f}; stop")


def run_logreg(data: Path) -> None:
    from sklearn.linear_model import LogisticRegression

    tests = run4.test_sets(data)
    for label in LABELS:
        train = run4.read_jsonl(data / f"run4_train_{label}.jsonl")
        model = LogisticRegression(max_iter=2000)
        t0 = time.perf_counter()
        model.fit([run4.features(c) for c in train], [c[label] for c in train])
        fit = time.perf_counter() - t0
        for cond in CONDITIONS:
            pred, note_path = _out(data, "logreg", label, cond)
            if pred.exists():
                raise SystemExit(f"{pred} exists; run 6 does not overwrite files")
            rows, t0 = [], time.perf_counter()
            for s in ("A", "B"):
                answers = model.predict([logreg_features(i) for i in inputs(tests[s], s, cond)])
                rows += [{"id": c["id"], "answer": str(a), "raw": str(a), "seconds": 0.0} for c, a in zip(tests[s], answers)]
            secs = (time.perf_counter() - t0) / len(rows)
            run4.write_jsonl(pred, rows)
            note_path.write_text(json.dumps({"model": "logreg", "label": label, "condition": cond, "fit_seconds": round(fit, 2),
                                             "seconds_per_case": secs}, indent=1), encoding="utf-8")
            if cond == "c0":
                ans = {r["id"]: r["answer"] for r in rows}
                got = {s: score.macro_f1([(c[label], ans[c["id"]]) for c in tests[s]]) for s in ("A", "B")}
                for s in ("A", "B"):
                    if round(got[s], 2) != RUN4[("logreg", s, label)]:
                        raise SystemExit(f"logreg c0 does not reproduce run 4 on Test {s} {label}: {got[s]:.3f}")
        print(f"logreg {label}: fit {fit:.1f} s, five conditions written")


# ---------- report ----------

def changed_share(rows: list[dict], a: dict[str, str], b: dict[str, str]) -> tuple[float, float, float]:
    """Share of cases whose answer differs between a and b, with a 95% bootstrap interval over cases."""
    flags = [a[c["id"]] != b[c["id"]] for c in rows]
    rng = random.Random(SEED)
    n = len(flags)
    draws = sorted(sum(flags[rng.randrange(n)] for _ in range(n)) / n for _ in range(BOOTSTRAP))
    return sum(flags) / n, draws[int(0.025 * BOOTSTRAP)], draws[int(0.975 * BOOTSTRAP) - 1]


def majority(rows: list[dict], label: str) -> float:
    import collections
    top = collections.Counter(c[label] for c in rows).most_common(1)[0][0]
    return score.macro_f1([(c[label], top) for c in rows])


def report(data: Path) -> None:
    tests = run4.test_sets(data)
    models = {"OpenTSLM fine-tuned": lambda label: FT[label], "logreg": lambda label: "logreg"}
    preds = {(m, label, cond): run4.answers(_out(data, fn(label), label, cond)[0])
             for m, fn in models.items() for label in LABELS for cond in CONDITIONS if _out(data, fn(label), label, cond)[0].exists()}
    f1 = lambda p, s, label: score.macro_f1([(c[label], p[c["id"]]) for c in tests[s]])
    cols = [(s, label) for s in ("A", "B") for label in LABELS]

    print("| Model | Condition | " + " | ".join(f"Test {s} `{label}`" for s, label in cols) + " |")
    print("|---|---|" + "---|" * len(cols))
    print("| majority class | - | " + " | ".join(f"{majority(tests[s], label):.2f}" for s, label in cols) + " |")
    for m in models:
        for cond in CONDITIONS:
            if all((m, label, cond) in preds for label in LABELS):
                print(f"| {m} | {cond} | " + " | ".join(f"{f1(preds[(m, label, cond)], s, label):.2f}" for s, label in cols) + " |")

    print("\nShare of the c0 gain over the majority class kept under c1 (reading rule)\n")
    print("| Model | " + " | ".join(f"Test {s} `{label}`" for s, label in cols) + " |")
    print("|---|" + "---|" * len(cols))
    for m in models:
        if all((m, label, c) in preds for label in LABELS for c in ("c0", "c1")):
            cells = []
            for s, label in cols:
                base = majority(tests[s], label)
                g0, g1 = f1(preds[(m, label, "c0")], s, label) - base, f1(preds[(m, label, "c1")], s, label) - base
                cells.append(f"{g1 / g0:.0%}")
            print(f"| {m} | " + " | ".join(cells) + " |")

    print("\nShare of answers that differ from c0 (95% bootstrap interval over cases)\n")
    print("| Model | Condition | " + " | ".join(f"Test {s} `{label}`" for s, label in cols) + " |")
    print("|---|---|" + "---|" * len(cols))
    for m in models:
        for cond in CONDITIONS[1:]:
            if all((m, label, c) in preds for label in LABELS for c in ("c0", cond)):
                cells = []
                for s, label in cols:
                    share, lo, hi = changed_share(tests[s], preds[(m, label, "c0")], preds[(m, label, cond)])
                    cells.append(f"{share:.0%} ({lo:.0%} to {hi:.0%})")
                print(f"| {m} | {cond} | " + " | ".join(cells) + " |")

    print("\nAnswers per class (all 410 cases)\n")
    for m in models:
        for label in LABELS:
            for cond in CONDITIONS:
                if (m, label, cond) in preds:
                    import collections
                    n = collections.Counter(preds[(m, label, cond)].values())
                    print(f"- {m} `{label}` {cond}: " + ", ".join(f"{k} {v}" for k, v in sorted(n.items())))

    print("\nCompute\n")
    for label in LABELS:
        for cond in CONDITIONS:
            p = _out(data, FT[label], label, cond)[1]
            if p.exists():
                n = json.loads(p.read_text(encoding="utf-8"))
                print(f"- {n['model']} {cond}: {n['seconds']} s for {n['cases']} cases ({n['seconds_per_case']} s per case), "
                      f"peak GPU {n['peak_gpu_mb']} MB, model load {n['model_load_seconds']} s, unparsed {n['unparsed']}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("step", choices=("finetune", "logreg", "report"))
    ap.add_argument("--conditions", nargs="+", choices=CONDITIONS, default=list(CONDITIONS))
    ap.add_argument("--data", type=Path, default=run4.DATA)
    args = ap.parse_args()
    if args.step == "finetune":
        run_finetune(args.data, args.conditions)
    elif args.step == "logreg":
        run_logreg(args.data)
    else:
        report(args.data)


if __name__ == "__main__":
    main()
