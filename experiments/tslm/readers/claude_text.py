"""Claude baseline (opentslm-plan.md, task T2): Claude reads the weekly counts as text.

Runs on the Claude subscription through Claude Code's print mode, not on an API key: one
`claude -p` call per case, structured output with the three answers as an enum, no tools, no MCP
servers, no settings, no session saved, stdin closed, in an empty working directory, and with
ANTHROPIC_API_KEY (and ANTHROPIC_AUTH_TOKEN) removed from the subprocess environment so the call
cannot be billed to the API.

    python -m experiments.tslm.readers.claude_text --model claude-haiku-5-5 --limit 20
    python -m experiments.tslm.readers.claude_text --model claude-haiku-5-5                  # the rest
    python -m experiments.tslm.readers.claude_text --model claude-haiku-5-5 --consistency    # 50 cases x 8 runs
    python -m experiments.tslm.readers.claude_text --model claude-haiku-5-5 --caption

Output in data/tslm/: pred_<model>-<input>.jsonl, ...__consistency.jsonl, ...__caption.jsonl, one row
per finished call: id, answer, raw, seconds (duration_ms / 1000), tokens (from usage), plus run for
consistency. Safe to resume: a case (or case and run) that already has a row is never called again.
A rate-limit or usage-limit error stops the run; nothing is retried.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / "data" / "tslm"
MAX_PARALLEL = 5
RUNS = 8
CONSISTENCY_CASES = 50

# Mirrors OpenTSLM's TSQA prompt (plan, section 4), word for word.
QUESTION = """Given the following definitions:
Constant trend: The time series does not show any significant increase or decrease over time.
Upward trend: The time series consistently increases over time.
Downward trend: The time series consistently decreases over time.
Select one of the following answers that best describes the provided time series:
(a) This time series has a constant trend.
(b) This time series has an upward trend.
(c) This time series has a downward trend.
Only answer (a), (b), or (c)."""
SYSTEM = "You are an expert in time series analysis."
CAPTION_CLOSING = "Please generate a detailed caption for this time-series, describing it as accurately as possible."
SCHEMA = {"type": "object", "properties": {"answer": {"type": "string", "enum": ["(a)", "(b)", "(c)"]}},
          "required": ["answer"], "additionalProperties": False}
USAGE_KEYS = ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens")
LIMIT_ERROR = re.compile(r"rate.?limit|usage limit|limit reached|too many requests|\b429\b|overloaded", re.I)
BLOCKED_ENV = ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")


class RateLimited(RuntimeError):
    pass


def series_text(values: list[int]) -> str:
    return f"This is the time series of {len(values)} weekly counts, oldest first: " + ", ".join(map(str, values)) + "."


def direction_prompt(values: list[int]) -> str:
    return series_text(values) + "\n\n" + QUESTION


def caption_prompt(values: list[int]) -> str:
    return series_text(values) + "\n\n" + CAPTION_CLOSING


def command(prompt: str, model: str, schema: dict | None) -> list[str]:
    cmd = ["claude", "-p", prompt, "--model", model, "--output-format", "json",
           "--system-prompt", SYSTEM, "--tools", "", "--strict-mcp-config",
           "--no-session-persistence", "--setting-sources", ""]
    if schema is not None:
        cmd += ["--json-schema", json.dumps(schema)]
    return cmd


def clean_env() -> dict[str, str]:
    return {k: v for k, v in os.environ.items() if k not in BLOCKED_ENV}


def parse_result(stdout: str) -> dict:
    """The print-mode JSON -> answer, raw, seconds, tokens. Raises RateLimited or RuntimeError on errors."""
    try:
        out = json.loads(stdout)
    except json.JSONDecodeError:
        text = stdout.strip()[:300]
        raise (RateLimited if LIMIT_ERROR.search(text) else RuntimeError)(f"not JSON: {text!r}")
    if out.get("is_error") or out.get("subtype") != "success":
        text = f"{out.get('subtype')} {out.get('api_error_status')} {str(out.get('result'))[:300]}"
        raise (RateLimited if LIMIT_ERROR.search(text) or out.get("api_error_status") == 429 else RuntimeError)(text)
    so = out.get("structured_output")
    usage = out.get("usage") or {}
    return {"answer": so.get("answer") if isinstance(so, dict) else out.get("result"),
            "raw": out.get("result"),
            "seconds": round((out.get("duration_ms") or 0) / 1000, 3),
            "tokens": {k: int(usage.get(k) or 0) for k in USAGE_KEYS}}


def call(prompt: str, model: str, schema: dict | None, cwd: str, timeout: float = 300) -> dict:
    p = subprocess.run(command(prompt, model, schema), stdin=subprocess.DEVNULL, capture_output=True,
                       text=True, encoding="utf-8", env=clean_env(), cwd=cwd, timeout=timeout)
    if p.returncode != 0 and not p.stdout.strip():
        text = (p.stderr or "").strip()[:300]
        raise (RateLimited if LIMIT_ERROR.search(text) else RuntimeError)(f"exit {p.returncode}: {text!r}")
    return parse_result(p.stdout)


def done_keys(path: Path, with_run: bool) -> set:
    if not path.exists():
        return set()
    keys = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            r = json.loads(line)
            keys.add((r["id"], r.get("run")) if with_run else r["id"])
    return keys


def jobs_for(mode: str, cases: list[dict], done: set, limit: int | None) -> list[tuple[dict, int | None]]:
    if mode == "consistency":
        todo = [(c, run) for c in cases[:CONSISTENCY_CASES] for run in range(RUNS) if (c["id"], run) not in done]
    else:
        todo = [(c, None) for c in cases if c["id"] not in done]
    return todo[:limit] if limit else todo


def run(model: str, mode: str = "direction", inp: str = "w16", limit: int | None = None,
        parallel: int = MAX_PARALLEL, data: Path = DATA, caller=call) -> dict:
    """Call Claude for every case not yet in the output file; returns a summary of this run."""
    parallel = max(1, min(parallel, MAX_PARALLEL))
    src = data / ("caption_cases.jsonl" if mode == "caption" else "cases.jsonl")
    cases = [json.loads(l) for l in src.read_text(encoding="utf-8").splitlines() if l.strip()]
    suffix = {"direction": "", "consistency": "__consistency", "caption": "__caption"}[mode]
    out_path = data / f"pred_{model}-{inp}{suffix}.jsonl"
    todo = jobs_for(mode, cases, done_keys(out_path, mode == "consistency"), limit)
    schema = None if mode == "caption" else SCHEMA
    make = caption_prompt if mode == "caption" else direction_prompt
    lock, stop = threading.Lock(), threading.Event()
    summary = {"file": str(out_path), "planned": len(todo), "written": 0, "errors": [], "stopped": None,
               "seconds": [], "tokens": []}

    def work(job):
        case, r = job
        if stop.is_set():
            return
        try:
            res = caller(make(case[inp]), model, schema, cwd)
        except RateLimited as e:
            stop.set()
            with lock:
                summary["stopped"] = f"{case['id']}: {e}"
            return
        except Exception as e:   # noqa: BLE001 - recorded, not retried
            with lock:
                summary["errors"].append(f"{case['id']}: {e}")
                if len(summary["errors"]) >= 3:
                    stop.set()
                    summary["stopped"] = "three errors"
            return
        row = {"id": case["id"], **res, "model": model, "input": inp}
        if r is not None:
            row["run"] = r
        with lock:
            with out_path.open("a", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
            summary["written"] += 1
            summary["seconds"].append(res["seconds"])
            summary["tokens"].append(sum(res["tokens"].values()))

    data.mkdir(parents=True, exist_ok=True)
    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="tslm-claude-") as cwd:
        with ThreadPoolExecutor(max_workers=parallel) as pool:
            list(pool.map(work, todo))
    summary["wall_seconds"] = round(time.perf_counter() - t0, 1)
    return summary


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--model", required=True, help="claude-haiku-5-5 or claude-opus-5-5")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--consistency", action="store_true", help=f"first {CONSISTENCY_CASES} cases, {RUNS} runs each")
    mode.add_argument("--caption", action="store_true", help="caption cases, free-text caption")
    ap.add_argument("--input", default="w16", choices=("w16", "w64"))
    ap.add_argument("--limit", type=int, help="at most this many new calls")
    ap.add_argument("--parallel", type=int, default=MAX_PARALLEL, help=f"calls at once (at most {MAX_PARALLEL})")
    args = ap.parse_args()
    if any(k in os.environ for k in BLOCKED_ENV):
        print("note: ANTHROPIC_API_KEY/AUTH_TOKEN is set here; it is removed from every claude subprocess")
    m = "consistency" if args.consistency else "caption" if args.caption else "direction"
    s = run(args.model, m, args.input, args.limit, args.parallel)
    n = s["written"]
    print(f"{s['file']}: {n} of {s['planned']} planned calls written in {s['wall_seconds']} s")
    if n:
        print(f"  seconds per call: mean {sum(s['seconds']) / n:.2f}, max {max(s['seconds']):.2f}")
        print(f"  tokens per call:  mean {sum(s['tokens']) / n:.0f}, total {sum(s['tokens'])}")
    for e in s["errors"]:
        print(f"  error: {e}")
    if s["stopped"]:
        print(f"STOPPED: {s['stopped']}")
        sys.exit(2)


if __name__ == "__main__":
    main()
