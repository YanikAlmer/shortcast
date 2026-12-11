"""Score the readers on the wastewater test files (reuses score.py's answer parser and metrics).

    python -m experiments.tslm.ww_score       # data/tslm/ww/ -> ww_results.json and the tables

Files in data/tslm/ww/:
    cases.jsonl, trend_cases.jsonl            from ww_cases.py
    pred_<reader>__<label>.jsonl              answers on cases.jsonl; <label> is ww_trend_now or cases_2w
    pred_<reader>__<label>__trend.jsonl       answers on trend_cases.jsonl
    baselines_preds.jsonl                     the code baselines' answers on every usable test case

Answers are read as in score.py: "(a)"/"a"/"flat"... -> flat, "(b)" -> rising, "(c)" -> falling; anything
else is a parse failure that counts as wrong. The last row per id wins. A reader for OpenTSLM writes the
same files with its own <reader> name (no "__" in it).
"""
from __future__ import annotations

import argparse
import collections
import json
import time
from pathlib import Path

from experiments.tslm.score import FAIL, by_id, cost, parse_answer, read_jsonl, summarise
from experiments.tslm.ww_cases import OUT_DIR

LABELS = ("ww_trend_now", "cases_2w")
FILES = {"main": "cases.jsonl", "trend": "trend_cases.jsonl"}
GROUPS = {"all": lambda c: "all", "virus": lambda c: c["virus"],
          "low_counts": lambda c: "low" if c["low_counts"] else "not_low"}


def prediction_files(d: Path) -> dict[tuple[str, str, str], Path]:
    """{(reader, label, file): path}"""
    out = {}
    for p in sorted(Path(d).glob("pred_*.jsonl")):
        parts = p.stem[len("pred_"):].split("__")
        if len(parts) < 2 or parts[1] not in LABELS:
            continue
        out[(parts[0], parts[1], "trend" if parts[2:] == ["trend"] else "main")] = p
    return out


def score(cases: dict[str, dict], preds: dict[str, dict], label: str) -> dict:
    covered = [i for i in cases if i in preds]
    answers = {i: parse_answer(preds[i].get("answer"), preds[i].get("raw")) for i in covered}
    res = {"cases": len(cases), "covered": len(covered)}
    for gname, key in GROUPS.items():
        buckets = collections.defaultdict(list)
        for i in covered:
            buckets[key(cases[i])].append((cases[i][label], answers[i]))
        res[gname] = {k: summarise(v) for k, v in sorted(buckets.items())}
    res["cost"] = cost(preds[i] for i in covered)
    return res


def majority(cases: dict[str, dict], label: str) -> dict[str, dict]:
    counts = collections.Counter(c[label] for c in cases.values())
    top = max(("flat", "rising", "falling"), key=lambda k: counts[k])
    return {i: {"id": i, "answer": top} for i in cases}


def score_all(d: Path) -> dict:
    d = Path(d)
    files = {f: by_id(read_jsonl(d / name)) for f, name in FILES.items() if (d / name).exists()}
    out: dict[str, dict] = {}
    for label in LABELS:
        for f, cases in files.items():
            out.setdefault(f"{label}|{f}", {})["majority class"] = score(cases, majority(cases, label), label)
    base = d / "baselines_preds.jsonl"
    if base.exists():
        rows = read_jsonl(base)
        for model in sorted({k for r in rows for k in r if k != "id"}):
            preds = {r["id"]: {"id": r["id"], "answer": r[model]} for r in rows if model in r}
            label = "ww_trend_now" if model == "LR WW (trend)" else "cases_2w"
            for f, cases in files.items():
                out[f"{label}|{f}"][model] = score(cases, preds, label)
    for (reader, label, f), path in prediction_files(d).items():
        if f in files:
            out.setdefault(f"{label}|{f}", {})[reader] = score(files[f], by_id(read_jsonl(path)), label)
    return out


def table(res: dict, key: str) -> str:
    rows = res.get(key, {})
    viruses = sorted({v for r in rows.values() for v in r["virus"]})
    head = "| Reader | macro-F1 all | " + " | ".join(viruses) + " | accuracy | cases | parse failures | s / case |"
    lines = [head, "|---" * (head.count("|") - 1) + "|"]
    for name, r in rows.items():
        a = r["all"].get("all")
        if not a:
            continue
        lines.append(f"| {name} | {a['macro_f1']:.2f} | "
                     + " | ".join(f"{r['virus'][v]['macro_f1']:.2f}" if v in r["virus"] else "-" for v in viruses)
                     + f" | {a['accuracy']:.2f} | {r['covered']}/{r['cases']} | {a['parse_failures']} "
                     + f"| {r['cost']['seconds_per_case'] if r['cost']['seconds_per_case'] is not None else '-'} |")
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dir", type=Path, default=OUT_DIR)
    args = ap.parse_args()
    t0 = time.perf_counter()
    res = score_all(args.dir)
    (args.dir / "ww_results.json").write_text(json.dumps(res, indent=1, ensure_ascii=False), encoding="utf-8")
    titles = {"cases_2w|main": "cases_2w on cases.jsonl (600, balanced over virus x cases_2w)",
              "ww_trend_now|trend": "ww_trend_now on trend_cases.jsonl (300, balanced over ww_trend_now)",
              "ww_trend_now|main": "ww_trend_now on cases.jsonl (600, as drawn for cases_2w; mostly flat)"}
    for key, title in titles.items():
        if key in res:
            print(f"\n{title}\n")
            print(table(res, key))
    print(f"\n{args.dir / 'ww_results.json'}  ({time.perf_counter() - t0:.2f} s)")


if __name__ == "__main__":
    main()
