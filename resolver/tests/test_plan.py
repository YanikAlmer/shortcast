"""The Plan schema: what validates, what does not, and the script and note purpose that follow from the steps."""
import json
import unittest

from resolver import plan as P
from resolver.tests.fixture import SAME, TARGET

GOOD = {"gtin": TARGET, "steps": [{"kind": "same_substance_pack", "evidence": ["T2"], "packs": [SAME], "note": "x"}],
        "prescriber_note": {"purpose": "inform_substitution", "text": "The pack cannot be supplied."},
        "patient_script": "set_aside"}


class Validate(unittest.TestCase):
    def test_good_plan(self):
        self.assertEqual(P.validate(GOOD, TARGET).steps[0].packs, [SAME])

    def test_other_gtin_is_invalid(self):
        with self.assertRaises(P.InvalidPlan):
            P.validate(GOOD, SAME)

    def test_unknown_field_is_invalid(self):
        with self.assertRaises(P.InvalidPlan):
            P.validate({**GOOD, "dose": "500 mg twice daily"}, TARGET)

    def test_free_patient_message_is_invalid(self):
        with self.assertRaises(P.InvalidPlan):
            P.validate({**GOOD, "patient_script": "Dear patient, take the other pack."}, TARGET)

    def test_unknown_step_kind_is_invalid(self):
        bad = {**GOOD, "steps": [{"kind": "other_substance", "packs": [SAME]}]}
        with self.assertRaises(P.InvalidPlan):
            P.validate(bad, TARGET)

    def test_missing_note_is_invalid(self):
        with self.assertRaises(P.InvalidPlan):
            P.validate({k: v for k, v in GOOD.items() if k != "prescriber_note"}, TARGET)

    def test_not_a_dict_is_invalid(self):
        with self.assertRaises(P.InvalidPlan):
            P.validate("the plan", TARGET)

    def test_schema_is_self_contained(self):
        s = json.dumps(P.model_schema())
        self.assertNotIn("$ref", s)
        self.assertNotIn("$defs", s)


class ScriptAndPurpose(unittest.TestCase):
    def test_first_open_step_decides(self):
        for kinds, back, script, purpose in [
            ({"bwl_supply", "same_substance_pack"}, False, "set_aside", "none"),
            ({"same_substance_pack", "other_strength_or_form"}, False, "set_aside", "inform_substitution"),
            ({"other_strength_or_form", "partial_quantity"}, False, "solution_ready", "ask_agreement"),
            ({"partial_quantity"}, False, "see_doctor", "ask_new_prescription"),
            (set(), False, "see_doctor", "ask_new_prescription"),
            ({"same_substance_pack"}, True, "back_in_stock", "none"),
        ]:
            self.assertEqual((P.script_for(kinds, back), P.purpose_for(kinds, back)), (script, purpose), kinds)


if __name__ == "__main__":
    unittest.main()
