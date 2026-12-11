"""Save today's copy of BfArM's shortage list, so a German history starts to exist.

BfArM's file only holds reports that are open today; ended ones drop out. One copy a day keeps them.
Writes data/ch/abroad/de/bfarm_<YYYY-MM-DD>.csv byte for byte as served (Latin-1, ';'-separated) and
leaves an existing copy for the same day alone. data/ is not in git: back the folder up.

Run: .venv/Scripts/python -m early_warning.fetch_bfarm      (or: make bfarm-copy)

Not scheduled. To run it daily:
  Windows:  schtasks /Create /SC DAILY /ST 07:00 /TN shortcast-bfarm-copy
              /TR "cmd /c cd /d <repo> && .venv\\Scripts\\python -m early_warning.fetch_bfarm"
  Linux:    crontab -e  ->  0 7 * * *  cd <repo> && .venv/bin/python -m early_warning.fetch_bfarm
"""
from __future__ import annotations

import datetime as dt
import sys
import urllib.request

from early_warning.abroad import DIR, URL, chains, read_copy

UA = {"User-Agent": "shortcast early-warning research (daily copy of the public shortage list)"}


def main() -> int:
    DIR.mkdir(parents=True, exist_ok=True)
    out = DIR / f"bfarm_{dt.date.today().isoformat()}.csv"
    if out.exists() and out.stat().st_size > 0:
        print(f"{out.name} exists; nothing to do")
        return 0
    with urllib.request.urlopen(urllib.request.Request(URL, headers=UA), timeout=120) as r:
        body = r.read()
    if not body.startswith(b"PZN;"):
        print("unexpected response, not saved", file=sys.stderr)
        return 1
    tmp = out.with_suffix(".part")
    tmp.write_bytes(body)
    tmp.replace(out)
    c = chains(read_copy(out))
    print(f"{out.name}: {len(body) // 1024} KB, {c.chain.nunique()} report chains, {c.atc.nunique()} ATC-5 codes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
