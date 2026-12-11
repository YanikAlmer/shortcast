"""Claude baseline on the wastewater cases: Claude reads the numbers as text.

Same call as claude_text.py (Claude subscription through `claude -p`, no API key, no tools, no MCP,
no settings, no session, structured output with (a)/(b)/(c) as an enum). Two questions:

    python -m experiments.tslm.readers.claude_ww --model claude-haiku-5-5 --label ww_trend_now --file trend
    python -m experiments.tslm.readers.claude_ww --model claude-haiku-5-5 --label ww_trend_now
    python -m experiments.tslm.readers.claude_ww --model claude-haiku-5-5 --label cases_2w --input both
    python -m experiments.tslm.readers.claude_ww --model claude-haiku-5-5 --label cases_2w --input cases

`--file main` (default) is data/tslm/ww/cases.jsonl (600, balanced over virus x cases_2w); `--file trend`
is trend_cases.jsonl (300, balanced over ww_trend_now). Inputs: `ww` = the 128 daily wastewater values,
`cases` = the 16 weekly case counts, `both` = both. ww_trend_now always gets `ww`.

Output in data/tslm/ww/: pred_<model>-<input>__<label>.jsonl (main file) or ...__<label>__trend.jsonl,
rows as in claude_text.py. Safe to resume; a rate-limit error stops the run, nothing is retried.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from experiments.tslm.readers.claude_text import (BLOCKED_ENV, MAX_PARALLEL, SCHEMA, RateLimited, call,
                                                  done_keys)

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / "data" / "tslm" / "ww"
FILES = {"main": "cases.jsonl", "trend": "trend_cases.jsonl"}
VIRUS = {"flu_a": "influenza A", "flu_b": "influenza B", "covid": "SARS-CoV-2", "rsv": "RSV"}

TREND_QUESTION = """Is the viral load at the end of the series (about the last week) rising, stagnant or falling?
(a) stagnant
(b) rising
(c) falling
Only answer (a), (b), or (c)."""

CASES_QUESTION = """Let A be the sum of the last two weekly case values above, and B the sum of the next two weeks, which are not shown. Predict the ratio (B + 5) / (A + 5):
(a) between 0.8 and 1.25: about the same
(b) 1.25 or more: clearly higher
(c) 0.8 or less: clearly lower
Only answer (a), (b), or (c)."""


def ww_text(c: dict) -> str:
    return (f"Wastewater viral load of {VIRUS[c['virus']]} at the {c['plant']} treatment plant (canton {c['region']}), "
            f"the last {len(c['ww128'])} days up to {c['day_end']}, oldest first, in billion gene copies per day per "
            f"100,000 inhabitants; each value is the mean of the samples taken in the 7 days up to that day: "
            + ", ".join(f"{v:g}" for v in c["ww128"]) + ".")


def cases_text(c: dict) -> str:
    where = "in Switzerland" if c["cases_region"] == "CH" else f"in canton {c['cases_region']}"
    unit = {"flu": "lab-confirmed influenza cases", "covid": "lab-confirmed COVID-19 cases",
            "rsv": "RSV detections in Sentinella samples"}[c["pathogen"]]
    return (f"Weekly {unit} {where}, the last {len(c['w16'])} weeks up to the week ending {c['day_end']}, "
            f"oldest first: " + ", ".join(map(str, c["w16"])) + ".")


def prompt(c: dict, label: str, inp: str) -> str:
    if label == "ww_trend_now":
        return ww_text(c) + "\n\n" + TREND_QUESTION
    parts = {"ww": [ww_text(c)], "cases": [cases_text(c)], "both": [cases_text(c), ww_text(c)]}[inp]
    return "\n\n".join(parts + [CASES_QUESTION])


def out_path(data: Path, model: str, inp: str, label: str, file: str) -> Path:
    return data / f"pred_{model}-{inp}__{label}{'__trend' if file == 'trend' else ''}.jsonl"


def run(model: str, label: str, inp: str, file: str = "main", limit: int | None = None,
        parallel: int = MAX_PARALLEL, data: Path = DATA, caller=call) -> dict:
    parallel = max(1, min(parallel, MAX_PARALLEL))
    cases = [json.loads(l) for l in (data / FILES[file]).read_text(encoding="utf-8").splitlines() if l.strip()]
    path = out_path(data, model, inp, label, file)
    done = done_keys(path, False)
    todo = [c for c in cases if c["id"] not in done]
    todo = todo[:limit] if limit else todo
    lock, stop = threading.Lock(), threading.Event()
    summary = {"file": str(path), "planned": len(todo), "written": 0, "errors": [], "stopped": None,
               "seconds": [], "tokens": []}

    def work(case):
        if stop.is_set():
            return
        try:
            res = caller(prompt(case, label, inp), model, SCHEMA, cwd)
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
        row = {"id": case["id"], **res, "model": model, "input": inp, "label": label}
        with lock:
            with path.open("a", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
            summary["written"] += 1
            summary["seconds"].append(res["seconds"])
            summary["tokens"].append(sum(res["tokens"].values()))

    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="tslm-claude-ww-") as cwd:
        with ThreadPoolExecutor(max_workers=parallel) as pool:
            list(pool.map(work, todo))
    summary["wall_seconds"] = round(time.perf_counter() - t0, 1)
    return summary


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--model", required=True, help="claude-haiku-5-5 or claude-opus-5-5")
    ap.add_argument("--label", required=True, choices=("ww_trend_now", "cases_2w"))
    ap.add_argument("--input", default=None, choices=("ww", "cases", "both"))
    ap.add_argument("--file", default="main", choices=tuple(FILES))
    ap.add_argument("--limit", type=int, help="at most this many new calls")
    ap.add_argument("--parallel", type=int, default=MAX_PARALLEL)
    args = ap.parse_args()
    inp = "ww" if args.label == "ww_trend_now" else (args.input or "both")
    if any(k in os.environ for k in BLOCKED_ENV):
        print("note: ANTHROPIC_API_KEY/AUTH_TOKEN is set here; it is removed from every claude subprocess")
    s = run(args.model, args.label, inp, args.file, args.limit, args.parallel)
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
