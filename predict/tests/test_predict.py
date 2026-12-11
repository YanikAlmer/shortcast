"""Tests use small synthetic fixtures. They never touch data/ or the measured numbers."""
import unittest
from datetime import date

from predict.estimator import SlipEstimator, bucket
from predict.model import SlipModel, _company_key, describe, form_of
from predict.register import product_text, score
from predict.labels import label_pair
from predict.pf_parse import parse_page

STORED = """# GEFINA tabletti, kalvopäällysteinen 5 mg

### *not_interested*Saatavuushäiriö

Ei saatavilla

GEFINA tabletti, kalvopäällysteinen

- 5 mg30 fol04.05.2026 - 01.10.2026
- 5 mg100 fol17.04.2026 - 14.01.2027

Saatavilla

Saman valmisteen muut pakkaukset ja/tai vaihtokelpoiset valmisteet

GEFINA tabletti, kalvopäällysteinen

- 5 mg 100 fol

## Yhteystiedot

 SANDOZ A/S
Edvard Thomsens Vej 14
"""

LIVE = STORED.replace("- 5 mg30 fol04.05.2026 - 01.10.2026\n- 5 mg100 fol17.04.2026 - 14.01.2027",
                      "- 5 mg 30 fol 04.05.2026 - 09.02.2027")


def row(url, company, brand, slipped, days=0, start="2026-04-01"):
    return {"url": url, "company": company, "brand": brand, "slipped": slipped, "slip_days": days,
            "start": start, "t0": "2026-05-09"}


class ParseTest(unittest.TestCase):
    def test_parses_short_packages_only(self):
        p = parse_page(STORED)
        self.assertEqual(p["company"], "SANDOZ A/S")
        self.assertEqual(p["brand"], "GEFINA")
        self.assertEqual([(l.package, l.start, l.end) for l in p["lines"]],
                         [("5 mg30 fol", "2026-05-04", "2026-10-01"),
                          ("5 mg100 fol", "2026-04-17", "2027-01-14")])
        self.assertTrue(all(l.quote.startswith("- ") for l in p["lines"]))  # R1: verbatim quote

    def test_star_bullets(self):
        text = STORED.replace("- 5 mg30 fol04.05.2026", "*   5 mg 30 fol 04.05.2026")
        self.assertEqual(len(parse_page(text)["lines"]), 2)

    def test_open_ended_line(self):
        p = parse_page("Ei saatavilla\n\nX tabletti\n\n- 5 mg 30 fol 01.01.2026 - \n\nSaatavilla\n")
        self.assertEqual(p["lines"][0].end, None)


class LabelTest(unittest.TestCase):
    def test_slip_and_resolved(self):
        rec = {"url": "u", "stored": {"acquired_at": "2026-05-09T05:19:49Z", "content": STORED},
               "live": {"fetched_at": "2026-12-03T12:00:00+00:00", "content": LIVE}}
        rows = {r["package"]: r for r in label_pair(rec)}
        self.assertEqual(rows["5 mg30 fol"]["outcome"], "slipped")
        self.assertEqual(rows["5 mg30 fol"]["slip_days"], 131)
        self.assertEqual(rows["5 mg100 fol"]["outcome"], "resolved")
        self.assertFalse(rows["5 mg100 fol"]["slipped"])

    def test_new_notice_after_old_end_is_not_a_slip(self):
        live = STORED.replace("- 5 mg30 fol04.05.2026 - 01.10.2026", "- 5 mg 30 fol 02.12.2026 - 20.12.2026")
        rec = {"url": "u", "stored": {"acquired_at": "2026-05-09T05:19:49Z", "content": STORED},
               "live": {"fetched_at": "2026-12-03T12:00:00+00:00", "content": live}}
        rows = {r["package"]: r for r in label_pair(rec)}
        self.assertEqual(rows["5 mg30 fol"]["outcome"], "recurred")
        self.assertFalse(rows["5 mg30 fol"]["slipped"])

    def test_short_gap_is_dropped(self):
        rec = {"url": "u", "stored": {"acquired_at": "2026-11-20T00:00:00Z", "content": STORED},
               "live": {"fetched_at": "2026-12-03T12:00:00+00:00", "content": LIVE}}
        self.assertEqual(label_pair(rec), [])


class EstimatorTest(unittest.TestCase):
    def setUp(self):
        rows = [row(f"a{i}", "BADCO OY", "BAD", True, 120) for i in range(4)]
        rows += [row(f"g{i}", "GOODCO OY", "GOOD", False) for i in range(8)]
        rows += [row(f"o{i}", "OTHER", "OTH", i % 4 == 0, 60) for i in range(8)]
        self.est = SlipEstimator(rows)

    def predict(self, company, brand, start="2026-11-01"):
        return self.est.predict(product="X", package="1", official_end="2027-01-01",
                                company=company, brand=brand, today=date(2026, 12, 3), start=start)

    def test_shrinkage_never_certain(self):
        f = self.predict("BADCO OY", "BAD")
        self.assertGreater(f.slip_probability, 0.5)
        self.assertLess(f.slip_probability, 1.0)
        self.assertGreater(f.realistic_end, f.official_end)
        self.assertIn("4 of 4", f.rationale)

    def test_good_track_record_holds(self):
        f = self.predict("GOODCO OY", "GOOD")
        self.assertLess(f.slip_probability, 0.5)
        self.assertEqual(f.realistic_end, f.official_end)

    def test_unknown_company_uses_age_band_rate(self):
        f = self.predict("NEWCO", "NEW")
        self.assertAlmostEqual(f.slip_probability, self.est.p_age[0], places=3)
        self.assertEqual(len(f.evidence), 1)  # the age band only

    def test_older_shortages_slip_more(self):
        rows = [row(f"n{i}", "C", "B", i < 1, 60, start="2026-05-01") for i in range(10)]
        rows += [row(f"o{i}", "C", "B", i < 7, 60, start="2025-01-01") for i in range(10)]
        est = SlipEstimator(rows)
        young = est.predict(product="X", package="1", official_end="2027-01-01", company="Z",
                            brand="Z", today=date(2026, 12, 3), start="2026-11-20")
        old = est.predict(product="X", package="1", official_end="2027-01-01", company="Z",
                          brand="Z", today=date(2026, 12, 3), start="2025-06-01")
        self.assertLess(young.slip_probability, 0.3)
        self.assertGreater(old.slip_probability, 0.5)

    def test_r8_abstains_without_evidence(self):
        est = SlipEstimator([row(f"a{i}", f"C{i}", f"B{i}", True, 90) for i in range(10)])
        f = est.predict(product="X", package="1", official_end="2027-01-01",
                        company="UNSEEN", brand="UNSEEN", today=date(2026, 12, 3), start=None)
        self.assertGreater(f.slip_probability, 0.5)
        self.assertTrue(f.abstained)
        self.assertEqual(f.realistic_end, f.official_end)

    def test_overdue_end_date_is_never_short(self):
        f = self.est.predict(product="X", package="1", official_end="2026-11-01", company="GOODCO OY",
                             brand="GOOD", today=date(2026, 12, 3), start="2026-10-01")
        self.assertGreater(f.realistic_end, "2026-12-03")
        self.assertNotEqual(f.duration_bucket, "short")
        self.assertIn("already passed", f.rationale)

    def test_buckets(self):
        self.assertEqual((bucket(10), bucket(60), bucket(200)), ("short", "medium", "long"))



def mrow(i, product, slipped, start="2026-01-01", end="2026-07-01", n=1, alt=1):
    return {"url": f"u{i}", "company": "C", "brand": product.split()[0], "product": product,
            "slipped": slipped, "slip_days": 90 if slipped else 0, "start": start, "t0": "2026-05-09",
            "official_end_t0": end, "n_short_on_page": n, "alt_interchangeable": alt, "alt_same_substance": 0}


class ModelTest(unittest.TestCase):
    def test_form_of(self):
        self.assertEqual(form_of("KETIPINOR depottabletti"), "depot")
        self.assertEqual(form_of("ABBOTICIN infuusiokuiva-aine, liuosta varten"), "injection")
        self.assertEqual(form_of("GEFINA tabletti, kalvopäällysteinen"), "tablet")

    def test_learns_a_clear_signal_and_explains_it(self):
        rows = [mrow(i, "X depottabletti", i % 5 != 0, n=4, alt=0) for i in range(30)]
        rows += [mrow(100 + i, "Y tabletti", i % 5 == 0) for i in range(30)]
        m = SlipModel(rows, l2=1.0)
        hi = m.predict_row(mrow(999, "Z depottabletti", False, n=4, alt=0))
        lo = m.predict_row(mrow(998, "W tabletti", False))
        self.assertGreater(hi, 0.6)
        self.assertLess(lo, 0.4)
        self.assertTrue(0 < lo < hi < 1)

    def test_describe_signs(self):
        self.assertEqual(describe([("form_depot", 0.8), ("alt_interchangeable", -0.3)]),
                         ["slow-release form (+)", "interchangeable products available (-)"])


class RegisterTest(unittest.TestCase):
    def test_company_key_matches_page_and_register_names(self):
        self.assertEqual(_company_key("Teva Finland Oy"), _company_key("ratiopharm GmbH"))
        self.assertEqual(_company_key("ORION OYJ ORION PHARMA"), _company_key("Orion Corporation"))
        self.assertEqual(_company_key("N.V. Organon"), "ORGANON")
        self.assertEqual(_company_key(None), "?")

    def test_register_row_scores_like_a_page(self):
        rows = [mrow(i, "X depottabletti", i % 5 != 0, n=4, alt=0) for i in range(30)]
        rows += [mrow(100 + i, "Y tabletti", i % 5 == 0) for i in range(30)]
        pack = {"vnr": "123456", "name": "Ketipinor", "form": "depottabletti", "strength": "50 mg", "size_text": "100",
                "mah": "Orion Corporation", "parallel_import": False, "shortage_start": "2025-12-08",
                "shortage_end": "2027-04-19", "alt_interchangeable": 0, "alt_same_substance": 0, "n_short_on_page": 4}
        tab = pack | {"vnr": "654321", "name": "Gefina", "form": "tabletti", "n_short_on_page": 1,
                      "alt_interchangeable": 3, "shortage_start": "2026-11-20"}
        hi, lo = score([pack, tab], rows, date(2026, 12, 3))
        self.assertEqual(product_text(pack), "Ketipinor depottabletti")
        self.assertGreater(hi["probability"], lo["probability"])
        self.assertEqual(hi["horizon_days"], (date(2027, 4, 19) - date(2026, 12, 3)).days)
        # predicted_end moves past the official end only when the model calls a slip
        self.assertEqual(lo["predicted_end"], "2027-04-19" if lo["probability"] < 0.5 else lo["predicted_end"])
        self.assertTrue(all({"feature", "value"} <= set(d) for d in hi["drivers"]))


if __name__ == "__main__":
    unittest.main()
