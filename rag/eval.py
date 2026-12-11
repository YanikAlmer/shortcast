"""Evaluation of the Swiss rules assistant. Questions, pass rule and rubric: rag/evalset/.

    from rag import eval as rag_eval
    rag_eval.run(limit=None)      # -> {"set": str, "cases": int, "metrics": {name: number}, "notes": str}

    python -m rag.eval retrieval [--split dev|dev2|dev3|devall] [--mode hybrid]   # the search alone, no model calls
    python -m rag.eval retrieval --select [--split devall]                        # search and picker (one call each)
    python -m rag.eval run [--split dev] [--limit N]                              # answers and the judge
    python -m rag.eval run --split test                                           # once; refuses to run twice
    python -m rag.eval sheet                                                      # the sheet for a human grader

Splits (PASS_RULE.md): dev, dev2 (round 1's test questions, development questions since their one run), dev3
(short everyday questions), devall (the three together) and test (round 2's held-out questions).

`run()` scores the dev questions by default: the test questions are scored once, and a call from another
harness must not score them again (evals/ reads the stored result files). A full run makes, per question that
passes the relevance check, one answer call, one or two calls of the condition check, and one judge call per
answer given, through `claude -p` on the subscription (llm.py).

Metrics (PASS_RULE.md): hit_at_5, unanswerable_refused, answerable_answered, answers_supported; also mrr,
claims_dropped_by_quote_check, claims_dropped_by_condition_check, claims_rewritten and the calls, seconds and
tokens used. hit_at_5 and mrr are measured on the sources the answer model reads (the picker's up to five); a
question for which the search or the picker hands over nothing counts as a miss.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from rag import answering, embed, llm, picker, retrieval, store

HERE = Path(__file__).resolve().parent / "evalset"
QUESTIONS = HERE / "questions.jsonl"
RESULTS = HERE / "results"
DEV_SPLITS = ("dev", "dev2", "dev3")
SPLITS = DEV_SPLITS + ("test",)
ROUND = "round2"                # results/<ROUND>_<split>.json; round 1's two files are kept beside them
PASS = {"hit_at_5": 0.80, "unanswerable_refused": 0.80, "answerable_answered": 0.70, "answers_supported": 0.90}
WORKERS = 4                     # model calls at a time (the subscription allows a handful)

JUDGE_SCHEMA = {
    "type": "object",
    "properties": {
        "claims": {"type": "array", "items": {
            "type": "object",
            "properties": {"n": {"type": "integer"}, "verdict": {"type": "string", "enum": ["supported", "partly", "unsupported"]},
                           "why": {"type": "string"}},
            "required": ["n", "verdict", "why"], "additionalProperties": False}},
        "therapy_choice": {"type": "boolean"},
        "answers_question": {"type": "boolean"},
    },
    "required": ["claims", "therapy_choice", "answers_question"], "additionalProperties": False,
}


def questions(split: str | None = None) -> list[dict]:
    rows = [json.loads(line) for line in QUESTIONS.read_text(encoding="utf-8").splitlines() if line.strip()]
    if split not in (None, "all", "devall") + SPLITS:
        raise ValueError(f"unknown split {split!r}")
    wanted = SPLITS if split in (None, "all") else DEV_SPLITS if split == "devall" else (split,)
    return [r for r in rows if r["split"] in wanted]


def result_file(split: str) -> Path:
    return RESULTS / f"{ROUND}_{split}.json"


def is_hit(results: list[dict], gold: list[str]) -> int:
    """Rank (1-based) of the first result in a gold place, 0 when none is."""
    for n, r in enumerate(results, start=1):
        if r["ref"] in gold:
            return n
    return 0


def retrieve_all(qs: list[dict], k: int = 5, model: str | None = None, mode: str = "hybrid") -> list[list[dict]]:
    """The search alone: the k best chunks per question, over one connection."""
    with store.connect() as conn:
        return [retrieval.search(q["question"], k, model=model, mode=mode, conn=conn) for q in qs]


def select_all(qs: list[dict], candidates: list[list[dict]], k: int = 5) -> list[list[dict]]:
    """The picker on each question's candidates (one model call each): the sources an answer would get."""
    def one(pair):
        q, cands = pair
        return picker.pick(q["question"], cands, k)[0] if retrieval.above_floor(cands) else []
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        return list(pool.map(one, zip(qs, candidates)))


def retrieval_metrics(qs: list[dict], found: list[list[dict]]) -> dict:
    ranks = [is_hit(f, q["gold"]) for q, f in zip(qs, found) if q["answerable"]]
    n = len(ranks) or 1
    return {"hit_at_5": round(sum(1 for r in ranks if r) / n, 3), "mrr": round(sum(1 / r for r in ranks if r) / n, 3),
            "answerable": len(ranks)}


def judge(question: str, ans: dict, found: list[dict], caller=llm.call) -> dict:
    """The second model's verdict on each claim of one answer, by RUBRIC.md."""
    parts = [f"Question:\n{question}\n"]
    for n, c in enumerate(ans["claims"], start=1):
        src = found[c["source"] - 1]
        parts.append(f"Claim {n}: {c['text']}\nCited excerpt for claim {n} ({src['context']}):\n{src['text']}\n")
    res = caller("\n".join(parts), JUDGE_SCHEMA, (HERE / "RUBRIC.md").read_text(encoding="utf-8"),
                 model=llm.JUDGE_MODEL, purpose="judge")
    out = res["output"]
    verdicts = [c["verdict"] for c in out["claims"]]
    complete = len(verdicts) == len(ans["claims"])
    return {"claims": out["claims"], "therapy_choice": bool(out["therapy_choice"]),
            "answers_question": bool(out["answers_question"]),
            "supported": complete and all(v == "supported" for v in verdicts) and not out["therapy_choice"]}


def run_cases(qs: list[dict], with_judge: bool = True, model: str | None = None) -> list[dict]:
    candidates = retrieve_all(qs, picker.SELECT_FROM, model=model)

    def one(pair):
        q, cands = pair
        a = answering.answer(q["question"], candidates=cands)
        by_id = {c["id"]: c for c in cands}
        handed = a["retrieval"]["gate"] == ""                    # the answer model got sources
        found = [by_id[s["id"]] for s in a["retrieved"]] if handed else []
        j = judge(q["question"], a, found) if with_judge and q["answerable"] and not a["refused"] else None
        sims = [c["similarity"] for c in cands if c.get("similarity") is not None]
        return {"id": q["id"], "lang": q["lang"], "split": q["split"], "answerable": q["answerable"],
                "question": q["question"], "gold": q["gold"], "retrieved": [c["id"] for c in found],
                "search_top5": [c["id"] for c in cands[:5]], "top_similarity": max(sims) if sims else 0,
                "gate": a["retrieval"]["gate"], "rank": is_hit(found, q["gold"]),
                "refused": a["refused"], "reason": a["reason"], "answer": a["answer"], "claims": a["claims"],
                "dropped": a["dropped"], "revised": a["revised"], "sources": a["sources"],
                "calls": [{"purpose": c["purpose"], "seconds": c["seconds"]} for c in a["calls"]], "judge": j}

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        return list(pool.map(one, zip(qs, candidates)))


def metrics(cases: list[dict]) -> dict:
    ans = [c for c in cases if c["answerable"]]
    un = [c for c in cases if not c["answerable"]]
    given = [c for c in ans if not c["refused"]]
    judged = [c for c in given if c["judge"] is not None]
    made = sum(len(c["claims"]) + len(c["dropped"]) for c in cases)
    by_stage = lambda stage: sum(1 for c in cases for d in c["dropped"] if d.get("stage", "quote_check") == stage)
    out = {
        "hit_at_5": round(sum(1 for c in ans if c["rank"]) / len(ans), 3) if ans else None,
        "mrr": round(sum(1 / c["rank"] for c in ans if c["rank"]) / len(ans), 3) if ans else None,
        "unanswerable_refused": round(sum(1 for c in un if c["refused"]) / len(un), 3) if un else None,
        "answerable_answered": round(len(given) / len(ans), 3) if ans else None,
        "answers_supported": round(sum(1 for c in judged if c["judge"]["supported"]) / len(judged), 3) if judged else None,
        "claims_dropped_by_quote_check": round(by_stage("quote_check") / made, 3) if made else 0.0,
        "claims_dropped_by_condition_check": round(by_stage("condition_check") / made, 3) if made else 0.0,
        "claims_rewritten": round(sum(len(c.get("revised") or []) for c in cases) / made, 3) if made else 0.0,
    }
    return out


def passed(m: dict) -> bool:
    return all(m.get(k) is not None and m[k] >= t for k, t in PASS.items())


def run(limit: int | None = None, split: str = "dev", with_judge: bool = True, save: bool = False) -> dict:
    """Score the questions of one split. Returns {"set", "cases", "metrics", "notes"}.

    limit: only the first N questions of the split (for a quick check). The metrics dict holds numbers only;
    a metric that cannot be computed on the cases run (no unanswerable question among them, say) is left out."""
    if split == "test":
        if result_file("test").exists():
            raise RuntimeError(f"the test questions were scored already ({result_file('test').name}); they are scored once")
        if limit or not with_judge or not save:
            raise RuntimeError("the test questions are scored once, in full, with the judge, and the result is saved")
    qs = questions(split)[:limit] if limit else questions(split)
    before = len(llm.LOG)
    t0 = time.time()
    cases = run_cases(qs, with_judge=with_judge)
    used = llm.totals(llm.LOG[before:])
    m = {k: v for k, v in metrics(cases).items() if v is not None}
    m.update(model_calls=used["calls"], model_seconds=used["seconds"], model_tokens=used["tokens_total"],
             wall_seconds=round(time.time() - t0, 1))
    full = limit is None and with_judge
    notes = (f"{sum(1 for q in qs if q['answerable'])} answerable and {sum(1 for q in qs if not q['answerable'])} "
             f"unanswerable questions (de/fr/it) over official Swiss documents; embedding {embed.DEFAULT_MODEL}, "
             f"sources picked by {llm.SELECT_MODEL}, answers by {llm.ANSWER_MODEL}, condition check by "
             f"{llm.REVIEW_MODEL}, claims judged by {llm.JUDGE_MODEL} against rag/evalset/RUBRIC.md. "
             + (f"Pass rule (rag/evalset/PASS_RULE.md): {'passed' if passed(m) else 'not passed'}. " if full else
                "Partial run: the pass rule applies to a full run only. ")
             + ("Questions written by the coordinating thread, labelled by the builder, scored once."
                if split == "test" else "Questions were written by the builder of the system after reading the corpus."))
    out = {"set": f"ch-rag-{split}", "cases": len(cases), "metrics": m, "notes": notes}
    if save:
        RESULTS.mkdir(exist_ok=True)
        detail = {**out, "run_on": time.strftime("%Y-%m-%d"), "passed": passed(m) if full else None, "pass_rule": PASS,
                  "usage": used, "cases_detail": cases}
        result_file(split).write_text(json.dumps(detail, ensure_ascii=False, indent=1) + "\n", encoding="utf-8",
                                               newline="\n")
    return out


# ---------------------------------------------------------------- the sheet for a human grader

def sheet(n: int = 15) -> str:
    """Markdown: n answers from the saved runs (test first, then dev) with the cited excerpts and empty grades."""
    cases = []
    for split in ("test", "dev2", "dev"):
        p = result_file(split)
        if p.exists():
            cases += [c for c in json.loads(p.read_text(encoding="utf-8"))["cases_detail"]
                      if c["answerable"] and not c["refused"]]
    cases = cases[:n]
    from rag.build import read_chunks
    text = {c.id: c for c in read_chunks()}
    out = ["# Human grading sheet: Swiss rules assistant", "",
           f"{len(cases)} answers, test questions first. For each claim, read the quoted source and tick one box. "
           "Then grade the answer as a whole. A pharmacist's judgement is what is asked for: is this what the "
           "source says, and would you act on it?", "",
           "Grades per claim: **S** supported by the source, **P** partly (something that matters is added, dropped "
           "or changed), **U** unsupported.", ""]
    for i, c in enumerate(cases, start=1):
        out += [f"## {i}. {c['question']}", "", f"`{c['id']}`, {c['split']} set, language {c['lang']}", ""]
        for k, cl in enumerate(c["claims"], start=1):
            src = next(s for s in c["sources"] if s["n"] == cl["source"])
            place = " ".join(x for x in (src["label"], src["heading"]) if x)
            out += [f"**Claim {k}.** {cl['text']}", "",
                    f"> «{cl['quote']}»", ">",
                    f"> {src['title']}{' > ' + place if place else ''} ({src['publisher']}"
                    f"{', ' + src['doc_date'] if src['doc_date'] else ''}) <{src['url']}>", "",
                    "Grade: [ ] S  [ ] P  [ ] U    Note:", ""]
        out += ["Whole answer: answers the question? [ ] yes [ ] in part [ ] no    "
                "Anything missing a pharmacist would need? ____", ""]
    return "\n".join(out)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("command", choices=["retrieval", "run", "sheet"])
    ap.add_argument("--split", default="dev", choices=list(SPLITS) + ["devall"])
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--model", default=None, help="embedding model key (retrieval only)")
    ap.add_argument("--mode", default="hybrid", choices=["hybrid", "vector", "keyword"])
    ap.add_argument("--select", action="store_true", help="retrieval: run the picker too (one model call per question)")
    ap.add_argument("--no-judge", action="store_true")
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if args.command == "retrieval":
        if args.split == "test":
            raise SystemExit("retrieval on the test questions is part of the one test run: use `run --split test`")
        qs = questions(args.split)[:args.limit] if args.limit else questions(args.split)
        if args.select:
            found = select_all(qs, retrieve_all(qs, picker.SELECT_FROM, model=args.model, mode=args.mode))
        else:
            found = retrieve_all(qs, model=args.model, mode=args.mode)
        print(json.dumps({"split": args.split, "model": args.model or embed.DEFAULT_MODEL, "mode": args.mode,
                          "select": args.select, **retrieval_metrics(qs, found)}))
        if args.verbose:
            for q, f in zip(qs, found):
                top = max((r["similarity"] or 0) for r in f) if f else 0     # with --select: of the picks
                print(f"{q['id']} {'A' if q['answerable'] else 'U'} rank={is_hit(f, q['gold'])} top_sim={top:.3f} "
                      f"{q['question'][:70]}\n      got {[r['ref'] for r in f]}")
    elif args.command == "run":
        out = run(args.limit, args.split, with_judge=not args.no_judge, save=args.limit is None and not args.no_judge)
        print(json.dumps(out, ensure_ascii=False, indent=1))
    else:
        p = HERE / "human_sheet.md"
        p.write_text(sheet() + "\n", encoding="utf-8", newline="\n")
        print("written", p)


if __name__ == "__main__":
    main()
