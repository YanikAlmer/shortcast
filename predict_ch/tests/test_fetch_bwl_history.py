"""predict_ch.fetch_bwl_history on a tiny synthetic Excel list (no network)."""
import tempfile
import unittest
import zipfile
from pathlib import Path

from predict_ch import fetch_bwl_history as H


def make_xlsx(path: Path, rows: list[list[str]]) -> None:
    """A one-sheet .xlsx with inline strings, as early_warning/xlsx.py reads it."""
    def cell(ref, v):
        return f'<c r="{ref}" t="inlineStr"><is><t>{v}</t></is></c>'
    body = "".join(f'<row r="{i + 1}">' + "".join(cell(f"{chr(65 + j)}{i + 1}", v) for j, v in enumerate(r) if v)
                   + "</row>" for i, r in enumerate(rows))
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    rel = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("xl/workbook.xml", f'<workbook {ns} {rel}><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
        z.writestr("xl/worksheets/sheet1.xml", f"<worksheet {ns}><sheetData>{body}</sheetData></worksheet>")


HEAD = ["Datum Publikation", "Letzte Aktualisierung", "Pharmacode", "ATC-Code", "Produktebezeichnung",
        "Eintrittsdatum", "Voraussichtliche Dauer", "Bemerkungen"]


class ParseTest(unittest.TestCase):
    def test_dates(self):
        self.assertEqual(H.as_date("44651"), "2022-03-31")
        self.assertEqual(H.as_date("30.09.2026"), "2026-09-30")
        self.assertEqual(H.as_date("https://x"), "")
        self.assertEqual(H.expected("Q2 2024"), ("2024-06-30", "quarter"))
        self.assertEqual(H.expected("August / Août / Agosto 2023"), ("2023-08-31", "month"))
        self.assertEqual(H.expected("2025"), ("2025-12-31", "year"))
        self.assertEqual(H.expected("definitiv / définitif / definitivo"), ("", "withdrawal"))
        self.assertEqual(H.expected("In Abklärung / éclaircissements en cours"), ("", "unknown"))
        self.assertEqual(H.expected("45000"), ("2023-03-15", "date"))

    def test_parse_file_skips_footnotes(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "2022-04-04.xlsx"
            make_xlsx(p, [["Aktuelle Versorgungsengpässe", "", "", "", "", "", "", "", "", "", "44651"],
                          ["Arzneimittel"], HEAD,
                          ["44574", "44581", "3401478", "j01ca04 ", "AMOXI Tabl", "44572", "Q2 2022", "Lieferbar ab Juni"],
                          ["44574", "", "3401484", "J01CA04", "AMOXI Susp", "44572", "definitiv", ""],
                          ["* Weiterführende Informationen:", "", "", "", "https://www.infovac.ch/de"]])
            rows = H.parse_file(p, {"kind": "drugs", "capture": "20220404091256"})
        self.assertEqual(len(rows), 2)
        r = rows[0]
        self.assertEqual((r["stand"], r["pub"], r["atc"], r["start"], r["expected"], r["key"]),
                         ("2022-03-31", "2022-01-13", "J01CA04", "2022-01-11", "2022-06-30", "pharmacode:3401478|2022-01-11"))
        self.assertEqual(rows[1]["expected_kind"], "withdrawal")

    def test_list_files_keeps_one_copy_per_digest(self):
        x = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        cdx = [["20220705", "https://www.bwl.admin.ch/dam/bwl/de/x/AZM_Publikation%20Versorgungsengp%C3%A4sse.xlsx", x, "200", "A", "1"],
               ["20220801", "https://www.bwl.admin.ch/dam/bwl/de/x/AZM_Publikation%20Versorgungsengp%C3%A4sse.xlsx", x, "200", "A", "1"],
               ["20230810", "https://www.bwl.admin.ch/dam/bwl/fr/x/Impfstoffe%20Publikation%20Versorgungsengp%C3%A4sse.xlsx", x, "200", "B", "1"],
               ["20230811", "https://www.bwl.admin.ch/dam/bwl/de/x/Formular.xlsx", x, "200", "C", "1"],
               ["20240101", "https://www.bwl.admin.ch/dam/bwl/de/x/AZM_Publikation%20Versorgungsengp%C3%A4sse.xlsx", "text/html", "302", "D", "1"]]
        files = H.list_files(cdx)
        self.assertEqual([(f["capture"], f["kind"], f["lang"]) for f in files],
                         [("20220705", "drugs", "de"), ("20230810", "vaccines", "fr")])


if __name__ == "__main__":
    unittest.main()
