"""The notifiable substances: the denominator of the early-warning panel.

Source (legal): annex ("Wirkstoffliste") of the Verordnung über die Meldestelle für lebenswichtige
Humanarzneimittel, SR 531.215.32, of 28 May 2025 (in force 1 Jul 2025, replaces the ordinance of
12 Aug 2015). Fedlex ELI https://fedlex.data.admin.ch/eli/cc/2025/402. Consolidated versions:

    20250701  1 Jul 2025 - 14 Jan 2026
    20260115  15 Jan 2026 - 14 Jun 2026   (adds esmolol, six H02AB corticosteroids, midazolam)
    20260615  15 Jun 2026 - today         (annex unchanged against 20260115; checked by diff)

The annex has 216 entries: 199 single substances (ATC level 5) and 17 group codes such as J01
(systemic antibiotics, "ohne J01Z"), J07 (vaccines), A10A (insulins) or V08AB (contrast agents).
BWL's own figure of "about 330 vital substances" only works out if the groups are spelled out, so:

  - every ATC-5 entry of the annex is one substance (source "annex");
  - a group entry is expanded into the ATC-5 codes under it that Swissmedic's register of authorised
    human-medicine packs carries (source "register"). The register is read from opendata.swiss
    (early_warning/swissmedic_ogd.py, open use), not from swissmedic.ch, whose terms forbid
    automated download; it holds the same packs as the Excel list "Zugelassene Packungen HAM";
  - a group whose products Swissmedic only classifies at group level (A11DB, B05DB, B05XC, B05ZB)
    stays one unit under its group code (source "group");
  - an ATC-5 code under a group that BWL's cube reports but the register no longer lists is
    added (source "cube"; V08AA01 on 6 Dec 2026).

The result is written to early_warning/notifiable_substances.csv (committed, so the backtest does
not need the network). Raw downloads go to data/ch/early_warning/raw/ (gitignored).

Run: .venv/Scripts/python -m early_warning.substances [--refresh]
"""
from __future__ import annotations

import csv
import re
import sys
import urllib.request
import zipfile
from html.parser import HTMLParser
from pathlib import Path

from early_warning import swissmedic_ogd
from predict_ch.bwl_data import bwl_dir

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "ch" / "early_warning" / "raw"
OUT = Path(__file__).resolve().parent / "notifiable_substances.csv"
BWL = bwl_dir() / "supply_disruptions.csv"  # frozen 6 Dec 2026 copy by default (predict_ch/bwl_data.py)

ELI = "https://fedlex.data.admin.ch/eli/cc/2025/402"
FEDLEX = ("https://www.fedlex.admin.ch/filestore/fedlex.data.admin.ch/eli/cc/2025/402/{v}/de/html/"
          "fedlex-data-admin-ch-eli-cc-2025-402-{v}-de-html.html")
VERSIONS = {"20260115": "2026-01-15", "20260615": "2026-06-15"}  # the versions in force in the cube's window
ATC = re.compile(r"^[A-V]\d{2}([A-Z]([A-Z](\d{2})?)?)?$")
UA = {"User-Agent": "Mozilla/5.0 (shortcast early-warning list build)"}


def fetch(url: str, path: Path, refresh: bool) -> Path:
    if refresh or not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
            path.write_bytes(r.read())
    return path


class _Tables(HTMLParser):
    """Collect every <tr> of the page as a list of cell texts."""

    def __init__(self) -> None:
        super().__init__()
        self.rows: list[list[str]] = []
        self._row: list[str] | None = None
        self._cell: list[str] | None = None

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self._row = []
        elif tag in ("td", "th") and self._row is not None:
            self._cell = []
        elif tag == "br" and self._cell is not None:
            self._cell.append(" ")

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self._cell is not None:
            self._row.append(re.sub(r"\s+", " ", "".join(self._cell)).strip())
            self._cell = None
        elif tag == "tr" and self._row is not None:
            self.rows.append(self._row)
            self._row = None

    def handle_data(self, data):
        if self._cell is not None:
            self._cell.append(data)


def annex(html: str) -> list[dict]:
    """Annex rows (ATC, substance, remark) from a Fedlex consolidated-version HTML page."""
    p = _Tables()
    p.feed(html)
    out = []
    for r in p.rows:
        if r and ATC.match(r[0]):
            out.append({"atc": r[0], "name": r[1] if len(r) > 1 else "", "remark": r[2] if len(r) > 2 else ""})
    return out


def swissmedic_packs(refresh: bool) -> tuple[Path, str]:
    """The register from opendata.swiss (the zip structure.py also reads) and a source line."""
    path = swissmedic_ogd.fetch(RAW / "swissmedic_ogd.zip", refresh)
    with zipfile.ZipFile(path) as z:
        stand = swissmedic_ogd.export_date(z)
    return path, f"{swissmedic_ogd.URL} (opendata.swiss ZL172@swissmedic, {swissmedic_ogd.LICENCE}, as of {stand})"


def build(annexes: dict[str, list[dict]], register: set[str], cube: set[str]) -> list[dict]:
    """One row per substance unit. `annexes` maps a version's start date to its annex rows."""
    newest = annexes[max(annexes)]
    since = {}
    for start in sorted(annexes):
        for e in annexes[start]:
            since.setdefault(e["atc"], start)
    units: dict[str, dict] = {}

    def add(atc, entry, source):
        units.setdefault(atc, {"atc": atc, "annex_entry": entry["atc"], "annex_name": entry["name"],
                               "annex_remark": entry["remark"], "source": source,
                               "annex_since": since[entry["atc"]]})

    for e in newest:
        if len(e["atc"]) == 7:
            add(e["atc"], e, "annex")
    for e in newest:
        g = e["atc"]
        if len(g) == 7:
            continue
        excl = "J01Z" if g == "J01" else None  # remark "ohne J01Z"
        under = sorted(c for c in register if len(c) == 7 and c.startswith(g) and not (excl and c.startswith(excl)))
        for c in under:
            add(c, e, "register")
        for c in sorted(c for c in cube if c.startswith(g) and not (excl and c.startswith(excl))):
            add(c, e, "cube")
        if not under and not any(c.startswith(g) for c in cube):
            add(g, e, "group")
    return sorted(units.values(), key=lambda u: u["atc"])


def load() -> list[dict]:
    with open(OUT, encoding="utf-8") as f:
        return [r for r in csv.DictReader(r for r in f if not r.startswith("#"))]


def main(argv: list[str]) -> int:
    refresh = "--refresh" in argv
    annexes = {}
    for v, start in VERSIONS.items():
        html = fetch(FEDLEX.format(v=v), RAW / f"fedlex_{v}.html", refresh).read_text("utf-8")
        annexes[start] = annex(html)
        print(f"annex {v}: {len(annexes[start])} entries")
    packs, packs_url = swissmedic_packs(refresh)
    register = swissmedic_ogd.register_codes(packs)
    cube = set()
    if BWL.exists():
        with open(BWL, encoding="utf-8") as f:
            cube = {r["atc"] for r in csv.DictReader(f) if r.get("atc")}
    units = build(annexes, register, cube)
    with open(OUT, "w", newline="", encoding="utf-8") as f:
        f.write(f"# Notifiable substances, annex of SR 531.215.32 ({ELI}, versions {', '.join(VERSIONS)}).\n")
        f.write(f"# Group entries expanded with {packs_url}. Built by early_warning/substances.py.\n")
        w = csv.DictWriter(f, fieldnames=list(units[0]))
        w.writeheader()
        w.writerows(units)
    by = {}
    for u in units:
        by[u["source"]] = by.get(u["source"], 0) + 1
    print(f"{len(units)} substance units -> {OUT.relative_to(ROOT)}  {by}")
    missing = sorted(c for c in cube if c not in {u['atc'] for u in units})
    print("cube ATC codes not covered:", missing or "none")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
