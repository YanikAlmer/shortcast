"""Does a batch recall come before a BWL shortage report? A count, with its limits.

Definitions (fixed in docs/DECISIONS.md before the overlap was looked at):

  recall date   the publication date on Swissmedic's notice; every recall level counts
  unit          one recalled product of a notifiable substance (a notice with two products is two units)
  match         product   = the BWL report's GTIN carries the recall's authorisation number (digits 5-9)
                substance = the report's ATC-5 is the product's ATC-5 in Swissmedic's register
                subgroup  = same ATC-4
  outcome       a new BWL report (first seen after the first snapshot, panel.reports) first seen in
                (recall date, recall date + W], W = 42 and 90 days
  evaluable     recall date >= first snapshot (12 Jun 2026) and recall date + W <= last snapshot
  comparison    the same outcome on each weekly date of panel.weeks whose window closes by the last
                snapshot, for every notifiable unit (products: every register product of one; subgroups:
                their ATC-4) that had no 2026 recall

Counts with Wilson 95 % intervals. No test: there are too few recalls.

Run after early_warning.recalls:  .venv/Scripts/python -m early_warning.recalls_analysis [--data <dir>]
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path

import pandas as pd

from early_warning import panel
from early_warning import recalls as R
from predict_ch.duration import load as load_bwl  # do not edit predict_ch; import only

WINDOWS = (42, 90)
LEVELS = ("product", "substance", "subgroup")


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return (math.nan, math.nan)
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (max(0.0, c - h), min(1.0, c + h))


def bwl_reports(d: pd.DataFrame) -> pd.DataFrame:
    """panel.reports plus the authorisation number from the GTIN (7680 + 5 digits + pack + check)."""
    rep = panel.reports(d)
    gt = d.groupby("rid").gtin.first().fillna("").astype(str)
    rep["auth"] = gt.reindex(rep.index).map(lambda g: g[4:9] if g.startswith("7680") and len(g) >= 12 else "")
    return rep


def _keys(level: str, auths: set[str], atcs: set[str]) -> tuple[str, set[str]]:
    if level == "product":
        return "auth", auths
    if level == "substance":
        return "atc", atcs
    return "atc4", {a[:5] for a in atcs}


def follow(rec: pd.DataFrame, rep: pd.DataFrame, first: pd.Timestamp, last: pd.Timestamp) -> pd.DataFrame:
    """Per recalled product of a notifiable substance: evaluable and followed, per window and level."""
    new = rep[rep.new].copy()
    new["atc4"] = new.atc.str[:5]
    rows = []
    for r in rec[rec.notifiable].itertuples():
        pub = pd.Timestamp(r.published)
        auths = {a for a in str(r.auth_no or "").split(";") if a}
        atcs = {a for a in str(r.atc or "").split(";") if a}
        out = {"recall_id": r.recall_id, "published": r.published, "product": getattr(r, "product", ""),
               "atc": r.atc, "level": r.level}
        for w in WINDOWS:
            out[f"evaluable_{w}"] = bool(pub >= first and pub + pd.Timedelta(days=w) <= last)
            win = new[(new.first_seen > pub) & (new.first_seen <= pub + pd.Timedelta(days=w))]
            for lv in LEVELS:
                col, keys = _keys(lv, auths, atcs)
                hit = win[win[col].isin(keys)]
                out[f"{lv}_{w}"] = not hit.empty
                if w == max(WINDOWS):
                    out[f"{lv}_reports"] = ";".join(f"{i}@{t.date()}" for i, t in hit.first_seen.items())
        rows.append(out)
    return pd.DataFrame(rows)


def base_rates(d: pd.DataFrame, rep: pd.DataFrame, rec: pd.DataFrame, units: set[str],
               reg: dict[str, set[str]]) -> dict:
    """Share of unit-weeks with a new report in (t, t + W], for units without a 2026 recall."""
    last = d.validFrom.max()
    new = rep[rep.new].copy()
    new["atc4"] = new.atc.str[:5]
    recalled_atc = {a for s in rec.atc.fillna("") for a in s.split(";") if a}
    recalled_auth = {a for s in rec.auth_no.fillna("").astype(str) for a in s.split(";") if a}
    pools = {
        "product": ("auth", {a for a, c in reg.items() if c & units} - recalled_auth),
        "substance": ("atc", units - recalled_atc),
        "subgroup": ("atc4", {u[:5] for u in units} - {a[:5] for a in recalled_atc}),
    }
    out = {}
    for w in WINDOWS:
        dates = [t for t in panel.weeks(d) if t + pd.Timedelta(days=w) <= last]
        for lv, (col, pool) in pools.items():
            k = 0
            for t in dates:
                win = new[(new.first_seen > t) & (new.first_seen <= t + pd.Timedelta(days=w))]
                k += len(set(win[col]) & pool)
            n = len(pool) * len(dates)
            out[f"{lv}_{w}"] = {"k": k, "n": n, "rate": k / n if n else math.nan, "ci95": wilson(k, n),
                                "units": len(pool), "weeks": len(dates)}
    return out


def table(f: pd.DataFrame, base: dict) -> tuple[str, dict]:
    lines = ["| Level | Window | Recalls followed by a new report | Share (95 % CI) | Units without a recall: share of unit-weeks (95 % CI) |",
             "|---|---|---|---|---|"]
    res = {}
    for lv in LEVELS:
        for w in WINDOWS:
            ev = f[f[f"evaluable_{w}"]]
            k, n = int(ev[f"{lv}_{w}"].sum()), len(ev)
            lo, hi = wilson(k, n)
            b = base[f"{lv}_{w}"]
            res[f"{lv}_{w}"] = {"k": k, "n": n, "ci95": (lo, hi), "base": b}
            share = f"{k / n:.0%} ({lo:.0%}–{hi:.0%})" if n else "–"
            lines.append(f"| {lv} | {w} days | {k} of {n} | {share} | "
                         f"{b['rate']:.1%} ({b['ci95'][0]:.1%}–{b['ci95'][1]:.1%}); {b['k']} of {b['n']} |")
    return "\n".join(lines), res


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data", type=Path, default=R.DATA, help="folder holding recalls.csv")
    a = ap.parse_args(argv)
    t0 = time.time()
    path = a.data / "recalls.csv"
    if not path.exists():
        raise SystemExit(f"{path} missing: run python -m early_warning.recalls first")
    rec = pd.read_csv(path, dtype={"auth_no": str, "atc": str}).fillna({"auth_no": "", "atc": ""})
    d = load_bwl()
    rep = bwl_reports(d)
    first, last = d.validFrom.min(), d.validFrom.max()
    units = R.notifiable_units()
    reg = R.register_atc()
    f = follow(rec, rep, first, last)
    base = base_rates(d, rep, rec[rec.notifiable], units, reg)
    md, res = table(f, base)

    notices = rec.drop_duplicates("recall_id")
    print(f"BWL snapshots {first.date()} to {last.date()}; {int(rep.new.sum())} new reports")
    print(f"Recalls: {len(notices)} notices, {len(rec)} products; {len(f)} products of a notifiable substance "
          f"({f.recall_id.nunique()} notices); evaluable at 42 days: {int(f.evaluable_42.sum())}, "
          f"at 90 days: {int(f.evaluable_90.sum())}\n")
    print(md)
    print("\nEvery recalled product of a notifiable substance:")
    cols = ["published", "atc", "level", "evaluable_42", "evaluable_90", "product_90", "substance_90",
            "subgroup_90", "substance_reports", "subgroup_reports", "product"]
    with pd.option_context("display.width", 250, "display.max_colwidth", 60):
        print(f[cols].to_string(index=False))
    out = {"bwl_first": str(first.date()), "bwl_last": str(last.date()), "results": res,
           "recalls": f.to_dict(orient="records")}
    (a.data / "recalls_analysis.json").write_text(json.dumps(out, indent=2, default=str), encoding="utf-8")
    print(f"\nWrote {a.data / 'recalls_analysis.json'} ({time.time() - t0:.1f} s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
