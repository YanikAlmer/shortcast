"""Offline checks for the extraction rules (no API calls): python -m unittest pipeline/test_extract.py"""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent))
import extract as x  # noqa: E402

ITEM = {"url": "https://anwendungen.pharmnet-bund.de/lieferengpassmeldungen/x#LE1", "title": "Meldung",
        "text": "Wirkstoffe: Omeprazol\nGrund: Produktionsproblem beim Hersteller\nEnde: März 2027",
        "published_at": "2026-12-01"}


def event(**kw):
    base = dict(source_index=0, kind="manufacturing_problem", country=None, substance="omeprazole", company=None,
                product=None, cause_quote="Grund: Produktionsproblem beim Hersteller", expected_end=None,
                rule_valid_from=None, rule_valid_to=None)
    return x.Event(**(base | kw))


class FakeClient:
    def __init__(self, events):
        self.messages = self
        self._events = events

    def parse(self, **_):
        return SimpleNamespace(stop_reason="end_turn", parsed_output=x.Events(events=self._events))


def run(events, items=(ITEM,)):
    real = x._client
    x._client = lambda: FakeClient(events)
    try:
        return x.extract(list(items))
    finally:
        x._client = real


class EndDateTest(unittest.TestCase):
    def test_day(self):
        self.assertEqual(x.end_date("2027-03-15"), ("2027-03-15", "day"))

    def test_month_is_last_day(self):
        self.assertEqual(x.end_date("2027-02"), ("2027-02-28", "month"))
        self.assertEqual(x.end_date("2028-02"), ("2028-02-29", "month"))
        self.assertEqual(x.end_date("2026-07"), ("2026-07-31", "month"))

    def test_quarter_is_last_day(self):
        self.assertEqual(x.end_date("2027-Q1"), ("2027-03-31", "quarter"))
        self.assertEqual(x.end_date("2027-q4"), ("2027-12-31", "quarter"))

    def test_unusable(self):
        for v in (None, "", "2027", "2027-13", "soon", "2027-Q5"):
            self.assertEqual(x.end_date(v), (None, None), v)


class ExtractTest(unittest.TestCase):
    def test_month_precision_kept(self):
        out, _ = run([event(expected_end="2027-03")])
        self.assertEqual((out[0]["expected_end"], out[0]["expected_end_precision"]), ("2027-03-31", "month"))

    def test_country_from_regulator_domain_only_when_missing(self):
        out, _ = run([event(), event(country="FR", kind="foreign_shortage")])
        self.assertEqual([e["country"] for e in out], ["DE", "FR"])

    def test_unknown_domain_keeps_null(self):
        out, _ = run([event()], items=[ITEM | {"url": "https://news.example.com/a"}])
        self.assertIsNone(out[0]["country"])
        self.assertFalse(out[0]["official"])

    def test_r1_still_exact(self):
        # A quote with a straight apostrophe where the source has a typographic one is still dropped.
        item = ITEM | {"text": "L’importazione dall’estero è autorizzata."}
        out, rejected = run([event(cause_quote="L'importazione dall'estero è autorizzata.")], items=[item])
        self.assertEqual((out, rejected["no_verbatim_quote"]), ([], 1))

    def test_domain_country(self):
        self.assertEqual(x.domain_country("https://www.ansm.sante.fr/x"), "FR")
        self.assertEqual(x.domain_country("https://health.ld.admin.ch/fones/x"), "CH")
        self.assertIsNone(x.domain_country("https://notansm.sante.fr.evil.com/x"))


# A real BfArM notice (evals/extraction/cases.jsonl, bfarm-LE2026004486), word for word.
BFARM = {"url": "https://anwendungen.pharmnet-bund.de/lieferengpassmeldungen/faces/public/meldungen.xhtml#LE2026004486",
         "title": "Lieferengpassmeldung LE2026004486: Quetiapin - 1 A Pharma 50 mg Retardtabletten",
         "text": "Arzneimittelbezeichnung: Quetiapin - 1 A Pharma 50 mg Retardtabletten\nWirkstoffe: Quetiapinfumarat (Ph.Eur.)\n"
                 "ATC-Code: N05AH04\nDarreichungsform: Retardtablette\nZulassungsinhaber: 1 A Pharma GmbH\n"
                 "Meldungsart: Änderungsmeldung\nBeginn: 31.10.2024\nEnde: 31.01.2027\nArt des Grundes: Produktionsproblem\n"
                 "Grund: Probleme in der Herstellung\nKrankenhausrelevant: nein\nDatum der letzten Meldung: 04.12.2026",
         "published_at": "2026-12-04"}
# A real BWL notice in Italian (bwl-01a1d022): the publication date reads as December if day and month are swapped.
BWL = {"url": "https://www.bwl.admin.ch/x", "title": "Perturbazione dell'approvvigionamento di medicamenti per uso umano",
       "text": "Prodotto: PREDNISON Spirig HC Tabl 5 mg 20 Stk\nCodice ATC: H02AB07\nStato: aperto\n"
               "Inizio della perturbazione: 12.11.2026\nPubblicazione: 12.11.2026\nOsservazione: In fase di chiarimento",
       "published_at": "2026-11-12"}
# Signal 187 on the team database (9 Dec 2026): the stored quote and product. The page itself is not stored.
S187_QUOTE = "its 1 record is all marked to be discontinued, the latest updated October 29, 2025."
S187_PRODUCT = "Moxifloxacin, Injection, 400mg per 250mL (NDC 63323-850-74)"
QUETIAPINE = dict(substance="quetiapine", cause_quote="Grund: Probleme in der Herstellung")


class GroundingTest(unittest.TestCase):
    """ARC-125: R1 proves the quote; these prove the fields stored beside it."""

    def one(self, item, **kw):
        out, _ = run([event(**kw)], items=[item])
        return out[0]

    def test_real_quote_with_a_date_the_page_does_not_have(self):
        e = self.one(BFARM, **QUETIAPINE, expected_end="2027-06-30")
        self.assertEqual((e["expected_end"], e["expected_end_precision"]), (None, None))
        self.assertEqual(e["ungrounded"], {"expected_end": "2027-06-30"})
        self.assertEqual(e["cause_quote"], "Grund: Probleme in der Herstellung")  # the event itself is kept

    def test_date_two_lines_from_the_quote_is_kept(self):
        e = self.one(BFARM, **QUETIAPINE, expected_end="2027-01-31", product="Quetiapin - 1 A Pharma 50 mg Retardtabletten",
                     company="1 A Pharma GmbH")
        self.assertEqual((e["expected_end"], e["expected_end_precision"]), ("2027-01-31", "day"))
        self.assertEqual((e["product"], e["company"], e["kind"]),
                         ("Quetiapin - 1 A Pharma 50 mg Retardtabletten", "1 A Pharma GmbH", "manufacturing_problem"))
        self.assertEqual(e["ungrounded"], {})

    def test_date_far_from_the_quote_is_dropped(self):
        # The same notice, then 600 characters about something else, then a date: too far to belong to the quote.
        far = BFARM | {"text": BFARM["text"] + "\n" + "Weitere Meldungen dieser Woche. " * 20 + "\nEnde: 30.06.2027"}
        e = self.one(far, **QUETIAPINE, expected_end="2027-06-30")
        self.assertIsNone(e["expected_end"])

    def test_invented_day_becomes_the_month_the_page_states(self):
        e = self.one(ITEM, expected_end="2027-03-15")
        self.assertEqual((e["expected_end"], e["expected_end_precision"]), ("2027-03-31", "month"))
        self.assertEqual(e["ungrounded"], {})

    def test_dotted_date_is_day_first(self):
        e = self.one(BWL, substance="prednisone", kind="other", cause_quote="Osservazione: In fase di chiarimento",
                     expected_end="2026-12")
        self.assertEqual((e["expected_end"], e["ungrounded"]), (None, {"expected_end": "2026-12"}))

    def test_written_forms(self):
        for text, day, precision in [
            ("Supply is expected to resume on March 15th, 2027.", "2027-03-15", "day"),
            ("Wieder lieferbar ab dem 15. März 2027.", "2027-03-15", "day"),
            ("Remise à disposition prévue le 1er mars 2027.", "2027-03-01", "day"),
            ("Disponible a partir del 15 de marzo de 2027.", "2027-03-15", "day"),
            ("Saatavilla arviolta 15.3.2027.", "2027-03-15", "day"),
            ("Expected back 3/15/2027.", "2027-03-15", "day"),
            ("Expected back 2027-03-15.", "2027-03-15", "day"),
            ("Date de remise à disposition prévue : fin octobre 2026.", "2026-10-31", "month"),
            ("Voraussichtlich lieferbar ab 03/2027.", "2027-03-31", "month"),
            ("Resupply is expected in Q1 2027.", "2027-03-31", "quarter"),
            ("Lieferbar voraussichtlich im ersten Quartal 2027.", "2027-03-31", "quarter"),
            ("Retour prévu au 2e trimestre 2027.", "2027-06-30", "quarter"),
        ]:
            self.assertEqual(x.grounded_end(day, precision, [x.norm(text)], "2026-12-01"), (day, precision), text)

    def test_month_without_a_year_takes_the_page_year_or_the_next(self):
        near = [x.norm("Remise à disposition prévue fin février.")]
        self.assertEqual(x.grounded_end("2027-02-28", "month", near, "2026-12-01"), ("2027-02-28", "month"))
        self.assertEqual(x.grounded_end("2029-02-28", "month", near, "2026-12-01"), (None, None))
        # A year of its own beside the month wins over the page year.
        near = [x.norm("Remise à disposition prévue fin février 2029.")]
        self.assertEqual(x.grounded_end("2027-02-28", "month", near, "2026-12-01"), (None, None))

    def test_plain_words_are_not_months(self):
        # "may", "set", "ago" and "des" are words too; they count as months only beside a day or a year.
        near = [x.norm("Supplies may be limited. The date was set two weeks ago. Rupture des stocks.")]
        for day in ("2027-05-31", "2027-09-30", "2027-08-31", "2027-12-31"):
            self.assertEqual(x.grounded_end(day, "month", near, "2026-12-01"), (None, None), day)

    def test_product_and_company_not_on_the_page_are_dropped(self):
        e = self.one(BFARM, **QUETIAPINE, product="Seroquel Prolong 50 mg", company="AstraZeneca GmbH")
        self.assertEqual((e["product"], e["company"]), (None, None))
        self.assertEqual(e["ungrounded"], {"product": "Seroquel Prolong 50 mg", "company": "AstraZeneca GmbH"})

    def test_signal_187_product_is_kept_only_where_the_page_names_it(self):
        named = {"url": "https://plainmeds.com/shortages/moxifloxacin", "title": "Moxifloxacin shortage",
                 "text": f"Moxifloxacin, Injection, 400mg per 250mL (NDC 63323-850-74): {S187_QUOTE}", "published_at": "2026-10-07"}
        kw = dict(substance="moxifloxacin", kind="discontinuation", cause_quote=S187_QUOTE, product=S187_PRODUCT)
        self.assertEqual(self.one(named, **kw)["product"], S187_PRODUCT)
        bare = named | {"text": S187_QUOTE}
        self.assertEqual(self.one(bare, **kw)["ungrounded"], {"product": S187_PRODUCT})
        # The quote's own date (October 2025) is not a return date; one the model adds from the page date is dropped.
        self.assertIsNone(self.one(bare, **kw, expected_end="2026-10-07")["expected_end"])

    def test_kind_without_a_word_for_it_becomes_other(self):
        e = self.one(BWL, substance="prednisone", kind="regulator_rule", cause_quote="Osservazione: In fase di chiarimento")
        self.assertEqual((e["kind"], e["ungrounded"]), ("other", {"kind": "regulator_rule"}))
        e = self.one(BWL, substance="prednisone", kind="foreign_shortage", cause_quote="Osservazione: In fase di chiarimento")
        self.assertEqual((e["kind"], e["ungrounded"]), ("foreign_shortage", {}))  # "perturbazione", "approvvigionamento"

    def test_dedupe_key_uses_the_stored_kind(self):
        a = self.one(BWL, substance="prednisone", kind="regulator_rule", cause_quote="Osservazione: In fase di chiarimento")
        b = self.one(BWL, substance="prednisone", kind="other", cause_quote="Osservazione: In fase di chiarimento")
        self.assertEqual(a["dedupe_key"], b["dedupe_key"])


if __name__ == "__main__":
    unittest.main()
