"""Tests for the pure parts of ww_opentslm.py. No model is loaded and no GPU is used.

    python -m unittest experiments.tslm.test_ww_opentslm

The prompt tests need torch and the opentslm package (the environment of setup.md) and are skipped
without them; everything else runs with scikit-learn only.
"""
from __future__ import annotations

import importlib.util
import math
import statistics
import unittest

from experiments.tslm import ww_opentslm as wo
from experiments.tslm.readers import claude_ww
from experiments.tslm.score import FAIL, parse_answer

HAS_OPENTSLM = all(importlib.util.find_spec(m) for m in ("torch", "opentslm"))


def case(i: int = 0, virus: str = "flu_a", label: str = "rising", week: str = "2025-W45") -> dict:
    return {"id": f"c{i}", "virus": virus, "week_end": week, "cases_2w": label,
            "ww128": [float(d) for d in range(128)],          # 0, 1, ... 127: day 127 is t_end
            "w16": [10 * w for w in range(16)]}               # 0, 10, ... 150


class TestInputs(unittest.TestCase):
    def test_stretch_keeps_ends_and_is_linear(self):
        out = wo.stretch([0, 10, 20], 5)
        self.assertEqual(out, [0.0, 5.0, 10.0, 15.0, 20.0])
        self.assertEqual(wo.stretch([1, 2, 3], 3), [1.0, 2.0, 3.0])

    def test_forms(self):
        c = case()
        ww = wo.series_of(c, "ww")
        self.assertEqual([n for n, _ in ww], ["wastewater"])
        self.assertEqual(ww[0][1], c["ww128"])
        cases = wo.series_of(c, "cases")
        self.assertEqual([n for n, _ in cases], ["weekly case"])
        self.assertEqual(len(cases[0][1]), 128)
        self.assertEqual((cases[0][1][0], cases[0][1][-1]), (0.0, 150.0))
        both = wo.series_of(c, "both")
        self.assertEqual([n for n, _ in both], ["weekly case", "wastewater"])     # cases first, as in the design
        self.assertEqual([len(v) for _, v in both], [128, 128])

    def test_lagged_form_drops_the_last_seven_days_only(self):
        c = case()
        lag = dict(wo.series_of(c, "both_lag7"))
        self.assertEqual(len(lag["wastewater"]), 121)
        self.assertEqual(lag["wastewater"][-1], 120.0)          # the day t_end - 7
        self.assertEqual(lag["weekly case"], dict(wo.series_of(c, "both"))["weekly case"])   # cases are not lagged
        self.assertEqual(wo.series_of(c, "ww_lag7")[0][1], c["ww128"][:-7])

    def test_features_are_what_the_model_is_given(self):
        c = case(virus="covid")
        f = wo.features(c, "ww")
        self.assertEqual(len(f), 128 + 2 + 4)
        z = f[:128]
        self.assertAlmostEqual(statistics.fmean(z), 0.0, places=9)
        self.assertAlmostEqual(statistics.stdev(z), 1.0, places=9)
        self.assertAlmostEqual(f[128], math.log10(statistics.fmean(c["ww128"]) + 1))
        self.assertAlmostEqual(f[129], math.log10(statistics.stdev(c["ww128"]) + 1))
        self.assertEqual(f[130:], [0.0, 0.0, 1.0, 0.0])          # flu_a, flu_b, covid, rsv
        self.assertEqual(len(wo.features(c, "both")), 2 * 130 + 4)
        self.assertEqual(len(wo.features(c, "both_lag7")), 130 + 123 + 4)

    def test_constant_series_gives_zeros_not_nan(self):
        c = dict(case(), w16=[0] * 16)
        f = wo.features(c, "cases")
        self.assertEqual(f[:128], [0.0] * 128)
        self.assertEqual(f[128:130], [0.0, 0.0])

    def test_groups(self):
        cs = [case(0, "flu_a"), case(1, "flu_b"), case(2, "covid"), case(3, "rsv")]
        g = wo.groups(cs)
        self.assertEqual([c["id"] for c in g["main"]], ["c0", "c1", "c2"])
        self.assertEqual([c["id"] for c in g["rsv"]], ["c3"])
        self.assertEqual(len(g["all"]), 4)


@unittest.skipUnless(HAS_OPENTSLM, "torch and opentslm are not installed here")
class TestPrompt(unittest.TestCase):
    def test_question_is_arc58s_word_for_word(self):
        self.assertEqual(wo.CASES_QUESTION, claude_ww.CASES_QUESTION)

    def test_prompt_of_each_form(self):
        c = case(virus="rsv")
        for form, names, lengths in (("ww", ["wastewater"], [128]), ("cases", ["weekly case"], [128]),
                                     ("both", ["weekly case", "wastewater"], [128, 128]),
                                     ("both_lag7", ["weekly case", "wastewater"], [128, 121])):
            item = wo.ft_item(c, form)
            self.assertTrue(item["pre_prompt"].startswith(
                "You are an expert in time series analysis. The data are for RSV in one Swiss region.\n"), form)
            self.assertTrue(item["pre_prompt"].endswith(wo.CASES_QUESTION), form)
            self.assertEqual(item["post_prompt"], "Answer:", form)
            self.assertEqual([len(s) for s in item["time_series"]], lengths, form)
            for text, name in zip(item["time_series_text"], names):
                self.assertTrue(text.startswith(f"This is the {name} series, it has mean "), (form, text))
            self.assertNotIn("answer", item, form)           # the target is added by the training loop only

    def test_series_are_normalised_and_the_text_carries_the_raw_scale(self):
        c = case()
        item = wo.ft_item(c, "ww")
        values = [float(v) for v in item["time_series"][0]]
        self.assertAlmostEqual(statistics.fmean(values), 0.0, places=4)
        self.assertAlmostEqual(statistics.stdev(values), 1.0, places=4)
        mean, std = statistics.fmean(c["ww128"]), statistics.stdev(c["ww128"])
        self.assertEqual(item["time_series_text"][0], f"This is the wastewater series, it has mean {mean:.4f} and std {std:.4f}.")

    def test_constant_series_does_not_divide_by_zero(self):
        item = wo.ft_item(dict(case(), w16=[0] * 16), "cases")
        self.assertEqual([float(v) for v in item["time_series"][0]], [0.0] * 128)


class TestAnswers(unittest.TestCase):
    def parsed(self, text: str) -> str:
        return parse_answer(wo.stored_answer(text), text)

    def test_letters(self):
        self.assertEqual(wo.stored_answer("(b)"), "(b)")
        self.assertEqual(wo.stored_answer(" (a) between 0.8 and 1.25: about the same"), "(a)")
        self.assertEqual(wo.stored_answer("The answer is (c), not (b)."), "(c)")      # the first one counts
        self.assertEqual([self.parsed(t) for t in ("(a)", "(b)", "(c)")], ["flat", "rising", "falling"])

    def test_letter_mapping_matches_the_training_target(self):
        for label, letter in wo.LETTER.items():
            self.assertEqual(self.parsed(f"({letter})"), label)

    def test_unparseable_output_is_a_parse_failure(self):
        for text in ("", "definite of the following answ", "(d)", "A B C", "about the same", "def time_series_graph(x) = 0, 0, 0"):
            self.assertEqual(self.parsed(text), FAIL, repr(text))

    def test_a_bare_letter_or_class_word_is_accepted_by_the_scorer(self):
        # score.parse_answer takes "b" or "rising" without brackets (README, "Prediction files"), so an
        # output that is nothing but that still counts as an answer.
        self.assertEqual(self.parsed("b"), "rising")
        self.assertEqual(self.parsed(" falling "), "falling")
        self.assertEqual(self.parsed("it is rising"), FAIL)      # but not a sentence that contains the word

    def test_unparseable_text_is_kept_but_cut(self):
        long = "x" * 200
        self.assertEqual(wo.stored_answer(f"  {long}  "), "x" * 80)

    def test_f1_counts_a_missing_or_failed_answer_as_wrong(self):
        cs = [case(0, label="rising"), case(1, label="flat"), case(2, label="falling")]
        right = {"c0": "rising", "c1": "flat", "c2": "falling"}
        self.assertEqual(wo.f1(cs, right), 1.0)
        self.assertLess(wo.f1(cs, dict(right, c2=FAIL)), 1.0)
        self.assertEqual(wo.f1(cs, {"c0": "rising", "c1": "flat"}), wo.f1(cs, dict(right, c2="unparsed")))


class TestWeekBootstrap(unittest.TestCase):
    """Ten weeks, each with one rising, one flat and one falling case. Every week looks the same, so every
    resample of weeks gives the same score and the interval collapses onto the point value."""

    def setUp(self):
        self.cases, i = [], 0
        for w in range(10):
            for label in ("rising", "flat", "falling"):
                self.cases.append(case(i, label=label, week=f"2025-W{40 + w}"))
                i += 1
        self.right = {c["id"]: c["cases_2w"] for c in self.cases}
        self.all_flat = {c["id"]: "flat" for c in self.cases}

    def test_known_difference(self):
        # all right: macro-F1 1. Always "flat": F1 of flat = 2 * (1/3 * 1) / (1/3 + 1) = 0.5, the other two 0 -> 1/6.
        r = wo.week_bootstrap(self.cases, self.all_flat, self.right)
        self.assertEqual((r["n_cases"], r["n_weeks"]), (30, 10))
        self.assertAlmostEqual(r["diff"], 1 - 1 / 6, places=4)
        self.assertEqual(r["ci95"], [r["diff"], r["diff"]])
        self.assertTrue(r["helps"])

    def test_direction_is_b_minus_a(self):
        r = wo.week_bootstrap(self.cases, self.right, self.all_flat)
        self.assertAlmostEqual(r["diff"], -(1 - 1 / 6), places=4)
        self.assertFalse(r["helps"])

    def test_same_answers_give_zero_and_no_help(self):
        r = wo.week_bootstrap(self.cases, self.right, dict(self.right))
        self.assertEqual((r["diff"], r["ci95"]), (0.0, [0.0, 0.0]))
        self.assertFalse(r["helps"])                 # an interval that touches zero is not above zero

    def test_only_cases_both_models_answered_are_compared(self):
        b = {i: a for i, a in self.right.items() if not i.endswith("9")}      # c9, c19, c29 unanswered
        r = wo.week_bootstrap(self.cases, self.all_flat, b)
        self.assertEqual(r["n_cases"], 27)

    def test_weeks_not_cases_are_the_unit(self):
        # b is right in five weeks and always "flat" in the other five. Resampling weeks moves the difference;
        # the interval must be wider than a point and stay between the two extremes.
        b = {c["id"]: (c["cases_2w"] if int(c["week_end"][-2:]) < 45 else "flat") for c in self.cases}
        r = wo.week_bootstrap(self.cases, self.all_flat, b)
        lo, hi = r["ci95"]
        self.assertLess(lo, r["diff"])
        self.assertGreater(hi, r["diff"])
        self.assertGreaterEqual(lo, 0.0)
        self.assertLessEqual(hi, 1 - 1 / 6 + 1e-9)

    def test_fixed_seed_gives_the_same_interval(self):
        b = {c["id"]: (c["cases_2w"] if int(c["week_end"][-2:]) < 45 else "flat") for c in self.cases}
        self.assertEqual(wo.week_bootstrap(self.cases, self.all_flat, b), wo.week_bootstrap(self.cases, self.all_flat, b))


if __name__ == "__main__":
    unittest.main()
