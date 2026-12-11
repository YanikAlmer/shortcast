"""Which copy of BWL's data the models read.

  data/ch/bwl/frozen-2026-12-06/   the cube as downloaded on 6 Dec 2026, never written again. Every backtest
                                   on record (predict_ch/README.md, early_warning/README.md,
                                   docs/course/model-audit-switzerland.md) was computed on it. Default.
  data/ch/bwl/                     the running copy that predict_ch.fetch_bwl merges each day's download
                                   into (it never drops an observation). The live stock-up list, the
                                   resolver and the prospective layer 2b scoring need this one.
  data/ch/bwl/daily/<date>/        each day's download as it came (gzip).

Choose with the environment variable BWL_DATA: unset or "frozen" (default), "live", or a directory.
"""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FROZEN_ON = "2026-12-06"
FROZEN_NAME = f"frozen-{FROZEN_ON}"


def live_dir(data: Path | None = None) -> Path:
    return (data or ROOT / "data") / "ch" / "bwl"


def frozen_dir(data: Path | None = None) -> Path:
    return live_dir(data) / FROZEN_NAME


def bwl_dir(data: Path | None = None) -> Path:
    choice = os.environ.get("BWL_DATA", "frozen").strip() or "frozen"
    if choice == "frozen":
        return frozen_dir(data)
    if choice == "live":
        return live_dir(data)
    return Path(choice)
