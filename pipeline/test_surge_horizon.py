"""Horizon parameter and the Swiss (BAG) source: python -m unittest pipeline/test_surge_horizon.py

The two-week default must give exactly what the model gave before the parameter existed;
test_surge_model.py (unchanged) checks the published Finnish behaviour.
"""
import math
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import forecast_surge as fs  # noqa: E402
import surge_model as m  # noqa: E402

FIXTURE = HERE / "fixtures" / "thl_weekly.csv"
DATA = m.parse_thl(FIXTURE.read_text(encoding="utf-8"))
TODAY = date(2026, 12, 3)


class HorizonTest(unittest.TestCase):
    def test_default_is_two_weeks(self):
        a, b = m.backtest(DATA), m.backtest(DATA, horizon=2)
        self.assertEqual(a, b)
        self.assertEqual(a["scores"]["model"]["mae_log_ratio"], 0.298)        # the published Finnish numbers
        self.assertEqual(a["scores"]["persistence"]["mae_log_ratio"], 0.451)
        self.assertEqual(m.fit_now(DATA, TODAY), m.fit_now(DATA, TODAY, horizon=2))
        self.assertEqual(m.nowcast(DATA, TODAY), m.nowcast(DATA, TODAY, horizon=2))

    def test_target_window(self):
        s = {date(2026, 1, 5) + timedelta(weeks=i): float(10 * (i + 1)) for i in range(8)}   # 10, 20, ..., 80
        t = date(2026, 1, 12)                                                               # weeks 1-2: 10 + 20
        self.assertAlmostEqual(m.target(s, t), math.log((30 + 40 + m.K) / (30 + m.K)))      # weeks 3-4
        self.assertAlmostEqual(m.target(s, t, 4), math.log((50 + 60 + m.K) / (30 + m.K)))   # weeks 5-6
        self.assertIsNone(m.target(s, date(2026, 2, 16), 4))                                # window past the data

    def test_rows_carry_the_horizon(self):
        r2 = {(r.pathogen, r.t): r for r in m.rows(DATA)}
        r4 = {(r.pathogen, r.t): r for r in m.rows(DATA, horizon=4)}
        k = ("flu", date(2025, 12, 1))
        self.assertEqual(r2[k].g, r4[k].g)                       # growth looks back only
        self.assertEqual(r4[k].nxt, DATA["flu"][date(2025, 12, 29)] + DATA["flu"][date(2025, 12, 22)])   # weeks 3-4 after t
        self.assertNotEqual(r2[k].y, r4[k].y)

    def test_no_lookahead_at_four_weeks(self):
        """Training at h=4 needs the target window closed: cutting the data at the last complete week changes nothing."""
        t = m.last_complete_week(TODAY)
        cut = {p: {d: v for d, v in s.items() if d <= t} for p, s in DATA.items()}
        self.assertEqual([round(c, 9) for c in m.fit_now(DATA, TODAY, 4)], [round(c, 9) for c in m.fit_now(cut, TODAY, 4)])

    def test_four_week_backtest_and_nowcast(self):
        b = m.backtest(DATA, horizon=4)
        self.assertEqual(b["horizon_weeks"], 4)
        self.assertIn("weeks 3-4 ahead", b["definitions"]["target"])
        self.assertLess(b["scores"]["model"]["mae_log_ratio"], b["scores"]["persistence"]["mae_log_ratio"])
        flu = {r["pathogen"]: r for r in m.nowcast(DATA, TODAY, horizon=4)}["flu"]
        self.assertEqual(flu["forecast_start"], date(2026, 12, 14))      # weeks 3-4 after week 48
        self.assertEqual(flu["forecast_end"], date(2026, 12, 27))

    def test_persistence_by_pathogen_matches_total(self):
        b = m.backtest(DATA)
        per = b["persistence_by_pathogen"]
        n = sum(v["n"] for v in per.values())
        self.assertEqual(n, b["scores"]["persistence"]["n"])
        pooled = sum(v["mae_log_ratio"] * v["n"] for v in per.values()) / n
        self.assertAlmostEqual(pooled, b["scores"]["persistence"]["mae_log_ratio"], places=2)

    def test_seasonal_reaches_back_to_series_start(self):
        """BAG's flu series starts in 2013; the seasonal prior uses those years too."""
        s = {date.fromisocalendar(y, w, 1): 100.0 * (2 if w in (11, 12) else 1)
             for y in range(2013, 2018) for w in range(1, 53)}
        y, n = m.seasonal(s, date.fromisocalendar(2017, 10, 1))
        self.assertEqual(n, 4)          # 2013..2016; before this change the loop started in 2018 and found none
        self.assertAlmostEqual(y, math.log((400 + m.K) / (200 + m.K)))


BAG_HEADER = ("valueCategory,temporal,temporal_type,georegion,georegion_type,agegroup,agegroup_type,sex,type,value,pop,"
              "incValue,prct,inc14d,trend,deltaValue,deltaIncValue,incValuePrctChange,valueMean5y,dataComplete")


def bag_flu_csv(weeks: dict[date, int], region: str = "CH") -> str:
    lines = [BAG_HEADER]
    for d, v in sorted(weeks.items()):
        y, w, _ = d.isocalendar()
        lines.append(f"cases,{y}-W{w:02d},iso_week,{region},country,all,agegroup_ili_ari,all,all,{v},1,1,1,NA,rising,NA,NA,NA,NA,TRUE")
        lines.append(f"cases,{y}-W{w:02d},iso_week,{region},country,65+,agegroup_ili_ari,all,all,{v // 3},1,1,1,NA,rising,NA,NA,NA,NA,TRUE")
    return "\n".join(lines) + "\n"


class BagSourceTest(unittest.TestCase):
    def test_quote_lines_are_the_export_lines(self):
        weeks = {date(2026, 11, 2) + timedelta(weeks=i): 100 + 10 * i for i in range(4)}
        with tempfile.TemporaryDirectory() as d:
            text = bag_flu_csv(weeks)
            Path(d, "INFLUENZA_oblig.csv").write_text(text, encoding="utf-8")
            for name in ("COVID19_oblig", "RESPVIRUSES_sentinella"):
                Path(d, f"{name}.csv").write_text("valueCategory,temporal\n", encoding="utf-8")
            lines = fs.bag_lines(Path(d))
        got = lines["CH"][("flu", date(2026, 11, 23))]
        self.assertIn(got, text.splitlines())
        self.assertIn(",all,agegroup_ili_ari,", got)               # the all-ages row, not the 65+ one
        self.assertTrue(got.startswith("cases,2026-W48,"))

    def test_bag_refuses_to_publish(self):
        r = subprocess.run([sys.executable, str(HERE / "forecast_surge.py"), "--source", "bag", "--offline"],
                           capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("--dry-run only", r.stderr)


class ConsoleTest(unittest.TestCase):
    def test_prints_without_utf8_console(self):
        """The arrow in the summaries used to crash a cp1252 console or pipe."""
        env = {k: v for k, v in os.environ.items() if k not in ("PYTHONIOENCODING", "PYTHONUTF8")}
        env["PYTHONIOENCODING"] = "cp1252"
        r = subprocess.run([sys.executable, str(HERE / "forecast_surge.py"), "--thl", str(FIXTURE),
                            "--today", "2026-12-03", "--dry-run"], capture_output=True, env=env)
        self.assertEqual(r.returncode, 0, r.stderr.decode("utf-8", "replace"))
        self.assertIn("182 → 412", r.stdout.decode("utf-8"))


if __name__ == "__main__":
    unittest.main()
