"""Layer-1 score: each signal gets the lift we measure for it, walk-forward. No model is trained.

On forecast date t the lift of a signal s is measured on panel rows whose labels were already
known by t (rows from dates u with u + 42 <= t):

    rate_s = (hits with s + M * p) / (rows with s + M)       p = overall hit rate, M = PRIOR_ROWS
    lift_s = rate_s / p

The shrinkage towards p keeps a signal seen on a handful of rows near lift 1, and before any label
is known (the first six weeks) every lift is 1. The score of a substance is the sum of log lifts of
its active signals. Ties are broken by the number of distinct reports in the last 90 days, then by
recency (fewer days since the last new report first), then by ATC code, so the ranking is fixed.

The two baselines of the plan (section 4):
  random    30 substances drawn uniformly each week
  sibling   "another pack of the substance already short": sib_open or sib_recent (any report of the
            substance in the last 90 days), ties broken at random
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from early_warning.panel import FLAGS, HORIZON

PRIOR_ROWS = 20


def lifts(history: pd.DataFrame, flags: list[str] = FLAGS) -> dict[str, float]:
    """Smoothed lift of each flag on rows with known labels."""
    if history.empty or not history.label.any():
        return {f: 1.0 for f in flags}
    p = history.label.mean()
    out = {}
    for f in flags:
        on = history[history[f]]
        rate = (on.label.sum() + PRIOR_ROWS * p) / (len(on) + PRIOR_ROWS)
        out[f] = float(rate / p)
    return out


def known_by(panel: pd.DataFrame, t: pd.Timestamp) -> pd.DataFrame:
    """Rows whose 42-day label window had closed by t."""
    return panel[panel.t + pd.Timedelta(days=HORIZON) <= t]


def score_week(week: pd.DataFrame, lift: dict[str, float]) -> pd.DataFrame:
    """Rank one week's substances. Returns the rows sorted best first with a `score` column."""
    w = week.copy()
    w["score"] = np.round(sum(np.log(lift[f]) * w[f].astype(float) for f in lift), 10)
    w["_recency"] = -w["days_since"]
    w = w.sort_values(["score", "n_sib_90", "_recency", "atc"], ascending=[False, False, False, True])
    return w.drop(columns="_recency").reset_index(drop=True)


def rank_all(panel: pd.DataFrame, flags: list[str] = FLAGS) -> tuple[pd.DataFrame, dict]:
    """Walk forward: rank every week with lifts measured on labels known by then."""
    ranked, used = [], {}
    for t, week in panel.groupby("t", sort=True):
        lift = lifts(known_by(panel, t), flags)
        used[t] = lift
        r = score_week(week, lift)
        r["rank"] = np.arange(1, len(r) + 1)
        ranked.append(r)
    return pd.concat(ranked, ignore_index=True), used


def rank_matrix(flags: np.ndarray, label: np.ndarray, weeks: np.ndarray, n_sib: np.ndarray,
                days_since: np.ndarray, top: int, eligible: np.ndarray | None = None,
                exposure: np.ndarray | None = None) -> np.ndarray:
    """The same ranking as rank_all, on week x unit x flag arrays; returns the week x unit top-k mask.

    `eligible[i, j]` (optional): only these units may be picked on week i (the new-only list). Lifts
    are still measured on all rows; only the ranking is restricted.
    `exposure[j]` (optional, layer 2b): first tie-break after the score, larger first.

    flags[i, j, k]: flag k of unit j on week i. Units must be sorted by ATC (the last tie-break).
    Used for the 1000 shuffles of Gate A, where the pandas version would take minutes.
    """
    W, U, K = flags.shape
    known = (weeks[None, :] + np.timedelta64(HORIZON, "D")) <= weeks[:, None]   # [i, j]: week j known at i
    lab = label.astype(float)
    fl = flags.astype(float)
    hits_wk = np.einsum("ju,juk->jk", lab, fl)      # per week: hits with flag k
    rows_wk = fl.sum(1)                              # per week: rows with flag k
    pos_wk = lab.sum(1)
    k = min(top, U)
    out = np.zeros((W, U), bool)
    order_j = np.arange(U)
    expo = np.zeros(U) if exposure is None else -np.asarray(exposure, float)
    for i in range(W):
        m = known[i]
        pos = pos_wk[m].sum()
        if pos == 0:
            lift = np.ones(K)
        else:
            p = pos / (m.sum() * U)
            rate = (hits_wk[m].sum(0) + PRIOR_ROWS * p) / (rows_wk[m].sum(0) + PRIOR_ROWS)
            lift = rate / p
        score = np.round(fl[i] @ np.log(lift), 10)
        if eligible is None:
            idx = np.lexsort((order_j, days_since[i], -n_sib[i], expo, -score))[:k]
        else:
            idx = np.lexsort((order_j, days_since[i], -n_sib[i], expo, -score, ~eligible[i]))[:k]
            idx = idx[eligible[i, idx]]
        out[i, idx] = True
    return out
