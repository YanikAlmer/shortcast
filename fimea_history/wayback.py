"""Backfill older copies of Fimea's shortage file from the Internet Archive.

Lists the captures with the CDX API and downloads each raw capture (the `id_` form of the URL, which returns the
file as archived, without the Wayback toolbar). Polite by design: one request at a time, at least MIN_GAP seconds
apart, a plain client name, and it stops after MAX_ERRORS errors in a row or on any 403/429 (no retry around a block).
Files go to data/fi/fimea/wayback/<timestamp>.txt (not in git); fimea_history/manifests/wayback.csv (in git) records
capture time, SHA-256, size and row count. A capture already on disk with the manifest's SHA-256 is not fetched again.

Run:  .venv/Scripts/python -m fimea_history.wayback            (add --list to only print the capture list)
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from fimea_history import URL, USER_AGENT, WAYBACK, WAYBACK_MANIFEST
from fimea_history.parse import check_header, looks_like_file, parse, sha256

CDX = "https://web.archive.org/cdx/search/cdx?url={url}&output=json&fl=timestamp,statuscode,digest&filter=statuscode:200"
RAW = "https://web.archive.org/web/{ts}id_/{url}"
MIN_GAP = 2.5
MAX_ERRORS = 3
FIELDS = ["timestamp", "file", "bytes", "rows", "sha256", "header_diff"]


class Polite:
    """One request at a time with a minimum gap between them."""

    def __init__(self, gap: float = MIN_GAP):
        self.gap, self.last = gap, 0.0

    def get(self, url: str) -> bytes:
        wait = self.last + self.gap - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=120) as r:
                return r.read()
        finally:
            self.last = time.monotonic()


def captures(http: Polite) -> list[str]:
    rows = json.loads(http.get(CDX.format(url=URL.split("://", 1)[1])) or b"[]")
    return sorted({r[0] for r in rows[1:] if r[1] == "200"})


def read_manifest(path: Path = WAYBACK_MANIFEST) -> dict[str, dict]:
    if not path.exists():
        return {}
    with path.open(newline="", encoding="utf-8") as f:
        return {r["timestamp"]: r for r in csv.DictReader(f)}


def write_manifest(rows: dict[str, dict], path: Path = WAYBACK_MANIFEST) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        for ts in sorted(rows):
            w.writerow({k: rows[ts].get(k, "") for k in FIELDS})


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", action="store_true", help="print the capture list and stop")
    a = ap.parse_args()
    http = Polite()
    stamps = captures(http)
    print(f"{len(stamps)} captures: {stamps[0] if stamps else '-'} .. {stamps[-1] if stamps else '-'}")
    if a.list:
        print("\n".join(stamps))
        return 0
    WAYBACK.mkdir(parents=True, exist_ok=True)
    man = read_manifest()
    errors = 0
    for ts in stamps:
        out = WAYBACK / f"{ts}.txt"
        if out.exists() and ts in man and sha256(out.read_bytes()) == man[ts]["sha256"]:
            continue
        try:
            body = http.get(RAW.format(ts=ts, url=URL))
        except urllib.error.HTTPError as e:
            print(f"{ts}: HTTP {e.code}", file=sys.stderr)
            if e.code in (403, 429):
                print("blocked or rate-limited: stopping, not retrying", file=sys.stderr)
                break
            errors += 1
        except (urllib.error.URLError, TimeoutError) as e:
            print(f"{ts}: {e}", file=sys.stderr)
            errors += 1
        else:
            if not looks_like_file(body):
                print(f"{ts}: not the shortage file, skipped", file=sys.stderr)
                errors += 1
            else:
                errors = 0
                out.write_bytes(body)
                man[ts] = {"timestamp": ts, "file": out.name, "bytes": len(body), "rows": len(parse(body)),
                           "sha256": sha256(body), "header_diff": " | ".join(check_header(body))}
                write_manifest(man)
                print(f"{ts}: {len(body)} bytes, {man[ts]['rows']} rows")
        if errors >= MAX_ERRORS:
            print(f"{MAX_ERRORS} errors in a row: stopping", file=sys.stderr)
            break
    write_manifest(man)
    print(f"manifest: {len(man)} captures on record")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
