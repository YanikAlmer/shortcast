"""How much is the file history worth? Print-only; writes nothing.

usage: python -m fimea_history.measure <onset.pkl> [--no-train]
  <onset.pkl>  read-only dump made by docs/course/model_audit_fi/onset_dump.py (pack_index, the 3 Dec shortage
               snapshot from the database, signals, run 17). Needed for substance groups and the onset sections.
  --no-train   skip section 4 (it refits the live onset configuration in memory to rebuild its 22 Oct ranking;
               nothing is stored or published)

Sections
  1. copies and columns
  2. shortages appearing and ending per week; stays shorter than 42 days (missing from any single later file)
  3. slip labels: announced end moved later by more than 14 days
  4. onset labels at weekly cutoffs from 15 Sep 2026: real "appeared in the file within 42 days" against the
     one-file reconstruction of pipeline/forecast_onset.py
  5. how much the one-file backtest flatters the model at the 22 Oct 2026 cutoff
"""
from __future__ import annotations

import pickle
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

from fimea_history import ROOT
from fimea_history.history import continuous, copies, changes, episodes, rows
from fimea_history.meter import Meter
from fimea_history.parse import check_header

warnings.filterwarnings("ignore")
H = 42
D = lambda n: pd.Timedelta(days=n)
FIRST_CUTOFF = pd.Timestamp("2026-09-15")
TEST_T = pd.Timestamp("2026-10-22")
SLIP_DAYS = 14
# copied from the audit (docs/course/model-audit-finland.md, section 1): the slip model's training labels today
SLIP_MODEL_LABELS = (106, 53)


def week(s: pd.Series) -> pd.Series:
    return s.dt.to_period("W-SUN").dt.start_time


def state_at(r: pd.DataFrame, T: pd.Timestamp) -> tuple[pd.Timestamp, set]:
    d = r.loc[r["as_of"] <= T, "as_of"].max()
    return d, set(r.loc[r["as_of"] == d, "vnr"])


def appeared(e: pd.DataFrame, T: pd.Timestamp, W: pd.Timestamp) -> set:
    """Packs with a stay that starts in a copy dated in (T, W] (stays in the first copy have no observed start)."""
    x = e[~e["first_copy"] & (e["first_seen"] > T) & (e["first_seen"] <= W)]
    return set(x["vnr"])


def section1(cs, r) -> None:
    print("== 1. Copies")
    diffs = {c.as_of.date(): check_header(c.path.read_bytes()) for c in cs}
    print(f"{len(cs)} distinct copies, as_of {cs[0].as_of.date()} .. {cs[-1].as_of.date()}; rows per copy "
          f"{r.groupby('as_of').size().min()} to {r.groupby('as_of').size().max()}")
    print("column differences from today's header:", {k: v for k, v in diffs.items() if v} or "none in any copy")
    gaps = pd.Series(sorted(r["as_of"].unique())).diff().dt.days.dropna()
    gaps = gaps[1:]  # skip the Nov 2024 -> Sep 2026 jump
    print(f"gap between consecutive copies from Sep 2026: median {gaps.median():.0f} days, max {gaps.max():.0f}")


def section2(c, e, packs) -> None:
    print("== 2. Shortages appearing and ending per week (continuous copies)")
    new = e[~e["first_copy"]]
    ended = e[e["ended"]]
    wk = pd.DataFrame({"appeared": week(new["first_seen"]).value_counts(), "ended": week(ended["gone_on"]).value_counts()}).fillna(0).astype(int)
    copies_in = week(pd.Series(sorted(c["as_of"].unique()))).value_counts()
    wk["copies"] = copies_in.reindex(wk.index).fillna(0).astype(int)
    print(wk.sort_index().to_string())
    days = (c["as_of"].max() - c["as_of"].min()).days
    print(f"total over {days} days: {len(new)} stays appeared, {len(ended)} ended "
          f"({30 * len(new) / days:.0f} and {30 * len(ended) / days:.0f} per 30 days)")
    ret = e.groupby("vnr").size()
    print(f"packs that left the file and came back within the history: {int((ret > 1).sum())}")
    dur = (ended["gone_on"] - ended["start_last"]).dt.days
    short = ended[dur < H]
    print(f"ended stays: {len(ended)}; real duration (start to first copy without it) < 42 days: {len(short)}, "
          f"of which also appeared inside the history: {int((~short['first_copy']).sum())}")
    print(f"  all {len(ended)} ended stays are missing from the last file; a one-file rebuild never sees them")
    q = dur.quantile([.25, .5, .75]).round(0).tolist()
    print(f"  real duration of ended stays, quartiles (days): {q}; announced at first sight: "
          f"{(ended['end_first'] - ended['start_first']).dt.days.quantile([.25, .5, .75]).round(0).tolist()}")


def groups(packs) -> dict:
    if packs is None:
        return {}
    return dict(zip(packs["vnr"], packs["substance_key"]))


def section3(c, e, ch, packs) -> None:
    print("== 3. Slip labels (announced end moved later by more than 14 days)")
    g = groups(packs)
    later = ch[ch["days"] > SLIP_DAYS].copy()
    later["group"] = later["vnr"].map(g)
    days = (c["as_of"].max() - c["as_of"].min()).days
    print(f"end-date changes between consecutive copies: {len(ch)}; later by >14 d: {len(later)} on {later.vnr.nunique()} packs, "
          f"{later.group.nunique()} substance groups ({later.group.isna().sum()} moves on packs not in pack_index); "
          f"earlier: {int((ch.days < 0).sum())}; later by 1-14 d: {int(((ch.days > 0) & (ch.days <= SLIP_DAYS)).sum())}")
    print(f"  per 30 days: {30 * len(later) / days:.0f} moves, {30 * later.vnr.nunique() / days:.0f} packs")
    over = later["end_old"] < later["new_as_of"]
    print(f"  of the moves, announced end already passed when it moved: {int(over.sum())}; median move {later.days.median():.0f} days")
    bym = later.groupby(later["new_as_of"].dt.to_period("M")).agg(moves=("vnr", "size"), packs=("vnr", "nunique"), groups=("group", "nunique"))
    print(bym.to_string())
    # stay-level label like predict/'s t0/t1 pair: end at first sight vs end at last sight
    s = e.copy()
    s["moved"] = (s["end_last"] - s["end_first"]).dt.days
    s["group"] = s["vnr"].map(g)
    pos = s[s["moved"] > SLIP_DAYS]
    print(f"stay-level (first vs last sight): {len(s)} stays, {len(pos)} slipped >14 d ({100 * len(pos) / len(s):.0f}%), "
          f"{pos.vnr.nunique()} packs, {pos.group.nunique()} substance groups; ended stays among them: {int(pos.ended.sum())}")
    n, k = SLIP_MODEL_LABELS
    print(f"  compare: the slip model trains on {n} slips in {k} substance groups (431 rows, one capture pair) [copied]")


def onset_frames(dump):
    sys.path.insert(0, str(ROOT / "pipeline"))
    import forecast_onset as fo  # only its features()/label logic; the script itself is not run
    packs, short, sig, via, fc = pickle.load(open(dump, "rb"))
    return fo, packs, short, sig, fc


def section4(c, e, fo, packs, short, sig) -> None:
    print("== 4. Onset labels at weekly cutoffs: real appearances against the one-file rebuild")
    last = c["as_of"].max()
    human_market = set(packs.loc[packs["on_market"].fillna(False), "vnr"])
    out = []
    T = FIRST_CUTOFF
    while T < last:
        W = T + D(H)
        d, listed = state_at(c, T)
        f = fo.features(packs, short, sig, T)
        el = f[f["eligible"]]
        one = set(el.loc[el["label"] == 1, "vnr"])
        real_all = appeared(e, T, W) - listed
        real_el = real_all & set(el["vnr"])
        el_listed = set(el["vnr"]) & listed
        out.append(dict(cutoff=str(T.date()), state_copy=str(d.date()), window_complete=bool(last >= W),
                        eligible=len(el), eligible_but_listed=len(el_listed), one_file=len(one),
                        real_eligible=len(real_el), both=len(one & real_el), only_one_file=len(one - real_el),
                        only_real=len(real_el - one), real_on_market=len(real_all & human_market), real_all=len(real_all)))
        T += D(7)
    t = pd.DataFrame(out)
    print(t.to_string(index=False))
    full = t[t.window_complete]
    print(f"complete windows ({len(full)}): one-file positives mean {full.one_file.mean():.0f}, real appearances among the "
          f"same eligible packs mean {full.real_eligible.mean():.0f} (ratio {full.real_eligible.sum() / max(full.one_file.sum(), 1):.2f}); "
          f"agreement (both) mean {full.both.mean():.0f}")
    print("  eligible_but_listed = packs the one-file rebuild calls eligible that the real file at the cutoff already listed")


def hits(y, s, n=100):
    return int(y[np.argsort(-np.asarray(s), kind="stable")[:n]].sum())


def section5(c, e, fo, packs, short, sig, train: bool) -> None:
    from sklearn.metrics import roc_auc_score
    print(f"== 5. How much the one-file backtest flatters the model at the {TEST_T.date()} cutoff")
    T, W = TEST_T, TEST_T + D(H)
    d, listed = state_at(c, T)
    base_feats = [f for f in fo.FEATURES if not f.startswith("sig90")]
    elig = lambda t: (lambda f: f[f["eligible"]])(fo.features(packs, short, sig, t))
    te = elig(T).reset_index(drop=True)
    y1 = te["label"].to_numpy()
    real = appeared(e, T, W) - listed
    y2 = te["vnr"].isin(real).astype(int).to_numpy()
    keep = ~te["vnr"].isin(listed).to_numpy()  # truly eligible: not in the real file at T
    rule = (te["short_same_substance"] * 1000 + te["short_same_atc4"] * 10 + te["new30_same_mah"]).to_numpy()
    print(f"test packs {len(te)} (one-file eligibility); of them already listed in the real {d.date()} file: {int((~keep).sum())}")
    rs = e[~e["first_copy"] & (e["first_seen"] > T) & (e["first_seen"] <= W) & e["vnr"].isin(set(te.loc[y2 == 1, "vnr"]))]
    print(f"real appearances by start date: before T {int((rs.start_first < T).sum())}, in [T, T+42) "
          f"{int(((rs.start_first >= T) & (rs.start_first < W)).sum())}, later {int((rs.start_first >= W).sum())}; "
          f"flagged 'not yet started' when first seen {int(rs.not_started_first.sum())}")
    print(f"labels: one-file {int(y1.sum())} positives; real 'appeared within 42 days' {int(y2.sum())} "
          f"({int(y2[keep].sum())} among truly eligible); both {int((y1 & y2).sum())}")
    scores = {"rule of thumb": rule}
    if train:
        from sklearn.ensemble import HistGradientBoostingClassifier
        tr = pd.concat([elig(T - D(H + 14 * j)) for j in range(10)])
        sc = []
        for s in range(10):
            m = HistGradientBoostingClassifier(max_iter=300, learning_rate=0.1, max_leaf_nodes=7, class_weight="balanced", random_state=s)
            sc.append(m.fit(tr[base_feats], tr["label"]).predict_proba(te[base_feats])[:, 1])
        scores = {"run-17 configuration (10 seeds, in memory)": np.mean(sc, axis=0), **scores}
        print(f"  rebuilt ranking: live configuration of run 17 (lr 0.1, 7 leaves, no Keenable features, 10 fortnightly "
              f"training cutoffs, 10 seeds averaged); train rows {len(tr)}, positives {int(tr.label.sum())}. Not stored, not published.")
    else:
        print("  --no-train: no model ranking; label difference only")
    rng = np.random.default_rng(0)
    for name, s in scores.items():
        for lab, y, mask in (("(a) one-file labels", y1, np.ones(len(y1), bool)), ("(b) real labels", y2, np.ones(len(y2), bool)),
                             ("(b') real labels, truly eligible", y2, keep)):
            yy, ss = y[mask], s[mask]
            a = []
            for _ in range(1000):
                i = rng.integers(0, len(yy), len(yy))
                if 0 < yy[i].sum() < len(i):
                    a.append(roc_auc_score(yy[i], ss[i]))
            print(f"  {name:44s} {lab:34s} positives {int(yy.sum()):3d}  AUC {roc_auc_score(yy, ss):.3f} "
                  f"[{np.percentile(a, 2.5):.3f}, {np.percentile(a, 97.5):.3f}]  top-100 hits {hits(yy, ss):2d}  random {100 * yy.mean():.1f}")


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    train = "--no-train" not in sys.argv
    cs = copies()
    r = rows(cs)
    with Meter("sections 1-3 (history)"):
        section1(cs, r)
        c = continuous(r)
        e = episodes(c)
        ch = changes(c)
        packs = None
        if args:
            fo, packs, short, sig, fc = onset_frames(args[0])
        section2(c, e, packs)
        section3(c, e, ch, packs)
        old = r[r["as_of"] < pd.Timestamp("2025-01-01")]
        if len(old):
            still = set(old.vnr) & set(r.loc[r.as_of == r.as_of.max(), "vnr"])
            print(f"survivorship: of {old.vnr.nunique()} packs listed in the {old.as_of.min().date()} file, {len(still)} are in the last file")
    if not args:
        print("no onset dump given: sections 4-5 skipped")
        return 0
    with Meter("section 4 (weekly onset labels)"):
        section4(c, e, fo, packs, short, sig)
    with Meter("section 5 (22 Oct cutoff" + (", in-memory refit)" if train else ")")):
        section5(c, e, fo, packs, short, sig, train)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
