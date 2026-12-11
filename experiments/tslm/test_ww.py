"""Tests for the wastewater cases, baselines, Claude reader and scoring. No network, no Claude calls.

    python -m unittest experiments.tslm.test_ww
"""
from __future__ import annotations

import copy
import json
import math
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

from experiments.tslm import fetch_ww, ww_baselines, ww_cases, ww_score
from experiments.tslm.readers import claude_ww

MONDAY = date(2025, 11, 3)          # ISO 2025-W45, in season and in the test split


def plant(start: date, days: int, f, every: int = 2, trend: str = "stagnant", region: str = "ZH",
          virus: str = "influenza_a") -> fetch_ww.Plant:
    """A plant with a sample every `every` days, value f(i) on day i."""
    p = fetch_ww.Plant("werdhoelzli", region, virus, pop=471000)
    for i in range(days):
        d = start + timedelta(days=i)
        if i % every == 0:
            p.value[d] = f(i)
            p.below_loq[d] = f(i) < 1e9
        p.trend[d] = trend
    return p


def weekly(first: date, weeks: int, f) -> dict:
    return {first + timedelta(weeks=i): float(f(i)) for i in range(weeks)}


class TestWastewaterSeries(unittest.TestCase):
    def test_mean7_is_trailing(self):
        v = {date(2025, 1, 1): 10.0, date(2025, 1, 5): 20.0, date(2025, 1, 9): 99.0}
        self.assertEqual(ww_cases.mean7(v, date(2025, 1, 5)), 15.0)       # 1 Jan and 5 Jan, not 9 Jan
        self.assertEqual(ww_cases.mean7(v, date(2025, 1, 7)), 15.0)
        self.assertIsNone(ww_cases.mean7(v, date(2024, 12, 31)))

    def test_window_carries_forward_over_a_gap(self):
        start = date(2025, 1, 1)
        v = {start + timedelta(days=i): float(i) for i in range(0, 200, 3) if not 100 <= i < 120}
        w = ww_cases.ww_window(v, start + timedelta(days=199))
        self.assertEqual(len(w), ww_cases.DAYS)
        self.assertNotIn(None, w)
        gap = [w[i] for i in range(len(w)) if 106 + 7 <= 72 + i < 120]   # days 113..119: no sample in 7 days
        self.assertTrue(gap and len(set(gap)) == 1)

    def test_window_none_without_early_data(self):
        start = date(2025, 1, 1)
        v = {start + timedelta(days=i): 1.0 for i in range(100, 200)}
        self.assertIsNone(ww_cases.ww_window(v, start + timedelta(days=199)))


class TestCases(unittest.TestCase):
    def setUp(self):
        self.p = plant(MONDAY - timedelta(days=400), 500, lambda i: 1e11 * (1 + i % 7))
        self.series = weekly(MONDAY - timedelta(weeks=60), 70, lambda i: 100)

    def test_case_fields_and_lengths(self):
        c = ww_cases.make_case(self.p, self.series, "ZH", MONDAY)
        self.assertIsNotNone(c)
        self.assertEqual(c["id"], "CH-werdhoelzli-flu_a-2025-W45")
        self.assertEqual(c["day_end"], "2025-11-09")
        self.assertEqual(len(c["ww128"]), 128)
        self.assertEqual(len(c["ww128_samples"]), 128)
        self.assertEqual(len(c["w16"]), 16)
        self.assertEqual(c["split"], "test")
        self.assertEqual(c["cases_2w"], "flat")
        self.assertEqual(c["ww_trend_now"], "flat")
        self.assertFalse(c["low_counts"])

    def test_no_look_ahead(self):
        """Changing anything dated after t_end (wastewater) or after week t (cases) leaves every input
        and feature unchanged; only the cases_2w label may move."""
        c0 = ww_cases.make_case(self.p, self.series, "ZH", MONDAY)
        t_end = MONDAY + timedelta(days=6)
        p2 = copy.deepcopy(self.p)
        for d in list(p2.value):
            if d > t_end:
                p2.value[d] *= 50
                p2.below_loq[d] = True
        for d in list(p2.trend):
            if d > t_end:
                p2.trend[d] = "sharply_rising"
        p2.method_starts.add(t_end + timedelta(days=1))
        s2 = {d: (v * 9 if d > MONDAY else v) for d, v in self.series.items()}
        c1 = ww_cases.make_case(p2, s2, "ZH", MONDAY)
        for k in ("ww128", "ww128_samples", "w16", "feat", "loq_share", "n_samples", "method_change",
                  "method_change_recent", "low_counts", "ww_trend_now", "bag_trend_raw"):
            self.assertEqual(c0[k], c1[k], k)
        self.assertEqual(c1["cases_2w"], "rising")

    def test_cases_2w_label(self):
        up = dict(self.series)
        for k in (1, 2):
            up[MONDAY + timedelta(weeks=k)] = 200.0
        self.assertEqual(ww_cases.make_case(self.p, up, "ZH", MONDAY)["cases_2w"], "rising")
        down = dict(self.series)
        for k in (1, 2):
            down[MONDAY + timedelta(weeks=k)] = 70.0      # (140+5)/(200+5) = 0.71 <= 0.8
        self.assertEqual(ww_cases.make_case(self.p, down, "ZH", MONDAY)["cases_2w"], "falling")
        near = dict(self.series)
        for k in (1, 2):
            near[MONDAY + timedelta(weeks=k)] = 120.0     # 1.2 < 1.25
        self.assertEqual(ww_cases.make_case(self.p, near, "ZH", MONDAY)["cases_2w"], "flat")

    def test_missing_future_week_drops_case(self):
        s = dict(self.series)
        s[MONDAY + timedelta(weeks=2)] = None
        self.assertIsNone(ww_cases.make_case(self.p, s, "ZH", MONDAY))

    def test_missing_week_in_input_is_not_zero(self):
        s = dict(self.series)
        del s[MONDAY - timedelta(weeks=5)]
        self.assertIsNone(ww_cases.make_case(self.p, s, "ZH", MONDAY))

    def test_trend_merge(self):
        for raw, want in (("sharply_rising", "rising"), ("rising", "rising"), ("stagnant", "flat"),
                          ("falling", "falling"), ("sharply_falling", "falling")):
            p = plant(MONDAY - timedelta(days=400), 500, lambda i: 1e11, trend=raw)
            c = ww_cases.make_case(p, self.series, "ZH", MONDAY)
            self.assertEqual((c["ww_trend_now"], c["bag_trend_raw"]), (want, raw))

    def test_too_few_samples(self):
        p = plant(MONDAY - timedelta(days=400), 500, lambda i: 1e11, every=4)    # 32 in 128 days
        self.assertIsNone(ww_cases.make_case(p, self.series, "ZH", MONDAY))

    def test_method_change_flags(self):
        p = copy.deepcopy(self.p)
        p.method_starts.add(MONDAY - timedelta(days=60))
        c = ww_cases.make_case(p, self.series, "ZH", MONDAY)
        self.assertEqual(c["method_change"], (MONDAY - timedelta(days=60)).isoformat())
        self.assertFalse(c["method_change_recent"])
        p.method_starts.add(MONDAY - timedelta(days=10))
        self.assertTrue(ww_cases.make_case(p, self.series, "ZH", MONDAY)["method_change_recent"])

    def test_split(self):
        self.assertEqual(ww_cases.split_of(date(2025, 6, 16)), "train")       # + 14 = 30 Jun
        self.assertIsNone(ww_cases.split_of(date(2025, 6, 17)))
        self.assertIsNone(ww_cases.split_of(date(2025, 6, 30)))
        self.assertEqual(ww_cases.split_of(date(2025, 7, 1)), "test")

    def test_ww_features_slope(self):
        p = plant(MONDAY - timedelta(days=400), 500, lambda i: 1e11 * math.exp(0.02 * i), every=1)
        c = ww_cases.make_case(p, self.series, "ZH", MONDAY)
        self.assertAlmostEqual(c["feat"]["ww_d14"], 0.28, delta=0.01)       # log(mean+1e9) ~ log(mean) here
        self.assertAlmostEqual(c["feat"]["ww_d7_lag7"], 0.14, delta=0.01)

    def test_build_skips_liechtenstein_and_uses_national_rsv(self):
        zh = plant(MONDAY - timedelta(days=400), 500, lambda i: 1e11, virus="respiratory_syncytial_virus")
        fl = plant(MONDAY - timedelta(days=400), 500, lambda i: 1e11, region="FL")
        idd = {"CH": {"rsv": self.series}, "ZH": {"flu": self.series}}
        cases = ww_cases.build({("werdhoelzli", "respiratory_syncytial_virus"): zh, ("li", "influenza_a"): fl}, idd)
        self.assertTrue(cases)
        self.assertEqual({c["cases_region"] for c in cases}, {"CH"})
        self.assertEqual({c["virus"] for c in cases}, {"rsv"})


def fake_case(i: int, virus: str, label: str, trend: str = "flat") -> dict:
    return {"id": f"c{i}-{virus}", "virus": virus, "split": "test", "in_season": True,
            "method_change_recent": False, "cases_2w": label, "ww_trend_now": trend, "low_counts": False,
            "week_end": f"2025-W{40 + i % 10}"}


class TestSample(unittest.TestCase):
    def test_same_seed_same_sample_and_balance(self):
        pool = [fake_case(i, v, cls) for i in range(60) for v in ("flu_a", "flu_b", "covid", "rsv")
                for cls in ww_cases.CLASSES]
        a, b = ww_cases.sample(pool, 1, per_cell=5), ww_cases.sample(pool, 1, per_cell=5)
        self.assertEqual([c["id"] + c["cases_2w"] for c in a], [c["id"] + c["cases_2w"] for c in b])
        self.assertEqual(len(a), 60)
        self.assertNotEqual([c["id"] for c in a], [c["id"] for c in ww_cases.sample(pool, 2, per_cell=5)])

    def test_trend_sample(self):
        pool = [fake_case(i, "covid", "flat", t) for i in range(20) for t in ww_cases.CLASSES]
        s = ww_cases.sample_trend(pool, 1, per_class=5)
        self.assertEqual(sorted(c["ww_trend_now"] for c in s).count("rising"), 5)
        with self.assertRaises(ValueError):
            ww_cases.sample_trend(pool, 1, per_class=50)


class TestBaselines(unittest.TestCase):
    def test_bootstrap_identical_models(self):
        cases = [fake_case(i, "flu_a", ww_cases.CLASSES[i % 3]) for i in range(30)]
        preds = {c["id"]: {"A": {"answer": "flat"}, "B": {"answer": "flat"}} for c in cases}
        r = ww_baselines.bootstrap(cases, preds, "A", "B", n=50)
        self.assertEqual((r["diff"], r["ci95"], r["helps"]), (0.0, [0.0, 0.0], False))

    def test_bootstrap_better_model_helps(self):
        cases = [fake_case(i, "flu_a", ww_cases.CLASSES[i % 3]) for i in range(60)]
        preds = {c["id"]: {"A": {"answer": "flat"}, "B": {"answer": c["cases_2w"]}} for c in cases}
        r = ww_baselines.bootstrap(cases, preds, "A", "B", n=200)
        self.assertTrue(r["helps"])
        self.assertEqual(r["n_weeks"], 10)

    def test_features(self):
        c = {"feat": {"g": 1, "g_prev": 2, "s": 3, "log_now": 4, "ww_d7": 5, "ww_d14": 6, "ww_d28": 7,
                      "ww_level": 8, "ww_trend_num": 9}}
        self.assertEqual(ww_baselines.features(c, "LR cases"), [1, 2, 3, 4])
        self.assertEqual(len(ww_baselines.features(c, "LR cases+WW")), 9)
        self.assertIsNone(ww_baselines.features(c, "LR cases+WW lag7"))
        self.assertEqual(ww_baselines.features(c, ww_baselines.TREND_MODEL), [5, 6, 7, 8])


def reader_case() -> dict:
    return {"id": "CH-werdhoelzli-flu_a-2025-W45", "virus": "flu_a", "plant": "werdhoelzli", "region": "ZH",
            "pathogen": "flu", "cases_region": "ZH", "day_end": "2025-11-09", "ww128": [1.5, 2.0] + [3.0] * 126,
            "w16": list(range(16)), "cases_2w": "rising", "ww_trend_now": "flat", "low_counts": True}


class TestClaudeReader(unittest.TestCase):
    def test_prompts(self):
        c = reader_case()
        p = claude_ww.prompt(c, "ww_trend_now", "ww")
        self.assertIn("influenza A at the werdhoelzli treatment plant", p)
        self.assertIn("1.5, 2, 3, 3", p)
        self.assertNotIn("Weekly", p)
        p = claude_ww.prompt(c, "cases_2w", "both")
        self.assertIn("lab-confirmed influenza cases in canton ZH", p)
        self.assertIn("0, 1, 2, 3", p)
        self.assertIn("(B + 5) / (A + 5)", p)
        self.assertNotIn("Wastewater", claude_ww.prompt(c, "cases_2w", "cases"))

    def test_run_writes_and_resumes(self):
        calls = []

        def fake(prompt, model, schema, cwd):
            calls.append(prompt)
            return {"answer": "(b)", "raw": "", "seconds": 0.5, "tokens": {"input_tokens": 3}}

        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "cases.jsonl").write_text(json.dumps(reader_case()) + "\n", encoding="utf-8")
            s = claude_ww.run("m", "cases_2w", "both", data=d, caller=fake)
            self.assertEqual(s["written"], 1)
            claude_ww.run("m", "cases_2w", "both", data=d, caller=fake)
            self.assertEqual(len(calls), 1)
            self.assertTrue((d / "pred_m-both__cases_2w.jsonl").exists())
            res = ww_score.score_all(d)
            self.assertEqual(res["cases_2w|main"]["m-both"]["all"]["all"]["accuracy"], 1.0)
            self.assertIn("majority class", res["ww_trend_now|main"])


class TestParse(unittest.TestCase):
    def test_parse_export(self):
        head = ("valueCategory,temporal,temporal_type,georegion1,georegion1_type,georegion2,georegion2_type,flow,conc,"
                "pop,value,valuePercentile7d,valueMean7d,valuePercentileMean7d,trend,delay7d,dataExpected,belowLoq,"
                "loq,methodDateFrom,methodDateTo,dataComplete")
        rows = ["influenza_a,2025-12-01,date,ZH,canton,werdhoelzli,wastewater_treatment_plant,NA,NA,471000,NA,NA,"
                "5e11,NA,stagnant,TRUE,TRUE,FALSE,NA,NA,2026-08-02,TRUE",
                "influenza_a,2025-12-03,date,ZH,canton,werdhoelzli,wastewater_treatment_plant,1,2,471000,9.5e11,NA,"
                "1e12,NA,rising,TRUE,TRUE,TRUE,32880,2026-08-03,NA,TRUE"]
        p = fetch_ww.parse("\n".join([head] + rows))[("werdhoelzli", "influenza_a")]
        self.assertEqual(p.value, {date(2025, 12, 3): 9.5e11})          # NA is absent, not zero
        self.assertEqual(p.below_loq, {date(2025, 12, 3): True})
        self.assertEqual(p.trend[date(2025, 12, 1)], "stagnant")
        self.assertEqual(p.method_starts, {date(2026, 8, 3)})
        self.assertEqual((p.region, p.pop), ("ZH", 471000))


if __name__ == "__main__":
    unittest.main()
