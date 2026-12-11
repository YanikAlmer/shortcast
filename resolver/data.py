"""The data the tools read, loaded once per date: a `Snapshot`.

Nothing here writes, and nothing is fetched: every file is a copy that another package already keeps in the
main checkout's `data/` (a worktree has none, so the path comes from `rag.paths.main_checkout()`).

  BWL shortage reports     data/ch/bwl/supply_disruptions.csv, products.csv   (predict_ch/fetch_bwl.py)
  Swissmedic's register    data/ch/early_warning/raw/swissmedic_ogd.zip       (early_warning/swissmedic_ogd.py);
                           the file the `ch_pack` table was loaded from, read with early_warning.stockup.register()
                           because the table lacks the form key, holder key and co-marketing family
  Notifiable substances    early_warning/notifiable_substances.csv            (which substances BWL's list covers)
  Partial-quantity list    data/ch/rag/chunks.jsonl, document bwl-teilmengen-liste (the rules assistant's corpus)
  Duration backtest        data/ch/duration_backtest.json                     (predict_ch/duration.py; no longer shown)
  Calibrated BWL date      computed from the BWL frame                        (predict_ch/calibrated.py)

`as_of` cuts BWL's daily snapshots: the tools see the last one on or before that day. The eval pins it, so a
later download does not change a scored case. The register and the partial-quantity list are single copies
with their own dates, which every tool result states.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

import pandas as pd

BWL_CUBE = "https://health.ld.admin.ch/fones/supply-disruptions"
BWL_LABEL = "BWL shortage reports for vital human medicines (open data, LINDAS)"
REGISTER_URL = "https://opendata.swiss/de/dataset/daten-von-human-und-tierarzneimitteln"
REGISTER_LABEL = "Swissmedic register of authorised medicines (open data)"
PARTIAL_DOC = "bwl-teilmengen-liste.de"
PLACEHOLDER_YEAR = 2029          # BWL writes 2030-01-01 when it has no date (predict_ch/duration.py)
_ENTRY = re.compile(r"^\W*([A-Z]\d{2}[A-Z]{2}\d{2})\s+(.+?)\s*$")


def data_root() -> Path:
    """`data/` of the main checkout, or RESOLVER_DATA."""
    if os.environ.get("RESOLVER_DATA"):
        return Path(os.environ["RESOLVER_DATA"])
    from rag.paths import main_checkout
    return main_checkout() / "data"


def load_bwl(root: Path) -> pd.DataFrame:
    """BWL's observations, one row per report per day (the same frame predict_ch.duration.load() builds)."""
    d = pd.read_csv(root / "ch" / "bwl" / "supply_disruptions.csv", dtype=str)
    d["status"] = d["status"].str.rsplit("/", n=1).str[-1]
    d["rid"] = d["product"].str.rsplit("/", n=1).str[-1]
    for c in ("validFrom", "start", "expected", "pub", "updated"):
        d[c] = pd.to_datetime(d[c], errors="coerce")
    names = pd.read_csv(root / "ch" / "bwl" / "products.csv", dtype=str).set_index("rid")["name_de"]
    d["name"] = d["rid"].map(names).fillna("")
    return d.sort_values(["rid", "validFrom"]).reset_index(drop=True)


def per_gtin(rows: pd.DataFrame) -> pd.DataFrame:
    """One row per GTIN (a report can list several)."""
    r = rows.copy()
    r["gtin"] = r.gtin.fillna("").str.split(",")
    r = r.explode("gtin")
    r["gtin"] = r.gtin.str.strip()
    return r[r.gtin.str.fullmatch(r"\d{13}")].reset_index(drop=True)


def withdrawals(d: pd.DataFrame) -> pd.DataFrame:
    """Packs BWL reported as withdrawn from the market at any time in the copy: one row per GTIN, the last
    observation of the newest report whose last remark is a withdrawal ("Marktrückzug", "Vertriebseinstellung").

    BWL drops a closed report after about a week, and 16 withdrawal reports left the cube while still open, so
    the last snapshot day does not show them (ARC-128). No report in the copy ever lost such a remark again."""
    from predict_ch.duration import WITHDRAWN
    last = d.sort_values("validFrom").groupby("rid").tail(1)
    last = last[last.remark.fillna("").str.contains(WITHDRAWN)]
    return per_gtin(last).sort_values(["validFrom", "start"]).drop_duplicates("gtin", keep="last").reset_index(drop=True)


def partial_list(root: Path) -> dict:
    """BWL's substance list for partial quantities, from the corpus chunk: {atc: line as printed}, with the
    chunk's id, title, URL, date and text."""
    path = root / "ch" / "rag" / "chunks.jsonl"
    with open(path, encoding="utf-8") as f:
        for line in f:
            if PARTIAL_DOC not in line:
                continue
            c = json.loads(line)
            if c.get("doc_id") != PARTIAL_DOC:
                continue
            entries = {}
            for ln in c["text"].splitlines():
                m = _ENTRY.match(ln)
                if m:
                    entries[m.group(1)] = f"{m.group(1)} {m.group(2)}"
            return {"entries": entries, "chunk_id": c["id"], "title": c["title"], "url": c["url"],
                    "valid_from": c.get("doc_date") or "", "text": c["text"]}
    raise FileNotFoundError(f"{PARTIAL_DOC} is not in {path}")


@dataclass
class Snapshot:
    as_of: dt.date
    bwl: pd.DataFrame                 # every observation up to the snapshot day
    bwl_day: dt.date                  # the snapshot day the tools read
    open: pd.DataFrame                # reports open on that day, one row per GTIN
    closed: pd.DataFrame              # reports BWL shows as closed on that day, one row per GTIN
    register: pd.DataFrame
    register_date: str
    partial: dict
    notifiable: set[str]
    backtest: dict | None
    withdrawn: pd.DataFrame | None = None   # withdrawals(bwl): packs with a withdrawal report at any time
    _duration: pd.DataFrame | None = field(default=None, repr=False)
    _calibrated: dict | None = field(default=None, repr=False)
    _new_report_scores: dict | None = field(default=None, repr=False)
    _gone: set[str] | None = field(default=None, repr=False)

    def pack(self, gtin: str) -> pd.Series | None:
        hit = self.register[self.register.gtin == gtin]
        return hit.iloc[0] if len(hit) else None

    def withdrawal(self, gtin: str) -> pd.Series | None:
        """BWL's last observation of a withdrawal report for this pack, at any time in the copy; else None."""
        if self.withdrawn is None or not len(self.withdrawn):
            return None
        hit = self.withdrawn[self.withdrawn.gtin == gtin]
        return hit.iloc[0] if len(hit) else None

    def gone(self) -> set[str]:
        """Packs BWL reported as withdrawn at some time that have no open report on the snapshot day. A pack
        with an open report is listed and never offered anyway; these are not listed and must not be offered."""
        if self._gone is None:
            every = set(self.withdrawn.gtin) if self.withdrawn is not None and len(self.withdrawn) else set()
            self._gone = every - set(self.open.gtin)
        return self._gone

    def duration(self) -> pd.DataFrame:
        """p30 and p90 per open report (early_warning.stockup.duration_now, i.e. predict_ch's model)."""
        if self._duration is None:
            from early_warning.stockup import duration_now
            self._duration = duration_now(self.bwl)
        return self._duration

    def calibrated(self) -> dict:
        """The calibrated reading of BWL's date on this snapshot (predict_ch.calibrated.current): the forecast
        get_forecast shows."""
        if self._calibrated is None:
            from predict_ch.calibrated import current
            self._calibrated = current(self.bwl)
        return self._calibrated

    def new_report_scores(self) -> dict:
        """The table's accuracy on the reports that were new in the window (predict_ch.calibrated)."""
        if self._new_report_scores is None:
            from predict_ch.calibrated import new_report_scores
            self._new_report_scores = new_report_scores(self.bwl)
        return self._new_report_scores


@lru_cache(maxsize=4)
def snapshot(as_of: dt.date | None = None) -> Snapshot:
    from early_warning import stockup, substances
    root = data_root()
    d = load_bwl(root)
    if as_of is not None:
        d = d[d.validFrom <= pd.Timestamp(as_of)].reset_index(drop=True)
    if d.empty:
        raise RuntimeError(f"no BWL snapshot on or before {as_of}")
    day = d.validFrom.max()
    last = d[d.validFrom == day]
    zip_path = root / "ch" / "early_warning" / "raw" / "swissmedic_ogd.zip"
    if not zip_path.exists():          # stockup.register() would download it; this package fetches nothing
        raise FileNotFoundError(f"{zip_path} is missing: run `python -m early_warning.stockup --dry-run` once")
    reg, stand = stockup.register(zip_path)
    bt = root / "ch" / "duration_backtest.json"
    return Snapshot(
        as_of=as_of or day.date(), bwl=d, bwl_day=day.date(),
        open=per_gtin(last[last.status == "open"]), closed=per_gtin(last[last.status == "closed"]),
        register=reg, register_date=str(stand), partial=partial_list(root),
        notifiable={u["atc"] for u in substances.load()},
        backtest=json.loads(bt.read_text(encoding="utf-8")) if bt.exists() else None,
        withdrawn=withdrawals(d))
