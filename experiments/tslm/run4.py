"""Run 4: fine-tune OpenTSLM on Swiss illness curves, with two simple trained baselines. Design: run4.md.

    python -m experiments.tslm.run4 data                                   # training and validation samples
    python -m experiments.tslm.run4 baseline                               # logreg and gbt, both labels (CPU)
    python -m experiments.tslm.run4 finetune --label recent --form w16     # one training run (GPU)
    python -m experiments.tslm.run4 report                                 # the tables of run4.md

`baseline` and `report` need scikit-learn only; `finetune` needs the environment of setup.md. From a
worktree add `--data <main checkout>/data/tslm --idd <main checkout>/data/ch/idd`. Files written to --data
all start with `run4_`, so `score.py` (which reads `pred_*.jsonl`) does not pick them up:

    run4_train_<label>.jsonl, run4_val_<label>.jsonl    the samples
    run4_pred_<model>-<label>[-<form>].jsonl            test predictions: id, answer, raw, seconds
    run4_val_pred_<model>-<label>[-<form>].jsonl        validation predictions of the kept epoch
    run4_note_<model>-<label>[-<form>].json             run time, memory, validation score per epoch
    run4_ckpt_<label>-<form>.pt                         encoder and projector of the kept epoch
"""

from __future__ import annotations

import argparse
import json
import math
import random
import statistics
import time
from pathlib import Path

import pipeline.surge_model as sm
from experiments.tslm import cases, fetch_idd, score

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data" / "tslm"
SEED = 20261206
LABELS = ("recent", "window")
FORMS = ("w16", "w16x128")
TRAIN_UNTIL, VAL_SEASON = "2021/22", "2022/23"
N_TRAIN, N_VAL = 1500, 300          # per class
EPOCHS = 3
REPO = "OpenTSLM/llama-3.2-1b-tsqa-sp"
LETTER = {"flat": "a", "rising": "b", "falling": "c"}
EXISTING = ("claude-haiku-5-5-w16", "claude-opus-5-5-w16", "opentslm-llama-1b-sp-w16",
            "opentslm-llama-1b-sp-interp64", "opentslm-llama-1b-sp-w16x128")
BOOTSTRAP = 2000


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8", newline="\n")


def test_sets(data: Path) -> dict[str, list[dict]]:
    rows = read_jsonl(data / "cases.jsonl")
    return {"A": [c for c in rows if c["country"] == "CH" and c["season"] > VAL_SEASON],
            "B": [c for c in rows if c["country"] == "FI"]}


# ---------- samples ----------

def build_samples(data: Path, idd: Path) -> None:
    pool = cases.build(cases.sources(idd, cases.THL_FIXTURE))
    ch = sorted((c for c in pool if c["country"] == "CH" and sm.in_season(cases._monday(c["week_end"]))),
                key=lambda c: c["id"])
    parts = {"train": [c for c in ch if c["season"] <= TRAIN_UNTIL], "val": [c for c in ch if c["season"] == VAL_SEASON]}
    test_ids = {c["id"] for c in test_sets(data)["A"]}
    for label in LABELS:
        for part, n in (("train", N_TRAIN), ("val", N_VAL)):
            rng = random.Random(f"{SEED}-run4-{label}-{part}")
            out = []
            for cls in cases.CLASSES:
                out += rng.sample([c for c in parts[part] if c[label] == cls], n)
            rng.shuffle(out)
            assert not test_ids & {c["id"] for c in out}
            write_jsonl(data / f"run4_{part}_{label}.jsonl", out)
            print(f"run4_{part}_{label}.jsonl: {len(out)} cases, weeks {min(c['week_end'] for c in out)} to "
                  f"{max(c['week_end'] for c in out)}, low counts {sum(c['low_counts'] for c in out)}")


# ---------- inputs ----------

def stretch(values: list[float], n: int) -> list[float]:
    """Linear interpolation onto n points (the same as opentslm_common.stretch, without torch)."""
    if len(values) == n:
        return [float(v) for v in values]
    out = []
    for i in range(n):
        x = i * (len(values) - 1) / (n - 1)
        lo = int(x)
        hi = min(lo + 1, len(values) - 1)
        out.append(values[lo] + (values[hi] - values[lo]) * (x - lo))
    return out


def series(case: dict, form: str) -> list[float]:
    return [float(v) for v in case["w16"]] if form == "w16" else stretch(case["w16"], 128)


def features(case: dict) -> list[float]:
    """What OpenTSLM is given: the z-scored 16 values, and the mean and std it reads as text."""
    v = [float(x) for x in case["w16"]]
    mean, std = statistics.fmean(v), statistics.stdev(v)
    return [(x - mean) / std if std > 0 else 0.0 for x in v] + [math.log10(mean + 1), math.log10(std + 1)]


# ---------- simple baselines ----------

def run_baselines(data: Path) -> None:
    from sklearn.ensemble import HistGradientBoostingClassifier
    from sklearn.linear_model import LogisticRegression

    tests = test_sets(data)
    for label in LABELS:
        train, val = read_jsonl(data / f"run4_train_{label}.jsonl"), read_jsonl(data / f"run4_val_{label}.jsonl")
        for name, model in (("logreg", LogisticRegression(max_iter=2000)),
                            ("gbt", HistGradientBoostingClassifier(random_state=SEED))):
            t0 = time.perf_counter()
            model.fit([features(c) for c in train], [c[label] for c in train])
            fit_seconds = time.perf_counter() - t0
            note = {"model": name, "label": label, "fit_seconds": round(fit_seconds, 2)}
            for part, rows in (("val", val), ("test", tests["A"] + tests["B"])):
                t0 = time.perf_counter()
                answers = model.predict([features(c) for c in rows])
                secs = (time.perf_counter() - t0) / len(rows)
                prefix = "run4_val_pred_" if part == "val" else "run4_pred_"
                write_jsonl(data / f"{prefix}{name}-{label}.jsonl",
                            [{"id": c["id"], "answer": str(a), "raw": str(a), "seconds": round(secs, 6)} for c, a in zip(rows, answers)])
                if part == "val":
                    note["val_f1"] = round(score.macro_f1([(c[label], str(a)) for c, a in zip(rows, answers)]), 4)
                note[f"{part}_seconds_per_case"] = secs
            (data / f"run4_note_{name}-{label}.json").write_text(json.dumps(note, indent=1), encoding="utf-8")
            print(f"{name} {label}: fit {fit_seconds:.1f} s, validation macro-F1 {note['val_f1']:.3f}")


# ---------- fine-tune ----------

def finetune(label: str, form: str, data: Path, probe: int | None = None, epochs: int = EPOCHS) -> None:
    import torch
    from opentslm.model_config import GRAD_CLIP_NORM, LR_ENCODER, LR_PROJECTOR, PATCH_SIZE, WARMUP_FRAC, WEIGHT_DECAY
    from opentslm.time_series_datasets.util import extend_time_series_to_match_patch_size_and_aggregate
    from transformers import get_linear_schedule_with_warmup

    from experiments.tslm.readers import opentslm_common as oc

    batch_size = 4
    train, val = read_jsonl(data / f"run4_train_{label}.jsonl"), read_jsonl(data / f"run4_val_{label}.jsonl")
    tests = test_sets(data)
    if probe:
        train = train[:probe]

    torch.manual_seed(SEED)
    torch.cuda.reset_peak_memory_stats()
    model = oc.load(REPO)
    eos = model.get_eos_token()

    def item(case: dict) -> dict:
        s = oc.trend_sample(series(case, form))
        # the answer as TSQADataset writes it: "(a)" and the end-of-sequence token
        s["answer"] = f"({LETTER[case[label]]}){eos}"
        return s

    def predict(rows: list[dict]) -> tuple[list[dict], float]:
        model.eval()
        out = []
        for c in rows:
            texts, secs = oc.generate(model, [oc.trend_sample(series(c, form))], max_new_tokens=20)
            choice = oc.parse_choice(texts[0])
            out.append({"id": c["id"], "answer": oc.TREND_CHOICE.get(choice, "unparsed"), "raw": texts[0], "seconds": round(secs, 4)})
        f1 = score.macro_f1([(c[label], r["answer"]) for c, r in zip(rows, out)])
        return out, f1

    for p in model.llm.parameters():
        p.requires_grad = False
    optimizer = torch.optim.AdamW([{"params": model.encoder.parameters(), "lr": LR_ENCODER},
                                   {"params": model.projector.parameters(), "lr": LR_PROJECTOR}], weight_decay=WEIGHT_DECAY)
    steps = epochs * math.ceil(len(train) / batch_size)
    scheduler = get_linear_schedule_with_warmup(optimizer, int(WARMUP_FRAC * steps), steps)
    trainable = [p for g in optimizer.param_groups for p in g["params"]]
    note = {"model": "opentslm-ft", "label": label, "form": form, "repo": REPO, "train_cases": len(train),
            "batch_size": batch_size, "epochs": [], "trainable_parameters": sum(p.numel() for p in trainable),
            "gpu": torch.cuda.get_device_name(0), "planned": epochs == EPOCHS}
    # a run with another number of epochs is not in the design of run4.md; its files carry the number
    name = f"opentslm-ft-{label}-{form}" + ("" if epochs == EPOCHS else f"-e{epochs}")
    best = {"f1": -1.0}
    t_all = time.perf_counter()
    for epoch in range(epochs):
        model.encoder.train()
        model.projector.train()
        order = train[:]
        random.Random(f"{SEED}-run4-epoch-{epoch}").shuffle(order)
        t0, losses = time.perf_counter(), []
        for i in range(0, len(order), batch_size):
            batch = extend_time_series_to_match_patch_size_and_aggregate([item(c) for c in order[i:i + batch_size]], patch_size=PATCH_SIZE)
            loss = model.compute_loss(batch)
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(trainable, GRAD_CLIP_NORM)
            optimizer.step()
            scheduler.step()
            losses.append(loss.item())
        train_seconds = time.perf_counter() - t0
        row = {"epoch": epoch + 1, "train_seconds": round(train_seconds, 1), "train_loss": round(statistics.fmean(losses), 4),
               "cases_per_second": round(len(order) / train_seconds, 1), "peak_gpu_mb": round(oc.peak_gpu_mb())}
        if probe:
            print("probe:", row)
            return
        t0 = time.perf_counter()
        val_rows, f1 = predict(val)
        row.update(val_f1=round(f1, 4), val_seconds=round(time.perf_counter() - t0, 1),
                   val_unparsed=sum(r["answer"] == "unparsed" for r in val_rows))
        note["epochs"].append(row)
        print(row)
        if f1 > best["f1"]:
            best = {"f1": f1, "epoch": epoch + 1, "val_rows": val_rows,
                    "encoder": {k: v.detach().cpu().clone() for k, v in model.encoder.state_dict().items()},
                    "projector": {k: v.detach().cpu().clone() for k, v in model.projector.state_dict().items()}}
    model.encoder.load_state_dict(best["encoder"])
    model.projector.load_state_dict(best["projector"])
    torch.save({"encoder_state": best["encoder"], "projector_state": best["projector"], "epoch": best["epoch"]},
               data / f"run4_ckpt_{name.removeprefix('opentslm-ft-')}.pt")
    write_jsonl(data / f"run4_val_pred_{name}.jsonl", best["val_rows"])
    t0 = time.perf_counter()
    test_rows, _ = predict(tests["A"] + tests["B"])
    note.update(kept_epoch=best["epoch"], val_f1=round(best["f1"], 4), total_seconds=round(time.perf_counter() - t_all, 1),
                test_seconds_per_case=round((time.perf_counter() - t0) / len(test_rows), 4),
                test_unparsed=sum(r["answer"] == "unparsed" for r in test_rows), peak_gpu_mb=round(oc.peak_gpu_mb()))
    write_jsonl(data / f"run4_pred_{name}.jsonl", test_rows)
    (data / f"run4_note_{name}.json").write_text(json.dumps(note, indent=1), encoding="utf-8")
    print(f"{name}: kept epoch {best['epoch']} (validation macro-F1 {best['f1']:.3f}), {note['total_seconds']} s in all, "
          f"peak GPU memory {note['peak_gpu_mb']} MB")


# ---------- report ----------

def answers(path: Path) -> dict[str, str]:
    return {r["id"]: score.parse_answer(r["answer"], r.get("raw")) for r in read_jsonl(path)}


def bootstrap_diff(rows: list[dict], label: str, a: dict[str, str], b: dict[str, str]) -> tuple[float, float, float]:
    """Macro-F1 of a minus b on the same cases, and the 95% interval of a paired bootstrap."""
    def diff(part):
        return (score.macro_f1([(c[label], a[c["id"]]) for c in part]) - score.macro_f1([(c[label], b[c["id"]]) for c in part]))
    rng = random.Random(f"{SEED}-run4-bootstrap")
    draws = sorted(diff([rows[rng.randrange(len(rows))] for _ in rows]) for _ in range(BOOTSTRAP))
    return diff(rows), draws[int(0.025 * BOOTSTRAP)], draws[int(0.975 * BOOTSTRAP) - 1]


def report(data: Path) -> None:
    tests = test_sets(data)
    notes = {p.name[len("run4_note_"):-5]: json.loads(p.read_text(encoding="utf-8")) for p in sorted(data.glob("run4_note_*.json"))}

    def f1(preds: dict[str, str], rows: list[dict], label: str) -> float:
        return score.macro_f1([(c[label], preds.get(c["id"], "unparsed")) for c in rows])

    print("| Row | Trained for | Validation F1 | Test A `recent` | Test A `window` | Test B `recent` | Test B `window` |")
    print("|---|---|---|---|---|---|---|")
    cells = lambda preds: " | ".join(f"{f1(preds, tests[s], t):.2f}" for s in ("A", "B") for t in LABELS)
    import collections
    maj = " | ".join(f"{score.macro_f1([(c[t], collections.Counter(x[t] for x in tests[s]).most_common(1)[0][0]) for c in tests[s]]):.2f}"
                    for s in ("A", "B") for t in LABELS)
    print(f"| majority class | - | - | {maj} |")
    for reader in EXISTING:
        print(f"| {reader} | not trained | - | {cells(answers(data / f'pred_{reader}.jsonl'))} |")
    for name, note in notes.items():
        preds = answers(data / f"run4_pred_{name}.jsonl")
        own = {s: f1(preds, tests[s], note["label"]) for s in ("A", "B")}
        row = " | ".join(f"{own[s]:.2f}" if t == note["label"] else "-" for s in ("A", "B") for t in LABELS)
        print(f"| {name}{'' if note.get('planned', True) else ' (not planned)'} | `{note['label']}` | {note['val_f1']:.3f} | {row} |")

    print("\nRule 2: fine-tune minus the better simple baseline (macro-F1, 95% interval of a paired bootstrap)\n")
    print("| Label | Fine-tune (form by validation) | Baseline (by validation) | Test | Fine-tune | Baseline | Difference | 95% interval |")
    print("|---|---|---|---|---|---|---|---|")
    for label in LABELS:
        ft = [n for n in notes if n.startswith(f"opentslm-ft-{label}-") and notes[n].get("planned", True)]
        base = [n for n in notes if n in (f"logreg-{label}", f"gbt-{label}")]
        if not ft or not base:
            continue
        ft_best = max(ft, key=lambda n: notes[n]["val_f1"])
        base_best = max(base, key=lambda n: notes[n]["val_f1"])
        a, b = answers(data / f"run4_pred_{ft_best}.jsonl"), answers(data / f"run4_pred_{base_best}.jsonl")
        for s in ("A", "B"):
            d, lo, hi = bootstrap_diff(tests[s], label, a, b)
            print(f"| `{label}` | {ft_best} | {base_best} | {s} (n={len(tests[s])}) | {f1(a, tests[s], label):.2f} | "
                  f"{f1(b, tests[s], label):.2f} | {d:+.2f} | {lo:+.2f} to {hi:+.2f} |")

    print("\nRun times\n")
    for name, note in notes.items():
        if "epochs" in note:
            ep = note["epochs"]
            print(f"- {name}: {note['total_seconds']} s in all; training {sum(e['train_seconds'] for e in ep):.0f} s for {len(ep)} epochs "
                  f"({ep[0]['cases_per_second']} cases per second), kept epoch {note['kept_epoch']}, peak GPU memory {note['peak_gpu_mb']} MB, "
                  f"{note['test_seconds_per_case']} s per test case, validation F1 per epoch {[e['val_f1'] for e in ep]}, "
                  f"unparsed on test {note['test_unparsed']}")
        else:
            print(f"- {name}: fit {note['fit_seconds']} s on CPU, {note['test_seconds_per_case'] * 1000:.3f} ms per test case")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("step", choices=("data", "baseline", "finetune", "report"))
    ap.add_argument("--label", choices=LABELS)
    ap.add_argument("--form", choices=FORMS)
    ap.add_argument("--data", type=Path, default=DATA)
    ap.add_argument("--idd", type=Path, default=fetch_idd.IDD_DIR)
    ap.add_argument("--epochs", type=int, default=EPOCHS, help=f"finetune only; {EPOCHS} is the design, anything else is marked as not planned")
    ap.add_argument("--probe", type=int, help="finetune only: train on the first N cases for one epoch to time it; nothing is evaluated or written")
    args = ap.parse_args()
    if args.step == "data":
        build_samples(args.data, args.idd)
    elif args.step == "baseline":
        run_baselines(args.data)
    elif args.step == "finetune":
        finetune(args.label, args.form, args.data, args.probe, args.epochs)
    else:
        report(args.data)


if __name__ == "__main__":
    main()
