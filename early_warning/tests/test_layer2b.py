"""Layer 2b/2c: the prospective mode scores only dates after 6 Dec 2026, with the frozen exposure."""
import contextlib
import io
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from early_warning import layer2b as L
from early_warning.backtest import prospective
from early_warning.score import rank_matrix
from early_warning.tests.test_early_warning import DAY0, snapshots

# day 177 = 6 Dec 2026; weekly forecast dates are days 0, 7, ..., so 175 = 4 Dec and 182 = 11 Dec
UNITS = ["A01AA01", "B01AB01", "B01AB02", "C01CA24", "D08AC02"]
REPORTS = {
    "a_old": ("A01AA01", 0, 40, ""),
    "a_new": ("A01AA01", 150, None, ""),
    "b_new": ("B01AB02", 186, None, ""),   # appears after 6 Dec: a prospective report
    "c_new": ("C01CA24", 200, None, ""),   # a new shortage (nothing open for C01CA24 before)
}


def frozen() -> pd.DataFrame:
    n = pd.Series([1, 3, 50, 8, 0], index=pd.Index(UNITS, name="atc"), name="n_packs")
    t = pd.DataFrame({"n_packs": n, "cheap": [False, True, False, False, False]}, index=n.index)
    t = t.join(L.exposure_flags(n))
    t.attrs["register_as_of"] = L.REGISTER_AS_OF
    return t


def quiet(f, *a, **k):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        r = f(*a, **k)
    return r, buf.getvalue()


class ProspectiveTest(unittest.TestCase):
    def test_no_date_on_or_before_freeze_day_is_scored(self):
        d = snapshots(REPORTS, last_day=240)
        r, _ = quiet(prospective, d, frozen(), n_sim=20, out=None)
        self.assertGreater(r["closed_weeks"], 0)
        scored = pd.to_datetime(r["scored_weeks"])
        self.assertTrue(len(scored) > 0 and (scored > L.FROZEN_ON).all())
        self.assertEqual(scored.min(), DAY0 + pd.Timedelta(days=182))
        self.assertEqual(r["new_reports"], 2)            # a_new (day 150) belongs to the backtest period
        self.assertFalse(r["readable"])

    def test_no_closed_week_prints_only_that(self):
        d = snapshots(REPORTS, last_day=200)             # 11 Dec + 42 days is past the last snapshot
        r, text = quiet(prospective, d, frozen(), n_sim=20, out=None)
        self.assertEqual(r["closed_weeks"], 0)
        self.assertEqual(len(text.strip().splitlines()), 1)
        self.assertIn("No closed prospective week yet", text)
        self.assertNotIn("scored_weeks", r)

    def test_data_ending_on_freeze_day(self):
        d = snapshots(REPORTS, last_day=177)
        r, text = quiet(prospective, d, frozen(), n_sim=20, out=None)
        self.assertEqual((r["closed_weeks"], r["prospective_weeks"]), (0, []))
        self.assertEqual(len(text.strip().splitlines()), 1)

    def test_backtest_period_labels_do_not_change_scored_weeks_set(self):
        """Extending the data adds scored weeks only after the freeze day, never before."""
        for last in (230, 260):
            r, _ = quiet(prospective, snapshots(REPORTS, last_day=last), frozen(), n_sim=10, out=None)
            self.assertTrue((pd.to_datetime(r["scored_weeks"]) > L.FROZEN_ON).all())


class FrozenExposureTest(unittest.TestCase):
    def test_committed_file_is_the_30_nov_register(self):
        t = L.load()
        self.assertEqual(t.attrs["register_as_of"], "2026-11-30")
        self.assertEqual(len(t), 353)
        self.assertEqual(tuple(int(v) for v in np.quantile(t.n_packs, [0.25, 0.5, 0.75])), L.CUTS)
        self.assertEqual(int(t.cheap.sum()), 63)            # Gate A's 63 cheap units

    def test_other_register_date_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "x.csv"
            p.write_text(L.FROZEN.read_text(encoding="utf-8").replace("2026-11-30", "2026-12-31", 1), encoding="utf-8")
            with self.assertRaises(SystemExit):
                L.load(p)

    def test_prospective_reads_the_frozen_file_by_default(self):
        r, _ = quiet(prospective, snapshots(REPORTS, last_day=170), None, n_sim=5, out=None)
        self.assertEqual(r["exposure_register"], "2026-11-30")

    def test_flags_from_cut_offs(self):
        f = L.exposure_flags(pd.Series([0, 2, 3, 4, 5, 13, 14]))
        self.assertEqual(f.packs_q2.tolist(), [False, False, True, True, False, False, False])
        self.assertEqual(f.packs_q3.tolist(), [False, False, False, False, True, True, False])
        self.assertEqual(f.packs_q4.tolist(), [False] * 6 + [True])


class ExposureTieBreakTest(unittest.TestCase):
    def test_exposure_breaks_score_ties_before_atc_order(self):
        W, U = 1, 4
        flags = np.zeros((W, U, 1), bool)
        z = np.zeros((W, U))
        weeks = np.array(["2026-12-11"], dtype="datetime64[D]")
        label = np.zeros((W, U), bool)
        plain = rank_matrix(flags, label, weeks, z, z, 2)
        expo = rank_matrix(flags, label, weeks, z, z, 2, exposure=np.array([1, 5, 0, 9]))
        self.assertEqual(np.flatnonzero(plain[0]).tolist(), [0, 1])     # ATC order
        self.assertEqual(np.flatnonzero(expo[0]).tolist(), [1, 3])      # most packs first


if __name__ == "__main__":
    unittest.main()
