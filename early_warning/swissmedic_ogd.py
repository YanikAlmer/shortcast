"""Swissmedic's register of authorised medicines from opendata.swiss (open use).

Why not swissmedic.ch: its terms of use (https://www.swissmedic.ch/de/impressum/terms-and-conditions,
"Nutzungsbeschränkungen") forbid reproducing the site's information without express permission,
"insbesondere jegliche Form von automatisierten Abfragen und Speicherung von Informationen
(Scraping/Data Mining)", except for areas meant for automated queries such as RSS feeds. The Excel
lists on the site are not such an area. Swissmedic publishes the same register for machines on the
federal open-data portal instead:

  Dataset   "Daten von Human- und Tierarzneimitteln", ZL172@swissmedic
            https://opendata.swiss/de/dataset/daten-von-human-und-tierarzneimitteln
  Licence   terms_open (opendata.swiss "Open use": free use, also commercial; no attribution required)
  File      https://ogd.swissmedic.cloud/ogd-arzneimittel/Daten/OGD.zip, monthly, as of the last day
            of the previous month (OGD-Export-Datum.XML)

The zip holds one XML file per table. This module turns them into the same three tables the Excel
lists gave, with the Excel column names, so early_warning/structure.py and substances.py build as
before:

  packs        one row per authorised human-medicine pack (Verwendung HAM; product, dosage strength
               and pack all with status Z "zugelassen" or B "befristet"; sample packs, type MU, left
               out). On the export of 30 Nov 2026 this is exactly the Excel list's set of packs
  extended     authorisation type per dosage strength (Hauptzulassung, Exportzulassung, ...)
  comarketing  co-marketing copy -> base product (approval category C with a base number)
"""
from __future__ import annotations

import io
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from collections import defaultdict
from pathlib import Path

import pandas as pd

DATASET = "https://opendata.swiss/de/dataset/daten-von-human-und-tierarzneimitteln"
URL = "https://ogd.swissmedic.cloud/ogd-arzneimittel/Daten/OGD.zip"
LICENCE = "terms_open (opendata.swiss: Open use)"
UA = {"User-Agent": "shortcast early-warning research (register from opendata.swiss)"}
AUTHORISED = {"Z", "B"}   # zugelassen, befristet zugelassen (the Excel list has both)
SAMPLE_PACK = "MU"        # Muster: sample packs, not in the Excel list


def fetch(path: Path, refresh: bool = False) -> Path:
    if refresh or not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(urllib.request.Request(URL, headers=UA), timeout=600) as r:
            body = r.read()
        if not body.startswith(b"PK"):
            raise SystemExit(f"{URL} did not return a zip")
        tmp = path.with_suffix(".part")
        tmp.write_bytes(body)
        tmp.replace(path)
        keep_monthly(path)
    return path


def keep_monthly(path: Path, monthly: Path | None = None) -> Path:
    """Keep a dated copy of a downloaded export: <raw>/monthly/swissmedic_ogd_<export date>.zip.

    The catalogue only ever holds the current month's file, so these copies are the register's history
    (audit fix 6). An existing copy for the same export date is left alone."""
    monthly = monthly or path.parent / "monthly"
    with zipfile.ZipFile(path) as z:
        stand = export_date(z)[:10]
    out = monthly / f"swissmedic_ogd_{stand}.zip"
    if not out.exists():
        monthly.mkdir(parents=True, exist_ok=True)
        tmp = out.with_suffix(".part")
        tmp.write_bytes(path.read_bytes())
        tmp.replace(out)
    return out


def records(z: zipfile.ZipFile, name: str):
    """Flat records (dicts of child text) of one XML file in the zip."""
    with z.open(name) as f:
        for _, el in ET.iterparse(io.BufferedReader(f)):
            if len(el) and all(len(c) == 0 for c in el):
                yield {c.tag.rsplit("}", 1)[-1]: (c.text or "").strip() for c in el}
                el.clear()


def frame(z: zipfile.ZipFile, name: str) -> pd.DataFrame:
    """All records of one file; records without an authorisation number (file headers) are dropped."""
    df = pd.DataFrame(list(records(z, name))).fillna("")
    return df[df.get("ZULASSUNGSNUMMER", pd.Series("", index=df.index)) != ""].reset_index(drop=True)


def export_date(z: zipfile.ZipFile) -> str:
    return next(records(z, "OGD-Export-Datum.XML"))["EXPORT_DATUM"]


def codes(z: zipfile.ZipFile, list_name: str) -> dict[str, str]:
    """German text of one code list in OGD-User-Defined-Codes.XML."""
    return {r["CODE_VALUE"]: r.get("BESCHREIBUNG_1", "") for r in records(z, "OGD-User-Defined-Codes.XML")
            if r.get("USER_DEFINED_CODE") == list_name and r.get("SPRACH_CODE") == "D"}


ACTIVE = "WIRKS"   # an active substance
SALT = "WIZUS"     # the line after an active substance: the same substance as its salt, or the base it corresponds to


def declarations(z: zipfile.ZipFile, keep: set[tuple[str, str]]) -> dict[tuple[str, str], list[dict]]:
    """The declared active substances per (authorisation, dosage strength), in declaration order (component,
    then line). One entry per active substance: `substance` its first Latin/INN synonym, `component` the
    component it is in (powder and solvent are two components), `amount` its own (MENGE, MENGEN_EINHEIT) or
    None, and `salts` the amounts of the salt lines that follow it. An amount is the text the register gives;
    the file does not say what it refers to (a tablet, a millilitre, the whole container)."""
    name: dict[str, str] = {}
    for r in records(z, "OGD-Stoff-Synonyme.XML"):
        name.setdefault(r.get("STOFF_ID", ""), r.get("STOFFSYNONYM", ""))
    lines: dict[tuple[str, str], list[tuple]] = defaultdict(list)
    for r in records(z, "OGD-Deklarationen.XML"):
        key = (r.get("ZULASSUNGSNUMMER", ""), r.get("SEQUENZNUMMER", ""))
        if r.get("STOFFKATEGORIE") in (ACTIVE, SALT) and key in keep:
            lines[key].append((int(r.get("KOMPONENTENNUMMER") or 0), int(r.get("SORTIERUNG_ZEILENNUMMER") or 0),
                               r["STOFFKATEGORIE"], name.get(r.get("STOFF_ID", ""), ""),
                               (r.get("MENGE") or "").strip(), (r.get("MENGEN_EINHEIT") or "").strip()))
    out: dict[tuple[str, str], list[dict]] = {}
    for key, ls in lines.items():
        actives: list[dict] = []
        for comp, _, cat, n, amount, unit in sorted(ls):
            if cat == ACTIVE:
                actives.append({"substance": n, "component": comp, "amount": (amount, unit) if amount else None, "salts": []})
            elif actives and actives[-1]["component"] == comp and amount:
                actives[-1]["salts"].append((amount, unit))
        if actives:
            out[key] = actives
    return out


def substances_text(z: zipfile.ZipFile, keep: set[tuple[str, str]],
                    declared: dict[tuple[str, str], list[dict]] | None = None) -> dict[tuple[str, str], str]:
    """Active substances per (authorisation, dosage strength), in declaration order, by their first
    Latin/INN synonym: the "Wirkstoff(e)" column of the Excel list."""
    declared = declarations(z, keep) if declared is None else declared
    out = {}
    for key, actives in declared.items():
        seen: list[str] = []
        for a in actives:
            if a["substance"] and a["substance"] not in seen:
                seen.append(a["substance"])
        out[key] = ", ".join(seen)
    return out


def tables(path: Path, with_substances: bool = True) -> dict:
    """packs, extended and comarketing frames with the Excel lists' column names, plus the date. `declared`:
    the declared active substances with their amounts per (authorisation, dosage strength) (declarations());
    `units`: the register's text for each unit code ('UG' -> 'µg')."""
    with zipfile.ZipFile(path) as z:
        prod = frame(z, "OGD-Praeparate.XML")
        seq = frame(z, "OGD-Sequenzen.XML")
        pack = frame(z, "OGD-Packungen.XML")
        holders = {r["PARTNER_NR"]: r.get("FIRMENNAME", "") for r in records(z, "OGD-Adressen.XML") if "PARTNER_NR" in r}
        tp = codes(z, "TP_CODE")
        ma_type = codes(z, "MA_TYPE")
        units = codes(z, "UNIT")
        stand = export_date(z)
        prod = prod[(prod.VERWENDUNG == "HAM") & prod.ZULASSUNGSSTATUS.isin(AUTHORISED)]
        seq = seq[seq.ZULASSUNGSSTATUS.isin(AUTHORISED)]
        pack = pack[pack.ZULASSUNGSSTATUS.isin(AUTHORISED) & (pack.PACKUNGSTYP != SAMPLE_PACK)]
        m = (pack.merge(seq, on=["ZULASSUNGSNUMMER", "SEQUENZNUMMER"], suffixes=("", "_seq"))
                 .merge(prod, on="ZULASSUNGSNUMMER", suffixes=("", "_prod")))
        keep = set(zip(m.ZULASSUNGSNUMMER, m.SEQUENZNUMMER))
        declared = declarations(z, keep) if with_substances else {}
        wirk = substances_text(z, keep, declared)

    packs = pd.DataFrame({
        "Zulassungs-nummer": m.ZULASSUNGSNUMMER,
        "Dosisstärke-nummer": m.SEQUENZNUMMER,
        "Bezeichnung des Arzneimittels": m.SEQUENZNAME,
        "Zulassungsinhaberin": m.ZULASSUNGSINHABERIN.map(holders).fillna(""),
        "Heilmittelcode": m.HEILMITTEL_CODE.map(tp).fillna(m.HEILMITTEL_CODE),
        "ATC-Code": m.ATC_CODE,
        "Erstzul.datum Arzneimittel": m.ERSTZULASSUNGSDATUM,
        "Packungscode": m.PACKUNGSCODE,
        "Wirkstoff(e)": [wirk.get(k, "") for k in zip(m.ZULASSUNGSNUMMER, m.SEQUENZNUMMER)],
    }).reset_index(drop=True)
    s = seq[seq.ZULASSUNGSNUMMER.isin(set(prod.ZULASSUNGSNUMMER))]
    extended = pd.DataFrame({"Zulassungs": s.ZULASSUNGSNUMMER, "Dosisstärke-nummer": s.SEQUENZNUMMER,
                             "Zulassungsart": s.ZULASSUNGSART.map(ma_type).fillna(s.ZULASSUNGSART)}).reset_index(drop=True)
    cm = prod[(prod.ZULASSUNGSKATEGORIE == "C") & (prod.BASIS_ZULASSUNGSNUMMER != "")]
    comarketing = pd.DataFrame({"base": cm.BASIS_ZULASSUNGSNUMMER, "b1": "", "b2": "",
                                "copy": cm.ZULASSUNGSNUMMER, "c1": "", "c2": ""}).reset_index(drop=True)
    return {"packs": packs, "extended": extended, "comarketing": comarketing, "stand": stand, "declared": declared,
            "units": units}


def register_codes(path: Path) -> set[str]:
    """ATC codes of all authorised human-medicine packs."""
    t = tables(path, with_substances=False)["packs"]
    return {a.strip() for a in t["ATC-Code"] if a and a.strip()}


if __name__ == "__main__":
    # Monthly copy (make ch-register-monthly): download this month's export and keep a dated copy.
    # --keep-only: keep a dated copy of the zip already in data/ch/early_warning/raw/, no download.
    import sys
    raw = Path(__file__).resolve().parent.parent / "data" / "ch" / "early_warning" / "raw"
    if "--data" in sys.argv:
        raw = Path(sys.argv[sys.argv.index("--data") + 1]) / "ch" / "early_warning" / "raw"
    zp = raw / "swissmedic_ogd.zip"
    if "--keep-only" not in sys.argv:
        fetch(zp, refresh=True)
    kept = keep_monthly(zp)
    print(f"{zp.name}: export of {kept.stem.rsplit('_', 1)[-1]}, dated copy {kept}")
