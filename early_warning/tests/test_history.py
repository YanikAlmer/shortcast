"""early_warning.history on made-up archive rows (no BWL data)."""
import io
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import pandas as pd

from early_warning import history as Hs


def row(file, stand, key, atc="J01CA04", kind="drugs", expected="", ek="date", gtin=""):
    return {"file": file, "stand": stand, "key": key, "atc": atc, "kind": kind, "expected": expected,
            "expected_kind": ek, "gtin": gtin}


class FeatureTest(unittest.TestCase):
    def test_flag_is_exact_atc_and_needs_all_lists(self):
        rows = [row(f"f{i}.xlsx", "2022-01-01", "k", atc=" j01ca04") for i in range(Hs.N_LISTS)]
        t = Hs.archived_table([{**r, "atc": r["atc"].strip().upper()} for r in rows], ["J01CA04", "J01CA0", "N02BA01"])
        self.assertEqual(t.archived.tolist(), [1, 0, 0])
        self.assertEqual(t.n_lists.tolist(), [Hs.N_LISTS, 0, 0])
        with self.assertRaises(SystemExit):
            Hs.archived_table(rows[:3], ["J01CA04"])

    def test_frozen_file_matches_its_rule(self):
        t = pd.read_csv(Hs.FROZEN, comment="#")
        self.assertEqual(len(t), 353)
        self.assertEqual(int(t.archived.sum()), 154)
        self.assertTrue(((t.n_lists > 0) == t.archived.astype(bool)).all())


class SlipTest(unittest.TestCase):
    def test_pairs_and_shares(self):
        rows = [
            row("a.xlsx", "2022-01-01", "pharmacode:1|s", expected="2022-01-15"),   # back before B, still on B
            row("a.xlsx", "2022-01-01", "pharmacode:2|s", expected="2022-01-20"),   # back before B, gone
            row("a.xlsx", "2022-01-01", "pharmacode:3|s", expected="2022-12-31"),   # after B, still on B
            row("a.xlsx", "2022-01-01", "pharmacode:4|s", ek="withdrawal"),         # withdrawal, gone
            row("a.xlsx", "2022-01-01", "pharmacode:5|s", ek="unknown"),            # not counted
            row("a2.xlsx", "2022-01-02", "pharmacode:9|s"),                          # one day later: skipped
            row("b.xlsx", "2022-03-01", "pharmacode:1|s"), row("b.xlsx", "2022-03-01", "pharmacode:3|s"),
            row("c.xlsx", "2022-06-01", "gtin:7680000000001|s", gtin="7680000000001"),  # key change: no pair b -> c
        ]
        self.assertEqual(Hs._pairs(rows), [("a.xlsx", "b.xlsx")])
        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch("sys.stdout", new=io.StringIO()):
                res = Hs.slip(rows, cube=Path(tmp) / "none.csv")
        p = res["pooled"]
        self.assertEqual((p["before"]["still_listed"], p["before"]["reports"]), (1, 2))
        self.assertEqual((p["after"]["still_listed"], p["after"]["reports"]), (1, 1))
        self.assertEqual((p["withdrawal"]["still_listed"], p["withdrawal"]["reports"]), (0, 1))


if __name__ == "__main__":
    unittest.main()
