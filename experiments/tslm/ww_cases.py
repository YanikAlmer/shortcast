"""Wastewater cases: treatment plant x virus x week, with 128 daily wastewater points and 16 weekly case counts.

    python -m experiments.tslm.ww_cases     # data/tslm/ww/{cases,trend_cases,test_all,train_cases}.jsonl

A case ends on day t_end, the Sunday of ISO week t. Everything in its inputs and features is dated on
or before t_end (tested in test_ww.py). Two labels:

    ww_trend_now  BAG's own `trend` for the plant and virus on day t_end, merged: rising + sharply_rising
                  -> rising, falling + sharply_falling -> falling, stagnant -> flat. A reading test: its
                  truth is a rule BAG computes from the recent samples, not a future outcome.
    cases_2w      surge_model.target(series, t, 2) = log((cases t+1..t+2 + 5) / (cases t-1..t + 5)) on the
                  canton's weekly lab-confirmed cases, rising >= log 1.25, falling <= -log 1.25, else flat:
                  the thresholds of the `recent` label in cases.py. Comes from the future.

Flu A and flu B map to the canton's flu cases (INFLUENZA_oblig, all types), SARS-CoV-2 to the canton's
COVID cases. RSV has no canton series: its cases come from the national Sentinella RSV detections
(region CH), so an RSV case pairs one plant with the national curve. Liechtenstein has no case series in
fetch_idd and is left out.

Wastewater input. `ww128` is, for each of the 128 days ending t_end, the mean of the samples dated in the
7 days ending that day (a trailing mean: BAG's own valueMean7d is centred and looks three days ahead).
A day whose 7 days hold no sample carries the last mean forward. Unit: billion gene copies per day per
100,000 inhabitants, one decimal. Samples below the limit of quantification keep the value BAG reports
(often 0); `loq_share` says how many of the window's samples were below it. `ww128_samples` holds the raw
sample values with null on days without one. A lab-method change inside the window is flagged
(`method_change`), not corrected; cases with a change in the last 35 days (the span of the features)
are flagged `method_change_recent` and left out of the baselines and the test sample.

Split, fixed before any result: train = label window ends on or before 30 Jun 2025 (t_end + 14 days <=
SPLIT); test = t_end after 30 Jun 2025. Cases in between are dropped.
"""
from __future__ import annotations

import argparse
import collections
import json
import math
import random
import sys
import time
from datetime import date, timedelta
from pathlib import Path

from experiments.tslm import fetch_idd, fetch_ww
from experiments.tslm.cases import THRESHOLD, direction, write_jsonl

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
import surge_model as sm  # noqa: E402

OUT_DIR = ROOT / "data" / "tslm" / "ww"
SEED = 20261206
SPLIT = date(2025, 6, 30)
DAYS = 128
WEEKS = 16
SCALE = 1e9                  # values are shown in billions of gene copies
EPS = 1e9                    # log(mean + EPS): one billion, so a run of zeros below LOQ stays finite
MIN_SAMPLES = 40             # in the 128-day window (four samples a week give about 73)
FEATURE_SPAN = 35            # days: the 28-day change of a 7-day mean reaches back 34 days
LOW = sm.MIN_CASES
CLASSES = ("rising", "flat", "falling")
PER_CELL = 50                # test sample: per virus x cases_2w class -> 4 x 3 x 50 = 600
PER_TREND = 100              # trend sample: per ww_trend_now class -> 300 (the test split has ~100 falling)
BAG_TREND = {"rising": "rising", "sharply_rising": "rising", "stagnant": "flat",
             "falling": "falling", "sharply_falling": "falling"}
TREND_NUM = {"sharply_falling": -2, "falling": -1, "stagnant": 0, "rising": 1, "sharply_rising": 2}
CASES_FOR = {"influenza_a": "flu", "influenza_b": "flu", "sars-cov-2": "covid", "respiratory_syncytial_virus": "rsv"}
WW_UNIT = "billion gene copies per day per 100,000 inhabitants (mean of the samples in the trailing 7 days)"
CASES_UNIT = {"flu": "lab-confirmed flu cases in the canton", "covid": "lab-confirmed COVID cases in the canton",
              "rsv": "RSV detections in Swiss Sentinella samples (national)"}

Series = dict[date, float | None]


# ---------- wastewater, all from samples dated on or before the day asked for ----------

def mean7(values: dict[date, float], d: date) -> float | None:
    """Mean of the samples dated d-6 .. d; None when there is none."""
    xs = [values[d - timedelta(days=k)] for k in range(7) if d - timedelta(days=k) in values]
    return sum(xs) / len(xs) if xs else None


def lmean7(values: dict[date, float], d: date) -> float | None:
    m = mean7(values, d)
    return None if m is None else math.log(m + EPS)


def ww_window(values: dict[date, float], t_end: date, days: int = DAYS) -> list[float] | None:
    """The trailing 7-day mean for each of `days` days ending t_end, carried forward over gaps.
    None when the first day has no mean even after looking back 14 more days."""
    start = t_end - timedelta(days=days - 1)
    last = None
    for k in range(14, 0, -1):
        m = mean7(values, start - timedelta(days=k))
        if m is not None:
            last = m
    out = []
    for i in range(days):
        m = mean7(values, start + timedelta(days=i))
        last = m if m is not None else last
        if last is None:
            return None
        out.append(last)
    return out


def ww_features(p: fetch_ww.Plant, t_end: date) -> dict | None:
    """Wastewater features on day t_end. None when a mean they need is missing."""
    now = lmean7(p.value, t_end)
    back = {k: lmean7(p.value, t_end - timedelta(days=k)) for k in (7, 14, 28)}
    tr = p.trend.get(t_end)
    if now is None or any(v is None for v in back.values()) or tr not in TREND_NUM:
        return None
    year = [lmean7(p.value, t_end - timedelta(days=k)) for k in range(0, 365, 7)]
    year = sorted(v for v in year if v is not None)
    return {"ww_d7": now - back[7], "ww_d14": now - back[14], "ww_d28": now - back[28],
            "ww_level": now - year[len(year) // 2], "ww_trend_num": TREND_NUM[tr]}


def method_change(p: fetch_ww.Plant, t_end: date, days: int) -> date | None:
    """The latest lab-method start in the `days` days ending t_end."""
    inside = [d for d in p.method_starts if t_end - timedelta(days=days - 1) < d <= t_end]
    return max(inside) if inside else None


# ---------- cases ----------

def case_features(series: Series, t: date) -> dict | None:
    g, g_prev, now = sm.growth(series, t), sm.growth(series, t - timedelta(weeks=1)), sm._two(series, t)
    if g is None or g_prev is None or now is None:
        return None
    return {"g": g, "g_prev": g_prev, "s": sm.seasonal(series, t, horizon=2)[0], "log_now": math.log(now + sm.K)}


def split_of(t_end: date) -> str | None:
    if t_end + timedelta(days=14) <= SPLIT:
        return "train"
    if t_end > SPLIT:
        return "test"
    return None


def make_case(p: fetch_ww.Plant, series: Series, cases_region: str, t: date) -> dict | None:
    """One case for ISO week t (keyed on its Monday), or None when it is not eligible."""
    t_end = t + timedelta(days=6)
    split = split_of(t_end)
    if split is None:
        return None
    w16 = [series.get(t - timedelta(weeks=WEEKS - 1 - i)) for i in range(WEEKS)]
    y = sm.target(series, t, 2)
    cf = case_features(series, t)
    if any(v is None for v in w16) or y is None or cf is None:
        return None
    start = t_end - timedelta(days=DAYS - 1)
    days = [start + timedelta(days=i) for i in range(DAYS)]
    n_samples = sum(d in p.value for d in days)
    if n_samples < MIN_SAMPLES or not any(t_end - timedelta(days=k) in p.value for k in range(7)):
        return None
    ww = ww_window(p.value, t_end)
    wf = ww_features(p, t_end)
    if ww is None or wf is None:
        return None
    lag = {f"{k}_lag7": v for k, v in (ww_features(p, t_end - timedelta(days=7)) or {}).items()}
    mc = method_change(p, t_end, DAYS)
    short = fetch_ww.SHORT[p.virus]
    pathogen = CASES_FOR[p.virus]
    w16i = [int(v) for v in w16]
    return {
        "id": f"CH-{p.plant}-{short}-{t:%G-W%V}",
        "country": "CH",
        "region": p.region,
        "plant": p.plant,
        "virus": short,
        "pathogen": pathogen,
        "cases_region": cases_region,
        "week_end": f"{t:%G-W%V}",
        "day_end": t_end.isoformat(),
        "split": split,
        "in_season": sm.in_season(t),
        "season": f"{sm.season_of(t)}/{str(sm.season_of(t) + 1)[2:]}",
        "ww128": [round(v / SCALE, 1) for v in ww],
        "ww128_samples": [round(p.value[d] / SCALE, 1) if d in p.value else None for d in days],
        "ww_unit": WW_UNIT,
        "n_samples": n_samples,
        "loq_share": round(sum(p.below_loq.get(d, False) for d in days) / n_samples, 3),
        "method_change": mc.isoformat() if mc else None,
        "method_change_recent": method_change(p, t_end, FEATURE_SPAN) is not None,
        "w16": w16i,
        "cases_unit": CASES_UNIT[pathogen],
        "low_counts": w16i[-1] + w16i[-2] < LOW,
        "ww_trend_now": BAG_TREND[p.trend[t_end]],
        "bag_trend_raw": p.trend[t_end],
        "cases_2w": direction(y),
        "cases_2w_log_ratio": round(y, 4),
        "feat": {k: round(v, 5) for k, v in {**cf, **wf, **lag}.items()},
        "stratum": None,
    }


def build(plants: dict[tuple[str, str], fetch_ww.Plant], idd: dict[str, dict[str, Series]]) -> list[dict]:
    """Every eligible case of every plant and virus that has a case series."""
    out = []
    for (_, virus), p in sorted(plants.items()):
        if p.region not in fetch_idd.CANTONS:      # Liechtenstein: no case series of its own
            continue
        pathogen = CASES_FOR[virus]
        region = "CH" if pathogen == "rsv" else p.region
        series = idd.get(region, {}).get(pathogen)
        if not series or not p.value:
            continue
        series = {d: None if v is None else float(round(v)) for d, v in series.items()}
        first = min(p.value) - timedelta(days=min(p.value).weekday())
        last = max(max(p.value), max(series))
        t = first
        while t <= last:
            c = make_case(p, series, region, t)
            if c:
                out.append(c)
            t += timedelta(weeks=1)
    return out


def usable(c: dict) -> bool:
    """In the baselines and the test sample: in season and no method change in the feature span."""
    return c["in_season"] and not c["method_change_recent"]


def sample(cases: list[dict], seed: int = SEED, per_cell: int = PER_CELL) -> list[dict]:
    """Test sample: usable test cases, per_cell per virus x cases_2w class, shuffled with the seed."""
    rng = random.Random(f"{seed}-ww-test")
    pool = sorted((c for c in cases if c["split"] == "test" and usable(c)), key=lambda c: c["id"])
    out = []
    for virus in fetch_ww.SHORT.values():
        for cls in CLASSES:
            cell = [c for c in pool if c["virus"] == virus and c["cases_2w"] == cls]
            if len(cell) < per_cell:
                raise ValueError(f"{virus} {cls}: {len(cell)} usable test cases, need {per_cell}")
            out += [dict(c, stratum=f"{virus}/{cls}") for c in rng.sample(cell, per_cell)]
    random.Random(f"{seed}-ww-order").shuffle(out)
    return out


def sample_trend(cases: list[dict], seed: int = SEED, per_class: int = PER_TREND) -> list[dict]:
    """Second test sample for the reading label: usable test cases, per_class per ww_trend_now class.
    BAG calls most days stagnant, so the main sample has few rising and falling days."""
    rng = random.Random(f"{seed}-ww-trend")
    pool = sorted((c for c in cases if c["split"] == "test" and usable(c)), key=lambda c: c["id"])
    out = []
    for cls in CLASSES:
        cell = [c for c in pool if c["ww_trend_now"] == cls]
        if len(cell) < per_class:
            raise ValueError(f"ww_trend_now {cls}: {len(cell)} usable test cases, need {per_class}")
        out += [dict(c, stratum=f"trend/{cls}") for c in rng.sample(cell, per_class)]
    random.Random(f"{seed}-ww-trend-order").shuffle(out)
    return out


def balance(rows: list[dict], key: str, by: str = "virus") -> str:
    lines = []
    for g in sorted({r[by] for r in rows}):
        counts = collections.Counter(r[key] for r in rows if r[by] == g)
        lines.append(f"  {g:6s} " + ", ".join(f"{k} {counts[k]}" for k in sorted(counts, key=str)))
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--seed", type=int, default=SEED)
    ap.add_argument("--out", type=Path, default=OUT_DIR)
    args = ap.parse_args()
    t0 = time.perf_counter()
    if fetch_idd.data_version() is None:
        fetch_idd.download()
    version = fetch_ww.download()
    if version != fetch_idd.data_version():
        sys.exit(f"wastewater version {version} != case exports {fetch_idd.data_version()}: refetch one of them")
    cases = build(fetch_ww.load(), fetch_idd.load())
    test_sample = sample(cases, args.seed)
    trend_sample = sample_trend(cases, args.seed)
    write_jsonl(args.out / "cases.jsonl", test_sample)
    write_jsonl(args.out / "trend_cases.jsonl", trend_sample)
    write_jsonl(args.out / "test_all.jsonl", [c for c in cases if c["split"] == "test"])
    write_jsonl(args.out / "train_cases.jsonl", [c for c in cases if c["split"] == "train"])
    print(f"BAG data version {version}, split {SPLIT}, seed {args.seed}")
    for split in ("train", "test"):
        mine = [c for c in cases if c["split"] == split]
        use = [c for c in mine if usable(c)]
        print(f"{split}: {len(mine)} cases, {len(use)} usable (in season, no recent method change), "
              f"weeks {min(c['week_end'] for c in mine)} .. {max(c['week_end'] for c in mine)}")
        print(" cases_2w (usable):\n" + balance(use, "cases_2w"))
        print(" ww_trend_now (usable):\n" + balance(use, "ww_trend_now"))
    print(f"{args.out / 'cases.jsonl'}: {len(test_sample)} cases")
    for key in ("cases_2w", "ww_trend_now", "low_counts", "region"):
        print(f" {key}:\n" + balance(test_sample, key))
    print(f"{args.out / 'trend_cases.jsonl'}: {len(trend_sample)} cases")
    for key in ("ww_trend_now", "cases_2w"):
        print(f" {key}:\n" + balance(trend_sample, key))
    print(f"run time {time.perf_counter() - t0:.1f} s")


if __name__ == "__main__":
    main()
