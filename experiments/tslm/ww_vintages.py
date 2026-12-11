"""Reporting delay and revisions: archived BAG releases against today's release.

    python -m experiments.tslm.fetch_ww --vintages 20251015 20251203 20260114 20260304 20261021 20261125
    python -m experiments.tslm.ww_vintages      # prints the table, writes data/tslm/ww/vintages.json

The cases are built from today's release (20261202), which is today's version of history. For each
archived release (published on the Wednesday of its version date) this measures, against today's:

    ww_delay_days     release day minus the last day with a wastewater sample, per plant and virus
    cases_last_week   how many days after the end of the newest case week the release came out
    ww_same           share of the samples of the last 28 days in the release whose value is unchanged
                      today (within 1%), and how many samples for those days arrived only later
    trend_same        share of BAG's trend labels of the last 28 days that are unchanged today
    cases_ratio       today's count / the release's count for each of the last four case weeks,
                      summed over the 26 cantons (flu, COVID) or national (RSV)
"""
from __future__ import annotations

import json
import math
import statistics
import time
from datetime import date, timedelta
from pathlib import Path

from experiments.tslm import fetch_idd, fetch_ww

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data" / "tslm" / "ww" / "vintages.json"


def _release_day(version: str) -> date:
    return date(int(version[:4]), int(version[4:6]), int(version[6:8]))


def compare(version: str, vdir: Path, now_plants: dict, now_idd: dict) -> dict:
    rel = _release_day(version)
    then_plants = fetch_ww.parse((vdir / fetch_ww.FILE).read_text(encoding="utf-8"))
    delays, same, total, late, tr_same, tr_total = [], 0, 0, 0, 0, 0
    for key, then in then_plants.items():
        now = now_plants.get(key)
        if now is None or not then.value or then.region not in fetch_idd.CANTONS:
            continue
        last = max(then.value)
        delays.append((rel - last).days)
        for k in range(28):
            d = rel - timedelta(days=k)
            if d in then.value:
                total += 1
                a, b = then.value[d], now.value.get(d)
                same += b is not None and abs(a - b) <= 0.01 * max(abs(a), abs(b), 1.0)
            elif d <= last and d in now.value:
                late += 1
            if d in then.trend and d in now.trend:
                tr_total += 1
                tr_same += then.trend[d] == now.trend[d]
    then_idd = {}
    for name in ("INFLUENZA_oblig", "COVID19_oblig", "RESPVIRUSES_sentinella"):
        for region, by_p in fetch_idd.parse_export(name, (vdir / f"{name}.csv").read_text(encoding="utf-8")).items():
            then_idd.setdefault(region, {}).update(by_p)
    ratios = {}
    last_weeks = {}
    for pathogen, regions in (("flu", fetch_idd.CANTONS), ("covid", fetch_idd.CANTONS), ("rsv", ("CH",))):
        weeks = [d for r in regions for d, v in then_idd.get(r, {}).get(pathogen, {}).items() if v is not None]
        if not weeks:
            continue
        lw = max(weeks)
        last_weeks[pathogen] = {"week": f"{lw:%G-W%V}", "days_after_week_end": (rel - (lw + timedelta(days=6))).days}
        for k in range(4):
            w = lw - timedelta(weeks=k)
            a = sum(then_idd.get(r, {}).get(pathogen, {}).get(w) or 0 for r in regions)
            b = sum(now_idd.get(r, {}).get(pathogen, {}).get(w) or 0 for r in regions)
            if a:
                ratios.setdefault(pathogen, []).append(round(b / a, 3))
    return {"version": version, "release_day": rel.isoformat(),
            "ww_delay_days": {"min": min(delays), "median": statistics.median(delays), "max": max(delays)},
            "ww_same": round(same / total, 4) if total else None, "ww_samples_28d": total, "ww_late_samples": late,
            "trend_same": round(tr_same / tr_total, 4) if tr_total else None, "trend_labels_28d": tr_total,
            "cases_last_week": last_weeks,
            "cases_ratio_last4": ratios}   # newest week first


def main() -> None:
    t0 = time.perf_counter()
    now_plants, now_idd = fetch_ww.load(), fetch_idd.load()
    rows = [compare(v.name, v, now_plants, now_idd)
            for v in sorted(fetch_ww.VINTAGE_DIR.iterdir()) if (v / fetch_ww.FILE).exists()]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(rows, indent=1), encoding="utf-8")
    print("| Release | WW delay, days (min / median / max) | WW samples of last 28 days unchanged | late samples "
          "| BAG trend of last 28 days unchanged | newest case week ends, days before release (flu/covid/rsv) "
          "| today / then, last 4 case weeks, newest first (flu; covid; rsv) |")
    print("|---|---|---|---|---|---|---|")
    for r in rows:
        dl, lw, cr = r["ww_delay_days"], r["cases_last_week"], r["cases_ratio_last4"]
        print(f"| {r['version']} | {dl['min']} / {dl['median']} / {dl['max']} | {r['ww_same']:.0%} of {r['ww_samples_28d']} "
              f"| {r['ww_late_samples']} | {r['trend_same']:.0%} of {r['trend_labels_28d']} "
              f"| {'/'.join(str(lw[p]['days_after_week_end']) for p in ('flu', 'covid', 'rsv') if p in lw)} "
              f"| {'; '.join(', '.join(map(str, cr[p])) for p in ('flu', 'covid', 'rsv') if p in cr)} |")
    print(f"\n{OUT}  ({time.perf_counter() - t0:.1f} s)")


if __name__ == "__main__":
    main()
