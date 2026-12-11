"""BWL's shortage lists from before the LINDAS cube (12 Jun 2026): archived copies of the Excel list.

Until spring 2026 BWL published the open reports as an Excel file on the page "Aktuelle
Versorgungsstörungen" (first "AZM_Publikation Versorgungsengpässe.xlsx", from late 2025
"<date>-Publikation Versorgungsstörungen.xlsx"), plus a separate list for vaccines. Each file
is a cross-section: the reports open on its stand date. There is no closing date in any of them.
BWL itself keeps no older copy online, and the cube holds nothing before 12 Jun 2026
(docs/course/bwl-history.md). The Internet Archive holds 16 distinct files (Apr 2022 – Apr 2026).

  --download   list the captures with the Internet Archive's CDX API (one request) and download
               each distinct file once (by IA's SHA-1 digest) into data/ch/bwl_history/archive/
               <capture date>.xlsx, with manifest.json. Stops at the first non-200 answer.
  (default)    parse every file in the manifest with early_warning/xlsx.py into
               data/ch/bwl_history/archive_rows.csv (one row per report per list) and print counts.

Run: .venv/Scripts/python -m predict_ch.fetch_bwl_history [--download] [--data <main checkout>/data]
"""
from __future__ import annotations

import base64
import csv
import datetime as dt
import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path

from early_warning.xlsx import read_rows

ROOT = Path(__file__).resolve().parent.parent
CDX = ("http://web.archive.org/cdx/search/cdx?url=bwl.admin.ch&matchType=domain&output=json"
       "&fl=timestamp,original,mimetype,statuscode,digest,length&filter=original:.*%5B.%5Dxlsx.*")
UA = {"User-Agent": "shortcast predict_ch.fetch_bwl_history (course project; one-off archive copy)"}
EXCEL_EPOCH = dt.date(1899, 12, 30)
COLUMNS = ["file", "kind", "capture", "stand", "row", "pub", "updated", "pharmacode", "gtin", "atc", "product",
           "start", "expected_raw", "expected", "expected_kind", "remark", "key"]


# ───────────────────────── download ─────────────────────────

def _get(url: str, timeout: int = 180) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        if r.status != 200:
            raise SystemExit(f"{url}: HTTP {r.status}; stopping")
        return r.read()


def list_files(cdx_rows: list[list[str]]) -> list[dict]:
    """The distinct BWL shortage lists among the CDX rows: first good capture of each digest."""
    seen: dict[str, dict] = {}
    for ts, orig, mime, status, digest, _ in sorted(cdx_rows):
        if status != "200" or not mime.startswith("application/vnd.openxml") or "Versorgungs" not in orig:
            continue
        if digest in seen:
            continue
        lang = re.search(r"/dam/(?:bwl/)?(de|fr|it|en)/", orig)
        seen[digest] = {"capture": ts, "original": orig, "ia_digest_sha1_b32": digest,
                        "kind": "vaccines" if "Impfstoffe" in orig else "drugs",
                        "lang": lang.group(1) if lang else ""}
    return sorted(seen.values(), key=lambda m: m["capture"])


def download(out: Path) -> list[dict]:
    out.mkdir(parents=True, exist_ok=True)
    try:
        rows = json.loads(_get(CDX, timeout=300))[1:]
    except urllib.error.HTTPError as e:
        raise SystemExit(f"CDX: HTTP {e.code}; try again later (no retry here)")
    manifest = []
    for m in list_files(rows):
        day = f"{m['capture'][:4]}-{m['capture'][4:6]}-{m['capture'][6:8]}"
        name = f"{day}.xlsx" if m["kind"] == "drugs" else f"{day}_vaccines.xlsx"
        if any(x["file"] == name for x in manifest):
            name = name.replace(".xlsx", f"_{m['lang']}.xlsx")
        body = _get(f"http://web.archive.org/web/{m['capture']}id_/{m['original']}")
        sha = base64.b32encode(hashlib.sha1(body).digest()).decode()
        (out / name).write_bytes(body)
        manifest.append({"file": name, **m, "digest_ok": sha == m["ia_digest_sha1_b32"], "bytes": len(body),
                         "wayback": f"https://web.archive.org/web/{m['capture']}/{m['original']}"})
        time.sleep(2)
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False), encoding="utf-8")
    return manifest


# ───────────────────────── parse ─────────────────────────

def as_date(v: str) -> str:
    """An Excel serial or dd.mm.yyyy as ISO date; '' otherwise."""
    v = (v or "").strip()
    if re.fullmatch(r"\d{5}(\.0+)?", v):
        return (EXCEL_EPOCH + dt.timedelta(days=int(float(v)))).isoformat()
    m = re.fullmatch(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", v)
    if m:
        try:
            return dt.date(int(m[3]), int(m[2]), int(m[1])).isoformat()
        except ValueError:
            return ""
    return ""


MONTHS = {"jan": 1, "feb": 2, "mär": 3, "mar": 3, "apr": 4, "mai": 5, "may": 5, "jun": 6, "jul": 7, "aug": 8,
          "sep": 9, "okt": 10, "oct": 10, "nov": 11, "dez": 12, "dec": 12}


def _month_end(y: int, m: int) -> dt.date:
    return (dt.date(y + (m == 12), m % 12 + 1, 1) - dt.timedelta(days=1))


def expected(v: str) -> tuple[str, str]:
    """BWL's 'expected duration' as (date, kind). kind: date | month | quarter | year | withdrawal | unknown.

    A month, quarter or year is read as its last day: the announced 'back by' moment."""
    raw = (v or "").strip()
    d = as_date(raw)
    if d:
        return d, "date"
    low = raw.lower()
    if re.search(r"definiti|vertriebsunterbruch|marktr", low):
        return "", "withdrawal"
    m = re.fullmatch(r"q([1-4])\s*(\d{4})", low)
    if m:
        return _month_end(int(m[2]), int(m[1]) * 3).isoformat(), "quarter"
    m = re.search(r"([a-zäé]{3})[a-zäéû]*\b.*?(\d{4})", low)
    if m and m[1] in MONTHS:
        return _month_end(int(m[2]), MONTHS[m[1]]).isoformat(), "month"
    if re.fullmatch(r"\d{4}", low):
        return dt.date(int(low), 12, 31).isoformat(), "year"
    return "", "unknown"


def parse_file(path: Path, meta: dict) -> list[dict]:
    rows = read_rows(path)
    hdr = next(i for i, r in enumerate(rows) if sum(1 for c in r if c) >= 5)
    head = [c.lower() for c in rows[hdr]]
    key_col = "gtin" if any(c.startswith("gtin") for c in head) else "pharmacode"
    stand = next((as_date(c) for r in rows[:hdr] for c in r if as_date(c)), "")
    out = []
    for n, r in enumerate(rows[hdr + 1:], start=hdr + 2):
        r = (r + [""] * 11)[:11]
        pub, key, atc = as_date(r[0]), r[2].strip(), r[3].strip().upper()
        if not pub or not (key or atc):                    # footnotes, blank lines
            continue
        exp, kind = expected(r[6])
        start = as_date(r[5])
        ident = re.sub(r"\.0+$", "", key)
        out.append({"file": path.name, "kind": meta["kind"], "capture": meta["capture"][:8], "stand": stand, "row": n,
                    "pub": pub, "updated": as_date(r[1]),
                    "pharmacode": ident if key_col == "pharmacode" else "", "gtin": ident if key_col == "gtin" else "",
                    "atc": atc, "product": r[4].strip(), "start": start, "expected_raw": r[6].strip(),
                    "expected": exp, "expected_kind": kind, "remark": r[7].strip(),
                    "key": f"{key_col}:{ident}|{start}" if ident else f"atc:{atc}|{r[4].strip()}|{start}"})
    return out


def parse_all(archive: Path) -> list[dict]:
    manifest = json.loads((archive / "manifest.json").read_text(encoding="utf-8"))
    rows: list[dict] = []
    for m in manifest:
        rows += parse_file(archive / m["file"], m)
    return rows


def summary(rows: list[dict], units: set[str] | None = None) -> dict:
    """Counts for docs/course/bwl-history.md: lists, distinct reports, years, fields, joins."""
    reports: dict[str, dict] = {}
    for r in rows:
        rep = reports.setdefault(r["key"], {**r, "lists": set()})
        rep["lists"].add(r["file"])
    drugs = [r for r in reports.values() if r["kind"] == "drugs"]
    out = {
        "lists": dict(Counter(r["file"] for r in rows)),
        "stand_dates": sorted({r["stand"] for r in rows}),
        "report_rows": len(rows), "distinct_reports": len(reports), "distinct_drug_reports": len(drugs),
        "by_key": dict(Counter(k.split(":", 1)[0] for k in reports)),
        "start_years": dict(sorted(Counter(r["start"][:4] for r in reports.values() if r["start"]).items())),
        "with_start": sum(1 for r in reports.values() if r["start"]),
        "expected_kind": dict(Counter(r["expected_kind"] for r in reports.values())),
        "with_closing_date": 0,
        "in_one_list_only": sum(1 for r in reports.values() if len(r["lists"]) == 1),
        "distinct_atc": len({r["atc"] for r in reports.values() if r["atc"]}),
    }
    if units is not None:
        atcs = {r["atc"] for r in reports.values() if r["atc"]}
        out["atc_in_notifiable_units"] = len(atcs & units)
        out["reports_with_unit_atc"] = sum(1 for r in reports.values() if r["atc"] in units)
    return out


def write_rows(rows: list[dict], path: Path) -> None:
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    data = Path(argv[argv.index("--data") + 1]) if "--data" in argv else ROOT / "data"
    base = data / "ch" / "bwl_history"
    archive = base / "archive"
    if "--download" in argv:
        man = download(archive)
        print(f"{len(man)} files, digests ok: {sum(m['digest_ok'] for m in man)}")
    rows = parse_all(archive)
    write_rows(rows, base / "archive_rows.csv")
    from early_warning import substances
    units = {u["atc"] for u in substances.load()}
    print(json.dumps(summary(rows, units), indent=1, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
