"""The quote check: a quote counts only if it stands word for word in the chunk it is attributed to.

The model that writes the answer is told to copy its quotes. This module does not take its word for it:
every quote is compared with the chunk's text in code, and a quote that is not there is dropped together with
the statement it was meant to support (answer.py).

"Word for word" is tested after a normalisation that only removes what copying legitimately changes:
Unicode forms (NFKC), the kind of quotation mark, apostrophe and dash, non-breaking spaces, soft hyphens and
line breaks. Letters, digits, case, word order and punctuation must match. A quote shorter than
MIN_QUOTE_CHARS proves nothing ("Art. 52a" is in many chunks) and fails.
"""
from __future__ import annotations

import re
import unicodedata

MIN_QUOTE_CHARS = 25
_TYPO = str.maketrans({"‘": "'", "’": "'", "‚": "'", "‛": "'", "“": '"', "”": '"', "„": '"', "«": '"', "»": '"',
                       "‹": "'", "›": "'", "–": "-", "—": "-", "−": "-", "‑": "-", " ": " ", " ": " ",
                       " ": " ", "­": ""})
# text between quotation marks inside a sentence the model wrote
_INLINE = re.compile(r"«\s*([^«»]+?)\s*»|„([^„“”]+?)[“”]|“([^“”]+?)”|\"([^\"]+?)\"")


def norm(text: str) -> str:
    t = unicodedata.normalize("NFKC", text or "").translate(_TYPO)
    return re.sub(r"\s+", " ", t).strip()


def quote_in_text(quote: str, text: str) -> bool:
    """True when the quote (at least MIN_QUOTE_CHARS after normalisation) is a substring of the text."""
    q = norm(quote).strip(" \"'")
    return len(q) >= MIN_QUOTE_CHARS and q in norm(text)


def inline_quotes(sentence: str) -> list[str]:
    """Passages a sentence puts in quotation marks, when long enough to be a quotation and not a term."""
    found = [next(g for g in m.groups() if g is not None) for m in _INLINE.finditer(sentence or "")]
    return [q for q in found if len(norm(q)) >= MIN_QUOTE_CHARS]


def check_claim(claim: dict, chunk_text: str | None) -> tuple[bool, str]:
    """(ok, reason). A claim is {"text": ..., "source": n, "quote": ...}; chunk_text is the text of source n
    (None when the claim names a source that was not given)."""
    if chunk_text is None:
        return False, "names a source that was not given"
    if not quote_in_text(claim.get("quote") or "", chunk_text):
        short = len(norm(claim.get("quote") or "").strip(" \"'")) < MIN_QUOTE_CHARS
        return False, "quote too short to prove anything" if short else "quote is not in the source word for word"
    for q in inline_quotes(claim.get("text") or ""):
        if not quote_in_text(q, chunk_text):
            return False, "a passage quoted inside the statement is not in the source word for word"
    return True, ""
