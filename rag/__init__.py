"""Swiss rules assistant: retrieval over official Swiss documents on what a pharmacist may do during a
medicine shortage. See rag/README.md.

    import rag
    rag.search(question, k=5)   # -> list of chunks with metadata and scores
    rag.answer(question)        # -> answer text, sources, checked quotes, or a refusal

    python -m rag.ask "..."

The two functions are imported on first use, so `import rag` stays cheap (no model, no database).
"""
from __future__ import annotations

__all__ = ["search", "answer"]


def search(question: str, k: int = 5, **options) -> list[dict]:
    """The k best chunks for the question, each with its text, metadata and scores (rag/retrieval.py)."""
    from rag.retrieval import search as _search
    return _search(question, k, **options)


def answer(question: str, k: int = 5, **options) -> dict:
    """Answer text with [Source n] markers, the sources, the checked quotes, or a refusal (rag/answering.py)."""
    from rag.answering import answer as _answer
    return _answer(question, k, **options)
