"""A small made-up Snapshot for the unit tests: no files, no database, no network."""
from __future__ import annotations

import datetime as dt

import pandas as pd

from predict_ch.tests.tables import CAL, SCORES
from resolver.data import Snapshot

DAY = dt.date(2026, 12, 6)
TARGET = "7680000000011"       # Examplin 500 mg film tablets, on BWL's list
SAME = "7680000000028"         # same strength and form, other holder
SAME_IT = "7680000000035"      # same strength, the same form named in Italian (resolver/forms.py knows it)
OTHER = "7680000000042"        # 250 mg
NO_STRENGTH = "7680000000059"  # name gives no strength
LISTED = "7680000000066"       # same strength and form, on BWL's list itself
FOREIGN = "7680000000073"      # another substance
BACK = "7680000000080"         # BWL reports it back
PARTIAL = "7680000000097"       # on BWL's partial-quantity list, no BWL report
UNMAPPED = "7680000000103"      # same strength, a form name the table does not know
PARTIAL_ATC = "J01CA04"


def _pack(gtin, name, atc, strength, form, holder, substance):
    return {"gtin": gtin, "auth_no": gtin[4:9], "seq_no": "1", "pack_code": gtin[9:12], "name": name,
            "pack_size": "20 TABL", "substance": substance, "atc": atc, "holder": holder, "form": form,
            "strength": strength, "dispensing": "A", "form_key": form.lower(), "holder_key": holder.lower(),
            "family": gtin[4:9]}


def _report(rid, gtin, status, remark, start="2026-11-01", expected="2027-02-01"):
    return {"rid": rid, "gtin": gtin, "status": status, "remark": remark, "atc": "J01XX99", "name": "EXAMPLIN",
            "start": pd.Timestamp(start), "expected": pd.Timestamp(expected) if expected else pd.NaT,
            "updated": pd.Timestamp("2026-12-01"), "validFrom": pd.Timestamp(DAY), "obs": f"https://example.org/obs/{rid}"}


def snapshot(remark: str = "Die Versorgung des Marktes erfolgt mit Pflichtlagerware / marché alimenté grâce aux stocks obligatoires / x") -> Snapshot:
    reg = pd.DataFrame([
        _pack(TARGET, "Examplin 500 mg, Filmtabletten", "J01XX99", "500 mg", "Filmtabletten", "Alpha AG", "examplinum"),
        _pack(SAME, "Examplin Beta 500, Filmtabletten", "J01XX99", "500 mg", "Filmtabletten", "Beta AG", "examplinum"),
        _pack(SAME_IT, "Examplag 500 mg, compresse rivestite con film", "J01XX99", "500 mg", "compresse rivestite con film", "Gamma SA", "examplinum"),
        _pack(OTHER, "Examplin Beta 250, Filmtabletten", "J01XX99", "250 mg", "Filmtabletten", "Beta AG", "examplinum"),
        _pack(NO_STRENGTH, "Examplo, Filmtabletten", "J01XX99", None, "Filmtabletten", "Delta AG", "examplinum"),
        _pack(LISTED, "Examplin Epsilon 500 mg, Filmtabletten", "J01XX99", "500 mg", "Filmtabletten", "Epsilon AG", "examplinum"),
        _pack(UNMAPPED, "Examplin Zeta 500 mg, Exampletten", "J01XX99", "500 mg", "Exampletten", "Zeta AG", "examplinum"),
        _pack(FOREIGN, "Otherol 500 mg, Filmtabletten", "J01YY11", "500 mg", "Filmtabletten", "Zeta AG", "clarithromycinum"),
        _pack(BACK, "Backin 10 mg, Tabletten", PARTIAL_ATC, "10 mg", "Tabletten", "Eta AG", "amoxicillinum anhydricum"),
        _pack(PARTIAL, "Partin 10 mg, Tabletten", PARTIAL_ATC, "10 mg", "Tabletten", "Theta AG", "amoxicillinum anhydricum"),
    ])
    open_ = pd.DataFrame([_report("r1", TARGET, "open", remark), _report("r2", LISTED, "open", "In Abklärung / x / y")])
    closed = pd.DataFrame([_report("r3", BACK, "closed", "Wieder lieferbar / à nouveau disponible / z")])
    bwl = pd.concat([open_, closed], ignore_index=True)
    partial = {"entries": {PARTIAL_ATC: f"{PARTIAL_ATC} Amoxicillin"}, "chunk_id": "bwl-teilmengen-liste.de:0#0",
               "title": "Wirkstoffliste Teilmengenabgabe", "url": "https://example.org/list.pdf", "valid_from": "2026-12-01",
               "text": f"Wirkstoffliste Teilmengenabgabe\n▪ {PARTIAL_ATC} Amoxicillin\nStand 01.12.2026"}
    return Snapshot(as_of=DAY, bwl=bwl, bwl_day=DAY, open=open_, closed=closed, register=reg, register_date="2026-11-30",
                    partial=partial, notifiable={"J01XX99"}, backtest=None,
                    _duration=pd.DataFrame({"p30": [0.8], "p90": [0.5]}, index=["r1"]),
                    _calibrated=CAL, _new_report_scores=SCORES)


def tool_calls(snap: Snapshot, gtin: str = TARGET, names=("get_shortage", "find_interchangeable", "check_partial_quantity")) -> list[dict]:
    from resolver import tools
    return [{"id": f"T{n}", "tool": name, "args": {"gtin": gtin}, "ok": True, "result": tools.run_tool(snap, name, {"gtin": gtin})}
            for n, name in enumerate(names, start=1)]


PASSAGE = {"id": "bag-x.de:2#0", "where": "BAG circular > Ziff. 2", "publisher": "BAG", "date": "2025-04-29",
           "url": "https://example.org/rs.pdf",
           "text": "2. Abgabe eines importierten Arzneimittels, sofern ein Import heilmittelrechtlich erlaubt ist. "
                   "3. Herstellung einer Magistralrezeptur (vgl. Regelungen in der ALT)."}


def guidance_call(n: int = 9) -> dict:
    return {"id": f"T{n}", "tool": "search_guidance", "args": {"question": "Import bei Lieferengpass?"}, "ok": True,
            "result": {"found": True, "passages": [PASSAGE]}}


def fake_chunks() -> dict:
    """Stands in for the corpus file behind citations.py: each cited chunk, its text made of the cited quotes."""
    from resolver import citations
    text: dict[str, list[str]] = {}
    for entries in citations.CITATIONS.values():
        for cid, q in entries:
            text.setdefault(cid, []).append(q)
    return {cid: {"id": cid, "context": f"test > {cid}", "publisher": "BAG", "doc_date": "2025-04-29",
                  "url": "https://example.org/doc.pdf", "text": "\n".join(dict.fromkeys(qs))} for cid, qs in text.items()}


def patch_citations():
    """A unittest patcher: citations read fake_chunks() in place of the corpus file."""
    from unittest import mock

    from resolver import citations
    return mock.patch.object(citations, "_chunks", fake_chunks)
