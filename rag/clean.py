"""Clean text from the raw copies: one list of sections per document.

A section is the unit the chunker works on: {"key", "label", "heading", "path", "text"}.
  key      stable inside a document family across languages where the source allows it
           (Fedlex: the article id, e.g. "art_52_a"; PDFs: the heading number, e.g. "3.2"; pages: h2/h3 order)
  label    how a person cites it ("Art. 52a", "Ziff. 3.2", or "")
  heading  the article or section title
  path     the headings above it, outermost first
  text     paragraphs separated by "\n"

Three readers:
  fedlex_sections  Fedlex consolidations (HTML): one section per article, footnotes and their markers removed,
                   paragraph numbers kept as "1 ", "2 "; annexes split on their own headings.
  page_sections    BAG and BWL web pages (HTML): the <main> content split on h2/h3/h4; navigation, download
                   lists ("PDF 79.28 kB ...") and link collections removed.
  pdf_sections     PDFs through pypdf: page headers and footers removed, words hyphenated across a line break
                   rejoined, split on numbered headings ("3.2. Vorgehen", "I.1.2 ...").
"""
from __future__ import annotations

import re
import unicodedata
from collections import Counter

from bs4 import BeautifulSoup, Comment, NavigableString, Tag

# ---------------------------------------------------------------- shared

_SPACES = re.compile(r"[ \t   ​]+")


def tidy(text: str) -> str:
    """NFC, soft hyphens out, runs of spaces to one, spaces around line breaks out, blank lines out."""
    t = unicodedata.normalize("NFC", text or "").replace("­", "")
    t = _SPACES.sub(" ", t)
    lines = [ln.strip() for ln in t.split("\n")]
    return "\n".join(ln for ln in lines if ln)


BLOCK = {"p", "div", "li", "dd", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "table", "ul",
         "ol", "dl", "blockquote"}


def render(node) -> str:
    """Text of an HTML node with a line break around block elements; a <dt> stays on its <dd>'s line."""
    out: list[str] = []

    def walk(n):
        if isinstance(n, Comment):
            return
        if isinstance(n, NavigableString):
            out.append(str(n))
            return
        if not isinstance(n, Tag):
            return
        name = n.name
        if name in ("script", "style", "noscript", "svg"):
            return
        if name == "br":
            out.append(" ")
            return
        if name == "dt":
            out.append("\n")
            for c in n.children:
                walk(c)
            out.append(" ")
            return
        if name == "dd":
            for c in n.children:
                walk(c)
            out.append("\n")
            return
        if name in ("td", "th"):
            for c in n.children:
                walk(c)
            out.append(" ")
            return
        block = name in BLOCK
        if block:
            out.append("\n")
        for c in n.children:
            walk(c)
        if block:
            out.append("\n")

    walk(node)
    return tidy("".join(out))


# ---------------------------------------------------------------- Fedlex

def _fedlex_label(article_id: str, heading: str, lang: str) -> str:
    m = re.match(r"\s*(Art\.?\s*\d+[a-z]*)", heading)
    if m:
        return re.sub(r"\s+", " ", m.group(1)).replace("Art ", "Art. ").strip()
    return article_id


def fedlex_sections(html: str, lang: str = "de") -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    for fn in soup.select("div.footnotes"):
        fn.decompose()
    for sup in soup.find_all("sup"):
        a = sup.find("a")
        if a is not None and (a.get("href") or "").startswith("#fn"):
            sup.decompose()
        elif sup.parent is not None and sup.parent.name == "p" and sup is next(
                (c for c in sup.parent.children if not (isinstance(c, NavigableString) and not c.strip())), None):
            sup.replace_with(NavigableString(sup.get_text() + " "))        # paragraph number: "1 Sind mehrere ..."
    for junk in soup.select("span.display-icon, span.external-link-icon"):
        junk.decompose()

    def heading_of(sec: Tag) -> str:
        h = sec.find(["h1", "h2", "h3", "h4", "h5"], class_="heading", recursive=False)
        return re.sub(r"\s+", " ", h.get_text(" ")).strip() if h else ""

    def path_of(node: Tag) -> list[str]:
        out = [heading_of(p) for p in node.find_parents("section")]
        return [h for h in reversed(out) if h]

    sections: list[dict] = []
    seen: Counter = Counter()
    for art in soup.find_all("article"):
        h = art.find("h6")
        heading = tidy(h.get_text()) if h else ""
        body = art.find("div", class_="collapseable") or art
        text = render(body)
        if not text:
            continue
        aid = art.get("id") or f"art_{len(sections)}"
        path = path_of(art)
        # transitional provisions and annexes restart article numbers: keep ids unique with their section
        key = aid if not seen[aid] else f"{aid}~{seen[aid]}"
        seen[aid] += 1
        label = _fedlex_label(aid, heading, lang)
        title = heading[len(label):].strip() if heading.startswith(label) else heading
        sections.append({"key": key, "label": label, "heading": title, "path": path, "text": text})
        art.decompose()
    # what is left with text under a section heading: annexes (lists, tables)
    for sec in soup.find_all("section"):
        sid = sec.get("id") or ""
        if not sid.startswith("annex") or sec.find("section"):
            continue
        h = heading_of(sec)
        for hh in sec.find_all(["h1", "h2", "h3", "h4", "h5"], class_="heading", recursive=False):
            hh.decompose()
        text = render(sec)
        if len(text) < 40:
            continue
        key = sid if not seen[sid] else f"{sid}~{seen[sid]}"
        seen[sid] += 1
        sections.append({"key": key, "label": "", "heading": h, "path": path_of(sec), "text": text})
    return sections


def fedlex_meta(html: str) -> dict:
    """Title, short title and the 'Stand am' line of a Fedlex consolidation."""
    soup = BeautifulSoup(html, "html.parser")
    pre = soup.find(id="preface")
    get = lambda cls: tidy(pre.find(class_=cls).get_text(" ")).replace("\n", " ") if pre and pre.find(class_=cls) else ""
    return {"sr": get("srnummer"), "title": get("erlasstitel"), "short": get("erlasskurztitel"), "date_line": get("erlassdatum")}


# ---------------------------------------------------------------- BAG and BWL pages

_DOWNLOAD = re.compile(r"^(PDF|XLSX?|DOCX?|ZIP|CSV)\s*[\d.,' ]+\s*(kB|MB|KB)", re.I)
_PUBLISHED = re.compile(r"(Veröffentlicht am|Publié le|Pubblicato il)\s+(\d{1,2})\.?\s+([A-Za-zäéû]+)\s+(\d{4})")
_MONTH = {m: i for i, names in enumerate([
    "januar janvier gennaio", "februar février febbraio", "märz mars marzo", "april avril aprile", "mai maggio",
    "juni juin giugno", "juli juillet luglio", "august août agosto", "september septembre settembre",
    "oktober octobre ottobre", "november novembre", "dezember décembre dicembre"], 1) for m in names.split()}


def page_date(html: str) -> str:
    """'Veröffentlicht am 29. April 2025' -> '2025-04-29', else ''."""
    m = _PUBLISHED.search(BeautifulSoup(html, "html.parser").get_text(" "))
    if not m or m.group(3).lower() not in _MONTH:
        return ""
    return f"{int(m.group(4)):04d}-{_MONTH[m.group(3).lower()]:02d}-{int(m.group(2)):02d}"


def _drop_downloads(text: str) -> str:
    """Remove download entries: a title line followed by 'PDF 79.28 kB 1. Dezember 2026'."""
    lines = text.split("\n")
    keep: list[str] = []
    for i, ln in enumerate(lines):
        if _DOWNLOAD.match(ln):
            continue
        if i + 1 < len(lines) and _DOWNLOAD.match(lines[i + 1]):
            continue
        keep.append(ln)
    return "\n".join(keep)


_FURNITURE = re.compile(
    r"^(Inhaltsverzeichnis|Table des matières|Indice|Links?|Liens?|Gesetze|Lois|Leggi|Bundesamt für .*|"
    r"Office fédéral de .*|Ufficio federale .*|Newsletter .*|Medien|Médias|Media)$", re.I)


def page_sections(html: str, lang: str = "de") -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    main = soup.find("main") or soup.body or soup
    for junk in main.find_all(["nav", "header", "footer", "aside", "form", "script", "style", "noscript", "svg",
                               "figure", "iframe"]):
        junk.decompose()
    for b in main.find_all("button"):            # an accordion's question is a heading inside a button
        if b.find(["h2", "h3", "h4"]):
            b.unwrap()
        else:
            b.decompose()
    h1 = main.find("h1")
    title = tidy(h1.get_text(" ")) if h1 else ""
    sections: list[dict] = []
    path: dict[int, str] = {}
    cur = {"heading": "", "level": 1, "parts": []}

    def flush():
        text = _drop_downloads(tidy("\n".join(cur["parts"])))
        if len(text) >= 60:
            n = len(sections) + 1
            above = [path[l] for l in sorted(path) if l < cur["level"] and path[l]]
            sections.append({"key": f"s{n}", "label": "", "heading": cur["heading"], "path": above, "text": text})

    def walk(node):
        for c in node.children:
            if isinstance(c, Comment):
                continue
            if isinstance(c, NavigableString):
                if c.strip():
                    cur["parts"].append(str(c))
                continue
            if not isinstance(c, Tag):
                continue
            if c.name in ("h2", "h3", "h4"):
                flush()
                level = int(c.name[1])
                heading = tidy(c.get_text(" ")).replace("\n", " ")
                for l in [l for l in path if l >= level]:
                    del path[l]
                path[level] = heading
                cur.update(heading=heading, level=level, parts=[])
            elif c.name == "h1":
                continue
            elif c.find(["h2", "h3", "h4"]):
                walk(c)
            else:
                cur["parts"].append(render(c))

    walk(main)
    flush()
    seen = set()
    out = []
    for s in sections:                       # the same block rendered twice (mobile and desktop markup)
        sig = (s["heading"], s["text"])
        if _FURNITURE.match(s["heading"]):   # table of contents, link list, contact box: nothing to quote
            continue
        if sig not in seen:
            seen.add(sig)
            out.append(s)
    return out


# ---------------------------------------------------------------- PDFs

_FR_GLYPHS = str.maketrans({"Ø": "é", "Ł": "è", "Œ": "ê"})      # BWL's French PDFs: one font maps é, è, ê wrongly
_HEADING = re.compile(r"^((?:\d{1,2}(?:\.\d{1,2}){0,3}\.?)|(?:[A-Z](?:\.\d{1,2}){1,4}))\s+(\S.{2,110})$")
_FAQ = re.compile(r"^FAQ\s+(\d{1,3}(?:\.\d{1,2})?)\s*:")
_PAGE_NO = re.compile(r"^(?:-\s*)?\d{1,3}\s*(?:/\s*\d{1,3})?(?:\s*-)?$")
_DATE_LINE = re.compile(
    r"^\d{1,2}\.?\s+(Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|janvier|"
    r"février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|gennaio|febbraio|marzo|aprile|"
    r"maggio|giugno|luglio|agosto|settembre|ottobre|dicembre)\b", re.I)
_KEEP_HYPHEN_BEFORE = {"und", "oder", "bzw", "bzw.", "resp", "resp.", "et", "ou", "e", "o", "sowie"}


def parse_pages(spec: str | None, n: int) -> list[int]:
    """'2-6,31-34' -> zero-based page indexes; None or '' -> all pages."""
    if not spec:
        return list(range(n))
    out: list[int] = []
    for part in spec.split(","):
        a, _, b = part.strip().partition("-")
        out.extend(range(int(a) - 1, int(b or a)))
    return [i for i in out if 0 <= i < n]


def pages_spec(note: str | None) -> str | None:
    """The 'pages=2-6,31-34' entry of a manifest note."""
    for part in (note or "").split(";"):
        if part.strip().startswith("pages="):
            return part.strip()[6:]
    return None


def dehyphenate(lines: list[str]) -> str:
    """Join lines into running text. A word split at a line end ('Versor-' / 'gungsengpässen') is rejoined; a
    real hyphen ('SL-' / 'Arzneimittel', 'Import-' / 'und') is kept."""
    out = ""
    for ln in lines:
        if not out:
            out = ln
            continue
        first = ln.split(" ", 1)[0]
        if out.endswith("-") and len(out) >= 2 and out[-2].isalpha():
            if out[-2].islower() and first[:1].islower() and first.lower().strip(",.;") not in _KEEP_HYPHEN_BEFORE:
                out = out[:-1] + ln
            elif first.lower().strip(",.;") in _KEEP_HYPHEN_BEFORE:
                out = out + " " + ln
            else:
                out = out + ln
        else:
            out = out + " " + ln
    return out


def pdf_page_texts(path, pages: str | None = None) -> list[str]:
    import pypdf
    reader = pypdf.PdfReader(str(path))
    return [reader.pages[i].extract_text() or "" for i in parse_pages(pages, len(reader.pages))]


def _number_key(number: str) -> tuple:
    return tuple(int(x) if x.isdigit() else x for x in number.split("."))


def pdf_sections(page_texts: list[str], lang: str = "de") -> list[dict]:
    """Sections of a PDF. A numbered line starts a section: as a heading when it is short ("3.2. Vorgehen"),
    otherwise as a numbered paragraph whose whole text stays in the section ("1.1 Die in der ... ALT ...").
    A single-level number that does not continue the numbering ("1." after section 2) is a list item."""
    raw_pages = [(t.translate(_FR_GLYPHS) if lang == "fr" else t).split("\n") for t in page_texts]
    pages = [[tidy(ln) for ln in pg] for pg in raw_pages]
    counts = Counter(ln for pg in pages for ln in set(pg) if ln)
    repeated = {ln for ln, c in counts.items() if len(pages) >= 3 and c >= max(3, len(pages) // 2) and len(ln) < 140}
    items: list[tuple[str, str, str]] = []           # ("head", number, title) | ("para", number or "", text)
    buf: list[str] = []
    buf_no = [""]
    state = {"top": 0, "num": (), "let": ()}         # last top-level number, last numeric key, last letter key

    def flush():
        if buf:
            items.append(("para", buf_no[0], dehyphenate(buf)))
            buf.clear()
        buf_no[0] = ""

    def in_order(key: tuple) -> bool:
        """Does this number continue the document's numbering? Footnote numbers, amounts and restarted lists
        ("1." inside section 2) do not."""
        if isinstance(key[0], str):                                  # "I.1.2": letters only move forward
            return len(key) > 1 and key > state["let"]
        if len(key) == 1:                                            # "3": the next section, or one skipped
            return key[0] == state["top"] + 1 or (state["top"] >= 1 and key[0] == state["top"] + 2)
        return key[0] == state["top"] and key > state["num"]        # "3.2": inside the current section

    for pg in pages:
        for ln in pg:
            if not ln:
                flush()
                continue
            if ln in repeated or _PAGE_NO.match(ln):
                continue
            faq = _FAQ.match(ln)
            if faq:                                                   # "FAQ 12: ...": a numbered question
                flush()
                buf_no[0] = f"FAQ {faq.group(1)}"
                buf.append(ln)
                continue
            m = _HEADING.match(ln)
            if m and not _DATE_LINE.match(ln):
                number = m.group(1).rstrip(".")
                key = _number_key(number)
                short = len(ln) <= 85 and not ln.endswith((".", ";", ",", ":")) and m.group(2)[:1].isupper()
                if in_order(key) and (short or len(key) > 1):
                    flush()
                    if isinstance(key[0], str):
                        state["let"] = key
                    else:
                        state["num"] = key
                        if len(key) == 1:
                            state["top"] = key[0]
                    if short:
                        items.append(("head", number, m.group(2).strip()))
                        continue
                    buf_no[0] = number                # a numbered paragraph: its line stays in the text
                    buf.append(ln)
                    continue
            if buf and re.match(r"^([•▪\-–]|[a-z][.)]|\(?[a-z]\)|\d{1,2}\.)\s", ln):
                number = buf_no[0]
                flush()
                buf_no[0] = ""
            buf.append(ln)
    flush()

    sections: list[dict] = []
    stack: list[tuple[str, str]] = []
    cur = {"key": "0", "label": "", "heading": "", "path": [], "parts": []}
    word = {"de": "Ziff.", "fr": "ch.", "it": "n."}.get(lang, "Ziff.")

    def close():
        text = "\n".join(p for p in cur["parts"] if p)
        if len(text) >= 40:
            sections.append({"key": cur["key"], "label": cur["label"], "heading": cur["heading"],
                             "path": list(cur["path"]), "text": text})

    used: Counter = Counter()
    for kind, number, text in items:
        if kind == "para" and not number:
            cur["parts"].append(text)
            continue
        close()
        depth = number.count(".") + 1
        stack[:] = [] if number.startswith("FAQ") else             [x for x in stack if x[0].count(".") + 1 < depth and number.startswith(x[0] + ".")]
        key = number if not used[number] else f"{number}~{used[number]}"
        used[number] += 1
        cur = {"key": key, "label": number if number.startswith("FAQ") else f"{word} {number}", "heading": text if kind == "head" else "",
               "path": [f"{n} {h}" for n, h in stack], "parts": [] if kind == "head" else [text]}
        if kind == "head":
            stack.append((number, text))
    close()
    return sections
