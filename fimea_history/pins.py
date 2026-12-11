"""What the daily scoreboard scores, pinned so that later database rows cannot change it.

- the forecasts of onset run 17 and slip run 18, read by run id;
- the shortage snapshot of the day those forecasts were made (3 Dec 2026), read by date, not "the latest";
- the onset inputs for the rule of thumb (pack_index, the same snapshot, signals) from a dump made before the
  first daily ingest (data/fi/dumps/onset-asof-2026-12-03-made-2026-12-08.pkl), because pack_index is rewritten
  by every ingest and has no history.

`read_pinned` takes a `read(sql, params) -> DataFrame` function, so tests can run it on a small SQLite database.
"""
from __future__ import annotations

import os
import pickle
from pathlib import Path

import pandas as pd

from fimea_history import DUMPS

ONSET_RUN = 17
SLIP_RUN = 18
SNAPSHOT_DATE = "2026-12-03"
RUN_DATE = pd.Timestamp(SNAPSHOT_DATE)
# Later of the two runs' model_run.trained_at (UTC), read on 8 Dec 2026; read_pinned checks it against the database.
TRAINED_AT = pd.Timestamp("2026-12-03 14:40:04")
ONSET_INPUTS = Path(os.environ.get("FIMEA_ONSET_INPUTS") or DUMPS / "onset-asof-2026-12-03-made-2026-12-08.pkl")

SQL = {
    "runs": "select id, kind, as_of, trained_at from model_run where id in (%s, %s)",
    "forecast": "select vnr, probability from forecast where run_id = %s",
    "snapshot": "select vnr, start_date, end_date, notified_date, active from shortage_snapshot where snapshot_date = %s",
}


class PinError(RuntimeError):
    pass


def read_pinned(read) -> dict:
    runs = read(SQL["runs"], (ONSET_RUN, SLIP_RUN))
    kinds = dict(zip(runs["id"].astype(int), runs["kind"]))
    if kinds != {ONSET_RUN: "onset", SLIP_RUN: "slip"}:
        raise PinError(f"model_run rows for {ONSET_RUN}/{SLIP_RUN} not as expected: {kinds}")
    trained = {int(i): pd.Timestamp(t).tz_convert("UTC").tz_localize(None) if pd.Timestamp(t).tzinfo else pd.Timestamp(t)
               for i, t in zip(runs["id"], runs["trained_at"])}
    fc = read(SQL["forecast"], (ONSET_RUN,))
    f18 = read(SQL["forecast"], (SLIP_RUN,))
    snap = read(SQL["snapshot"], (SNAPSHOT_DATE,))
    if fc.empty or f18.empty or snap.empty:
        raise PinError(f"empty pinned data: run {ONSET_RUN} {len(fc)}, run {SLIP_RUN} {len(f18)}, snapshot {len(snap)}")
    for c in ("start_date", "end_date", "notified_date"):
        snap[c] = pd.to_datetime(snap[c])
    for f in (fc, f18):
        f["probability"] = f["probability"].astype(float)
    if max(trained.values()).floor("s") != TRAINED_AT:
        raise PinError(f"trained_at of runs {ONSET_RUN}/{SLIP_RUN} changed: {trained}")
    return {"fc": fc, "f18": f18, "snapshot": snap, "trained_at": max(trained.values()), "trained": trained}


def connect():
    """Read-only session. DATABASE_URL / SUPABASE_DB_URL from SHORTCAST_ENV, else the main checkout's .env.
    The URL is never printed."""
    import re
    import psycopg
    from fimea_history import MAIN
    env = Path(os.environ.get("SHORTCAST_ENV") or MAIN / ".env").read_text(encoding="utf-8")
    for key in ("DATABASE_URL", "SUPABASE_DB_URL"):
        m = re.search(rf"^{key}=(.+)$", env, re.M)
        if m:
            c = psycopg.connect(m.group(1).strip().strip('"').strip("'"), prepare_threshold=None, connect_timeout=20,
                                options="-c default_transaction_read_only=on")
            c.execute("set default_transaction_read_only = on")
            return c
    raise PinError("no database URL in .env")


def postgres_reader(conn):
    def read(sql, params):
        cur = conn.execute(sql, params)
        return pd.DataFrame(cur.fetchall(), columns=[d.name for d in cur.description])
    return read


def onset_inputs(path: Path = ONSET_INPUTS):
    """(packs, short, sig) from the frozen dump."""
    if not Path(path).exists():
        raise PinError(f"frozen onset inputs not found: {path}")
    with open(path, "rb") as f:
        packs, short, sig = pickle.load(f)[:3]
    return packs, short, sig


def rule_of_thumb(packs, snapshot, sig) -> pd.DataFrame:
    """The rule of thumb at the run date, as scoring.py defines it (forecast_onset.features, eligible packs)."""
    import sys
    from fimea_history import ROOT
    sys.path.insert(0, str(ROOT / "pipeline"))
    import forecast_onset as fo  # features() only; the script is not run
    ft = fo.features(packs, snapshot, sig, RUN_DATE)
    ft = ft[ft["eligible"]]
    return ft.assign(base=ft.short_same_substance * 1000 + ft.short_same_atc4 * 10 + ft.new30_same_mah)[["vnr", "base"]]
