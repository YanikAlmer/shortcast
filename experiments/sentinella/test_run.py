"""Sentinella variants: no consultation or case week after t enters the forecast made at t.

    python -m unittest discover -s experiments/sentinella -t .
"""
import math
import unittest
from datetime import date, timedelta

from experiments.sentinella import run as R


def series(start: date, weeks: int, f) -> dict:
    return {start + timedelta(weeks=i): f(i) for i in range(weeks)}


START = date.fromisocalendar(2014, 1, 1)
N = 52 * 12   # to 2025
CASES = series(START, N, lambda i: 100 + 80 * math.sin(i / 8.3) + (i % 7) * 3)
CONSULT = series(START, N, lambda i: 2000 + 900 * math.sin((i + 1) / 8.3) + (i % 5) * 40)


class ConsultGrowth(unittest.TestCase):
    def test_reads_weeks_up_to_t_only(self):
        t = date.fromisocalendar(2020, 45, 1)
        g = R.consult_growth(CONSULT, t)
        later = {k: (v * 7 if k > t else v) for k, v in CONSULT.items()}
        self.assertEqual(g, R.consult_growth(later, t))
        earlier = dict(CONSULT)
        earlier[t] = earlier[t] * 2
        self.assertNotEqual(g, R.consult_growth(earlier, t))   # week t itself is used

    def test_lag_reads_one_week_older(self):
        t = date.fromisocalendar(2020, 45, 1)
        changed = dict(CONSULT)
        changed[t] = changed[t] * 3
        self.assertEqual(R.consult_growth(CONSULT, t, lag=1), R.consult_growth(changed, t, lag=1))

    def test_missing_week_gives_none(self):
        t = date.fromisocalendar(2020, 45, 1)
        gap = dict(CONSULT)
        gap[t - timedelta(weeks=2)] = None
        self.assertIsNone(R.consult_growth(gap, t))


class WalkForward(unittest.TestCase):
    def preds(self, consult, cases=CASES):
        return R.walk(R.items({"CH": cases}, {"CH": consult}))

    def test_forecasts_at_t_ignore_every_later_week(self):
        cut = date.fromisocalendar(2023, 2, 1)       # inside a test season
        base = self.preds(CONSULT)
        later = {k: (v * 1.9 if k > cut else v) for k, v in CONSULT.items()}
        other = self.preds(later)
        for v in R.VARIANTS:
            same = [k for k in base[v] if k[1] <= cut]
            self.assertTrue(same)
            for k in same:
                self.assertAlmostEqual(base[v][k][1], other[v][k][1], places=12, msg=f"{v} {k}")

    def test_case_weeks_after_t_only_move_the_target(self):
        cut = date.fromisocalendar(2023, 2, 1)
        base = self.preds(CONSULT)
        later = {k: (v * 1.5 if k > cut else v) for k, v in CASES.items()}
        other = self.preds(CONSULT, later)
        for v in R.VARIANTS:
            for k in base[v]:
                if k[1] <= cut:
                    self.assertAlmostEqual(base[v][k][1], other[v][k][1], places=12)

    def test_variant_0_is_the_surge_model(self):
        p = self.preds(CONSULT)
        ref = R.m.backtest({"flu": CASES}, pathogens=("flu",))
        self.assertEqual(len(p["v0"]), ref["scores"]["model"]["n"])
        self.assertEqual(round(R.mae(p["v0"]), 3), ref["scores"]["model"]["mae_log_ratio"])

    def test_missing_consultations_keep_the_row(self):
        gap = dict(CONSULT)
        t = date.fromisocalendar(2022, 46, 1)
        gap[t] = None
        p = self.preds(gap)
        self.assertEqual(set(p["v0"]), set(p["v1"]))
        self.assertEqual(set(p["v0"]), set(p["v2"]))


class Bootstrap(unittest.TestCase):
    def test_identical_predictions_give_zero(self):
        a = {("CH", START + timedelta(weeks=i)): (0.1 * i, 0.05 * i) for i in range(30)}
        b = R.boot(a, a)
        self.assertEqual((b["diff"], b["lo"], b["hi"]), (0.0, 0.0, 0.0))
        self.assertFalse(b["below_zero"])

    def test_weeks_are_blocks(self):
        a = {(r, START + timedelta(weeks=i)): (1.0, 0.0) for i in range(10) for r in ("x", "y")}
        b = {k: (1.0, 1.0) for k in a}
        res = R.boot(b, a)
        self.assertEqual(res["weeks"], 10)
        self.assertEqual(res["rows"], 20)
        self.assertTrue(res["below_zero"])


class Regions(unittest.TestCase):
    def test_week_needs_every_canton(self):
        d1, d2 = date(2024, 1, 1), date(2024, 1, 8)
        s = R.region_cases({"BE": {d1: 3.0, d2: 4.0}, "FR": {d1: 1.0, d2: None}, "JU": {d1: 0.0}}, ("BE", "FR", "JU"))
        self.assertEqual(s[d1], 4.0)
        self.assertIsNone(s[d2])

    def test_every_canton_in_one_region(self):
        cs = [c for v in R.REGION_CANTONS.values() for c in v]
        self.assertEqual(sorted(cs), sorted(R.fetch_idd.CANTONS))


if __name__ == "__main__":
    unittest.main()
