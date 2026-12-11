"""The picker and the condition check, and what the answer does with them. The model is a fake."""
import unittest

from rag import answering, picker, review
from rag.eval import metrics
from rag.tests.test_quotes import chunk, fake

IMPORT = ("1 Eine Medizinalperson darf ein in der Schweiz nicht zugelassenes Humanarzneimittel in kleinen Mengen "
          "einführen, sofern es für eine bestimmte Patientin oder einen bestimmten Patienten bestimmt ist.\n"
          "2 Die Einfuhr ist zu dokumentieren.")
LIST = "Die Liste wird bei Bedarf einmal im Monat angepasst und publiziert."
RESULTS = [chunk(1, IMPORT), chunk(2, LIST)]
BROAD = {"text": "Eine Medizinalperson darf ein nicht zugelassenes Arzneimittel einführen.", "source": 1,
         "quote": "darf ein in der Schweiz nicht zugelassenes Humanarzneimittel in kleinen Mengen einführen"}
FIXED = ("In kleinen Mengen und für eine bestimmte Patientin oder einen bestimmten Patienten darf eine "
         "Medizinalperson ein in der Schweiz nicht zugelassenes Humanarzneimittel einführen.")
FIXED_QUOTE = ("in kleinen Mengen einführen, sofern es für eine bestimmte Patientin oder einen bestimmten Patienten "
               "bestimmt ist")
LIST_CLAIM = {"text": "Die Liste wird einmal im Monat angepasst.", "source": 2,
              "quote": "Die Liste wird bei Bedarf einmal im Monat angepasst und publiziert."}


def verdict(n, v, text="", quote="", why="weil"):
    return {"n": n, "verdict": v, "why": why, "text": text, "quote": quote}


class Picker(unittest.TestCase):
    CANDS = [chunk(n, f"Text {n} " * 5) for n in range(1, 8)]

    def test_picks_come_back_in_the_models_order(self):
        got, used = picker.pick("Frage?", self.CANDS, 5, caller=fake({}, picks=[4, 1]))
        self.assertEqual([c["ref"] for c in got], ["doc:s4", "doc:s1"])
        self.assertEqual(used["purpose"], "select")

    def test_bad_numbers_and_repeats_are_ignored_and_k_is_the_limit(self):
        self.assertEqual(picker.valid_picks([3, 3, 0, 99, "2", True, 5, 1, 2, 4, 6], 7, 5), [3, 5, 1, 2, 4])
        self.assertEqual(picker.valid_picks(None, 7, 5), [])

    def test_no_candidates_no_call(self):
        caller = fake({})
        self.assertEqual(picker.pick("Frage?", [], 5, caller=caller), ([], None))
        self.assertEqual(caller.all, [])

    def test_the_prompt_numbers_the_passages(self):
        caller = fake({}, picks=[])
        picker.pick("Frage?", self.CANDS[:2], 5, caller=caller)
        self.assertIn("[1] Dokument > Art. 1", caller.all[0]["prompt"])
        self.assertIn("[2] Dokument > Art. 2", caller.all[0]["prompt"])
        self.assertIn("at most 5", caller.all[0]["system"])


class ConditionCheck(unittest.TestCase):
    def test_ok_claims_pass_unchanged(self):
        out = review.check("Frage?", [LIST_CLAIM], RESULTS, caller=fake({}))
        self.assertEqual(out["claims"], [{**LIST_CLAIM, "condition_check": "ok"}])
        self.assertEqual((out["dropped"], out["revised"], len(out["calls"])), ([], [], 1))

    def test_a_rewrite_is_quote_checked_and_checked_again(self):
        caller = fake({}, review=[{"claims": [verdict(1, "rewrite", FIXED, FIXED_QUOTE), verdict(2, "ok")]},
                                  {"claims": [verdict(1, "ok")]}])
        out = review.check("Frage?", [BROAD, LIST_CLAIM], RESULTS, caller=caller)
        self.assertEqual([c["condition_check"] for c in out["claims"]], ["rewritten", "ok"])     # first order kept
        self.assertEqual(out["claims"][0]["text"], FIXED)
        self.assertEqual(out["claims"][0]["quote"], FIXED_QUOTE)
        self.assertEqual(out["revised"][0]["before"]["text"], BROAD["text"])
        self.assertEqual(len(out["calls"]), 2)
        second = [c for c in caller.all if c["purpose"] == "review"][1]["prompt"]
        self.assertIn(FIXED, second)                       # the second call reads the rewrite ...
        self.assertNotIn(LIST_CLAIM["text"], second)       # ... and only the rewrite

    def test_a_rewrite_whose_quote_is_not_in_the_source_is_dropped(self):
        caller = fake({}, review=[{"claims": [verdict(1, "rewrite", FIXED, "in kleinen Mengen und nur im Notfall einführen")]}])
        out = review.check("Frage?", [BROAD], RESULTS, caller=caller)
        self.assertEqual(out["claims"], [])
        self.assertEqual(out["dropped"][0]["stage"], "condition_check")
        self.assertIn("quote failed", out["dropped"][0]["why"])
        self.assertEqual(len(out["calls"]), 1)             # nothing left to check again

    def test_a_rewrite_that_fails_the_second_check_is_dropped_not_rewritten_again(self):
        caller = fake({}, review=[{"claims": [verdict(1, "rewrite", FIXED, FIXED_QUOTE)]},
                                  {"claims": [verdict(1, "rewrite", FIXED + " Immer.", FIXED_QUOTE)]}])
        out = review.check("Frage?", [BROAD], RESULTS, caller=caller)
        self.assertEqual((out["claims"], out["revised"]), ([], []))
        self.assertIn("second check", out["dropped"][0]["why"])
        self.assertEqual(out["dropped"][0]["text"], BROAD["text"])
        self.assertEqual(len(out["calls"]), 2)

    def test_a_rewrite_without_a_quote_keeps_the_first_quote(self):
        caller = fake({}, review=[{"claims": [verdict(1, "rewrite", FIXED, "")]}, {"claims": [verdict(1, "ok")]}])
        out = review.check("Frage?", [BROAD], RESULTS, caller=caller)
        self.assertEqual(out["claims"][0]["quote"], BROAD["quote"])

    def test_drop_and_missing_verdict(self):
        caller = fake({}, review=[{"claims": [verdict(1, "drop", why="steht nicht im Auszug")]}])
        out = review.check("Frage?", [BROAD, LIST_CLAIM], RESULTS, caller=caller)
        self.assertEqual(out["claims"], [])
        self.assertIn("steht nicht im Auszug", out["dropped"][0]["why"])
        self.assertIn("no verdict", out["dropped"][1]["why"])     # a claim nobody checked is not shown

    def test_the_checker_reads_the_whole_excerpt(self):
        caller = fake({})
        review.check("Frage?", [BROAD], RESULTS, caller=caller)
        self.assertIn("2 Die Einfuhr ist zu dokumentieren.", caller.all[0]["prompt"])
        self.assertIn("Claim 1: " + BROAD["text"], caller.all[0]["prompt"])


class AnswerFlow(unittest.TestCase):
    CANDS = [chunk(1, "Etwas anderes, das nicht passt."), chunk(2, IMPORT), chunk(3, LIST)]

    def test_search_candidates_are_picked_then_answered_then_checked(self):
        model_claim = {**BROAD, "source": 1}                # the picker hands over candidates 2 and 3 as sources 1 and 2
        caller = fake({"answerable": True, "claims": [model_claim]}, picks=[2, 3],
                      review=[{"claims": [verdict(1, "rewrite", FIXED, FIXED_QUOTE)]}, {"claims": [verdict(1, "ok")]}])
        a = answering.answer("Darf ich importieren?", candidates=self.CANDS, caller=caller)
        self.assertFalse(a["refused"])
        self.assertEqual(a["answer"], FIXED + " [Source 1]")
        self.assertEqual(a["quotes"], [{"source": 1, "text": FIXED_QUOTE}])
        self.assertEqual(a["claims"][0]["condition_check"], "rewritten")
        self.assertEqual([s["ref"] for s in a["retrieved"]], ["doc:s2", "doc:s3"])
        self.assertEqual([s["ref"] for s in a["sources"]], ["doc:s2"])
        self.assertEqual(a["retrieval"], {"candidates": 3, "selected": 2, "gate": ""})
        self.assertEqual([c["purpose"] for c in a["calls"]], ["select", "answer", "review", "review"])
        self.assertEqual(len(a["revised"]), 1)
        self.assertIn("[Source 1] Dokument > Art. 2", caller.calls[0]["prompt"])

    def test_an_empty_pick_is_a_refusal_without_an_answer_call(self):
        caller = fake({"answerable": True, "claims": [BROAD]}, picks=[])
        a = answering.answer("Welche Dosis für ein Kind?", candidates=self.CANDS, caller=caller)
        self.assertTrue(a["refused"])
        self.assertEqual(a["reason"], "below_threshold")
        self.assertEqual(a["retrieval"]["gate"], "selection")
        self.assertEqual(caller.calls, [])
        self.assertEqual(len(a["retrieved"]), 3)             # what the search found, for the page's "closest passages"
        self.assertNotIn("usage", a)

    def test_candidates_below_the_floor_call_no_model(self):
        caller = fake({})
        a = answering.answer("Wie wird das Wetter?", candidates=[chunk(1, IMPORT, similarity=0.5)], caller=caller)
        self.assertEqual((a["reason"], a["retrieval"]["gate"], caller.all), ("below_threshold", "similarity", []))

    def test_everything_dropped_by_the_condition_check_is_a_refusal(self):
        caller = fake({"answerable": True, "claims": [BROAD]}, review=[{"claims": [verdict(1, "drop")]}])
        a = answering.answer("Darf ich importieren?", results=RESULTS, caller=caller)
        self.assertTrue(a["refused"])
        self.assertEqual(a["reason"], "no_checked_quote")
        self.assertEqual(a["dropped"][0]["stage"], "condition_check")

    def test_the_round_1_keys_are_all_there(self):
        a = answering.answer("Wie oft?", results=RESULTS, caller=fake({"answerable": True, "claims": [LIST_CLAIM]}))
        for key in ("question", "lang", "refused", "reason", "answer", "claims", "quotes", "sources", "dropped", "note",
                    "retrieved", "usage"):
            self.assertIn(key, a)
        self.assertEqual({k: a["claims"][0][k] for k in ("text", "source", "quote")}, LIST_CLAIM)
        self.assertEqual(set(a["sources"][0]), {"n", "id", "ref", "title", "label", "heading", "publisher", "doc_date", "lang", "url"})
        r = answering.answer("Wie oft?", results=RESULTS, caller=fake({"answerable": False, "claims": []}))
        for key in ("question", "lang", "refused", "reason", "answer", "claims", "quotes", "sources", "dropped", "note",
                    "retrieved", "usage"):
            self.assertIn(key, r)

    def test_the_condition_check_can_be_switched_off(self):
        caller = fake({"answerable": True, "claims": [LIST_CLAIM]})
        a = answering.answer("Wie oft?", results=RESULTS, caller=caller, condition_check=False)
        self.assertEqual(a["claims"][0]["condition_check"], "skipped")
        self.assertEqual([c["purpose"] for c in caller.all], ["answer"])


class Metrics(unittest.TestCase):
    def test_drops_are_counted_by_stage(self):
        case = {"answerable": True, "rank": 1, "refused": False, "judge": {"supported": True},
                "claims": [{"text": "a"}, {"text": "b"}],
                "dropped": [{"stage": "quote_check"}, {"stage": "condition_check"}], "revised": [{}]}
        m = metrics([case])
        self.assertEqual((m["claims_dropped_by_quote_check"], m["claims_dropped_by_condition_check"], m["claims_rewritten"]),
                         (0.25, 0.25, 0.25))


if __name__ == "__main__":
    unittest.main()
