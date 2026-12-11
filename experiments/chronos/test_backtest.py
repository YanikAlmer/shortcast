"""Chronos-2 pilot checks: python -m unittest discover -s experiments/chronos -t .

The leak test changes every value after week t and checks that no forecast for t moves: with a fake
model that reads its whole input (always runs), and with Chronos-2 itself when the Chronos venv runs the
tests (skipped in the main .venv, where `chronos` is not installed).
"""
import math
import unittest
from datetime import date, timedelta

import numpy as np

from experiments.chronos import backtest as B
from experiments.chronos import rows as R

T = date.fromisocalendar(2024, 2, 1)


def series(values, start=date.fromisocalendar(2022, 1, 1)):
    return {start + timedelta(weeks=i): v for i, v in enumerate(values)}


def perturb_after(series_map, t, factor=7.0, add=1000.0):
    return {k: {d: (None if v is None else v * factor + add) if d > t else v for d, v in s.items()}
            for k, s in series_map.items()}


def fake_model(items):
    """Output depends on every input value and on the input length, so any leak would show."""
    out = []
    for it in items:
        x = it["target"] if isinstance(it, dict) else it
        x = np.atleast_2d(x)
        w = np.arange(1, x.shape[1] + 1)
        base = np.nansum(x * w, axis=1) + x.shape[1]
        if isinstance(it, dict):
            cov = it["past_covariates"]["ww"]
            base = base + np.nansum(cov * np.arange(1, cov.size + 1))
        out.append(np.repeat(base[:, None, None], B.STEPS, 1).repeat(len(B.QUANTILES), 2))
    return out


def data():
    rng = np.random.default_rng(1)
    return {"a": series(list(rng.integers(0, 500, 150).astype(float))),
            "b": series([None] * 20 + list(rng.integers(0, 50, 130).astype(float))),
            "c": series(list(rng.integers(0, 90, 150).astype(float)))}


class LeakTest(unittest.TestCase):
    def check(self, predict, variant, sm, t, covs=None, samples=None):
        before = B.forecast_week(predict, variant, sm, sorted(sm), t, covs)
        changed = perturb_after(sm, t)
        covs2 = None
        if samples is not None:
            start = B.first_week(changed)
            late = {d: v * 9 + 5 for d, v in samples.items() if d > t - timedelta(days=1)}
            covs2 = [B.ww_weekly({**samples, **late}, start, t)]
        after = B.forecast_week(predict, variant, changed, sorted(changed), t, covs2 or covs)
        self.assertEqual(len(before), len(after))
        for x, y in zip(before, after):
            self.assertEqual(x.keys(), y.keys())
            for k in x:
                np.testing.assert_array_equal(x[k], y[k], err_msg=f"{variant} {k} moved")
        return before

    def test_fake_model_u_g(self):
        sm = data()
        for variant in ("U", "G"):
            self.check(fake_model, variant, sm, T)

    def test_fake_model_detects_a_change_at_t(self):
        """The check is sensitive: changing week t itself does move the forecast."""
        sm = data()
        before = B.forecast_week(fake_model, "G", sm, sorted(sm), T)
        sm["a"][T] += 1
        after = B.forecast_week(fake_model, "G", sm, sorted(sm), T)
        self.assertFalse(np.array_equal(before[0]["a"], after[0]["a"]))

    def test_fake_model_c_covariate_cut(self):
        sm = data()
        start = B.first_week(sm)
        samples = {start + timedelta(days=i): float(i % 17) for i in range(0, 1050, 2)}
        covs = [B.ww_weekly(samples, start, T)]
        self.check(fake_model, "C", sm, T, covs, samples)

    def test_ww_weekly_cut_is_sunday_before_week_t(self):
        start = T - timedelta(weeks=2)
        samples = {T - timedelta(days=1): 4.0, T - timedelta(days=3): 2.0, T: 100.0, T + timedelta(days=3): 100.0,
                   start: 1.0}
        cov = B.ww_weekly(samples, start, T)
        self.assertEqual(len(cov), 3)
        self.assertEqual(cov[0], 1.0)
        self.assertEqual(cov[1], 3.0)            # Friday and Sunday of week t-1
        self.assertTrue(math.isnan(cov[2]))      # week t is never used

    def test_context_ends_at_t(self):
        s = series([1.0, None, 3.0, 4.0, 5.0])
        t = date.fromisocalendar(2022, 3, 1)
        x = B.context(s, date.fromisocalendar(2022, 1, 1), t)
        self.assertEqual(len(x), 3)
        self.assertTrue(math.isnan(x[1]))
        self.assertEqual(x[2], 3.0)


@unittest.skipUnless(__import__("importlib").util.find_spec("chronos"), "Chronos venv only")
class ChronosLeakTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.model = B.Model("cpu")
        cls.fi = R.load_fi()

    def test_g_and_u_on_finland(self):
        t = date.fromisocalendar(2023, 48, 1)
        for variant in ("G", "U"):
            LeakTest.check(self, self.model, variant, self.fi, t)

    def test_c_with_covariate(self):
        t = date.fromisocalendar(2023, 48, 1)
        start = B.first_week(self.fi)
        samples = {start + timedelta(days=i): 1e12 * (1 + math.sin(i / 20)) for i in range(0, 2400, 3)}
        LeakTest.check(self, self.model, "C", self.fi, t, [B.ww_weekly(samples, start, t)], samples)


class TargetTest(unittest.TestCase):
    def test_median_clipped_and_summed(self):
        q = [[-5, -2, 3], [0, 10, 20], [1, 2, 3], [4, 5, 6]]
        r = B.to_target(q, now=20, steps=(1, 2))
        self.assertAlmostEqual(r["y_hat"], math.log((0 + 10 + 5) / (20 + 5)))
        self.assertEqual((r["lo"], r["hi"]), (0, 23))
        self.assertAlmostEqual(B.to_target(q, 20, (3, 4))["y_hat"], math.log((7 + 5) / 25))


class BaselineTest(unittest.TestCase):
    def test_finnish_rows_reproduce_the_published_backtest(self):
        res = R.check_reproduces("FI")["FI"]
        self.assertEqual(res["ours"], {"model": 0.298, "persistence": 0.451, "n": 598})
        self.assertTrue(res["equal"])

    def test_per_row_matches_backtest_by_pathogen(self):
        fi = R.load_fi()
        bt = R.m.backtest(fi)
        rows = [r for r in R.test_rows("FI", fi=fi) if r.in_rule]
        for p, s in bt["model_by_pathogen"].items():
            mine = [r for r in rows if r.pathogen == p]
            self.assertEqual(len(mine), s["n"])
            self.assertEqual(round(R.mae((r.y, r.surge) for r in mine), 3), s["mae_log_ratio"])


if __name__ == "__main__":
    unittest.main()
