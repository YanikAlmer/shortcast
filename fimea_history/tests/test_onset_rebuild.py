"""The 42-day label and eligibility from a small made-up history, and the decision rule."""
from __future__ import annotations

import unittest

import pandas as pd

from fimea_history.history import episodes
from fimea_history.onset_rebuild import data_ready, decide, eligible_and_label, short_as_of, train_cutoffs

T = pd.Timestamp("2026-10-01")


def row(as_of, vnr, start, end, not_started=False):
    return {"as_of": pd.Timestamp(as_of), "vnr": vnr, "start": pd.Timestamp(start), "end": pd.Timestamp(end),
            "notified": pd.Timestamp("2026-01-01"), "not_started": not_started, "company": None}


class LabelTest(unittest.TestCase):
    def setUp(self):
        r = [
            row("2026-09-28", "A", "2026-09-01", "2026-12-01"),                   # listed at T: not eligible
            row("2026-09-28", "B", "2026-10-20", "2026-12-01", not_started=True),  # announced, not started: not eligible
            row("2026-09-28", "Z", "2026-08-01", "2026-12-31"),                   # in the first copy, stays
            row("2026-10-05", "A", "2026-09-01", "2026-12-01"), row("2026-10-05", "B", "2026-10-20", "2026-12-01", True),
            row("2026-10-05", "Z", "2026-08-01", "2026-12-31"),
            row("2026-10-05", "C", "2026-10-03", "2026-10-20"),                   # enters day 4: positive, even if it ends soon
            row("2026-11-12", "A", "2026-09-01", "2026-12-01"), row("2026-11-12", "Z", "2026-08-01", "2026-12-31"),
            row("2026-11-12", "D", "2026-12-01", "2027-01-15", not_started=True),  # enters day 42 as "not yet started": positive
            row("2026-11-13", "A", "2026-09-01", "2026-12-01"), row("2026-11-13", "Z", "2026-08-01", "2026-12-31"),
            row("2026-11-13", "D", "2026-12-01", "2027-01-15", True),
            row("2026-11-13", "E", "2026-11-13", "2027-01-15"),                   # enters day 43: negative
        ]
        self.c = pd.DataFrame(r)
        self.e = episodes(self.c)
        self.packs = pd.DataFrame({"vnr": list("ABCDEF"), "on_market": [True] * 5 + [False],
                                   "market_start": pd.to_datetime([None] * 6)})

    def test_eligible_and_42_day_label(self):
        out = self.packs.merge(eligible_and_label(self.packs, self.c, self.e, T), on="vnr").set_index("vnr")
        self.assertEqual(out.loc[["A", "B"], "eligible"].tolist(), [False, False])
        self.assertEqual(out.loc[["C", "D", "E"], "eligible"].tolist(), [True, True, True])
        self.assertFalse(out.loc["F", "eligible"])  # not on the market
        self.assertEqual(out.loc[["C", "D", "E"], "label"].tolist(), [1, 1, 0])

    def test_market_start_after_cutoff_is_not_eligible(self):
        p = self.packs.assign(market_start=pd.to_datetime(["2026-10-15"] * 6))
        self.assertFalse(eligible_and_label(p, self.c, self.e, T)["eligible"].any())

    def test_features_use_only_copies_up_to_the_cutoff(self):
        s = short_as_of(self.c, pd.Timestamp("2026-10-05")).set_index("vnr")
        self.assertEqual(sorted(s.index), ["A", "B", "C", "Z"])  # D and E are not known yet
        self.assertEqual(s.loc["C", "notified_date"], pd.Timestamp("2026-10-05"))  # first copy, not Fimea's date
        s2 = short_as_of(self.c, pd.Timestamp("2026-11-12")).set_index("vnr")
        self.assertEqual(s2.loc["C", "end_date"], pd.Timestamp("2026-11-12"))  # gone by then: ends that day
        self.assertFalse(s2.loc["C", "active"])

    def test_train_cutoffs_respect_the_split(self):
        self.assertEqual([str(t.date()) for t in train_cutoffs(pd.Timestamp("2026-11-17"))],
                         ["2026-09-15", "2026-09-22", "2026-09-29", "2026-10-06"])
        self.assertEqual(len(train_cutoffs(pd.Timestamp("2026-11-10"))), 3)


class DecideTest(unittest.TestCase):
    def test_rule(self):
        self.assertEqual(decide(0.02, [0.01, 0.1], [0.0, 0.1]), "replace")
        self.assertEqual(decide(-0.02, [0.01, 0.1], [0.01, 0.1]), "keep")
        self.assertEqual(decide(0.02, [-0.01, 0.1], [0.01, 0.1]), "keep")  # new does not beat the rule, current does
        self.assertEqual(decide(0.005, [0.01, 0.1], [0.01, 0.1]), "undecided")
        self.assertTrue(decide(0.02, [-0.01, 0.1], [-0.02, 0.1]).startswith("undecided; the rule of thumb"))

    def test_refuses_without_data(self):
        class C:
            def __init__(self, d): self.as_of = pd.Timestamp(d)
        ok, why = data_ready([C("2026-12-07")])
        self.assertFalse(ok)
        self.assertIn("2026-12-29", why)
        days = pd.date_range("2026-12-08", "2026-12-29").tolist()
        self.assertTrue(data_ready([C(d) for d in days])[0])
        self.assertFalse(data_ready([C(d) for d in days if d.day not in (15, 16, 17, 18)])[0])


class ComparisonPathTest(unittest.TestCase):
    """The test-time path (ARC-90 headline twice, paired difference, decision) on synthetic random scores."""

    def test_runs_end_to_end_on_synthetic_data(self):
        import sys
        import numpy as np
        from fimea_history import ROOT
        from fimea_history.onset_rebuild import paired_difference
        sys.path.insert(0, str(ROOT / "pipeline"))
        from onset_headline import headline
        rng = np.random.default_rng(1)
        def date(T, strong):
            y = (rng.random(600) < 0.05).astype(int)
            return {"T": pd.Timestamp(T), "y": y, "cluster": np.array([f"s{i % 150}" for i in range(600)]),
                    "rule": rng.random(600), "model": rng.random((3, 600)) + strong * y}
        new = [date("2026-11-10", 0.6), date("2026-11-17", 0.6)]
        cur = [dict(d, model=rng.random((3, 600))) for d in new]
        hn, hc = headline(new, boot=50), headline(cur, boot=50)
        pdiff = paired_difference(new, cur, boot=50)
        self.assertGreater(pdiff["auc_new_minus_current"], 0.05)
        self.assertEqual(decide(pdiff["auc_new_minus_current"], hn["ci95"]["auc_difference"], hc["ci95"]["auc_difference"]), "replace")


if __name__ == "__main__":
    unittest.main()
