"""Test cases and labels for the OpenTSLM eval (docs/course/opentslm-plan.md, section 4, task T1).

    python -m experiments.tslm.cases            # writes data/tslm/cases.jsonl and caption_cases.jsonl

A case is one weekly curve ending at week t: the last 16 and the last 64 weekly values, nothing after t.
Labels come from the numbers only:

    recent     surge_model.growth(): log of the last two weeks over the two before, with K=5 smoothing;
               rising >= log 1.25, falling <= -log 1.25, else flat
    window     least-squares slope of log(value + 5) over the 16-week window, times 15 (the fitted
               change from the first to the last week), same thresholds
    window64   the same over the 64-week window
    bag_trend  BAG's own trend label for that week (Swiss series where BAG publishes one), mapped
               stagnant -> flat; None otherwise
    low_counts the last two weeks hold fewer than 50

Every week of both windows must be known: a week that is missing or blank makes the case ineligible,
it is never read as zero. Finland: THL fixture via surge_model.parse_thl, national. Switzerland:
fetch_idd.load() (CH, 26 cantons, six Sentinella regions).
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

from experiments.tslm import fetch_idd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
import surge_model as sm  # noqa: E402

THL_FIXTURE = ROOT / "pipeline" / "fixtures" / "thl_weekly.csv"
OUT_DIR = ROOT / "data" / "tslm"
SEED = 20261206
THRESHOLD = sm.ALERT          # log 1.25, the same threshold for every direction label
LOW = sm.MIN_CASES            # 50
SHORT, LONG = 16, 64
CLASSES = ("rising", "flat", "falling")
N_DIRECTION = 300             # per country, balanced over CLASSES
# Switzerland is also balanced over low_counts (50 per recent x low_counts cell): most Swiss series are
# small cantons, and an unbalanced draw made 171 of 300 cases low-count, unlike national Finland.
BALANCE_LOW_COUNTS = {"FI": False, "CH": True}
CAPTION_STRATA = ("onset", "growth", "peak", "decline", "off_season", "noisy_small")
N_CAPTION = 5                 # per country and stratum -> 30 per country
BAG_TREND = {"rising": "rising", "stagnant": "flat", "falling": "falling"}
FI_UNIT = "lab-confirmed cases"

Series = dict[date, float | None]


def direction(x: float) -> str:
    return "rising" if x >= THRESHOLD else "falling" if x <= -THRESHOLD else "flat"


def window(series: Series, t: date, n: int) -> list[float | None]:
    """The n weekly values ending with week t, oldest first; None for a week that is missing or blank."""
    return [series.get(t - timedelta(weeks=n - 1 - i)) for i in range(n)]


def fitted_change(values: list[float]) -> float:
    """Least-squares slope of log(v + K) against the week index, times (n - 1)."""
    n = len(values)
    ys = [math.log(v + sm.K) for v in values]
    xm, ym = (n - 1) / 2, sum(ys) / n
    sxx = sum((i - xm) ** 2 for i in range(n))
    return sum((i - xm) * (y - ym) for i, y in enumerate(ys)) / sxx * (n - 1)


def caption_stratum(case: dict, t: date) -> str | None:
    """Which caption group a case belongs to, from its own windows only (first match wins)."""
    w16, w64 = case["w16"], case["w64"]
    if not sm.in_season(t):
        return "off_season" if len(set(w16)) >= 4 else None
    if case["low_counts"]:
        small = case["country"] == "FI" or case["region"] in fetch_idd.CANTONS
        return "noisy_small" if small and len(set(w16)) >= 4 else None
    top, last = max(w64), w16[-1]
    peak_at = max(range(SHORT), key=lambda i: w16[i])
    if 10 <= peak_at <= 13 and w16[peak_at] >= 0.8 * top and last < w16[peak_at]:
        return "peak"
    if case["recent"] == "rising":
        return "onset" if last < 0.3 * top else "growth"
    if case["recent"] == "falling" and peak_at <= 12:
        return "decline"
    return None


def make_case(country: str, region: str, pathogen: str, series: Series, t: date,
              trend: dict[date, str] | None = None, unit: str = "") -> dict | None:
    """One case ending at week t, or None when a week of either window is unknown."""
    w64 = window(series, t, LONG)
    if any(v is None for v in w64):
        return None
    w16 = w64[-SHORT:]
    g = sm.growth(series, t)
    bag = (trend or {}).get(t)
    return {
        "id": f"{country}-{region}-{pathogen}-{t:%G-W%V}",
        "country": country,
        "region": region,
        "pathogen": pathogen,
        "week_end": f"{t:%G-W%V}",
        "w16": [int(v) for v in w16],
        "w64": [int(v) for v in w64],
        "recent": direction(g),
        "window": direction(fitted_change(w16)),
        "window64": direction(fitted_change(w64)),
        "bag_trend": BAG_TREND.get(bag) if bag else None,
        "low_counts": w16[-1] + w16[-2] < LOW,
        "stratum": None,
        "growth": round(g, 4),
        "unit": unit,
        "season": f"{sm.season_of(t)}/{str(sm.season_of(t) + 1)[2:]}",
    }


def rounded(series: Series) -> Series:
    """Whole numbers, as every reader sees them (Sentinella consultations are extrapolated floats)."""
    return {d: None if v is None else float(round(v)) for d, v in series.items()}


def build(sources: list[tuple[str, str, dict[str, Series], dict[str, dict[date, str]], dict[str, str]]]) -> list[dict]:
    """Every case of every series, off-season weeks included; season 2020/21 left out."""
    out = []
    for country, region, data, trends, units in sources:
        for pathogen, raw in data.items():
            series = rounded(raw)
            for t in sorted(series):
                if sm.season_of(t) == sm.PANDEMIC_SEASON:
                    continue
                c = make_case(country, region, pathogen, series, t, trends.get(pathogen), units.get(pathogen, ""))
                if c:
                    out.append(c)
    return out


def sources(idd_dir: Path = fetch_idd.IDD_DIR, thl: Path = THL_FIXTURE) -> list:
    fi = sm.parse_thl(thl.read_text(encoding="utf-8"))
    out = [("FI", "FI", fi, {}, {p: FI_UNIT for p in fi})]
    ch, trend = fetch_idd.load(idd_dir), fetch_idd.load_trend(idd_dir)
    for region in sorted(ch):
        out.append(("CH", region, ch[region], trend.get(region, {}), fetch_idd.UNIT))
    return out


def sample(cases: list[dict], seed: int = SEED) -> tuple[list[dict], list[dict]]:
    """Direction sample (in-season, balanced over `recent`, in CH also over `low_counts`) and caption
    sample (per stratum), per country. Each country and sample has its own random stream, so changing
    the Swiss draw leaves the Finnish one as it is."""
    direction_out, caption_out = [], []
    for country in ("FI", "CH"):
        rng = random.Random(f"{seed}-{country}-direction")   # one stream per sample and country
        mine = sorted((c for c in cases if c["country"] == country), key=lambda c: c["id"])
        if not mine:
            continue
        for cls in CLASSES:
            pool = [c for c in mine if c["recent"] == cls and sm.in_season(_monday(c["week_end"]))]
            if not BALANCE_LOW_COUNTS.get(country):
                take = rng.sample(pool, min(N_DIRECTION // len(CLASSES), len(pool)))
                direction_out += [dict(c, stratum=cls) for c in take]
                continue
            n = N_DIRECTION // len(CLASSES) // 2
            for low in (False, True):
                cell = [c for c in pool if c["low_counts"] == low]
                if len(cell) < n:
                    raise ValueError(f"{country} {cls} low_counts={low}: {len(cell)} eligible cases, need {n}")
                stratum = f"{cls}/{'low' if low else 'not_low'}"
                direction_out += [dict(c, stratum=stratum) for c in rng.sample(cell, n)]
        rng = random.Random(f"{seed}-{country}-caption")
        by_stratum = collections.defaultdict(list)
        for c in mine:
            s = caption_stratum(c, _monday(c["week_end"]))
            if s:
                by_stratum[s].append(c)
        used = set()   # at most one caption case per series and season
        for s in CAPTION_STRATA:
            pool = by_stratum[s][:]
            rng.shuffle(pool)
            take = []
            for c in pool:
                key = (c["region"], c["pathogen"], c["season"])
                if key not in used and len(take) < N_CAPTION:
                    used.add(key)
                    take.append(c)
            caption_out += [dict(c, stratum=s) for c in take]
    # any prefix (e.g. the first 50 for the consistency runs) is a random subset
    random.Random(f"{seed}-order").shuffle(direction_out)
    random.Random(f"{seed}-order").shuffle(caption_out)
    return direction_out, caption_out


def _monday(week: str) -> date:
    return fetch_idd.week_monday(week)


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


def balance(rows: list[dict], key: str) -> str:
    lines = []
    for country in ("FI", "CH"):
        mine = [r for r in rows if r["country"] == country]
        counts = collections.Counter(r[key] for r in mine)
        parts = ", ".join(f"{k} {counts[k]}" for k in sorted(counts, key=str))
        lines.append(f"  {country} ({len(mine)}): {parts}")
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--seed", type=int, default=SEED)
    ap.add_argument("--out", type=Path, default=OUT_DIR)
    args = ap.parse_args()
    t0 = time.perf_counter()
    if fetch_idd.data_version() is None:
        fetch_idd.download()
    cases = build(sources())
    direction_cases, caption_cases = sample(cases, args.seed)
    write_jsonl(args.out / "cases.jsonl", direction_cases)
    write_jsonl(args.out / "caption_cases.jsonl", caption_cases)

    eligible = [c for c in cases if sm.in_season(_monday(c["week_end"]))]
    print(f"BAG data version {fetch_idd.data_version()}, THL fixture {THL_FIXTURE.name}, seed {args.seed}")
    print(f"eligible in-season cases: FI {sum(c['country'] == 'FI' for c in eligible)}, "
          f"CH {sum(c['country'] == 'CH' for c in eligible)}")
    print("pool, recent:\n" + balance(eligible, "recent"))
    print(f"{args.out / 'cases.jsonl'}: {len(direction_cases)} cases")
    for key in ("stratum", "recent", "window", "window64", "bag_trend", "pathogen", "low_counts"):
        print(f" {key}:\n" + balance(direction_cases, key))
    print(f"{args.out / 'caption_cases.jsonl'}: {len(caption_cases)} cases")
    print(" stratum:\n" + balance(caption_cases, "stratum"))
    print(f"run time {time.perf_counter() - t0:.1f} s")


if __name__ == "__main__":
    main()
