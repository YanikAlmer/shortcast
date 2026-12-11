"""The opendata.swiss register reader, on a tiny synthetic OGD.zip."""
import tempfile
import unittest
import zipfile
from pathlib import Path

from early_warning import swissmedic_ogd as O


def xml(root, rec, rows):
    body = "".join("<%s>%s</%s>" % (rec, "".join(f"<{k}>{v}</{k}>" for k, v in r.items()), rec) for r in rows)
    return f'<?xml version="1.0" encoding="UTF-8"?><{root}>{body}</{root}>'


def prod(auth, atc, status="Z", use="HAM", cat="", basis=""):
    return {"VERWENDUNG": use, "ZULASSUNGSNUMMER": auth, "PRAEPARATENAME": f"P{auth}", "ATC_CODE": atc,
            "HEILMITTEL_CODE": "S", "ZULASSUNGSSTATUS": status, "ZULASSUNGSKATEGORIE": cat,
            "ZULASSUNGSINHABERIN": "1", "ERSTZULASSUNGSDATUM": "2001-02-03", "BASIS_ZULASSUNGSNUMMER": basis}


def seq(auth, n="1", art="H", status="Z"):
    return {"ZULASSUNGSNUMMER": auth, "SEQUENZNUMMER": n, "ZULASSUNGSSTATUS": status,
            "SEQUENZNAME": f"P{auth} {n}, Injektionslösung", "ZULASSUNGSART": art}


def pack(auth, code, n="1", status="Z", typ=""):
    return {"ZULASSUNGSNUMMER": auth, "SEQUENZNUMMER": n, "PACKUNGSCODE": code, "ZULASSUNGSSTATUS": status,
            "PACKUNGSTYP": typ}


def make_zip(path: Path):
    files = {
        "OGD-Praeparate.XML": xml("SMC_Praeparat", "PRAEPARAT", [
            prod("10001", "J01CA04"), prod("10002", "J01CA04", status="B"), prod("10003", "J01CA04", status="D"),
            prod("10004", "QJ01CA04", use="TAM"), prod("10005", "J01CA04", cat="C", basis="10001")]),
        "OGD-Sequenzen.XML": xml("SMC_Sequenz", "SEQUENZ", [
            seq("10001"), seq("10001", "2", art="E"), seq("10002"), seq("10003"), seq("10004"), seq("10005")]),
        "OGD-Packungen.XML": xml("SMC_Packung", "PACKUNG", [
            pack("10001", "1"), pack("10001", "2", typ="MU"), pack("10001", "3", n="2"), pack("10002", "1"),
            pack("10003", "1"), pack("10004", "1"), pack("10005", "1"), pack("10005", "2", status="D")]),
        "OGD-Adressen.XML": xml("SMC_Adressen", "ADRESSEN", [{"PARTNER_NR": "1", "FIRMENNAME": "Pharma AG"}]),
        "OGD-User-Defined-Codes.XML": xml("SMC_Udc", "UDC", [
            {"USER_DEFINED_CODE": "TP_CODE", "CODE_VALUE": "S", "SPRACH_CODE": "D", "BESCHREIBUNG_1": "Synthetikum"},
            {"USER_DEFINED_CODE": "MA_TYPE", "CODE_VALUE": "H", "SPRACH_CODE": "D", "BESCHREIBUNG_1": "Hauptzulassung"},
            {"USER_DEFINED_CODE": "MA_TYPE", "CODE_VALUE": "E", "SPRACH_CODE": "D", "BESCHREIBUNG_1": "Exportzulassung"}]),
        "OGD-Deklarationen.XML": xml("SMC_Deklaration", "DEKLARATION", [
            {"ZULASSUNGSNUMMER": "10001", "SEQUENZNUMMER": "1", "KOMPONENTENNUMMER": "1", "SORTIERUNG_ZEILENNUMMER": "2",
             "STOFF_ID": "b", "STOFFKATEGORIE": "WIRKS"},
            {"ZULASSUNGSNUMMER": "10001", "SEQUENZNUMMER": "1", "KOMPONENTENNUMMER": "1", "SORTIERUNG_ZEILENNUMMER": "1",
             "STOFF_ID": "a", "STOFFKATEGORIE": "WIRKS"},
            {"ZULASSUNGSNUMMER": "10001", "SEQUENZNUMMER": "1", "KOMPONENTENNUMMER": "1", "SORTIERUNG_ZEILENNUMMER": "3",
             "STOFF_ID": "c", "STOFFKATEGORIE": "HIMDK"}]),
        "OGD-Stoff-Synonyme.XML": xml("SMC_Synonyme", "SYNONYME", [
            {"STOFF_ID": "a", "STOFFSYNONYM": "amoxicillinum"}, {"STOFF_ID": "b", "STOFFSYNONYM": "acidum clavulanicum"},
            {"STOFF_ID": "c", "STOFFSYNONYM": "aqua"}]),
        "OGD-Export-Datum.XML": xml("SMC_Datum", "DATUM", [{"EXPORT_DATUM": "2026-11-30"}]),
    }
    with zipfile.ZipFile(path, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)


class OgdTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.zip = Path(self.tmp.name) / "OGD.zip"
        make_zip(self.zip)
        self.t = O.tables(self.zip)

    def tearDown(self):
        self.tmp.cleanup()

    def test_packs_filter(self):
        p = self.t["packs"]
        keys = set(zip(p["Zulassungs-nummer"], p["Packungscode"]))
        # authorised (Z) and temporary (B) human packs; no sample pack, no revoked, no veterinary
        self.assertEqual(keys, {("10001", "1"), ("10001", "3"), ("10002", "1"), ("10005", "1")})

    def test_columns_as_in_the_excel_list(self):
        r = self.t["packs"].set_index(["Zulassungs-nummer", "Packungscode"]).loc[("10001", "1")]
        self.assertEqual(r["Zulassungsinhaberin"], "Pharma AG")
        self.assertEqual(r["Heilmittelcode"], "Synthetikum")
        self.assertEqual(r["ATC-Code"], "J01CA04")
        self.assertEqual(r["Erstzul.datum Arzneimittel"], "2001-02-03")
        self.assertEqual(r["Bezeichnung des Arzneimittels"], "P10001 1, Injektionslösung")
        self.assertEqual(r["Wirkstoff(e)"], "amoxicillinum, acidum clavulanicum")  # declaration order, actives only

    def test_extended_and_comarketing(self):
        e = self.t["extended"].set_index(["Zulassungs", "Dosisstärke-nummer"])["Zulassungsart"]
        self.assertEqual(e[("10001", "2")], "Exportzulassung")
        self.assertEqual(e[("10001", "1")], "Hauptzulassung")
        cm = self.t["comarketing"]
        self.assertEqual(list(zip(cm.iloc[:, 3], cm.iloc[:, 0])), [("10005", "10001")])
        self.assertEqual(self.t["stand"], "2026-11-30")

    def test_keep_monthly_copy(self):
        kept = O.keep_monthly(self.zip)
        self.assertEqual(kept.name, "swissmedic_ogd_2026-11-30.zip")
        self.assertEqual(kept.read_bytes(), self.zip.read_bytes())
        kept.write_bytes(b"older copy")                     # an existing copy for that export is left alone
        O.keep_monthly(self.zip)
        self.assertEqual(kept.read_bytes(), b"older copy")

    def test_register_codes(self):
        self.assertEqual(O.register_codes(self.zip), {"J01CA04"})


if __name__ == "__main__":
    unittest.main()
