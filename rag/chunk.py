"""Chunks: sections cut to a size a retriever can rank and a model can quote from.

One section (an article, a numbered section of a circular, a block under a web-page heading) is one chunk
when it fits `max_chars`. A longer section is cut at paragraph boundaries, and each further part starts with the
last paragraphs of the part before it (at most `overlap_chars`), so a rule that spans a cut is whole in one of
them. A single paragraph longer than `max_chars` is cut at sentence ends.

Every chunk carries its metadata: document id, family, language, title, publisher, URL, document date, the
section key and label ("Art. 52a"), the heading and the headings above it. `context` is the line a reader
needs to place the text ("KVG, SR 832.10 > 4. Kapitel ... > Art. 52a Substitutionsrecht"); it is embedded and
indexed together with the text, because questions name the law and the article ("Art. 52a KVG").
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field

MAX_CHARS = 1600
OVERLAP_CHARS = 300
_SENTENCE_END = re.compile(r"(?<=[.!?;:])\s+(?=[A-ZÄÖÜÉÈÀ0-9«\"(])")


@dataclass
class Chunk:
    id: str                 # "<doc id>:<section key>#<part>", e.g. "kvg.de:art_52_a#0"
    ref: str                # the same place in every language: "<family>:<section key>"
    doc_id: str
    family: str
    lang: str
    section_key: str
    part: int
    label: str
    heading: str
    path: list[str] = field(default_factory=list)
    context: str = ""
    text: str = ""
    title: str = ""
    publisher: str = ""
    url: str = ""
    doc_date: str = ""

    def to_dict(self) -> dict:
        return asdict(self)

    @property
    def indexed_text(self) -> str:
        """What is embedded and indexed: the context line, then the text."""
        return f"{self.context}\n{self.text}" if self.context else self.text


def split_long(paragraph: str, max_chars: int) -> list[str]:
    """A paragraph longer than max_chars, cut at sentence ends (or hard, if a sentence is longer still)."""
    if len(paragraph) <= max_chars:
        return [paragraph]
    out, cur = [], ""
    for s in _SENTENCE_END.split(paragraph):
        while len(s) > max_chars:
            if cur:
                out.append(cur)
                cur = ""
            cut = s.rfind(" ", 0, max_chars)
            cut = cut if cut > max_chars // 2 else max_chars
            out.append(s[:cut].strip())
            s = s[cut:].strip()
        if cur and len(cur) + 1 + len(s) > max_chars:
            out.append(cur)
            cur = s
        else:
            cur = f"{cur} {s}".strip()
    if cur:
        out.append(cur)
    return out


def split_text(text: str, max_chars: int = MAX_CHARS, overlap_chars: int = OVERLAP_CHARS) -> list[str]:
    """Parts of at most max_chars, cut at paragraph boundaries, each later part repeating the tail of the one
    before (whole paragraphs, at most overlap_chars)."""
    if len(text) <= max_chars:
        return [text] if text.strip() else []
    paragraphs = [q for p in text.split("\n") if p.strip() for q in split_long(p.strip(), max_chars)]
    parts: list[list[str]] = []
    cur: list[str] = []
    size = 0
    carried = 0                                  # how many leading paragraphs of `cur` are overlap
    for p in paragraphs:
        if cur and size + 1 + len(p) > max_chars and len(cur) > carried:
            parts.append(cur)
            tail: list[str] = []
            t = 0
            for q in reversed(cur):
                if t + len(q) > overlap_chars or len(q) + len(p) + 1 > max_chars:
                    break
                tail.insert(0, q)
                t += len(q) + 1
            cur, size, carried = list(tail), sum(len(q) + 1 for q in tail), len(tail)
        if cur and size + 1 + len(p) > max_chars:          # the overlap alone leaves no room: drop it
            cur, size, carried = [], 0, 0
        cur.append(p)
        size += len(p) + 1
    if len(cur) > carried:
        parts.append(cur)
    return ["\n".join(p) for p in parts]


def context_line(doc: dict, section: dict) -> str:
    place = " ".join(x for x in (section.get("label") or "", section.get("heading") or "") if x)
    return " > ".join(x for x in [doc.get("title") or "", *(section.get("path") or []), place] if x)


def chunk_document(doc: dict, sections: list[dict], max_chars: int = MAX_CHARS,
                   overlap_chars: int = OVERLAP_CHARS) -> list[Chunk]:
    """doc: a manifest row (id, family, lang, title, publisher, url, doc_date, note)."""
    out: list[Chunk] = []
    eli = re.search(r"eli=(\S+?);", doc.get("note") or "")
    for s in sections:
        ctx = context_line(doc, s)
        url = doc.get("url") or ""
        if eli:                                  # Fedlex: link to the article on the reading page, not to the file
            url = f"https://www.fedlex.admin.ch/{eli.group(1)}/{doc['lang']}#{s['key'].split('~')[0]}"
        for i, part in enumerate(split_text(s["text"], max_chars, overlap_chars)):
            out.append(Chunk(id=f"{doc['id']}:{s['key']}#{i}", ref=f"{doc['family']}:{s['key']}", doc_id=doc["id"],
                             family=doc["family"], lang=doc["lang"], section_key=s["key"], part=i,
                             label=s.get("label") or "", heading=s.get("heading") or "", path=list(s.get("path") or []),
                             context=ctx, text=part, title=doc.get("title") or "", publisher=doc.get("publisher") or "",
                             url=url, doc_date=doc.get("doc_date") or ""))
    return out
