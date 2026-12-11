"""OpenTSLM on the wastewater cases of ARC-58. Design and rules: ww_opentslm.md.

    python -m experiments.tslm.ww_opentslm zeroshot                         # part 1, off the shelf (GPU)
    python -m experiments.tslm.ww_opentslm simple                           # logreg and gbt on the raw points (CPU)
    python -m experiments.tslm.ww_opentslm finetune --form both --phase val     # choose the number of epochs (GPU)
    python -m experiments.tslm.ww_opentslm finetune --form both --phase final   # train on the whole train split, test once
    python -m experiments.tslm.ww_opentslm report

Tests of the pure parts: python -m unittest experiments.tslm.test_ww_opentslm (no model load).

GPU steps need the environment of setup.md. From a worktree add `--data <main checkout>/data/tslm/ww`.
Written to --data: `pred_opentslm-…__<label>[__trend].jsonl` in the format `ww_score.py` reads, and
`ot_*` files (notes, validation predictions, simple models' answers, checkpoints) that it does not read.
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import math
import random
import re
import statistics
import time
from datetime import date, timedelta
from pathlib import Path

from experiments.tslm import ww_baselines as wb
from experiments.tslm.score import macro_f1, parse_answer, read_jsonl
from experiments.tslm.ww_cases import CLASSES, OUT_DIR, usable

SEED = 20261206
REPO = "OpenTSLM/llama-3.2-1b-tsqa-sp"
ZERO_READER = "opentslm-llama-1b-sp-ww128"
FORMS = ("ww", "cases", "both")
LAG_FORMS = ("ww_lag7", "both_lag7")       # not in the design: wastewater as old as on BAG's Wednesday release
MAX_EPOCHS = 8
LETTER = {"flat": "a", "rising": "b", "falling": "c"}
VIRUS = {"flu_a": "influenza A", "flu_b": "influenza B", "covid": "SARS-CoV-2", "rsv": "RSV"}
CASE_FILES = ("cases.jsonl", "trend_cases.jsonl", "test_all.jsonl", "train_cases.jsonl")
# ARC-58's question, word for word (readers/claude_ww.py, CASES_QUESTION)
CASES_QUESTION = """Let A be the sum of the last two weekly case values above, and B the sum of the next two weeks, which are not shown. Predict the ratio (B + 5) / (A + 5):
(a) between 0.8 and 1.25: about the same
(b) 1.25 or more: clearly higher
(c) 0.8 or less: clearly lower
Only answer (a), (b), or (c)."""
POST = "Answer:"
_CHOICE = re.compile(r"\(([abc])\)")       # the same pattern as opentslm_common.parse_choice


def stored_answer(text: str) -> str:
    """The `answer` of a prediction row: the first (a), (b) or (c) in the model's text. Without one, the
    text itself (first 80 characters), which the scorers count as a parse failure unless it is a class word."""
    m = _CHOICE.search(text)
    return f"({m.group(1)})" if m else text.strip()[:80]


def week_bootstrap(cases: list[dict], answers_a: dict[str, str], answers_b: dict[str, str]) -> dict:
    """macro-F1(b) - macro-F1(a) on the cases both answered, with ARC-58's week-block bootstrap
    (ww_baselines.bootstrap: ISO weeks resampled, 2,000 times, seed 20261206)."""
    preds: dict[str, dict] = collections.defaultdict(dict)
    for name, answers in (("a", answers_a), ("b", answers_b)):
        for i, ans in answers.items():
            preds[i][name] = {"answer": ans}
    for c in cases:
        preds[c["id"]]
    return wb.bootstrap(cases, preds, "a", "b")


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8", newline="\n")


def sha(data: Path) -> dict[str, str]:
    return {f: hashlib.sha256((data / f).read_bytes()).hexdigest()[:16] for f in CASE_FILES}


def splits(data: Path) -> dict[str, list[dict]]:
    """fit / val inside the train split (ARC-58's validation cut), the whole train split, the usable test cases."""
    train = [c for c in read_jsonl(data / "train_cases.jsonl") if usable(c)]
    return {"train": train,
            "fit": [c for c in train if date.fromisoformat(c["day_end"]) + timedelta(days=14) <= wb.VALIDATION_SPLIT],
            "val": [c for c in train if date.fromisoformat(c["day_end"]) > wb.VALIDATION_SPLIT],
            "test": [c for c in read_jsonl(data / "test_all.jsonl") if usable(c)]}


def stretch(values: list[float], n: int) -> list[float]:
    if len(values) == n:
        return [float(v) for v in values]
    out = []
    for i in range(n):
        x = i * (len(values) - 1) / (n - 1)
        lo = int(x)
        hi = min(lo + 1, len(values) - 1)
        out.append(values[lo] + (values[hi] - values[lo]) * (x - lo))
    return out


def series_of(case: dict, form: str) -> list[tuple[str, list[float]]]:
    """(name, values) per series of a form; cases first, as in the design."""
    ww = [float(v) for v in case["ww128"]]
    if form.endswith("_lag7"):
        ww = ww[:-7]          # the 121 days up to t_end - 7; padded to the patch size like any other series
    cases = stretch(case["w16"], 128)
    base = form.removesuffix("_lag7")
    return {"ww": [("wastewater", ww)], "cases": [("weekly case", cases)],
            "both": [("weekly case", cases), ("wastewater", ww)]}[base]


def features(case: dict, form: str) -> list[float]:
    """What OpenTSLM is given: per series the z-scored points, log10(mean + 1), log10(std + 1); plus the virus."""
    out = []
    for _, v in series_of(case, form):
        mean, std = statistics.fmean(v), statistics.stdev(v)
        out += [(x - mean) / std if std > 0 else 0.0 for x in v] + [math.log10(mean + 1), math.log10(std + 1)]
    return out + [float(case["virus"] == k) for k in VIRUS]


def groups(cases: list[dict]) -> dict[str, list[dict]]:
    return {"main": [c for c in cases if c["virus"] in wb.MAIN_VIRUSES], "rsv": [c for c in cases if c["virus"] == "rsv"],
            "all": cases}


def f1(cases: list[dict], answers: dict[str, str], label: str = "cases_2w") -> float:
    return macro_f1([(c[label], answers.get(c["id"], "unparsed")) for c in cases])


# ---------- OpenTSLM inputs ----------

def ft_item(case: dict, form: str) -> dict:
    import torch
    from opentslm.prompt.full_prompt import FullPrompt
    from opentslm.prompt.text_prompt import TextPrompt
    from opentslm.prompt.text_time_series_prompt import TextTimeSeriesPrompt

    parts = []
    for name, values in series_of(case, form):
        s = torch.tensor(values, dtype=torch.float32)
        mean, std = s.mean().item(), s.std().item()
        parts.append(TextTimeSeriesPrompt(f"This is the {name} series, it has mean {mean:.4f} and std {std:.4f}.",
                                          ((s - mean) / (std + 1e-8)).tolist()))
    pre = (f"You are an expert in time series analysis. The data are for {VIRUS[case['virus']]} in one Swiss region.\n"
           + CASES_QUESTION)
    return FullPrompt(TextPrompt(pre), parts, TextPrompt(POST)).to_dict()


# ---------- part 1: off the shelf ----------

def zeroshot(data: Path) -> None:
    import torch

    from experiments.tslm.readers import opentslm_common as oc

    torch.cuda.reset_peak_memory_stats()
    model = oc.load(REPO)
    note = {"repo": REPO, "files": sha(data), "runs": {}}
    for label, file, suffix in (("ww_trend_now", "trend_cases.jsonl", "__trend"), ("ww_trend_now", "cases.jsonl", ""),
                                ("cases_2w", "cases.jsonl", "")):
        rows, t0 = [], time.perf_counter()
        for c in read_jsonl(data / file):
            texts, secs = oc.generate(model, [oc.trend_sample([float(v) for v in c["ww128"]])], max_new_tokens=20)
            rows.append({"id": c["id"], "answer": stored_answer(texts[0]), "raw": texts[0],
                         "seconds": round(secs, 4), "tokens": len(model.tokenizer(texts[0], add_special_tokens=False)["input_ids"]),
                         "model": REPO, "input": "ww128"})
        name = f"pred_{ZERO_READER}__{label}{suffix}.jsonl"
        write_jsonl(data / name, rows)
        note["runs"][name] = {"cases": len(rows), "seconds": round(time.perf_counter() - t0, 1),
                              "unparsed": sum(not r["answer"].startswith("(") for r in rows)}
        print(name, note["runs"][name])
    note["peak_gpu_mb"] = round(oc.peak_gpu_mb())
    (data / "ot_note_zeroshot.json").write_text(json.dumps(note, indent=1), encoding="utf-8")


# ---------- simple models on the raw points ----------

def simple(data: Path, forms=FORMS) -> None:
    from sklearn.ensemble import HistGradientBoostingClassifier
    from sklearn.linear_model import LogisticRegression

    sp = splits(data)
    for form in forms:
        for kind in ("logreg", "gbt"):
            def make():
                return (LogisticRegression(max_iter=2000, class_weight="balanced") if kind == "logreg"
                        else HistGradientBoostingClassifier(class_weight="balanced", random_state=SEED))
            name = f"{kind}-raw-{form}"
            note = {"model": name, "form": form, "planned": form in FORMS, "files": sha(data)}
            for phase, tr, te in (("val", sp["fit"], sp["val"]), ("test", sp["train"], sp["test"])):
                t0 = time.perf_counter()
                m = make().fit([features(c, form) for c in tr], [c["cases_2w"] for c in tr])
                note[f"{phase}_fit_seconds"] = round(time.perf_counter() - t0, 2)
                ans = [str(a) for a in m.predict([features(c, form) for c in te])]
                write_jsonl(data / f"ot_{phase}_pred_{name}.jsonl", [{"id": c["id"], "answer": a} for c, a in zip(te, ans)])
                if phase == "val":
                    note["val_f1"] = round(f1(te, {c["id"]: a for c, a in zip(te, ans)}), 4)
            (data / f"ot_note_{name}.json").write_text(json.dumps(note, indent=1), encoding="utf-8")
            print(f"{name}: validation macro-F1 {note['val_f1']:.3f}")


# ---------- part 2: fine-tune ----------

def finetune(form: str, phase: str, data: Path, probe: bool = False) -> None:
    import torch
    from opentslm.model_config import GRAD_CLIP_NORM, LR_ENCODER, LR_PROJECTOR, PATCH_SIZE, WARMUP_FRAC, WEIGHT_DECAY
    from opentslm.time_series_datasets.util import extend_time_series_to_match_patch_size_and_aggregate
    from transformers import get_linear_schedule_with_warmup

    from experiments.tslm.readers import opentslm_common as oc

    name = f"opentslm-ft-{form}"
    sp = splits(data)
    if phase == "val":
        train, evaluate, epochs = sp["fit"], sp["val"], MAX_EPOCHS
    else:
        val_note = json.loads((data / f"ot_note_{name}-val.json").read_text(encoding="utf-8"))
        train, evaluate, epochs = sp["train"], sp["test"], val_note["kept_epoch"]
    by_class = {k: [c for c in train if c["cases_2w"] == k] for k in CLASSES}
    per_class = max(len(v) for v in by_class.values())
    batch_size = 4

    torch.manual_seed(SEED)
    torch.cuda.reset_peak_memory_stats()
    model = oc.load(REPO)
    eos = model.get_eos_token()
    for p in model.llm.parameters():
        p.requires_grad = False
    optimizer = torch.optim.AdamW([{"params": model.encoder.parameters(), "lr": LR_ENCODER},
                                   {"params": model.projector.parameters(), "lr": LR_PROJECTOR}], weight_decay=WEIGHT_DECAY)
    steps = epochs * math.ceil(3 * per_class / batch_size)
    scheduler = get_linear_schedule_with_warmup(optimizer, int(WARMUP_FRAC * steps), steps)
    trainable = [p for g in optimizer.param_groups for p in g["params"]]

    def predict(rows: list[dict]) -> tuple[list[dict], float]:
        model.eval()
        out, t0 = [], time.perf_counter()
        with torch.no_grad():
            for c in rows:
                batch = extend_time_series_to_match_patch_size_and_aggregate([ft_item(c, form)], patch_size=PATCH_SIZE)
                text = model.generate(batch, max_new_tokens=20, do_sample=False)[0]
                out.append({"id": c["id"], "answer": stored_answer(text), "raw": text})
        secs = (time.perf_counter() - t0) / max(len(rows), 1)
        for r in out:
            r["seconds"] = round(secs, 4)
        return out, secs

    note = {"model": name, "form": form, "phase": phase, "planned": form in FORMS, "repo": REPO, "files": sha(data),
            "train_cases": len(train), "cases_per_epoch": 3 * per_class, "epochs_run": epochs, "epochs": [],
            "gpu": torch.cuda.get_device_name(0)}
    best = {"f1": -1.0}
    t_all = time.perf_counter()
    for epoch in range(epochs):
        model.encoder.train()
        model.projector.train()
        rng = random.Random(f"{SEED}-ww-{phase}-epoch-{epoch}")
        order = [c for k in CLASSES for c in rng.choices(by_class[k], k=per_class)]
        rng.shuffle(order)
        if probe:
            order = order[:400]
        t0, losses = time.perf_counter(), []
        for i in range(0, len(order), batch_size):
            items = []
            for c in order[i:i + batch_size]:
                it = ft_item(c, form)
                it["answer"] = f"({LETTER[c['cases_2w']]}){eos}"
                items.append(it)
            loss = model.compute_loss(extend_time_series_to_match_patch_size_and_aggregate(items, patch_size=PATCH_SIZE))
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(trainable, GRAD_CLIP_NORM)
            optimizer.step()
            scheduler.step()
            losses.append(loss.item())
        secs = time.perf_counter() - t0
        row = {"epoch": epoch + 1, "train_seconds": round(secs, 1), "train_loss": round(statistics.fmean(losses), 4),
               "cases_per_second": round(len(order) / secs, 1), "peak_gpu_mb": round(oc.peak_gpu_mb())}
        if probe:
            print("probe:", row)
            return
        if phase == "val":
            rows, _ = predict(evaluate)
            answers = {r["id"]: parse_answer(r["answer"], r["raw"]) for r in rows}
            row.update(val_f1=round(f1(evaluate, answers), 4), val_f1_main=round(f1(groups(evaluate)["main"], answers), 4),
                       val_unparsed=sum(not r["answer"].startswith("(") for r in rows))
            if row["val_f1"] > best["f1"]:
                best = {"f1": row["val_f1"], "epoch": epoch + 1, "rows": rows}
        note["epochs"].append(row)
        print(row, flush=True)
    if phase == "val":
        note.update(kept_epoch=best["epoch"], val_f1=best["f1"])
        write_jsonl(data / f"ot_val_pred_{name}.jsonl", best["rows"])
    else:
        rows, secs = predict(evaluate)
        note.update(test_seconds_per_case=round(secs, 4), test_unparsed=sum(not r["answer"].startswith("(") for r in rows))
        write_jsonl(data / f"pred_{name}__cases_2w.jsonl", [dict(r, model=name, input=form) for r in rows])
        torch.save({"encoder_state": model.encoder.state_dict(), "projector_state": model.projector.state_dict(),
                    "epoch": epochs}, data / f"ot_ckpt_{form}.pt")
    note.update(total_seconds=round(time.perf_counter() - t_all, 1), peak_gpu_mb=round(oc.peak_gpu_mb()))
    (data / f"ot_note_{name}-{phase}.json").write_text(json.dumps(note, indent=1), encoding="utf-8")
    print(f"{name} {phase}: {note['total_seconds']} s, peak GPU memory {note['peak_gpu_mb']} MB, "
          + (f"kept epoch {best['epoch']} (validation macro-F1 {best['f1']:.3f})" if phase == "val" else f"{epochs} epochs"))


# ---------- report ----------

def report(data: Path) -> None:
    sp = splits(data)
    val, test = sp["val"], sp["test"]
    arc58 = ("majority", "no change", "surge model", "LR cases", "LR cases+WW", "LR cases+WW lag7")
    vp = {r["id"]: r for r in read_jsonl(data / "validation_preds.jsonl")}
    bp = {r["id"]: r for r in read_jsonl(data / "baselines_preds.jsonl")}
    rows: dict[str, dict] = {}     # name -> {val: {id: answer}, test: {id: answer}, planned, kind}
    for m in arc58:
        rows[m] = {"val": {i: r[m] for i, r in vp.items() if r.get(m)}, "test": {i: r[m] for i, r in bp.items() if r.get(m)},
                   "planned": True, "kind": "simple" if m.startswith("LR") else "reference"}
    for p in sorted(data.glob("ot_note_*-raw-*.json")):
        n = json.loads(p.read_text(encoding="utf-8"))
        rows[n["model"]] = {"val": {r["id"]: r["answer"] for r in read_jsonl(data / f"ot_val_pred_{n['model']}.jsonl")},
                            "test": {r["id"]: r["answer"] for r in read_jsonl(data / f"ot_test_pred_{n['model']}.jsonl")},
                            "planned": n["planned"], "kind": "simple"}
    notes = {}
    for p in sorted(data.glob("ot_note_opentslm-ft-*-final.json")):
        n = json.loads(p.read_text(encoding="utf-8"))
        v = json.loads((data / f"ot_note_{n['model']}-val.json").read_text(encoding="utf-8"))
        notes[n["model"]] = (v, n)
        rows[n["model"]] = {"val": {r["id"]: parse_answer(r["answer"], r["raw"]) for r in read_jsonl(data / f"ot_val_pred_{n['model']}.jsonl")},
                            "test": {r["id"]: parse_answer(r["answer"], r["raw"]) for r in read_jsonl(data / f"pred_{n['model']}__cases_2w.jsonl")},
                            "planned": n["planned"], "kind": "finetune"}

    def cell(cases, answers):
        covered = [c for c in cases if c["id"] in answers]
        return f"{f1(covered, answers):.2f}" if covered else "-"

    gv, gt = groups(val), groups(test)
    print(f"cases_2w, macro-F1. Validation {len(val)} cases, test {len(test)} usable cases "
          f"({len(gt['main'])} flu A + flu B + SARS-CoV-2, {len(gt['rsv'])} RSV)\n")
    print("| Row | Validation, all | Test, flu A + flu B + SARS-CoV-2 | Test, RSV |")
    print("|---|---|---|---|")
    for name, r in rows.items():
        mark = "" if r["planned"] else " (not planned)"
        print(f"| {name}{mark} | {cell(gv['all'], r['val'])} | {cell(gt['main'], r['test'])} | {cell(gt['rsv'], r['test'])} |")

    def boot(cases, a, b):
        return week_bootstrap(cases, rows[a]["test"], rows[b]["test"])

    planned_ft = [n for n in rows if rows[n]["kind"] == "finetune" and rows[n]["planned"]]
    seeing_ww = [n for n in planned_ft if n in ("opentslm-ft-ww", "opentslm-ft-both")]
    if not seeing_ww:
        return
    vf = lambda n: f1([c for c in val if c["id"] in rows[n]["val"]], rows[n]["val"])
    reported = max(seeing_ww, key=vf)
    simple_planned = [n for n in rows if rows[n]["kind"] == "simple" and rows[n]["planned"] and n != "LR cases+WW lag7"]
    better = max(simple_planned, key=vf)
    print(f"\nReported fine-tune (higher validation score of ww and both): {reported} ({vf(reported):.3f})")
    print(f"Better simple model on validation: {better} ({vf(better):.3f}); candidates: "
          + ", ".join(f"{n} {vf(n):.3f}" for n in simple_planned))
    print("\n| Comparison (b minus a) | Group | Cases | Weeks | a | b | Difference | 95% interval | Above zero |")
    print("|---|---|---|---|---|---|---|---|---|")
    pairs = [("Rule 1", "LR cases", reported), ("Rule 2", better, reported)]
    if "opentslm-ft-cases" in rows and "opentslm-ft-both" in rows:
        pairs.append(("Wastewater inside OpenTSLM", "opentslm-ft-cases", "opentslm-ft-both"))
    for extra in [n for n in rows if not rows[n]["planned"] and rows[n]["kind"] == "finetune"]:
        pairs += [(f"Not planned, {extra}", "LR cases", extra), (f"Not planned, {extra}", "LR cases+WW lag7", extra)]
    for title, a, b in pairs:
        for g in ("main", "rsv"):
            r = boot(gt[g], a, b)
            fa = f1([c for c in gt[g] if c["id"] in rows[a]["test"]], rows[a]["test"])
            fb = f1([c for c in gt[g] if c["id"] in rows[b]["test"]], rows[b]["test"])
            print(f"| {title}: {b} minus {a} | {g} | {r['n_cases']} | {r['n_weeks']} | {fa:.2f} | {fb:.2f} | {r['diff']:+.2f} | "
                  f"{r['ci95'][0]:+.2f} to {r['ci95'][1]:+.2f} | {'yes' if r['helps'] else 'no'} |")
    print("\nRun times")
    for name, (v, n) in notes.items():
        ve = v["epochs"]
        print(f"- {name}: validation phase {v['total_seconds']} s ({len(ve)} epochs of {v['cases_per_epoch']} cases, "
              f"{ve[0]['cases_per_second']} cases per second; validation F1 per epoch {[e['val_f1'] for e in ve]}, kept {v['kept_epoch']}); "
              f"final {n['total_seconds']} s ({n['epochs_run']} epochs of {n['cases_per_epoch']} cases); peak GPU memory "
              f"{max(v['peak_gpu_mb'], n['peak_gpu_mb'])} MB; {n['test_seconds_per_case']} s per test case; unparsed on test {n['test_unparsed']}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("step", choices=("zeroshot", "simple", "finetune", "report"))
    ap.add_argument("--form", choices=FORMS + LAG_FORMS)
    ap.add_argument("--phase", choices=("val", "final"))
    ap.add_argument("--data", type=Path, default=OUT_DIR)
    ap.add_argument("--lag", action="store_true", help="simple only: the lagged forms (not in the design)")
    ap.add_argument("--probe", action="store_true", help="finetune only: time 400 training cases, write nothing")
    args = ap.parse_args()
    if args.step == "zeroshot":
        zeroshot(args.data)
    elif args.step == "simple":
        simple(args.data, LAG_FORMS if args.lag else FORMS)
    elif args.step == "finetune":
        finetune(args.form, args.phase, args.data, args.probe)
    else:
        report(args.data)


if __name__ == "__main__":
    main()
