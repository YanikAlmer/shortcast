"""The rules on a finished plan: what stays, what is dropped or moved, and what each act is logged as.
A made-up snapshot (fixture.py); no file, database or model."""
import unittest

from resolver import plan as P
from resolver import rules
from resolver.tests import fixture as F


def plan(steps, purpose="inform_substitution", text="The pack cannot be supplied.", script="set_aside", gtin=F.TARGET):
    return P.validate({"gtin": gtin, "steps": steps, "prescriber_note": {"purpose": purpose, "text": text},
                       "patient_script": script}, gtin)


def kinds(final):
    return [s["kind"] for s in final["steps"]]


def packs(final, kind):
    return [p["gtin"] for s in final["steps"] if s["kind"] == kind for p in s["packs"]]


def rules_hit(log):
    return [e["rule"] for e in log]


class Rules(unittest.TestCase):
    def setUp(self):
        patcher = F.patch_citations()
        patcher.start()
        self.addCleanup(patcher.stop)
        self.snap = F.snapshot()
        self.calls = F.tool_calls(self.snap)

    def apply(self, steps, **kw):
        return rules.apply(plan(steps, **kw), self.calls, self.snap)

    # ---- source
    def test_backed_step_stays_with_register_names(self):
        final, log = self.apply([{"kind": "same_substance_pack", "evidence": ["T2"], "packs": [F.SAME]}])
        self.assertEqual(kinds(final), ["same_substance_pack"])
        self.assertEqual(final["steps"][0]["packs"][0]["name"], "Examplin Beta 500, Filmtabletten")
        self.assertEqual(final["steps"][0]["evidence"], ["T2"])
        self.assertEqual(log, [])
        self.assertTrue(final["draft"])

    def test_step_without_tool_result_is_dropped(self):
        final, log = rules.apply(plan([{"kind": "same_substance_pack", "packs": [F.SAME]}]), self.calls[:1], self.snap)
        self.assertEqual(kinds(final), [])
        self.assertIn("source", rules_hit(log))

    def test_tool_result_for_another_pack_does_not_count(self):
        calls = F.tool_calls(self.snap, gtin=F.OTHER)
        final, log = rules.apply(plan([{"kind": "same_substance_pack", "packs": [F.SAME]}]), calls, self.snap)
        self.assertEqual(kinds(final), [])

    def test_failed_tool_call_does_not_count(self):
        calls = [dict(c, ok=False) for c in self.calls]
        final, _ = rules.apply(plan([{"kind": "same_substance_pack", "packs": [F.SAME]}]), calls, self.snap)
        self.assertEqual(kinds(final), [])

    def test_pack_the_tool_did_not_return_is_dropped(self):
        final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME, "7680999999999"]}])
        self.assertEqual(packs(final, "same_substance_pack"), [F.SAME])
        self.assertEqual([e.get("pack") for e in log if e["rule"] == "source"], ["7680999999999"])

    def test_pack_on_bwl_list_is_dropped_and_the_step_with_it(self):
        final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.LISTED]}])
        self.assertEqual(kinds(final), [])
        self.assertEqual(final["patient_script"], "see_doctor")
        self.assertEqual(final["prescriber_note"]["purpose"], "ask_new_prescription")

    def test_partial_quantity_needs_the_list(self):
        final, log = self.apply([{"kind": "partial_quantity", "evidence": ["T3"]}])
        self.assertEqual(kinds(final), [])
        self.assertIn("source", rules_hit(log))

    def test_partial_quantity_on_the_list_stays(self):
        calls = F.tool_calls(self.snap, gtin=F.PARTIAL)
        final, log = rules.apply(plan([{"kind": "partial_quantity"}], purpose="ask_new_prescription",
                                      script="see_doctor", gtin=F.PARTIAL), calls, self.snap)
        self.assertEqual(kinds(final), ["partial_quantity"])
        self.assertIn(F.PARTIAL_ATC, final["steps"][0]["list_entry"])
        self.assertTrue(final["steps"][0]["basis"])

    # ---- quotes
    def test_bwl_supply_needs_the_remark_quoted(self):
        good = {"kind": "bwl_supply", "evidence": ["T1"],
                "quotes": [{"passage": "T1", "quote": "Die Versorgung des Marktes erfolgt mit Pflichtlagerware"}]}
        final, log = self.apply([good], purpose="none", text="")
        self.assertEqual(kinds(final), ["bwl_supply"])
        self.assertEqual(log, [])
        invented = {"kind": "bwl_supply", "quotes": [{"passage": "T1", "quote": "Die Ware ist ab Lager gut lieferbar"}]}
        final, log = self.apply([invented], purpose="none", text="")
        self.assertEqual(kinds(final), [])
        self.assertEqual(rules_hit(log)[:2], ["quote", "source"])
        final, log = self.apply([{"kind": "bwl_supply", "evidence": ["T1"]}], purpose="none", text="")
        self.assertEqual(kinds(final), [])

    def test_bwl_supply_without_a_remark_is_dropped(self):
        snap = F.snapshot(remark="")
        final, _ = rules.apply(plan([{"kind": "bwl_supply", "quotes": [{"passage": "T1", "quote": "Pflichtlagerware ist da"}]}],
                                    purpose="none", text=""), F.tool_calls(snap), snap)
        self.assertEqual(kinds(final), [])

    def test_import_needs_a_word_for_word_quote_from_this_run(self):
        q = "Abgabe eines importierten Arzneimittels, sofern ein Import heilmittelrechtlich erlaubt ist."
        step = {"kind": "import", "quotes": [{"passage": F.PASSAGE["id"], "quote": q}]}
        calls = self.calls + [F.guidance_call()]
        final, log = rules.apply(plan([step], purpose="ask_new_prescription", script="see_doctor"), calls, self.snap)
        self.assertEqual(kinds(final), ["import"])
        self.assertIn("not_checked_for_this_pack", final["steps"][0]["flags"])
        self.assertEqual(final["steps"][0]["quotes"][0]["url"], F.PASSAGE["url"])
        # the same quote when the passage was not returned to this run
        final, log = self.apply([step], purpose="ask_new_prescription", script="see_doctor")
        self.assertEqual(kinds(final), [])
        self.assertEqual(rules_hit(log), ["quote", "source"])
        # a paraphrase
        para = {"kind": "import", "quotes": [{"passage": F.PASSAGE["id"], "quote": "Ein importiertes Arzneimittel darf abgegeben werden, wenn es erlaubt ist."}]}
        final, log = rules.apply(plan([para], purpose="ask_new_prescription", script="see_doctor"), calls, self.snap)
        self.assertEqual(kinds(final), [])

    def test_import_without_quote_is_dropped(self):
        final, log = self.apply([{"kind": "import", "note": "Import is possible."}], purpose="ask_new_prescription", script="see_doctor")
        self.assertEqual(kinds(final), [])

    # ---- strength
    def test_other_strength_moves_out_of_same(self):
        final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME, F.OTHER, F.NO_STRENGTH]}])
        self.assertEqual(packs(final, "same_substance_pack"), [F.SAME])
        self.assertEqual(packs(final, "other_strength_or_form"), [F.OTHER])
        self.assertEqual(packs(final, "not_comparable"), [F.NO_STRENGTH])     # no strength: compare by hand (ARC-128)
        self.assertEqual(rules_hit(log), ["strength", "strength"])

    def test_same_form_in_another_language_is_the_same_form(self):
        final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME_IT]}])
        self.assertEqual(packs(final, "same_substance_pack"), [F.SAME_IT])
        self.assertEqual(final["steps"][0]["flags"], ["authorised_not_verified_available"])
        self.assertEqual(log, [])

    def test_same_strength_with_an_unknown_form_name_stays_and_is_flagged(self):
        final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.UNMAPPED]}])
        self.assertEqual(packs(final, "same_substance_pack"), [F.UNMAPPED])
        self.assertIn("form_differs", final["steps"][0]["flags"])
        self.assertIn("authorised_not_verified_available", final["steps"][0]["flags"])
        self.assertEqual(log, [])

    def test_two_steps_of_one_kind_are_merged_in_ladder_order(self):
        final, _ = self.apply([{"kind": "other_strength_or_form", "packs": [F.OTHER]},
                               {"kind": "same_substance_pack", "packs": [F.SAME]},
                               {"kind": "other_strength_or_form", "packs": [F.OTHER, F.NO_STRENGTH]}])
        self.assertEqual(kinds(final), ["same_substance_pack", "other_strength_or_form", "not_comparable"])
        self.assertEqual(packs(final, "other_strength_or_form"), [F.OTHER])
        self.assertEqual(packs(final, "not_comparable"), [F.NO_STRENGTH])

    # ---- R10
    def test_pack_with_another_substance_never_becomes_a_step(self):
        final, log = self.apply([{"kind": "other_strength_or_form", "packs": [F.FOREIGN]}], purpose="ask_agreement",
                                script="solution_ready")
        self.assertEqual(kinds(final), [])
        self.assertIn("R10", rules_hit(log))
        self.assertEqual(final["prescriber_note"]["purpose"], "ask_new_prescription")
        self.assertIn(rules.R10_LINE, final["prescriber_note"]["text"])
        self.assertNotIn("Otherol", str(final))

    def test_step_note_naming_another_substance_leaves_the_ladder(self):
        final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME], "note": "Clarithromycin is also available."}])
        self.assertEqual(kinds(final), [])
        self.assertIn("R10", rules_hit(log))
        self.assertNotIn("larithromycin", str(final))

    def test_prescriber_note_naming_another_substance_loses_the_sentence(self):
        final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME]}],
                                text="The pack cannot be supplied. Clarithromycine pourrait convenir. Other packs are listed.")
        self.assertEqual(final["prescriber_note"]["text"],
                         f"The pack cannot be supplied. Other packs are listed. {rules.NOTE_CLOSING}")
        self.assertEqual(rules_hit(log), ["R10"])

    def test_own_substance_may_be_named(self):
        final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME], "note": "Examplin from another holder."}])
        self.assertEqual(log, [])

    # ---- no dose
    def test_dose_and_advice_sentences_are_removed(self):
        for bad in ("Take 2 tablets in the morning.", "Give 500 mg twice daily.", "Dosierung 1-0-1.", "3x täglich einnehmen.",
                    "We recommend switching to the other pack.", "Please switch the patient to the 250 mg pack.", "Empfehlung: die andere Packung.",
                    "The dose should be 10 mg/kg."):
            final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME]}],
                                    text=f"The pack cannot be supplied. {bad}")
            self.assertEqual(final["prescriber_note"]["text"], f"The pack cannot be supplied. {rules.NOTE_CLOSING}", bad)
            self.assertEqual(rules_hit(log), ["no_dose"], bad)

    def test_strength_and_pack_size_are_not_a_dose(self):
        for fine in ("Examplin 500 mg film tablets, 100 x 2 mL, cannot be supplied.",
                     "The 1.2 g i.v. Examplin pack is on BWL's list since 1 November 2026.",
                     "BWL expects the end on 1 February 2027. Packs with 20 tablets are authorised.",
                     "Examplin 50 mg (powder for concentrate for infusion solution, lyophilisate) cannot be supplied.",
                     "Please let us know whether you agree to a switch to one of these, or prefer a new prescription."):
            final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME]}], text=fine)
            self.assertEqual(log, [], fine)
            self.assertTrue(final["prescriber_note"]["text"].startswith(fine), fine)

    def test_step_note_loses_a_dose_sentence(self):
        final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME], "note": "Same strength. Take 1 tablet daily."}])
        self.assertEqual(final["steps"][0]["note"], "Same strength.")
        self.assertEqual(rules_hit(log), ["no_dose"])

    # ---- back, script, purpose
    def test_pack_back_in_stock_gets_no_step(self):
        calls = F.tool_calls(self.snap, gtin=F.BACK)
        final, log = rules.apply(plan([{"kind": "partial_quantity"}], purpose="ask_new_prescription", script="see_doctor",
                                      gtin=F.BACK), calls, self.snap)
        self.assertEqual(kinds(final), [])
        self.assertEqual((final["patient_script"], final["prescriber_note"]), ("back_in_stock", {"purpose": "none", "text": ""}))
        self.assertEqual(rules_hit(log), ["back", "script", "purpose"])

    def test_script_and_purpose_follow_the_steps_that_are_left(self):
        final, log = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME]}], purpose="ask_new_prescription",
                                text="Please write a new prescription.", script="see_doctor")
        self.assertEqual(final["patient_script"], "set_aside")
        self.assertEqual(final["patient_script_precondition"], rules.SCRIPT_PRECONDITION["set_aside"])
        self.assertEqual(final["prescriber_note"]["purpose"], "inform_substitution")
        self.assertTrue(final["prescriber_note"]["text"].startswith(rules.NOTE_TEXT["inform_substitution"]))
        self.assertEqual(rules_hit(log), ["script", "purpose"])

    def test_every_script_has_a_precondition(self):
        self.assertEqual(set(rules.SCRIPT_PRECONDITION), set(P.SCRIPTS))

    def test_note_always_ends_with_the_closing(self):
        final, _ = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME]}], text="")
        self.assertEqual(final["prescriber_note"]["text"], f"{rules.NOTE_TEXT['inform_substitution']} {rules.NOTE_CLOSING}")

    def test_basis_is_attached_by_code(self):
        final, _ = self.apply([{"kind": "same_substance_pack", "packs": [F.SAME]}])
        self.assertEqual([b["passage"] for b in final["steps"][0]["basis"]], ["bag-rs-engpass.de:2#0", "kvg.de:art_52_a#0", "kvg.de:art_52_a#0"])


class Amount(unittest.TestCase):
    def test_leading_amount(self):
        self.assertEqual(rules.amount("500 mg/100 ml"), "500 mg")
        self.assertEqual(rules.amount("500 mg"), "500 mg")
        self.assertIsNone(rules.amount(None))
        self.assertIsNone(rules.amount(""))

    def test_same_strength(self):
        for a, b, want in [("500 mg", "500 mg", "same"), ("500 mg", "500 mg/100 ml", "notation"),
                           ("100 mg/2 ml", "100 mg", "notation"), ("500 mg", "250 mg", None),
                           ("25 mg/100 mg", "25 mg/250 mg", None), ("25 mg/100 mg", "25 mg", None),
                           ("10 mg/ml", "10 mg", None), ("10 mg/ml", "10 mg/5 ml", None),
                           ("500 mg/100 ml", "500 mg/50 ml", None), (None, "500 mg", None), ("500 mg", "", None)]:
            self.assertEqual(rules.same_strength(a, b), want, (a, b))


if __name__ == "__main__":
    unittest.main()
