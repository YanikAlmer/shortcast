"""The table of form names (resolver/forms.py): what it treats as one form and what it must keep apart."""
import unittest

import pandas as pd

from resolver import forms


class SameForm(unittest.TestCase):
    def test_one_form_in_three_languages(self):
        for a, b in [("Filmtabletten", "comprimés pelliculés"), ("Filmtabletten", "compresse rivestite con film"),
                     ("Injektions-/Infusionslösung", "solution injectable / pour perfusion"),
                     ("poudre pour solution pour injection/perfusion", "Pulver zur Herstellung einer Injektions-/Infusionslösung"),
                     ("Infusionslösung", "soluzione per infusione"), ("Hartkapseln", "gélules"), ("Sirup", "sciroppo"),
                     ("Schmelztablette", "comprimés orodispersibles"), ("filmtablette", "FILMTABLETTEN"),
                     ("Injektionslösung  in einer Fertigspritze", "solution injectable en seringue préremplie")]:
            self.assertTrue(forms.same_form(a, b), (a, b))

    def test_forms_that_differ_in_more_than_language(self):
        for a, b in [("Tabletten", "Filmtabletten"), ("Tabletten", "Retardtabletten"), ("Kapseln", "Hartkapseln"),
                     ("Injektionslösung", "Infusionslösung"), ("Injektionslösung", "Injektionslösung in einer Fertigspritze"),
                     ("Injektionslösung", "Injektionslösung (s.c.)"), ("Filmtabletten", "teilbare Filmtabletten"),
                     ("Retardtabletten", "tabletten mit veränderter wirkstofffreisetzung"),
                     ("Pulver zur Herstellung einer Infusionslösung", "Pulver für ein Konzentrat zur Herstellung einer Infusionslösung"),
                     ("Augentropfen", "Tropfen"), ("Creme", "Salbe")]:
            self.assertFalse(forms.same_form(a, b), (a, b))

    def test_unknown_name_only_equals_itself(self):
        self.assertFalse(forms.mapped("Exampletten"))
        self.assertTrue(forms.same_form("Exampletten", "exampletten"))
        self.assertFalse(forms.same_form("Exampletten", "Examplettes"))
        self.assertFalse(forms.same_form("Exampletten", "Tabletten"))
        self.assertEqual(forms.canon("Exampletten"), "=exampletten")

    def test_no_form_name_equals_nothing(self):
        for a in ("", None, "   "):
            self.assertIsNone(forms.canon(a))
            self.assertFalse(forms.same_form(a, a))
            self.assertFalse(forms.same_form(a, "Tabletten"))

    def test_an_unknown_name_cannot_collide_with_a_key(self):
        self.assertFalse(forms.same_form("tablet", "Tabletten"))        # "tablet" is a key, not a register name

    def test_each_name_is_under_one_key(self):
        names = [n for ns in forms.FORMS.values() for n in ns]
        self.assertEqual(len(names), len(set(names)))
        self.assertTrue(all(n == " ".join(n.lower().split()) for n in names))


class Coverage(unittest.TestCase):
    def test_counts(self):
        reg = pd.DataFrame({"form_key": ["filmtabletten", "comprimés pelliculés", "exampletten", "", None, "gel"]})
        c = forms.coverage(reg)
        self.assertEqual((c["packs"], c["packs_mapped"], c["packs_unmapped"], c["packs_without_form"]), (6, 3, 1, 2))
        self.assertEqual(c["unmapped_most_common"], [("exampletten", 1)])


if __name__ == "__main__":
    unittest.main()
