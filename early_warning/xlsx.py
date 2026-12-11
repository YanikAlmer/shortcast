"""Read the first sheet of an .xlsx file with the standard library only.

Swissmedic and BAG publish plain one-sheet Excel lists. This avoids adding openpyxl
to the environment for that one job.
"""
from __future__ import annotations

import re
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


def _col(ref: str) -> int:
    n = 0
    for ch in re.match(r"[A-Z]+", ref).group(0):
        n = n * 26 + ord(ch) - 64
    return n - 1


def read_rows(path: str | Path, sheet: int = 0) -> list[list[str]]:
    """All rows of one sheet as lists of strings ('' for empty cells)."""
    with zipfile.ZipFile(path) as z:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall("m:si", NS):
                shared.append("".join(t.text or "" for t in si.iter(f"{{{NS['m']}}}t")))
        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rid = wb.findall("m:sheets/m:sheet", NS)[sheet].get(REL)
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        target = next(r.get("Target") for r in rels if r.get("Id") == rid)
        target = target.lstrip("/")
        if not target.startswith("xl/"):
            target = "xl/" + target
        root = ET.fromstring(z.read(target))
    rows: list[list[str]] = []
    for row in root.iter(f"{{{NS['m']}}}row"):
        out: list[str] = []
        for c in row.findall("m:c", NS):
            i = _col(c.get("r"))
            t = c.get("t")
            if t == "inlineStr":
                v = "".join(x.text or "" for x in c.iter(f"{{{NS['m']}}}t"))
            else:
                node = c.find("m:v", NS)
                v = node.text if node is not None and node.text is not None else ""
                if t == "s" and v != "":
                    v = shared[int(v)]
            out.extend([""] * (i - len(out)))
            out.append(v.strip())
        rows.append(out)
    return rows
