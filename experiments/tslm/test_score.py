"""Offline checks for the scoring: python -m unittest experiments.tslm.test_score

Runs on the made-up files in experiments/tslm/fixtures/ (12 direction cases, 3 caption cases).
Expected values are worked out by hand in the comments.
"""
import csv
import json
import tempfile
import unittest
from pathlib import Path

from experiments.tslm import captions_sheet, score

FIX = Path(__file__).resolve().parent / "fixtures"


class ParseTest(unittest.TestCase):
    def test_answers(self):
        for a, want in (("(b)", "rising"), ("b", "rising"), ("A", "flat"), ("c.", "falling"),
                        ("upward", "rising"), ("constant", "flat"), ("falling", "falling")):
            self.assertEqual(score.parse_answer(a), want, a)

    def test_raw_fallback_and_failure(self):
        self.assertEqual(score.parse_answer(None, "Answer: (c) This time series has a downward trend."), "falling")
        self.assertEqual(score.parse_answer("maybe", "I think it's going down"), score.FAIL)
        self.assertEqual(score.parse_answer(None, None), score.FAIL)


class DirectionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.results = score.score_all(FIX)
        cls.a = cls.results["readers"]["fake-a"]["direction"]

    def test_macro_f1_and_accuracy(self):
        # rising: TP 4 -> F1 1; flat: TP 3, FN 1 (f4 said falling) -> 6/7;
        # falling: TP 3, FP 1 (f4), FN 1 (c5 unparsed) -> 6/8.  Macro = (1 + 6/7 + 0.75) / 3
        s = self.a["targets"]["recent"]["all"]["all"]
        self.assertAlmostEqual(s["macro_f1"], round((1 + 6 / 7 + 0.75) / 3, 4))
        self.assertAlmostEqual(s["accuracy"], round(10 / 12, 4))
        # FI only: rising 1, flat TP 1 FN 1 -> 2/3, falling TP 2 FP 1 -> 4/5
        fi = self.a["targets"]["recent"]["country"]["FI"]
        self.assertAlmostEqual(fi["macro_f1"], round((1 + 2 / 3 + 0.8) / 3, 4))

    def test_confusion_matrix(self):
        m = self.a["targets"]["recent"]["all"]["all"]["confusion"]
        self.assertEqual(m["rising"], {"rising": 4, "flat": 0, "falling": 0, score.FAIL: 0})
        self.assertEqual(m["flat"], {"rising": 0, "flat": 3, "falling": 1, score.FAIL: 0})
        self.assertEqual(m["falling"], {"rising": 0, "flat": 0, "falling": 3, score.FAIL: 1})

    def test_unparseable_counts_as_wrong_and_is_reported(self):
        s = self.a["targets"]["recent"]["all"]["all"]
        self.assertEqual(s["parse_failures"], 1)
        self.assertEqual(self.a["targets"]["recent"]["country"]["CH"]["accuracy"], round(5 / 6, 4))
        self.assertIn("| fake-a |", score.table(self.results))
        self.assertIn("| 12/12 | 1 |", score.table(self.results))

    def test_against_window(self):
        # window labels: f3 rising (said flat), f4 flat (said falling), f6 rising (said falling),
        # c4 falling (said flat), c5 unparsed -> 7 of 12 right
        self.assertAlmostEqual(self.a["targets"]["window"]["all"]["all"]["accuracy"], round(7 / 12, 4))

    def test_splits(self):
        lc = self.a["targets"]["recent"]["low_counts"]
        self.assertEqual({k: v["n"] for k, v in lc.items()}, {"CH/low": 3, "CH/not_low": 3, "FI/low": 2, "FI/not_low": 4})
        self.assertEqual(self.a["targets"]["recent"]["pathogen"]["FI/flu"]["n"], 3)

    def test_partial_file(self):
        p = self.results["readers"]["fake-partial"]["direction"]
        self.assertEqual((p["covered"], p["cases"], p["coverage"]), (3, 12, 0.25))
        self.assertEqual(p["covered_by_country"], {"FI": 3})
        s = p["targets"]["recent"]["all"]["all"]
        self.assertEqual((s["n"], s["accuracy"], s["macro_f1"], s["parse_failures"]), (3, 1.0, 1.0, 0))
        self.assertIn("| 3/12 |", score.table(self.results))
        self.assertEqual(p["cost"]["seconds_per_case"], 2.0)
        self.assertIsNone(p["cost"]["tokens_per_case"])

    def test_cost(self):
        # 11 rows of 1 s / 100 tokens, one of 3 s / 160 tokens
        self.assertAlmostEqual(self.a["cost"]["seconds_per_case"], round(14 / 12, 3))
        self.assertAlmostEqual(self.a["cost"]["tokens_per_case"], round((1100 + 160) / 12, 1))

    def test_majority_baseline(self):
        # recent is balanced 4/4/4 -> ties go to flat -> accuracy 1/3
        t = self.results["readers"]["majority class"]["direction"]["targets"]
        self.assertAlmostEqual(t["recent"]["all"]["all"]["accuracy"], round(4 / 12, 4))
        # window is rising 6 / flat 2 / falling 4 -> always rising -> 6/12
        self.assertAlmostEqual(t["window"]["all"]["all"]["accuracy"], 0.5)

    def test_consistency(self):
        c = self.results["readers"]["fake-a"]["consistency"]
        self.assertEqual((c["cases"], c["runs_per_case"], c["agreement"], c["all_runs_agree"]), (2, 4, 0.875, 0.5))


class CaptionTest(unittest.TestCase):
    def test_direction_check(self):
        self.assertEqual(score.caption_direction("Stable at first, then increased sharply."), "rising")
        self.assertEqual(score.caption_direction("Cases rose to a peak and then declined."), "falling")
        self.assertEqual(score.caption_direction("The curve levelled off after a rise, and is now flat."), "flat")
        self.assertIsNone(score.caption_direction("A curve of weekly counts."))

    def test_number_check(self):
        case = {"w64": [100 + i for i in range(64)]}
        self.assertEqual(score.caption_numbers("from 1,234 to 1 500 and 12.5 in week-3"), [1234.0, 1500.0, 12.5, 3.0])
        self.assertEqual(score.invented_numbers("rose from 100 to 163", case), [])
        self.assertEqual(score.invented_numbers("rose to 1,234 over 16 weeks", case), [1234.0, 16.0])

    def test_caption_scores(self):
        c = score.score_all(FIX)["readers"]["fake-a"]["caption"]
        # k1 right and clean; k2 right but invents 1,234; k3 says falling for flat and invents 16
        self.assertEqual((c["covered"], c["direction_ok"], c["no_invented_number"], c["both_ok"]),
                         (3, round(2 / 3, 4), round(1 / 3, 4), round(1 / 3, 4)))
        inv = {r["id"]: r["invented"] for r in c["per_case"]}
        self.assertEqual(inv, {"k1": [], "k2": [1234.0], "k3": [16.0]})

    def test_sheet_is_blind(self):
        sheet, key = captions_sheet.build_sheet(FIX)
        self.assertEqual(len(sheet), 3)
        self.assertTrue(all("fake" not in json.dumps(r) for r in sheet))
        self.assertEqual({k["item"] for k in key}, {r["item"] for r in sheet})
        self.assertEqual(sheet, captions_sheet.build_sheet(FIX)[0])
        with tempfile.TemporaryDirectory() as t:
            captions_sheet.write_csv(Path(t) / "captions.csv", sheet)
            with (Path(t) / "captions.csv").open(encoding="utf-8-sig") as f:
                rows = list(csv.DictReader(f))
        self.assertEqual(list(rows[0])[-4:], list(captions_sheet.QUESTIONS))


if __name__ == "__main__":
    unittest.main()
