"""Daily scoreboard in one command: today's copy, the pinned forecasts, the frozen metrics, one log row per copy.

    .venv/Scripts/python -m fimea_history.daily          (or: make fimea-scoreboard)

1. Fetch today's copy of Fimea's shortage file into data/fi/fimea/daily/ unless one for today is stored.
2. For every copy captured after the runs were trained whose date is not yet in the log: read the pinned inputs
   through a read-only database session (fimea_history/pins.py: onset run 17, slip run 18, the 3 Dec snapshot),
   score with fimea_history/scoring.py unchanged, and append one row to fimea_history/scoreboard_log.csv.
   A date already in the log is never scored again, so running twice on one day adds nothing, and later snapshots
   or later model runs in the database cannot change a row.

Safe unattended: no prompt; exit 0 when there is nothing to do; exit 1 with one line "fimea-scoreboard: ERROR ..."
on stderr when the download, the database or the scoring fails. Writes nothing to the database.
Options: --no-fetch (score what is stored), --dry-run (print rows, do not append).
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import sys
import warnings
from pathlib import Path

import pandas as pd

from fimea_history import DAILY, scoring
from fimea_history.history import copies
from fimea_history.parse import read as read_copy
from fimea_history import pins

warnings.filterwarnings("ignore")
LOG = Path(__file__).resolve().parent / "scoreboard_log.csv"
SCORING_SHA = hashlib.sha256((Path(__file__).resolve().parent / "scoring.py").read_bytes().replace(b"\r\n", b"\n")).hexdigest()[:12]
FIELDS = ["file_date", "available_on", "captured_utc", "source", "days_since_forecast",
          "onset_run", "onset_packs", "new_shortages", "new_cumulative",
          "low_new", "low_packs", "watch_new", "watch_packs", "high_new", "high_packs",
          "auc_model", "auc_model_lo", "auc_model_hi", "auc_rule", "auc_diff_lo", "auc_diff_hi",
          "top100_model", "top100_rule", "top100_random",
          "slip_run", "slip_listed", "slip_ended", "slip_moved_gt14", "slip_auc", "slip_auc_lo", "slip_auc_hi",
          "slip_flagged", "slip_flagged_moved", "scoring_sha256", "logged_at"]


def log(msg: str, err: bool = False) -> None:
    print(f"fimea-scoreboard: {'ERROR ' if err else ''}{msg}", file=sys.stderr if err else sys.stdout, flush=True)


def read_log(path: Path = LOG) -> list[dict]:
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def append_rows(rows: list[dict], path: Path = LOG) -> int:
    """Append rows whose file_date is not in the log yet. Returns how many were added."""
    have = {r["file_date"] for r in read_log(path)}
    new = [r for r in rows if r["file_date"] not in have]
    if not new:
        return 0
    first = not path.exists()
    with path.open("a", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        if first:
            w.writeheader()
        for r in sorted(new, key=lambda r: r["file_date"]):
            w.writerow({k: r.get(k, "") for k in FIELDS})
    return len(new)


def pending(cs, trained_at: pd.Timestamp, path: Path = LOG):
    have = {r["file_date"] for r in read_log(path)}
    return [c for c in cs if c.captured > trained_at and str(c.as_of.date()) not in have]


def score_copy(c, frame: pd.DataFrame, p: dict, rule: pd.DataFrame, ever: set) -> dict:
    base = p["snapshot"].rename(columns={"end_date": "end"})[["vnr", "end"]]
    o = scoring.onset(p["fc"], rule, set(base.vnr), set(frame.vnr), ever)
    s = scoring.slip(p["f18"], base, frame)
    lv = {l["level"].split()[0].lower(): l for l in o["levels"]}
    r3 = lambda x: "" if x is None else round(float(x), 3)
    return {
        "file_date": str(c.as_of.date()), "available_on": str((c.as_of + pd.Timedelta(days=1)).date()),
        "captured_utc": c.captured.strftime("%Y-%m-%d %H:%M:%S"), "source": c.source,
        "days_since_forecast": (c.as_of + pd.Timedelta(days=1) - pins.RUN_DATE).days,
        "onset_run": pins.ONSET_RUN, "onset_packs": o["packs"], "new_shortages": o["new_shortages_forecast_packs"],
        "new_cumulative": o.get("cumulative_new_forecast_packs", ""),
        **{f"{k}_new": lv[k]["new"] for k in ("low", "watch", "high")},
        **{f"{k}_packs": lv[k]["packs"] for k in ("low", "watch", "high")},
        "auc_model": r3(o.get("auc")), "auc_model_lo": r3((o.get("auc_range") or [None])[0]),
        "auc_model_hi": r3((o.get("auc_range") or [None, None])[1]), "auc_rule": r3(o.get("auc_rule")),
        "auc_diff_lo": r3((o.get("auc_minus_rule_range") or [None])[0]),
        "auc_diff_hi": r3((o.get("auc_minus_rule_range") or [None, None])[1]),
        "top100_model": o.get("top100", ""), "top100_rule": o.get("top100_rule", ""), "top100_random": o.get("top100_random", ""),
        "slip_run": pins.SLIP_RUN, "slip_listed": s["still_listed"], "slip_ended": s["dropped"], "slip_moved_gt14": s["moved_gt14"],
        "slip_auc": r3(s.get("auc")), "slip_auc_lo": r3((s.get("auc_range") or [None])[0]),
        "slip_auc_hi": r3((s.get("auc_range") or [None, None])[1]),
        "slip_flagged": s.get("flagged", ""), "slip_flagged_moved": s.get("flagged_moved", ""),
        "scoring_sha256": SCORING_SHA, "logged_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M:%S"),
    }


def compute_rows(cs, p: dict, rule: pd.DataFrame, path: Path = LOG) -> list[dict]:
    """Rows for the copies not yet in the log. `ever` (cumulative new packs) runs over all copies after the runs."""
    todo = {id(c) for c in pending(cs, p["trained_at"], path)}
    rows, ever = [], set()
    for c in [c for c in cs if c.captured > p["trained_at"]]:
        frame = read_copy(c.path)
        ever |= set(frame.vnr)
        if id(c) in todo:
            rows.append(score_copy(c, frame, p, rule, ever))
    return rows


def fetch_today() -> str:
    from fimea_history import fetch
    today = dt.date.today().isoformat()
    if list(DAILY.glob(f"{today}*.txt")):
        return f"today's copy ({today}) already stored"
    rc = fetch.main()
    if rc != 0:
        raise RuntimeError("download returned an unexpected file")
    return "fetched today's copy"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-fetch", action="store_true")
    ap.add_argument("--dry-run", action="store_true", help="print the rows, do not append them")
    a = ap.parse_args(argv)
    if not a.no_fetch:
        try:
            log(fetch_today())
        except Exception as e:  # network, HTTP, disk
            log(f"download failed: {type(e).__name__}: {e}", err=True)
            return 1
    cs = copies()
    # cheap check before touching the database: anything captured after 3 Dec 14:40 UTC not yet logged?
    if not pending(cs, pins.TRAINED_AT):
        log(f"nothing new to score; log has {len(read_log())} rows")
        return 0
    try:
        with pins.connect() as conn:  # read-only session (default_transaction_read_only = on)
            p = pins.read_pinned(pins.postgres_reader(conn))
    except pins.PinError as e:
        log(f"database failed: {e}", err=True)
        return 1
    except Exception as e:  # connection errors can name the host: print the type and SQLSTATE only
        log(f"database failed: {type(e).__name__} {getattr(e, 'sqlstate', '') or ''}".rstrip(), err=True)
        return 1
    try:
        packs, short, sig = pins.onset_inputs()
        if set(short.vnr) != set(p["snapshot"].vnr):
            raise pins.PinError("frozen onset inputs do not hold the pinned 3 Dec snapshot")
        rule = pins.rule_of_thumb(packs, p["snapshot"], sig)
        rows = compute_rows(cs, p, rule)
    except Exception as e:
        log(f"scoring failed: {type(e).__name__}: {e}", err=True)
        return 1
    for r in rows:
        log(f"{r['file_date']}: {r['new_shortages']} new shortages (Low {r['low_new']}/{r['low_packs']}, Watch "
            f"{r['watch_new']}/{r['watch_packs']}, High {r['high_new']}/{r['high_packs']}), AUC {r['auc_model']} vs rule "
            f"{r['auc_rule']}; slip {r['slip_moved_gt14']} of {r['slip_listed']} moved >14 d, AUC {r['slip_auc']}")
    if a.dry_run:
        log(f"dry run: {len(rows)} rows not appended")
        return 0
    log(f"appended {append_rows(rows)} rows to {LOG.name}; log has {len(read_log())} rows")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
