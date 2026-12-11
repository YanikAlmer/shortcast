"""T4: OpenTSLM as a reader of the illness curves. Runs 1 to 3 of docs/course/opentslm-plan.md.

    python -m experiments.tslm.readers.opentslm_reader --repo OpenTSLM/llama-3.2-1b-tsqa-sp                # direction, 600 cases
    python -m experiments.tslm.readers.opentslm_reader --repo OpenTSLM/llama-3.2-1b-tsqa-sp --consistency  # 50 cases x 8 sampled runs
    python -m experiments.tslm.readers.opentslm_reader --repo OpenTSLM/llama-3.2-1b-m4-sp --caption        # 60 captions

Run it in the environment of setup.md, one GPU job at a time. Only checkpoints that passed the run 0 rule
of the README are run. Every mode uses all three input forms, so no form is picked after seeing results:

    w16       the last 16 weeks as they are
    interp64  the same 16 weeks stretched to 64 points by linear interpolation
    w64       the last 64 weeks as they are

Output in --data (default data/tslm/; from a worktree pass the main checkout's folder), one row per call:
pred_opentslm-<base>-<sp|flamingo>-<form>.jsonl, ...__consistency.jsonl, ...__caption.jsonl, with id,
answer, raw, seconds, tokens (tokens the model wrote), plus run for consistency. Safe to resume: a case
(or case and run) that already has a row is not run again. A note with run time and peak GPU memory goes
to t4_<checkpoint>_<mode>.json.

Direction and captions are decoded greedily. The eight consistency runs sample with the base model's own
generation settings, seeded with the run number.
"""

from __future__ import annotations

import argparse
import json
import statistics
import time
from pathlib import Path

import torch

from experiments.tslm.readers import opentslm_common as oc

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / "data" / "tslm"
FORMS = ("w16", "interp64", "w64")
EXTRA_FORMS = ("w16x128", "w64x128")   # not in the plan: added after the caption checkpoint failed on the three forms
RUNS = 8
CONSISTENCY_CASES = 50
CAPTION_TOKENS = 300
ANSWER = {"a": "(a)", "b": "(b)", "c": "(c)"}


def reader_name(repo: str, form: str) -> str:
    """OpenTSLM/llama-3.2-1b-tsqa-sp, w16 -> opentslm-llama-1b-sp-w16."""
    name = repo.split("/")[-1]
    arch = name.rsplit("-", 1)[-1]
    if arch not in ("sp", "flamingo"):
        raise ValueError(f"cannot read the architecture from {repo}")
    for prefix, base in (("llama-3.2-1b", "llama-1b"), ("llama-3.2-3b", "llama-3b"),
                         ("gemma-3-270m", "gemma-270m"), ("gemma-3-1b", "gemma-1b")):
        if name.startswith(prefix):
            return f"opentslm-{base}-{arch}-{form}"
    raise ValueError(f"unknown base model in {repo}")


def series(case: dict, form: str) -> list[float]:
    if form == "w16":
        return [float(v) for v in case["w16"]]
    if form == "interp64":
        return oc.stretch(case["w16"], 64)
    if form == "w64":
        return [float(v) for v in case["w64"]]
    if form in EXTRA_FORMS:   # w16x128, w64x128: that window stretched to 128 points
        window, points = form.split("x")
        return oc.stretch(case[window], int(points))
    raise ValueError(form)


def read_jsonl(path: Path) -> list[dict]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def count_tokens(model, text: str) -> int | None:
    tok = getattr(model, "tokenizer", None)
    if tok is None:
        return None
    return len(tok(text, add_special_tokens=False)["input_ids"])


def run(repo: str, mode: str, data: Path = DATA, limit: int | None = None, forms=FORMS) -> dict:
    cases = read_jsonl(data / ("caption_cases.jsonl" if mode == "caption" else "cases.jsonl"))
    if mode == "consistency":
        cases = cases[:CONSISTENCY_CASES]
    if limit:
        cases = cases[:limit]
    suffix = {"direction": "", "consistency": "__consistency", "caption": "__caption"}[mode]
    runs = list(range(RUNS)) if mode == "consistency" else [None]

    torch.cuda.reset_peak_memory_stats() if torch.cuda.is_available() else None
    t0 = time.perf_counter()
    model = oc.load(repo)
    load_seconds = time.perf_counter() - t0

    note = {"repo": repo, "mode": mode, "load_seconds": round(load_seconds, 1), "forms": {},
            "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu",
            "decoding": "sampled, base model's generation settings, seed = run" if mode == "consistency" else "greedy"}
    for form in forms:
        path = data / f"pred_{reader_name(repo, form)}{suffix}.jsonl"
        done = {(r["id"], r.get("run")) for r in read_jsonl(path)}
        seconds, unparsed, written = [], 0, 0
        t_form = time.perf_counter()
        with path.open("a", encoding="utf-8", newline="\n") as f:
            for case in cases:
                for r in runs:
                    if (case["id"], r) in done:
                        continue
                    values = series(case, form)
                    if mode == "caption":
                        item, gen = oc.caption_sample(values), {"max_new_tokens": CAPTION_TOKENS}
                    else:
                        item, gen = oc.trend_sample(values), {"max_new_tokens": 20}
                    if mode == "consistency":
                        torch.manual_seed(r)
                        gen["do_sample"] = True
                    texts, secs = oc.generate(model, [item], **gen)
                    raw = texts[0]
                    if mode == "caption":
                        answer = raw.strip()
                    else:
                        choice = oc.parse_choice(raw)
                        answer = ANSWER.get(choice, raw.strip()[:80])
                        unparsed += choice is None
                    row = {"id": case["id"], "answer": answer, "raw": raw, "seconds": round(secs, 4),
                           "tokens": count_tokens(model, raw), "model": repo, "input": form}
                    if r is not None:
                        row["run"] = r
                    f.write(json.dumps(row, ensure_ascii=False) + "\n")
                    f.flush()
                    seconds.append(secs)
                    written += 1
        note["forms"][form] = {"file": path.name, "calls": written, "unparsed": unparsed,
                               "seconds_per_call": round(statistics.mean(seconds), 4) if seconds else None,
                               "wall_seconds": round(time.perf_counter() - t_form, 1)}
        print(f"{path.name}: {written} calls, {unparsed} unparsed, "
              f"{note['forms'][form]['seconds_per_call']} s per call, {note['forms'][form]['wall_seconds']} s in all")
    note["peak_gpu_mb"] = round(oc.peak_gpu_mb())
    extra = "_extra" if any(f in EXTRA_FORMS for f in forms) else ""
    (data / f"t4_{repo.split('/')[-1]}_{mode}{extra}.json").write_text(json.dumps(note, indent=1), encoding="utf-8", newline="\n")
    print(f"{repo}: load {load_seconds:.0f} s, peak GPU memory {note['peak_gpu_mb']} MB")
    return note


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--repo", required=True, help="a checkpoint that passed run 0; tsqa for direction, m4 for captions")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--consistency", action="store_true", help=f"first {CONSISTENCY_CASES} cases, {RUNS} sampled runs each")
    mode.add_argument("--caption", action="store_true", help="caption cases, free-text caption")
    ap.add_argument("--data", type=Path, default=DATA, help="folder with cases.jsonl; predictions are written there")
    ap.add_argument("--limit", type=int, help="only the first N cases (a trial run)")
    ap.add_argument("--forms", nargs="+", choices=FORMS + EXTRA_FORMS, default=list(FORMS),
                    help="input forms (default: the three fixed before the run)")
    args = ap.parse_args()
    run(args.repo, "consistency" if args.consistency else "caption" if args.caption else "direction",
        args.data, args.limit, args.forms)


if __name__ == "__main__":
    main()
