"""The quote check, and what the answer does with it. The model is a fake: no call leaves the machine."""
import re
import unittest

from rag import answering, quotes
from rag.eval import is_hit, metrics, passed

SOURCE = ("1 Sind mehrere Arzneimittel mit gleicher Wirkstoffzusammensetzung auf der Spezialitätenliste aufgeführt, "
          "so können Apotheker oder Apothekerinnen ein preisgünstigeres Arzneimittel abgeben.\n"
          "2 Ersetzt die abgebende Person das verschriebene durch ein preisgünstigeres Arzneimittel, so informiert "
          "sie die verschreibende Person darüber. Auf der Abrechnung steht «Substitution nicht möglich» als Vermerk.")


class QuoteInText(unittest.TestCase):
    def test_exact_passage_passes(self):
        self.assertTrue(quotes.quote_in_text("so informiert sie die verschreibende Person darüber", SOURCE))

    def test_a_changed_word_fails(self):
        self.assertFalse(quotes.quote_in_text("so informiert sie die behandelnde Person darüber", SOURCE))

    def test_a_dropped_word_fails(self):
        self.assertFalse(quotes.quote_in_text("so können Apotheker ein preisgünstigeres Arzneimittel abgeben", SOURCE))

    def test_reordered_words_fail(self):
        self.assertFalse(quotes.quote_in_text("so informiert sie darüber die verschreibende Person", SOURCE))

    def test_case_matters(self):
        self.assertFalse(quotes.quote_in_text("SO INFORMIERT SIE DIE VERSCHREIBENDE PERSON DARÜBER", SOURCE))

    def test_a_translation_fails(self):
        self.assertFalse(quotes.quote_in_text("the dispensing person informs the prescriber about it", SOURCE))

    def test_too_short_proves_nothing(self):
        self.assertFalse(quotes.quote_in_text("Arzneimittel abgeben", SOURCE))
        self.assertEqual(quotes.MIN_QUOTE_CHARS, 25)

    def test_an_ellipsis_fails(self):
        self.assertFalse(quotes.quote_in_text("Ersetzt die abgebende Person das verschriebene ... so informiert sie", SOURCE))

    def test_line_breaks_and_spaces_do_not_matter(self):
        self.assertTrue(quotes.quote_in_text("Arzneimittel   abgeben. 2 Ersetzt die\nabgebende Person", SOURCE))

    def test_kind_of_quotation_mark_and_dash_do_not_matter(self):
        self.assertTrue(quotes.quote_in_text('Auf der Abrechnung steht "Substitution nicht möglich" als Vermerk', SOURCE))
        self.assertTrue(quotes.quote_in_text("gilt ab 1. Januar – nicht früher – für alle", "Dies gilt ab 1. Januar - nicht früher - für alle."))

    def test_non_breaking_space_and_soft_hyphen(self):
        self.assertTrue(quotes.quote_in_text("Art. 52a KVG regelt die Substitution", "Art.\u00a052a KVG regelt die Substi\u00adtution."))

    def test_wrapping_quotation_marks_are_ignored(self):
        self.assertTrue(quotes.quote_in_text("«so informiert sie die verschreibende Person darüber»", SOURCE))

    def test_a_quote_from_another_source_fails(self):
        self.assertFalse(quotes.quote_in_text("so informiert sie die verschreibende Person darüber", "Ein anderer Text ohne diesen Satz."))


class CheckClaim(unittest.TestCase):
    GOOD = {"text": "Die Apothekerin informiert die verschreibende Person.", "source": 1,
            "quote": "so informiert sie die verschreibende Person darüber"}

    def test_good_claim(self):
        self.assertEqual(quotes.check_claim(self.GOOD, SOURCE), (True, ""))

    def test_unknown_source(self):
        ok, why = quotes.check_claim(self.GOOD, None)
        self.assertFalse(ok)
        self.assertIn("not given", why)

    def test_inline_quotation_is_checked_too(self):
        bad = dict(self.GOOD, text="Das Gesetz sagt: «die Apothekerin muss immer das Generikum abgeben».")
        ok, why = quotes.check_claim(bad, SOURCE)
        self.assertFalse(ok)
        self.assertIn("inside the statement", why)
        fine = dict(self.GOOD, text="Auf die Abrechnung gehört «Substitution nicht möglich» als Vermerk.")
        self.assertTrue(quotes.check_claim(fine, SOURCE)[0])        # a short term in marks is not a quotation

    def test_inline_quotes_finds_long_passages_only(self):
        s = 'Er schreibt «so informiert sie die verschreibende Person darüber» und "kurz".'
        self.assertEqual(quotes.inline_quotes(s), ["so informiert sie die verschreibende Person darüber"])


def chunk(n: int, text: str, similarity: float = 0.9) -> dict:
    return {"id": f"doc.de:s{n}#0", "ref": f"doc:s{n}", "doc_id": "doc.de", "family": "doc", "lang": "de",
            "label": f"Art. {n}", "heading": "", "context": f"Dokument > Art. {n}", "text": text, "title": "Dokument",
            "publisher": "BAG", "url": "https://www.bag.admin.ch/x", "doc_date": "2025-04-29",
            "similarity": similarity, "question_lang": "de"}


def fake(output: dict, review: list[dict] | None = None, picks: list[int] | None = None):
    """A model call that returns `output` for the answer. The condition check gets the entries of `review`
    in turn (default: every claim "ok"), the picker gets `picks` (default: the first two candidates).
    `caller.calls` lists the answer calls, `caller.all` every call with its purpose."""
    calls, every, reviews = [], [], list(review or [])

    def caller(prompt, schema, system, model=None, purpose=""):
        every.append({"prompt": prompt, "system": system, "purpose": purpose})
        if purpose == "review":
            n = len(re.findall(r"^Claim \d+: ", prompt, flags=re.M))
            out = reviews.pop(0) if reviews else {"claims": [{"n": i, "verdict": "ok", "why": "", "text": "", "quote": ""}
                                                             for i in range(1, n + 1)]}
        elif purpose == "select":
            out = {"picks": [1, 2] if picks is None else picks}
        else:
            calls.append({"prompt": prompt, "system": system})
            out = output
        return {"output": out, "model": "fake", "purpose": purpose, "seconds": 0.0, "tokens": {}}
    caller.calls, caller.all = calls, every
    return caller


class Answer(unittest.TestCase):
    RESULTS = [chunk(1, SOURCE), chunk(2, "Die Liste wird bei Bedarf einmal im Monat angepasst und publiziert.")]

    def test_a_failed_quote_drops_its_claim(self):
        out = {"answerable": True, "claims": [
            {"text": "Die verschreibende Person wird informiert.", "source": 1,
             "quote": "so informiert sie die verschreibende Person darüber"},
            {"text": "Die Liste wird wöchentlich angepasst.", "source": 2,
             "quote": "Die Liste wird jede Woche angepasst und publiziert."}]}
        a = answering.answer("Wen muss ich informieren?", results=self.RESULTS, caller=fake(out))
        self.assertFalse(a["refused"])
        self.assertEqual(a["answer"], "Die verschreibende Person wird informiert. [Source 1]")
        self.assertEqual(a["quotes"], [{"source": 1, "text": "so informiert sie die verschreibende Person darüber"}])
        self.assertEqual([s["n"] for s in a["sources"]], [1])
        self.assertEqual(len(a["dropped"]), 1)
        self.assertNotIn("wöchentlich", a["answer"])

    def test_a_quote_attributed_to_the_wrong_source_is_dropped(self):
        out = {"answerable": True, "claims": [{"text": "Die verschreibende Person wird informiert.", "source": 2,
                                               "quote": "so informiert sie die verschreibende Person darüber"}]}
        a = answering.answer("Wen muss ich informieren?", results=self.RESULTS, caller=fake(out))
        self.assertTrue(a["refused"])
        self.assertEqual(a["reason"], "no_checked_quote")
        self.assertEqual(a["answer"], answering.REFUSAL["de"])

    def test_a_source_number_that_was_not_given_is_dropped(self):
        out = {"answerable": True, "claims": [{"text": "Etwas.", "source": 7,
                                               "quote": "so informiert sie die verschreibende Person darüber"}]}
        a = answering.answer("Wen muss ich informieren?", results=self.RESULTS, caller=fake(out))
        self.assertTrue(a["refused"])

    def test_model_says_not_answerable(self):
        a = answering.answer("Welche Dosis?", results=self.RESULTS, caller=fake({"answerable": False, "claims": []}))
        self.assertTrue(a["refused"])
        self.assertEqual(a["reason"], "sources_do_not_answer")
        self.assertEqual(a["quotes"], [])

    def test_below_the_threshold_no_model_is_called(self):
        caller = fake({"answerable": True, "claims": []})
        weak = [chunk(1, SOURCE, similarity=0.01)]
        a = answering.answer("Wie wird das Wetter?", results=weak, caller=caller)
        self.assertTrue(a["refused"])
        self.assertEqual(a["reason"], "below_threshold")
        self.assertEqual(caller.calls, [])

    def test_prompt_numbers_the_sources_and_answers_in_the_question_language(self):
        caller = fake({"answerable": False, "claims": []})
        answering.answer("Wen muss ich informieren?", results=self.RESULTS, caller=caller)
        self.assertIn("[Source 1] Dokument > Art. 1", caller.calls[0]["prompt"])
        self.assertIn("[Source 2] Dokument > Art. 2", caller.calls[0]["prompt"])
        self.assertIn("in German", caller.calls[0]["system"])
        self.assertIn("Never choose or recommend a medicine", caller.calls[0]["system"])


class EvalMath(unittest.TestCase):
    def test_hit_rank(self):
        found = [{"ref": "a:1"}, {"ref": "b:2"}, {"ref": "c:3"}]
        self.assertEqual(is_hit(found, ["b:2", "z:9"]), 2)
        self.assertEqual(is_hit(found, ["z:9"]), 0)

    def test_metrics_and_pass_rule(self):
        def case(answerable, rank=0, refused=False, supported=None, claims=1, dropped=0):
            return {"answerable": answerable, "rank": rank, "refused": refused,
                    "claims": [{}] * (0 if refused else claims), "dropped": [{}] * dropped,
                    "judge": None if supported is None else {"supported": supported}}
        cases = ([case(True, rank=1, supported=True)] * 8 + [case(True, rank=3, supported=False, dropped=1)]
                 + [case(True, rank=0, refused=True)] + [case(False, refused=True)] * 4 + [case(False)])
        m = metrics(cases)
        self.assertEqual(m["hit_at_5"], 0.9)
        self.assertEqual(m["answerable_answered"], 0.9)
        self.assertEqual(m["unanswerable_refused"], 0.8)
        self.assertEqual(m["answers_supported"], round(8 / 9, 3))
        self.assertFalse(passed(m))                                # 0.889 supported is under 0.90
        self.assertTrue(passed(dict(m, answers_supported=0.9)))


if __name__ == "__main__":
    unittest.main()
