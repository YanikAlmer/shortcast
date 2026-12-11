"""Did the three daily jobs run, and what did they leave behind? Read-only (ARC-111).

    python tools/daily_status.py           # also from a worktree: it reads the main checkout's logs and copies
    python tools/daily_status.py --no-db   # file checks only
    make daily-status

One line per Windows scheduled task (set up 8 Dec 2026, logs appended to data/logs/ in the main checkout):

    fi-daily     06:40  pipeline/ingest_fimea.py, then pipeline/forecast_surge.py   >> data/logs/fi-daily.log
    fimea-copy   07:00  python -m fimea_history.daily                               >> data/logs/fimea-copy.log
    bwl-daily    07:30  python -m predict_ch.fetch_bwl                              >> data/logs/bwl-daily.log

Last run: Task Scheduler's last run time and exit code when it can be read (Windows), else the log file's time.
Failed: a non-zero exit code, an error line in the log after the last line a successful run prints, or no such line
at all. The Fimea copy also fails when its last run left no copy dated that day, or no scoreboard row for that copy.
Left behind: newest data/fimea/<date>/ copy, newest shortage_snapshot date and rows and newest illness forecast
(read-only selects; --no-db skips them), newest data/fi/fimea/daily/<date>.txt and scoreboard_log.csv row,
newest data/ch/bwl/daily/<date>/ with its COMPLETE marker.

One more line, "swiss", gives the age of the newest Swiss stock-up list and plans. No job renews them (ARC-136), so
the line is information only and never changes the exit code.

Exit code 1 when a job's last run failed or is more than a day late (no run in the last 26 hours, or none recorded),
else 0. The database being unreachable is reported on its own line and does not change the exit code.
Standard library only, plus psycopg for the database checks (already in the pipeline's requirements).
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import email.utils
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# A daily job's last run may be up to a day old; two more hours cover "start when available" after the machine
# was asleep and the run time itself. Older than this, the run that was due today has not happened.
MAX_AGE = dt.timedelta(hours=26)
FAILED = re.compile(r"Traceback \(most recent call last\)|\bERROR\b|^\w*(Error|Exception)\b|download failed|nothing saved")
NOT_RUN_YET, RUNNING = 267011, 267009  # Task Scheduler's SCHED_S_TASK_HAS_NOT_RUN and SCHED_S_TASK_RUNNING
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


@dataclass(frozen=True)
class Job:
    name: str
    task: str
    log: str
    ok: re.Pattern  # a line only a successful run prints, as its last step


JOBS = (
    # forecast_surge.py prints its headline after it has written the illness forecast; it runs only if the ingest worked
    Job("fi-daily", "shortcast-fi-daily", "fi-daily.log", re.compile(r"^Walk-forward ")),
    # fimea_history.daily ends with one of these two; fetch's "already holds this file; nothing to do" comes from the
    # download alone (ARC-121) and says nothing about whether the copy was scored
    Job("fimea-copy", "shortcast-fimea-copy", "fimea-copy.log",
        re.compile(r"^fimea-scoreboard: (appended \d+ rows?|nothing new to score)")),
    Job("bwl-daily", "shortcast-bwl-daily", "bwl-daily.log",
        re.compile(r"^daily copy for \S+ exists already|^\d{4}-\d{2}-\d{2}: downloaded ")),
)


def main_checkout(root: Path = ROOT) -> Path:
    """In a git worktree `.git` is a file pointing into <main>/.git/worktrees/<name>; the logs and copies are there."""
    g = root / ".git"
    if g.is_file():
        line = g.read_text(encoding="utf-8").strip()
        if line.startswith("gitdir:"):
            gitdir = Path(line.split(":", 1)[1].strip())
            if gitdir.parent.name == "worktrees":
                return gitdir.parent.parent.parent
    return root


def read_log(path: Path, ok: re.Pattern) -> dict:
    """The log's time and what its last run printed: 'ok', 'failed', 'unknown' (neither marker) or 'missing'."""
    if not path.exists():
        return {"verdict": "missing", "mtime": None}
    mtime = dt.datetime.fromtimestamp(path.stat().st_mtime).astimezone()
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    last_ok = max((i for i, s in enumerate(lines) if ok.search(s)), default=-1)
    last_fail = max((i for i, s in enumerate(lines) if FAILED.search(s)), default=-1)
    verdict = "failed" if last_fail > last_ok else "ok" if last_ok >= 0 else "unknown"
    return {"verdict": verdict, "mtime": mtime, "error": lines[last_fail].strip()[:120] if verdict == "failed" else None}



def scheduler(tasks: list[str]) -> dict:
    """Task Scheduler's last run, last result and next run per task; {} when it cannot be read (not Windows, no access)."""
    if os.name != "nt":
        return {}
    names = ",".join(f"'{t}'" for t in tasks)
    ps = ("$r = foreach ($n in @(" + names + ")) { $i = Get-ScheduledTaskInfo -TaskName $n -ErrorAction SilentlyContinue; "
          "if ($i) { [pscustomobject]@{name=$n; last=$i.LastRunTime.ToString('yyyy-MM-ddTHH:mm:sszzz'); "
          "result=$i.LastTaskResult; next=if ($i.NextRunTime) { $i.NextRunTime.ToString('yyyy-MM-ddTHH:mm:sszzz') } else { $null }} } }; "
          "ConvertTo-Json @($r) -Compress")
    try:
        p = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
                           capture_output=True, text=True, timeout=30)
        rows = json.loads(p.stdout or "[]") if p.returncode == 0 else []
    except (OSError, subprocess.SubprocessError, ValueError):
        return {}
    out = {}
    for r in rows if isinstance(rows, list) else [rows]:
        last = dt.datetime.fromisoformat(r["last"]) if r.get("last") else None
        nxt = dt.datetime.fromisoformat(r["next"]) if r.get("next") else None
        if r.get("result") == NOT_RUN_YET or (last and last.year < 2000):  # never run: Windows reports 30 Nov 1999
            last = None
        out[r["name"]] = {"last": last, "result": r.get("result"), "next": nxt}
    return out


def newest_dir(path: Path, marker: str) -> str | None:
    """Newest <date> subdirectory that holds `marker` (the copy was completed)."""
    if not path.is_dir():
        return None
    days = [p.name for p in path.iterdir() if p.is_dir() and DATE.match(p.name) and (p / marker).exists()]
    return max(days, default=None)


def newest_file(path: Path, suffix: str) -> str | None:
    if not path.is_dir():
        return None
    days = [p.name[: -len(suffix)] for p in path.iterdir() if p.name.endswith(suffix) and DATE.match(p.name[: -len(suffix)])]
    return max(days, default=None)


def copy_as_of(daily: Path, manifest: Path, day: str) -> dt.date:
    """Fimea's date for the newest copy saved on `day`, as fimea_history/history.py dates it (and the scoreboard's
    file_date): the UTC day of the server's Last-Modified time, else the UTC day of (capture time - 23 h 30 min)."""
    name = sorted(p.name for p in daily.glob(f"{day}*.txt"))[-1]
    row = {}
    if manifest.exists():
        with manifest.open(encoding="utf-8", newline="") as f:
            row = next((r for r in csv.DictReader(f) if r.get("file") == name), {})
    if row.get("last_modified"):
        return email.utils.parsedate_to_datetime(row["last_modified"]).astimezone(dt.timezone.utc).date()
    if row.get("fetched_at"):
        t = dt.datetime.fromisoformat(row["fetched_at"])
    else:
        t = dt.datetime.fromtimestamp((daily / name).stat().st_mtime)
    t = (t if t.tzinfo else t.astimezone()).astimezone(dt.timezone.utc)
    return (t - dt.timedelta(hours=23, minutes=30)).date()


def copy_problems(main: Path, daily: Path, last: dt.datetime | None) -> list[str]:
    """A run of the Fimea copy job leaves that day's copy and a scoreboard row for Fimea's date of it."""
    if last is None:
        return []
    newest, run_day = newest_file(daily, ".txt"), last.date().isoformat()
    if newest is None or newest < run_day:
        return [f"no daily copy from the run on {run_day} (newest {newest or 'none'})"]
    as_of = copy_as_of(daily, main / "fimea_history" / "manifests" / "daily.csv", newest).isoformat()
    log = main / "fimea_history" / "scoreboard_log.csv"
    dates = set()
    if log.exists():
        with log.open(encoding="utf-8", newline="") as f:
            dates = {r.get("file_date") for r in csv.DictReader(f)}
    return [] if as_of in dates else [f"no scoreboard row for the copy {newest} (Fimea file of {as_of})"]


def scoreboard_row(path: Path) -> str:
    if not path.exists():
        return "no scoreboard log"
    with path.open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    if not rows:
        return "scoreboard log empty"
    r = rows[-1]
    return f"scoreboard row for {r.get('file_date')} (logged {r.get('logged_at')})"


def database_url(main: Path) -> str | None:
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    env = main / ".env"
    if env.exists():
        m = re.search(r"^DATABASE_URL=(.+)$", env.read_text(encoding="utf-8"), re.M)
        if m:
            return m.group(1).strip().strip('"').strip("'")
    return None


SNAPSHOT_SQL = ("select snapshot_date, count(*) from shortage_snapshot "
                "where snapshot_date = (select max(snapshot_date) from shortage_snapshot) group by snapshot_date")
ILLNESS_SQL = ("select r.id, r.as_of, max(f.last_complete_week), min(f.forecast_start), max(f.forecast_end) "
               "from model_run r join illness_forecast f on f.run_id = r.id "
               "where r.id = (select max(run_id) from illness_forecast) group by r.id, r.as_of")
# Nothing schedules the Swiss stock-up list or the resolver's plans (ARC-136): their age is printed, never judged.
SWISS_SQL = "select (select max(as_of) from ch_stockup_run), (select max(as_of) from ch_resolver_run)"


def database_facts(url: str) -> dict:
    """Three selects in a read-only session. Raises when the database cannot be reached. A database without the
    Swiss tables gives no Swiss facts."""
    import psycopg
    with psycopg.connect(url, connect_timeout=10, prepare_threshold=None,
                         options="-c default_transaction_read_only=on") as conn:
        conn.execute("set default_transaction_read_only = on")
        snap = conn.execute(SNAPSHOT_SQL).fetchone()
        ill = conn.execute(ILLNESS_SQL).fetchone()
        try:
            swiss = conn.execute(SWISS_SQL).fetchone()
        except psycopg.Error:  # no ch_ tables in this database
            swiss = None
    return {"snapshot": snap, "illness": ill, "swiss": swiss}


def describe_db(facts: dict) -> str:
    snap, ill = facts.get("snapshot"), facts.get("illness")
    s = f"shortage_snapshot {snap[0]}, {snap[1]} rows" if snap else "shortage_snapshot empty"
    if ill:
        y, w, _ = ill[2].isocalendar()
        s += f"; illness forecast run {ill[0]} as of {ill[1]}, THL week {y}-W{w:02d}, forecast {ill[3]} to {ill[4]}"
    else:
        s += "; no illness forecast"
    return s


def describe_swiss(facts: dict, today: dt.date) -> str:
    """The age of the newest Swiss stock-up list and plans. No job renews them, so this line never fails the check;
    docs/demo-switzerland.md has the order to renew them in."""
    stockup, plans = facts.get("swiss") or (None, None)

    def age(d: dt.date | None) -> str:
        if d is None:
            return "none"
        n = (today - d).days
        return f"as of {d} ({n} day{'' if n == 1 else 's'} old)"
    return (f"swiss       not scheduled; stock-up list {age(stockup)}, plans {age(plans)}; "
            "renew by hand: docs/demo-switzerland.md")


def ago(now: dt.datetime, t: dt.datetime) -> str:
    h = (now - t).total_seconds() / 3600
    return f"{h:.0f} h ago" if h < 48 else f"{h / 24:.1f} days ago"


def check(main: Path, now: dt.datetime, tasks: dict, db) -> tuple[list[str], int]:
    """Status lines and the exit code. `tasks`: scheduler() output; `db`: a callable returning database_facts(), or None."""
    logs = main / "data" / "logs"
    db_line, facts = "database: skipped (--no-db)", None
    if db is not None:
        try:
            facts = db()
            db_line = "database: read-only, 3 selects"
        except Exception as e:  # the message can name the host: print the type only
            db_line = f"database: not reachable ({type(e).__name__}); database checks skipped, file checks above still hold"
    fimea_data = Path(os.environ.get("FIMEA_DATA") or main / "data" / "fi" / "fimea")
    left = {
        "fi-daily": f"Fimea copy data/fimea/{newest_dir(main / 'data' / 'fimea', 'Saatavuushairiot.txt') or '(none)'}"
                    + (f"; {describe_db(facts)}" if facts else ""),
        "fimea-copy": f"Fimea daily copy {newest_file(fimea_data / 'daily', '.txt') or '(none)'}; "
                      + scoreboard_row(main / "fimea_history" / "scoreboard_log.csv"),
        "bwl-daily": f"BWL copy data/ch/bwl/daily/{newest_dir(main / 'data' / 'ch' / 'bwl' / 'daily', 'COMPLETE') or '(none)'}",
    }
    lines, bad = [], 0
    for j in JOBS:
        log, t = read_log(logs / j.log, j.ok), tasks.get(j.task)
        last, source = (t["last"], "Task Scheduler") if t and t["last"] else (log["mtime"], "log time")
        problems = []
        if t and t["last"] and t["result"] not in (0, RUNNING):
            problems.append(f"exit code {t['result']}")
        if log["verdict"] == "failed":
            problems.append(f"log: {log['error']}")
        running = bool(t and t["result"] == RUNNING)
        # A log without the line a finished run prints is not a run, e.g. a job that only said "nothing to do"
        if log["verdict"] == "unknown" and not running:
            problems.append("log: no success line")
        if j.name == "fimea-copy" and not running:
            problems += copy_problems(main, fimea_data / "daily", last)
        late = last is None or now - last > MAX_AGE
        status = "FAILED" if problems else "NO RUN" if last is None else "LATE" if late else "OK"
        bad += status != "OK"
        if last is None:
            when = f"no run recorded (no {j.log}" + (", Task Scheduler: not run yet" if t else "") + ")"
        else:
            when = f"last run {last:%Y-%m-%d %H:%M} ({ago(now, last)}, {source})"
            if late:
                when += ", more than a day late"
        if t and t.get("next"):
            when += f", next {t['next']:%Y-%m-%d %H:%M}"
        result = "; ".join(problems) if problems else {"ok": "log: success", "unknown": "log: no success line",
                                                        "missing": "log: missing"}[log["verdict"]]
        lines.append(f"{j.name:<11} {status:<6} {when}; {result}; left: {left[j.name]}")
    if facts:
        lines.append(describe_swiss(facts, now.date()))
    lines.append(db_line)
    return lines, 1 if bad else 0


def main(argv: list[str] | None = None, now: dt.datetime | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python tools/daily_status.py",
                                 description="Whether each daily job ran, and what it left. Reads only; exit 1 if a job failed or is late.")
    ap.add_argument("--no-db", action="store_true", help="skip the database selects (file checks only)")
    ap.add_argument("--root", type=Path, help="checkout to read (default: the main checkout of this repository)")
    a = ap.parse_args(argv)
    main_dir = a.root or main_checkout()
    url = None if a.no_db else database_url(main_dir)

    def db() -> dict:
        if not url:
            raise LookupError("no DATABASE_URL in the environment or the main checkout's .env")
        return database_facts(url)
    now = now or dt.datetime.now().astimezone()
    lines, code = check(main_dir, now, scheduler([j.task for j in JOBS]), None if a.no_db else db)
    print(f"Daily jobs as of {now:%Y-%m-%d %H:%M} in {main_dir}")
    print("\n".join(lines))
    return code


if __name__ == "__main__":
    sys.exit(main())
