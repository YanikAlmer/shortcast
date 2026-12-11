"""Standing scoreboard: the published onset run 17 and slip run 18 against every copy of Fimea's file captured
after the run was trained. Print-only; writes nothing. Metric definitions: fimea_history/scoring.py (frozen).

usage: python -m fimea_history.scoreboard <onset.pkl> <slip.pkl>
  dumps from docs/course/model_audit_fi/onset_dump.py and slip_dump.py (read-only session). The onset dump holds
  run 17 and the database's 3 Dec snapshot, the base file both runs were made from.
"""
from __future__ import annotations

import json
import pickle
import sys
import warnings

import pandas as pd

from fimea_history import ROOT
from fimea_history.history import copies
from fimea_history.meter import Meter
from fimea_history.parse import read
from fimea_history import scoring

warnings.filterwarnings("ignore")
# trained_at of the runs, read from model_run through a read-only session on 8 Dec 2026 (UTC)
RUNS = {"onset": (17, pd.Timestamp("2026-12-03 14:34:17")), "slip": (18, pd.Timestamp("2026-12-03 14:40:04"))}
RUN_DATE = pd.Timestamp("2026-12-03")


def main() -> int:
    if len(sys.argv) < 3:
        print(__doc__)
        return 2
    with Meter("scoreboard"):
        sys.path.insert(0, str(ROOT / "pipeline"))
        import forecast_onset as fo  # features() only
        packs, short, sig, via, fc = pickle.load(open(sys.argv[1], "rb"))
        f18 = pickle.load(open(sys.argv[2], "rb"))[0]
        ft = fo.features(packs, short, sig, RUN_DATE)
        ft = ft[ft["eligible"]]
        rule = ft.assign(base=ft.short_same_substance * 1000 + ft.short_same_atc4 * 10 + ft.new30_same_mah)[["vnr", "base"]]
        base = short.rename(columns={"end_date": "end"})[["vnr", "end"]]
        base_vnr = set(base.vnr)
        later = [c for c in copies() if c.captured > max(t for _, t in RUNS.values())]
        print(f"base file: database snapshot of {RUN_DATE.date()} ({len(base)} rows); copies captured after the runs: {len(later)}")
        ever: set = set()
        for c in later:
            d = read(c.path)
            ever |= set(d.vnr)
            o = scoring.onset(fc, rule, base_vnr, set(d.vnr), ever)
            s = scoring.slip(f18, base, d)
            print(f"\n=== copy as_of {c.as_of.date()} (captured {c.captured} UTC, {c.source}, {len(d)} rows)")
            print("onset run 17:", json.dumps(o))
            print("slip run 18: ", json.dumps(s))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
