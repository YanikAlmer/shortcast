"""What store() writes for an event whose date the page does not carry (ARC-125). No API calls and no database:
the model and the connection are stand-ins. Run: python -m unittest pipeline/test_keenable_signals.py"""
import sys
import unittest
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import keenable_signals as ks  # noqa: E402
from test_extract import BFARM, QUETIAPINE, event, run  # noqa: E402

COLUMNS = ["dedupe_key", "kind", "country", "substance_text", "substance_id", "company", "product_text", "cause_quote",
           "expected_end", "published_at", "source_url", "source_domain", "official", "via", "monitor_id", "extracted_by", "raw"]


class FakeConn:
    """Records every statement; the signal insert returns id 1, as a new row does."""

    def __init__(self):
        self.calls = []

    def execute(self, sql, params=None):
        self.calls.append((" ".join(sql.split()), params))
        return self

    def fetchone(self):
        return (1,)


class StoreTest(unittest.TestCase):
    def stored(self, **kw):
        events, _ = run([event(**QUETIAPINE, **kw)], items=[BFARM])
        conn = FakeConn()
        self.assertEqual(ks.store(conn, events, {"quetiapine": [7]}, "search"), 1)
        sql, params = conn.calls[0]
        self.assertTrue(sql.startswith("insert into signal ("), sql)
        return dict(zip(COLUMNS, params)), events

    def test_unsupported_date_and_product_are_not_stored(self):
        row, events = self.stored(expected_end="2027-06-30", product="Seroquel Prolong 50 mg")
        self.assertIsNone(row["expected_end"])
        self.assertIsNone(row["product_text"])
        self.assertEqual(row["cause_quote"], "Grund: Probleme in der Herstellung")
        # raw keeps what the model said, marked as not grounded.
        self.assertEqual(row["raw"].obj["ungrounded"], {"expected_end": "2027-06-30", "product": "Seroquel Prolong 50 mg"})
        self.assertIsNone(row["raw"].obj["expected_end"])
        tally = defaultdict(int)
        ks.count_ungrounded(events, tally)
        self.assertEqual(dict(tally), {"expected_end": 1, "product": 1})

    def test_supported_date_is_stored(self):
        row, _ = self.stored(expected_end="2027-01-31", product="Quetiapin - 1 A Pharma 50 mg Retardtabletten")
        self.assertEqual((row["expected_end"], row["product_text"]), ("2027-01-31", "Quetiapin - 1 A Pharma 50 mg Retardtabletten"))
        self.assertEqual(row["raw"].obj["ungrounded"], {})

    def test_rule_kind_without_rule_words_writes_no_regulator_rule(self):
        # An official domain and kind regulator_rule would put the quote into the ladder as a rule (store, last step).
        item = BFARM | {"url": "https://www.bfarm.de/x"}
        events, _ = run([event(**QUETIAPINE, kind="regulator_rule")], items=[item])
        self.assertTrue(events[0]["official"])
        conn = FakeConn()
        ks.store(conn, events, {"quetiapine": [7]}, "search")
        self.assertEqual(events[0]["kind"], "other")
        self.assertFalse(any("insert into regulator_rule" in sql for sql, _ in conn.calls))


if __name__ == "__main__":
    unittest.main()
