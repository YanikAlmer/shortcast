"""Onset rebuild on file history (ARC-92). Dry run: reads files only, writes nothing, publishes nothing.

The pass rule is fixed in docs/DECISIONS.md ("Onset rebuild on file history: pass rule"), committed before this code.

    python -m fimea_history.onset_rebuild            # the test: refuses until a copy dated 29 Dec 2026 or later exists
    python -m fimea_history.onset_rebuild --smoke    # end-to-end check on the named smoke window, counts only

Inputs: the copies in data/fi/fimea (fimea_history.history) and the frozen onset inputs dump (pack_index, the 3 Dec
snapshot, signals) of fimea_history.pins. No database connection.
"""
from __future__ import annotations

import argparse
import json
import sys
import warnings

import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

from fimea_history import ROOT, pins
from fimea_history.history import continuous, copies, episodes, rows
from fimea_history.meter import Meter

sys.path.insert(0, str(ROOT / "pipeline"))
warnings.filterwarnings("ignore")

H = 42
FIRST = pd.Timestamp("2026-09-15")
TEST_DATES = (pd.Timestamp("2026-11-10"), pd.Timestamp("2026-11-17"))
NEEDS_COPY = pd.Timestamp("2026-12-29")
DAILY_FROM, MAX_GAP = pd.Timestamp("2026-12-08"), 3
SMOKE_TRAIN, SMOKE_TEST = (pd.Timestamp("2026-09-15"),), pd.Timestamp("2026-09-29")
CONFIG = "hgb_lr0.1_l7_i300"
SEEDS = tuple(range(10))
CURRENT_HISTORY = 10
MARGIN = 0.01
D = lambda n: pd.Timedelta(days=n)


# ---------- labels and eligibility from file history ----------

def state_at(c: pd.DataFrame, T: pd.Timestamp) -> set:
    """VNRs with any row (K or E) in the latest copy dated on or before T."""
    d = c.loc[c["as_of"] <= T, "as_of"].max()
    if pd.isna(d):
        raise ValueError(f"no copy on or before {T.date()}")
    return set(c.loc[c["as_of"] == d, "vnr"])


def entered(e: pd.DataFrame, T: pd.Timestamp, W: pd.Timestamp) -> set:
    """VNRs that enter the file (a stay whose first copy is dated in (T, W]); stays in the first copy have no entry."""
    x = e[~e["first_copy"] & (e["first_seen"] > T) & (e["first_seen"] <= W)]
    return set(x["vnr"])


def eligible_and_label(packs: pd.DataFrame, c: pd.DataFrame, e: pd.DataFrame, T: pd.Timestamp) -> pd.DataFrame:
    listed = state_at(c, T)
    on = packs["on_market"].fillna(False).astype(bool)
    started = packs["market_start"].isna() | (packs["market_start"] <= T)
    out = packs[["vnr"]].copy()
    out["eligible"] = on & started & ~packs["vnr"].isin(listed)
    out["label"] = packs["vnr"].isin(entered(e, T, T + D(H))).astype(int)
    return out


def short_as_of(c: pd.DataFrame, T: pd.Timestamp) -> pd.DataFrame:
    """Shortage frame for forecast_onset.features() built only from copies dated on or before T."""
    r = c[c["as_of"] <= T]
    ep = episodes(r)
    s = pd.DataFrame({"vnr": ep["vnr"], "start_date": ep["start_last"], "notified_date": ep["first_seen"],
                      "end_date": ep["end_last"].where(~ep["ended"], ep["gone_on"]), "active": ~ep["ended"]})
    return s.reset_index(drop=True)


# ---------- the three rankings ----------

def _fo():
    import forecast_onset as fo
    return fo


def new_features(packs, c, e, T, sig_empty) -> pd.DataFrame:
    fo = _fo()
    f = fo.features(packs, short_as_of(c, T), sig_empty, T).drop(columns=["eligible", "label"])
    f = f.drop_duplicates("vnr")  # features() merges positives' dates; one row per pack
    return f.merge(eligible_and_label(packs, c, e, T), on="vnr")


def rule(df: pd.DataFrame) -> np.ndarray:
    return (df["short_same_substance"] * 1000 + df["short_same_atc4"] * 10 + df["new30_same_mah"]).to_numpy(float)


def fit_scores(train: pd.DataFrame, test: pd.DataFrame, cols, seeds=SEEDS) -> np.ndarray:
    from forecast_heavy import candidates
    make = candidates()[CONFIG]
    Xtr, ytr, Xte = train[cols].to_numpy(float), train["label"].to_numpy(), test[cols].to_numpy(float)
    return np.vstack([make(s).fit(Xtr, ytr).predict_proba(Xte)[:, 1] for s in seeds])


def train_cutoffs(T: pd.Timestamp) -> list[pd.Timestamp]:
    out, t = [], FIRST
    while t + D(H) <= T:
        out.append(t)
        t += D(7)
    return out


def score_test_date(T, packs, short3, sig, c, e, train_dates=None, seeds=SEEDS) -> dict:
    fo = _fo()
    sig_empty = sig.iloc[0:0]
    te = new_features(packs, c, e, T, sig_empty)
    te = te[te["eligible"]].reset_index(drop=True)
    tds = train_dates if train_dates is not None else train_cutoffs(T)
    tr = pd.concat([(lambda f: f[f["eligible"]])(new_features(packs, c, e, t, sig_empty)) for t in tds])
    new = fit_scores(tr, te, fo.BASE_FEATURES, seeds)
    # current: run 17's configuration on one-file features and labels from the 3 Dec snapshot
    cache = {t: fo.features(packs, short3, sig, t) for t in [T] + [T - D(H + 14 * j) for j in range(CURRENT_HISTORY)]}
    ctr = pd.concat([cache[T - D(H + 14 * j)] for j in range(CURRENT_HISTORY)])
    ctr = ctr[ctr["eligible"]]
    cte = cache[T].drop_duplicates("vnr").set_index("vnr").loc[te["vnr"]].reset_index()
    cur = fit_scores(ctr, cte, fo.BASE_FEATURES, seeds)
    key = te["substance_key"].where(te["substance_key"] != "", "vnr:" + te["vnr"].astype(str))
    base = {"T": T, "y": te["label"].to_numpy(int), "cluster": key.to_numpy(str), "rule": rule(te)}
    return {"new": dict(base, model=new, train_rows=len(tr), train_positives=int(tr["label"].sum())),
            "current": dict(base, model=cur, train_rows=len(ctr), train_positives=int(ctr["label"].sum())),
            "train_cutoffs": [str(t.date()) for t in tds]}


# ---------- comparison and decision ----------

def paired_difference(new: list[dict], cur: list[dict], boot: int = 1000, boot_seed: int = 90) -> dict:
    """Mean AUC (new - current) over the dates, with the cluster bootstrap of onset_headline.headline (same draws)."""
    point = float(np.mean([roc_auc_score(n["y"], n["model"].mean(0)) - roc_auc_score(n["y"], c["model"].mean(0))
                           for n, c in zip(new, cur)]))
    clusters = np.unique(np.concatenate([d["cluster"] for d in new]))
    idx = [np.searchsorted(clusters, d["cluster"]) for d in new]
    rng = np.random.default_rng(boot_seed)
    reps = []
    for _ in range(boot):
        cw = np.bincount(rng.integers(0, len(clusters), len(clusters)), minlength=len(clusters)).astype(float)
        diffs = []
        for n, c, ix in zip(new, cur, idx):
            y, w = n["y"], cw[ix]
            P, W = float((w * y).sum()), float(w.sum())
            if P == 0 or P == W:
                diffs = None
                break
            diffs.append(roc_auc_score(y, n["model"].mean(0), sample_weight=w) - roc_auc_score(y, c["model"].mean(0), sample_weight=w))
        if diffs is not None:
            reps.append(np.mean(diffs))
    return {"auc_new_minus_current": round(point, 3),
            "ci95": [round(float(np.percentile(reps, 2.5)), 3), round(float(np.percentile(reps, 97.5)), 3)], "kept": len(reps)}


def decide(diff_new_current: float, new_vs_rule_ci: list[float], cur_vs_rule_ci: list[float], margin: float = MARGIN) -> str:
    new_beats_rule, cur_beats_rule = new_vs_rule_ci[0] > 0, cur_vs_rule_ci[0] > 0
    if diff_new_current >= margin and new_beats_rule:
        verdict = "replace"
    elif diff_new_current <= -margin or (not new_beats_rule and cur_beats_rule):
        verdict = "keep"
    else:
        verdict = "undecided"
    if not new_beats_rule and not cur_beats_rule:
        verdict += "; the rule of thumb ranks as well as either model"
    return verdict


def data_ready(cs) -> tuple[bool, str]:
    dates = sorted(c.as_of for c in cs)
    if not dates or dates[-1] < NEEDS_COPY:
        return False, f"needs a copy dated {NEEDS_COPY.date()} or later; newest is {dates[-1].date() if dates else 'none'}"
    recent = [d for d in dates if d >= DAILY_FROM]
    gaps = [(a, b) for a, b in zip(recent, recent[1:]) if (b - a).days > MAX_GAP]
    if gaps:
        return False, "gaps of more than %d days between copies: %s" % (MAX_GAP, [f"{a.date()}..{b.date()}" for a, b in gaps])
    return True, "ok"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--smoke", action="store_true", help="named smoke window, counts only")
    a = ap.parse_args(argv)
    cs = copies()
    if not a.smoke:
        ok, why = data_ready(cs)
        if not ok:
            print(f"onset-rebuild: not run: {why}", file=sys.stderr)
            return 2
    packs, short3, sig = pins.onset_inputs()
    c = continuous(rows(cs))
    e = episodes(c)
    if a.smoke:
        with Meter("onset rebuild smoke"):
            s = score_test_date(SMOKE_TEST, packs, short3, sig, c, e, train_dates=list(SMOKE_TRAIN))
            n = s["new"]
            print(json.dumps({"smoke_window": {"train": s["train_cutoffs"], "test": str(SMOKE_TEST.date())},
                              "test_packs": len(n["y"]), "test_positives": int(n["y"].sum()),
                              "train_rows_new": n["train_rows"], "train_positives_new": n["train_positives"],
                              "train_rows_current": s["current"]["train_rows"],
                              "score_matrix_shapes": [list(n["model"].shape), list(s["current"]["model"].shape)],
                              "note": "counts only; no score is computed or reported for the smoke window"}, indent=1))
        return 0
    from onset_headline import headline
    with Meter("onset rebuild test"):
        scored = [score_test_date(T, packs, short3, sig, c, e) for T in TEST_DATES]
        hn = headline([s["new"] for s in scored])
        hc = headline([s["current"] for s in scored])
        pd_ = paired_difference([s["new"] for s in scored], [s["current"] for s in scored])
        verdict = decide(pd_["auc_new_minus_current"], hn["ci95"]["auc_difference"], hc["ci95"]["auc_difference"])
        print(json.dumps({"rule": "docs/DECISIONS.md, 'Onset rebuild on file history: pass rule'", "verdict": verdict,
                          "new_vs_current": pd_, "new": hn, "current": hc,
                          "train_cutoffs": {str(s["new"]["T"].date()): s["train_cutoffs"] for s in scored}}, indent=1, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
