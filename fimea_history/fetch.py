"""Save today's copy of Fimea's shortage file.

Fimea drops a shortage from the file when it ends, so one copy a day is the only way to keep the history.
Writes data/fi/fimea/daily/YYYY-MM-DD.txt byte for byte as served. If a copy for the same day exists and differs,
the new one is kept next to it as YYYY-MM-DD_HHMMSS.txt; an identical copy is not saved twice. Every saved copy gets
a line in fimea_history/manifests/daily.csv (date, file, bytes, rows, SHA-256, Fimea's Last-Modified time).
data/ is not in git: back the folder up.

Run:  .venv/Scripts/python -m fimea_history.fetch

Not scheduled. To run it daily (the user's step):
  Windows:  schtasks /Create /SC DAILY /ST 07:00 /TN fimea-daily-copy
              /TR "cmd /c cd /d <repo> && .venv\\Scripts\\python -m fimea_history.fetch"
  Linux:    crontab -e  ->  0 7 * * *  cd <repo> && .venv/bin/python -m fimea_history.fetch
Then commit fimea_history/manifests/daily.csv now and then.

Data: Fimea open data, CC BY 4.0 (licensor Fimea, material "Saatavuushairiot.txt", release time = Last-Modified).
"""
from __future__ import annotations

import csv
import datetime as dt
import sys
import urllib.request
from pathlib import Path

from fimea_history import DAILY, DAILY_MANIFEST, URL, USER_AGENT
from fimea_history.parse import looks_like_file, parse, sha256

FIELDS = ["date", "file", "bytes", "rows", "sha256", "last_modified", "fetched_at"]


def manifest_rows(path: Path = DAILY_MANIFEST) -> list[dict]:
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def append_manifest(row: dict, path: Path = DAILY_MANIFEST) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    new = not path.exists()
    with path.open("a", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        if new:
            w.writeheader()
        w.writerow({k: row.get(k, "") for k in FIELDS})


def store(body: bytes, now: dt.datetime, last_modified: str = "", folder: Path = DAILY,
          manifest: Path = DAILY_MANIFEST) -> tuple[Path | None, str]:
    """Save `body` as today's copy. Returns (path or None, message). Never overwrites a different file."""
    if not looks_like_file(body):
        return None, "unexpected response, not saved"
    folder.mkdir(parents=True, exist_ok=True)
    day = now.date().isoformat()
    digest = sha256(body)
    same_day = sorted(folder.glob(f"{day}*.txt"))
    for p in same_day:
        if sha256(p.read_bytes()) == digest:
            return None, f"{p.name} already holds this file; nothing to do"
    out = folder / f"{day}.txt"
    if out.exists():
        out = folder / f"{day}_{now.strftime('%H%M%S')}.txt"
    tmp = out.with_suffix(".part")
    tmp.write_bytes(body)
    tmp.replace(out)
    rows = len(parse(body))
    append_manifest({"date": day, "file": out.name, "bytes": len(body), "rows": rows, "sha256": digest,
                     "last_modified": last_modified, "fetched_at": now.astimezone().isoformat(timespec="seconds")}, manifest)
    return out, f"{out.name}: {len(body)} bytes, {rows} rows, sha256 {digest[:12]}, Last-Modified {last_modified}"


def main() -> int:
    req = urllib.request.Request(URL, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as r:
        body = r.read()
        last_modified = r.headers.get("Last-Modified", "")
    out, msg = store(body, dt.datetime.now(), last_modified)
    print(msg, file=sys.stderr if out is None and msg.startswith("unexpected") else sys.stdout)
    return 1 if msg.startswith("unexpected") else 0


if __name__ == "__main__":
    raise SystemExit(main())
