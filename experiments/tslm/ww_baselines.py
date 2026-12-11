"""Code baselines on `cases_2w`: does wastewater improve the two-week illness forecast over cases alone?

    python -m experiments.tslm.ww_baselines          # data/tslm/ww/ -> baselines.json, baseline_preds.jsonl, tables

Reads train_cases.jsonl and test_all.jsonl from ww_cases.py and keeps the usable cases (in season,
ISO weeks 40-20, no lab-method change in the 35 days of the features). Every model is fitted on the
train split only (label window ended by 30 Jun 2025) and scored on the test split (t_end after it).

    majority          the most common cases_2w class of the virus in the train split
    no change         always "flat" (y_hat = 0)
    surge model       surge_model.fit (y_hat = a*g + b*s) on the canton series (national for RSV), rows
                      whose target window ended before the split; class = direction(y_hat)
    LR cases          multinomial logistic regression on g, g_prev, s, log_now (case features only)
    LR cases+WW       the same plus ww_d7, ww_d14, ww_d28, ww_level, ww_trend_num (wastewater on day t_end)
    LR cases+WW lag7  the same with the wastewater features of day t_end - 7, what BAG's Wednesday release
                      holds (wastewater lags the cases by about a week there, ww_vintages.py)

For the reading label `ww_trend_now` (BAG's trend on day t_end) there is one small model, as a check on
whether the reading needs more than a few slopes:

    LR WW (trend)     logistic regression on ww_d7, ww_d14, ww_d28, ww_level (not ww_trend_num, which is
                      the label itself), per virus, same settings

One model per virus (flu A, flu B, SARS-CoV-2, RSV): what a wastewater slope means differs by virus.
Logistic regressions: standardised features, C = 1, class_weight balanced, lbfgs.

Question 1 (rule in docs/DECISIONS.md, fixed before the test results were looked at): pooled over the
flu A, flu B and SARS-CoV-2 test cases, the macro-F1 of LR cases+WW minus LR cases, with a 95% interval
from a week-block bootstrap (resample ISO weeks with replacement, 2000 times, seed 20261206): cases of
one week share their label across plants and viruses, so weeks are the unit. RSV is judged separately.
"""
from __future__ import annotations

import argparse
import collections
import json
import math
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from experiments.tslm import fetch_idd
from experiments.tslm.cases import direction
from experiments.tslm.score import macro_f1, read_jsonl
from experiments.tslm.ww_cases import CLASSES, SEED, SPLIT, OUT_DIR, usable

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
import surge_model as sm  # noqa: E402

CASE_FEATURES = ("g", "g_prev", "s", "log_now")
WW_FEATURES = ("ww_d7", "ww_d14", "ww_d28", "ww_level", "ww_trend_num")
MODELS = ("majority", "no change", "surge model", "LR cases", "LR cases+WW", "LR cases+WW lag7")
TREND_FEATURES = ("ww_d7", "ww_d14", "ww_d28", "ww_level")
TREND_MODEL = "LR WW (trend)"
MAIN_VIRUSES = ("flu_a", "flu_b", "covid")       # canton case labels: question 1
RSV = ("rsv",)                                    # national RSV curve: judged separately
B = 2000


def features(c: dict, model: str) -> list[float] | None:
    f = c["feat"]
    if model == TREND_MODEL:
        return [f[k] for k in TREND_FEATURES]
    xs = [f[k] for k in CASE_FEATURES]
    if model == "LR cases+WW":
        xs += [f[k] for k in WW_FEATURES]
    elif model == "LR cases+WW lag7":
        if any(f"{k}_lag7" not in f for k in WW_FEATURES):
            return None
        xs += [f[f"{k}_lag7"] for k in WW_FEATURES]
    return xs


def fit_lr(train: list[dict], model: str, label: str = "cases_2w"):
    rows = [(features(c, model), c[label]) for c in train]
    rows = [(x, y) for x, y in rows if x is not None]
    clf = make_pipeline(StandardScaler(), LogisticRegression(C=1.0, class_weight="balanced", max_iter=2000))
    clf.fit(np.array([x for x, _ in rows]), [y for _, y in rows])
    return clf


def surge_coefs(idd: dict, regions_for: dict[str, tuple[str, ...]], split: date = SPLIT) -> dict[str, list[float]]:
    """surge_model.fit per case pathogen on every region's rows whose target window ended by `split`."""
    out = {}
    for pathogen, regions in regions_for.items():
        train = []
        for r in regions:
            series = idd.get(r, {}).get(pathogen)
            if series:
                train += [row for row in sm.rows({pathogen: series}) if sm.usable(row) and row.y is not None
                          and row.t + timedelta(days=6) + timedelta(weeks=2) <= split]
        out[pathogen] = sm.fit(train)
    return out


def predict_all(train: list[dict], test: list[dict], coefs: dict[str, list[float]]) -> dict[str, dict[str, dict]]:
    """{case id: {model: {"answer": class, "proba": [p rising, p flat, p falling] or None}}}"""
    preds: dict[str, dict[str, dict]] = collections.defaultdict(dict)
    for virus in sorted({c["virus"] for c in test}):
        tr = [c for c in train if c["virus"] == virus]
        te = [c for c in test if c["virus"] == virus]
        top = collections.Counter(c["cases_2w"] for c in tr).most_common(1)[0][0]
        for c in te:
            preds[c["id"]]["majority"] = {"answer": top, "proba": None}
            preds[c["id"]]["no change"] = {"answer": "flat", "proba": None}
            a, b = coefs[c["pathogen"]]
            preds[c["id"]]["surge model"] = {"answer": direction(a * c["feat"]["g"] + b * c["feat"]["s"]), "proba": None}
        for model in ("LR cases", "LR cases+WW", "LR cases+WW lag7"):
            clf = fit_lr(tr, model)
            order = list(clf.classes_)
            for c in te:
                x = features(c, model)
                if x is None:
                    continue
                p = clf.predict_proba(np.array([x]))[0]
                preds[c["id"]][model] = {"answer": order[int(np.argmax(p))],
                                         "proba": [round(float(p[order.index(k)]), 5) for k in CLASSES]}
        clf = fit_lr(tr, TREND_MODEL, "ww_trend_now")
        for c in te:
            preds[c["id"]][TREND_MODEL] = {"answer": str(clf.predict(np.array([features(c, TREND_MODEL)]))[0]),
                                           "proba": None}
    return preds


def scores(cases: list[dict], preds: dict, model: str, label: str = "cases_2w") -> dict:
    pairs = [(c[label], preds[c["id"]][model]["answer"]) for c in cases if model in preds[c["id"]]]
    out = {"n": len(pairs), "macro_f1": round(macro_f1(pairs), 4) if pairs else None,
           "accuracy": round(sum(t == p for t, p in pairs) / len(pairs), 4) if pairs else None}
    probs = [(c[label], preds[c["id"]][model]["proba"]) for c in cases
             if model in preds[c["id"]] and preds[c["id"]][model]["proba"]]
    if probs:
        out["log_loss"] = round(-sum(math.log(max(p[CLASSES.index(t)], 1e-15)) for t, p in probs) / len(probs), 4)
    return out


def bootstrap(cases: list[dict], preds: dict, a: str, b: str, n: int = B, seed: int = SEED) -> dict:
    """macro-F1(b) - macro-F1(a) on the cases both models answered, 95% week-block bootstrap interval."""
    both = [c for c in cases if a in preds[c["id"]] and b in preds[c["id"]]]
    weeks = collections.defaultdict(list)
    for c in both:
        weeks[c["week_end"]].append(c)
    keys = sorted(weeks)

    def diff(sel):
        pa = [(c["cases_2w"], preds[c["id"]][a]["answer"]) for c in sel]
        pb = [(c["cases_2w"], preds[c["id"]][b]["answer"]) for c in sel]
        return macro_f1(pb) - macro_f1(pa)

    point = diff(both)
    rng = np.random.default_rng(seed)
    reps = []
    for _ in range(n):
        pick = rng.integers(0, len(keys), len(keys))
        reps.append(diff([c for i in pick for c in weeks[keys[i]]]))
    lo, hi = np.percentile(reps, [2.5, 97.5])
    return {"a": a, "b": b, "n_cases": len(both), "n_weeks": len(keys), "diff": round(point, 4),
            "ci95": [round(float(lo), 4), round(float(hi), 4)], "helps": bool(lo > 0)}


VALIDATION_SPLIT = date(2024, 6, 30)


def run(d: Path = OUT_DIR, validate: bool = False) -> tuple[dict, dict]:
    """Fit on train, score on test. validate=True never reads the test split: it splits the train cases
    at VALIDATION_SPLIT instead (for checking the code before the test results are looked at)."""
    train = [c for c in read_jsonl(d / "train_cases.jsonl") if usable(c)]
    split = SPLIT
    if validate:
        split = VALIDATION_SPLIT
        test = [c for c in train if date.fromisoformat(c["day_end"]) > split]
        train = [c for c in train if date.fromisoformat(c["day_end"]) + timedelta(days=14) <= split]
    else:
        test = [c for c in read_jsonl(d / "test_all.jsonl") if usable(c)]
    regions = sorted({c["region"] for c in train + test})
    coefs = surge_coefs(fetch_idd.load(), {"flu": tuple(regions), "covid": tuple(regions), "rsv": ("CH",)}, split)
    preds = predict_all(train, test, coefs)
    groups = {"flu A + flu B + SARS-CoV-2": [c for c in test if c["virus"] in MAIN_VIRUSES],
              **{v: [c for c in test if c["virus"] == v] for v in ("flu_a", "flu_b", "covid", "rsv")},
              "main, low counts": [c for c in test if c["virus"] in MAIN_VIRUSES and c["low_counts"]],
              "main, not low counts": [c for c in test if c["virus"] in MAIN_VIRUSES and not c["low_counts"]]}
    res = {"split": split.isoformat(), "validation": validate, "n_train": len(train), "n_test": len(test),
           "surge_coefficients": {k: [round(x, 4) for x in v] for k, v in coefs.items()},
           "groups": {g: {m: scores(cs, preds, m) for m in MODELS} for g, cs in groups.items()},
           "ww_trend_now": {g: {TREND_MODEL: scores(cs, preds, TREND_MODEL, "ww_trend_now")}
                            for g, cs in groups.items()},
           "question_1": {
               "primary": bootstrap(groups["flu A + flu B + SARS-CoV-2"], preds, "LR cases", "LR cases+WW"),
               "lag7": bootstrap(groups["flu A + flu B + SARS-CoV-2"], preds, "LR cases", "LR cases+WW lag7"),
               "rsv": bootstrap(groups["rsv"], preds, "LR cases", "LR cases+WW"),
               "rsv_lag7": bootstrap(groups["rsv"], preds, "LR cases", "LR cases+WW lag7")}}
    return res, preds


def table(res: dict) -> str:
    gs = list(res["groups"])
    lines = ["| Model | " + " | ".join(gs) + " |", "|---" * (len(gs) + 1) + "|"]
    for m in MODELS:
        cells = []
        for g in gs:
            s = res["groups"][g][m]
            cells.append("-" if s["macro_f1"] is None else f"{s['macro_f1']:.2f}")
        lines.append(f"| {m} | " + " | ".join(cells) + " |")
    lines.append("| cases | " + " | ".join(str(res["groups"][g]["LR cases"]["n"]) for g in gs) + " |")
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dir", type=Path, default=OUT_DIR)
    ap.add_argument("--validate", action="store_true", help=f"train split only, cut at {VALIDATION_SPLIT}")
    args = ap.parse_args()
    t0 = time.perf_counter()
    res, preds = run(args.dir, args.validate)
    name = "validation" if args.validate else "baselines"
    (args.dir / f"{name}.json").write_text(json.dumps(res, indent=1), encoding="utf-8")
    with (args.dir / f"{name}_preds.jsonl").open("w", encoding="utf-8", newline="\n") as f:
        for i, p in sorted(preds.items()):
            f.write(json.dumps({"id": i, **{m: v["answer"] for m, v in p.items()}}) + "\n")
    what = f"VALIDATION inside the train split (cut {res['split']})" if args.validate else "test split"
    print(f"{what}: train {res['n_train']} usable cases, scored {res['n_test']}; macro-F1 on cases_2w\n")
    print(table(res))
    print("\nLog loss (LR models):")
    for g in ("flu A + flu B + SARS-CoV-2", "rsv"):
        print(f"  {g}: " + ", ".join(f"{m} {res['groups'][g][m].get('log_loss')}" for m in MODELS if m.startswith("LR")))
    print("\nww_trend_now, LR WW (trend), macro-F1: " + ", ".join(
        f"{g} {v[TREND_MODEL]['macro_f1']:.2f}" for g, v in res["ww_trend_now"].items()))
    print("\nQuestion 1: macro-F1(LR cases+WW) - macro-F1(LR cases), 95% week-block bootstrap")
    for k, q in res["question_1"].items():
        print(f"  {k:8s} {q['b']:17s} diff {q['diff']:+.3f}  95% [{q['ci95'][0]:+.3f}, {q['ci95'][1]:+.3f}]  "
              f"{q['n_cases']} cases, {q['n_weeks']} weeks  -> {'helps' if q['helps'] else 'not shown to help'}")
    print(f"\n{args.dir / (name + '.json')}  ({time.perf_counter() - t0:.1f} s)")


if __name__ == "__main__":
    main()
