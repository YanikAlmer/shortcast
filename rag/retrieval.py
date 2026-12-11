"""Hybrid search: an embedding ranking and a full-text ranking, merged with reciprocal rank fusion.

    search("Darf ich Amoxicillin in Teilmengen abgeben?", k=5) -> list of chunks, best first

Steps:
  1. The question's language is guessed from its function words (de, fr or it).
  2. Each document is searched in one language only: the question's when that edition is in the corpus, else
     German, French, Italian in that order. So an article never fills the list three times, and the pharmacist
     reads the source in their own language where the Confederation publishes one.
  3. Postgres returns two rankings of the chunks (store.py): cosine similarity of the embeddings, and
     full-text rank.
  4. Reciprocal rank fusion: a chunk scores the sum of 1 / (RRF_K + its rank) over the rankings it is in.
     Ranks, not scores, because a cosine and a ts_rank are not on one scale.

Each result carries `score` (the fused score), `similarity` (cosine to the question, None when the chunk came
from the full-text ranking only), `vector_rank` and `keyword_rank`.

Two similarity checks, neither of which is a relevance check:
  relevant()      the best similarity among the results reaches MIN_SIMILARITY (0.85, round 1's threshold).
                  Unchanged, because the resolver's search_guidance tool calls it and was scored with it.
  above_floor()   the same against ANSWER_FLOOR (0.80). rag.answer uses it before the picker: it stops input
                  that has nothing to do with the corpus ("hallo", the weather) before any model call.
With this embedding model a similarity cannot tell a dose question from a reimbursement question:
unanswerable dev questions score 0.83 to 0.88 and answerable ones 0.80 to 0.91. For answers the relevance
check is the picker (picker.py), and after it the answer model's own "the sources do not answer this".
"""
from __future__ import annotations

import re

from rag import embed, store

RRF_K = 60                  # the constant of the original RRF paper (Cormack et al. 2009)
CANDIDATES = 40             # chunks taken from each ranking before the fusion
# The lowest best-similarity of an answerable dev question, rounded down (PASS_RULE.md; README, "The threshold").
# Round 1 set 0.85 from 20 long dev questions. It stays the default of relevant() for callers outside
# rag.answer (the resolver). With round 2's short questions the same rule gives 0.80 (lowest: 0.804, "Manca il
# generico: quanto paga il paziente?"); that is the floor rag.answer applies before the picker.
MIN_SIMILARITY = {"me5-small": 0.85, "bge-m3": 0.58}
ANSWER_FLOOR = {"me5-small": 0.80, "bge-m3": 0.58}
LANGS = ("de", "fr", "it")

_WORDS = {
    "de": set("der die das und ich ist nicht ein eine einen einem darf kann muss wenn für mit bei wie was wer auf "
              "von zu im den dem des oder auch werden wird sind nur noch welche welcher welches gibt ob dass "
              "abgeben wann wo warum darf's".split()),
    "fr": set("le la les des du de un une et est je ne pas que qui pour avec dans sur au aux en puis-je peut on "
              "quand comment quel quelle quels quelles ou si ce cette ces dois doit être sont il elle y "
              "où pourquoi a-t-il est-ce qu'un d'un l'".split()),
    "it": set("il lo la i gli le un una e è non che chi per con nel nella sul di del della dei delle posso può "
              "quando come quale quali o se questo questa devo deve essere sono si da al alla in cosa "
              "dove perché c'è".split()),
}


def detect_language(text: str) -> str:
    """'de', 'fr' or 'it' by counting function words; German when nothing decides."""
    words = re.findall(r"[a-zàâäçéèêëìîïòôöùûüß'\-]+", text.lower())
    counts = {l: 0 for l in LANGS}
    for w in words:
        for l in LANGS:
            if w in _WORDS[l] or (l != "de" and re.match(r"^(l|d|qu|j|n|s|c|dell|all|nell|un)'", w)):
                counts[l] += 1
    if re.search(r"[äöüß]", text.lower()):
        counts["de"] += 2
    best = max(LANGS, key=lambda l: counts[l])
    return best if counts[best] > 0 else "de"


def pick_documents(documents: list[dict], lang: str) -> list[str]:
    """One document id per family: the edition in `lang` if there is one, else the first of de, fr, it."""
    by_family: dict[str, dict[str, str]] = {}
    for d in documents:
        by_family.setdefault(d["family"], {})[d["lang"]] = d["id"]
    order = [lang] + [l for l in LANGS if l != lang]
    return sorted(next(editions[l] for l in order if l in editions) for editions in by_family.values())


def rrf(rankings: list[list[str]], k: int = RRF_K) -> list[tuple[str, float]]:
    """Reciprocal rank fusion. rankings: lists of ids, best first. Returns [(id, score)], best first; ties keep
    the order in which the ids first appear."""
    scores: dict[str, float] = {}
    for ranking in rankings:
        seen = set()
        for rank, item in enumerate(ranking, start=1):
            if item in seen:                # an id counts once per ranking, at its best rank
                continue
            seen.add(item)
            scores[item] = scores.get(item, 0.0) + 1.0 / (k + rank)
    return sorted(scores.items(), key=lambda kv: -kv[1])


def search(question: str, k: int = 5, *, lang: str | None = None, model: str | None = None,
           mode: str = "hybrid", candidates: int = CANDIDATES, conn=None) -> list[dict]:
    """The k best chunks for the question, each a dict with the chunk's text and metadata (id, ref, doc_id,
    family, lang, label, heading, path, context, text, title, publisher, url, doc_date) and its scores.

    mode: 'hybrid' (default), 'vector' or 'keyword' (the single rankings, for the comparison in the README)."""
    question = (question or "").strip()
    if not question or k <= 0:
        return []
    model = model or embed.DEFAULT_MODEL
    lang = lang or detect_language(question)
    if conn is None:
        with store.connect() as c:
            return search(question, k, lang=lang, model=model, mode=mode, candidates=candidates, conn=c)
    docs = pick_documents(store.documents(conn), lang)
    vec = store.vector_ranking(conn, embed.embed_query(question, model), docs, candidates) if mode != "keyword" else []
    kw = store.keyword_ranking(conn, question, docs, candidates) if mode != "vector" else []
    fused = rrf([[i for i, _ in vec], [i for i, _ in kw]])[:k]
    sim = dict(vec)
    vrank = {i: n for n, (i, _) in enumerate(vec, start=1)}
    krank = {i: n for n, (i, _) in enumerate(kw, start=1)}
    chunks = store.fetch_chunks(conn, [i for i, _ in fused])
    out = []
    for i, score in fused:
        c = chunks[i]
        c.update(score=round(score, 5), similarity=round(sim[i], 4) if i in sim else None,
                 vector_rank=vrank.get(i), keyword_rank=krank.get(i), question_lang=lang)
        out.append(c)
    return out


def relevant(results: list[dict], model: str | None = None, min_similarity: float | None = None) -> bool:
    """True when the best cosine similarity among the results reaches the threshold."""
    t = MIN_SIMILARITY[model or embed.DEFAULT_MODEL] if min_similarity is None else min_similarity
    sims = [r["similarity"] for r in results if r.get("similarity") is not None]
    return bool(sims) and max(sims) >= t


def above_floor(results: list[dict], model: str | None = None) -> bool:
    """True when the best cosine similarity among the results reaches the floor rag.answer applies."""
    return relevant(results, model, min_similarity=ANSWER_FLOOR[model or embed.DEFAULT_MODEL])
