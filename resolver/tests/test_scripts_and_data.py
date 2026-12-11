"""The copies this package keeps (patient scripts, citations) against their originals, and the data layer's
own parsing. Tests that need the main checkout's data/ skip when it is not there."""
import json
import pathlib
import tempfile
import unittest

import pandas as pd

from resolver import citations, data, plan, scripts

ROOT = pathlib.Path(__file__).resolve().parents[2]


class Scripts(unittest.TestCase):
    def test_keys_are_the_fixed_four(self):
        for lang in ("en", "de"):
            self.assertEqual(set(scripts.BODY[lang]), set(plan.SCRIPTS))

    def test_every_sentence_is_word_for_word_in_scripts_ts(self):
        ts = (ROOT / "web" / "lib" / "comms" / "scripts.ts").read_text(encoding="utf-8")
        for lang, bodies in scripts.BODY.items():
            for key, text in bodies.items():
                self.assertIn(f'"{text}"', ts, f"{lang}/{key}")


class Citations(unittest.TestCase):
    def test_every_step_kind_but_the_remark_has_a_basis(self):
        self.assertEqual(set(citations.CITATIONS), set(plan.KINDS) - {"bwl_supply"})

    def test_quotes_are_in_the_corpus(self):
        try:
            citations._chunks.cache_clear()
            bad = citations.verify()
        except (FileNotFoundError, OSError):
            self.skipTest("the corpus file is not on this machine")
        self.assertEqual(bad, [])

    def test_import_states_its_condition_and_52a_its_scope(self):
        """ARC-136: the import step quotes Art. 49 AMBV's condition, and Art. 52a KVG is quoted with its paragraph 1
        (on the Spezialitätenliste, cheaper), which the same-pack step does not check."""
        art49 = [q for cid, q in citations.CITATIONS["import"] if cid == "ambv.de:art_49#0"]
        self.assertTrue(any("kein alternativ einsetzbares Arzneimittel zugelassen" in q for q in art49))
        self.assertTrue(any("nicht erhältlich" in q for q in art49))
        same = [q for cid, q in citations.CITATIONS["same_substance_pack"] if cid == "kvg.de:art_52_a#0"]
        self.assertTrue(any("auf der Spezialitätenliste" in q and "preisgünstigeres" in q for q in same))

    def test_entry_that_no_longer_matches_is_left_out(self):
        from unittest import mock
        chunk = {"id": citations.CIRCULAR, "context": "c", "url": "u", "text": "Der Text wurde geändert."}
        with mock.patch.object(citations, "_chunks", lambda: {citations.CIRCULAR: chunk}):
            self.assertEqual(citations.checked("import"), [])
            self.assertIn(f"import: {citations.CIRCULAR}", citations.verify())


class Data(unittest.TestCase):
    def test_decimal_comma_names_keep_strength_and_form(self):
        """early_warning.stockup reads these since ARC-73; the resolver's own workaround is gone."""
        from early_warning import stockup
        name = "Co-Examplin 1,2 g i.v., poudre pour solution injectable"
        self.assertEqual(stockup.parse_strength(name), stockup.parse_strength(name.replace("1,2", "1.2")))
        self.assertNotEqual(stockup.parse_strength(name), stockup.parse_strength("Co-Examplin 1 g i.v."))

    def test_per_gtin_splits_a_report_with_several_packs(self):
        rows = pd.DataFrame({"rid": ["r1", "r2"], "gtin": ["7680000000011, 7680000000028", "n/a"]})
        self.assertEqual(list(data.per_gtin(rows).gtin), ["7680000000011", "7680000000028"])

    def test_partial_list_is_read_from_the_corpus_chunk(self):
        chunk = {"id": "bwl-teilmengen-liste.de:0#0", "doc_id": data.PARTIAL_DOC, "title": "Wirkstoffliste", "url": "u",
                 "doc_date": "2026-12-01", "text": "Wirkstoffliste\n▪ J01CA04 Amoxicillin\n- N02BE01 Paracetamol (oral)\nStand 2026"}
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / "ch" / "rag"
            p.mkdir(parents=True)
            (p / "chunks.jsonl").write_text(json.dumps({"id": "x", "doc_id": "other", "text": ""}) + "\n" + json.dumps(chunk) + "\n",
                                            encoding="utf-8")
            pl = data.partial_list(pathlib.Path(d))
            self.assertEqual(pl["entries"], {"J01CA04": "J01CA04 Amoxicillin", "N02BE01": "N02BE01 Paracetamol (oral)"})
            self.assertEqual(pl["valid_from"], "2026-12-01")
            (p / "chunks.jsonl").write_text("{}\n", encoding="utf-8")
            with self.assertRaises(FileNotFoundError):
                data.partial_list(pathlib.Path(d))


class EvalSet(unittest.TestCase):
    def test_cases_cover_both_splits_and_have_labels(self):
        from resolver import eval as E
        cs = E.cases()
        self.assertEqual((len(E.cases("dev")), len(E.cases("test"))), (13, 13))
        self.assertEqual(len({c["id"] for c in cs}), len(cs))
        self.assertEqual(len({c["gtin"] for c in cs}), len(cs))
        for c in cs:
            self.assertTrue(c["expected"]["accepted_script_and_purpose"], c["id"])


if __name__ == "__main__":
    unittest.main()
