"""Two plain layer-1 rankings, and a prospective comparison pre-registered on 8 Dec 2026 (ARC-87).

Why. The model audit (docs/course/model-audit-switzerland.md, section 3) found that two one-line
rankings on the same as-of-t features get more weekly top-30 hits than the lift score over the 26
backtest weeks (114 and 108 against 99). All 26 weeks have been looked at, so choosing a ranking on
them proves nothing. The three rankings are frozen here, before anything is scored, and
`python -m early_warning.backtest --prospective-plain` scores them only on forecast dates after
FROZEN_ON.

The rankings, each over the notifiable units on one weekly forecast date t, best first. Every input
is a panel column computed from snapshots up to t (`early_warning.panel.features_at`):

  layer 1        the lift score of early_warning/score.py as of this commit (sum of walk-forward log
                 lifts; ties: n_sib_90 more first, days_since fewer first, ATC code)
  most reports   n_sib_90 (distinct reports for the substance in the 90 days to t) more first, then
                 days_since fewer first, then ATC code. No lifts
  most recent    days_since (days since the substance's last new report, 999 if none in 90 days)
                 fewer first, then n_sib_90 more first, then ATC code. No lifts

Reading rule, fixed before anything is scored (also in docs/DECISIONS.md and early_warning/README.md):

  Measure      weekly hits in the top 30 (substances in the week's top 30 that get a new BWL report
               in the next 42 days), summed over prospective forecast dates whose 42-day window has
               closed. Lifts for layer 1 are measured walk-forward on every label known by t, the
               backtest weeks included; only the scored weeks are new.
  When         read once, on the first run at which READ_AFTER_REPORTS new reports have closed
               windows: reports first seen after the first prospective forecast date and on or
               before the last closed prospective date + 42 days (every list that could catch them is
               closed). Later runs are reported but do not reopen the decision.
  Switch       the list shown in the app switches to a plain ranking only if that ranking has more
               weekly top-30 hits than layer 1 AND the 90 % interval of (its hits - layer 1's hits),
               bootstrapped over the closed prospective weeks (N_BOOT resamples of weeks with
               replacement, seed SEED, 5th to 95th percentile), lies entirely above zero.
               If both plain rankings pass, the one with the larger difference; a tie goes to
               "most reports" (it keeps the lift score's own first tie-break). Otherwise layer 1 stays.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

FROZEN_ON = pd.Timestamp("2026-12-08")   # forecast dates on or before this day are never scored
READ_AFTER_REPORTS = 50
N_BOOT = 2000
SEED = 20261208
CI = (5.0, 95.0)
PLAIN = ("most reports", "most recent")
TIE_WINNER = "most reports"


def plain_matrix(kind: str, n_sib: np.ndarray, days_since: np.ndarray, top: int,
                 eligible: np.ndarray | None = None) -> np.ndarray:
    """Week x unit top-k mask of a plain ranking. Units must be sorted by ATC code (the last tie-break).

    n_sib[i, j], days_since[i, j]: the panel's n_sib_90 and days_since of unit j on week i.
    `eligible[i, j]` (optional): only these units may be picked on week i (the new-only list).
    Each week is ranked from that week's row alone, so no value after t enters week t's list.
    """
    if kind not in PLAIN:
        raise ValueError(f"unknown plain ranking {kind!r}; one of {PLAIN}")
    W, U = n_sib.shape
    k = min(top, U)
    order_j = np.arange(U)
    out = np.zeros((W, U), bool)
    for i in range(W):
        if kind == "most reports":
            keys = (order_j, days_since[i], -n_sib[i])
        else:
            keys = (order_j, -n_sib[i], days_since[i])
        if eligible is not None:
            keys = keys + (~eligible[i],)
        idx = np.lexsort(keys)[:k]
        if eligible is not None:
            idx = idx[eligible[i, idx]]
        out[i, idx] = True
    return out


def plain_rank(week: pd.DataFrame, kind: str) -> pd.DataFrame:
    """One week's panel rows sorted best first by a plain ranking (pandas version of plain_matrix)."""
    if kind not in PLAIN:
        raise ValueError(f"unknown plain ranking {kind!r}; one of {PLAIN}")
    w = week.assign(_rec=-week["days_since"])
    cols = ["n_sib_90", "_rec", "atc"] if kind == "most reports" else ["_rec", "n_sib_90", "atc"]
    return w.sort_values(cols, ascending=[False, False, True]).drop(columns="_rec").reset_index(drop=True)


def boot_diff(hits_plain: np.ndarray, hits_layer1: np.ndarray, n_boot: int = N_BOOT, seed: int = SEED) -> dict:
    """Difference in summed weekly hits (plain - layer 1) with a bootstrap over weeks."""
    a, b = np.asarray(hits_plain, float), np.asarray(hits_layer1, float)
    d = a - b
    rng = np.random.default_rng(seed)
    if len(d) == 0:
        return {"weeks": 0, "diff": 0.0, "lo": float("nan"), "hi": float("nan"), "passes": False}
    sums = d[rng.integers(0, len(d), size=(n_boot, len(d)))].sum(1)
    lo, hi = np.percentile(sums, CI)
    diff = float(d.sum())
    return {"weeks": int(len(d)), "diff": diff, "lo": float(lo), "hi": float(hi), "passes": bool(diff > 0 and lo > 0)}


def decide(results: dict[str, dict]) -> str:
    """The pre-registered switch: 'layer 1', or the plain ranking that passes (see the module text)."""
    passing = {k: v for k, v in results.items() if k in PLAIN and v["passes"]}
    if not passing:
        return "layer 1"
    best = max(v["diff"] for v in passing.values())
    top = [k for k, v in passing.items() if v["diff"] == best]
    return TIE_WINNER if TIE_WINNER in top else top[0]
