"""The official passage each ladder step rests on.

The legal basis of a step does not change from pack to pack, so nobody searches for it: the rules attach it to
every step of that kind from this table (`checked`), for the agent and the workflow alike. The workflow also
uses the table for its `import` and `magistral` steps, which need a quote to stay in a plan; the agent has to
find such a quote itself with search_guidance. Each entry names a chunk of the rules assistant's corpus by id and a quote. The
quote is checked word for word against the chunk's text when it is used (rag/quotes.py); an entry that no
longer matches the corpus is left out and reported, never shown.

These are the passages the rules assistant found (rag/README.md, "What the corpus says"). A pharmacist has not
confirmed that they are the right basis for each step.
"""
from __future__ import annotations

import json
from functools import lru_cache

CIRCULAR = "bag-rs-engpass.de:2#0"
CITATIONS: dict[str, list[tuple[str, str]]] = {
    "same_substance_pack": [
        (CIRCULAR, "Abgabe einer in der Schweiz zugelassenen und in der SL aufgeführten Alternative (anderes Präparat "
                   "mit gleichem Wirkstoff, andere Dosisstärke, andere Packungsgrösse oder geeignete "
                   "Darreichungsform, alternatives Arzneimittel)."),
        # Paragraph 1 is quoted too because it holds 52a's condition (on the SL, cheaper), which this step does not check.
        ("kvg.de:art_52_a#0", "Sind mehrere Arzneimittel mit gleicher Wirkstoffzusammensetzung auf der Spezialitätenliste "
                              "aufgeführt, so können Apotheker oder Apothekerinnen bei gleicher medizinischer Eignung für "
                              "die versicherte Person ein preisgünstigeres Arzneimittel abgeben"),
        ("kvg.de:art_52_a#0", "Ersetzt die abgebende Person das verschriebene durch ein preisgünstigeres Arzneimittel, "
                              "so informiert sie die verschreibende Person darüber."),
    ],
    "other_strength_or_form": [
        (CIRCULAR, "Abgabe einer in der Schweiz zugelassenen und in der SL aufgeführten Alternative (anderes Präparat "
                   "mit gleichem Wirkstoff, andere Dosisstärke, andere Packungsgrösse oder geeignete "
                   "Darreichungsform, alternatives Arzneimittel)."),
    ],
    "partial_quantity": [
        ("bag-rs-engpass.de:4.1#0", "Es wird empfohlen, dass Leistungserbringer von den Arzneimitteln mit diesen "
                                    "Wirkstoffen Teilmengen abgeben."),
        ("bag-rs-engpass.de:4.1#0", "Die Abgabe von Teilmengen sowie deren Vergütung ist im Folgemonat nach Streichung "
                                    "eines Wirkstoffes von der Liste noch möglich."),
    ],
    "import": [
        (CIRCULAR, "Abgabe eines importierten Arzneimittels, sofern ein Import heilmittelrechtlich erlaubt ist und das "
                   "importierte Arzneimittel innert der angemessenen und notwendigen Frist zur Verfügung steht"),
        # Art. 49 AMBV's condition for an import, so the step is not read as open beside an authorised pack.
        ("ambv.de:art_49#0", "in der Schweiz kein alternativ einsetzbares Arzneimittel zugelassen ist"),
        ("ambv.de:art_49#0", "ein alternativ einsetzbares Arzneimittel in der Schweiz zugelassen, aber auf dem "
                             "schweizerischen Markt nicht erhältlich ist"),
    ],
    "magistral": [
        (CIRCULAR, "Herstellung einer Magistralrezeptur (vgl. Regelungen in der ALT)."),
    ],
}
# A pack to compare by hand is, at worst, another strength of the same substance: the circular's step 1 again (ARC-128).
CITATIONS["not_comparable"] = CITATIONS["other_strength_or_form"]


@lru_cache(maxsize=1)
def _chunks() -> dict[str, dict]:
    from resolver.data import data_root
    want = {cid for entries in CITATIONS.values() for cid, _ in entries}
    out = {}
    with open(data_root() / "ch" / "rag" / "chunks.jsonl", encoding="utf-8") as f:
        for line in f:
            if any(w in line for w in want):
                c = json.loads(line)
                if c["id"] in want:
                    out[c["id"]] = c
    return out


def passages() -> list[dict]:
    """The cited chunks in the shape search_guidance returns passages (full text: the workflow shows them to no
    model, so nothing is cut)."""
    return [{"id": c["id"], "where": c["context"], "publisher": c.get("publisher") or "", "date": c.get("doc_date") or "",
             "url": c["url"], "text": c["text"]} for c in _chunks().values()]


def for_kind(kind: str) -> list[dict]:
    return [{"passage": cid, "quote": q} for cid, q in CITATIONS.get(kind, [])]


def verify() -> list[str]:
    """Entries whose quote is not word for word in its chunk (empty when all are)."""
    from rag.quotes import quote_in_text
    chunks = _chunks()
    return [f"{kind}: {cid}" for kind, entries in CITATIONS.items() for cid, q in entries
            if cid not in chunks or not quote_in_text(q, chunks[cid]["text"])]


def checked(kind: str) -> list[dict]:
    """The step kind's official basis, each quote checked word for word against its chunk now. An entry that
    fails is left out."""
    from rag.quotes import quote_in_text
    chunks = _chunks()
    out = []
    for cid, q in CITATIONS.get(kind, []):
        c = chunks.get(cid)
        if c and quote_in_text(q, c["text"]):
            out.append({"quote": q, "passage": cid, "where": c["context"], "publisher": c.get("publisher") or "",
                        "date": c.get("doc_date") or "", "url": c["url"]})
    return out
