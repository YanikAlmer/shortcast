"""The two plain layer-1 rankings: ordering, no value after t, and the prospective comparison."""
import contextlib
import io
import unittest

import numpy as np
import pandas as pd

from early_warning import panel as P
from early_warning import plain_rank as PR
from early_warning.backtest import Grid, plain_lists, prospective_plain, sib_days
from early_warning.tests.test_early_warning import DAY0, FIXTURE, UNITS, snapshots

# day 179 = 8 Dec 2026 (the freeze day); weekly forecast dates are days 0, 7, ..., so 182 = 11 Dec
REPORTS = {
    "a_old": ("A01AA01", 0, 40, ""),
    "a_new": ("A01AA01", 150, None, ""),
    "b_new": ("B01AB02", 186, None, ""),
    "c_new": ("C01CA24", 200, None, ""),
}


def quiet(f, *a, **k):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        r = f(*a, **k)
    return r, buf.getvalue()


class OrderTest(unittest.TestCase):
    N_SIB = np.array([[2, 3, 3, 0, 1]], float)
    DAYS = np.array([[5, 40, 10, 999, 1]], float)

    def top(self, kind, k, eligible=None):
        return np.flatnonzero(PR.plain_matrix(kind, self.N_SIB, self.DAYS, k, eligible)[0]).tolist()

    def test_most_reports_then_recency(self):
        self.assertEqual(self.top("most reports", 1), [2])        # 3 reports, 10 days beats 3 reports, 40 days
        self.assertEqual(self.top("most reports", 3), [0, 1, 2])

    def test_most_recent_then_count(self):
        self.assertEqual(self.top("most recent", 1), [4])         # 1 day ago
        self.assertEqual(self.top("most recent", 3), [0, 2, 4])

    def test_ties_fall_back_to_atc_order(self):
        z = np.zeros((1, 4))
        for kind in PR.PLAIN:
            self.assertEqual(np.flatnonzero(PR.plain_matrix(kind, z, z + 999, 2)[0]).tolist(), [0, 1])

    def test_eligible_only(self):
        el = np.array([[True, False, False, True, True]])
        self.assertEqual(self.top("most reports", 2, el), [0, 4])

    def test_unknown_kind(self):
        with self.assertRaises(ValueError):
            PR.plain_matrix("lifts", self.N_SIB, self.DAYS, 2)


class NoLookAheadTest(unittest.TestCase):
    def test_cutting_the_data_changes_no_list_before_the_cut(self):
        full = snapshots(FIXTURE, last_day=120)
        cut_day = 70
        cut = full[full.validFrom <= DAY0 + pd.Timedelta(days=cut_day)]
        a, b = P.build(full, UNITS), P.build(cut, UNITS)
        weeks = [t for t in b.t.unique() if t <= DAY0 + pd.Timedelta(days=cut_day)]
        self.assertTrue(weeks)
        for kind in PR.PLAIN:
            for t in weeks:
                ra = PR.plain_rank(a[a.t == t], kind).atc.tolist()
                rb = PR.plain_rank(b[b.t == t], kind).atc.tolist()
                self.assertEqual(ra, rb, f"{kind} {t}")

    def test_week_t_list_uses_only_week_t_inputs(self):
        rng = np.random.default_rng(1)
        n_sib = rng.integers(0, 4, (5, 6)).astype(float)
        days = rng.integers(0, 90, (5, 6)).astype(float)
        base = PR.plain_matrix("most recent", n_sib, days, 2)
        n2, d2 = n_sib.copy(), days.copy()
        n2[3:], d2[3:] = 0, 999                          # change every value after week 2
        other = PR.plain_matrix("most recent", n2, d2, 2)
        self.assertTrue((base[:3] == other[:3]).all())

    def test_vector_and_pandas_versions_agree(self):
        d = snapshots(FIXTURE)
        pan = P.build(d, UNITS)
        rep = P.reports(d)
        g = Grid(pan, rep[rep.new].reset_index())
        n_sib, days = sib_days(pan, g)
        for kind in PR.PLAIN:
            pr = pd.concat([PR.plain_rank(w, kind).head(2) for _, w in pan.groupby("t")])
            self.assertTrue((g.matrix(pr[["t", "atc"]]) == PR.plain_matrix(kind, n_sib, days, 2)).all())

    def test_plain_lists_report_the_measures(self):
        d = snapshots(FIXTURE)
        pan = P.build(d, UNITS)
        rep = P.reports(d)
        new = rep[rep.new].reset_index()
        g = Grid(pan, new)
        el = ~np.zeros(g.label.shape, bool)
        r = plain_lists(pan, g, el, np.zeros(len(new), bool))
        for kind in PR.PLAIN:
            for k in ("week_hits", "reports_caught_last_list", "fresh_caught_last_list",
                      "top10_closed_hits", "r11_30_closed_slots"):
                self.assertIn(k, r[kind])


class RuleTest(unittest.TestCase):
    def test_boot_passes_only_when_interval_above_zero(self):
        self.assertTrue(PR.boot_diff(np.array([3, 4, 3, 5]), np.array([1, 1, 2, 1]))["passes"])
        mixed = PR.boot_diff(np.array([3, 0, 0, 0, 0, 0]), np.array([0, 1, 0, 0, 0, 1]))
        self.assertEqual(mixed["diff"], 1.0)
        self.assertFalse(mixed["passes"])

    def test_decide(self):
        no = {"diff": 0.0, "passes": False}
        self.assertEqual(PR.decide({"most reports": no, "most recent": no}), "layer 1")
        self.assertEqual(PR.decide({"most reports": no, "most recent": {"diff": 5.0, "passes": True}}), "most recent")
        tie = {"diff": 5.0, "passes": True}
        self.assertEqual(PR.decide({"most recent": tie, "most reports": tie}), "most reports")


class ProspectiveTest(unittest.TestCase):
    def test_no_date_on_or_before_freeze_day_is_scored(self):
        r, _ = quiet(prospective_plain, snapshots(REPORTS, last_day=240), n_boot=50, out=None)
        self.assertGreater(r["closed_weeks"], 0)
        scored = pd.to_datetime(r["scored_weeks"])
        self.assertTrue(len(scored) > 0 and (scored > PR.FROZEN_ON).all())
        self.assertEqual(scored.min(), DAY0 + pd.Timedelta(days=182))
        self.assertFalse(r["readable"])
        self.assertEqual(r["decision"], "not readable yet")

    def test_data_to_6_dec_scores_nothing(self):
        r, text = quiet(prospective_plain, snapshots(REPORTS, last_day=177), n_boot=50, out=None)
        self.assertEqual((r["closed_weeks"], r["prospective_weeks"]), (0, []))
        self.assertEqual(len(text.strip().splitlines()), 1)


if __name__ == "__main__":
    unittest.main()
