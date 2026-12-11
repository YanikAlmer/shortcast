"""Parse one copy of Fimea's shortage file into a tidy frame.

Today's columns (checked on every copy, see `check_header`):
  VNR; Voimassa (K = in force, E = announced but not yet started); SaatavuushairioAlkupaiva (start);
  SaatavuushairioLoppupaiva (announced end); Ilmoituspaiva (notification date); Muokkauspaiva (modified); Yritys (company)
"""
from __future__ import annotations

import csv
import hashlib
import io
from pathlib import Path

import pandas as pd

EXPECTED = ["VNR", "Voimassa", "SaatavuushairioAlkupaiva", "SaatavuushairioLoppupaiva", "Ilmoituspaiva",
            "Muokkauspaiva", "Yritys"]
NAMES = {"VNR": "vnr", "Voimassa": "in_force", "SaatavuushairioAlkupaiva": "start", "SaatavuushairioLoppupaiva": "end",
         "Ilmoituspaiva": "notified", "Muokkauspaiva": "modified", "Yritys": "company"}
DATES = ("start", "end", "notified", "modified")


class FormatError(ValueError):
    pass


def decode(body: bytes) -> str:
    for enc in ("utf-8-sig", "cp1252"):
        try:
            return body.decode(enc)
        except UnicodeDecodeError:
            continue
    raise FormatError("not UTF-8 or cp1252")


def header(body: bytes) -> list[str]:
    first = decode(body).splitlines()[0] if body else ""
    return next(csv.reader([first], delimiter=";")) if first else []


def check_header(body: bytes) -> list[str]:
    """Return the differences from today's column list ([] when identical)."""
    h = header(body)
    if h == EXPECTED:
        return []
    return [f"missing {c}" for c in EXPECTED if c not in h] + [f"extra {c}" for c in h if c not in EXPECTED] + \
        ([f"order {h}"] if set(h) == set(EXPECTED) else [])


def sha256(body: bytes) -> str:
    return hashlib.sha256(body).hexdigest()


def parse(body: bytes) -> pd.DataFrame:
    """One row per line of the file. Raises FormatError if the file is not the shortage file."""
    h = header(body)
    if not {"VNR", "SaatavuushairioAlkupaiva", "SaatavuushairioLoppupaiva"} <= set(h):
        raise FormatError(f"unexpected header {h[:8]}")
    rows = list(csv.DictReader(io.StringIO(decode(body)), delimiter=";"))
    df = pd.DataFrame(rows, columns=h).rename(columns=NAMES)
    for c in NAMES.values():
        if c not in df:
            df[c] = None
    df = df[list(NAMES.values())]
    df["vnr"] = df["vnr"].astype(str).str.strip().str.zfill(6)
    df["company"] = df["company"].fillna("").astype(str).str.strip().replace("", None)
    df["in_force"] = df["in_force"].fillna("").astype(str).str.strip().str.upper()
    df["not_started"] = df["in_force"].eq("E")
    for c in DATES:
        df[c] = pd.to_datetime(df[c].replace("", None), errors="coerce")
    return df.reset_index(drop=True)


def read(path: Path) -> pd.DataFrame:
    return parse(Path(path).read_bytes())


def looks_like_file(body: bytes) -> bool:
    try:
        return bool(body) and "VNR" in header(body)
    except FormatError:
        return False
