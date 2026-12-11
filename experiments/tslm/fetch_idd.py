"""BAG infectious-disease portal (IDD): download the weekly respiratory exports and parse them.

Standard library only. Shared by the OpenTSLM eval (experiments/tslm/cases.py) and the Swiss illness
port (early-warning plan, task E3), so both read the same files:

    from experiments.tslm import fetch_idd
    version = fetch_idd.download()          # -> data/ch/idd/<EXPORT>.csv + version.txt
    data = fetch_idd.load()                 # {region: {pathogen: {monday: value or None}}}
    trend = fetch_idd.load_trend()          # {region: {pathogen: {monday: 'rising'|'stagnant'|'falling'}}}

`load()[region]` has the shape `surge_model.parse_thl` returns, so `surge_model.growth`, `rows` and
`backtest` take it unchanged. Regions: "CH", the 26 canton codes ("ZH", ...) and the six Sentinella
regions ("region_1" ... "region_6"). Pathogens and what the value counts:

    flu          INFLUENZA_oblig        lab-confirmed flu cases (mandatory reporting), CH + 26 cantons, 2013-
    covid        COVID19_oblig          lab-confirmed COVID cases, CH + 26 cantons, 2020-W09-
    flu_consult  INFLUENZA_sentinella   flu-like-illness GP consultations, extrapolated (float), CH + 6 regions, 2013-
    rsv          RESPVIRUSES_sentinella RSV detections in Sentinella lab samples, CH only, 2020-W40-

Weeks: the mandatory exports use ISO weeks. Sentinella weeks ran Saturday to Friday until 2024-W21 and
are ISO weeks since 27 May 2024 (the dashboard's SENTINELLA_ISO_CUTOFF); we key every week on the
Monday of the ISO week with the same number, so an old Sentinella week is shifted by two days.
A week that BAG does not list is absent from the series (series.get(monday) is None), never zero.

Run `python -m experiments.tslm.fetch_idd` to download the latest data version and print a summary.
"""
from __future__ import annotations

import csv
import io
import os
import sys
import urllib.request
from datetime import date
from pathlib import Path

API = "https://api.idd.bag.admin.ch/api/v1"
ROOT = Path(__file__).resolve().parents[2]
IDD_DIR = ROOT / "data" / "ch" / "idd"
VERSION_FILE = "version.txt"

CANTONS = ("AG", "AI", "AR", "BE", "BL", "BS", "FR", "GE", "GL", "GR", "JU", "LU", "NE",
           "NW", "OW", "SG", "SH", "SO", "SZ", "TG", "TI", "UR", "VD", "VS", "ZG", "ZH")
SENTINELLA_REGIONS = tuple(f"region_{i}" for i in range(1, 7))

# export name -> (pathogen, unit, row filter). A filter key that is missing from an export's columns
# would drop every row, so each export lists only the columns it has.
EXPORTS: dict[str, tuple[str, str, dict[str, str]]] = {
    "INFLUENZA_oblig": ("flu", "lab-confirmed cases",
                        {"valueCategory": "cases", "temporal_type": "iso_week", "agegroup": "all",
                         "sex": "all", "type": "all"}),
    "COVID19_oblig": ("covid", "lab-confirmed cases",
                      {"valueCategory": "cases", "temporal_type": "iso_week", "agegroup": "all",
                       "sex": "all", "testResult": "positive"}),
    "INFLUENZA_sentinella": ("flu_consult", "flu-like-illness consultations (extrapolated)",
                             {"valueCategory": "consultations", "temporal_type": "week",
                              "agegroup": "all", "sex": "all"}),
    "RESPVIRUSES_sentinella": ("rsv", "RSV detections in Sentinella samples",
                               {"valueCategory": "detections", "temporal_type": "week",
                                "pathogen": "respiratory_syncytial_virus", "type": "all",
                                "subtype": "all", "testResult": "positive"}),
}
REGIONS = frozenset(("CH",) + CANTONS + SENTINELLA_REGIONS)
UNIT = {p: u for p, u, _ in EXPORTS.values()}

Series = dict[date, float | None]


def _get(url: str, timeout: float = 120) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "shortcast-ch/idd-fetch"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def latest_version() -> str:
    """Newest data version on the portal, e.g. '20261202' (BAG publishes one a week, on Wednesdays)."""
    import json
    return json.loads(_get(f"{API}/version", timeout=30))[0]["name"]


def data_version(dest: Path = IDD_DIR) -> str | None:
    p = Path(dest) / VERSION_FILE
    return p.read_text(encoding="utf-8").strip() if p.exists() else None


def download(dest: Path = IDD_DIR, version: str | None = None, force: bool = False) -> str:
    """Download every export in EXPORTS for one data version into `dest` and return the version.

    The download is pinned: all files come from `/export/<version>/...`, so they belong together.
    Nothing is fetched when `dest` already holds that version (pass force=True to refetch).
    """
    dest = Path(dest)
    version = version or latest_version()
    if not force and data_version(dest) == version and all((dest / f"{n}.csv").exists() for n in EXPORTS):
        return version
    dest.mkdir(parents=True, exist_ok=True)
    for name in EXPORTS:
        body = _get(f"{API}/export/{version}/{name}/csv")
        if not body.startswith(b"valueCategory,"):
            raise RuntimeError(f"{name} {version}: unexpected response {body[:120]!r}")
        tmp = dest / f"{name}.csv.part"
        tmp.write_bytes(body)
        os.replace(tmp, dest / f"{name}.csv")
    (dest / VERSION_FILE).write_text(version + "\n", encoding="utf-8")
    return version


def week_monday(temporal: str) -> date | None:
    """'2026-W48' -> Monday of ISO week 48 of 2026. Anything else (a year, a month) -> None."""
    y, sep, w = temporal.partition("-W")
    if not sep or not y.isdigit() or not w.isdigit():
        return None
    return date.fromisocalendar(int(y), int(w), 1)


def parse_export(name: str, text: str, column: str = "value") -> dict[str, dict[str, dict[date, str | float | None]]]:
    """One BAG export CSV -> {region: {pathogen: {monday: column value}}}.

    column='value' gives floats (None for 'NA'); any other column (e.g. 'trend') gives the raw string,
    with 'NA' and empty cells left out.
    """
    pathogen, _, keep = EXPORTS[name]
    out: dict[str, dict[str, dict]] = {}
    for row in csv.DictReader(io.StringIO(text)):
        if row.get("georegion") not in REGIONS or any(row.get(k) != v for k, v in keep.items()):
            continue
        monday = week_monday(row.get("temporal") or "")
        if monday is None:
            continue
        raw = (row.get(column) or "").strip()
        series = out.setdefault(row["georegion"], {}).setdefault(pathogen, {})
        if column == "value":
            series[monday] = None if raw in ("", "NA") else float(raw)
        elif raw not in ("", "NA"):
            series[monday] = raw
    return out


def _load(dest: Path, column: str) -> dict[str, dict[str, dict]]:
    dest = Path(dest)
    out: dict[str, dict[str, dict]] = {}
    for name in EXPORTS:
        f = dest / f"{name}.csv"
        if not f.exists():
            raise FileNotFoundError(f"{f} missing: run python -m experiments.tslm.fetch_idd")
        for region, by_p in parse_export(name, f.read_text(encoding="utf-8"), column).items():
            for p, series in by_p.items():
                if series:
                    out.setdefault(region, {})[p] = series
    return out


def load(dest: Path = IDD_DIR) -> dict[str, dict[str, Series]]:
    """Every downloaded export, per region, in the shape parse_thl returns: {pathogen: {monday: value or None}}."""
    return _load(dest, "value")


def load_trend(dest: Path = IDD_DIR) -> dict[str, dict[str, dict[date, str]]]:
    """BAG's own weekly trend label where it publishes one: 'rising', 'stagnant' or 'falling'."""
    return _load(dest, "trend")


def main() -> None:
    version = download(force="--force" in sys.argv)
    data = load()
    print(f"BAG IDD data version {version} in {IDD_DIR}")
    for p in UNIT:
        regions = [r for r in data if p in data[r]]
        ch = data.get("CH", {}).get(p, {})
        span = f"{min(ch):%G-W%V} .. {max(ch):%G-W%V}" if ch else "-"
        print(f"  {p:12s} {len(regions):2d} regions, CH {len(ch)} weeks {span}  ({UNIT[p]})")


if __name__ == "__main__":
    main()
