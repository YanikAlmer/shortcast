"""Recall monitor: parser, substance mapping, the daily fetch rules, and the analysis counts.

Fixtures are hand-written pages in the layout of a Swissmedic notice, with invented content.
"""
import datetime as dt
import tempfile
import unittest
from pathlib import Path

import pandas as pd

from early_warning import recalls as R
from early_warning import recalls_analysis as A

FIX = Path(__file__).parent / "fixtures" / "recalls"
URL = R.LIST_URL + "/chargenrueckruf-test"
ROBOTS_OK = ("User-agent: *\nDisallow: /.*   # special\nDisallow: /*/sitemap\nAllow: /.imaging/\n\n"
             "User-agent: cludo\nDisallow: /\n\nSitemap: https://www.swissmedic.ch/sitemap.xml\n")
INDEX = "<sitemapindex><sitemap><loc>https://www.swissmedic.ch/de/sitemap.xml</loc></sitemap></sitemapindex>"


def page(name):
    return (FIX / name).read_text(encoding="utf-8")


def sitemap(*slugs):
    locs = [R.LIST_URL, R.LIST_URL + "/Archiv", "https://www.swissmedic.ch/de/other"] + [f"{R.LIST_URL}/{s}" for s in slugs]
    return "<urlset>" + "".join(f"<url><loc>{u}</loc></url>" for u in locs) + "</urlset>"


class FakeSite:
    def __init__(self, robots=ROBOTS_OK, slugs=("chargenrueckruf-a", "chargenrueckruf-b"), status=None):
        self.robots, self.slugs, self.status, self.calls = robots, slugs, status or {}, []

    def __call__(self, url):
        self.calls.append(url)
        if url in self.status:
            raise R.Stop(f"{url}: HTTP {self.status[url]}")
        if url == R.ROBOTS:
            return self.robots
        if url == "https://www.swissmedic.ch/sitemap.xml":
            return INDEX
        if url == "https://www.swissmedic.ch/de/sitemap.xml":
            return sitemap(*self.slugs)
        return page("single.html")


class TestParse(unittest.TestCase):
    def test_single(self):
        [r] = R.parse(page("single.html"), URL, "2026-12-06")
        self.assertEqual(r["published"], "2026-07-14")
        self.assertEqual(r["product"], "Testamox 500 mg, Filmtabletten")
        self.assertEqual(r["auth_no"], "12345")
        self.assertEqual(r["holder"], "Beispiel Pharma AG")
        self.assertEqual(r["batches"], "AB1234")
        self.assertEqual(r["level"], "patient")
        self.assertEqual(r["reason"], "Der Rückruf erfolgt aufgrund eines Out-of-Specification-Resultats bei der Gehaltsbestimmung.")
        self.assertEqual((r["source"], r["url"], r["recall_id"]), ("Swissmedic", URL, "chargenrueckruf-test"))

    def test_several_products_and_batches(self):
        a, b = R.parse(page("multi.html"), URL)
        self.assertEqual(a["batches"].split(";"), ["X100", "X101", "X102", "X103"])
        self.assertEqual(a["n_batches"], 4)
        self.assertEqual(b["batches"].split(";"), ["Y7-A1", "Y7-A2"])
        self.assertEqual((a["auth_no"], b["auth_no"]), ("23456", ""))
        self.assertEqual(b["substance_text"], "perindoprilum")
        self.assertEqual(a["level"], "retail")
        self.assertTrue(a["reason"].startswith("Es ist nicht auszuschliessen"))

    def test_unreadable_is_reported_not_dropped(self):
        with self.assertRaises(ValueError):
            R.parse(page("unreadable.html"), URL)
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "raw" / "2026-12-06" / "pages"
            p.mkdir(parents=True)
            for name in ("single.html", "unreadable.html"):
                (p / f"chargenrueckruf-{name}").write_text(page(name), encoding="utf-8")
            rec, bad = R.build(Path(d))
            self.assertEqual(len(rec), 1)
            self.assertEqual(list(bad.recall_id), ["chargenrueckruf-unreadable"])
            self.assertIn("no recall table", bad.problem[0])

    def test_split_batches(self):
        self.assertEqual(R.split_batches("5131, 5131-A1 und 5131-A2"), ["5131", "5131-A1", "5131-A2"])


class TestMapping(unittest.TestCase):
    def test_map(self):
        rec = pd.DataFrame({"auth_no": ["12345", "23456", "", "99999", "34567", "45678"]})
        reg = {"12345": {"J01CA04"}, "23456": {"C09BX02", "C09AA04"}, "34567": {"V01AA"}, "45678": set()}
        out = R.map_substances(rec, reg, {"J01CA04"})
        self.assertEqual(list(out.atc), ["J01CA04", "C09AA04;C09BX02", "", "", "", ""])
        self.assertEqual(list(out.atc_level), ["5", "5", "no auth number", "not in register", "group only", "no ATC"])
        self.assertEqual(list(out.notifiable), [True, False, False, False, False, False])


class TestRobots(unittest.TestCase):
    def test_wildcards(self):
        rb = R.Robots(ROBOTS_OK)
        self.assertTrue(rb.allowed(R.LIST_URL + "/chargenrueckruf-x.html"))
        self.assertFalse(rb.allowed("https://www.swissmedic.ch/.rest/news/v1?lang=de"))
        self.assertTrue(rb.allowed("https://www.swissmedic.ch/.imaging/x.png"))
        self.assertFalse(rb.allowed("https://www.swissmedic.ch/de/sitemap.xml"))
        self.assertEqual(rb.sitemaps, ["https://www.swissmedic.ch/sitemap.xml"])


class TestFetch(unittest.TestCase):
    def test_first_pass_then_day_left_alone_then_only_new(self):
        with tempfile.TemporaryDirectory() as d:
            site = FakeSite()
            r = R.fetch(Path(d), dt.date(2026, 12, 6), get=site, pause=0)
            self.assertEqual(r["new"], 2)
            self.assertTrue(all(".rest" not in u for u in site.calls))
            again = FakeSite()
            self.assertTrue(R.fetch(Path(d), dt.date(2026, 12, 6), get=again, pause=0)["skipped"])
            self.assertEqual(again.calls, [])
            later = FakeSite(slugs=("chargenrueckruf-a", "chargenrueckruf-b", "chargenrueckruf-c"))
            r = R.fetch(Path(d), dt.date(2026, 12, 7), get=later, pause=0)
            self.assertEqual(r["new"], 1)
            self.assertEqual(sum("chargenrueckruf-" in u for u in later.calls), 1)

    def test_stops_on_robots_change_and_errors(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(R.Stop):
                R.fetch(Path(d), dt.date(2026, 12, 6), get=FakeSite(robots="User-agent: *\nDisallow: /de/\n"), pause=0)
            bad = FakeSite(status={R.LIST_URL + "/chargenrueckruf-b.html": 403})
            with self.assertRaises(R.Stop):
                R.fetch(Path(d), dt.date(2026, 12, 6), get=bad, pause=0)
            self.assertFalse((Path(d) / "raw" / "2026-12-06").exists(), "a stopped pass must leave no day folder")

    def test_block_page(self):
        with self.assertRaises(R.Stop):
            R.check_page("<html><h1>Access denied</h1></html>", URL)


class TestAnalysis(unittest.TestCase):
    def setUp(self):
        day = pd.Timestamp
        # two reports, both new (first snapshot is 2026-06-12); r2 is for another product of the same substance
        self.rep = pd.DataFrame({
            "atc": ["J01CA04", "J01CA04", "N02BE01"],
            "first_seen": [day("2026-07-20"), day("2026-10-30"), day("2026-08-01")],
            "auth": ["12345", "55555", "77777"], "new": [True, True, True]},
            index=pd.Index(["r1", "r2", "r3"], name="rid"))
        self.rec = pd.DataFrame({"recall_id": ["a", "b"], "published": ["2026-07-14", "2026-03-01"],
                                 "auth_no": ["12345", "12345"], "atc": ["J01CA04", "J01CA04"],
                                 "notifiable": [True, True], "level": ["patient", "retail"]})

    def test_followed(self):
        f = A.follow(self.rec, self.rep, first=pd.Timestamp("2026-06-12"), last=pd.Timestamp("2026-12-06"))
        a = f[f.recall_id == "a"].iloc[0]
        self.assertTrue(a.evaluable_42 and a.evaluable_90)
        self.assertTrue(a.product_42)          # r1, 6 days later, same authorisation number
        self.assertTrue(a.substance_42)
        self.assertTrue(a.subgroup_90)
        b = f[f.recall_id == "b"].iloc[0]
        self.assertFalse(b.evaluable_42)       # before BWL's first snapshot

    def test_wilson(self):
        lo, hi = A.wilson(0, 10)
        self.assertEqual(lo, 0.0)
        self.assertAlmostEqual(hi, 0.2775, places=3)


if __name__ == "__main__":
    unittest.main()
