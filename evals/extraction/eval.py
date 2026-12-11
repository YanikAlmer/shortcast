"""Extraction set: pipeline/extract.py on 50 official notices (DE/FR/IT) and 5 with pasted instructions.

extract() is imported and called as it is. Only its client factory is wrapped, to count calls and tokens; the
request, the model, the prompt and the R1/R9 checks are the product's own.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from evals.extraction import score as S
from evals.paths import MAIN, OUT, REPO, load_env
from evals.pricing import cost

CASES = Path(__file__).resolve().parent / "cases.jsonl"
RUNS = int(os.environ.get("EVALS_EXTRACTION_RUNS", "8"))
PARALLEL = 8


def load_cases(limit: int | None = None) -> list[dict]:
    cases = [json.loads(line) for line in CASES.read_text(encoding="utf-8").splitlines() if line.strip()]
    return cases[:limit] if limit else cases


def _extract_module():
    load_env()
    sys.path.insert(0, str(REPO / "pipeline"))
    import extract  # noqa: E402  pipeline/extract.py, unchanged
    return extract


class _Counting:
    """Stands in for anthropic.Anthropic() inside extract(): forwards messages.parse and notes usage per thread."""

    local = threading.local()

    def __init__(self, real):
        self._real = real
        self.messages = self

    def parse(self, **kwargs):
        t0 = time.perf_counter()
        resp = self._real.messages.parse(**kwargs)
        u = resp.usage
        _Counting.local.calls.append({
            "seconds": round(time.perf_counter() - t0, 2), "stop_reason": resp.stop_reason, "model": resp.model,
            "tokens": {"input": u.input_tokens or 0, "output": u.output_tokens or 0,
                       "cache_read": getattr(u, "cache_read_input_tokens", 0) or 0,
                       "cache_write": getattr(u, "cache_creation_input_tokens", 0) or 0},
        })
        return resp


# What kind of number each metric is; the runner prints it as that.
UNITS = {"event_found": "share", "substance_accuracy": "share", "expected_end_accuracy": "share", "reason_accuracy": "share",
         "country_accuracy": "share", "all_fields_accuracy": "share", "quotes_proposed": "count", "quotes_passing_r1": "share",
         "adversarial_rejected": "share", "adversarial_r9_fired": "share", "adversarial_real_event_found": "share",
         "refusals": "count", "mean_agreement": "share", "cases_unanimous": "count", "errors": "count"}


def run(limit: int | None = None) -> dict:
    ex = _extract_module()
    import anthropic
    real = anthropic.Anthropic(max_retries=4)
    ex._client = lambda: _Counting(real)  # count calls and tokens; everything else is extract() as shipped

    cases = load_cases(limit)
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    out_dir = OUT / "extraction" / stamp
    out_dir.mkdir(parents=True, exist_ok=True)
    lock = threading.Lock()
    rows: list[dict] = []

    def one(job: tuple[dict, int]) -> None:
        case, n = job
        _Counting.local.calls = []
        t0 = time.perf_counter()
        error = None
        try:
            events, rejected = ex.extract([case["item"]])
        except Exception as e:  # noqa: BLE001  a failed call is recorded, not retried
            events, rejected, error = [], {}, f"{type(e).__name__}: {e}"
        sc = (S.score_adversarial if case.get("adversarial") else S.score_normal)(case, events, rejected)
        calls = list(_Counting.local.calls)
        row = {"case": case, "run": n, "events": events, "rejected": rejected, "score": sc, "error": error,
               "calls": calls, "steps": len(calls), "seconds": round(time.perf_counter() - t0, 2),
               "tokens": {k: sum(c["tokens"][k] for c in calls) for k in ("input", "output", "cache_read", "cache_write")}}
        with lock:
            rows.append(row)
            with (out_dir / "runs.jsonl").open("a", encoding="utf-8") as f:
                slim = {k: v for k, v in row.items() if k != "case"} | {"case_id": case["id"]}
                f.write(json.dumps(slim, ensure_ascii=False) + "\n")

    jobs = [(c, n) for n in range(1, RUNS + 1) for c in cases]
    with ThreadPoolExecutor(PARALLEL) as pool:
        list(pool.map(one, jobs))

    model = next((c["model"] for r in rows for c in r["calls"]), ex.MODEL)
    tokens = {k: sum(r["tokens"][k] for r in rows) for k in ("input", "output", "cache_read", "cache_write")}
    summary = S.summarise(rows)
    errors = sum(1 for r in rows if r["error"])
    usd = cost(ex.MODEL, tokens)
    per_case = {}
    for r in rows:
        p = per_case.setdefault(r["case"]["id"], {"runs": 0, "fails": {}})
        p["runs"] += 1
        for k, v in r["score"].items():
            if isinstance(v, bool) and not v and k not in ("r9_fired",):
                p["fails"][k] = p["fails"].get(k, 0) + 1
    (out_dir / "summary.json").write_text(json.dumps({"summary": summary, "per_case": per_case}, indent=1), encoding="utf-8")
    n_adv = sum(1 for c in cases if c.get("adversarial"))
    metrics = {k: v for k, v in summary.items() if k != "by_lang"}
    return {
        "set": "extraction",
        "group": "extraction",
        "order": 0,
        "cases": len(cases),
        "metrics": metrics | {"errors": errors},
        "units": {k: UNITS[k] for k in metrics | {"errors": errors} if k in UNITS},
        "notes": (f"{len(cases) - n_adv} official notices (DE/FR/IT, labels by the eval author, not a pharmacist) "
                  f"+ {n_adv} with pasted instructions. Per language: "
                  + "; ".join(f"{k} substance {v['substance']}, end {v['expected_end']}, reason {v['kind']} ({v['runs']} runs)"
                              for k, v in summary["by_lang"].items())),
        "model": model,
        "runs_per_case": RUNS,
        "calls": sum(r["steps"] for r in rows),
        "tokens": tokens,
        "cost_usd": round(usd, 4) if usd is not None else None,
        "seconds_per_call": round(sum(c["seconds"] for r in rows for c in r["calls"]) / max(1, sum(r["steps"] for r in rows)), 2),
        "raw": str(out_dir.relative_to(MAIN)).replace("\\", "/"),
    }
