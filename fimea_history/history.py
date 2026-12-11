"""One history table from every copy of Fimea's shortage file.

Copies: data/fi/fimea/wayback/<timestamp>.txt, data/fi/fimea/daily/<date>[_HHMMSS].txt, and the working copies
pipeline/ingest_fimea.py downloads to data/fimea/<date>/Saatavuushairiot.txt (all in the main checkout).

Date of a copy ("as_of"): the last day whose changes it holds. Fimea rewrites the file once a night at about
23:20 UTC (01:20 Helsinki). When the server's Last-Modified time is known (our daily copies) it is the release
time itself, and as_of is its UTC date. Otherwise (Internet Archive captures at about 23:45 UTC, ingest copies at
about 04:40 UTC, a daily copy without Last-Modified) as_of = UTC date of (capture time - 23 h 30 min): a capture
after that night's release belongs to that day, a capture the next morning still belongs to the day before.
Two copies with the same as_of and the same SHA-256 count once.

Tables (all in memory; `python -m fimea_history.history` prints a summary and writes nothing):
  rows      one row per pack and copy: as_of, vnr, start, end, notified, modified, company, not_started
  episodes  one row per pack and continuous stay in the file (a pack that leaves and comes back gets two):
            first_seen, last_seen, gone_on (first copy without it, NaT if still listed), ended, start/end/notified
            at first and last sight, n_end_changes
  changes   one row per pack and pair of consecutive copies where the end date changed: old_end, new_end, days
"""
from __future__ import annotations

import csv
import datetime as dt
import email.utils
import sys
from dataclasses import dataclass
from pathlib import Path

import pandas as pd

from fimea_history import DAILY, DAILY_MANIFEST, INGEST, WAYBACK
from fimea_history.parse import read, sha256

LAG = pd.Timedelta(hours=23, minutes=30)
CONTINUOUS_FROM = pd.Timestamp("2026-09-01")  # copies before this (one from Nov 2024) stand alone


@dataclass(frozen=True)
class Copy:
    as_of: pd.Timestamp
    captured: pd.Timestamp  # UTC
    source: str
    path: Path
    sha: str


def as_of(captured_utc: pd.Timestamp) -> pd.Timestamp:
    """For a capture time (UTC) that is not the release time."""
    return (captured_utc - LAG).normalize()


def _utc(ts) -> pd.Timestamp:
    t = pd.Timestamp(ts)
    if t.tzinfo is None:  # written as local time without an offset
        t = t.tz_localize(dt.datetime.now().astimezone().tzinfo)
    return t.tz_convert("UTC").tz_localize(None)


def _daily_times(manifest: Path) -> dict[str, tuple[pd.Timestamp, bool]]:
    """file -> (time, is_release_time)."""
    out = {}
    if manifest.exists():
        with manifest.open(newline="", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("last_modified"):
                    out[r["file"]] = (_utc(email.utils.parsedate_to_datetime(r["last_modified"])), True)
                elif r.get("fetched_at"):
                    out[r["file"]] = (_utc(r["fetched_at"]), False)
    return out


def copies(wayback: Path = WAYBACK, daily: Path = DAILY, manifest: Path = DAILY_MANIFEST,
           ingest: Path | None = INGEST) -> list[Copy]:
    found = []
    for p in sorted(Path(wayback).glob("*.txt")):
        cap = pd.Timestamp(dt.datetime.strptime(p.stem[:14], "%Y%m%d%H%M%S"))
        found.append(Copy(as_of(cap), cap, "wayback", p, sha256(p.read_bytes())))
    times = _daily_times(manifest)
    for p in sorted(Path(daily).glob("*.txt")):
        if p.name in times:
            cap, release = times[p.name]
        else:  # no manifest line: file modification time
            cap, release = _utc(pd.Timestamp(p.stat().st_mtime, unit="s").tz_localize("UTC")), False
        found.append(Copy(cap.normalize() if release else as_of(cap), cap, "daily", p, sha256(p.read_bytes())))
    if ingest is not None and Path(ingest).is_dir():
        for p in sorted(Path(ingest).glob("*/Saatavuushairiot.txt")):
            cap = _utc(pd.Timestamp(p.stat().st_mtime, unit="s").tz_localize("UTC"))
            found.append(Copy(as_of(cap), cap, "ingest", p, sha256(p.read_bytes())))
    seen, out = set(), []
    for c in sorted(found, key=lambda c: (c.as_of, c.captured)):
        if (c.as_of, c.sha) in seen:
            continue
        seen.add((c.as_of, c.sha))
        out.append(c)
    # Two different files for one as_of: keep the later capture (it holds more of that night's changes).
    last = {}
    for c in out:
        last[c.as_of] = c
    return sorted(last.values(), key=lambda c: c.as_of)


def rows(cs: list[Copy]) -> pd.DataFrame:
    parts = [read(c.path).assign(as_of=c.as_of, source=c.source) for c in cs]
    return pd.concat(parts, ignore_index=True) if parts else pd.DataFrame()


def continuous(r: pd.DataFrame) -> pd.DataFrame:
    return r[r["as_of"] >= CONTINUOUS_FROM]


def episodes(r: pd.DataFrame) -> pd.DataFrame:
    """Continuous stays of a pack in the file, over the copies present in `r`."""
    dates = sorted(r["as_of"].unique())
    idx = {d: i for i, d in enumerate(dates)}
    r = r.sort_values(["vnr", "as_of"]).copy()
    r["i"] = r["as_of"].map(idx)
    r["ep"] = (r.groupby("vnr")["i"].diff().fillna(1) != 1).groupby(r["vnr"]).cumsum()
    r["end_changed"] = r.groupby(["vnr", "ep"])["end"].diff().fillna(pd.Timedelta(0)) != pd.Timedelta(0)
    g = r.groupby(["vnr", "ep"])
    e = g.agg(first_seen=("as_of", "first"), last_seen=("as_of", "last"), n_copies=("as_of", "size"),
              start_first=("start", "first"), start_last=("start", "last"), end_first=("end", "first"),
              end_last=("end", "last"), notified_first=("notified", "first"), not_started_first=("not_started", "first"),
              company=("company", "last"), n_end_changes=("end_changed", "sum"), last_i=("i", "last")).reset_index()
    nxt = {i: dates[i + 1] for i in range(len(dates) - 1)}
    e["gone_on"] = e["last_i"].map(nxt)
    e["ended"] = e["gone_on"].notna()
    e["first_copy"] = e["first_seen"] == dates[0]  # present in the first copy: start of stay not observed
    return e.drop(columns=["last_i"])


def changes(r: pd.DataFrame) -> pd.DataFrame:
    """End-date changes between consecutive copies in which the pack is listed."""
    dates = sorted(r["as_of"].unique())
    prev = dict(zip(dates[1:], dates[:-1]))
    a = r[["vnr", "as_of", "end", "start"]].copy()
    b = a.assign(as_of=a["as_of"].map(prev)).dropna(subset=["as_of"])
    m = a.merge(b, on=["vnr", "as_of"], suffixes=("_old", "_new"))
    m = m[m["end_old"] != m["end_new"]].rename(columns={"as_of": "old_as_of"})
    m["new_as_of"] = m["old_as_of"].map({v: k for k, v in prev.items()})
    m["days"] = (m["end_new"] - m["end_old"]).dt.days
    return m[["vnr", "old_as_of", "new_as_of", "end_old", "end_new", "days", "start_old", "start_new"]].reset_index(drop=True)


def main() -> int:
    cs = copies()
    if not cs:
        print("no copies; run python -m fimea_history.fetch and python -m fimea_history.wayback", file=sys.stderr)
        return 1
    r = rows(cs)
    print(f"{len(cs)} distinct copies, {len(r)} rows, {r.vnr.nunique()} packs, as_of {cs[0].as_of.date()} .. {cs[-1].as_of.date()}")
    c = continuous(r)
    e = episodes(c)
    ch = changes(c)
    print(f"continuous run from {c.as_of.min().date()}: {c.as_of.nunique()} copies, {len(e)} stays on {e.vnr.nunique()} packs, "
          f"{int(e.ended.sum())} ended, {len(ch)} end-date changes ({int((ch.days > 14).sum())} later by >14 days)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
