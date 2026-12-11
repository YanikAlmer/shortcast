"""Structural shortage-risk features per substance (layer 2 of the early-warning plan).

One row per ATC level-5 code in Swissmedic's register of authorised human medicines,
every substance, not only the notifiable ones:

- how many companies hold an authorisation for it (and how many once co-marketing
  copies are folded into the product they copy),
- the share of its packs that are injectables,
- original or generic, from BAG's Spezialitätenliste (SL),
- the lowest ex-factory price of a reimbursed pack, from the SL.

Sources (official; see early_warning/README.md for URLs, dates and terms):
- Swissmedic's register of authorised medicines from opendata.swiss (ZL172@swissmedic, open use),
  read by early_warning/swissmedic_ogd.py into the packs, authorisation-type and co-marketing
  tables. Not the Excel lists on swissmedic.ch: that site's terms forbid automated download.
- BAG Spezialitätenliste, current publication from the ePL platform (epl.bag.admin.ch).

Writes data/ch/early_warning/structure.csv and data/ch/early_warning/structure_sources.json,
and prints the coverage per field and the match against BWL's reported substances.

Run: .venv/Scripts/python -m early_warning.structure            # download, then build
     .venv/Scripts/python -m early_warning.structure --offline  # build from data/ch/early_warning/raw/
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import re
import sys
import time
import unicodedata
import urllib.request
from collections import Counter
from pathlib import Path

import pandas as pd

from early_warning import swissmedic_ogd
from predict_ch.bwl_data import bwl_dir
from early_warning.xlsx import read_rows

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "ch" / "early_warning"
RAW = OUT / "raw"
BWL = bwl_dir() / "supply_disruptions.csv"  # frozen 6 Dec 2026 copy by default (predict_ch/bwl_data.py)

SL_RESOURCES = "https://epl.bag.admin.ch/api/sl/public/resources/current"
SL_STATIC = "https://epl.bag.admin.ch/static/"
UA = {"User-Agent": "shortcast-ch early-warning research (structure.py)",
      "Accept": "application/json, */*", "Accept-Language": "de"}  # the SL index is empty without a language

# Parenteral forms, in the German, French and Italian names Swissmedic and the SL use.
# "Trockensub" (dry substance) and "Plv" (powder) alone are not enough: they are also oral.
INJECTABLE = re.compile(
    r"inj|infus|perfus|iniett|parenteral|fertigspritze|fertigpen|spritze|ampull|"
    r"seringue|stylo|siringa|penna|durchstechfl|"
    r"\bi\.\s?v\.|\bs\.\s?c\.|\bi\.\s?m\.|intraven|subkutan|intramusk|sous-cutan|intraveine",
    re.IGNORECASE,
)

LEGAL_SUFFIXES = {
    "ag", "sa", "gmbh", "sarl", "ltd", "llc", "inc", "bv", "nv", "spa", "srl", "kg", "co",
    "cie", "plc", "ab", "as", "oy", "se", "schweiz", "suisse", "svizzera", "switzerland",
}


# ---------------------------------------------------------------- download

def _get(url: str) -> bytes:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=300) as r:
        return r.read()


OGD_ZIP = "swissmedic_ogd.zip"


def fetch(raw: Path = RAW) -> dict:
    """Download the register (opendata.swiss) and the SL into `raw`; return a manifest of URLs and dates."""
    raw.mkdir(parents=True, exist_ok=True)
    today = dt.date.today().isoformat()
    manifest: dict[str, dict] = {}

    swissmedic_ogd.fetch(raw / OGD_ZIP, refresh=True)
    manifest[OGD_ZIP] = {"url": swissmedic_ogd.URL, "dataset": swissmedic_ogd.DATASET,
                         "licence": swissmedic_ogd.LICENCE, "downloaded": today}

    res = json.loads(_get(SL_RESOURCES))
    pub = res["excel"]["publication"]
    if not pub.get("fileUrl"):
        raise RuntimeError(f"no SL publication file listed at {SL_RESOURCES}: {res}")
    url = SL_STATIC + pub["fileUrl"]
    (raw / "sl.xlsx").write_bytes(_get(url))
    manifest["sl.xlsx"] = {"url": url, "index": SL_RESOURCES, "downloaded": today,
                           "published": pub.get("lastUpdated")}
    (raw / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


# ---------------------------------------------------------------- parse

def _header_name(cell: str) -> str:
    """Swissmedic headers are 'German\\n\\nFrench'; keep the German part, single-spaced."""
    return re.sub(r"\s+", " ", cell.split("\n")[0]).strip().rstrip("-")


def table(rows: list[list[str]], first_header: str) -> pd.DataFrame:
    """Turn sheet rows into a frame, starting at the row whose first cell starts with `first_header`."""
    h = next(i for i, r in enumerate(rows) if r and r[0].startswith(first_header))
    cols = [_header_name(c) for c in rows[h]]
    body = [r + [""] * (len(cols) - len(r)) for r in rows[h + 1:] if r and r[0].strip()]
    return pd.DataFrame([r[: len(cols)] for r in body], columns=cols)


def excel_date(v: str) -> dt.date | None:
    """An ISO date (the open register) or an Excel day number (the old Excel lists)."""
    try:
        return dt.date.fromisoformat(str(v).strip())
    except ValueError:
        pass
    try:
        return dt.date(1899, 12, 30) + dt.timedelta(days=int(float(v)))
    except (TypeError, ValueError):
        return None


def normalise_holder(name: str) -> str:
    """'Sandoz Pharmaceuticals AG' and 'Sandoz Pharmaceuticals (Schweiz) AG' -> same key."""
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    words = [w for w in re.split(r"[^a-z0-9]+", s) if w and w not in LEGAL_SUFFIXES]
    return " ".join(words)


def is_injectable(*names: str) -> bool:
    return any(INJECTABLE.search(n or "") for n in names)


def form_of(name: str) -> str:
    """Swissmedic names read '<brand and strength>, <pharmaceutical form>'. The form can
    itself contain commas ('Injektionslösung (i.m., s.c.)'), so split at the first one."""
    return name.split(",", 1)[1].strip() if "," in name else ""


# ---------------------------------------------------------------- build

def pack_codes(packs: pd.DataFrame) -> pd.Series:
    """8-digit pack code (5-digit authorisation + 3-digit pack), the middle of the GTIN."""
    return packs["Zulassungs-nummer"].str.strip().str.zfill(5) + packs["Packungscode"].str.strip().str.zfill(3)


def packs_frame(packs: pd.DataFrame, extended: pd.DataFrame, comarketing: pd.DataFrame) -> pd.DataFrame:
    """One row per authorised pack with ATC-5, holder, form and flags."""
    p = packs.rename(columns={
        "Zulassungs-nummer": "auth", "Dosisstärke-nummer": "strength", "Bezeichnung des Arzneimittels": "name",
        "Zulassungsinhaberin": "holder", "Heilmittelcode": "category", "ATC-Code": "atc",
        "Erstzul.datum Arzneimittel": "first_auth", "Packungscode": "pack", "Wirkstoff(e)": "substance",
    })[["auth", "strength", "name", "holder", "category", "atc", "first_auth", "pack", "substance"]].copy()
    p["auth"] = p["auth"].str.strip()
    p["atc"] = p["atc"].str.strip().str.upper()

    e = extended.rename(columns={"Zulassungs": "auth", "Zulassungs-": "auth", "Dosisstärke-nummer": "strength",
                                 "Zulassungsart": "auth_type"})
    kind = dict(zip(zip(e["auth"].str.strip(), e["strength"].str.strip()), e["auth_type"]))
    p["auth_type"] = [kind.get((a, s), "") for a, s in zip(p["auth"], p["strength"].str.strip())]

    # Co-marketing list: columns 0-2 base product, 3-5 co-marketing copy.
    cm = comarketing.iloc[:, [0, 3]]
    cm.columns = ["base", "copy"]
    base_of = dict(zip(cm["copy"].str.strip(), cm["base"].str.strip()))
    p["comarketing_of"] = p["auth"].map(base_of).fillna("")

    p["form"] = p["name"].map(form_of)
    # Match the form, not the brand: a brand such as 'Injectafer' or 'Inja' says nothing.
    # A name without a comma has no separate form; then the whole name is all we have.
    p["injectable"] = [is_injectable(f or n) for f, n in zip(p["form"], p["name"])]
    p["holder_key"] = p["holder"].map(normalise_holder)
    p["pack_code"] = p["auth"].str.zfill(5) + p["pack"].str.strip().str.zfill(3)
    return p


def sl_frame(sl: pd.DataFrame, p: pd.DataFrame) -> pd.DataFrame:
    """SL packs with the register's ATC where the pack code matches, else the SL's own ATC."""
    s = sl.rename(columns={
        "Swissmedic Code Packung": "pack_code", "GTIN": "gtin", "Fabrikabgabepreis exkl. MwSt": "fap",
        "Charakteristikum": "char", "ATC-Code": "sl_atc", "gal.Form/Dosierung": "sl_form",
        "Handelsname": "sl_name",
    })[["pack_code", "gtin", "fap", "char", "sl_atc", "sl_form", "sl_name"]].copy()
    s["pack_code"] = s["pack_code"].str.replace(r"\.0$", "", regex=True).str.strip().str.zfill(8)
    s["fap"] = pd.to_numeric(s["fap"], errors="coerce")
    reg_atc = dict(zip(p["pack_code"], p["atc"]))
    reg_auth = dict(zip(p["pack_code"], p["auth"]))
    s["in_register"] = s["pack_code"].isin(reg_atc)
    s["atc"] = [reg_atc.get(c) or a.strip().upper() for c, a in zip(s["pack_code"], s["sl_atc"])]
    s["auth"] = [reg_auth.get(c) or c[:5] for c in s["pack_code"]]
    tags = s["char"].fillna("").str.split(",").map(lambda t: {x.strip() for x in t if x.strip()})
    s["original"] = tags.map(lambda t: "O" in t)
    s["generic"] = tags.map(lambda t: bool(t & {"G", "BioS"}))
    return s


def orig_gen(n_orig: int, n_gen: int, in_sl: bool) -> str | None:
    """Original/generic status of a substance on the SL; None if it has no SL pack.

    BAG sets the SL's 'Charakteristikum' to O (original) or G (generic) only where a
    generic is listed: it decides the 10% vs 40% co-payment. An untagged substance is
    therefore one with no generic on the list, mostly single-source originals and old
    products. That is 'no_generic_listed', not 'unknown'.
    """
    if not in_sl:
        return None
    if n_orig and n_gen:
        return "original_and_generics"
    if n_gen:
        return "generics_only"
    if n_orig:
        return "original_only"
    return "no_generic_listed"


def build(packs: pd.DataFrame, extended: pd.DataFrame, comarketing: pd.DataFrame,
          sl: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """Return (one row per ATC-5 substance, notes on what was dropped)."""
    p = packs_frame(packs, extended, comarketing)
    notes = {"register_packs": len(p)}
    notes["dropped_export_only_packs"] = int((p["auth_type"] == "Exportzulassung").sum())
    p = p[p["auth_type"] != "Exportzulassung"]
    atc5 = p["atc"].str.fullmatch(r"[A-Z]\d\d[A-Z]{2}\d\d")
    notes["dropped_packs_without_atc5"] = int((~atc5).sum())
    notes["dropped_packs_without_atc5_by_length"] = dict(Counter(p.loc[~atc5, "atc"].str.len().astype(str)))
    p = p[atc5]

    # A co-marketing copy is the same product under another name and often another holder;
    # it adds no independent supply when its base product is in the same substance.
    auth_atc = p.groupby("auth")["atc"].first()
    p = p.assign(independent=[not (b and auth_atc.get(b) == a) for b, a in zip(p["comarketing_of"], p["atc"])])

    g = p.groupby("atc")
    out = pd.DataFrame({
        "substance": g["substance"].agg(lambda s: Counter(s).most_common(1)[0][0]),
        "n_authorisations": g["auth"].nunique(),
        "n_holders": g["holder_key"].nunique(),
        "n_holders_independent": p[p["independent"]].groupby("atc")["holder_key"].nunique(),
        "n_packs": g.size(),
        "share_injectable": g["injectable"].mean().round(3),
        "main_category": g["category"].agg(lambda s: Counter(s).most_common(1)[0][0]),
        "first_authorised": g["first_auth"].agg(lambda s: min((d for d in map(excel_date, s) if d), default=None)),
    })
    out["n_holders_independent"] = out["n_holders_independent"].fillna(0).astype(int)

    s = sl_frame(sl, p)
    notes["sl_packs"] = len(s)
    notes["sl_packs_not_in_register"] = int((~s["in_register"]).sum())
    s = s[s["atc"].isin(out.index)]
    notes["sl_packs_used"] = len(s)
    sg = s.groupby("atc")
    out["n_sl_packs"] = sg.size()
    out["n_original_auth"] = s[s["original"]].groupby("atc")["auth"].nunique()
    out["n_generic_auth"] = s[s["generic"]].groupby("atc")["auth"].nunique()
    priced = s[s["fap"] > 0]
    out["min_fap_chf"] = priced.groupby("atc")["fap"].min()
    out["median_fap_chf"] = priced.groupby("atc")["fap"].median().round(2)
    cheapest = priced.sort_values("fap").groupby("atc").first()
    out["min_fap_pack"] = cheapest["sl_name"] + " " + cheapest["sl_form"]
    for c in ["n_sl_packs", "n_original_auth", "n_generic_auth"]:
        out[c] = out[c].fillna(0).astype(int)
    out["in_sl"] = out["n_sl_packs"] > 0
    out["orig_gen"] = [orig_gen(o, g_, i) for o, g_, i in
                       zip(out["n_original_auth"], out["n_generic_auth"], out["in_sl"])]
    out.index.name = "atc"
    return out.reset_index().sort_values("atc").reset_index(drop=True), notes


# ---------------------------------------------------------------- report

FIELDS = ["n_holders", "n_holders_independent", "share_injectable", "orig_gen", "min_fap_chf"]


def coverage(t: pd.DataFrame) -> dict[str, int]:
    cov = {"substances": len(t)}
    for f in FIELDS:
        col = t[f]
        cov[f] = int(col.notna().sum())
    cov["orig_gen_tagged_o_or_g"] = int(t["orig_gen"].isin(
        ["original_only", "original_and_generics", "generics_only"]).sum())
    return cov


def bwl_substances(path: Path = BWL) -> tuple[set[str], set[str], set[str]]:
    """(substances with a BWL report, substances with a report new after the first snapshot,
    8-digit Swissmedic pack codes of the reported packs)."""
    first: dict[str, str] = {}
    atc: dict[str, str] = {}
    packs: set[str] = set()
    with open(path, encoding="utf-8") as f:
        for r in csv.DictReader(f):
            rid = r["product"].rsplit("/", 1)[-1]
            first[rid] = min(first.get(rid, "9999"), r["validFrom"])
            atc[rid] = r["atc"].strip().upper()
            # GTIN = 7680 + 5-digit authorisation + 3-digit pack + check digit; a cell can list several.
            packs |= {g.strip()[4:12] for g in r["gtin"].split(",") if g.strip().startswith("7680")}
    d0 = min(first.values())
    return set(atc.values()), {atc[k] for k, d in first.items() if d > d0}, packs


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--offline", action="store_true", help="use the files already in data/ch/early_warning/raw/")
    args = ap.parse_args(argv)
    t0 = time.perf_counter()
    if not args.offline:
        fetch()
    manifest = json.loads((RAW / "manifest.json").read_text(encoding="utf-8")) \
        if (RAW / "manifest.json").exists() else {}

    reg = swissmedic_ogd.tables(RAW / OGD_ZIP)
    packs, extended, comarketing = reg["packs"], reg["extended"], reg["comarketing"]
    if OGD_ZIP in manifest:
        manifest[OGD_ZIP]["register_as_of"] = reg["stand"]
    sl_rows = read_rows(RAW / "sl.xlsx")
    sl = pd.DataFrame([r + [""] * (len(sl_rows[0]) - len(r)) for r in sl_rows[1:]], columns=sl_rows[0])

    t, notes = build(packs, extended, comarketing, sl)
    OUT.mkdir(parents=True, exist_ok=True)
    t.to_csv(OUT / "structure.csv", index=False, encoding="utf-8")

    cov = coverage(t)
    report = {"coverage": cov, "notes": notes, "sources": manifest}
    if BWL.exists():
        every, new, bwl_packs = bwl_substances()
        have = set(t["atc"])
        register_packs = set(pack_codes(packs))
        report["bwl"] = {
            "substances_reported": len(every), "matched": len(every & have),
            "unmatched": sorted(every - have),
            "substances_new_reports": len(new), "new_matched": len(new & have),
            "new_unmatched": sorted(new - have),
            "new_coverage": coverage(t[t["atc"].isin(new)]),
            "packs_reported": len(bwl_packs), "packs_in_register": len(bwl_packs & register_packs),
        }
    report["seconds"] = round(time.perf_counter() - t0, 1)
    (OUT / "structure_sources.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")

    print(f"{cov['substances']} substances -> {OUT / 'structure.csv'}")
    for k, v in cov.items():
        if k != "substances":
            print(f"  {k:24s} {v:5d}  ({v / cov['substances']:.0%})")
    print("  orig_gen:", dict(Counter(t["orig_gen"].fillna("not_in_sl"))))
    print("notes:", json.dumps(notes))
    if "bwl" in report:
        b = report["bwl"]
        print(f"BWL: {b['matched']}/{b['substances_reported']} reported substances matched; "
              f"{b['new_matched']}/{b['substances_new_reports']} with a new report; "
              f"{b['packs_in_register']}/{b['packs_reported']} reported packs still in the register")
        print("  coverage among the new-report substances:", json.dumps(b["new_coverage"]))
        if b["unmatched"]:
            print("  unmatched:", ", ".join(b["unmatched"]))
    print(f"run time {report['seconds']} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
