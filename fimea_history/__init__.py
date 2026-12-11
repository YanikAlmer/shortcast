"""Fimea shortage file history (ARC-89): dated copies of Fimea's open shortage file, an Internet Archive backfill,
a per-pack history table, label measurements and a scoreboard for the published forecasts.

Everything here reads files and, for the scoreboard, a read-only database session. Nothing writes to the database.

Data: Fimea, "Saatavuushäiriöt" (medicine availability disruptions), open data, CC BY 4.0,
https://data.pilvi.fimea.fi/avoin-data/Saatavuushairiot.txt. Each copy's release date and time is the capture
time in its file name (our own copies) or in the Internet Archive timestamp (backfill).
"""
from __future__ import annotations

import os
from pathlib import Path

URL = "https://data.pilvi.fimea.fi/avoin-data/Saatavuushairiot.txt"
ROOT = Path(__file__).resolve().parent.parent


def main_checkout(root: Path = ROOT) -> Path:
    """The main checkout of this repository. In a git worktree `.git` is a file pointing into the main checkout's
    .git/worktrees/<name>; there is one data archive for all worktrees, in the main checkout."""
    g = root / ".git"
    if g.is_file():
        line = g.read_text(encoding="utf-8").strip()
        if line.startswith("gitdir:"):
            gitdir = Path(line.split(":", 1)[1].strip())
            if gitdir.parent.name == "worktrees":
                return gitdir.parent.parent.parent
    return root


MAIN = main_checkout()
# One archive: FIMEA_DATA if set, else data/fi/fimea in the main checkout (also when run from a worktree).
DATA = Path(os.environ.get("FIMEA_DATA") or MAIN / "data" / "fi" / "fimea")
DUMPS = DATA.parent / "dumps"
# pipeline/ingest_fimea.py keeps its own dated download of the same file in data/fimea/<date>/Saatavuushairiot.txt
INGEST = Path(os.environ.get("FIMEA_INGEST_DATA") or MAIN / "data" / "fimea")
DAILY = DATA / "daily"
WAYBACK = DATA / "wayback"
MANIFESTS = Path(__file__).resolve().parent / "manifests"
DAILY_MANIFEST = MANIFESTS / "daily.csv"
WAYBACK_MANIFEST = MANIFESTS / "wayback.csv"

# A plain, honest client name: what it is and why, no person, e-mail or project name.
USER_AGENT = "python-urllib/3 (research script; keeps a dated copy of a public open-data file)"
