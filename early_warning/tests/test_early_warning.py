"""Layer-1 panel, score, backtest and substance list. Synthetic fixtures, except the last class,
which checks the section 2 numbers on data/ch/bwl/ and is skipped when that copy is missing."""
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from early_warning import panel as P
from early_warning import substances as S
from early_warning.backtest import Grid
from predict_ch.duration import DATA
from early_warning.score import PRIOR_ROWS, known_by, lifts, rank_all, rank_matrix

DAY0 = pd.Timestamp("2026-06-12")


def snapshots(reports: dict, last_day: int = 120) -> pd.DataFrame:
    """reports: rid -> (atc, first_day, close_day or None, remark). One row per report per day."""
    rows = []
    for rid, (atc, first, close, remark) in reports.items():
        end = last_day if close is None else min(close + 7, last_day)  # closed rows linger a week
        for day in range(first, end + 1):
            status = "closed" if close is not None and day >= close else "open"
            rows.append({"rid": rid, "atc": atc, "validFrom": DAY0 + pd.Timedelta(days=day), "status": status,
                         "start": DAY0 + pd.Timedelta(days=first + (30 if remark == "future" else -1)),
                         "pub": DAY0 + pd.Timedelta(days=first - 1), "remark": remark})
    return pd.DataFrame(rows).sort_values(["rid", "validFrom"]).reset_index(drop=True)


FIXTURE = {
    "a_old": ("A01AA01", 0, 40, ""),            # in the first snapshot: history only
    "a_new": ("A01AA01", 50, None, ""),          # new report, sibling had one within 90 days
    "b_old": ("B01AB01", 0, None, "Marktrückzug"),
    "b_new": ("B01AB02", 30, None, "future"),    # same ATC-4 as b_old, announced start
    "c_new": ("C01CA24", 100, None, ""),
}
UNITS = ["A01AA01", "B01AB01", "B01AB02", "C01CA24", "D08AC02"]


class PanelTest(unittest.TestCase):
    def setUp(self):
        self.d = snapshots(FIXTURE)
        self.pan = P.build(self.d, UNITS)

    def row(self, day, atc):
        t = DAY0 + pd.Timedelta(days=day)
        return self.pan[(self.pan.t == t) & (self.pan.atc == atc)].iloc[0]

    def test_reports_in_first_snapshot_are_not_new(self):
        rep = P.reports(self.d)
        self.assertEqual(set(rep[rep.new].index), {"a_new", "b_new", "c_new"})

    def test_label_window_is_after_t(self):
        # a_new is first seen on day 50: a label for weekly dates t with t < 50 <= t + 42
        self.assertFalse(self.row(7, "A01AA01").label)     # 7 + 42 = 49
        for day in (14, 21, 28, 35, 42, 49):
            self.assertTrue(self.row(day, "A01AA01").label, day)
        self.assertFalse(self.row(56, "A01AA01").label)    # already on the list

    def test_report_seen_on_t_is_history_not_label(self):
        # weekly dates are day 0, 7, ..., 98; c_new appears on day 100 -> label at 98, never a feature before
        r98 = self.row(98, "C01CA24")
        self.assertTrue(r98.label)
        self.assertFalse(r98.sib_open)

    def test_features(self):
        r = self.row(21, "A01AA01")   # a_old open until day 40
        self.assertTrue(r.sib_open)
        r = self.row(56, "A01AA01")   # a_new open since day 50
        self.assertTrue(r.sib_open and r.n_sib_90 == 2)
        self.assertTrue(self.row(35, "B01AB01").withdrawal)
        self.assertTrue(self.row(35, "B01AB01").sub_open)      # b_new open in the same ATC-4
        self.assertTrue(self.row(35, "B01AB02").future_start)  # start day 60 > t
        self.assertFalse(self.row(63, "B01AB02").future_start)
        self.assertFalse(self.row(35, "D08AC02")[P.FLAGS].any())

    def test_no_row_uses_a_later_snapshot(self):
        """Cutting the data at T must not change any feature on dates up to T."""
        for cut in (20, 45, 77):
            T = DAY0 + pd.Timedelta(days=cut)
            short = P.build(self.d[self.d.validFrom <= T], UNITS)
            cols = ["t", "atc"] + P.FLAGS + ["n_sib_90", "days_since"]
            a = self.pan[self.pan.t < T][cols].reset_index(drop=True)
            b = short[short.t < T][cols].reset_index(drop=True)
            pd.testing.assert_frame_equal(a, b)

    def test_features_at_refuses_future_rows(self):
        with self.assertRaises(AssertionError):
            P.features_at(self.d, DAY0, UNITS)


class ScoreTest(unittest.TestCase):
    def test_lift_is_one_without_labels(self):
        self.assertEqual(lifts(pd.DataFrame()), {f: 1.0 for f in P.FLAGS})

    def test_lift_shrinks_towards_one(self):
        h = pd.DataFrame({f: [False] * 100 for f in P.FLAGS})
        h["label"] = [True] * 10 + [False] * 90
        h.loc[:4, "sib_open"] = True                 # 5 rows, all hits
        lift = lifts(h)
        raw = 1.0 / 0.1
        self.assertGreater(lift["sib_open"], 1)
        self.assertLess(lift["sib_open"], raw)
        self.assertAlmostEqual(lift["sib_open"], ((5 + PRIOR_ROWS * 0.1) / (5 + PRIOR_ROWS)) / 0.1)

    def test_ranking_uses_only_known_labels(self):
        d = snapshots(FIXTURE)
        pan = P.build(d, UNITS)
        ranked, used = rank_all(pan)
        t = DAY0 + pd.Timedelta(days=63)
        self.assertTrue((known_by(pan, t).t + pd.Timedelta(days=42) <= t).all())
        # flipping a label that is not yet known at t leaves t's ranking unchanged
        pan2 = pan.copy()
        late = pan2.t > t - pd.Timedelta(days=42)
        pan2.loc[late, "label"] = ~pan2.loc[late, "label"]
        r1 = ranked[ranked.t == t].atc.tolist()
        r2 = rank_all(pan2)[0].query("t == @t").atc.tolist()
        self.assertEqual(r1, r2)


class GridTest(unittest.TestCase):
    def test_counts(self):
        d = snapshots(FIXTURE)
        pan = P.build(d, UNITS)
        new = P.reports(d).query("new").reset_index()
        g = Grid(pan, new)
        f = g.label.copy()                       # a perfect list
        res = g.evaluate(f)
        self.assertEqual(res["week_hits"], int(pan.label.sum()))
        self.assertEqual(res["reports_caught"], 3)
        self.assertEqual(res["reports_caught_last_list"], 3)
        self.assertEqual(res["false_alarms_per_week"], 0.0)
        # b_new day 30 (first list day 0), a_new day 50 (day 14), c_new day 100 (day 63)
        self.assertEqual(sorted(res["leads"]), [30, 36, 37])
        none = g.evaluate(np.zeros_like(g.label))
        self.assertEqual((none["week_hits"], none["reports_caught"]), (0, 0))
        r = g.draw("random", np.random.default_rng(0))
        self.assertTrue((r.sum(1) == min(30, len(UNITS))).all())


class SubstancesTest(unittest.TestCase):
    HTML = """<table><tr><th>ATC-Code*</th><th>Wirkstoff</th><th>Bemerkung</th></tr>
    <tr><td>A10A</td><td>Insuline und Analoga</td><td></td></tr>
    <tr><td>B01AB01</td><td>Heparin</td><td>&gt; 100 IE/mL</td></tr>
    <tr><td>J01</td><td>Antibiotika zur systemischen<br/>Anwendung</td><td>ohne J01Z</td></tr>
    <tr><td>B05ZB</td><td>Hämofiltrate</td><td></td></tr>
    <tr><td>V08AA</td><td>Kontrastmittel</td><td></td></tr></table>"""

    def test_annex_parse(self):
        rows = S.annex(self.HTML)
        self.assertEqual([r["atc"] for r in rows], ["A10A", "B01AB01", "J01", "B05ZB", "V08AA"])
        self.assertEqual(rows[2]["name"], "Antibiotika zur systemischen Anwendung")
        self.assertEqual(rows[1]["remark"], "> 100 IE/mL")

    def test_build_rules(self):
        units = S.build({"2026-06-15": S.annex(self.HTML)},
                        register={"A10AB01", "A10AE04", "J01CA04", "J01ZZ99", "J01", "B05ZB", "N02BE01"},
                        cube={"V08AA01", "B01AB01"})
        by = {u["atc"]: u["source"] for u in units}
        self.assertEqual(by, {"A10AB01": "register", "A10AE04": "register", "B01AB01": "annex",
                              "J01CA04": "register", "B05ZB": "group", "V08AA01": "cube"})

    def test_committed_list(self):
        units = S.load()
        codes = [u["atc"] for u in units]
        self.assertEqual(len(codes), len(set(codes)))
        self.assertTrue(300 <= len(codes) <= 400, len(codes))
        self.assertEqual(sum(u["source"] == "annex" for u in units), 199)


STRUCT = pd.DataFrame({
    "atc": ["A01AA01", "B01AB01", "B01AB02", "C01CA24"],
    "n_holders_independent": [1, 3, 1, 2],
    "share_injectable": [0.5, 0.0, 1.0, 0.2],
    "orig_gen": ["no_generic_listed", "original_and_generics", "original_only", None],
    "min_fap_chf": [2.0, 10.0, 50.0, 0.0],
})


class Layer2Test(unittest.TestCase):
    def test_cutoffs(self):
        f = P.structure_flags(UNITS, STRUCT)
        self.assertEqual(f.single_holder.tolist(), [True, False, True, False, False])
        self.assertEqual(f.injectable.tolist(), [True, False, True, False, False])
        self.assertEqual(f.no_generic.tolist(), [True, False, True, False, False])
        # prices above 0: 2, 10, 50 -> lowest quarter is <= 6.0; 0 counts as no price; D08AC02 has no row
        self.assertEqual(f.cheap.tolist(), [True, False, False, False, False])

    def test_panel_carries_static_flags(self):
        pan = P.build(snapshots(FIXTURE), UNITS, structure=STRUCT)
        per_unit = pan.groupby("atc")[P.FLAGS_L2].nunique()
        self.assertTrue((per_unit == 1).all().all())
        self.assertFalse(P.build(snapshots(FIXTURE), UNITS)[P.FLAGS_L2].any().any())

    def test_fast_ranker_matches_pandas(self):
        d = snapshots(FIXTURE)
        pan = P.build(d, UNITS, structure=STRUCT)
        g = Grid(pan, P.reports(d).query("new").reset_index())
        flags = P.FLAGS + P.FLAGS_L2
        cube = np.zeros(g.label.shape + (len(flags),), bool)
        cube[g.wi, g.ui] = pan[flags].to_numpy(bool)
        n_sib = np.zeros(g.label.shape); days = np.zeros(g.label.shape)
        n_sib[g.wi, g.ui] = pan.n_sib_90; days[g.wi, g.ui] = pan.days_since
        for top in (1, 2, 3):
            fast = rank_matrix(cube, g.label, g.weeks, n_sib, days, top)
            ranked, _ = rank_all(pan, flags)
            slow = g.matrix(ranked[ranked["rank"] <= top][["t", "atc"]])
            self.assertTrue((fast == slow).all(), top)

    def test_open_before(self):
        d = snapshots(FIXTURE)
        rep = P.reports(d)
        ob = P.open_before(d, rep[rep.new])
        # a_new (day 50): a_old closed on day 40 -> nothing open; b_new: different ATC-5; c_new: none
        self.assertEqual(ob.to_dict(), {"a_new": False, "b_new": False, "c_new": False})
        d2 = snapshots({**FIXTURE, "a_old": ("A01AA01", 0, None, "")})
        rep2 = P.reports(d2)
        self.assertTrue(P.open_before(d2, rep2[rep2.new])["a_new"])


@unittest.skipUnless((DATA / "supply_disruptions.csv").exists(), "no data/ch/bwl copy")
class Section2Test(unittest.TestCase):
    def test_numbers(self):
        c = P.section2_check()
        self.assertEqual((c["reports"], c["new"], c["sibling_90d"]), (179, 72, 36))
        self.assertEqual(c["subgroup_90d"], 55)


if __name__ == "__main__":
    unittest.main()
