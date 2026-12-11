"""Layer 5: the same substance short abroad first (task E5).

Germany only. Finland's shortage history (Fimea) exists only in the hackathon database (the dated
`data/fimea/<date>/` copies that pipeline/ingest_fimea.py writes are in no checkout), and E5 may not
read the database, so Finland is left out.

Source: BfArM's public list of supply shortages for human medicines, as CSV:
https://anwendungen.pharmnet-bund.de/lieferengpassmeldungen/public/csv
BfArM's page offers this link for automated retrieval ("csv Datei automatisiert über folgenden Link
abzurufen"); robots.txt does not exclude it. No licence is stated (the list is published under
§ 52b AMG; it is not on GovData). Cite "BfArM, Lieferengpassmeldungen" and confirm terms with BfArM
before showing German data in the product.

Copies: `python -m early_warning.fetch_bfarm` saves data/ch/abroad/de/bfarm_<date>.csv as fetched.
`load()` reads every dated copy and keeps each report chain once, so history grows with each copy.

**Bias.** The file holds only reports that are open on the day it is downloaded. "Listed in Germany on
date t" can be rebuilt only for shortages still open on the copy's date: a German shortage that ended
before 6 Dec 2026 is invisible, and the further t lies before that date, the more are missing. The
flag is therefore a lower bound, thinner in June than in November, and selected on an outcome from
after t (still open on 6 Dec). Daily copies from now on remove this for future backtests.

Unit and flags, fixed before any hit was looked at (docs/DECISIONS.md):

  report chain   rows sharing "Referenzierte Erstmeldung" (an initial report's own number if empty)
  first notice   the earliest "Datum der Erstmeldung" in the chain: the day it was public in Germany
  ATC            every ATC-5 code in the chain's "Atc Code" fields, matched exactly to our units

  de_open        a chain for the substance had its first notice on or before t
  de_new         a chain for the substance had its first notice in (t - 90 days, t]
"""
from __future__ import annotations

import re
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "data" / "ch" / "abroad" / "de"
URL = "https://anwendungen.pharmnet-bund.de/lieferengpassmeldungen/public/csv"
FLAGS_ABROAD = ["de_open", "de_new"]
LOOKBACK = 90
ATC5 = re.compile(r"\b[A-V]\d{2}[A-Z]{2}\d{2}\b")


def read_copy(path: Path) -> pd.DataFrame:
    return pd.read_csv(path, sep=";", encoding="latin1", dtype=str)


def chains(raw: pd.DataFrame) -> pd.DataFrame:
    """One row per (report chain, ATC-5) with the chain's first notice."""
    r = raw.copy()
    r["chain"] = r["Referenzierte Erstmeldung"].where(r["Referenzierte Erstmeldung"].notna()
                                                     & (r["Referenzierte Erstmeldung"] != "N/A"),
                                                     r["Bearbeitungsnummer"])
    r["first_notice"] = pd.to_datetime(r["Datum der Erstmeldung"], format="%d.%m.%Y", errors="coerce")
    r["atcs"] = r["Atc Code"].fillna("").map(lambda s: ATC5.findall(s.upper()))
    r = r.explode("atcs").dropna(subset=["atcs"]).rename(columns={"atcs": "atc"})
    return r.groupby(["chain", "atc"], as_index=False).first_notice.min()


def copies(folder: Path = DIR) -> list[Path]:
    return sorted(folder.glob("bfarm_????-??-??.csv"))


def load(folder: Path = DIR) -> pd.DataFrame:
    """All dated copies, each chain and ATC once (earliest first notice seen in any copy)."""
    files = copies(folder)
    if not files:
        raise SystemExit(f"no BfArM copy in {folder}: run python -m early_warning.fetch_bfarm")
    c = pd.concat([chains(read_copy(f)) for f in files], ignore_index=True)
    return c.groupby(["chain", "atc"], as_index=False).first_notice.min()


def flags_at(c: pd.DataFrame, t: pd.Timestamp, units: list[str]) -> pd.DataFrame:
    """de_open and de_new per unit on day t, from chains whose first notice is on or before t."""
    known = c[c.first_notice <= t]
    recent = known[known.first_notice > t - pd.Timedelta(days=LOOKBACK)]
    f = pd.DataFrame(index=pd.Index(units, name="atc"))
    f["de_open"] = f.index.isin(set(known.atc))
    f["de_new"] = f.index.isin(set(recent.atc))
    return f
