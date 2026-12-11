"""Parse a Pharmaca Fennica product page into shortage records.

Dates are parsed in code, never by an LLM. Every record keeps the verbatim
line it came from (rule R1: citation required).

A page looks like this (Finnish):

    ### Saatavuushäiriö
    Ei saatavilla                      <- "not available": the short packages
    KETIPINOR depottabletti
    - 50 mg 100 fol 08.12.2025 - 19.04.2027
    Saatavilla                         <- "available": alternatives, ignored here
    ...
    ## Yhteystiedot                    <- contact: the marketing company
    ORION OYJ ORION PHARMA
"""
from __future__ import annotations

import re
from dataclasses import dataclass, asdict
from datetime import date

DATE = r"(\d{2})\.(\d{2})\.(\d{4})"
PKG_LINE = re.compile(rf"^[-*]\s*(?P<pkg>.+?)\s*{DATE}\s*-\s*(?:{DATE})?\s*$")


@dataclass
class ShortLine:
    product: str  # e.g. "KETIPINOR depottabletti"
    package: str  # e.g. "50 mg 100 fol"
    start: str | None  # ISO date
    end: str | None  # ISO date (the company's own estimate)
    quote: str  # verbatim source line

    @property
    def key(self) -> str:
        return norm(self.product) + "|" + norm(self.package)

    def to_dict(self) -> dict:
        d = asdict(self)
        d["key"] = self.key
        return d


def norm(s: str) -> str:
    return re.sub(r"\s+", "", s).lower()


def _iso(d: str, m: str, y: str) -> str:
    return date(int(y), int(m), int(d)).isoformat()


def parse_page(text: str) -> dict:
    """Return {"has_shortage", "lines": [ShortLine], "company", "brand"}."""
    lines = [ln.strip() for ln in text.splitlines()]
    has_shortage = any("Saatavuushäiriö" in ln for ln in lines[:40])
    out: list[ShortLine] = []
    in_short = False
    product = ""
    stop = ("Saatavilla", "Vaihtokelpoisia", "Lääkeyritys", "Muut samaa", "Saman valmisteen")
    for ln in lines:
        if ln.strip("*_ ") == "Ei saatavilla":
            in_short = True
            continue
        if not in_short or not ln:
            continue
        if ln.startswith(stop) or ln.startswith("#"):
            in_short = False
            continue
        m = PKG_LINE.match(ln)
        if m:
            g = m.groups()
            start = _iso(g[1], g[2], g[3])
            end = _iso(g[4], g[5], g[6]) if g[4] else None
            out.append(ShortLine(product, m.group("pkg").strip(), start, end, ln))
        elif not ln.startswith(("-", "*")):
            product = ln
    company = None
    for i, ln in enumerate(lines):
        if "Yhteystiedot" in ln:
            company = next((x for x in lines[i + 1 :] if x), None)
            break
    brand = out[0].product.split()[0].upper() if out else None
    return {"has_shortage": has_shortage, "lines": out, "company": company, "brand": brand,
            **parse_alternatives(lines)}


ALT_SAME = "Saman valmisteen"  # other packs of the same product / interchangeable products
ALT_SUBSTANCE = "Muut samaa"  # other products with the same active substance
ALT_NONE = "Vaihtokelpoisia"  # "no interchangeable or same-substance products available"


def parse_alternatives(lines: list[str]) -> dict:
    """Count the available alternatives Pharmaca Fennica lists next to a shortage.

    Returns None counts when the page has no alternatives block (e.g. an old excerpt).
    """
    section = None
    seen = False
    counts = {"interchangeable": 0, "same_substance": 0}
    after_saatavilla = False
    for ln in lines:
        s = ln.strip()
        if s.startswith("Saatavilla"):
            after_saatavilla = True
            continue
        if not after_saatavilla:
            continue
        if s.startswith(ALT_NONE):
            seen = True
            section = None
        elif s.startswith(ALT_SAME):
            seen, section = True, "interchangeable"
        elif s.startswith(ALT_SUBSTANCE):
            seen, section = True, "same_substance"
        elif s.startswith(("#", "Lääkeyritys", "Halutessasi", "---")) or "Yhteystiedot" in s:
            break
        elif section and s and not s.startswith(("-", "*")):
            counts[section] += 1
    if not seen:
        return {"alt_interchangeable": None, "alt_same_substance": None}
    return {"alt_interchangeable": counts["interchangeable"], "alt_same_substance": counts["same_substance"]}


def excerpt(text: str) -> str:
    """Keep only what parse_page needs: the shortage block, the alternatives block
    and the company line.

    Snapshots are committed to a public repo, so we store this excerpt, not the
    whole product monograph.
    """
    lines = text.splitlines()
    keep: list[str] = []
    in_short = in_alt = False
    for ln in lines:
        s = ln.strip()
        if "Saatavuushäiriö" in s or s.startswith("# "):
            keep.append(ln)
        elif s.strip("*_ ") == "Ei saatavilla":
            in_short = True
            keep.append(ln)
        elif in_short:
            if s.startswith(("Saatavilla", "Vaihtokelpoisia", "Lääkeyritys", "Muut samaa", "Saman valmisteen", "#")):
                in_short = False
                in_alt = True
                keep.append("Saatavilla")
                if not s.startswith("Saatavilla"):
                    keep.append(ln)
            else:
                keep.append(ln)
        elif in_alt:
            # the alternatives block: product names and packs only, a few lines
            if s.startswith(("#", "Lääkeyritys", "Halutessasi", "---")) or "Yhteystiedot" in s:
                in_alt = False
            else:
                keep.append(ln)
    for i, ln in enumerate(lines):
        if "Yhteystiedot" in ln:
            company = next((x for x in lines[i + 1:] if x.strip()), "")
            keep += ["", "## Yhteystiedot", "", company]
            break
    return "\n".join(keep)
