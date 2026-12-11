"""Daily scoreboard: one row per copy date, and rows pinned to runs 17/18 and the 3 Dec snapshot.
A small SQLite database stands in for Postgres (same SQL, '?' in place of '%s')."""
from __future__ import annotations

import io
import sqlite3
import tempfile
import unittest
from contextlib import redirect_stderr
from unittest import mock
from pathlib import Path

import pandas as pd

from fimea_history import daily, pins
from fimea_history.history import as_of, copies
from fimea_history.tests.test_fimea_history import body, line


def sqlite_reader(con):
    return lambda sql, params: pd.read_sql(sql.replace("%s", "?"), con, params=list(params))


class DailyTest(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory()
        root = Path(self.t.name)
        w = root / "wayback"
        w.mkdir()
        # base file (3 Dec snapshot): packs 1-4 short. Later copies: 5 and 6 appear, 1 ends, 2's end moves +30 days.
        (w / "20261201234500.txt").write_bytes(body(line("000001", "2026-11-01", "2026-12-20")))  # before the runs
        (w / "20261203234500.txt").write_bytes(body(
            line("000001", "2026-11-01", "2026-12-20"), line("000002", "2026-11-01", "2027-01-31"),
            line("000003", "2026-11-01", "2027-01-10"), line("000004", "2026-11-01", "2027-02-01"),
            line("000005", "2026-12-03", "2027-01-15")))
        (w / "20261207234500.txt").write_bytes(body(
            line("000002", "2026-11-01", "2027-03-02"), line("000003", "2026-11-01", "2027-01-10"),
            line("000004", "2026-11-01", "2027-02-01"), line("000005", "2026-12-03", "2027-01-15"),
            line("000006", "2026-12-06", "2027-01-20")))
        self.cs = copies(w, root / "none", root / "none.csv", None)
        self.log = root / "log.csv"
        con = sqlite3.connect(":memory:")
        con.executescript("""
            create table model_run (id int, kind text, as_of text, trained_at text);
            create table forecast (run_id int, vnr text, probability real);
            create table shortage_snapshot (snapshot_date text, vnr text, start_date text, end_date text, notified_date text, active int);
            insert into model_run values (17,'onset','2026-12-03','2026-12-03 14:34:17'), (18,'slip','2026-12-03','2026-12-03 14:40:04');""")
        onset = [("000005", .08), ("000006", .05), ("000007", .01), ("000008", .02), ("000009", .03), ("000010", .07)]
        con.executemany("insert into forecast values (17,?,?)", onset)
        con.executemany("insert into forecast values (18,?,?)", [("000001", .2), ("000002", .7), ("000003", .1), ("000004", .3)])
        con.executemany("insert into shortage_snapshot values ('2026-12-03',?,'2026-11-01',?,'2026-11-01',1)",
                        [("000001", "2026-12-20"), ("000002", "2027-01-31"), ("000003", "2027-01-10"), ("000004", "2027-02-01")])
        self.con = con
        self.rule = pd.DataFrame({"vnr": ["000005", "000006", "000007", "000008", "000009", "000010"], "base": [0, 1000, 0, 10, 0, 0]})

    def tearDown(self):
        self.t.cleanup()

    def run_once(self):
        p = pins.read_pinned(sqlite_reader(self.con))
        rows = daily.compute_rows(self.cs, p, self.rule, self.log)
        return rows, daily.append_rows(rows, self.log)

    def test_one_row_per_copy_date(self):
        rows, added = self.run_once()
        self.assertEqual([r["file_date"] for r in rows], ["2026-12-03", "2026-12-07"])  # the 1 Dec copy predates the runs
        self.assertEqual(added, 2)
        r = {x["file_date"]: x for x in daily.read_log(self.log)}["2026-12-07"]
        self.assertEqual((r["new_shortages"], r["high_new"], r["high_packs"], r["watch_new"], r["days_since_forecast"]), ("2", "1", "2", "1", "5"))  # 000005 High, 000006 Watch
        self.assertEqual((r["slip_listed"], r["slip_ended"], r["slip_moved_gt14"]), ("3", "1", "1"))
        before = self.log.read_text()
        rows2, added2 = self.run_once()  # same day again
        self.assertEqual((rows2, added2), ([], 0))
        self.assertEqual(daily.append_rows(rows, self.log), 0)  # even the same rows again
        self.assertEqual(self.log.read_text(), before)

    def test_later_snapshot_or_run_does_not_change_a_row(self):
        rows, _ = self.run_once()
        before = self.log.read_text()
        # the daily ingest adds a new snapshot, a new onset run publishes different chances
        self.con.executescript("""
            insert into shortage_snapshot values ('2026-12-08','000009','2026-12-08','2027-01-01','2026-12-08',1);
            insert into model_run values (19,'onset','2026-12-08','2026-12-08 07:00:00');
            insert into forecast values (19,'000007',0.9), (19,'000005',0.0001);""")
        _, added = self.run_once()
        self.assertEqual(added, 0)
        self.assertEqual(self.log.read_text(), before)
        # and recomputing from scratch gives the same numbers
        p = pins.read_pinned(sqlite_reader(self.con))
        again = daily.compute_rows(self.cs, p, self.rule, Path(self.t.name) / "fresh.csv")
        strip = lambda rs: [{k: v for k, v in r.items() if k != "logged_at"} for r in rs]
        self.assertEqual(strip(again), strip(rows))

    def test_changed_pinned_run_is_refused(self):
        self.con.execute("update model_run set kind='slip' where id=17")
        with self.assertRaises(pins.PinError):
            pins.read_pinned(sqlite_reader(self.con))

    def test_morning_capture_belongs_to_the_day_before(self):
        self.assertEqual(as_of(pd.Timestamp("2026-12-09 04:40")), pd.Timestamp("2026-12-08"))
        self.assertEqual(as_of(pd.Timestamp("2026-12-08 23:45")), pd.Timestamp("2026-12-08"))


class ExitCodeTest(unittest.TestCase):
    def test_download_failure_exits_1_with_one_line(self):
        err = io.StringIO()
        with mock.patch.object(daily, "fetch_today", side_effect=OSError("no route")), redirect_stderr(err):
            self.assertEqual(daily.main([]), 1)
        self.assertEqual(err.getvalue().strip().splitlines(), ["fimea-scoreboard: ERROR download failed: OSError: no route"])

    def test_database_failure_exits_1(self):
        err = io.StringIO()
        with mock.patch.object(daily, "pending", return_value=[object()]),              mock.patch.object(pins, "connect", side_effect=ConnectionError("host secret")), redirect_stderr(err):
            self.assertEqual(daily.main(["--no-fetch"]), 1)
        self.assertEqual(err.getvalue().strip(), "fimea-scoreboard: ERROR database failed: ConnectionError")  # no message text

    def test_nothing_to_do_exits_0(self):
        with mock.patch.object(daily, "pending", return_value=[]):
            self.assertEqual(daily.main(["--no-fetch"]), 0)


if __name__ == "__main__":
    unittest.main()
