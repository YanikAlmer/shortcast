"""Tests for the condition builders of run6.py. No model is loaded and no GPU is used.

    python -m unittest experiments.tslm.test_run6

The prompt test needs torch and the opentslm package (the environment of setup.md) and is skipped without them.
"""
from __future__ import annotations

import importlib.util
import statistics
import unittest

from experiments.tslm import run4, run6

HAS_OPENTSLM = all(importlib.util.find_spec(m) for m in ("torch", "opentslm"))


def case(i: int, values: list[int] | None = None) -> dict:
    return {"id": f"c{i}", "w16": values or [i + 3 * w + (w % 3) for w in range(16)]}


ROWS = [case(i) for i in range(20)]


class TestShuffle(unittest.TestCase):
    def test_keeps_values_mean_and_std(self):
        c = case(1, [1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377, 610, 987, 1597])
        s = run6.shuffled(c)
        self.assertEqual(sorted(s), sorted(float(v) for v in c["w16"]))
        self.assertAlmostEqual(statistics.fmean(s), statistics.fmean(c["w16"]))
        self.assertAlmostEqual(statistics.stdev(s), statistics.stdev(c["w16"]))
        self.assertNotEqual(s, [float(v) for v in c["w16"]])

    def test_is_fixed_per_case(self):
        c = case(2)
        self.assertEqual(run6.shuffled(c), run6.shuffled(dict(c)))
        self.assertNotEqual(run6.shuffled(case(3, c["w16"])), run6.shuffled(c))   # the seed is the case id

    def test_c1_text_numbers_stay_those_of_the_case(self):
        c = case(4)
        c0, c1 = run6.build(c, "c0"), run6.build(c, "c1")
        self.assertEqual(c1["text_from"], c0["text_from"])
        self.assertEqual(c1["curve16"], run6.shuffled(c))


class TestSwap(unittest.TestCase):
    def test_keeps_the_curve_and_takes_the_partner_numbers(self):
        a, b = case(5), case(6)
        c0, c2 = run6.build(a, "c0"), run6.build(a, "c2", b)
        self.assertEqual(c2["curve"], c0["curve"])
        self.assertEqual(c2["text_from"], run4.stretch(b["w16"], 128))

    def test_c3_is_shuffle_plus_swap(self):
        a, b = case(7), case(8)
        c3 = run6.build(a, "c3", b)
        self.assertEqual(c3["curve"], run6.build(a, "c1")["curve"])
        self.assertEqual(c3["text_from"], run6.build(a, "c2", b)["text_from"])

    def test_needs_another_case(self):
        with self.assertRaises(ValueError):
            run6.build(case(9), "c2")
        with self.assertRaises(ValueError):
            run6.build(case(9), "c2", case(9))


class TestPairing(unittest.TestCase):
    def test_fixed_and_nobody_is_their_own_partner(self):
        p = run6.pairing(ROWS, "A")
        self.assertEqual(p, run6.pairing([dict(r) for r in ROWS], "A"))
        self.assertEqual(set(p), {r["id"] for r in ROWS})
        self.assertEqual(sorted(p.values()), sorted(p))          # every case is used once as a partner
        self.assertTrue(all(k != v for k, v in p.items()))

    def test_depends_on_the_test_set(self):
        self.assertNotEqual(run6.pairing(ROWS, "A"), run6.pairing(ROWS, "B"))

    def test_c2_and_c3_use_the_same_partner(self):
        c2, c3 = run6.inputs(ROWS, "A", "c2"), run6.inputs(ROWS, "A", "c3")
        self.assertEqual([i["text_from"] for i in c2], [i["text_from"] for i in c3])


class TestFlat(unittest.TestCase):
    def test_flat_at_the_case_mean_with_the_case_numbers(self):
        c = case(10)
        c4 = run6.build(c, "c4")
        self.assertEqual(len(set(c4["curve"])), 1)
        self.assertAlmostEqual(c4["curve"][0], statistics.fmean(c["w16"]))
        self.assertEqual(c4["text_from"], run6.build(c, "c0")["text_from"])


class TestLogregFeatures(unittest.TestCase):
    def test_c0_is_run4_features(self):
        for c in ROWS[:5]:
            self.assertEqual(run6.logreg_features(run6.build(c, "c0")), run4.features(c))

    def test_c1_permutes_the_z_values_only(self):
        c = case(11)
        f0, f1 = run4.features(c), run6.logreg_features(run6.build(c, "c1"))
        self.assertEqual(f1[16:], f0[16:])
        self.assertEqual(sorted(f1[:16]), sorted(f0[:16]))

    def test_c4_has_zero_z_values(self):
        f = run6.logreg_features(run6.build(case(12), "c4"))
        self.assertEqual(f[:16], [0.0] * 16)
        self.assertEqual(f[16:], run4.features(case(12))[16:])


def plain(sample: dict) -> dict:
    """The sample with its numpy series as lists, so two samples compare with ==."""
    return {k: [list(map(float, x)) for x in v] if k == "time_series" else v for k, v in sample.items()}


@unittest.skipUnless(HAS_OPENTSLM, "needs torch and opentslm (setup.md)")
class TestPrompt(unittest.TestCase):
    def test_c0_equals_run4_input(self):
        from experiments.tslm.readers import opentslm_common as oc
        for c in ROWS[:5]:
            self.assertEqual(plain(run6.to_sample(run6.build(c, "c0"))), plain(oc.trend_sample(run4.series(c, "w16x128"))))

    def test_c2_changes_only_the_text(self):
        a, b = case(13), case(14)
        s0, s2 = plain(run6.to_sample(run6.build(a, "c0"))), plain(run6.to_sample(run6.build(a, "c2", b)))
        self.assertEqual(s2["time_series"], s0["time_series"])
        self.assertNotEqual(s2["time_series_text"], s0["time_series_text"])

    def test_c4_curve_is_zeros(self):
        s = run6.to_sample(run6.build(case(15), "c4"))
        self.assertTrue(all(v == 0.0 for v in s["time_series"][0]))


if __name__ == "__main__":
    unittest.main()
