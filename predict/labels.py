"""Turn stored-vs-live snapshot pairs into slip labels.

For every package that was short in the stored copy (end date E0, captured t0)
we look at the live page (captured t1):

  slipped   still listed, end date moved later by more than SLIP_TOLERANCE_DAYS
  held      still listed, end date within the tolerance
  earlier   still listed, end date moved earlier
  resolved  no longer listed as short
  recurred  listed again, but with a new notice that started after the old end
            date: the first shortage ended on time (not a slip)

"resolved" is counted as not slipped. A shortage that slipped and then ended
before t1 looks the same, so the measured slip rate is a lower bound.

Usage:  python -m predict.labels      (writes data/labels.jsonl, prints a summary)
"""
from __future__ import annotations

import json
import os
import re
import sys
from datetime import date

from .collect import DATA, SNAPSHOTS
from .pf_parse import norm, parse_page

LABELS = os.path.join(DATA, "labels.jsonl")
SLIP_TOLERANCE_DAYS = 14  # Fimea only lists shortages of 2+ weeks; smaller moves are noise
MIN_GAP_DAYS = 30  # pairs captured closer together than this carry little signal
# The May 2026 crawl renders package lines compactly ("50 mg100 fol08.12.2025");
# later crawls put spaces in ("50 mg 100 fol 08.12.2025"). Fetch with max_age_hours -1
# returns Keenable's *newest* stored copy, which can be newer than the search hit's
# acquired_at, so a spaced stored copy means its real capture date is unknown: skip it.
RECENT_FORMAT = re.compile(r"[a-z)] \d{2}\.\d{2}\.\d{4}")


def _d(s: str) -> date:
    return date.fromisoformat(s[:10])


def label_pair(rec: dict) -> list[dict]:
    t0 = _d(rec["stored"]["acquired_at"])
    t1 = _d(rec["live"]["fetched_at"])
    if (t1 - t0).days < MIN_GAP_DAYS:
        return []
    before = parse_page(rec["stored"]["content"])
    if any(RECENT_FORMAT.search(ln.quote) for ln in before["lines"]):
        return []
    after = parse_page(rec["live"]["content"])
    now_short = {ln.key: ln for ln in after["lines"]}
    live_packages = {norm(ln.package) for ln in after["lines"]}
    company = after["company"] or before["company"]
    out = []
    for ln in before["lines"]:
        if not ln.end:
            continue
        e0 = _d(ln.end)
        live = now_short.get(ln.key)
        if live is None:
            if norm(ln.package) in live_packages:
                continue  # same pack still listed under another name (e.g. a parallel importer): ambiguous
            outcome, e1, slip = "resolved", None, 0
        elif not live.end:
            continue  # open-ended now: no date to compare
        elif live.start and (_d(live.start) - e0).days > SLIP_TOLERANCE_DAYS:
            # A new notice that started after the old end date: the first shortage ended on time.
            outcome, e1, slip = "recurred", _d(live.end), 0
        else:
            e1 = _d(live.end)
            slip = (e1 - e0).days
            outcome = ("slipped" if slip > SLIP_TOLERANCE_DAYS
                       else "earlier" if slip < -SLIP_TOLERANCE_DAYS else "held")
        out.append({
            "key": ln.key,
            "url": rec["url"],
            "product": ln.product,
            "package": ln.package,
            "brand": before["brand"],
            "company": company,
            "start": ln.start,
            "t0": t0.isoformat(),
            "t1": t1.isoformat(),
            "official_end_t0": ln.end,
            "end_t1": e1.isoformat() if e1 else None,
            "outcome": outcome,
            "slipped": outcome == "slipped",
            "slip_days": slip if outcome == "slipped" else 0,
            "quote_t0": ln.quote,
            "quote_t1": live.quote if live else None,
            # page facts at t0, used as forecast features
            "n_short_on_page": len(before["lines"]),
            "alt_interchangeable": before["alt_interchangeable"],
            "alt_same_substance": before["alt_same_substance"],
        })
    return out


def load_snapshots(path: str = SNAPSHOTS) -> list[dict]:
    with open(path, encoding="utf-8") as fh:
        return [json.loads(l) for l in fh if l.strip()]


def _alternatives_t0() -> dict[str, dict]:
    path = os.path.join(DATA, "alternatives_t0.jsonl")
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as fh:
        return {r["url"]: r for r in map(json.loads, filter(str.strip, fh))}


def build(path: str = SNAPSHOTS) -> list[dict]:
    seen: set[str] = set()
    rows = []
    alts = _alternatives_t0()
    for rec in load_snapshots(path):
        for row in label_pair(rec):
            if row["alt_interchangeable"] is None and row["url"] in alts:
                a = alts[row["url"]]
                row["alt_interchangeable"] = a["alt_interchangeable"]
                row["alt_same_substance"] = a["alt_same_substance"]
            # The same pack can sit on two PF pages (old and new page ids): count it once.
            uid = "|".join((row["key"], row["start"] or "", row["official_end_t0"]))
            if uid not in seen:
                seen.add(uid)
                rows.append(row)
    return rows


def load_labels(path: str = LABELS) -> list[dict]:
    with open(path, encoding="utf-8") as fh:
        return [json.loads(l) for l in fh if l.strip()]


def summary(rows: list[dict]) -> dict:
    n = len(rows)
    slipped = [r for r in rows if r["slipped"]]
    passed = [r for r in rows if r["official_end_t0"] < r["t1"]]
    passed_still_short = [r for r in passed if r["outcome"] in ("slipped", "held", "earlier")]
    days = sorted(r["slip_days"] for r in slipped)
    from collections import Counter
    return {
        "packages": n,
        "pages": len({r["url"] for r in rows}),
        "outcomes": dict(Counter(r["outcome"] for r in rows)),
        "slipped": len(slipped),
        "slip_rate": round(len(slipped) / n, 3) if n else None,
        "mean_slip_months": round(sum(days) / len(days) / 30.44, 1) if days else None,
        "median_slip_months": round(days[len(days) // 2] / 30.44, 1) if days else None,
        "official_end_passed": len(passed),
        "official_end_passed_still_short": len(passed_still_short),
        "capture_gap_days": sorted({(_d(r["t1"]) - _d(r["t0"])).days for r in rows})[:1]
        + sorted({(_d(r["t1"]) - _d(r["t0"])).days for r in rows})[-1:],
    }


def main() -> None:
    rows = build()
    with open(LABELS, "w", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(json.dumps(summary(rows), indent=2), file=sys.stderr)
    print(f"wrote {len(rows)} labels -> {LABELS}", file=sys.stderr)


if __name__ == "__main__":
    main()
