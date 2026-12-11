"""The chunker: sections stay whole when they fit, long ones are cut at paragraphs with overlap, and every
chunk carries its metadata. Also the two parsers that feed it, on small synthetic documents."""
import unittest

from rag import clean
from rag.chunk import chunk_document, context_line, split_long, split_text

DOC = {"id": "kvg.de", "family": "kvg", "lang": "de", "title": "KVG, SR 832.10", "publisher": "Fedlex",
       "url": "https://www.fedlex.admin.ch/eli/cc/1995/1328_1328_1328/de", "doc_date": "2026-07-01"}


def para(n: int, size: int) -> str:
    return (f"Absatz {n} " + "wort " * size).strip() + "."


class SplitText(unittest.TestCase):
    def test_short_section_is_one_chunk(self):
        self.assertEqual(split_text("1 Ein Satz.\n2 Noch einer.", 200, 50), ["1 Ein Satz.\n2 Noch einer."])

    def test_empty_section_gives_nothing(self):
        self.assertEqual(split_text("  \n ", 200, 50), [])

    def test_parts_respect_the_limit(self):
        text = "\n".join(para(i, 30) for i in range(12))
        parts = split_text(text, 400, 160)
        self.assertGreater(len(parts), 2)
        self.assertTrue(all(len(p) <= 400 for p in parts))

    def test_cuts_fall_on_paragraph_boundaries(self):
        paragraphs = [para(i, 30) for i in range(12)]
        for part in split_text("\n".join(paragraphs), 400, 160):
            for line in part.split("\n"):
                self.assertIn(line, paragraphs)

    def test_next_part_repeats_the_last_paragraph(self):
        paragraphs = [para(i, 20) for i in range(10)]        # about 110 characters each
        parts = split_text("\n".join(paragraphs), 400, 160)
        for a, b in zip(parts, parts[1:]):
            self.assertEqual(a.split("\n")[-1], b.split("\n")[0])

    def test_no_text_is_lost(self):
        paragraphs = [para(i, 30) for i in range(12)]
        joined = "\n".join(split_text("\n".join(paragraphs), 400, 160))
        for p in paragraphs:
            self.assertIn(p, joined)

    def test_no_part_is_only_overlap(self):
        paragraphs = [para(i, 20) for i in range(10)]
        parts = split_text("\n".join(paragraphs), 400, 160)
        self.assertNotEqual(parts[-1], parts[-2].split("\n")[-1])
        self.assertIn(paragraphs[-1], parts[-1])

    def test_overlap_zero_repeats_nothing(self):
        paragraphs = [para(i, 20) for i in range(10)]
        parts = split_text("\n".join(paragraphs), 400, 0)
        self.assertEqual(sum(len(p.split("\n")) for p in parts), len(paragraphs))

    def test_one_long_paragraph_is_cut_at_sentence_ends(self):
        sentences = [f"Satz {i} hat einige Wörter und endet hier." for i in range(30)]
        parts = split_long(" ".join(sentences), 300)
        self.assertTrue(all(len(p) <= 300 for p in parts))
        self.assertTrue(all(p.endswith(".") for p in parts))
        self.assertEqual(" ".join(parts), " ".join(sentences))

    def test_a_sentence_longer_than_the_limit_is_cut_hard(self):
        parts = split_long("x" * 50 + " " + "y" * 700, 300)
        self.assertTrue(all(len(p) <= 300 for p in parts))
        self.assertEqual("".join(parts).replace(" ", ""), "x" * 50 + "y" * 700)


class ChunkDocument(unittest.TestCase):
    SECTIONS = [{"key": "art_52_a", "label": "Art. 52a", "heading": "Substitutionsrecht",
                 "path": ["2. Titel", "4. Kapitel"], "text": "1 Kurzer Artikel."},
                {"key": "art_64", "label": "Art. 64", "heading": "", "path": [],
                 "text": "\n".join(para(i, 30) for i in range(12))}]

    def test_ids_refs_and_metadata(self):
        chunks = chunk_document(DOC, self.SECTIONS, 400, 160)
        first = chunks[0]
        self.assertEqual(first.id, "kvg.de:art_52_a#0")
        self.assertEqual(first.ref, "kvg:art_52_a")
        self.assertEqual((first.doc_id, first.family, first.lang), ("kvg.de", "kvg", "de"))
        self.assertEqual((first.label, first.heading), ("Art. 52a", "Substitutionsrecht"))
        self.assertEqual((first.url, first.doc_date, first.publisher), (DOC["url"], "2026-07-01", "Fedlex"))
        self.assertEqual(first.context, "KVG, SR 832.10 > 2. Titel > 4. Kapitel > Art. 52a Substitutionsrecht")

    def test_parts_are_numbered_and_ids_unique(self):
        chunks = chunk_document(DOC, self.SECTIONS, 400, 160)
        long_parts = [c for c in chunks if c.section_key == "art_64"]
        self.assertEqual([c.part for c in long_parts], list(range(len(long_parts))))
        self.assertEqual(len({c.id for c in chunks}), len(chunks))
        self.assertTrue(all(c.ref == "kvg:art_64" for c in long_parts))

    def test_indexed_text_starts_with_the_context(self):
        c = chunk_document(DOC, self.SECTIONS, 400, 160)[0]
        self.assertEqual(c.indexed_text, c.context + "\n" + c.text)

    def test_context_line_without_headings(self):
        self.assertEqual(context_line({"title": "Seite"}, {"label": "", "heading": "", "path": []}), "Seite")


FEDLEX = """<html><body><main>
<section id="tit_2"><h1 class="heading">2. Titel: Leistungen</h1>
<article id="art_52_a"><h6 class="heading"><b>Art. 52</b><b><i>a</i></b><sup><a href="#fn1">12</a></sup> Substitutionsrecht</h6>
<div class="collapseable">
<p class="absatz"><sup>1</sup> Apotheker können ein preisgünstigeres Arzneimittel abgeben.<sup><a href="#fn2">13</a></sup></p>
<p class="absatz"><sup>2</sup> Sie informieren die verschreibende Person.</p>
<dl><dt>a. </dt><dd>erste Bedingung;</dd><dt>b. </dt><dd>zweite Bedingung.</dd></dl>
<div class="footnotes"><p>12 Eingefügt durch Ziff. I</p></div>
</div></article></section>
</main></body></html>"""


class Parsers(unittest.TestCase):
    def test_fedlex_article_becomes_one_section(self):
        sections = clean.fedlex_sections(FEDLEX, "de")
        self.assertEqual(len(sections), 1)
        s = sections[0]
        self.assertEqual(s["key"], "art_52_a")
        self.assertEqual(s["label"], "Art. 52a")
        self.assertIn("Substitutionsrecht", s["heading"])
        self.assertEqual(s["path"], ["2. Titel: Leistungen"])

    def test_fedlex_text_keeps_paragraph_numbers_and_drops_footnotes(self):
        text = clean.fedlex_sections(FEDLEX, "de")[0]["text"]
        self.assertIn("1 Apotheker können ein preisgünstigeres Arzneimittel abgeben.", text)
        self.assertIn("2 Sie informieren die verschreibende Person.", text)
        self.assertIn("a. erste Bedingung;", text)
        self.assertNotIn("Eingefügt durch", text)
        self.assertNotIn("13", text)

    def test_pdf_sections_split_on_numbered_headings(self):
        page = ("Rundschreiben\n\n1 Zweck\n\nDieser Text erklärt den Zweck des Rundschreibens ausführlich genug.\n\n"
                "2 Vorgehen\n\nHier steht das Vorgehen, das die Leistungserbringer einhalten müssen.\n")
        sections = clean.pdf_sections([page], "de")
        keys = [s["key"] for s in sections]
        self.assertIn("1", keys)
        self.assertIn("2", keys)
        two = next(s for s in sections if s["key"] == "2")
        self.assertEqual(two["label"], "Ziff. 2")
        self.assertIn("Vorgehen", two["heading"])
        self.assertIn("Leistungserbringer", two["text"])

    def test_pages_spec(self):
        self.assertEqual(clean.pages_spec("ALT general provisions; pages=2-6"), "2-6")
        self.assertEqual(clean.parse_pages("2-4", 10), [1, 2, 3])
        self.assertEqual(clean.parse_pages(None, 3), [0, 1, 2])


if __name__ == "__main__":
    unittest.main()
