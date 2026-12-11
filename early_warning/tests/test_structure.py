import io
import tempfile
import unittest
import zipfile
from pathlib import Path

import pandas as pd

from early_warning import structure as s
from early_warning.xlsx import read_rows

PACK_COLS = ["Zulassungs-nummer", "Dosisstärke-nummer", "Bezeichnung des Arzneimittels", "Zulassungsinhaberin",
             "Heilmittelcode", "ATC-Code", "Erstzul.datum Arzneimittel", "Packungscode", "Wirkstoff(e)"]
SL_COLS = ["Handelsname", "gal.Form/Dosierung", "Swissmedic Code Packung", "GTIN",
           "Fabrikabgabepreis exkl. MwSt", "Charakteristikum", "ATC-Code"]


def pack(auth, name, holder, atc, code="1", strength="1", first="36526"):
    return [auth, strength, name, holder, "Synthetikum", atc, first, code, "substantia"]


def frames(packs, extended=(), comarketing=(), sl=()):
    p = pd.DataFrame(packs, columns=PACK_COLS)
    e = pd.DataFrame(list(extended) or [[a, st, "Hauptzulassung"] for a, st in
                     {(r[0], r[1]) for r in packs}], columns=["Zulassungs", "Dosisstärke-nummer", "Zulassungsart"])
    c = pd.DataFrame(list(comarketing) or [], columns=["a", "b", "c", "d", "e", "f"])
    sl_ = pd.DataFrame(list(sl), columns=SL_COLS)
    return p, e, c, sl_


class Helpers(unittest.TestCase):
    def test_injectable_in_three_languages(self):
        for name in ["X, Injektionslösung in einer Fertigspritze", "X, solution pour perfusion",
                     "X, soluzione iniettabile", "X, Konzentrat zur Herstellung einer Infusionslösung",
                     "X, Pulver und Lösungsmittel zur Herstellung einer Injektionslösung"]:
            self.assertTrue(s.is_injectable(name), name)
        for name in ["X, Filmtabletten", "X, Lösung zum Einnehmen", "X, Pulver zur Inhalation",
                     "X, Peritonealdialyselösung", "X, Augentropfen"]:
            self.assertFalse(s.is_injectable(name), name)

    def test_holder_normalisation(self):
        self.assertEqual(s.normalise_holder("OM Pharma SA"), s.normalise_holder("OM Pharma Suisse SA"))
        self.assertEqual(s.normalise_holder("Sandoz Pharmaceuticals AG"), "sandoz pharmaceuticals")
        self.assertNotEqual(s.normalise_holder("Mepha Pharma AG"), s.normalise_holder("Sandoz AG"))

    def test_excel_date(self):
        self.assertEqual(str(s.excel_date("36526")), "2000-01-01")
        self.assertIsNone(s.excel_date(""))

    def test_orig_gen(self):
        self.assertIsNone(s.orig_gen(0, 0, False))
        self.assertEqual(s.orig_gen(1, 3, True), "original_and_generics")
        self.assertEqual(s.orig_gen(0, 3, True), "generics_only")
        self.assertEqual(s.orig_gen(1, 0, True), "original_only")
        self.assertEqual(s.orig_gen(0, 0, True), "no_generic_listed")


class Build(unittest.TestCase):
    def setUp(self):
        packs = [
            pack("10001", "Origo, Filmtabletten", "Origin AG", "J01CA04", code="1"),
            pack("10001", "Origo, Filmtabletten", "Origin AG", "J01CA04", code="2"),
            pack("20002", "Genero, Filmtabletten", "Generic GmbH", "J01CA04", code="1"),
            pack("30003", "CoMark, Filmtabletten", "Partner SA", "J01CA04", code="1"),
            pack("40004", "Inja, Injektionslösung", "Solo AG", "B01AB01", code="1"),
            pack("40004", "Inja, Filmtabletten", "Solo AG", "B01AB01", code="2", strength="2"),
            pack("50005", "Export, Tabletten", "Far AG", "C01AA05", code="1"),
            pack("60006", "Kombi, Tabletten", "Mix AG", "C09B", code="1"),
        ]
        ext = [["10001", "1", "Hauptzulassung"], ["20002", "1", "Hauptzulassung"], ["30003", "1", "Hauptzulassung"],
               ["40004", "1", "Hauptzulassung"], ["40004", "2", "Hauptzulassung"],
               ["50005", "1", "Exportzulassung"], ["60006", "1", "Hauptzulassung"]]
        cm = [["10001", "1", "Origo", "30003", "1", "CoMark"]]
        sl = [
            ["Origo", "Filmtabl", "10001001", "7680100010015", "20.00", "O", "J01CA04"],
            ["Origo", "Filmtabl", "10001002", "7680100010022", "35.00", "O", "J01CA04"],
            ["Genero", "Filmtabl", "20002001", "7680200020016", "12.50", "G", "J01CA04"],
            ["Inja", "Inj Lös", "40004001", "7680400040012", "0", "", "B01AB01"],
            ["Inja", "Filmtabl", "40004002", "7680400040029", "80.00", "", "B01AB01"],
        ]
        self.t, self.notes = s.build(*frames(packs, ext, cm, sl))
        self.row = {r["atc"]: r for r in self.t.to_dict("records")}

    def test_one_row_per_atc5_and_drops(self):
        self.assertEqual(list(self.t["atc"]), ["B01AB01", "J01CA04"])  # export-only and ATC-4 dropped
        self.assertEqual(self.notes["dropped_export_only_packs"], 1)
        self.assertEqual(self.notes["dropped_packs_without_atc5"], 1)

    def test_holders_and_comarketing(self):
        r = self.row["J01CA04"]
        self.assertEqual(r["n_authorisations"], 3)
        self.assertEqual(r["n_holders"], 3)
        self.assertEqual(r["n_holders_independent"], 2)  # Partner SA only co-markets Origo
        self.assertEqual(r["n_packs"], 4)

    def test_injectable_share(self):
        self.assertAlmostEqual(self.row["B01AB01"]["share_injectable"], 0.5)
        self.assertEqual(self.row["J01CA04"]["share_injectable"], 0.0)

    def test_sl_fields(self):
        r = self.row["J01CA04"]
        self.assertEqual(r["orig_gen"], "original_and_generics")
        self.assertEqual(r["min_fap_chf"], 12.5)
        self.assertEqual(r["n_original_auth"], 1)
        self.assertEqual(r["n_generic_auth"], 1)
        b = self.row["B01AB01"]
        self.assertEqual(b["orig_gen"], "no_generic_listed")
        self.assertEqual(b["min_fap_chf"], 80.0)  # a zero price is not a price

    def test_coverage(self):
        cov = s.coverage(self.t)
        self.assertEqual(cov["substances"], 2)
        self.assertEqual(cov["min_fap_chf"], 2)
        self.assertEqual(cov["orig_gen_tagged_o_or_g"], 1)


class Xlsx(unittest.TestCase):
    def test_reads_shared_and_inline_strings_with_gaps(self):
        sheet = ('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
                 '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>inline</t></is></c></row>'
                 '<row r="2"><c r="B2"><v>42</v></c></row></sheetData></worksheet>')
        files = {
            "xl/workbook.xml": '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                               'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                               '<sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>',
            "xl/_rels/workbook.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/'
                                          'relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/>'
                                          '</Relationships>',
            "xl/sharedStrings.xml": '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                                    '<si><t>Zulassungs-nummer</t></si></sst>',
            "xl/worksheets/sheet1.xml": sheet,
        }
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "t.xlsx"
            with zipfile.ZipFile(path, "w") as z:
                for k, v in files.items():
                    z.writestr(k, v)
            self.assertEqual(read_rows(path), [["Zulassungs-nummer", "", "inline"], ["", "42"]])


if __name__ == "__main__":
    unittest.main()
