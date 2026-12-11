"""Tests for tools/daily_status.py (ARC-111) on a temporary checkout with made-up logs and copies. No database, no network.

Run: python -m unittest discover -s tools -p "test_*.py"
"""
from __future__ import annotations

import contextlib
import datetime as dt
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.path.dirname(__file__))
import daily_status as ds  # noqa: E402

NOW = dt.datetime(2026, 12, 10, 9, 0).astimezone()

FI_OK = "register ('2026-12-10', '2026-50') substances 4821\nshortages {'rows': 741}\nWalk-forward 2019/20..2026/27: MAE 0.299\n  FI flu x2.08\n"
FIMEA_OK = ("fimea-scoreboard: fetched today's copy\nfimea-scoreboard: 2026-12-09: 3 new shortages\n"
            "fimea-scoreboard: appended 1 rows to scoreboard_log.csv; log has 2 rows\n")
FETCH_SKIP = "2026-12-10.txt already holds this file; nothing to do\n"  # fimea_history.fetch alone, no scoring
BWL_OK = "2026-12-10: downloaded 180 observations over 3 days\n"
TRACEBACK = "Traceback (most recent call last):\n  File \"x.py\", line 1\nConnectionError: boom\n"


class Checkout:
    """A made-up main checkout: logs, Fimea and BWL copies, the scoreboard log."""

    def __init__(self, root: Path):
        self.root = root
        (root / "data" / "logs").mkdir(parents=True)
        for d, marker in (("data/fimea/2026-12-09", "Saatavuushairiot.txt"), ("data/fimea/2026-12-10", "Saatavuushairiot.txt"),
                          ("data/fimea/2026-12-11", "Perusrekisteri.part"),  # unfinished copy: not counted
                          ("data/ch/bwl/daily/2026-12-10", "COMPLETE"), ("data/ch/bwl/daily/2026-12-11", "products.csv.gz")):
            (root / d).mkdir(parents=True)
            (root / d / marker).write_text("x")
        daily = root / "data" / "fi" / "fimea" / "daily"
        daily.mkdir(parents=True)
        for f in ("2026-12-09.txt", "2026-12-10.txt", "notes.md"):
            (daily / f).write_text("x")
        (root / "fimea_history" / "manifests").mkdir(parents=True)
        # as fimea_history/fetch.py writes it: Fimea releases the file at 23:20 UTC, we copy it the next morning
        self.manifest([("2026-12-09.txt", "Tue, 08 Dec 2026 23:20:00 GMT", "2026-12-09T07:00:05+02:00"),
                       ("2026-12-10.txt", "Wed, 09 Dec 2026 23:20:00 GMT", "2026-12-10T07:00:05+02:00")])
        self.scoreboard("2026-12-08", "2026-12-09")

    def manifest(self, rows) -> None:
        (self.root / "fimea_history" / "manifests" / "daily.csv").write_text(
            "date,file,bytes,rows,sha256,last_modified,fetched_at\n"
            + "".join(f'{f[:10]},{f},1,1,x,"{lm}",{at}\n' for f, lm, at in rows))

    def scoreboard(self, *dates: str) -> None:
        (self.root / "fimea_history" / "scoreboard_log.csv").write_text(
            "file_date,onset_run,logged_at\n"
            + "".join(f"{d},17,{dt.date.fromisoformat(d) + dt.timedelta(days=1)} 07:01:00\n" for d in dates))

    def log(self, name: str, text: str, age_hours: float) -> None:
        p = self.root / "data" / "logs" / name
        p.write_text(text, encoding="utf-8")
        t = (NOW - dt.timedelta(hours=age_hours)).timestamp()
        os.utime(p, (t, t))

    def fresh(self) -> None:
        self.log("fi-daily.log", FI_OK, 2)
        self.log("fimea-copy.log", FIMEA_OK, 2)
        self.log("bwl-daily.log", BWL_OK, 1.5)


class StatusTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.c = Checkout(Path(self.tmp.name))
        self.env = mock.patch.dict(os.environ, {}, clear=False)
        self.env.start()
        os.environ.pop("FIMEA_DATA", None)

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def check(self, tasks=None, db=None):
        lines, code = ds.check(self.c.root, NOW, tasks or {}, db)
        return {ln.split()[0]: ln for ln in lines}, code

    def test_all_fresh_is_ok_and_lists_what_was_left(self):
        self.c.fresh()
        lines, code = self.check()
        self.assertEqual(code, 0)
        for job in ("fi-daily", "fimea-copy", "bwl-daily"):
            self.assertRegex(lines[job], rf"^{job}\s+OK\s+last run ")
        self.assertIn("Fimea copy data/fimea/2026-12-10", lines["fi-daily"])
        self.assertIn("Fimea daily copy 2026-12-10; scoreboard row for 2026-12-09 (logged 2026-12-10 07:01:00)", lines["fimea-copy"])
        self.assertIn("BWL copy data/ch/bwl/daily/2026-12-10", lines["bwl-daily"])
        self.assertIn("log time", lines["bwl-daily"])
        self.assertEqual(lines["database:"], "database: skipped (--no-db)")

    def test_stale_log_is_late(self):
        self.c.fresh()
        self.c.log("bwl-daily.log", BWL_OK, 50)
        lines, code = self.check()
        self.assertEqual(code, 1)
        self.assertRegex(lines["bwl-daily"], r"LATE .*2\.1 days ago, log time\), more than a day late")
        self.assertRegex(lines["fi-daily"], r"\sOK\s")

    def test_a_day_and_an_hour_is_not_late_yet(self):
        self.c.fresh()
        self.c.log("fi-daily.log", FI_OK, 25)
        self.assertEqual(self.check()[1], 0)

    def test_traceback_after_the_last_success_is_a_failure(self):
        self.c.fresh()
        self.c.log("fi-daily.log", FI_OK + "shortages {'rows': 742}\n" + TRACEBACK, 1)  # ingest ran, surge crashed
        lines, code = self.check()
        self.assertEqual(code, 1)
        self.assertRegex(lines["fi-daily"], r"FAILED .*log: ConnectionError: boom")

    def test_scoreboard_error_line_is_a_failure(self):
        self.c.fresh()
        self.c.log("fimea-copy.log", FIMEA_OK + "fimea-scoreboard: ERROR download failed (HTTPError)\n", 1)
        lines, code = self.check()
        self.assertEqual(code, 1)
        self.assertIn("FAILED", lines["fimea-copy"])

    # ARC-121: the reviewer's 9 Dec case. The log holds only the download's skip line and the scoreboard stops a day
    # before the newest copy: that is not a run of the daily job.
    def test_fetch_nothing_to_do_without_a_scoreboard_row_is_a_failure(self):
        self.c.fresh()
        self.c.log("fimea-copy.log", FETCH_SKIP, 2)
        self.c.scoreboard("2026-12-08")
        lines, code = self.check()
        self.assertEqual(code, 1)
        self.assertRegex(lines["fimea-copy"], r"^fimea-copy\s+FAILED ")
        self.assertIn("log: no success line; no scoreboard row for the copy 2026-12-10 (Fimea file of 2026-12-09)", lines["fimea-copy"])

    def test_fetch_nothing_to_do_is_not_a_run_even_with_the_row(self):
        self.c.fresh()
        self.c.log("fimea-copy.log", FETCH_SKIP, 2)
        lines, code = self.check()
        self.assertEqual(code, 1)
        self.assertIn("FAILED", lines["fimea-copy"])
        self.assertIn("log: no success line", lines["fimea-copy"])

    def test_success_line_without_a_copy_from_the_run_day_is_a_failure(self):
        self.c.fresh()
        (self.c.root / "data" / "fi" / "fimea" / "daily" / "2026-12-10.txt").unlink()
        lines, code = self.check()
        self.assertEqual(code, 1)
        self.assertIn("no daily copy from the run on 2026-12-10 (newest 2026-12-09)", lines["fimea-copy"])

    def test_success_line_without_the_scoreboard_row_is_a_failure(self):
        self.c.fresh()
        self.c.scoreboard("2026-12-08")
        lines, code = self.check()
        self.assertEqual(code, 1)
        self.assertIn("no scoreboard row for the copy 2026-12-10 (Fimea file of 2026-12-09)", lines["fimea-copy"])

    def test_nothing_new_to_score_when_fimea_did_not_release_is_ok(self):
        # Fimea kept the 8 Dec file: today's copy carries its Last-Modified, and that file was scored yesterday
        self.c.fresh()
        self.c.manifest([("2026-12-10.txt", "Tue, 08 Dec 2026 23:20:00 GMT", "2026-12-10T07:00:05+02:00")])
        self.c.scoreboard("2026-12-08")
        self.c.log("fimea-copy.log", "fimea-scoreboard: fetched today's copy\nfimea-scoreboard: nothing new to score; log has 1 rows\n", 2)
        lines, code = self.check()
        self.assertEqual(code, 0, lines["fimea-copy"])

    def test_copy_without_last_modified_is_dated_by_its_capture_time(self):
        daily = self.c.root / "data" / "fi" / "fimea" / "daily"
        manifest = self.c.root / "fimea_history" / "manifests" / "daily.csv"
        self.c.manifest([("2026-12-10.txt", "", "2026-12-10T07:00:05+02:00")])  # 05:00 UTC: still the 9 Dec file
        self.assertEqual(ds.copy_as_of(daily, manifest, "2026-12-10"), dt.date(2026, 12, 9))
        self.c.manifest([("2026-12-10.txt", "", "2026-12-11T01:00:00+02:00")])  # 23:00 UTC on 10 Dec: before the release
        self.assertEqual(ds.copy_as_of(daily, manifest, "2026-12-10"), dt.date(2026, 12, 9))

    def test_copy_check_waits_while_the_job_runs(self):
        self.c.fresh()
        self.c.log("fimea-copy.log", FETCH_SKIP, 0.1)
        self.c.scoreboard("2026-12-08")
        tasks = {"shortcast-fimea-copy": {"last": NOW - dt.timedelta(minutes=2), "result": ds.RUNNING, "next": None}}
        self.assertEqual(self.check(tasks)[1], 0)

    def test_old_failure_then_success_is_ok(self):
        self.c.fresh()
        self.c.log("bwl-daily.log", TRACEBACK + "daily copy for 2026-12-10 exists already; nothing downloaded, nothing changed\n", 1)
        lines, code = self.check()
        self.assertEqual(code, 0)
        self.assertIn("log: success", lines["bwl-daily"])

    def test_missing_log_and_no_scheduler_run(self):
        self.c.fresh()
        (self.c.root / "data" / "logs" / "fi-daily.log").unlink()
        tasks = {"shortcast-fi-daily": {"last": None, "result": ds.NOT_RUN_YET, "next": NOW + dt.timedelta(hours=1)}}
        lines, code = self.check(tasks)
        self.assertEqual(code, 1)
        self.assertRegex(lines["fi-daily"], r"NO RUN no run recorded \(no fi-daily.log, Task Scheduler: not run yet\), next 2026-12-10 10:00")

    def test_scheduler_exit_code_is_a_failure_and_its_time_wins(self):
        self.c.fresh()
        tasks = {"shortcast-bwl-daily": {"last": NOW - dt.timedelta(hours=3), "result": 1, "next": None}}
        lines, code = self.check(tasks)
        self.assertEqual(code, 1)
        self.assertRegex(lines["bwl-daily"], r"FAILED .*3 h ago, Task Scheduler\).*exit code 1")

    def test_scheduler_running_is_not_a_failure(self):
        self.c.fresh()
        tasks = {"shortcast-fi-daily": {"last": NOW - dt.timedelta(minutes=5), "result": ds.RUNNING, "next": None}}
        self.assertEqual(self.check(tasks)[1], 0)

    def test_database_facts_go_on_the_fi_line(self):
        self.c.fresh()
        facts = {"snapshot": (dt.date(2026, 12, 10), 741),
                 "illness": (21, dt.date(2026, 12, 10), dt.date(2026, 11, 30), dt.date(2026, 12, 7), dt.date(2026, 12, 20))}
        lines, code = self.check(db=lambda: facts)
        self.assertEqual(code, 0)
        self.assertIn("shortage_snapshot 2026-12-10, 741 rows; illness forecast run 21 as of 2026-12-10, THL week 2026-W49, "
                      "forecast 2026-12-07 to 2026-12-20", lines["fi-daily"])
        self.assertEqual(lines["database:"], "database: read-only, 3 selects")
        self.assertEqual(lines["swiss"], "swiss       not scheduled; stock-up list none, plans none; renew by hand: docs/demo-switzerland.md")

    def test_swiss_runs_are_dated_and_never_fail_the_check(self):
        # ARC-136: nothing schedules the Swiss stock-up list or the plans, so an old one is said, not judged.
        self.c.fresh()
        facts = {"snapshot": (dt.date(2026, 12, 10), 741), "illness": None,
                 "swiss": (NOW.date() - dt.timedelta(days=1), NOW.date() - dt.timedelta(days=9))}
        lines, code = self.check(db=lambda: facts)
        self.assertEqual(code, 0)
        self.assertIn(f"stock-up list as of {NOW.date() - dt.timedelta(days=1)} (1 day old), "
                      f"plans as of {NOW.date() - dt.timedelta(days=9)} (9 days old)", lines["swiss"])
        self.assertNotIn("swiss", self.check()[0])

    def test_unreachable_database_is_one_line_and_does_not_change_the_exit_code(self):
        self.c.fresh()

        def down():
            raise ConnectionError("could not connect to host secret.example")

        lines, code = self.check(db=down)
        self.assertEqual(code, 0)
        self.assertEqual(lines["database:"], "database: not reachable (ConnectionError); database checks skipped, "
                                             "file checks above still hold")
        self.assertNotIn("secret.example", "\n".join(lines.values()))

    def test_main_no_db_never_reads_the_database(self):
        self.c.fresh()
        self.c.log("fimea-copy.log", FIMEA_OK, 40)
        out = io.StringIO()
        with mock.patch.object(ds, "scheduler", return_value={}), \
                mock.patch.object(ds, "database_facts", side_effect=AssertionError("database read")), \
                contextlib.redirect_stdout(out):
            code = ds.main(["--no-db", "--root", str(self.c.root)], now=NOW)
        self.assertEqual(code, 1)
        self.assertIn("fimea-copy  LATE", out.getvalue())
        self.assertIn("database: skipped (--no-db)", out.getvalue())


class ReadOnlyDatabase(unittest.TestCase):
    def test_session_is_read_only_and_only_selects(self):
        conn = mock.MagicMock()
        conn.__enter__.return_value = conn
        conn.execute.return_value.fetchone.return_value = None
        fake = mock.MagicMock()
        fake.connect.return_value = conn
        with mock.patch.dict(sys.modules, {"psycopg": fake}):
            ds.database_facts("postgresql://x")
        self.assertIn("default_transaction_read_only=on", fake.connect.call_args.kwargs["options"])
        sql = [c.args[0].lower() for c in conn.execute.call_args_list]
        self.assertEqual(sql[0], "set default_transaction_read_only = on")
        self.assertEqual(len(sql), 4)
        self.assertTrue(all(s.startswith("select") for s in sql[1:]))


class MainCheckout(unittest.TestCase):
    def test_worktree_points_to_the_main_checkout(self):
        with tempfile.TemporaryDirectory() as d:
            main, wt = Path(d) / "main", Path(d) / "wt"
            (main / ".git" / "worktrees" / "wt").mkdir(parents=True)
            wt.mkdir()
            (wt / ".git").write_text(f"gitdir: {main / '.git' / 'worktrees' / 'wt'}\n")
            self.assertEqual(ds.main_checkout(wt), main)
            self.assertEqual(ds.main_checkout(main), main)

    def test_help_and_unknown_flag(self):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as e:
                ds.main(["--help"])
            self.assertEqual(e.exception.code, 0)
            with self.assertRaises(SystemExit) as e:
                ds.main(["--nodb"])
            self.assertEqual(e.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
