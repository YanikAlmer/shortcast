"""Onset headline that does not move with the training seed (ARC-90).

Definition, fixed before the numbers were computed: docs/course/onset-headline.md. In short: live run 17's
configuration, seeds 0-9 averaged, 13 weekly test dates (30 July to 22 October 2026), mean AUC and lift over a random
list against the rule of thumb, 95% bootstrap ranges over substance clusters.

Read-only: reads a pickle dump (or the database in a read-only session) and prints JSON. Never writes.

Run: PYTHONPATH=pipeline python pipeline/onset_headline.py --dump onset.pkl --today 2026-12-03
"""
from __future__ import annotations

import argparse
import json
import os

os.environ.setdefault("OMP_NUM_THREADS", "2")  # as in forecast_onset.py, before numpy and sklearn load

import numpy as np
import pandas as pd
from joblib import Parallel, delayed
from sklearn.metrics import roc_auc_score

from forecast_heavy import JOBS, arrays, candidates, load_inputs, score, window
from forecast_onset import BASE_FEATURES, H, TOP_N, features

CONFIG = "hgb_lr0.1_l7_i300"  # run 17 params.model
HISTORY = 10                  # run 17 params.history
SEEDS = tuple(range(10))
N_DATES = 13
BOOT = 1000
BOOT_SEED = 90


def rule_of_thumb(te: pd.DataFrame) -> np.ndarray:
    return (te["short_same_substance"] * 1000 + te["short_same_atc4"] * 10 + te["new30_same_mah"]).to_numpy(float)


def test_dates(today: pd.Timestamp, n: int = N_DATES) -> list[pd.Timestamp]:
    latest = today - pd.Timedelta(days=H)
    return [latest - pd.Timedelta(days=7 * k) for k in range(n)]


def score_dates(packs, short, sig, dates, make, cols, seeds=SEEDS, history=HISTORY, jobs=JOBS) -> list[dict]:
    """Per test date: labels, cluster key, the rule's score and one row of model scores per seed."""
    cutoffs = sorted({T - pd.Timedelta(days=d) for T in dates for d in [0] + [H + 14 * j for j in range(history)]})
    cache = dict(zip(cutoffs, Parallel(n_jobs=jobs)(delayed(features)(packs, short, sig, T) for T in cutoffs)))
    wins = {T: window(cache, T, history) for T in dates}
    fits = Parallel(n_jobs=jobs)(delayed(score)(make, *arrays(*wins[T], cols), s) for T in dates for s in seeds)
    out = []
    for i, T in enumerate(dates):
        tr, te = wins[T]
        key = te["substance_key"].where(te["substance_key"] != "", "vnr:" + te["vnr"].astype(str))
        out.append({"T": T, "y": te["label"].to_numpy(int), "cluster": key.to_numpy(str), "rule": rule_of_thumb(te),
                    "model": np.vstack(fits[i * len(seeds):(i + 1) * len(seeds)]),
                    "train_rows": len(tr), "train_positives": int(tr["label"].sum())})
    return out


def _weighted_hits(order: np.ndarray, y: np.ndarray, w: np.ndarray, k: int) -> float:
    """Top-k hits of the list in which pack i appears w[i] times (copies stay next to each other)."""
    wo, yo = w[order], y[order]
    before = np.cumsum(wo) - wo
    return float((np.clip(k - before, 0, wo) * yo).sum())


def _summary(per: list[dict]) -> dict:
    hm, hr, ex = (sum(d[k] for d in per) for k in ("hits_model", "hits_rule", "expected_random"))
    return {"auc_model": float(np.mean([d["auc_model"] for d in per])),
            "auc_rule": float(np.mean([d["auc_rule"] for d in per])),
            "auc_difference": float(np.mean([d["auc_model"] - d["auc_rule"] for d in per])),
            "lift_model": hm / ex, "lift_rule": hr / ex,
            "hits_model_per_date": hm / len(per), "hits_rule_per_date": hr / len(per), "random_per_date": ex / len(per)}


def headline(dates: list[dict], boot: int = BOOT, boot_seed: int = BOOT_SEED, top_n: int = TOP_N) -> dict:
    """Deterministic: same input, same output. `dates` as returned by score_dates()."""
    per = []
    for d in dates:
        y, s = d["y"], d["model"].mean(axis=0)
        per.append({"test_cutoff": str(pd.Timestamp(d["T"]).date()), "packs": len(y), "positives": int(y.sum()),
                    "auc_model": roc_auc_score(y, s), "auc_rule": roc_auc_score(y, d["rule"]),
                    "hits_model": int(y[np.argsort(-s, kind="stable")[:top_n]].sum()),
                    "hits_rule": int(y[np.argsort(-d["rule"], kind="stable")[:top_n]].sum()),
                    "expected_random": top_n * y.sum() / len(y)})
    main = _summary(per)

    # Seed spread: the same summary for each single seed.
    spread = []
    for j in range(dates[0]["model"].shape[0]):
        sp = [dict(p, auc_model=roc_auc_score(d["y"], d["model"][j]),
                   hits_model=int(d["y"][np.argsort(-d["model"][j], kind="stable")[:top_n]].sum())) for p, d in zip(per, dates)]
        spread.append(_summary(sp))

    # Bootstrap over substance clusters, one draw applied to every date.
    clusters = np.unique(np.concatenate([d["cluster"] for d in dates]))
    idx = [np.searchsorted(clusters, d["cluster"]) for d in dates]
    orders = [(np.argsort(-d["model"].mean(axis=0), kind="stable"), np.argsort(-d["rule"], kind="stable")) for d in dates]
    rng = np.random.default_rng(boot_seed)
    reps, dropped = [], 0
    for _ in range(boot):
        cw = np.bincount(rng.integers(0, len(clusters), len(clusters)), minlength=len(clusters)).astype(float)
        rp, ok = [], True
        for d, ix, (om, orl) in zip(dates, idx, orders):
            y, w = d["y"], cw[ix]
            P, W = float((w * y).sum()), float(w.sum())
            if P == 0 or P == W:
                ok = False
                break
            k = int(round(top_n * W / len(y)))
            rp.append({"auc_model": roc_auc_score(y, d["model"].mean(axis=0), sample_weight=w),
                       "auc_rule": roc_auc_score(y, d["rule"], sample_weight=w),
                       "hits_model": _weighted_hits(om, y, w, k), "hits_rule": _weighted_hits(orl, y, w, k),
                       "expected_random": k * P / W})
        if ok:
            reps.append(_summary(rp))
        else:
            dropped += 1
    ci = {k: [float(np.percentile([r[k] for r in reps], 2.5)), float(np.percentile([r[k] for r in reps], 97.5))]
          for k in ("auc_model", "auc_rule", "auc_difference", "lift_model", "lift_rule")}
    r3 = lambda x: round(x, 3)
    return {
        "definition": "docs/course/onset-headline.md",
        "test_dates": [per[-1]["test_cutoff"], per[0]["test_cutoff"]], "n_dates": len(per),
        "seeds": dates[0]["model"].shape[0], "top_n": top_n,
        **{k: r3(v) for k, v in main.items()},
        "ci95": {k: [r3(a), r3(b)] for k, (a, b) in ci.items()},
        "bootstrap": {"replicates": boot, "kept": len(reps), "dropped": dropped, "unit": "substance cluster", "seed": boot_seed},
        "seed_spread": {k: [r3(min(s[k] for s in spread)), r3(max(s[k] for s in spread))]
                        for k in ("auc_model", "lift_model", "hits_model_per_date")},
        "per_date": [{k: (r3(v) if isinstance(v, float) else v) for k, v in p.items()} for p in per],
    }


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dump", help="pickle of (packs, short, sig, ...); without it the database is read read-only")
    ap.add_argument("--today", required=True, help="as-of date, 2026-12-03 for run 17")
    ap.add_argument("--jobs", type=int, default=JOBS)
    args = ap.parse_args(argv)
    packs, short, sig = load_inputs(None, args.dump)  # conn None: read-only session or dump
    dates = test_dates(pd.Timestamp(args.today))
    scored = score_dates(packs, short, sig, dates, candidates()[CONFIG], BASE_FEATURES, jobs=args.jobs)
    out = headline(scored)
    print(json.dumps(out, indent=1))
    return out


if __name__ == "__main__":
    main()
