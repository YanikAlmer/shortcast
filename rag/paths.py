"""Where things live. Code is in this checkout; data and secrets are in the main checkout.

A git worktree has no `.env` and no `data/`, so both are looked up in the main checkout (the parent of the
shared git directory). `RAG_DATA` overrides the data directory.
"""
from __future__ import annotations

import os
import subprocess
from functools import lru_cache
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
MANIFEST = HERE / "corpus.csv"


@lru_cache(maxsize=1)
def main_checkout() -> Path:
    """The main checkout: this one, or the one a worktree belongs to."""
    try:
        common = subprocess.run(
            ["git", "-c", "safe.directory=*", "-C", str(ROOT), "rev-parse", "--path-format=absolute", "--git-common-dir"],
            capture_output=True, text=True, timeout=10).stdout.strip()
        if common:
            return Path(common).parent
    except (OSError, subprocess.SubprocessError):
        pass
    return ROOT


def data_dir() -> Path:
    return Path(os.environ["RAG_DATA"]) if os.environ.get("RAG_DATA") else main_checkout() / "data" / "ch" / "rag"


def raw_dir() -> Path:
    return data_dir() / "raw"


@lru_cache(maxsize=1)
def env_file() -> dict[str, str]:
    """KEY=value pairs of the nearest .env (this checkout, then the main one). Values are never printed."""
    for f in (ROOT / ".env", main_checkout() / ".env"):
        if f.is_file():
            out = {}
            for line in f.read_text(encoding="utf-8", errors="replace").splitlines():
                if "=" in line and not line.lstrip().startswith("#"):
                    k, v = line.split("=", 1)
                    out[k.strip()] = v.strip().strip("\"'")
            return out
    return {}


def setting(name: str, default: str | None = None) -> str | None:
    """An environment variable, else the same name in .env."""
    return os.environ.get(name) or env_file().get(name) or default
