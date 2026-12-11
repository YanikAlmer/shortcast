"""Ask the Swiss rules assistant from the command line.

    python -m rag.ask "Darf ich Amoxicillin in Teilmengen abgeben?"
    python -m rag.ask --search "remise partielle facturation"     # the retrieved chunks only, no model call
    python -m rag.ask --json "..."                                # the full result as JSON
"""
from __future__ import annotations

import argparse
import json
import sys

from rag import answering as answer_mod
from rag import retrieval as search_mod


def show_search(results: list[dict]) -> str:
    lines = []
    for n, r in enumerate(results, start=1):
        sim = "-" if r["similarity"] is None else f"{r['similarity']:.3f}"
        lines.append(f"{n}. {r['context']}\n   {r['id']}  score {r['score']:.4f}  similarity {sim}  "
                     f"vector #{r['vector_rank'] or '-'}  keyword #{r['keyword_rank'] or '-'}\n   {r['url']}")
    return "\n".join(lines) or "(nothing found)"


def show_answer(a: dict) -> str:
    lines = [a["answer"], ""]
    if a["refused"]:
        lines.append(f"(refused: {a['reason']})")
        return "\n".join(lines)
    lines.append("Quotes, each found word for word in its source:")
    lines += [f"  [Source {q['source']}] «{q['text']}»" for q in a["quotes"]]
    lines += ["", "Sources:"]
    for s in a["sources"]:
        place = " ".join(x for x in (s["label"], s["heading"]) if x)
        date = f", {s['doc_date']}" if s["doc_date"] else ""
        lines.append(f"  [Source {s['n']}] {s['title']}{' > ' + place if place else ''} ({s['publisher']}{date})\n"
                     f"             {s['url']}")
    if a["dropped"]:
        by = lambda stage: sum(1 for d in a["dropped"] if d.get("stage") == stage)   # noqa: E731
        lines += ["", f"Dropped: {by('quote_check')} statement(s) by the quote check, "
                      f"{by('condition_check')} by the condition check."]
    if a.get("revised"):
        lines += ["", f"Rewritten by the condition check to carry a condition of the source: {len(a['revised'])} statement(s)."]
    lines += ["", a["note"]]
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("question")
    ap.add_argument("-k", type=int, default=5, help="number of sources (default 5)")
    ap.add_argument("--search", action="store_true", help="show the retrieved chunks and stop")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if args.search:
        results = search_mod.search(args.question, args.k)
        print(json.dumps(results, ensure_ascii=False, indent=2) if args.json else show_search(results))
        return
    a = answer_mod.answer(args.question, args.k)
    print(json.dumps(a, ensure_ascii=False, indent=2) if args.json else show_answer(a))


if __name__ == "__main__":
    main()
