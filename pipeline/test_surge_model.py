"""Offline checks for the illness surge model: python -m unittest pipeline/test_surge_model.py"""
import math
import sys
import unittest
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import surge_model as m  # noqa: E402

DATA = m.parse_thl((HERE / "fixtures" / "thl_weekly.csv").read_text(encoding="utf-8"))


class SurgeModelTest(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(set(DATA), {"flu", "rsv", "covid", "rhino", "mycoplasma"})
        self.assertEqual(DATA["flu"][date(2026, 11, 23)], 248.0)

    def test_last_complete_week(self):
        self.assertEqual(m.last_complete_week(date(2026, 12, 3)), date(2026, 11, 23))   # Thu -> week ending Sun 29 Nov
        self.assertEqual(m.last_complete_week(date(2026, 12, 1)), date(2026, 11, 16))   # Tue: Sun 29 Nov is only 2 days back

    def test_backtest_beats_baselines(self):
        s = m.backtest(DATA)["scores"]
        self.assertLess(s["model"]["mae_log_ratio"], s["persistence"]["mae_log_ratio"])
        self.assertLess(s["model"]["mae_log_ratio"], s["seasonal_naive"]["mae_log_ratio"])
        self.assertLess(s["model"]["mae_log_ratio"], s["growth_only"]["mae_log_ratio"])
        self.assertGreater(s["model"]["precision"], s["growth_only"]["precision"])

    def test_no_lookahead_in_training(self):
        """Refitting on data cut at the last complete week gives the same coefficients."""
        today = date(2026, 12, 3)
        t = m.last_complete_week(today)
        cut = {p: {d: v for d, v in s.items() if d <= t} for p, s in DATA.items()}
        self.assertEqual([round(c, 9) for c in m.fit_now(DATA, today)], [round(c, 9) for c in m.fit_now(cut, today)])

    def test_nowcast(self):
        rows = {r["pathogen"]: r for r in m.nowcast(DATA, date(2026, 12, 3))}
        flu = rows["flu"]
        self.assertEqual((flu["cases_prev_2w"], flu["cases_last_2w"]), (182, 412))
        self.assertGreater(flu["ratio_used"], 1.5)
        self.assertTrue(flu["surge_alert"])
        self.assertEqual(flu["forecast_start"], date(2026, 11, 30))
        self.assertIn("Influenza;Year 2026 Week 48;248", flu["quote"])
        self.assertEqual(rows["rsv"]["ratio_used"], 1.0)        # 26 cases: below the 50-case floor
        self.assertEqual(rows["rhino"]["ratio_used"], 1.0)      # unvalidated: held flat
        self.assertFalse(rows["mycoplasma"]["validated"])

    def test_quote_is_verbatim(self):
        """R1: every quoted line exists in the THL file as fetched."""
        text = (HERE / "fixtures" / "thl_weekly.csv").read_text(encoding="utf-8")
        for r in m.nowcast(DATA, date(2026, 12, 3)):
            for line in r["quote"].splitlines():
                self.assertIn(line, text)

    def test_alert_floor(self):
        self.assertFalse(m.is_alert(math.log(1.4), 20))   # 20 -> 26 blip
        self.assertTrue(m.is_alert(math.log(1.4), 100))


if __name__ == "__main__":
    unittest.main()
