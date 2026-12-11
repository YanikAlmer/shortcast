"""BAG wastewater export (RESPVIRUSES_wastewater): pinned download and parser.

Standard library only. Same portal and version pinning as fetch_idd.py:

    from experiments.tslm import fetch_ww
    version = fetch_ww.download()       # data/ch/idd/RESPVIRUSES_wastewater.csv (+ .version.txt)
    plants = fetch_ww.load()            # {(plant, virus): Plant}

The download is pinned to the data version of the weekly case exports in data/ch/idd/version.txt,
so wastewater and cases come from the same weekly release. `--vintages v1 v2 ...` downloads older
releases (BAG archives one per week since Nov 2023) to data/ch/idd/vintages/<version>/, used only to
measure reporting delay and revisions (ww_vintages.py).

The export: one row per treatment plant, virus and day. Columns used here:

    value         viral load on the sampling day, gene copies per day per 100,000 inhabitants
                  (concentration x flow / population); NA on days without a sample
    belowLoq      the sample was below the limit of quantification; `value` is still reported
    trend         BAG's own label for that day: stagnant / rising / sharply_rising / falling /
                  sharply_falling. Backward-looking (see README, "Wastewater cases")
    methodDateFrom/To   the period of the lab method the row was measured with
    valueMean7d   NOT used: it is a centred 7-day mean (days t-3 .. t+3), so it looks ahead

Liechtenstein (georegion1 FL) is read but has no canton case series in fetch_idd, so ww_cases.py
leaves it out.

Terms: the portal's data page says the data "are publicly accessible and may be used with proper
source attribution" (legal basis: Epidemics Act Art. 9, OGD strategy). Source: Federal Office of
Public Health FOPH, infectious-disease portal idd.bag.admin.ch; wastewater analyses by Eawag.
"""
from __future__ import annotations

import csv
import io
import os
import sys
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

from experiments.tslm import fetch_idd

API = fetch_idd.API
IDD_DIR = fetch_idd.IDD_DIR
EXPORT = "RESPVIRUSES_wastewater"
FILE = f"{EXPORT}.csv"
VERSION_FILE = f"{EXPORT}.version.txt"
VINTAGE_DIR = IDD_DIR / "vintages"
# exports fetched for each vintage: the wastewater file and the three weekly case series it is compared with
VINTAGE_EXPORTS = (EXPORT, "INFLUENZA_oblig", "COVID19_oblig", "RESPVIRUSES_sentinella")

VIRUSES = ("influenza_a", "influenza_b", "respiratory_syncytial_virus", "sars-cov-2")
SHORT = {"influenza_a": "flu_a", "influenza_b": "flu_b", "respiratory_syncytial_virus": "rsv", "sars-cov-2": "covid"}
UNIT = "gene copies per day per 100,000 inhabitants"


@dataclass
class Plant:
    """One treatment plant and virus: the daily rows, keyed by date."""
    plant: str
    region: str                 # canton code, or FL
    virus: str                  # BAG's valueCategory
    pop: int = 0
    value: dict[date, float] = field(default_factory=dict)       # only days with a sample
    below_loq: dict[date, bool] = field(default_factory=dict)    # only days with a sample
    trend: dict[date, str] = field(default_factory=dict)
    method_starts: set[date] = field(default_factory=set)        # first day of every lab method after the first


def downloaded_version(dest: Path = IDD_DIR) -> str | None:
    p = Path(dest) / VERSION_FILE
    return p.read_text(encoding="utf-8").strip() if p.exists() else None


def _fetch(version: str, name: str) -> bytes:
    body = fetch_idd._get(f"{API}/export/{version}/{name}/csv")
    if not body.startswith(b"valueCategory,"):
        raise RuntimeError(f"{name} {version}: unexpected response {body[:120]!r}")
    return body


def _write(path: Path, body: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(body)
    os.replace(tmp, path)


def download(dest: Path = IDD_DIR, version: str | None = None, force: bool = False) -> str:
    """Download the wastewater export of one data version (default: the version of the case exports)."""
    dest = Path(dest)
    version = version or fetch_idd.data_version(dest) or fetch_idd.latest_version()
    if not force and downloaded_version(dest) == version and (dest / FILE).exists():
        return version
    _write(dest / FILE, _fetch(version, EXPORT))
    (dest / VERSION_FILE).write_text(version + "\n", encoding="utf-8")
    return version


def download_vintage(version: str, root: Path = VINTAGE_DIR) -> Path:
    """One archived weekly release of every export in VINTAGE_EXPORTS, to root/<version>/ (kept if present)."""
    d = Path(root) / version
    for name in VINTAGE_EXPORTS:
        if not (d / f"{name}.csv").exists():
            _write(d / f"{name}.csv", _fetch(version, name))
    return d


def _day(s: str) -> date | None:
    try:
        return date.fromisoformat(s)
    except (TypeError, ValueError):
        return None


def parse(text: str) -> dict[tuple[str, str], Plant]:
    """The export CSV -> {(plant, virus): Plant}. 'NA' and blank cells are absent, never zero."""
    out: dict[tuple[str, str], Plant] = {}
    for row in csv.DictReader(io.StringIO(text)):
        virus, plant = row.get("valueCategory"), row.get("georegion2")
        d = _day(row.get("temporal") or "")
        if virus not in VIRUSES or not plant or d is None or row.get("temporal_type") != "date":
            continue
        p = out.get((plant, virus))
        if p is None:
            p = out[(plant, virus)] = Plant(plant, row.get("georegion1") or "", virus)
        if (row.get("pop") or "NA") != "NA":
            p.pop = int(float(row["pop"]))
        raw = (row.get("value") or "").strip()
        if raw not in ("", "NA"):
            p.value[d] = float(raw)
            p.below_loq[d] = row.get("belowLoq") == "TRUE"
        tr = (row.get("trend") or "").strip()
        if tr not in ("", "NA"):
            p.trend[d] = tr
        start = _day(row.get("methodDateFrom") or "")
        if start:
            p.method_starts.add(start)
    return out


def load(dest: Path = IDD_DIR) -> dict[tuple[str, str], Plant]:
    f = Path(dest) / FILE
    if not f.exists():
        raise FileNotFoundError(f"{f} missing: run python -m experiments.tslm.fetch_ww")
    return parse(f.read_text(encoding="utf-8"))


def main() -> None:
    args = sys.argv[1:]
    if args[:1] == ["--vintages"]:
        for v in args[1:]:
            print(f"vintage {v} -> {download_vintage(v)}")
        return
    version = download(force="--force" in args)
    plants = load()
    print(f"BAG {EXPORT} data version {version} in {IDD_DIR / FILE}")
    for (plant, virus), p in sorted(plants.items()):
        if p.value:
            print(f"  {p.region:2s} {plant:13s} {SHORT[virus]:6s} {len(p.value):5d} samples "
                  f"{min(p.value)} .. {max(p.value)}, below LOQ {sum(p.below_loq.values()):4d}, "
                  f"method changes {sorted(p.method_starts) or '-'}")


if __name__ == "__main__":
    main()
