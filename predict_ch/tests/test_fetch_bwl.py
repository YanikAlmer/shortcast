"""predict_ch.fetch_bwl keeps every observation it has seen, on made-up snapshots (no network)."""
import csv
import gzip
import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from predict_ch import bwl_data
from predict_ch import fetch_bwl as F

COLS = ["obs", "validFrom", "status", "product", "atc", "gtin", "pub", "start", "expected", "updated", "remark", "count"]
CUBE = "https://health.ld.admin.ch/fones/supply-disruptions"


def ob(day: str, rid: str, status: str = "open", remark: str = "") -> dict:
    return {"obs": f"{CUBE}/observation/{day}/{rid}", "validFrom": day, "status": f"{CUBE}/status/{status}",
            "product": f"{CUBE}/product/{rid}", "atc": "J01CA04", "gtin": "7680000000001", "pub": "2026-06-01",
            "start": "2026-06-01", "expected": "2027-01-31", "updated": day, "remark": remark, "count": "1"}


def as_csv(rows: list[dict]) -> str:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=COLS, lineterminator="\r\n")
    w.writeheader()
    w.writerows(rows)
    return buf.getvalue()


def names_csv(rids: list[str]) -> str:
    lines = ["product,lang,name"]
    for rid in rids:
        lines += [f"{CUBE}/product/{rid},de,Name {rid}", f"{CUBE}/product/{rid},fr,Nom {rid}"]
    return "\r\n".join(lines) + "\r\n"


class MergeTest(unittest.TestCase):
    def test_vanished_observation_is_kept_with_its_last_day(self):
        day1 = [ob("2026-12-07", "a"), ob("2026-12-07", "b")]
        rows, _ = F.merge([], day1, "2026-12-07")
        day2 = [ob("2026-12-07", "a"), ob("2026-12-08", "a")]      # b left the cube
        rows, st = F.merge(rows, day2, "2026-12-08")
        by = {r["obs"]: r for r in rows}
        b = by[ob("2026-12-07", "b")["obs"]]
        self.assertEqual((b["first_fetched"], b["last_fetched"]), ("2026-12-07", "2026-12-07"))
        a = by[ob("2026-12-07", "a")["obs"]]
        self.assertEqual((a["first_fetched"], a["last_fetched"]), ("2026-12-07", "2026-12-08"))
        self.assertEqual(len(rows), 3)
        self.assertEqual((st["new"], st["refreshed"], st["kept_not_in_download"]), (1, 1, 1))

    def test_gap_is_not_filled(self):
        rows, _ = F.merge([], [ob("2026-10-27", "a"), ob("2026-11-12", "a")], "2026-11-12")
        self.assertEqual(sorted(r["validFrom"] for r in rows), ["2026-10-27", "2026-11-12"])

    def test_same_snapshot_twice_changes_nothing(self):
        snap = [ob("2026-12-07", "a"), ob("2026-12-07", "b")]
        once, _ = F.merge([], snap, "2026-12-07")
        twice, st = F.merge(once, snap, "2026-12-07")
        self.assertEqual(once, twice)
        self.assertEqual((st["new"], st["changed"]), (0, 0))

    def test_legacy_rows_get_their_newest_day(self):
        legacy = [ob("2026-12-06", "a")]
        rows, _ = F.merge(legacy, [], "2026-12-06")
        self.assertEqual((rows[0]["first_fetched"], rows[0]["last_fetched"]), ("2026-12-06", "2026-12-06"))

    def test_changed_values_take_the_new_download_but_keep_first_day(self):
        rows, _ = F.merge([], [ob("2026-12-07", "a")], "2026-12-07")
        rows, st = F.merge(rows, [ob("2026-12-07", "a", remark="Aktuell lieferbar")], "2026-12-09")
        self.assertEqual(st["changed"], 1)
        self.assertEqual((rows[0]["remark"], rows[0]["first_fetched"], rows[0]["last_fetched"]),
                         ("Aktuell lieferbar", "2026-12-07", "2026-12-09"))

    def test_products_are_never_dropped(self):
        m = F.merge_products({"a": {"name_de": "A", "name_fr": "A fr"}}, {"b": {"name_de": "B"}})
        self.assertEqual(sorted(m), ["a", "b"])


class MainTest(unittest.TestCase):
    """The whole run on a temporary data/ch/bwl with a fake endpoint."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = Path(self.tmp.name) / "bwl"
        frozen = self.out / bwl_data.FROZEN_NAME
        frozen.mkdir(parents=True)
        legacy = [ob("2026-12-06", "a"), ob("2026-12-06", "old")]
        for p in (self.out, frozen):
            (p / "supply_disruptions.csv").write_text(as_csv(legacy), encoding="utf-8")
            (p / "products.csv").write_text("rid,name_de,name_fr\na,A,A\nold,Old,Old\n", encoding="utf-8")
        self.calls = 0

    def tearDown(self):
        self.tmp.cleanup()

    def fake(self, rows, rids):
        def fetch(query):
            self.calls += 1
            return as_csv(rows) if "observation ?obs" in query else names_csv(rids)
        return fetch

    def run_day(self, day, rows, rids):
        with mock.patch("sys.stdout", new=io.StringIO()):
            return F.main([], out=self.out, today=day, fetch=self.fake(rows, rids))

    def running(self):
        with open(self.out / "supply_disruptions.csv", encoding="utf-8", newline="") as f:
            return list(csv.DictReader(f))

    def test_daily_copy_merge_and_second_run(self):
        # "old" (seen on 6 Dec) has left the cube; "a" goes on; "c" is new.
        snap = [ob("2026-12-06", "a"), ob("2026-12-08", "a"), ob("2026-12-08", "c")]
        self.assertEqual(self.run_day("2026-12-08", snap, ["a", "c"]), 0)
        daily = self.out / "daily" / "2026-12-08"
        self.assertTrue((daily / "COMPLETE").exists())
        self.assertEqual(gzip.open(daily / "supply_disruptions.csv.gz", "rt", encoding="utf-8", newline="").read(), as_csv(snap))
        rows = self.running()
        self.assertEqual(len(rows), 4)
        old = next(r for r in rows if r["product"].endswith("/old"))
        self.assertEqual(old["last_fetched"], "2026-12-06")
        before = (self.out / "supply_disruptions.csv").read_bytes()
        calls = self.calls
        self.assertEqual(self.run_day("2026-12-08", [ob("2026-12-08", "zzz")], ["zzz"]), 0)
        self.assertEqual(self.calls, calls)                        # nothing downloaded
        self.assertEqual((self.out / "supply_disruptions.csv").read_bytes(), before)
        prods = (self.out / "products.csv").read_text(encoding="utf-8")
        self.assertIn("old,Old,Old", prods)
        self.assertIn("c,Name c,Nom c", prods)

    def test_rebuild_equals_running_copy(self):
        self.run_day("2026-12-08", [ob("2026-12-08", "a")], ["a"])
        self.run_day("2026-12-09", [ob("2026-12-09", "b")], ["b"])
        before = (self.out / "supply_disruptions.csv").read_bytes()
        with mock.patch("sys.stdout", new=io.StringIO()):
            F.main(["--rebuild"], out=self.out)
        self.assertEqual((self.out / "supply_disruptions.csv").read_bytes(), before)

    def test_empty_download_saves_nothing(self):
        with mock.patch("sys.stderr", new=io.StringIO()):
            self.assertEqual(self.run_day("2026-12-08", [], []), 1)
        self.assertFalse((self.out / "daily" / "2026-12-08").exists())


class LoaderChoiceTest(unittest.TestCase):
    def test_default_is_frozen(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("BWL_DATA", None)
            self.assertEqual(bwl_data.bwl_dir().name, "frozen-2026-12-06")
        with mock.patch.dict(os.environ, {"BWL_DATA": "live"}):
            self.assertEqual(bwl_data.bwl_dir().name, "bwl")

    def test_duration_reads_the_frozen_copy(self):
        from predict_ch import duration
        if os.environ.get("BWL_DATA") in (None, "", "frozen"):
            self.assertEqual(duration.DATA, bwl_data.frozen_dir())


if __name__ == "__main__":
    unittest.main()
