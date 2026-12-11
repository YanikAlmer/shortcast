"""Layer-1 backtest: walk forward week by week over BWL's six months.

Each week t (from 12 Jun 2026) the score ranks the notifiable substances using only snapshots up to t
and lifts measured on labels known by t. The top 30 are the week's flags.

Measures (plan, section 4), as counts:
  week hits       flagged substances that get a new report in the next 42 days, summed over weeks
  false alarms    flagged substances that do not, per week; only weeks whose 42 days are fully observed
  reports caught  of the new reports, how many had their substance in a top 30 during the 42 days
                  before the report first appeared. A list that changes at random from week to week
                  gets six tries at each report, so this count flatters rotating baselines
  ... by the last list before
                  the same, but only the last weekly list before the report counts (one try each)
  lead days      report's first appearance minus the first weekly flag in that window (median)

Baselines: random 30 per week, and "another pack of the substance already short" alone with random
tie-breaks; both by Monte Carlo (N_SIM draws, mean and 5-95 % range). Two plain rankings with no lifts
(early_warning/plain_rank.py, from the model audit): "most reports" (reports in the last 90 days, then
recency, then ATC) and "most recent" (days since the last new report, then report count, then ATC).
They are deterministic, use the same as-of-t columns as the score, and get the score's measures plus
the top-10 and 11-30 hit counts on closed weeks.

Run: .venv/Scripts/python -m early_warning.backtest [--quiet]
Writes data/ch/early_warning/backtest.json.

Prospective mode (layer 2b, pre-registered in early_warning/layer2b.py):
  .venv/Scripts/python -m early_warning.backtest --prospective
scores layer 1, layer 2b, layer 2c and the random baseline only on forecast dates after 6 Dec 2026,
and only once at least one of them has a closed 42-day window. Lifts are still measured walk-forward
on every label known by t, the backtest weeks included; only the scored weeks are new.
Writes data/ch/early_warning/backtest_prospective.json.

Prospective layer 1 against the plain rankings (pre-registered 8 Dec 2026 in early_warning/plain_rank.py):
  .venv/Scripts/python -m early_warning.backtest --prospective-plain
scores the three rankings only on forecast dates after 8 Dec 2026 and applies the switch rule once
50 new reports have closed windows. Writes data/ch/early_warning/backtest_prospective_plain.json.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd

from early_warning import layer2b as L
from early_warning import panel as P
from early_warning import plain_rank as PR
from early_warning.score import rank_all, rank_matrix

TOP = 30
N_SIM = 1000
N_SHUFFLE = 1000
SEED = 7
OUT = Path(__file__).resolve().parent.parent / "data" / "ch" / "early_warning" / "backtest.json"


class Grid:
    """The panel as week x substance matrices, so a baseline draw is scored with numpy only."""

    def __init__(self, pan: pd.DataFrame, new: pd.DataFrame):
        self.weeks = np.array(sorted(pan.t.unique()), dtype="datetime64[D]")
        self.units = np.array(sorted(pan.atc.unique()))
        col = {a: j for j, a in enumerate(self.units)}
        w = {t: i for i, t in enumerate(sorted(pan.t.unique()))}
        self.wi = pan.t.map(w).to_numpy()
        self.ui = pan.atc.map(col).to_numpy()
        self.label = np.zeros((len(self.weeks), len(self.units)), bool)
        self.label[self.wi, self.ui] = pan.label.to_numpy()
        self.sib = np.zeros_like(self.label)
        self.sib[self.wi, self.ui] = (pan.sib_open | pan.sib_recent).to_numpy()
        self.complete = pan.groupby("t").complete.first().sort_index().to_numpy()
        fs = new.first_seen.to_numpy().astype("datetime64[D]")
        self.r_unit = new.atc.map(col).to_numpy()
        # window[r, i]: week i lies in the 42 days before report r first appeared
        self.window = (self.weeks[None, :] >= fs[:, None] - np.timedelta64(P.HORIZON, "D")) & (self.weeks[None, :] < fs[:, None])
        last = np.where(self.window.any(1), self.window.shape[1] - 1 - np.argmax(self.window[:, ::-1], 1), -1)
        self.last_week = last  # index of the last list before the report (-1: none)
        self.lead = (fs[:, None] - self.weeks[None, :]).astype(int)

    def matrix(self, flagged: pd.DataFrame) -> np.ndarray:
        f = np.zeros_like(self.label)
        col = {a: j for j, a in enumerate(self.units)}
        w = {np.datetime64(t, "D"): i for i, t in enumerate(self.weeks)}
        f[[w[np.datetime64(t, "D")] for t in flagged.t], [col[a] for a in flagged.atc]] = True
        return f

    def evaluate(self, f: np.ndarray) -> dict:
        """`f[i, j]`: substance j is in week i's top 30. Returns the plan's measures as counts."""
        hits = int((f & self.label).sum())
        fa = float((f & ~self.label)[self.complete].sum() / self.complete.sum())
        on = f[:, self.r_unit].T & self.window  # report x week
        caught = on.any(1)
        first = np.argmax(on, 1)
        leads = self.lead[np.arange(len(first)), first][caught]
        ok = self.last_week >= 0
        last_mask = np.zeros(len(self.r_unit), bool)
        last_mask[ok] = f[self.last_week[ok], self.r_unit[ok]]
        last_list = int(last_mask.sum())
        return {"week_hits": hits, "false_alarms_per_week": fa, "reports_caught": int(caught.sum()),
                "reports_caught_last_list": last_list,
                "median_lead_days": float(np.median(leads)) if len(leads) else float("nan"),
                "leads": leads.tolist(), "caught_mask": caught, "last_mask": last_mask}

    def draw(self, kind: str, rng: np.random.Generator, eligible: np.ndarray | None = None) -> np.ndarray:
        """One random draw of a baseline's weekly top 30 (only from `eligible` units if given)."""
        u = rng.random(self.label.shape)
        if eligible is not None:
            u = np.where(eligible, u, -1.0)
        if kind == "sibling":
            u = u + 2.0 * self.sib  # flagged substances first, random order among them
        k = min(TOP, u.shape[1])
        top = np.argpartition(-u, k - 1, axis=1)[:, :k]
        f = np.zeros_like(self.label)
        np.put_along_axis(f, top, True, axis=1)
        return f if eligible is None else f & eligible


def summarise(draws: list[dict]) -> dict:
    out = {}
    for k in ("week_hits", "false_alarms_per_week", "reports_caught", "reports_caught_last_list", "median_lead_days",
              "fresh_caught", "fresh_caught_last_list", "new_list_week_hits", "new_list_false_alarms_per_week",
              "new_list_fresh_caught", "new_list_fresh_caught_last_list"):
        v = np.array([d[k] for d in draws], dtype=float)
        v = v[~np.isnan(v)]
        out[k] = {"mean": float(v.mean()), "p05": float(np.percentile(v, 5)), "p95": float(np.percentile(v, 95))}
    return out


def arrays(pan: pd.DataFrame, g: "Grid", cols: list[str]) -> np.ndarray:
    """Week x unit x flag array in the Grid's order."""
    a = np.zeros((len(g.weeks), len(g.units), len(cols)), bool)
    a[g.wi, g.ui] = pan[cols].to_numpy(bool)
    return a


def sib_days(pan: pd.DataFrame, g: "Grid") -> tuple[np.ndarray, np.ndarray]:
    """Week x unit n_sib_90 and days_since (the score's tie-breaks, the plain rankings' keys)."""
    n_sib = np.zeros(g.label.shape)
    days = np.zeros(g.label.shape)
    n_sib[g.wi, g.ui] = pan.n_sib_90.to_numpy()
    days[g.wi, g.ui] = pan.days_since.to_numpy()
    return n_sib, days


def ranker(pan: pd.DataFrame, g: "Grid"):
    n_sib, days = sib_days(pan, g)
    wk = g.weeks.astype("datetime64[D]")
    return lambda flags, eligible=None, top=TOP: rank_matrix(flags, g.label, wk, n_sib, days, top, eligible)


def bands(g: "Grid", top10: np.ndarray, top30: np.ndarray) -> dict:
    """Hits in ranks 1-10 and 11-30 on weeks whose 42-day window has closed (hits, slots)."""
    c = g.complete[:, None]
    mid = top30 & ~top10
    return {"top10_closed_hits": int((top10 & g.label & c).sum()), "top10_closed_slots": int((top10 & c).sum()),
            "r11_30_closed_hits": int((mid & g.label & c).sum()), "r11_30_closed_slots": int((mid & c).sum())}


def plain_lists(pan: pd.DataFrame, g: "Grid", eligible: np.ndarray, fresh: np.ndarray) -> dict:
    """The two plain rankings (plain_rank.PLAIN), with the score's measures and the rank bands."""
    n_sib, days = sib_days(pan, g)
    out = {}
    for k in PR.PLAIN:
        top30 = PR.plain_matrix(k, n_sib, days, TOP)
        r = both_lists(g, top30, PR.plain_matrix(k, n_sib, days, TOP, eligible), fresh)
        r.update(bands(g, PR.plain_matrix(k, n_sib, days, 10), top30))
        out[k] = r
    return out


def split(res: dict, fresh: np.ndarray) -> dict:
    """Reports caught among those whose substance had no open report when they appeared."""
    return {"fresh_reports": int(fresh.sum()),
            "fresh_caught": int(res["caught_mask"][fresh].sum()),
            "fresh_caught_last_list": int(res["last_mask"][fresh].sum())}


def both_lists(g: "Grid", main: np.ndarray, new_only: np.ndarray, fresh: np.ndarray) -> dict:
    """Measures of the main list, plus the new-only list's catches among the fresh reports."""
    r = g.evaluate(main)
    r.update(split(r, fresh))
    n = g.evaluate(new_only)
    r.update({"new_list_week_hits": n["week_hits"], "new_list_false_alarms_per_week": n["false_alarms_per_week"],
              "new_list_fresh_caught": int(n["caught_mask"][fresh].sum()),
              "new_list_fresh_caught_last_list": int(n["last_mask"][fresh].sum())})
    return r


MAIN_ROWS = [("week hits (sum)", "week_hits", "d"), ("reports caught (of {n})", "reports_caught", "d"),
             ("  ... by the last list before", "reports_caught_last_list", "d"),
             ("median lead days", "median_lead_days", ".1f"), ("false alarms per week", "false_alarms_per_week", ".1f"),
             ("new shortages caught (of {f})", "fresh_caught", "d"),
             ("  ... by the last list before", "fresh_caught_last_list", "d")]
NEW_ROWS = [("new shortages caught (of {f})", "new_list_fresh_caught", "d"),
            ("  ... by the last list before", "new_list_fresh_caught_last_list", "d"),
            ("week hits (sum)", "new_list_week_hits", "d"),
            ("false alarms per week", "new_list_false_alarms_per_week", ".1f")]
SHUFFLED = [("week hits", "week_hits"), ("reports caught", "reports_caught"),
            ("new shortages caught", "fresh_caught"), ("  ... by the last list before", "fresh_caught_last_list"),
            ("new-only list: new shortages caught", "new_list_fresh_caught"),
            ("  ... by the last list before", "new_list_fresh_caught_last_list")]


def run(quiet: bool = False, layer: str = "abroad") -> dict:
    """Layer 1 against layer 1 + `layer` ("abroad": E5, Germany; "structure": Gate A)."""
    t0 = time.perf_counter()
    d = P.load_bwl()
    check = P.section2_check(d)
    rep = P.reports(d)
    new_idx = rep[rep.new]
    fresh_s = P.open_before(d, new_idx)
    new = new_idx.reset_index()
    fresh = ~fresh_s.reindex(new.rid).to_numpy(bool)

    extra_cols = P.FLAGS_ABROAD if layer == "abroad" else P.FLAGS_L2
    name = "layer 1+abroad" if layer == "abroad" else "layer 1+2"
    pan = P.build(d, structure=layer == "structure", abroad_chains=layer == "abroad")
    g = Grid(pan, new)
    rank = ranker(pan, g)
    f1 = arrays(pan, g, P.FLAGS)
    ex = arrays(pan, g, extra_cols)
    fx = np.concatenate([f1, ex], axis=2)
    eligible = ~arrays(pan, g, ["sib_open"])[:, :, 0]          # new-only list: no open report that week

    # the vectorised ranker must reproduce the pandas one (score.rank_all) exactly
    ranked, used = rank_all(pan, P.FLAGS + extra_cols)
    topx = rank(fx)
    assert (g.matrix(ranked[ranked["rank"] <= TOP][["t", "atc"]]) == topx).all(), "rankers disagree"

    top1, new1, newx = rank(f1), rank(f1, eligible), rank(fx, eligible)
    var = {"layer 1": both_lists(g, top1, new1, fresh), name: both_lists(g, topx, newx, fresh)}
    var["layer 1"].update(bands(g, rank(f1, top=10), top1))
    plain = plain_lists(pan, g, eligible, fresh)
    for k in PR.PLAIN:   # the vectorised plain ranking must match the pandas one week by week
        pr = pd.concat([PR.plain_rank(w, k).head(TOP) for _, w in pan.groupby("t")])
        assert (g.matrix(pr[["t", "atc"]]) == PR.plain_matrix(k, *sib_days(pan, g), TOP)).all(), k

    rng = np.random.default_rng(SEED)
    base = {}
    for k in ("random", "sibling"):
        draws = [both_lists(g, g.draw(k, rng), g.draw("random", rng, eligible), fresh) for _ in range(N_SIM)]
        base[k] = summarise(draws)

    # chance check: shuffle the extra layer's rows across substances (same permutation every week)
    gain = {m: var[name][m] - var["layer 1"][m] for _, m in SHUFFLED}
    sh = {m: [] for m in gain}
    for _ in range(N_SHUFFLE):
        perm = rng.permutation(ex.shape[1])
        fs = np.concatenate([f1, ex[:, perm, :]], axis=2)
        r = both_lists(g, rank(fs), rank(fs, eligible), fresh)
        for m in gain:
            sh[m].append(r[m] - var["layer 1"][m])
    shuffle = {}
    for m in gain:
        v = np.array(sh[m], float)
        shuffle[m] = {"real_gain": gain[m], "mean": float(v.mean()), "p05": float(np.percentile(v, 5)),
                      "p95": float(np.percentile(v, 95)), "p_one_sided": float((1 + (v >= gain[m]).sum()) / (1 + len(v)))}

    # how often the extra layer fired at all for the fresh reports (descriptive)
    ok = g.last_week >= 0
    fired = {c: int(ex[g.last_week[ok & fresh], g.r_unit[ok & fresh], j].sum()) for j, c in enumerate(extra_cols)}
    fired_all = {c: int(ex[g.last_week[ok], g.r_unit[ok], j].sum()) for j, c in enumerate(extra_cols)}
    secs = time.perf_counter() - t0

    weeks = []
    for i, t in enumerate(g.weeks):
        lab = g.label[i]
        top_sorted = ranked[(ranked.t == pd.Timestamp(t)) & (ranked["rank"] <= TOP)].atc.tolist()
        top = [a + ("*" if lab[np.searchsorted(g.units, a)] else "") for a in top_sorted]
        newl = [g.units[j] + ("*" if lab[j] else "") for j in np.flatnonzero(newx[i])]
        w = {"t": str(t), "positives": int(lab.sum()), "complete": bool(g.complete[i]),
             "hits_layer1": int((top1[i] & lab).sum()), "hits": int((topx[i] & lab).sum()),
             "new_only_hits_layer1": int((new1[i] & lab).sum()), "new_only_hits": int((newx[i] & lab).sum()),
             "top": top, "new_only": newl}
        weeks.append(w)
        if not quiet:
            mark = "" if g.complete[i] else "  (42-day window not yet closed)"
            print(f"{t}  main list hits: layer 1 {w['hits_layer1']:2d}, {name} {w['hits']:2d};  new-only list hits: "
                  f"layer 1 {w['new_only_hits_layer1']:2d}, {name} {w['new_only_hits']:2d};  "
                  f"of {w['positives']:2d} substances with a new report{mark}")
            print(f"   main ({name}):     " + " ".join(top))
            print(f"   new-only ({name}): " + " ".join(newl))

    result = {
        "layer": layer, "section2_check": check, "substances": len(g.units), "weeks": len(weeks),
        "new_reports": len(new), "fresh_reports": int(fresh.sum()), "positives_week_rows": int(g.label.sum()),
        "variants": {k: {m: v[m] for m in v if not m.endswith("_mask") and m != "leads"} for k, v in var.items()},
        "plain_baselines": {k: {m: v[m] for m in v if not m.endswith("_mask") and m != "leads"} for k, v in plain.items()},
        "leads": {k: v["leads"] for k, v in var.items()}, "baselines": base, "shuffle": shuffle,
        "n_shuffle": N_SHUFFLE, "fired_on_last_list": {"fresh": fired, "all": fired_all},
        "final_lifts": {k: round(v, 2) for k, v in used[max(used)].items()},
        "runtime_seconds": round(secs, 2), "weekly": weeks,
    }
    out = OUT if layer == "abroad" else OUT.with_name("backtest_gate_a.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, indent=1, default=str), encoding="utf-8")

    def fmt(b, k):
        return f"{b[k]['mean']:.1f} ({b[k]['p05']:.0f}-{b[k]['p95']:.0f})"

    n, f = len(new), int(fresh.sum())
    print()
    print(f"Section 2 check: {check}")
    print(f"{len(g.units)} substances x {len(weeks)} weeks, top {TOP}; {n} new reports, "
          f"{f} of them for a substance with no open report at that moment")
    print(f"\nMain list (all substances){'':6s}{'layer 1':>9s}{name:>16s}{'sibling alone':>18s}{'random':>18s}")
    for label, k, fm in MAIN_ROWS:
        a, b = var["layer 1"][k], var[name][k]
        print(f"{label.format(n=n, f=f):32s}{a:>9{fm}}{b:>16{fm}}{fmt(base['sibling'], k):>18s}{fmt(base['random'], k):>18s}")
    print(f"\nNew-only list (no open report){'':2s}{'layer 1':>9s}{name:>16s}{'':>18s}{'random':>18s}")
    for label, k, fm in NEW_ROWS:
        a, b = var["layer 1"][k], var[name][k]
        print(f"{label.format(n=n, f=f):32s}{a:>9{fm}}{b:>16{fm}}{'':>18s}{fmt(base['random'], k):>18s}")
    print(f"Baselines: mean of {N_SIM} draws (5-95 %); the new-only random list draws from the same eligible substances.")
    print(f"\nPlain rankings, no lifts (deterministic){'layer 1':>9s}" + "".join(f"{k:>14s}" for k in PR.PLAIN))
    rows = MAIN_ROWS + [("top 10, closed weeks: hits", "top10_closed_hits", "d"), ("  ... of slots", "top10_closed_slots", "d"),
                        ("ranks 11-30, closed weeks: hits", "r11_30_closed_hits", "d"), ("  ... of slots", "r11_30_closed_slots", "d"),
                        ("new-only: new shortages, last list", "new_list_fresh_caught_last_list", "d")]
    for label, k, fm in rows:
        print(f"{label.format(n=n, f=f):40s}{var['layer 1'][k]:>9{fm}}" + "".join(f"{plain[p][k]:>14{fm}}" for p in PR.PLAIN))
    print(f"\nShuffle: the {', '.join(extra_cols)} rows shuffled across the {len(g.units)} substances, {N_SHUFFLE} times")
    print(f"{'':38s}{'real gain':>10s}{'shuffled gain, mean (5-95 %)':>32s}{'p (one-sided)':>15s}")
    for label, m in SHUFFLED:
        s = shuffle[m]
        print(f"{label:38s}{s['real_gain']:>+10d}{s['mean']:>+18.1f} ({s['p05']:+.0f} to {s['p95']:+.0f}){s['p_one_sided']:>15.3f}")
    print(f"\nFlag on for the substance at the last list before the report: all {n} {fired_all}; "
          f"new shortages ({f}) {fired}")
    print(f"Lifts on the last week ({name}): {result['final_lifts']}")
    print(f"Run time {secs:.1f} s. Written to {out.relative_to(out.parent.parent.parent.parent)}")
    return result


def prospective(d: pd.DataFrame | None = None, frozen: pd.DataFrame | None = None, n_sim: int = N_SIM,
                out: Path | None = OUT.with_name("backtest_prospective.json")) -> dict:
    """Layer 1, 2b, 2c and random on forecast dates after layer2b.FROZEN_ON only (frozen definitions)."""
    d = P.load_bwl() if d is None else d
    frozen = L.load() if frozen is None else frozen
    units = sorted(frozen.index)
    last = d.validFrom.max()
    all_weeks = P.weeks(d)
    pros = all_weeks[all_weeks > L.FROZEN_ON]
    closed = pros[pros + pd.Timedelta(days=P.HORIZON) <= last]
    base_info = {"frozen_on": str(L.FROZEN_ON.date()), "exposure_register": frozen.attrs.get("register_as_of"),
                 "last_snapshot": str(last.date()), "prospective_weeks": [str(t.date()) for t in pros],
                 "closed_weeks": len(closed)}
    if len(closed) == 0:
        if len(pros) == 0:
            print(f"No forecast date after {L.FROZEN_ON.date()} yet (last BWL snapshot {last.date()}). Nothing to score.")
        else:
            print(f"No closed prospective week yet: the first forecast date after {L.FROZEN_ON.date()} is "
                  f"{pros[0].date()}, and its 42-day window closes on {(pros[0] + pd.Timedelta(days=P.HORIZON)).date()} "
                  f"(last BWL snapshot {last.date()}). Nothing to score.")
        return base_info

    rep_ = P.reports(d)
    pan = P.build(d, units)
    g = Grid(pan, rep_[rep_.new].reset_index())            # all weeks: lifts need the earlier labels
    n_sib = np.zeros(g.label.shape)
    days = np.zeros(g.label.shape)
    n_sib[g.wi, g.ui] = pan.n_sib_90.to_numpy()
    days[g.wi, g.ui] = pan.days_since.to_numpy()
    wk = g.weeks.astype("datetime64[D]")
    fz = frozen.reindex(g.units)
    expo = fz.n_packs.to_numpy(float)

    def rank(flags, eligible=None, exposure=None):
        return rank_matrix(flags, g.label, wk, n_sib, days, TOP, eligible, exposure)

    f1 = arrays(pan, g, P.FLAGS)
    eligible = ~arrays(pan, g, ["sib_open"])[:, :, 0]
    lists = {"layer 1": (rank(f1), rank(f1, eligible))}
    for name, cols in L.VARIANTS.items():
        ex = np.broadcast_to(fz[cols].to_numpy(bool)[None], (len(g.weeks), len(g.units), len(cols)))
        fx = np.concatenate([f1, ex], axis=2)
        lists[name] = (rank(fx), rank(fx, eligible, expo))

    pi = np.flatnonzero(pd.DatetimeIndex(g.weeks) > L.FROZEN_ON)
    assert (pd.DatetimeIndex(g.weeks[pi]) > L.FROZEN_ON).all()
    new_idx = rep_[rep_.new & (rep_.first_seen > pros[0])]
    fresh = ~P.open_before(d, new_idx).reindex(new_idx.index).to_numpy(bool) if len(new_idx) else np.zeros(0, bool)
    e = Grid(pan[pan.t > L.FROZEN_ON], new_idx.reset_index())
    e.label[~e.complete] = False                          # weekly hits only on closed weeks
    var = {k: both_lists(e, m[pi], n[pi], fresh) for k, (m, n) in lists.items()}
    rng = np.random.default_rng(SEED)
    el = eligible[pi]
    draws = [both_lists(e, e.draw("random", rng), e.draw("random", rng, el), fresh) for _ in range(n_sim)]
    rnd = summarise(draws)
    prim = "new_list_fresh_caught_last_list"
    rv = np.array([dr[prim] for dr in draws], float)
    p_2b = float((1 + (rv >= var["layer 2b"][prim]).sum()) / (1 + len(rv)))
    n_new, n_fresh = len(new_idx), int(fresh.sum())
    result = {**base_info, "scored_weeks": [str(pd.Timestamp(t).date()) for t in g.weeks[pi]],
              "new_reports": n_new, "fresh_reports": n_fresh, "read_after_fresh": L.READ_AFTER_FRESH,
              "readable": n_fresh >= L.READ_AFTER_FRESH, "primary_p_layer2b_vs_random": p_2b,
              "variants": {k: {m: v[m] for m in v if not m.endswith("_mask") and m != "leads"} for k, v in var.items()},
              "random": rnd}
    if out is not None:
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(result, indent=1, default=str), encoding="utf-8")

    print(f"Prospective weeks after {L.FROZEN_ON.date()}: {len(pi)} scored, {len(closed)} with a closed 42-day window "
          f"(last BWL snapshot {last.date()}); exposure from the register of {result['exposure_register']}")
    print(f"{n_new} new reports since {pros[0].date()}, {n_fresh} of them new shortages (no open report)")
    if not result["readable"]:
        print(f"NOT READABLE YET: {n_fresh} of the {L.READ_AFTER_FRESH} new shortages the pre-registration asks for.")
    names = list(var)
    print(f"\n{'':34s}" + "".join(f"{k:>11s}" for k in names) + f"{'random':>18s}")
    rows = [("main: week hits (closed weeks)", "week_hits", "d"), ("main: reports caught, last list", "reports_caught_last_list", "d"),
            ("new-only: week hits", "new_list_week_hits", "d"),
            (f"new-only: new shortages, last list", prim, "d"), ("new-only: new shortages, any list", "new_list_fresh_caught", "d")]
    for label, k, fm in rows:
        b = rnd[k]
        print(f"{label:34s}" + "".join(f"{var[n][k]:>11{fm}}" for n in names)
              + f"{b['mean']:>8.1f} ({b['p05']:.0f}-{b['p95']:.0f})")
    print(f"Primary (pre-registered): layer 2b new shortages by the last new-only list; share of {n_sim} random "
          f"draws at least as high: {p_2b:.3f}")
    return result


def prospective_plain(d: pd.DataFrame | None = None, n_boot: int = PR.N_BOOT,
                      out: Path | None = OUT.with_name("backtest_prospective_plain.json")) -> dict:
    """Layer 1 against the two plain rankings on forecast dates after plain_rank.FROZEN_ON only."""
    d = P.load_bwl() if d is None else d
    last = d.validFrom.max()
    all_weeks = P.weeks(d)
    pros = all_weeks[all_weeks > PR.FROZEN_ON]
    closed = pros[pros + pd.Timedelta(days=P.HORIZON) <= last]
    info = {"frozen_on": str(PR.FROZEN_ON.date()), "last_snapshot": str(last.date()),
            "prospective_weeks": [str(t.date()) for t in pros], "closed_weeks": len(closed),
            "read_after_reports": PR.READ_AFTER_REPORTS}
    if len(closed) == 0:
        first = f"the first forecast date after {PR.FROZEN_ON.date()} is {pros[0].date()}" if len(pros) else             f"no forecast date after {PR.FROZEN_ON.date()} yet"
        print(f"No closed prospective week yet ({first}; last BWL snapshot {last.date()}). Nothing to score.")
        return info
    rep_ = P.reports(d)
    pan = P.build(d)
    g = Grid(pan, rep_[rep_.new].reset_index())
    n_sib, days = sib_days(pan, g)
    tops = {"layer 1": ranker(pan, g)(arrays(pan, g, P.FLAGS))}
    for k in PR.PLAIN:
        tops[k] = PR.plain_matrix(k, n_sib, days, TOP)
    ci = np.flatnonzero((pd.DatetimeIndex(g.weeks) > PR.FROZEN_ON) & g.complete)
    assert (pd.DatetimeIndex(g.weeks[ci]) > PR.FROZEN_ON).all()
    hits = {k: (m[ci] & g.label[ci]).sum(1) for k, m in tops.items()}
    end = closed.max() + pd.Timedelta(days=P.HORIZON)
    n_rep = int((rep_.new & (rep_.first_seen > pros[0]) & (rep_.first_seen <= end)).sum())
    readable = n_rep >= PR.READ_AFTER_REPORTS
    cmp_ = {k: PR.boot_diff(hits[k], hits["layer 1"], n_boot) for k in PR.PLAIN}
    result = {**info, "scored_weeks": [str(pd.Timestamp(t).date()) for t in g.weeks[ci]],
              "reports_with_closed_windows": n_rep, "readable": readable,
              "weekly_hits": {k: int(v.sum()) for k, v in hits.items()}, "plain_minus_layer1": cmp_,
              "decision": PR.decide(cmp_) if readable else "not readable yet"}
    if out is not None:
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(result, indent=1, default=str), encoding="utf-8")
    print(f"Prospective weeks after {PR.FROZEN_ON.date()}: {len(ci)} closed (last BWL snapshot {last.date()}); "
          f"{n_rep} new reports with closed windows")
    print("Weekly top-30 hits: " + ", ".join(f"{k} {v}" for k, v in result["weekly_hits"].items()))
    for k, c in cmp_.items():
        print(f"  {k} - layer 1: {c['diff']:+.0f} (90 % {c['lo']:+.1f} to {c['hi']:+.1f}), passes: {c['passes']}")
    if not readable:
        print(f"NOT READABLE YET: {n_rep} of the {PR.READ_AFTER_REPORTS} new reports the pre-registration asks for.")
    else:
        print(f"Pre-registered decision (read once, at the first readable run): {result['decision']}")
    return result


def main(argv: list[str] | None = None) -> None:
    # argparse, so --help and a mistyped flag stop here instead of falling through to run(), which overwrites
    # backtest.json (ARC-108). Precedence as before: --prospective-plain, then --prospective, then the backtest.
    ap = argparse.ArgumentParser(prog="python -m early_warning.backtest",
                                 description="Layer-1 backtest; writes data/ch/early_warning/backtest.json.")
    ap.add_argument("--quiet", action="store_true", help="print the totals only, not the weekly lists")
    ap.add_argument("--layer2", action="store_true",
                    help="Gate A comparison (layer 1 vs layer 1+2); writes backtest_gate_a.json instead")
    ap.add_argument("--prospective", action="store_true",
                    help="layer 1, 2b, 2c and random on weeks after 6 Dec 2026; writes backtest_prospective.json")
    ap.add_argument("--prospective-plain", action="store_true",
                    help="layer 1 against the plain rankings after 8 Dec 2026; writes backtest_prospective_plain.json")
    a = ap.parse_args(argv)
    if a.prospective_plain:
        prospective_plain()
    elif a.prospective:
        prospective()
    else:
        run(quiet=a.quiet, layer="structure" if a.layer2 else "abroad")


if __name__ == "__main__":
    main()
