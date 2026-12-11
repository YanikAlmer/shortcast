"""Substance x week panel from BWL's daily snapshots (layer 1 of the early-warning plan).

Unit: one notifiable substance (early_warning/notifiable_substances.csv, ATC level 5) on one weekly
forecast date t (every 7th day from the first snapshot, 12 Jun 2026).

Question: does a new BWL report for this substance appear in (t, t + 42 days]?

  - A report "appears" on the first daily snapshot that holds it (`first_seen`). Reports already
    in the first snapshot have no known appearance date; they are never labels, only history.
  - Every feature on date t is computed from snapshots with validFrom <= t and nothing else
    (`as_of`). A report first seen on day t is history at t, not a label.

Layer-1 features (all for the same substance, from other packs' reports):

  sib_open      a report for the substance is open in the latest snapshot on or before t
  sib_recent    a report for the substance was in any snapshot of the last 90 days, none open now
  sub_open      another substance of the same chemical subgroup (ATC level 4) has an open report
  withdrawal    a report of the substance in the last 90 days carries a withdrawal remark
  future_start  an open report of the substance has a start date after t (announced, not yet short)
  n_sib_90      number of distinct reports for the substance in the last 90 days
  days_since    days since the substance last had a report first seen (999 if none in 90 days)

`sib_90` (= sib_open or sib_recent) is the section 2 signal: on the 72 new reports it fires for 36.

Layer-2 flags (Gate A), from E2's structure table (data/ch/early_warning/structure.csv), one value per
substance for every week. The cut-offs were fixed before any hit was looked at (docs/DECISIONS.md):

  single_holder  n_holders_independent == 1
  injectable     share_injectable >= 0.5
  no_generic     orig_gen is no_generic_listed or original_only (on the SL, no generic listed)
  cheap          min_fap_chf in the lowest quarter of the notifiable units with an SL price

A unit without a structure row, or without the value, gets no flag.

Run directly to print the section 2 self-check: .venv/Scripts/python -m early_warning.panel
"""
from __future__ import annotations

import re
from pathlib import Path

import numpy as np
import pandas as pd

from early_warning import abroad, substances
from predict_ch.duration import load as load_bwl  # do not edit predict_ch; import only

HORIZON = 42
LOOKBACK = 90
WITHDRAWN = re.compile(r"marktr.ckzug|vertriebseinstellung|retir. du march|arr.t de la distribution", re.I)
FLAGS = ["sib_open", "sib_recent", "sub_open", "withdrawal", "future_start"]
FLAGS_L2 = ["single_holder", "injectable", "no_generic", "cheap"]
FLAGS_ABROAD = abroad.FLAGS_ABROAD
STRUCTURE = Path(__file__).resolve().parent.parent / "data" / "ch" / "early_warning" / "structure.csv"


def atc4(code: str) -> str:
    return code[:5]


def reports(d: pd.DataFrame) -> pd.DataFrame:
    """One row per report: ATC code and the day it first appeared (NaT if in the first snapshot)."""
    first = d.validFrom.min()
    r = d.groupby("rid").agg(atc=("atc", "first"), first_seen=("validFrom", "min"), pub=("pub", "first"))
    r["new"] = r.first_seen > first
    return r


def as_of(d: pd.DataFrame, t: pd.Timestamp) -> pd.DataFrame:
    """Only what was on the list by day t."""
    return d[d.validFrom <= t]


def features_at(seen: pd.DataFrame, t: pd.Timestamp, units: list[str]) -> pd.DataFrame:
    """Layer-1 features per substance on day t. `seen` must already be as_of(d, t)."""
    assert seen.validFrom.max() <= t, "a row from after t reached the features"
    f = pd.DataFrame(index=pd.Index(units, name="atc"))
    for c in FLAGS:
        f[c] = False
    f["n_sib_90"] = 0
    f["days_since"] = 999
    if seen.empty:
        return f
    win = seen[seen.validFrom > t - pd.Timedelta(days=LOOKBACK)]
    latest = seen[seen.validFrom == seen.validFrom.max()]
    open_now = latest[latest.status == "open"]

    open_atc = set(open_now.atc)
    recent_atc = set(win.atc)
    f["sib_open"] = f.index.isin(open_atc)
    f["sib_recent"] = f.index.isin(recent_atc) & ~f["sib_open"]
    open4 = open_now.groupby(open_now.atc.str[:5]).atc.agg(set)
    f["sub_open"] = [bool(open4.get(atc4(a), set()) - {a}) for a in f.index]
    wd = win[win.remark.fillna("").str.contains(WITHDRAWN)]
    f["withdrawal"] = f.index.isin(set(wd.atc))
    fut = open_now[open_now.start > t]
    f["future_start"] = f.index.isin(set(fut.atc))
    n = win.groupby("atc").rid.nunique()
    f["n_sib_90"] = n.reindex(f.index).fillna(0).astype(int)
    fs = seen.groupby("rid").agg(atc=("atc", "first"), fs=("validFrom", "min"))
    last = fs.groupby("atc").fs.max()
    ds = (t - last).dt.days.reindex(f.index)
    f["days_since"] = ds.where(ds < LOOKBACK).fillna(999).astype(int)
    return f


def structure_flags(units: list[str], structure: pd.DataFrame | None = None) -> pd.DataFrame:
    """Layer-2 flags per unit (index atc, columns FLAGS_L2), with the cut-offs of the module docstring."""
    if structure is None:
        if not STRUCTURE.exists():
            raise SystemExit(f"{STRUCTURE} missing: run python -m early_warning.structure first")
        structure = pd.read_csv(STRUCTURE)
    s = structure.set_index("atc").reindex(units)
    f = pd.DataFrame(index=pd.Index(units, name="atc"))
    f["single_holder"] = s["n_holders_independent"].eq(1)
    f["injectable"] = s["share_injectable"].ge(0.5)
    f["no_generic"] = s["orig_gen"].isin(["no_generic_listed", "original_only"])
    price = s["min_fap_chf"].where(s["min_fap_chf"] > 0)
    f["cheap"] = price.le(price.quantile(0.25)) if price.notna().any() else False
    return f.fillna(False).astype(bool)


def weeks(d: pd.DataFrame) -> pd.DatetimeIndex:
    """Weekly forecast dates from the first snapshot up to the day before the last one."""
    return pd.date_range(d.validFrom.min(), d.validFrom.max() - pd.Timedelta(days=1), freq="7D")


def build(d: pd.DataFrame | None = None, units: list[str] | None = None,
          structure: pd.DataFrame | bool | None = None,
          abroad_chains: pd.DataFrame | bool | None = None) -> pd.DataFrame:
    """The full panel: one row per (t, substance) with features and the label.

    label        a new report for the substance is first seen in (t, t + 42]
    next_seen    first_seen of the earliest such report (for lead days)
    complete     t + 42 is on or before the last snapshot (label fully observed)

    `structure`: a structure table, True to read data/ch/early_warning/structure.csv, or None/False
    for layer 1 only (the layer-2 columns are then all False).
    `abroad_chains`: German report chains (early_warning.abroad.load()), True to load them, or
    None/False (the abroad columns are then all False). Only chains first noticed by t are used.
    """
    d = load_bwl() if d is None else d
    units = [u["atc"] for u in substances.load()] if units is None else units
    rep = reports(d)
    new = rep[rep.new]
    last = d.validFrom.max()
    if structure is None or structure is False:
        l2 = pd.DataFrame(False, index=pd.Index(units, name="atc"), columns=FLAGS_L2)
    else:
        l2 = structure_flags(units, None if structure is True else structure)
    if abroad_chains is True:
        abroad_chains = abroad.load()
    out = []
    for t in weeks(d):
        f = features_at(as_of(d, t), t, units)
        win = new[(new.first_seen > t) & (new.first_seen <= t + pd.Timedelta(days=HORIZON))]
        nxt = win.groupby("atc").first_seen.min()
        f = f.join(l2)
        if abroad_chains is None or abroad_chains is False:
            for c in abroad.FLAGS_ABROAD:
                f[c] = False
        else:
            f = f.join(abroad.flags_at(abroad_chains, t, units))
        f["label"] = f.index.isin(set(win.atc))
        f["next_seen"] = nxt.reindex(f.index)
        f["t"] = t
        f["complete"] = t + pd.Timedelta(days=HORIZON) <= last
        out.append(f.reset_index())
    return pd.DataFrame(out and pd.concat(out, ignore_index=True))


def open_before(d: pd.DataFrame, new: pd.DataFrame) -> pd.Series:
    """Per new report: did its substance have an open report in the last snapshot before it appeared?"""
    days = np.sort(d.validFrom.unique())
    out = {}
    for rid, r in new.iterrows():
        prev = days[days < np.datetime64(r.first_seen)]
        if len(prev) == 0:
            out[rid] = False
            continue
        snap = d[(d.validFrom == prev[-1]) & (d.status == "open")]
        out[rid] = bool((snap.atc == r.atc).any())
    return pd.Series(out, name="open_before")


def section2_check(d: pd.DataFrame | None = None) -> dict:
    """Recompute the section 2 numbers from the raw snapshots."""
    d = load_bwl() if d is None else d
    rep = reports(d)
    new = rep[rep.new]
    sib = sub = 0
    for rid, r in new.iterrows():
        prev = d[(d.rid != rid) & (d.validFrom < r.first_seen)
                 & (d.validFrom >= r.first_seen - pd.Timedelta(days=LOOKBACK))]
        sib += bool((prev.atc == r.atc).any())
        sub += bool((prev.atc.str[:5] == r.atc[:5]).any())
    open_per_day = d[d.status == "open"].groupby("validFrom").atc.nunique()
    return {"reports": len(rep), "new": len(new), "new_substances": new.atc.nunique(),
            "sibling_90d": sib, "subgroup_90d": sub, "open_substances_per_day": float(open_per_day.median())}


if __name__ == "__main__":
    c = section2_check()
    print(c)
    expected = {"reports": 179, "new": 72, "new_substances": 49, "sibling_90d": 36, "subgroup_90d": 55}
    bad = {k: (c[k], v) for k, v in expected.items() if c[k] != v}
    print("section 2 check:", "OK" if not bad else f"DIFFERS {bad}")
