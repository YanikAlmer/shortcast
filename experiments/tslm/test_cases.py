"""Offline checks for the eval cases: python -m unittest experiments.tslm.test_cases

Uses hand-made series and a tiny hand-made BAG export, so no download is needed.
"""
import collections
import math
import unittest
from datetime import date, timedelta

from experiments.tslm import cases as cs
from experiments.tslm import fetch_idd

T0 = date.fromisocalendar(2023, 2, 1)   # in season, not 2020/21


def series(values, end=T0):
    """{monday: value}, the last value at week `end`."""
    return {end - timedelta(weeks=len(values) - 1 - i): v for i, v in enumerate(values)}


def case(values, end=T0, **kw):
    return cs.make_case("FI", "FI", "flu", series(values, end), end, **kw)


class LabelTest(unittest.TestCase):
    def test_rising(self):
        c = case([100 * 1.15 ** i for i in range(64)])
        self.assertEqual((c["recent"], c["window"], c["window64"]), ("rising",) * 3)

    def test_flat(self):
        c = case([200, 205, 198, 202] * 16)
        self.assertEqual((c["recent"], c["window"], c["window64"]), ("flat",) * 3)

    def test_falling(self):
        c = case([1e6 * 0.88 ** i for i in range(64)])
        self.assertEqual((c["recent"], c["window"], c["window64"]), ("falling",) * 3)

    def test_recent_is_surge_model_growth(self):
        # last two weeks 130+130 vs 100+100: log(265/205) = 0.257 >= log 1.25 = 0.223 -> rising
        c = case([100] * 62 + [130, 130])
        self.assertAlmostEqual(c["growth"], math.log(265 / 205), places=4)
        self.assertEqual(c["recent"], "rising")
        self.assertEqual(case([100] * 62 + [120, 120])["recent"], "flat")   # log(245/205) = 0.178

    def test_recent_and_window_can_disagree(self):
        # a long climb that turned down by a quarter in the last two weeks
        climb = [100 * 1.1 ** i for i in range(62)]
        c = case(climb + [0.75 * climb[-2], 0.75 * climb[-1]])
        self.assertEqual((c["recent"], c["window"]), ("falling", "rising"))

    def test_low_counts(self):
        self.assertTrue(case([30] * 62 + [20, 29])["low_counts"])
        self.assertFalse(case([30] * 62 + [20, 30])["low_counts"])

    def test_bag_trend_mapping(self):
        s = series([100] * 64)
        c = cs.make_case("CH", "ZH", "flu", s, T0, trend={T0: "stagnant"})
        self.assertEqual(c["bag_trend"], "flat")
        self.assertIsNone(case([100] * 64)["bag_trend"])


class WindowTest(unittest.TestCase):
    def test_no_value_after_week_end(self):
        s = series(list(range(1, 81)), end=T0 + timedelta(weeks=16))   # 16 weeks beyond T0
        c = cs.make_case("FI", "FI", "flu", s, T0)
        self.assertEqual(c["w64"][-1], s[T0])
        self.assertEqual(c["w16"], c["w64"][-16:])
        self.assertEqual((len(c["w16"]), len(c["w64"])), (16, 64))
        later = {v for d, v in s.items() if d > T0}
        self.assertFalse(later & set(c["w64"]))

    def test_no_value_after_week_end_in_built_cases(self):
        s = {T0 + timedelta(weeks=i): float(1000 + i) for i in range(-100, 40)}   # value encodes the week
        built = cs.build([("FI", "FI", {"flu": s}, {}, {})])
        self.assertTrue(built)
        for c in built:
            end = fetch_idd.week_monday(c["week_end"])
            self.assertEqual(max(c["w64"]), int(s[end]))

    def test_missing_week_is_not_zero(self):
        s = series([100.0] * 64)
        del s[T0 - timedelta(weeks=5)]                       # a week BAG does not list
        self.assertIsNone(cs.make_case("FI", "FI", "flu", s, T0))
        s = series([100.0] * 100, end=T0 + timedelta(weeks=36))
        s[T0 - timedelta(weeks=40)] = None                   # a blank cell, inside w64 only
        self.assertIsNone(cs.make_case("FI", "FI", "flu", s, T0))
        self.assertIsNotNone(cs.make_case("FI", "FI", "flu", s, T0 + timedelta(weeks=24)))

    def test_missing_week_in_bag_export(self):
        head = ("valueCategory,temporal,temporal_type,georegion,georegion_type,agegroup,agegroup_type,"
                "sex,type,value,pop,incValue,prct,inc14d,trend,deltaValue,deltaIncValue,incValuePrctChange,"
                "valueMean5y,dataComplete")
        rows = [f"cases,2023-W{w:02d},iso_week,ZH,canton,all,x,all,all,{v},1,0,0,NA,{tr},NA,NA,NA,NA,TRUE"
                for w, v, tr in ((1, "12", "NA"), (2, "NA", "NA"), (4, "15", "rising"))]
        rows.append("cases,2023-W05,iso_week,ZH,canton,all,x,all,A,99,1,0,0,NA,NA,NA,NA,NA,NA,TRUE")  # type A: dropped
        rows.append("cases,2023-W05,iso_week,XX,canton,all,x,all,all,99,1,0,0,NA,NA,NA,NA,NA,NA,TRUE")  # not a region
        text = "\n".join([head] + rows)
        flu = fetch_idd.parse_export("INFLUENZA_oblig", text)["ZH"]["flu"]
        w = date.fromisocalendar
        self.assertEqual(flu, {w(2023, 1, 1): 12.0, w(2023, 2, 1): None, w(2023, 4, 1): 15.0})
        self.assertIsNone(flu.get(w(2023, 3, 1)))            # absent week: unknown, not 0
        trend = fetch_idd.parse_export("INFLUENZA_oblig", text, "trend")["ZH"]["flu"]
        self.assertEqual(trend, {w(2023, 4, 1): "rising"})


class SampleTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        def wave(phase, n=400):
            return {date.fromisocalendar(2015, 1, 1) + timedelta(weeks=i):
                    float(round(500 + 450 * math.sin((i + phase) / 4.0)))
                    for i in range(n)}
        flat = {date.fromisocalendar(2015, 1, 1) + timedelta(weeks=i): float(300 + (i * 7) % 11)
                for i in range(400)}
        fi = {"flu": wave(0), "rsv": wave(3), "rhino": flat}
        ch = {"flu": wave(1), "covid": wave(5), "flu_consult": flat}
        small = {d: float(round(v / 40)) for d, v in wave(2).items()}   # a small canton: low counts
        cls.built = cs.build([("FI", "FI", fi, {}, {}), ("CH", "ZH", ch, {}, {}),
                              ("CH", "NW", {"flu": small, "covid": {d: float(round(v / 40)) for d, v in wave(6).items()}}, {}, {})])

    def test_same_seed_same_sample(self):
        a, b = cs.sample(self.built, seed=7), cs.sample(self.built, seed=7)
        self.assertEqual(a, b)
        self.assertNotEqual([c["id"] for c in a[0]], [c["id"] for c in cs.sample(self.built, seed=8)[0]])

    def test_sample_is_balanced_and_in_season(self):
        direction_cases, _ = cs.sample(self.built, seed=7)
        for country in ("FI", "CH"):
            mine = [c for c in direction_cases if c["country"] == country]
            counts = {k: sum(c["recent"] == k for c in mine) for k in cs.CLASSES}
            self.assertEqual(len(set(counts.values())), 1, counts)
        self.assertTrue(all(cs.sm.in_season(fetch_idd.week_monday(c["week_end"])) for c in direction_cases))
        self.assertEqual(len({c["id"] for c in direction_cases}), len(direction_cases))

    def test_swiss_cells_balanced_over_low_counts(self):
        direction_cases, _ = cs.sample(self.built, seed=7)
        ch = [c for c in direction_cases if c["country"] == "CH"]
        cells = collections.Counter((c["recent"], c["low_counts"]) for c in ch)
        self.assertEqual(cells, {(k, low): 50 for k in cs.CLASSES for low in (False, True)})
        self.assertTrue(all(c["stratum"] == f"{c['recent']}/{'low' if c['low_counts'] else 'not_low'}" for c in ch))

    def test_small_swiss_cell_stops(self):
        few = [c for c in self.built if not (c["country"] == "CH" and c["low_counts"] and c["recent"] == "flat")]
        few += [c for c in self.built if c["country"] == "CH" and c["low_counts"] and c["recent"] == "flat"][:10]
        with self.assertRaises(ValueError):
            cs.sample(few, seed=7)

    def test_finnish_draw_ignores_swiss_cases(self):
        fi_only = [c for c in self.built if c["country"] == "FI"]
        alone = cs.sample(fi_only, seed=7)[0]
        with_ch = [c for c in cs.sample(self.built, seed=7)[0] if c["country"] == "FI"]
        self.assertEqual(sorted(c["id"] for c in alone), sorted(c["id"] for c in with_ch))

if __name__ == "__main__":
    unittest.main()
