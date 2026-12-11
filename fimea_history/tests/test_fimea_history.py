"""Tests on small made-up files. Run: python -m unittest discover -s fimea_history/tests -t ."""
from __future__ import annotations

import datetime as dt
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from fimea_history import fetch, scoring
from fimea_history.history import as_of, changes, copies, episodes, rows
from fimea_history.parse import FormatError, check_header, parse

HEAD = '"VNR";"Voimassa";"SaatavuushairioAlkupaiva";"SaatavuushairioLoppupaiva";"Ilmoituspaiva";"Muokkauspaiva";"Yritys"'


def body(*lines: str) -> bytes:
    return ("﻿" + "\n".join((HEAD,) + lines) + "\n").encode("utf-8")


def line(vnr, start, end, flag="K", company="Acme Oy"):
    return f'"{vnr}";"{flag}";"{start}";"{end}";"{start}";"{start}";"{company}"'


class ParseTest(unittest.TestCase):
    def test_parse_columns_dates_and_flag(self):
        d = parse(body(line("12345", "2026-10-01", "2026-11-01"), line("000777", "2026-12-20", "2027-01-15", "E", "")))
        self.assertEqual(list(d.vnr), ["012345", "000777"])  # VNR padded to six digits
        self.assertEqual(d.end[0], pd.Timestamp("2026-11-01"))
        self.assertEqual(list(d.not_started), [False, True])
        self.assertTrue(pd.isna(d.company[1]))

    def test_header_check(self):
        self.assertEqual(check_header(body()), [])
        b = body().replace(b';"Yritys"', b';"Yritys";"Uusi"')
        self.assertEqual(check_header(b), ["extra Uusi"])

    def test_not_the_file(self):
        with self.assertRaises(FormatError):
            parse(b"<html>blocked</html>")


class FetchTest(unittest.TestCase):
    def test_never_overwrites_and_skips_identical(self):
        with tempfile.TemporaryDirectory() as t:
            folder, man = Path(t) / "daily", Path(t) / "m.csv"
            now = dt.datetime(2026, 12, 8, 7, 0, 0)
            a = body(line("1", "2026-10-01", "2026-11-01"))
            b = body(line("1", "2026-10-01", "2026-12-01"))
            p1, _ = fetch.store(a, now, "", folder, man)
            p2, msg = fetch.store(a, now, "", folder, man)
            p3, _ = fetch.store(b, now.replace(hour=9), "", folder, man)
            self.assertEqual(p1.name, "2026-12-08.txt")
            self.assertIsNone(p2)
            self.assertIn("already holds", msg)
            self.assertEqual(p3.name, "2026-12-08_090000.txt")
            self.assertEqual(p1.read_bytes(), a)
            self.assertEqual(len(fetch.manifest_rows(man)), 2)
            self.assertEqual(fetch.store(b"<html/>", now, "", folder, man)[0], None)


class HistoryTest(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory()
        w = Path(self.t.name) / "wayback"
        w.mkdir()
        # day 1: A, B; day 2: A (end later +30), B (end earlier), C new; day 3: A, C (B ended); day 4: A, B back
        files = {
            "20261001234500": [line("100001", "2026-09-01", "2026-10-15"), line("200002", "2026-09-20", "2026-11-30")],
            "20261003234500": [line("100001", "2026-09-01", "2026-11-14"), line("200002", "2026-09-20", "2026-11-20"),
                               line("300003", "2026-10-03", "2026-10-20", "E")],
            "20261005234500": [line("100001", "2026-09-01", "2026-11-14"), line("300003", "2026-10-03", "2026-10-25")],
            "20261007234500": [line("100001", "2026-09-01", "2026-11-14"), line("200002", "2026-10-07", "2026-12-31")],
        }
        for ts, ls in files.items():
            (w / f"{ts}.txt").write_bytes(body(*ls))
        (w / "20261007235900.txt").write_bytes(body(*files["20261007234500"]))  # same day, same bytes: counts once
        self.cs = copies(w, Path(self.t.name) / "none", Path(self.t.name) / "none.csv", None)
        self.r = rows(self.cs)

    def tearDown(self):
        self.t.cleanup()

    def test_as_of_rule(self):
        self.assertEqual(as_of(pd.Timestamp("2026-12-03 23:45")), pd.Timestamp("2026-12-03"))
        self.assertEqual(as_of(pd.Timestamp("2026-09-15 01:01")), pd.Timestamp("2026-09-14"))
        self.assertEqual(len(self.cs), 4)

    def test_episodes(self):
        e = episodes(self.r).set_index(["vnr", "ep"])
        self.assertEqual(len(e), 4)  # A, B twice, C
        b1, b2 = e.loc[("200002", 0)], e.loc[("200002", 1)]
        self.assertTrue(b1.ended)
        self.assertEqual(b1.gone_on, pd.Timestamp("2026-10-05"))
        self.assertTrue(b1.first_copy)
        self.assertFalse(b2.ended)
        self.assertEqual(b2.first_seen, pd.Timestamp("2026-10-07"))
        c = e.loc[("300003", 0)]
        self.assertTrue(c.not_started_first and c.ended and not c.first_copy)
        self.assertEqual(c.n_end_changes, 1)
        self.assertEqual(e.loc[("100001", 0)].n_end_changes, 1)

    def test_changes(self):
        ch = changes(self.r).set_index("vnr")
        self.assertEqual(sorted(ch.index), ["100001", "200002", "300003"])
        self.assertEqual(ch.loc["100001", "days"], 30)
        self.assertEqual(ch.loc["200002", "days"], -10)
        self.assertEqual(ch.loc["300003", "days"], 5)  # B1's return on day 4 is a new stay, not a change


class ScoringTest(unittest.TestCase):
    def test_onset(self):
        fc = pd.DataFrame({"vnr": list("abcdef"), "probability": [0.01, 0.02, 0.04, 0.05, 0.07, 0.30]})
        rule = pd.DataFrame({"vnr": list("abcde"), "base": [0, 1000, 0, 10, 0]})
        o = scoring.onset(fc, rule, base_vnr={"x"}, copy_vnr={"x", "e", "f", "z"}, ever_vnr={"x", "a", "e", "f"})
        self.assertEqual(o["new_rows_in_copy"], 3)
        self.assertEqual(o["new_shortages_forecast_packs"], 2)
        self.assertEqual(o["cumulative_new_forecast_packs"], 3)
        self.assertEqual([(l["packs"], l["new"]) for l in o["levels"]], [(2, 0), (2, 0), (2, 2)])
        self.assertEqual(o["auc"], 1.0)
        self.assertEqual(o["top100"], 2)
        self.assertAlmostEqual(o["top100_random"], 100 * 2 / 6, places=2)

    def test_slip(self):
        D = pd.Timestamp
        base = pd.DataFrame({"vnr": list("abcd"), "end": [D("2026-12-10"), D("2027-01-01"), D("2027-02-01"), D("2027-03-01")]})
        copy = pd.DataFrame({"vnr": list("abc"), "end": [D("2026-12-31"), D("2027-01-10"), D("2027-01-20")]})
        f18 = pd.DataFrame({"vnr": list("abcd"), "probability": [0.6, 0.3, 0.1, 0.5]})
        s = scoring.slip(f18, base, copy)
        self.assertEqual((s["still_listed"], s["dropped"], s["moved_gt14"], s["moved_any_later"], s["moved_earlier"]), (3, 1, 1, 2, 1))
        self.assertEqual(s["auc"], 1.0)
        self.assertEqual((s["flagged"], s["flagged_moved"]), (1, 1))

    def test_bootstrap_is_deterministic(self):
        y = np.array([0, 1] * 20)
        p = np.linspace(0, 1, 40)
        self.assertEqual(scoring.boot_auc(y, p)[0], scoring.boot_auc(y, p)[0])


if __name__ == "__main__":
    unittest.main()
