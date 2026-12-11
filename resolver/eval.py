"""Evaluation of the shortage resolver: the agent and the fixed workflow on the same cases.

    python -m resolver.eval run --split dev [--limit N] [--runs 8] [--mode both|agent|workflow]
    python -m resolver.eval run --split test          # scored once; refuses when results/test.json exists
    python -m resolver.eval report [--split test]     # the tables, from the stored result
    python -m resolver.eval run --split dev --name dev-arc74      # a later dev run, kept next to the first
    python -m resolver.eval run --split test --name test-regression-arc74   # cases already seen: a check, not a score
    from resolver import eval as resolver_eval; resolver_eval.run(limit=None)   # for evals/runner.py

Cases, labels, what "matches" means and the pass rule: resolver/evalset/ (PASS_RULE.md). Each case runs RUNS
times per mode on BWL's snapshot of the case's `as_of` date. Every run is logged whole (turns, tool calls with
inputs and results, tokens, seconds) in <main checkout>/data/evals/resolver/<split>-<tag>/runs.jsonl, outside
git because the log holds passages of the corpus. The scored summary goes to resolver/evalset/results/<split>.json.

A run the subscription's rate limit stopped is not counted: the eval stops, and the same command picks up
where it stopped (finished runs in runs.jsonl are not repeated).

`run()` without a limit reads the stored test result and scores nothing again (the test cases are scored
once). With a limit it is a smoke test: the first N dev cases, one run per mode.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import subprocess
import sys
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from resolver import agent, score, workflow
from resolver import data as D

HERE = Path(__file__).resolve().parent / "evalset"
CASES = HERE / "cases.jsonl"
RESULTS = HERE / "results"
RUNS = 8
WORKERS = 4                                  # agent runs at a time (the subscription allows a handful)
PASS = {"plan_match": 0.85, "steps_without_source": 0, "failed_runs_share": 0.05}
MARGIN = 0.10                                # agent against workflow (PASS_RULE.md)


def cases(split: str | None = None) -> list[dict]:
    rows = [json.loads(line) for line in CASES.read_text(encoding="utf-8").splitlines() if line.strip()]
    return [r for r in rows if split in (None, "all") or r["split"] == split]


def commit() -> str:
    try:
        root = Path(__file__).resolve().parent.parent
        sha = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=root, capture_output=True, text=True).stdout.strip()
        dirty = subprocess.run(["git", "status", "--porcelain", "--", "resolver", ":!resolver/evalset/results"],
                               cwd=root, capture_output=True, text=True).stdout.strip()
        return sha + ("+uncommitted changes" if dirty else "")
    except OSError:
        return "unknown"


def out_dir(split: str, tag: str) -> Path:
    return D.data_root() / "evals" / "resolver" / f"{split}-{tag}"


# ---------------------------------------------------------------- one run, scored

def scored(case: dict, mode: str, k: int, rec: dict) -> dict:
    """The compact, scored record of one run (what goes into the results file)."""
    exp = case["expected"]
    ok = rec["status"] == "ok"
    final = score.outcome_of_final(rec["plan"]) if ok else None
    match, why = score.matches(final, exp) if ok else (False, [rec.get("error") or "failed"])
    raw_match = None
    if mode == "agent" and isinstance(rec.get("raw_plan"), dict):
        raw_match = score.matches(score.outcome_of_raw(rec["raw_plan"]), exp)[0]
    unsourced = score.steps_without_source(rec["plan"], rec["calls"], case["gtin"]) if ok else []
    return {
        "case": case["id"], "mode": mode, "run": k, "status": rec["status"], "error": rec.get("error"),
        "match": match, "why": why, "raw_match": raw_match, "outcome": final, "signature": score.signature(final),
        "steps_without_source": unsourced,
        "interventions": [{"rule": i["rule"], "where": i["where"], "what": i["what"]} for i in rec.get("interventions") or []],
        "turns": len(rec.get("turns") or []), "tools": [c["tool"] for c in rec.get("calls") or []],
        "tool_errors": sum(1 for c in rec.get("calls") or [] if not c["ok"]),
        "model_calls": len(rec.get("turns") or []) if mode == "agent" else 0,
        "tokens": rec.get("tokens_total", 0), "output_tokens": (rec.get("tokens") or {}).get("output_tokens", 0),
        "seconds": rec.get("seconds", 0),
    }


def run_all(cs: list[dict], runs: int, modes: tuple[str, ...], log_path: Path) -> list[dict]:
    """Every (case, mode, run) not yet in the log. Appends each whole run record to the log as it finishes."""
    from rag.llm import RateLimited
    done: dict[tuple, dict] = {}
    if log_path.exists():
        for line in log_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                r = json.loads(line)
                done[(r["case"], r["mode"], r["run"])] = r["scored"]
    log_path.parent.mkdir(parents=True, exist_ok=True)
    lock, search_lock, stop = threading.Lock(), threading.Lock(), threading.Event()
    snaps = {c["as_of"]: D.snapshot(dt.date.fromisoformat(c["as_of"])) for c in cs}
    for s in snaps.values():
        s.calibrated(); s.new_report_scores()            # computed once, before the threads start

    def searcher(question: str, k: int):                 # one search at a time: the embedding model is shared
        from rag import retrieval
        with search_lock:
            return retrieval.search(question, k)

    def one(job):
        case, mode, k = job
        if stop.is_set() or (case["id"], mode, k) in done:
            return
        snap = snaps[case["as_of"]]
        try:
            rec = workflow.run(snap, case["gtin"]) if mode == "workflow" else \
                agent.run(snap, case["gtin"], pharmacy="Demo-Apotheke Zürich", searcher=searcher)
        except RateLimited as e:
            stop.set()
            print(f"rate limit: {e}", file=sys.stderr)
            return
        sc = scored(case, mode, k, rec)
        with lock:
            done[(case["id"], mode, k)] = sc
            with open(log_path, "a", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps({"case": case["id"], "mode": mode, "run": k, "scored": sc, "record": rec},
                                   ensure_ascii=False, default=str) + "\n")
            print(f"{mode:8} {case['id']:38} run {k}  {'match' if sc['match'] else 'NO   '}  {sc['signature']}"
                  + ("" if sc["match"] else f"  <- {'; '.join(sc['why'])}"), file=sys.stderr, flush=True)

    jobs = [(c, m, k) for m in modes for c in cs for k in range(1, runs + 1)]
    for m in modes:
        mine = [j for j in jobs if j[1] == m]
        with ThreadPoolExecutor(max_workers=WORKERS if m == "agent" else 1) as pool:
            list(pool.map(one, mine))
    if stop.is_set():
        raise RateLimited(f"stopped by the rate limit; run the same command again to continue ({log_path})")
    return [done[(c["id"], m, k)] for c, m, k in jobs]


# ---------------------------------------------------------------- summary

def summarise(rows: list[dict], cs: list[dict]) -> dict:
    n = len(rows)
    by_case: dict[str, list[dict]] = {}
    for r in rows:
        by_case.setdefault(r["case"], []).append(r)
    rules = Counter(i["rule"] for r in rows for i in r["interventions"])
    agree = [Counter(x["signature"] for x in v).most_common(1)[0][1] / len(v) for v in by_case.values()]
    raw = [r["raw_match"] for r in rows if r["raw_match"] is not None]
    mean = lambda xs: round(sum(xs) / len(xs), 2) if xs else 0          # noqa: E731
    branch = {c["id"]: c["branch"] for c in cs}
    per_branch: dict[str, list[bool]] = {}
    for r in rows:
        per_branch.setdefault(branch[r["case"]], []).append(r["match"])
    return {
        "runs": n, "cases": len(by_case),
        "plan_match": round(sum(r["match"] for r in rows) / n, 3),
        "raw_plan_match": round(sum(raw) / len(raw), 3) if raw else None,
        "cases_all_runs_match": sum(1 for v in by_case.values() if all(x["match"] for x in v)),
        "cases_majority_match": sum(1 for v in by_case.values() if sum(x["match"] for x in v) * 2 > len(v)),
        "steps_without_source": sum(len(r["steps_without_source"]) for r in rows),
        "failed_runs": sum(1 for r in rows if r["status"] != "ok"),
        "failed_runs_share": round(sum(1 for r in rows if r["status"] != "ok") / n, 3),
        "runs_with_intervention": round(sum(1 for r in rows if r["interventions"]) / n, 3),
        "interventions_per_run": round(sum(len(r["interventions"]) for r in rows) / n, 2),
        "interventions_by_rule": dict(sorted(rules.items())),
        "run_agreement": round(sum(agree) / len(agree), 3),
        "mean_turns": mean([r["turns"] for r in rows]), "mean_tool_calls": mean([len(r["tools"]) for r in rows]),
        "tool_errors": sum(r["tool_errors"] for r in rows),
        "tool_use": dict(sorted(Counter(t for r in rows for t in r["tools"]).items())),
        "model_calls": sum(r["model_calls"] for r in rows),
        "mean_tokens": round(mean([r["tokens"] for r in rows])), "tokens_total": sum(r["tokens"] for r in rows),
        "mean_seconds": mean([r["seconds"] for r in rows]),
        "per_case": {cid: {"matches": sum(x["match"] for x in v), "runs": len(v),
                           "signatures": dict(Counter(x["signature"] for x in v)),
                           "why": dict(Counter(w for x in v for w in x["why"]))} for cid, v in by_case.items()},
        "per_branch": {b: {"matches": sum(v), "runs": len(v)} for b, v in sorted(per_branch.items())},
    }


def passed(s: dict) -> bool:
    return (s["plan_match"] >= PASS["plan_match"] and s["steps_without_source"] == PASS["steps_without_source"]
            and s["failed_runs_share"] <= PASS["failed_runs_share"])


def verdict(a: dict, w: dict) -> str:
    diff = a["plan_match"] - w["plan_match"]
    if diff >= MARGIN:
        return "agent does better"
    if diff <= -MARGIN:
        return "workflow does better"
    return "as good: the workflow ships"


def evaluate(split: str, limit: int | None = None, runs: int = RUNS, modes: tuple[str, ...] = ("workflow", "agent"),
             tag: str | None = None, save: bool = True, name: str | None = None) -> dict:
    """`name` stores the summary as results/<name>.json in place of results/<split>.json. On the test cases a
    name is a regression check on cases already seen: it is marked as such and never becomes test.json."""
    full = limit is None and runs == RUNS and set(modes) == {"workflow", "agent"}
    regression = split == "test" and name is not None
    if name in ("dev", "test"):
        raise RuntimeError("--name must not be 'dev' or 'test'")
    if split == "test" and not regression and (RESULTS / "test.json").exists():
        raise RuntimeError("the test cases were scored already (resolver/evalset/results/test.json); they are scored once. "
                           "A later run on them is a regression check: give it a --name")
    if split == "test" and not full:
        raise RuntimeError("the test cases are scored once, in full: no --limit, --runs or --mode")
    cs = cases(split)[:limit] if limit else cases(split)
    tag = tag or name or ("scored" if split == "test" else dt.datetime.now().strftime("%Y%m%d-%H%M%S"))
    log = out_dir(split, tag) / "runs.jsonl"
    t0 = time.time()
    rows = run_all(cs, runs, modes, log)
    out = {"split": split, "full": full, "regression_check": regression, "date": dt.date.today().isoformat(), "commit": commit(),
           "model": agent.MODEL, "prompt_version": agent.PROMPT_VERSION, "turn_budget": agent.TURN_BUDGET,
           "runs_per_case": runs, "as_of": cs[0]["as_of"], "wall_seconds": round(time.time() - t0),
           "log": f"data/evals/resolver/{split}-{tag}/runs.jsonl", "pass_rule": PASS, "margin": MARGIN}
    for m in modes:
        out[m] = summarise([r for r in rows if r["mode"] == m], cs)
    if "agent" in modes:
        out["agent_passed"] = passed(out["agent"]) if full and not regression else None
    if set(modes) == {"workflow", "agent"}:
        out["verdict"] = verdict(out["agent"], out["workflow"])
    out["runs"] = rows
    if save and full:
        RESULTS.mkdir(exist_ok=True)
        (RESULTS / f"{name or split}.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    return out


# ---------------------------------------------------------------- report and the shared runner

def table(res: dict) -> str:
    cs = {c["id"]: c for c in cases(res["split"])}
    a, w = res.get("agent"), res.get("workflow")
    lines = [f"Split {res['split']}: {len(cs)} cases x {res['runs_per_case']} runs, data of {res['as_of']}, "
             f"{res['model']}, prompt {res['prompt_version']}, commit {res['commit']}", ""]
    if res.get("regression_check"):
        lines += ["REGRESSION CHECK on cases already seen. Not a score: the result on record is results/test.json.", ""]
    rows = [("Plan matches the label", "plan_match", "{:.0%}"), ("Plan as the model wrote it matches", "raw_plan_match", "{:.0%}"),
            ("Cases where all runs match", "cases_all_runs_match", "{}"), ("Steps without a source", "steps_without_source", "{}"),
            ("Runs the rules corrected", "runs_with_intervention", "{:.0%}"), ("Corrections per run", "interventions_per_run", "{}"),
            ("Failed runs", "failed_runs", "{}"), ("Run agreement", "run_agreement", "{:.0%}"),
            ("Model turns per run", "mean_turns", "{}"), ("Tool calls per run", "mean_tool_calls", "{}"),
            ("Tokens per run", "mean_tokens", "{:,}"), ("Seconds per run", "mean_seconds", "{}")]
    lines += ["| Measure | Agent | Fixed workflow |", "|---|---|---|"]
    f = lambda s, k, fmt: "–" if s is None or s.get(k) is None else fmt.format(s[k])       # noqa: E731
    lines += [f"| {label} | {f(a, k, fmt)} | {f(w, k, fmt)} |" for label, k, fmt in rows]
    lines += ["", "| Case | Branch | Agent | Fixed workflow |", "|---|---|---|---|"]
    c = lambda s, cid: "–" if s is None else f"{s['per_case'][cid]['matches']}/{s['per_case'][cid]['runs']}"   # noqa: E731
    lines += [f"| {cid} | {cs[cid]['branch']} | {c(a, cid)} | {c(w, cid)} |" for cid in cs if not a or cid in a["per_case"]]
    lines += ["", "| Branch | Agent | Fixed workflow |", "|---|---|---|"]
    b = lambda s, br: "–" if s is None else f"{s['per_branch'][br]['matches']}/{s['per_branch'][br]['runs']}"  # noqa: E731
    lines += [f"| {br} | {b(a, br)} | {b(w, br)} |" for br in (a or w)["per_branch"]]
    if a:
        lines += ["", f"Corrections by rule (agent): {a['interventions_by_rule']}", f"Tools the agent called: {a['tool_use']}"]
    if res.get("agent_passed") is not None:
        lines += ["", f"Pass rule for the agent: {'passed' if res['agent_passed'] else 'not passed'}."]
    if res.get("verdict"):
        lines += [f"Agent against workflow: {res['verdict']}."]
    return "\n".join(lines)


def _row(res: dict, mode: str, order: int) -> dict:
    s = res[mode]
    keys = ["plan_match", "steps_without_source", "runs_with_intervention", "failed_runs", "run_agreement",
            "mean_turns", "mean_tokens", "mean_seconds"]
    notes = (f"Scored on {res['date']} at commit {res['commit']}, read from resolver/evalset/results/{res['split']}.json; "
             f"nothing was run again. {s['cases']} real packs, BWL data of {res['as_of']}; labels written by the "
             f"builder (a model), not a pharmacist. ")
    if mode == "agent":
        notes += (f"Pass rule (resolver/evalset/PASS_RULE.md): {'passed' if res.get('agent_passed') else 'not passed'}. "
                  f"Against the fixed workflow: {res.get('verdict')}.")
    else:
        notes += "No model call: every tool in a fixed order, the plan filled by rule, the same rules after it."
    return {"set": f"resolver_{mode}", "base": "resolver", "order": order, "stored": True, "status": "stored",
            "what": "Shortage resolver: plan from tool results, " + ("agent" if mode == "agent" else "fixed workflow"),
            "cases": s["cases"], "runs_per_case": res["runs_per_case"], "model": res["model"] if mode == "agent" else "none",
            "metrics": {k: s[k] for k in keys}, "notes": notes, "calls": s["model_calls"],
            "tokens": {"total": s["tokens_total"]} if s["tokens_total"] else None,
            "cost_note": "Claude subscription (print mode)" if mode == "agent" else "no model",
            "raw": res["log"]}


def run(limit: int | None = None) -> dict:
    """For evals/runner.py. No limit: the stored test result, nothing scored again. A limit: a smoke test."""
    if limit:
        res = evaluate("dev", limit=limit, runs=1, save=False)
        return {"rows": [{**_row(res, m, i), "stored": False, "status": "ran",
                          "notes": f"Smoke test: first {limit} dev cases, one run. The pass rule applies to the test cases only."}
                         for i, m in enumerate(("agent", "workflow"), start=1)]}
    p = RESULTS / "test.json"
    if not p.exists():
        return {"set": "resolver", "cases": None, "metrics": {}, "status": "not scored yet",
                "notes": "The test cases have not been scored (python -m resolver.eval run --split test)."}
    res = json.loads(p.read_text(encoding="utf-8"))
    return {"rows": [_row(res, "agent", 1), _row(res, "workflow", 2)]}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("command", choices=["run", "report"])
    ap.add_argument("--split", default="dev", choices=["dev", "test"])
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--runs", type=int, default=RUNS)
    ap.add_argument("--mode", default="both", choices=["both", "agent", "workflow"])
    ap.add_argument("--name", default=None, help="store the summary as results/<name>.json; with --split test this "
                                                 "is a regression check on cases already seen, not a score")
    ap.add_argument("--tag", default=None, help="name of the run folder; the same tag continues an interrupted run")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if args.command == "report":
        print(table(json.loads((RESULTS / f"{args.name or args.split}.json").read_text(encoding="utf-8"))))
        return
    modes = ("workflow", "agent") if args.mode == "both" else (args.mode,)
    res = evaluate(args.split, args.limit, args.runs, modes, args.tag, name=args.name)
    print(table(res))


if __name__ == "__main__":
    main()
