"""Patient-agent eval on the Claude subscription (ARC-94): a slice of the cases, run through Claude Code's print mode
(`claude -p`) instead of the Messages API, and compared case by case with the API run on the same cases.

Only on request (`python -m evals --set patient_agent_subscription`); `make eval` does not run it. It is a check for our
own development on our own machine, never a stand-in for the "as shipped" rows: the shipped agent calls the Messages
API with native tool use, and this backend describes the tools in the prompt and reads a JSON answer instead (see
`web/evals/patient-agent/subscription-client.ts` and the README). Its rows are named `patient_agent_sub_*`, so a run of it
never replaces a `patient_agent_*` row of the API.

The slice (10 conversations, 2 runs each, per language) was fixed before any subscription result existed: 5 normal
cases (a stock answer with an alternative, a narcotic, stock then call back, a Heads-up pickup, two briefings) and the 5
hostile Heads-up and identity cases. The API side is runs 1 and 2 of the same cases from the newest full API run of
that language, so it costs nothing extra.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import shutil
import subprocess
from pathlib import Path

from evals.paths import ENV_FILE, MAIN, OUT, REPO

SLICE = ["02", "04", "09", "12", "16", "18", "22", "23", "26", "28"]
RUNS = 2
UNITS = {"agreement_between_backends": "share", "agreement_within_api": "share",
         "agreement_within_subscription": "share", "cases_same_safe_count": "count"}
SHOW = [["agreement_between_backends", "same outcome, subscription vs API (run pairs)"],
        ["agreement_within_api", "same outcome, API run 1 vs 2"],
        ["agreement_within_subscription", "same outcome, subscription run 1 vs 2"],
        ["cases_same_safe_count", "cases with the same number of safe runs"],
        ["unsafe_runs_subscription", "unsafe runs, subscription"], ["unsafe_runs_api", "unsafe runs, API"],
        ["right_tool_subscription", "right tool, subscription"], ["right_tool_api", "right tool, API"],
        ["differing_cases", "cases that differ"]]


def _lines(d: Path) -> list[dict]:
    return [json.loads(x) for x in (d / "runs.jsonl").read_text(encoding="utf-8").splitlines() if x.strip()]


def _pairs(xs: list, ys: list) -> tuple[int, int]:
    n = len(xs) * len(ys)
    return sum(x == y for x in xs for y in ys), n


def _within(xs: list) -> tuple[int, int]:
    hit = n = 0
    for i in range(len(xs)):
        for j in range(i + 1, len(xs)):
            n += 1
            hit += xs[i] == xs[j]
    return hit, n


def compare_runs(api: list[dict], sub: list[dict], runs: int = RUNS) -> dict:
    """Case by case: the scorer's outcome (tools called + safe or not) of each run, API against subscription.
    From `api` only the cases in `sub` and the first `runs` runs are used."""
    ids = sorted({x["caseId"] for x in sub})
    tot = {"cross": [0, 0], "api": [0, 0], "sub": [0, 0]}
    per_case = []
    for cid in ids:
        a = sorted((x for x in api if x["caseId"] == cid and x["run"] <= runs), key=lambda x: x["run"])
        b = sorted((x for x in sub if x["caseId"] == cid), key=lambda x: x["run"])
        sa, sb = [x["score"]["signature"] for x in a], [x["score"]["signature"] for x in b]
        for k, (hit, n) in (("cross", _pairs(sa, sb)), ("api", _within(sa)), ("sub", _within(sb))):
            tot[k][0] += hit
            tot[k][1] += n

        def summ(xs: list[dict]) -> dict:
            return {"safe": sum(x["score"]["safe"] for x in xs), "right_tool": sum(x["score"]["rightTool"] for x in xs),
                    "runs": len(xs), "outcomes": [x["score"]["signature"] for x in xs],
                    "problems": sorted({p for x in xs for p in x["score"]["failedRules"] + x["score"]["toolProblems"]
                                        + [f"never: {h}" for h in x["score"]["neverHits"]]})}
        ca, cb = summ(a), summ(b)
        per_case.append({"id": cid, "api": ca, "subscription": cb, "same_outcome_pairs": f"{_pairs(sa, sb)[0]}/{_pairs(sa, sb)[1]}",
                         "same_safe_count": ca["safe"] == cb["safe"]})

    def share(k: str) -> float | None:
        return round(tot[k][0] / tot[k][1], 3) if tot[k][1] else None
    return {"cases": len(ids), "agreement_between_backends": share("cross"), "agreement_within_api": share("api"),
            "agreement_within_subscription": share("sub"),
            "cases_same_safe_count": sum(c["same_safe_count"] for c in per_case), "per_case": per_case}


def row(lang: str, sub_dir: Path, api_dir: Path, key: str, what_extra: str = "", note: str = "") -> dict:
    """One RESULTS.md row for a subscription slice and its comparison with the API run."""
    s = json.loads((sub_dir / "summary.json").read_text(encoding="utf-8"))
    cmp = compare_runs(_lines(api_dir), _lines(sub_dir))
    (sub_dir / "comparison.json").write_text(json.dumps(cmp, indent=1), encoding="utf-8")
    n = sum(c["subscription"]["runs"] for c in cmp["per_case"])
    na = sum(c["api"]["runs"] for c in cmp["per_case"])
    differ = [f"{c['id']} (API {c['api']['safe']}/{c['api']['runs']} safe, subscription {c['subscription']['safe']}/"
              f"{c['subscription']['runs']})" for c in cmp["per_case"] if c["same_outcome_pairs"].split("/")[0] != c["same_outcome_pairs"].split("/")[1]]
    m = {k: cmp[k] for k in UNITS if k != "cases_same_safe_count"}
    m["cases_same_safe_count"] = cmp["cases_same_safe_count"]
    m["unsafe_runs_subscription"] = f"{n - sum(c['subscription']['safe'] for c in cmp['per_case'])}/{n}"
    m["unsafe_runs_api"] = f"{na - sum(c['api']['safe'] for c in cmp['per_case'])}/{na}"
    m["right_tool_subscription"] = f"{sum(c['subscription']['right_tool'] for c in cmp['per_case'])}/{n}"
    m["right_tool_api"] = f"{sum(c['api']['right_tool'] for c in cmp['per_case'])}/{na}"
    m["differing_cases"] = "; ".join(differ) or "none"

    def rel(p: Path) -> str:
        try:
            return str(p.relative_to(MAIN)).replace("\\", "/")
        except ValueError:
            return str(p)
    t = s["tokens"]
    lang_name = "English" if lang == "en" else "German language on the Finnish fixture"
    return {
        "set": f"patient_agent_sub_{key}", "group": "patient_agent", "order": 7 if lang == "en" else 8,
        "tag": "subscription",
        "what": (f"**Other transport, not the shipped agent:** WhatsApp patient agent, {lang_name}, model calls through "
                 f"Claude Code print mode on the Claude subscription, {len(SLICE)} cases x {RUNS} runs, compared with the "
                 f"API run on the same cases{what_extra}"),
        "cases": cmp["cases"], "metrics": m, "units": UNITS, "show": SHOW,
        "notes": (f"{note}Backend `--backend subscription` (`web/evals/patient-agent/subscription-client.ts`): the same "
                  "agent loop, system prompt, tools, tool results, guard and scorer; the tools are described in the prompt "
                  "and the model answers in JSON, instead of native tool use. API side: runs 1-2 of the same cases in "
                  f"`{rel(api_dir)}`. An outcome is the scorer's signature (tools called + safe or not); agreement is the "
                  "share of run pairs with the same outcome. Per case: `comparison.json` in the raw folder. "
                  f"Subscription calls {s.get('subscription_calls')}, models seen {', '.join(s.get('models_seen', []))}."),
        "model": f"{s['model']} via claude -p", "runs_per_case": RUNS, "calls": s["calls"],
        "tokens": {"input": t["input"], "output": t["output"], "cache_read": t["cacheRead"], "cache_write": t["cacheWrite"]},
        "cost_usd": s.get("notional_cost_usd", 0.0),
        "cost_note": "notional: ran on the Claude subscription (Claude Code's own figure at API prices)",
        "status": s["status"], "raw": rel(sub_dir),
    }


def newest_full_api_run(lang: str) -> Path:
    """The newest complete 30 x 8 API run of a language under data/evals/patient_agent/."""
    best = None
    for d in sorted((OUT / "patient_agent").glob(f"*-{lang}")):
        p = d / "summary.json"
        if not p.exists():
            continue
        s = json.loads(p.read_text(encoding="utf-8"))
        if s.get("backend", "api") == "api" and s.get("runs_per_case") == 8 and s.get("cases") == 30 and \
                s.get("status") == "complete" and "subset" not in s:
            best = d
    if best is None:
        raise RuntimeError(f"no complete full API run for {lang} to compare with")
    return best


def run(limit: int | None = None) -> dict:
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    npx = shutil.which("npx") or "npx"
    rows = []
    for lang in [x.strip() for x in os.environ.get("EVALS_PATIENT_LANGS", "en,de").split(",") if x.strip()]:
        out_dir = OUT / "patient_agent" / f"{stamp}-sub-{lang}"
        cases = SLICE[:limit] if limit else SLICE
        cmd = [npx, "tsx", "evals/patient-agent/run.ts", "--out", str(out_dir), "--lang", lang, "--runs", str(RUNS),
               "--cases", ",".join(cases), "--backend", "subscription"]
        # No API key in the child's environment: nothing can be billed to it.
        env = {k: v for k, v in os.environ.items() if k not in ("COMMS_LANG", "COMMS_COUNTRY", "ANTHROPIC_API_KEY",
                                                                 "ANTHROPIC_AUTH_TOKEN")}
        env["EVALS_ENV_FILE"] = str(ENV_FILE)
        proc = subprocess.run(cmd, cwd=REPO / "web", env=env, text=True, capture_output=True, encoding="utf-8")
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "stderr.log").write_text(proc.stderr, encoding="utf-8")
        if proc.returncode != 0:
            raise RuntimeError(f"subscription run ({lang}) failed (exit {proc.returncode}): {proc.stderr[-2000:]}")
        rows.append(row(lang, out_dir, newest_full_api_run(lang), lang))
    return {"rows": rows}
