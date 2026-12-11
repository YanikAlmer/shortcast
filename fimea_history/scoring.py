"""Scoreboard metric definitions. FROZEN: committed before the first run on a copy made after 3 Dec 2026.
Do not change these definitions; add a new, separately named metric if a different one is needed.

They are the definitions of docs/course/model_audit_fi/prospective.py, applied to every copy of Fimea's file
captured after the run was trained.

Base file: the shortage snapshot the run was made from (the database's 3 Dec 2026 snapshot, 742 rows).

Onset (run 17), per later copy C:
  outcome    a pack "went short" when its VNR is in C and not in the base file (a new row since publication).
             All packs of the run count, abstained ones included.
  levels     Low p < 3.5 %, Watch 3.5 % <= p < 6 %, High p >= 6 %: packs, new shortages, share.
  AUC        roc_auc_score(outcome, probability); rule of thumb = short_same_substance*1000 + short_same_atc4*10
             + new30_same_mah from pipeline/forecast_onset.features() at the run date (missing = 0).
             Range: 2000 bootstrap resamples of packs, numpy default_rng(0), 2.5th and 97.5th percentiles of the
             model AUC and of model minus rule; resamples without a positive are skipped.
  top-100    outcomes among the 100 highest probabilities (pandas sort_values descending, default sort), the same
             for the rule of thumb, and a random list = 100 * share of outcomes.
  also       cumulative outcome: VNR in any qualifying copy up to C and not in the base file.
Slip (run 18), per later copy C:
  outcome    for a scored pack listed in both the base file and C: the announced end moved later by more than 14
             days (end in C minus end in the base file > 14).
  AUC        roc_auc_score(outcome, probability) with the same bootstrap; mean probability of movers and others;
             packs flagged (p >= 50 %) and movers among them; "any later move" AUC as a secondary number.
  dropped    scored packs no longer listed in C (shortage ended).
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

LEVELS = (("Low <3.5%", 0.0, 0.035), ("Watch 3.5-6%", 0.035, 0.06), ("High >=6%", 0.06, 1.01))
SLIP_DAYS = 14
BOOT = 2000
SEED = 0
TOP = 100


def boot_auc(y: np.ndarray, p: np.ndarray, b: np.ndarray | None = None, n: int = BOOT, seed: int = SEED):
    rng = np.random.default_rng(seed)
    a, d = [], []
    N = len(y)
    for _ in range(n):
        i = rng.integers(0, N, N)
        if y[i].sum() == 0 or y[i].sum() == N:
            continue
        am = roc_auc_score(y[i], p[i])
        a.append(am)
        if b is not None:
            d.append(am - roc_auc_score(y[i], b[i]))
    q = lambda v: np.round(np.percentile(v, [2.5, 97.5]), 3).tolist() if v else [float("nan")] * 2
    return q(a), (q(d) if b is not None else None)


def onset(fc: pd.DataFrame, rule: pd.DataFrame, base_vnr: set, copy_vnr: set, ever_vnr: set | None = None) -> dict:
    """fc: vnr, probability. rule: vnr, base (rule-of-thumb score)."""
    f = fc[["vnr", "probability"]].merge(rule[["vnr", "base"]], on="vnr", how="left").fillna({"base": 0})
    added = copy_vnr - base_vnr
    f["y"] = f["vnr"].isin(added).astype(int)
    out = {"packs": len(f), "new_rows_in_copy": len(added), "new_shortages_forecast_packs": int(f.y.sum())}
    if ever_vnr is not None:
        out["cumulative_new_forecast_packs"] = int(f["vnr"].isin(ever_vnr - base_vnr).sum())
    out["levels"] = []
    for name, lo, hi in LEVELS:
        m = (f.probability >= lo) & (f.probability < hi)
        out["levels"].append({"level": name, "packs": int(m.sum()), "new": int(f[m].y.sum()),
                              "share": round(float(f[m].y.mean()), 4) if m.any() else None})
    if 0 < f.y.sum() < len(f):
        y, p, b = f.y.to_numpy(), f.probability.to_numpy(), f.base.to_numpy()
        ra, rd = boot_auc(y, p, b)
        out.update(auc=round(roc_auc_score(y, p), 3), auc_rule=round(roc_auc_score(y, b), 3), auc_range=ra, auc_minus_rule_range=rd,
                   top100=int(f.sort_values("probability", ascending=False).head(TOP).y.sum()),
                   top100_rule=int(f.sort_values("base", ascending=False).head(TOP).y.sum()),
                   top100_random=round(TOP * float(f.y.mean()), 2))
    return out


def slip(f18: pd.DataFrame, base: pd.DataFrame, copy: pd.DataFrame) -> dict:
    """f18: vnr, probability. base/copy: vnr, end (announced end date)."""
    both = base[["vnr", "end"]].merge(copy[["vnr", "end"]], on="vnr", suffixes=("_base", "_copy"))
    both["move"] = (both["end_copy"] - both["end_base"]).dt.days
    s = f18[["vnr", "probability"]].merge(both[["vnr", "move"]], on="vnr", how="left")
    s["dropped"] = ~s["vnr"].isin(copy["vnr"])
    k = s[s["move"].notna()].copy()
    k["y"] = (k["move"] > SLIP_DAYS).astype(int)
    out = {"scored": len(s), "still_listed": len(k), "dropped": int(s["dropped"].sum()), "moved_gt14": int(k.y.sum()),
           "moved_any_later": int((k.move > 0).sum()), "moved_earlier": int((k.move < 0).sum())}
    if 0 < k.y.sum() < len(k):
        y, p = k.y.to_numpy(), k.probability.to_numpy()
        ra, _ = boot_auc(y, p)
        flagged = k[k.probability >= 0.5]
        out.update(auc=round(roc_auc_score(y, p), 3), auc_range=ra,
                   mean_p_movers=round(float(k[k.y == 1].probability.mean()), 3),
                   mean_p_others=round(float(k[k.y == 0].probability.mean()), 3),
                   flagged=len(flagged), flagged_moved=int(flagged.y.sum()),
                   median_move_movers=float(k[k.y == 1].move.median()))
        y7 = (k.move > 0).astype(int).to_numpy()
        if 0 < y7.sum() < len(y7):
            out["auc_any_later"] = round(roc_auc_score(y7, p), 3)
    return out
