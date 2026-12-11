"""predict_ch.calibrated: label variants, the table, and the texts. Synthetic BWL frames, except the last class,
which reproduces the audit's numbers on data/ch/bwl and is skipped when that copy is missing."""
import math
import unittest

import pandas as pd

from predict_ch import calibrated as C
from predict_ch import duration as D
from predict_ch.tests.tables import CAL, SCORES

DAY0 = pd.Timestamp("2026-06-12")
N_DAYS = 200
LAST = DAY0 + pd.Timedelta(days=N_DAYS - 1)


def report(rid, open_days, close_remark=None, expected_day=150, remark="", atc="J01AA01"):
    """Daily rows: open on days [0, open_days), then one closed row (if close_remark is given)."""
    out = []
    for k in range(open_days):
        out.append({"rid": rid, "validFrom": DAY0 + pd.Timedelta(days=k), "status": "open", "remark": remark,
                    "start": DAY0 - pd.Timedelta(days=10), "expected": DAY0 + pd.Timedelta(days=expected_day),
                    "gtin": "7680000000011", "atc": atc, "name": "X Tabl"})
    if close_remark is not None:
        out.append({**out[-1], "validFrom": DAY0 + pd.Timedelta(days=open_days), "status": "closed",
                    "remark": close_remark})
    return out


def frame(*reports):
    rows = [r for rep in reports for r in rep]
    # a report open on every day keeps the snapshot grid running to LAST
    rows += report("keep", N_DAYS, atc="J01ZZ99")
    return pd.DataFrame(rows).sort_values(["rid", "validFrom"]).reset_index(drop=True)


D_SYN = frame(report("avail", 40, "Wieder lieferbar / x / y"),
              report("other", 40, "Bei anderen Anbietern beziehen / x / y"),
              report("gone", 60),                                            # vanished on day 60
              report("wd", 40, "Marktrückzug / x / y"))


class LabelVariantsTest(unittest.TestCase):
    def setUp(self):
        self.df = D.rows(D_SYN)

    def labels(self, df, rid, h=30):
        return df[df.rid == rid][f"y{h}"].tolist()

    def test_doubtful_reports(self):
        self.assertEqual(C.doubtful(D_SYN), {"not_available": {"other"}, "vanished": {"gone"}})

    def test_today_labels_count_other_supplier_as_back(self):
        self.assertIn(0.0, self.labels(self.df, "other"))
        self.assertTrue(any(math.isnan(y) for y in self.labels(self.df, "gone")))   # unknown after it vanished

    def test_drop_removes_whole_reports(self):
        x = C.relabel(D_SYN, self.df, "drop")
        self.assertEqual(set(x.rid), {"avail", "wd", "keep"})

    def test_short_counts_them_as_still_short(self):
        x = C.relabel(D_SYN, self.df, "short")
        for rid in ("other", "gone"):
            self.assertTrue(all(y == 1.0 for y in self.labels(x, rid)), rid)        # every row inside the data
        self.assertEqual(self.labels(x, "avail"), self.labels(self.df, "avail"))    # an available closure stays back
        self.assertEqual(self.labels(x, "wd"), self.labels(self.df, "wd"))          # a withdrawal stays still short

    def test_rates_count_each_report_once(self):
        r = C.rates(self.df, 30, ci=False)
        total = sum(r[b]["reports"] for b in C.BUCKETS)
        self.assertAlmostEqual(total, self.df[self.df.y30.notna()].rid.nunique())


class TextTest(unittest.TestCase):
    t = pd.Timestamp("2026-12-06")

    def test_state(self):
        self.assertEqual(C.state(pd.Timestamp("2027-04-02"), "", self.t), ("dated", {30: "after", 90: "after"}))
        self.assertEqual(C.state(pd.Timestamp("2027-01-20"), "", self.t), ("dated", {30: "after", 90: "before"}))
        self.assertEqual(C.state(pd.Timestamp("2026-11-01"), "", self.t), ("dated", {30: "before", 90: "before"}))
        self.assertEqual(C.state(pd.NaT, "", self.t), ("no_date", {}))
        self.assertEqual(C.state(pd.Timestamp("2027-04-02"), "Vertriebseinstellung / x", self.t), ("withdrawn", {}))

    def test_dated_text_carries_counts_and_ranges(self):
        f = C.describe(CAL, pd.Timestamp("2027-01-20"), "", self.t)
        self.assertEqual(f["text"],
                         "BWL's date is more than 30 days away: in the reports so far, about 45 of 55 such packs were still "
                         "short after 30 days. BWL's date is within 90 days or already past: in the reports so far, "
                         "between 15% and 46% of such packs were still short after 90 days, depending on which "
                         "closures count as back in supply (about 9 of 56 with the labels used).")
        self.assertEqual(f["horizons"][1], {"days": 90, "bwl_date": "before", "reports": 56, "still_short": 9,
                                            "share": 0.17, "range": [0.15, 0.46]})

    def test_withdrawal_and_no_date_are_facts(self):
        for exp, rem, text in ((pd.Timestamp("2027-01-20"), "Marktrückzug", C.WITHDRAWN_TEXT), (pd.NaT, "", C.NO_DATE_TEXT)):
            f = C.describe(CAL, exp, rem, self.t)
            self.assertEqual((f["horizons"], f["text"]), ([], text))
            self.assertNotRegex(f["text"], r"\d")

    def test_accuracy_says_the_model_did_not_beat_the_table(self):
        a = C.accuracy_text(SCORES)
        self.assertIn("30 days, 43 reports: error score 0.119 for this table, 0.163 for BWL's date read as written "
                      "and 0.159 for a small model", a)
        self.assertIn("did not beat this table", a)
        b = C.accuracy_text({**SCORES, 30: {**SCORES[30], "model": 0.1}})
        self.assertIn("it scored lower at 30 days, on too few reports to replace this table", b)
        self.assertEqual(C.accuracy_text(None), "Too few new reports to test this table yet.")


@unittest.skipUnless((D.DATA / "supply_disruptions.csv").exists(), "data/ch/bwl is not in this checkout")
class RealDataTest(unittest.TestCase):
    """The audit's numbers (docs/course/model-audit-switzerland.md, section 2) on BWL's data to 6 Dec 2026."""

    @classmethod
    def setUpClass(cls):
        d = D.load()
        cls.d = d[d.validFrom <= pd.Timestamp("2026-12-06")].reset_index(drop=True)

    def test_today_rates_match_the_audit(self):
        cur = C.current(self.d)
        got = {(h, b): (round(cur[h][b]["share"], 3), round(cur[h][b]["reports"])) for h in (30, 90) for b in ("after", "before")}
        self.assertEqual(got, {(30, "after"): (0.82, 55), (30, "before"): (0.328, 42),
                               (90, "after"): (0.759, 25), (90, "before"): (0.165, 56)})
        self.assertEqual([cur[h][b]["range"] for h in (30, 90) for b in ("after", "before")], [False, True, True, True])

    def test_doubtful_counts(self):
        odd = C.doubtful(self.d)
        self.assertEqual((len(odd["not_available"]), len(odd["vanished"])), (27, 19))

    def test_new_report_scores_match_the_audit(self):
        s = C.new_report_scores(self.d)
        self.assertEqual(s[30], {"reports": 43, "still_short": 33, "announced_raw": 0.163, "announced": 0.119, "model": 0.159})
        self.assertEqual(s[90]["reports"], 24)


if __name__ == "__main__":
    unittest.main()
