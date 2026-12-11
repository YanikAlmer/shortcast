"""Embeddings: one multilingual model for chunks and questions, run locally with sentence-transformers.

The corpus is German, French and Italian and a question may come in any of the three, so the model has to put
all of them into one space. Two candidates were compared on the dev questions (README, "Embedding model"):

  bge-m3      BAAI/bge-m3, 1024 dimensions, 568M parameters, MIT licence
  me5-small   intfloat/multilingual-e5-small, 384 dimensions, 118M parameters, MIT licence
              (expects "query: " and "passage: " in front of the text)

Vectors are L2-normalised, so the inner product is the cosine similarity. Corpus vectors are cached in
data/ch/rag/emb_<model>.npy next to a list of the chunk ids and text hashes they belong to; a vector is
reused only for a chunk whose id and text are unchanged.

CPU by default (the GPU of the development machine is shared); RAG_DEVICE=cuda overrides.
"""
from __future__ import annotations

import hashlib
import json
import os
import threading
from pathlib import Path

import numpy as np

from rag.paths import data_dir

MODELS = {
    "bge-m3": {"hf": "BAAI/bge-m3", "dim": 1024, "query_prefix": "", "passage_prefix": ""},
    "me5-small": {"hf": "intfloat/multilingual-e5-small", "dim": 384, "query_prefix": "query: ",
                  "passage_prefix": "passage: "},
}
DEFAULT_MODEL = os.environ.get("RAG_EMBED_MODEL", "me5-small")   # chosen on the dev questions
MAX_TOKENS = 512            # both models were compared at the same cut; chunks are shorter than this
_lock = threading.Lock()
_loaded: dict[str, object] = {}


def model(key: str = DEFAULT_MODEL):
    """The sentence-transformers model, loaded once per process."""
    with _lock:
        if key not in _loaded:
            from sentence_transformers import SentenceTransformer
            m = SentenceTransformer(MODELS[key]["hf"], device=os.environ.get("RAG_DEVICE", "cpu"))
            m.max_seq_length = MAX_TOKENS
            _loaded[key] = m
        return _loaded[key]


def embed_passages(texts: list[str], key: str = DEFAULT_MODEL, batch_size: int = 16, progress: bool = False) -> np.ndarray:
    prefix = MODELS[key]["passage_prefix"]
    v = model(key).encode([prefix + t for t in texts], batch_size=batch_size, normalize_embeddings=True,
                          show_progress_bar=progress, convert_to_numpy=True)
    return v.astype(np.float32)


def embed_query(text: str, key: str = DEFAULT_MODEL) -> np.ndarray:
    v = model(key).encode([MODELS[key]["query_prefix"] + text], normalize_embeddings=True, convert_to_numpy=True)
    return v[0].astype(np.float32)


# ---------------------------------------------------------------- the corpus cache

def _paths(key: str, tag: str = "") -> tuple[Path, Path]:
    stem = data_dir() / f"emb_{key}{tag}"
    return stem.with_suffix(".npy"), stem.with_suffix(".json")


def fingerprint(chunks) -> list[list[str]]:
    return [[c.id, hashlib.sha256(c.indexed_text.encode("utf-8")).hexdigest()[:16]] for c in chunks]


def load_corpus(chunks, key: str = DEFAULT_MODEL, tag: str = "") -> np.ndarray:
    """The cached vectors for exactly these chunks; raises if the cache is missing or stale."""
    npy, meta = _paths(key, tag)
    if not npy.exists() or not meta.exists():
        raise FileNotFoundError(f"no embeddings for {key}: run `python -m rag.build embed --model {key}`")
    if json.loads(meta.read_text(encoding="utf-8")) != fingerprint(chunks):
        raise ValueError(f"embeddings for {key} do not match the chunks: run `python -m rag.build embed --model {key}`")
    return np.load(npy)


def embed_corpus(chunks, key: str = DEFAULT_MODEL, tag: str = "", progress: bool = True) -> Path:
    """Embed every chunk (context line and text) and cache the result. A matching cache is left alone; from a
    stale one the vectors of unchanged chunks (same id, same text) are kept and only the rest is embedded."""
    npy, meta = _paths(key, tag)
    want = fingerprint(chunks)
    have: dict[tuple[str, str], np.ndarray] = {}
    if npy.exists() and meta.exists():
        old = json.loads(meta.read_text(encoding="utf-8"))
        if old == want:
            return npy
        vectors = np.load(npy)
        if len(vectors) == len(old):
            have = {tuple(f): vectors[i] for i, f in enumerate(old)}
    todo = [i for i, f in enumerate(want) if tuple(f) not in have]
    new = embed_passages([chunks[i].indexed_text for i in todo], key, progress=progress) if todo else []
    fresh = dict(zip(todo, new))
    v = np.stack([fresh[i] if i in fresh else have[tuple(f)] for i, f in enumerate(want)]).astype(np.float32)
    npy.parent.mkdir(parents=True, exist_ok=True)
    np.save(npy, v)
    meta.write_text(json.dumps(want), encoding="utf-8")
    return npy
