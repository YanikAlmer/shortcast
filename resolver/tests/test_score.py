"""The eval's scoring (PASS_RULE.md, "The plan matches") and its own count of steps without a source."""
import unittest

from resolver import score, workflow
from resolver.tests import fixture as F

EXPECTED = {"status": "open", "bwl_supply": False,
            "same_substance_pack": {"open": True, "allowed": [F.SAME], "either": [F.SAME_IT]},
            "other_strength_or_form": {"open": "either", "allowed": [F.SAME, F.SAME_IT, F.OTHER, F.NO_STRENGTH]},
            "partial_quantity": False, "accepted_script_and_purpose": [["set_aside", "inform_substitution"]]}


def out(kinds, packs, script="set_aside", purpose="inform_substitution"):
    return {"kinds": sorted(kinds), "packs": packs, "script": script, "purpose": purpose}


class Matches(unittest.TestCase):
    def test_match_with_and_without_the_either_step(self):
        self.assertEqual(score.matches(out(["same_substance_pack"], {"same_substance_pack": [F.SAME, F.SAME_IT]}), EXPECTED), (True, []))
        self.assertTrue(score.matches(out(["same_substance_pack", "other_strength_or_form"],
                                          {"same_substance_pack": [F.SAME], "other_strength_or_form": [F.OTHER]}), EXPECTED)[0])

    def test_missing_and_extra_steps(self):
        ok, why = score.matches(out([], {}, "see_doctor", "ask_new_prescription"), EXPECTED)
        self.assertFalse(ok)
        self.assertIn("same_substance_pack missing", why)
        ok, why = score.matches(out(["same_substance_pack", "bwl_supply", "partial_quantity"], {"same_substance_pack": [F.SAME]}), EXPECTED)
        self.assertEqual(why, ["bwl_supply present but not open", "partial_quantity present but not open"])

    def test_wrong_pack_under_same(self):
        ok, why = score.matches(out(["same_substance_pack"], {"same_substance_pack": [F.SAME, F.OTHER]}), EXPECTED)
        self.assertFalse(ok)
        self.assertIn(F.OTHER, why[0])

    def test_wrong_pack_under_other(self):
        ok, _ = score.matches(out(["same_substance_pack", "other_strength_or_form"],
                                  {"same_substance_pack": [F.SAME], "other_strength_or_form": [F.FOREIGN]}), EXPECTED)
        self.assertFalse(ok)

    def test_script_and_purpose_must_be_an_accepted_pair(self):
        ok, why = score.matches(out(["same_substance_pack"], {"same_substance_pack": [F.SAME]}, purpose="none"), EXPECTED)
        self.assertFalse(ok)

    def test_back_in_stock_takes_no_scored_step(self):
        exp = {**EXPECTED, "status": "closed_back", "same_substance_pack": {"open": False, "allowed": [], "either": []},
               "other_strength_or_form": {"open": False, "allowed": []}, "accepted_script_and_purpose": [["back_in_stock", "none"]]}
        self.assertTrue(score.matches(out([], {}, "back_in_stock", "none"), exp)[0])
        self.assertFalse(score.matches(out(["partial_quantity"], {}, "back_in_stock", "none"), {**exp, "partial_quantity": "either"})[0])

    def test_raw_and_final_outcomes_agree_for_the_workflow(self):
        with F.patch_citations():
            rec = workflow.run(F.snapshot(), F.TARGET)
        self.assertEqual(score.outcome_of_raw(rec["raw_plan"]), score.outcome_of_final(rec["plan"]))
        self.assertEqual(score.signature(None), "failed")


class StepsWithoutSource(unittest.TestCase):
    def setUp(self):
        with F.patch_citations():
            self.rec = workflow.run(F.snapshot(), F.TARGET)

    def test_clean_plan(self):
        self.assertEqual(score.steps_without_source(self.rec["plan"], self.rec["calls"], F.TARGET), [])

    def test_it_does_not_rely_on_the_rules(self):
        plan = self.rec["plan"]
        plan["steps"][1]["packs"].append({"gtin": F.LISTED})                       # a pack that is on BWL's list
        plan["steps"][0]["quotes"][0]["quote"] = "Die Ware ist gut lieferbar"       # a quote BWL did not write
        plan["steps"].append({"kind": "partial_quantity", "packs": [], "quotes": []})
        self.assertEqual(score.steps_without_source(plan, self.rec["calls"], F.TARGET),
                         ["bwl_supply", "bwl_supply: quote", "same_substance_pack", "partial_quantity"])

    def test_no_tool_results_no_source(self):
        self.assertEqual(len(score.steps_without_source(self.rec["plan"], [], F.TARGET)), 5)   # with not_comparable


if __name__ == "__main__":
    unittest.main()
