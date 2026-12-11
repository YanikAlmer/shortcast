"""Archived BWL lists (2022 – Apr 2026) as a layer-1 feature, and a check of BWL's announced dates (ARC-88).

Pre-registered on 8 Dec 2026, committed before any of the functions below was run on BWL data.

Source. The 16 distinct Excel lists the Internet Archive holds (predict_ch/fetch_bwl_history.py,
data/ch/bwl_history/archive/manifest.json): 11 drug lists and 5 vaccine lists, stand dates 17 Mar 2022 –
23 Apr 2026. Each holds the reports open on its stand date; none has a closing date.

1. Feature `archived` (frozen in early_warning/archived_20261208.csv, committed; `--freeze` writes it once)
   A notifiable unit (early_warning/notifiable_substances.csv, ATC level 5) carries the flag if its ATC code,
   compared exactly after trimming and upper-casing, is in the ATC column of at least one of the 16 lists.
   One value per unit for every week: every list predates the cube's first snapshot (12 Jun 2026), so the
   flag is known on every forecast date. Nothing else from the lists is used.

   Variant "layer 1+archived" = the five layer-1 flags + `archived`. The flag gets its walk-forward lift,
   shrunk towards 1, like every flag (score.rank_matrix). No other change: no exposure tie-break.

   a) Description only (`--describe`), on the 26 backtest weeks of the frozen 6 Dec 2026 data. Those weeks
      have all been looked at, so nothing is concluded from them. Reported: new shortages (a new report for
      a substance with no open report) caught by the last new-only list before them, for layer 1, layer
      1+archived and 1,000 random new-only lists (same draws as early_warning.backtest, seed 7: 4.0 of 41);
      the same over any of the six lists; weekly hits; and on how many of the 41 the flag was on.
   b) The test (`--prospective`, run with BWL_DATA=live): forecast dates after 8 Dec 2026 only, as layer 2b.
      Primary measure: new shortages caught by the last new-only list, layer 1+archived against 1,000 random
      new-only lists. It passes if the share of random draws catching at least as many is below 0.05
      (one-sided). Read only once 50 new shortages have appeared after the first prospective forecast date
      (the output says NOT READABLE YET before). Layer 1 is printed alongside; it does not decide.

2. Closing dates (audit plan, source 1): the calibrated-date table fitted on history and scored on the 43
   new cube reports. Cannot run: no archived list has a closing date (docs/course/bwl-history.md).
   Instead, a description of BWL's announced dates on the lists (`--slip`), defined before it was run:
   for consecutive drug lists A -> B at least 28 days apart with the same pack key (Pharmacode until May
   2024, GTIN from Nov 2025; the pair across the key change is skipped), plus the last list -> the cube's
   first snapshot (12 Jun 2026, GTIN and start date), take the reports of A whose announced end is a date,
   month, quarter or year. Report, for those announced back before B's stand date and for those announced
   back after it, the share still on list B (same key: pack id and start date). Withdrawals: share still on
   B. Pairs are pooled with each report-pair counted once. The cube's comparable rates (30 days, R) are 33%
   and 82%. Description only: the gaps between lists (45–401 days) differ from a fixed horizon.

Run: .venv/Scripts/python -m early_warning.history [--freeze | --describe | --prospective | --slip] [--data <dir>]
(--describe and --prospective read BWL data through predict_ch/bwl_data.py: BWL_DATA=<dir> or live.)
"""
from __future__ import annotations

import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

from early_warning import layer2b as L
from early_warning import panel as P
from early_warning import substances
from early_warning.backtest import N_SIM, SEED, Grid, arrays, both_lists, ranker, summarise
from predict_ch.bwl_data import ROOT, frozen_dir

FROZEN = Path(__file__).resolve().parent / "archived_20261208.csv"
FROZEN_ON = pd.Timestamp("2026-12-08")      # forecast dates on or before this day are never scored
READ_AFTER_FRESH = L.READ_AFTER_FRESH       # 50, as layer 2b
N_LISTS = 16
MIN_GAP_DAYS = 28
VARIANT = "layer 1+archived"


def history_dir(data: Path | None = None) -> Path:
    return (data or ROOT / "data") / "ch" / "bwl_history"


def read_rows(data: Path | None = None) -> list[dict]:
    with open(history_dir(data) / "archive_rows.csv", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


# ───────────────────────── 1. the feature ─────────────────────────

def archived_table(rows: list[dict], units: list[str]) -> pd.DataFrame:
    lists = sorted({r["file"] for r in rows})
    if len(lists) != N_LISTS:
        raise SystemExit(f"{len(lists)} archived lists, the pre-registration names {N_LISTS}")
    by: dict[str, set] = defaultdict(set)
    stands: dict[str, list] = defaultdict(list)
    for r in rows:
        a = r["atc"].strip().upper()
        by[a].add(r["file"])
        stands[a].append(r["stand"])
    t = pd.DataFrame({"atc": units})
    t["n_lists"] = [len(by.get(a, ())) for a in units]
    t["archived"] = (t.n_lists > 0).astype(int)
    t["first_stand"] = [min(stands[a]) if a in stands else "" for a in units]
    t["last_stand"] = [max(stands[a]) if a in stands else "" for a in units]
    return t


def freeze(data: Path | None = None, out: Path = FROZEN) -> pd.DataFrame:
    if out.exists():
        raise SystemExit(f"{out.name} exists; the feature is frozen")
    units = [u["atc"] for u in substances.load()]
    t = archived_table(read_rows(data), units)
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        f.write("# frozen 2026-12-08 by early_warning/history.py --freeze (ARC-88); do not regenerate\n"
                f"# archived = the unit's ATC code is in at least one of the {N_LISTS} archived BWL lists "
                "(Internet Archive, stand dates 2022-03-17 .. 2026-04-23)\n")
        t.to_csv(f, index=False)
    return t


def load(path: Path = FROZEN) -> pd.Series:
    t = pd.read_csv(path, comment="#", dtype={"atc": str}).set_index("atc")
    return t["archived"].astype(bool)


def _setup(d: pd.DataFrame, units: list[str], flag: pd.Series):
    rep = P.reports(d)
    new_idx = rep[rep.new]
    fresh = ~P.open_before(d, new_idx).reindex(new_idx.index).to_numpy(bool)
    pan = P.build(d, units)
    g = Grid(pan, new_idx.reset_index())
    rank = ranker(pan, g)
    f1 = arrays(pan, g, P.FLAGS)
    a = flag.reindex(g.units).fillna(False).to_numpy(bool)
    fa = np.concatenate([f1, np.broadcast_to(a[None, :, None], (len(g.weeks), len(g.units), 1))], axis=2)
    eligible = ~arrays(pan, g, ["sib_open"])[:, :, 0]
    return rep, new_idx, fresh, pan, g, rank, f1, fa, a, eligible


def describe(d: pd.DataFrame | None = None, flag: pd.Series | None = None) -> dict:
    """1a: the 26 backtest weeks, description only."""
    d = P.load_bwl() if d is None else d
    if d.validFrom.max() > L.FROZEN_ON:
        raise SystemExit("describe() reads the frozen 6 Dec 2026 data only (unset BWL_DATA)")
    flag = load() if flag is None else flag
    units = [u["atc"] for u in substances.load()]
    rep, new_idx, fresh, pan, g, rank, f1, fa, a, eligible = _setup(d, units, flag)
    var = {"layer 1": both_lists(g, rank(f1), rank(f1, eligible), fresh),
           VARIANT: both_lists(g, rank(fa), rank(fa, eligible), fresh)}
    rng = np.random.default_rng(SEED)
    draws = [both_lists(g, g.draw("random", rng), g.draw("random", rng, eligible), fresh) for _ in range(N_SIM)]
    rnd = summarise(draws)
    ok = g.last_week >= 0
    on_fresh = int(a[g.r_unit[fresh]].sum())
    keep = ("week_hits", "new_list_week_hits", "new_list_fresh_caught", "new_list_fresh_caught_last_list")
    out = {"weeks": len(g.weeks), "units": len(g.units), "units_flagged": int(a.sum()),
           "new_reports": len(new_idx), "fresh_reports": int(fresh.sum()), "fresh_with_flag": on_fresh,
           "fresh_with_last_list": int((ok & fresh).sum()),
           "variants": {k: {m: v[m] for m in keep} for k, v in var.items()},
           "random": {m: rnd[m] for m in keep}}
    f = int(fresh.sum())
    print(f"{len(g.units)} units x {len(g.weeks)} weeks; {out['units_flagged']} units carry `archived`; "
          f"{len(new_idx)} new reports, {f} new shortages, the flag on for {on_fresh} of them")
    print(f"{'':40s}{'layer 1':>9s}{VARIANT:>18s}{'random':>18s}")
    for label, k in [("new-only: new shortages, last list", "new_list_fresh_caught_last_list"),
                     ("new-only: new shortages, any list", "new_list_fresh_caught"),
                     ("new-only: week hits", "new_list_week_hits"), ("main: week hits", "week_hits")]:
        r = rnd[k]
        print(f"{label:40s}{var['layer 1'][k]:>9d}{var[VARIANT][k]:>18d}{r['mean']:>10.1f} ({r['p05']:.0f}-{r['p95']:.0f})")
    print("Description only: all 26 weeks were looked at before. The test is --prospective.")
    return out


def prospective(d: pd.DataFrame | None = None, flag: pd.Series | None = None, n_sim: int = N_SIM) -> dict:
    """1b: forecast dates after 8 Dec 2026 only (run with BWL_DATA=live)."""
    d = P.load_bwl() if d is None else d
    flag = load() if flag is None else flag
    units = [u["atc"] for u in substances.load()]
    last = d.validFrom.max()
    all_weeks = P.weeks(d)
    pros = all_weeks[all_weeks > FROZEN_ON]
    closed = pros[pros + pd.Timedelta(days=P.HORIZON) <= last]
    info = {"frozen_on": str(FROZEN_ON.date()), "last_snapshot": str(last.date()),
            "prospective_weeks": [str(t.date()) for t in pros], "closed_weeks": len(closed)}
    if len(closed) == 0:
        print(f"No closed prospective week after {FROZEN_ON.date()} (last BWL snapshot {last.date()}). Nothing to score.")
        return info
    rep, _, _, pan, g, rank, f1, fa, a, eligible = _setup(d, units, flag)
    lists = {"layer 1": (rank(f1), rank(f1, eligible)), VARIANT: (rank(fa), rank(fa, eligible))}
    pi = np.flatnonzero(pd.DatetimeIndex(g.weeks) > FROZEN_ON)
    new_idx = rep[rep.new & (rep.first_seen > pros[0])]
    fresh = ~P.open_before(d, new_idx).reindex(new_idx.index).to_numpy(bool) if len(new_idx) else np.zeros(0, bool)
    e = Grid(pan[pan.t > FROZEN_ON], new_idx.reset_index())
    e.label[~e.complete] = False
    var = {k: both_lists(e, m[pi], n[pi], fresh) for k, (m, n) in lists.items()}
    rng = np.random.default_rng(SEED)
    el = eligible[pi]
    draws = [both_lists(e, e.draw("random", rng), e.draw("random", rng, el), fresh) for _ in range(n_sim)]
    prim = "new_list_fresh_caught_last_list"
    rv = np.array([x[prim] for x in draws], float)
    p = float((1 + (rv >= var[VARIANT][prim]).sum()) / (1 + len(rv)))
    n_fresh = int(fresh.sum())
    res = {**info, "fresh_reports": n_fresh, "readable": n_fresh >= READ_AFTER_FRESH, "primary_p": p,
           "variants": {k: v[prim] for k, v in var.items()}, "random_mean": float(rv.mean())}
    print(json.dumps(res, indent=1))
    if not res["readable"]:
        print(f"NOT READABLE YET: {n_fresh} of the {READ_AFTER_FRESH} new shortages the pre-registration asks for.")
    else:
        print("PASS" if p < 0.05 else "FAIL", f"(p = {p:.3f}, pre-registered threshold 0.05)")
    return res


# ───────────────────────── 2. announced dates ─────────────────────────

def _pairs(rows: list[dict]) -> list[tuple[str, str]]:
    stands = sorted({(r["stand"], r["file"]) for r in rows if r["kind"] == "drugs"})
    by_stand: dict[str, str] = {}
    for s, f in stands:
        by_stand.setdefault(s, f)                     # one list per stand date
    keys = {f: ("gtin" if any(r["gtin"] for r in rows if r["file"] == f) else "pharmacode") for f in by_stand.values()}
    seq, out = sorted(by_stand.items()), []
    i = 0
    while i < len(seq) - 1:
        j = i + 1
        while j < len(seq) and (pd.Timestamp(seq[j][0]) - pd.Timestamp(seq[i][0])).days < MIN_GAP_DAYS:
            j += 1
        if j < len(seq) and keys[seq[i][1]] == keys[seq[j][1]]:
            out.append((seq[i][1], seq[j][1]))
        i = j
    return out


def cube_first_snapshot(path: Path) -> tuple[str, set[str]]:
    """(day, {gtin|start}) of the first daily snapshot of the frozen cube copy."""
    d = pd.read_csv(path, dtype=str)
    day = d.validFrom.min()
    first = d[d.validFrom == day]
    keys = set()
    for g, s in zip(first.gtin.fillna(""), first.start.fillna("")):
        for x in g.split(","):
            if x.strip():
                keys.add(f"gtin:{x.strip()}|{s[:10]}")
    return day[:10], keys


def slip(rows: list[dict] | None = None, cube: Path | None = None) -> dict:
    rows = read_rows() if rows is None else rows
    by_file: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        by_file[r["file"]].append(r)
    stand = {f: v[0]["stand"] for f, v in by_file.items()}
    comps: list[tuple[str, str, set[str]]] = [(a, stand[b], {r["key"] for r in by_file[b]}) for a, b in _pairs(rows)]
    cube = cube or frozen_dir() / "supply_disruptions.csv"
    if cube.exists():
        last = max((f for f in by_file if by_file[f][0]["kind"] == "drugs"), key=lambda f: stand[f])
        day, keys = cube_first_snapshot(cube)
        comps.append((last, day, keys))
    tally = {"before": [0, 0], "after": [0, 0], "withdrawal": [0, 0]}
    per_pair = []
    for a, b_day, b_keys in comps:
        pt = {"before": [0, 0], "after": [0, 0], "withdrawal": [0, 0]}
        for r in by_file[a]:
            if r["expected_kind"] == "withdrawal":
                grp = "withdrawal"
            elif r["expected"]:
                grp = "before" if r["expected"] < b_day else "after"
            else:
                continue
            still = r["key"] in b_keys
            for t in (tally, pt):
                t[grp][0] += still
                t[grp][1] += 1
        per_pair.append({"from": stand[a], "to": b_day, **{k: f"{v[0]}/{v[1]}" for k, v in pt.items()}})
    res = {"pairs": per_pair, "pooled": {k: {"still_listed": v[0], "reports": v[1],
                                             "share": round(v[0] / v[1], 2) if v[1] else None}
                                         for k, v in tally.items()}}
    print(json.dumps(res, indent=1))
    return res


if __name__ == "__main__":
    argv = sys.argv[1:]
    data = Path(argv[argv.index("--data") + 1]) if "--data" in argv else None   # e.g. the main checkout's data/
    if "--freeze" in argv:
        t = freeze(data)
        print(f"wrote {FROZEN.name}: {int(t.archived.sum())} of {len(t)} units flagged")
    elif "--describe" in argv:
        describe()
    elif "--prospective" in argv:
        prospective()
    elif "--slip" in argv:
        slip(read_rows(data), frozen_dir(data) / "supply_disruptions.csv")
    else:
        print(__doc__)
