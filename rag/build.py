"""Build the index from the raw copies: clean -> chunk -> embed -> Postgres.

    python -m rag.build chunks                 # raw copies -> data/ch/rag/chunks.jsonl (no network, no database)
    python -m rag.build embed [--model NAME]   # chunks -> data/ch/rag/emb_<model>.npy (model runs locally)
    python -m rag.build load  [--model NAME]   # chunks + embeddings -> the ch_rag_* tables (RAG_DATABASE_URL)
    python -m rag.build all

`chunks` and `embed` write local files only. `load` replaces the rows of the ch_rag_* tables in one transaction;
it never touches another table.
"""
from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

from rag import clean, corpus
from rag.chunk import MAX_CHARS, OVERLAP_CHARS, Chunk, chunk_document
from rag.paths import data_dir


def sections_of(row: dict) -> list[dict]:
    p = corpus.raw_path(row)
    if row["kind"] == "fedlex_html":
        return clean.fedlex_sections(p.read_text(encoding="utf-8"), row["lang"])
    if row["kind"] == "page_html":
        return clean.page_sections(p.read_text(encoding="utf-8"), row["lang"])
    return clean.pdf_sections(clean.pdf_page_texts(p, clean.pages_spec(row.get("note"))), row["lang"])


def build_chunks(rows: list[dict] | None = None, max_chars: int = MAX_CHARS,
                 overlap_chars: int = OVERLAP_CHARS) -> list[Chunk]:
    out: list[Chunk] = []
    for row in rows or corpus.read_manifest():
        out.extend(chunk_document(row, sections_of(row), max_chars, overlap_chars))
    ids = Counter(c.id for c in out)
    dup = [i for i, n in ids.items() if n > 1]
    if dup:
        raise ValueError(f"chunk ids not unique: {dup[:5]}")
    return out


def chunks_path() -> Path:
    return data_dir() / "chunks.jsonl"


def write_chunks(chunks: list[Chunk], path: Path | None = None) -> Path:
    path = path or chunks_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as f:
        for c in chunks:
            f.write(json.dumps(c.to_dict(), ensure_ascii=False) + "\n")
    return path


def read_chunks(path: Path | None = None) -> list[Chunk]:
    path = path or chunks_path()
    return [Chunk(**json.loads(line)) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def summary(chunks: list[Chunk]) -> str:
    by_lang = Counter(c.lang for c in chunks)
    docs = {c.doc_id for c in chunks}
    sizes = sorted(len(c.text) for c in chunks)
    lines = [f"{len(chunks)} chunks from {len(docs)} documents ({len({c.family for c in chunks})} families); "
             + ", ".join(f"{l} {n}" for l, n in sorted(by_lang.items())),
             f"chunk text length: median {sizes[len(sizes) // 2]}, 90% {sizes[int(len(sizes) * 0.9)]}, max {sizes[-1]}"]
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("command", choices=["chunks", "embed", "load", "all"])
    ap.add_argument("--model", default=None, help="embedding model key (rag/embed.py); default: the chosen one")
    args = ap.parse_args()
    if args.command in ("chunks", "all"):
        chunks = build_chunks()
        print(summary(chunks))
        print("written", write_chunks(chunks))
    if args.command in ("embed", "all"):
        from rag import embed
        chunks = read_chunks()
        p = embed.embed_corpus(chunks, args.model or embed.DEFAULT_MODEL)
        print("written", p)
    if args.command in ("load", "all"):
        from rag import embed, store
        chunks = read_chunks()
        model = args.model or embed.DEFAULT_MODEL
        n = store.load(chunks, embed.load_corpus(chunks, model), model)
        print(f"loaded {n} chunks into {store.describe_target()}")


if __name__ == "__main__":
    main()
