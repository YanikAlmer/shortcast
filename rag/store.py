"""Postgres side of the rules assistant: load the chunks, and the two rankings hybrid search merges.

Tables: ch_rag_document and ch_rag_chunk (supabase/migrations/0021_ch_rag.sql). Connection: RAG_DATABASE_URL
if set (a local Postgres with pgvector for development), else DATABASE_URL from the environment or the main
checkout's .env (the Supabase project the app reads).

Two rankings, each over the documents chosen for the question's language (retrieval.py picks them):
  vector_ranking    cosine similarity of the question's embedding to each chunk's (pgvector, `<=>`)
  keyword_ranking   Postgres full-text search. Each chunk is indexed with its own language's dictionary
                    (german, french, italian), and the question is turned into an OR of its word stems with
                    the same dictionary. OR, not AND: a pharmacist's sentence never matches every word of an
                    article, and ts_rank_cd puts the chunks that match more of them first.
"""
from __future__ import annotations

import re
import urllib.parse
from contextlib import contextmanager

import numpy as np

from rag.paths import ROOT, setting

TS_CONFIG = {"de": "german", "fr": "french", "it": "italian"}


def database_url() -> str:
    url = setting("RAG_DATABASE_URL") or setting("DATABASE_URL")
    if not url:
        raise RuntimeError("neither RAG_DATABASE_URL nor DATABASE_URL is set (environment or the main checkout's .env)")
    return url


def describe_target() -> str:
    """Host and database of the connection, without credentials."""
    u = urllib.parse.urlparse(database_url())
    return f"{u.hostname}:{u.port or 5432}{u.path}" + (f" (schema {schema()})" if schema() else "")


def schema() -> str:
    """RAG_SCHEMA: a scratch schema for development (the tables are looked up there first). Empty: public."""
    s = setting("RAG_SCHEMA") or ""
    if s and not re.fullmatch(r"[a-z_][a-z0-9_]*", s):
        raise ValueError("RAG_SCHEMA must be a plain lower-case identifier")
    return s


@contextmanager
def connect():
    import psycopg
    with psycopg.connect(database_url(), connect_timeout=15) as conn:
        if schema():
            conn.execute(f"set search_path to {schema()}, public, extensions")
            conn.commit()
        yield conn


def init_scratch(dim: int) -> str:
    """Development only: create the ch_rag_* tables in the scratch schema RAG_SCHEMA by running migration 0021
    there, with the embedding column set to `dim` dimensions. Refuses to run without RAG_SCHEMA, so it can
    never create or change anything in `public`."""
    if not schema():
        raise RuntimeError("init_scratch needs RAG_SCHEMA (the live tables are created by the migration itself)")
    sql = (ROOT / "supabase" / "migrations" / "0021_ch_rag.sql").read_text(encoding="utf-8")
    sql = re.sub(r"vector\(\d+\)", f"vector({int(dim)})", sql)
    with connect() as conn:
        conn.execute(f"create schema if not exists {schema()}")
        conn.execute(sql)
        conn.commit()
    return schema()


def vec_literal(v) -> str:
    return "[" + ",".join(f"{float(x):.7g}" for x in v) + "]"


def load(chunks, vectors: np.ndarray, model_key: str, documents: list[dict] | None = None) -> int:
    """Replace the content of ch_rag_document and ch_rag_chunk with these chunks, in one transaction."""
    from psycopg.types.json import Jsonb

    from rag import corpus
    from rag.embed import MODELS
    if len(chunks) != len(vectors):
        raise ValueError("one vector per chunk is required")
    docs = {r["id"]: r for r in (documents or corpus.read_manifest())}
    used = sorted({c.doc_id for c in chunks})
    with connect() as conn, conn.cursor() as cur:
        cur.execute("delete from ch_rag_chunk")
        cur.execute("delete from ch_rag_document")
        cur.executemany(
            "insert into ch_rag_document (id, family, lang, kind, title, publisher, url, doc_date, fetched, sha256, terms)"
            " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            [(d["id"], d["family"], d["lang"], d["kind"], d["title"], d["publisher"], d["url"], d["doc_date"] or None,
              d["fetched"], d["sha256"], d["terms"]) for d in (docs[i] for i in used)])
        cur.executemany(
            "insert into ch_rag_chunk (id, doc_id, ref, lang, section_key, part, label, heading, path, context, text,"
            " tsv, embedding, embedding_model) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,"
            " setweight(to_tsvector(%s::regconfig, %s), 'A') || setweight(to_tsvector(%s::regconfig, %s), 'B'),"
            " %s::vector, %s)",
            [(c.id, c.doc_id, c.ref, c.lang, c.section_key, c.part, c.label, c.heading, Jsonb(c.path), c.context, c.text,
              TS_CONFIG[c.lang], c.context, TS_CONFIG[c.lang], c.text, vec_literal(v), MODELS[model_key]["hf"])
             for c, v in zip(chunks, vectors)])
        conn.commit()
    return len(chunks)


def documents(conn) -> list[dict]:
    rows = conn.execute("select id, family, lang, kind, title, publisher, url, doc_date, fetched from ch_rag_document").fetchall()
    cols = ["id", "family", "lang", "kind", "title", "publisher", "url", "doc_date", "fetched"]
    return [dict(zip(cols, r)) for r in rows]


def vector_ranking(conn, qvec, doc_ids: list[str], n: int) -> list[tuple[str, float]]:
    """[(chunk id, cosine similarity)], best first."""
    with conn.transaction():
        # the filter leaves about a third of the rows: scan the index further instead of returning fewer than n
        conn.execute("set local hnsw.iterative_scan = 'strict_order'")
        rows = conn.execute(
            "select id, 1 - (embedding <=> %s::vector) from ch_rag_chunk where doc_id = any(%s)"
            " order by embedding <=> %s::vector limit %s", (vec_literal(qvec), doc_ids, vec_literal(qvec), n)).fetchall()
    return [(r[0], float(r[1])) for r in rows]


KEYWORD_SQL = """
with q as (
  select l.lang, (select to_tsquery('simple', string_agg(quote_literal(lexeme), ' | '))
                    from unnest(to_tsvector(l.cfg::regconfig, %(question)s))) as tsq
    from (values ('de', 'german'), ('fr', 'french'), ('it', 'italian')) as l(lang, cfg)
)
select c.id, ts_rank_cd('{0.1, 0.2, 0.4, 1.0}', c.tsv, q.tsq, 1) as score
  from ch_rag_chunk c join q on q.lang = c.lang
 where c.doc_id = any(%(docs)s) and q.tsq is not null and c.tsv @@ q.tsq
 order by score desc, c.id
 limit %(n)s
"""


def keyword_ranking(conn, question: str, doc_ids: list[str], n: int) -> list[tuple[str, float]]:
    """[(chunk id, ts_rank_cd score)], best first; empty when no word of the question is in the index."""
    rows = conn.execute(KEYWORD_SQL, {"question": question, "docs": doc_ids, "n": n}).fetchall()
    return [(r[0], float(r[1])) for r in rows]


def fetch_chunks(conn, ids: list[str]) -> dict[str, dict]:
    rows = conn.execute(
        "select c.id, c.ref, c.doc_id, c.lang, c.section_key, c.part, c.label, c.heading, c.path, c.context, c.text,"
        " d.family, d.title, d.publisher, d.url, d.doc_date from ch_rag_chunk c join ch_rag_document d on d.id = c.doc_id"
        " where c.id = any(%s)", (ids,)).fetchall()
    cols = ["id", "ref", "doc_id", "lang", "section_key", "part", "label", "heading", "path", "context", "text",
            "family", "title", "publisher", "url", "doc_date"]
    out = {}
    for r in rows:
        d = dict(zip(cols, r))
        d["doc_date"] = d["doc_date"].isoformat() if d["doc_date"] else ""
        out[d["id"]] = d
    return out
