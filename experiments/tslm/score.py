"""Score every reader's prediction files against the case labels (opentslm-plan.md, task T5).

    python -m experiments.tslm.score                                   # data/tslm/ -> data/tslm/results.json
    python -m experiments.tslm.score --dir experiments/tslm/fixtures   # the made-up test files

Input, in one directory:
    cases.jsonl, caption_cases.jsonl        from experiments.tslm.cases
    pred_<reader>.jsonl                     direction answers, one row per case: id, answer, raw, seconds, tokens
    pred_<reader>__consistency.jsonl        the same plus `run` (0..7), for the 50-case subset
    pred_<reader>__caption.jsonl            `answer` is the caption text

A direction answer is read from `answer`, else from `raw`: "a"/"(a)", "constant"/"flat" -> flat,
"b"/"upward"/"rising" -> rising, "c"/"downward"/"falling" -> falling. Anything else is a parse failure:
it counts as wrong and is reported. A file may cover only part of the cases (a checkpoint cut to 150);
it is scored on the cases it covers and its coverage is reported. If an id appears twice (a resumed
run), the last row wins.
"""
from __future__ import annotations

import argparse
import collections
import json
import re
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data" / "tslm"
CLASSES = ("rising", "flat", "falling")
TARGETS = ("recent", "window")
FAIL = "unparsed"
LETTER = {"a": "flat", "b": "rising", "c": "falling"}
WORDS = {"flat": ("constant", "flat", "stagnant"), "rising": ("upward", "rising", "increasing"),
         "falling": ("downward", "falling", "decreasing")}


# ---------- reading ----------

def read_jsonl(path: Path) -> list[dict]:
    with Path(path).open(encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def by_id(rows: list[dict]) -> dict[str, dict]:
    return {r["id"]: r for r in rows}   # last row wins


def parse_answer(answer, raw=None) -> str:
    """Direction from a structured answer, else the first (a), (b) or (c) in the raw text."""
    if isinstance(answer, str):
        a = answer.strip().lower().strip("().: ")
        if a in LETTER:
            return LETTER[a]
        for cls, words in WORDS.items():
            if a in words:
                return cls
    if isinstance(raw, str):
        m = re.search(r"\(([abc])\)", raw.lower())
        if m:
            return LETTER[m.group(1)]
    return FAIL


def prediction_files(d: Path) -> dict[str, dict[str, Path]]:
    """{reader: {"direction" | "consistency" | "caption": path}}"""
    out: dict[str, dict[str, Path]] = collections.defaultdict(dict)
    for p in sorted(Path(d).glob("pred_*.jsonl")):
        name = p.stem[len("pred_"):]
        reader, _, kind = name.partition("__")
        out[reader][kind or "direction"] = p
    return dict(out)


# ---------- direction ----------

def confusion(pairs: list[tuple[str, str]]) -> dict[str, dict[str, int]]:
    """{true: {predicted: count}}; predicted includes FAIL."""
    m = {t: {p: 0 for p in CLASSES + (FAIL,)} for t in CLASSES}
    for t, p in pairs:
        m[t][p] += 1
    return m


def macro_f1(pairs: list[tuple[str, str]]) -> float:
    """Mean F1 over the classes that occur as label or answer. A parse failure is a miss for its true
    class and a hit for none. A class that never occurs is left out, so a partial file is not punished
    for a class its cases happen to lack."""
    f1s = []
    for c in CLASSES:
        tp = sum(t == c and p == c for t, p in pairs)
        fp = sum(t != c and p == c for t, p in pairs)
        fn = sum(t == c and p != c for t, p in pairs)
        if tp + fp + fn:
            f1s.append(2 * tp / (2 * tp + fp + fn))
    return sum(f1s) / len(f1s) if f1s else 0.0


def summarise(pairs: list[tuple[str, str]]) -> dict:
    n = len(pairs)
    return {"n": n,
            "accuracy": round(sum(t == p for t, p in pairs) / n, 4) if n else None,
            "macro_f1": round(macro_f1(pairs), 4) if n else None,
            "parse_failures": sum(p == FAIL for _, p in pairs),
            "confusion": confusion(pairs)}


GROUPS = {"all": lambda c: "all", "country": lambda c: c["country"], "pathogen": lambda c: f"{c['country']}/{c['pathogen']}",
          "low_counts": lambda c: f"{c['country']}/{'low' if c['low_counts'] else 'not_low'}"}


def score_direction(cases: dict[str, dict], preds: dict[str, dict], targets=TARGETS) -> dict:
    covered = [i for i in cases if i in preds]
    answers = {i: parse_answer(preds[i].get("answer"), preds[i].get("raw")) for i in covered}
    out = {"cases": len(cases), "covered": len(covered), "coverage": round(len(covered) / max(len(cases), 1), 4),
           "covered_by_country": dict(collections.Counter(cases[i]["country"] for i in covered)),
           "unknown_ids": sorted(set(preds) - set(cases)), "targets": {}}
    for target in targets:
        res = {}
        for gname, key in GROUPS.items():
            buckets = collections.defaultdict(list)
            for i in covered:
                buckets[key(cases[i])].append((cases[i][target], answers[i]))
            res[gname] = {k: summarise(v) for k, v in sorted(buckets.items())}
        out["targets"][target] = res
    out["cost"] = cost(preds[i] for i in covered)
    return out


def majority_preds(cases: dict[str, dict], target: str) -> dict[str, dict]:
    """The majority-class baseline for one label: always the most common class (ties: flat, rising, falling)."""
    counts = collections.Counter(c[target] for c in cases.values())
    top = max(("flat", "rising", "falling"), key=lambda k: counts[k])
    return {i: {"id": i, "answer": top} for i in cases}


def cost(rows) -> dict:
    rows = list(rows)
    secs = [r["seconds"] for r in rows if isinstance(r.get("seconds"), (int, float))]
    toks = [_tokens(r.get("tokens")) for r in rows]
    toks = [t for t in toks if t is not None]
    return {"seconds_per_case": round(statistics.mean(secs), 3) if secs else None,
            "tokens_per_case": round(statistics.mean(toks), 1) if toks else None,
            "tokens_total": sum(toks) if toks else None}


def _tokens(t) -> int | None:
    if isinstance(t, (int, float)):
        return int(t)
    if isinstance(t, dict):
        return int(sum(v for v in t.values() if isinstance(v, (int, float))))
    return None


# ---------- consistency ----------

def score_consistency(rows: list[dict]) -> dict:
    """Per case, the share of runs that give the case's most common answer; averaged over cases."""
    runs = collections.defaultdict(list)
    for r in rows:
        runs[r["id"]].append(parse_answer(r.get("answer"), r.get("raw")))
    shares = [collections.Counter(a).most_common(1)[0][1] / len(a) for a in runs.values()]
    return {"cases": len(runs), "runs_per_case": round(statistics.mean(len(a) for a in runs.values()), 2) if runs else 0,
            "agreement": round(statistics.mean(shares), 4) if shares else None,
            "all_runs_agree": round(sum(s == 1 for s in shares) / len(shares), 4) if shares else None,
            "parse_failures": sum(a.count(FAIL) for a in runs.values())}


# ---------- captions ----------

DIRECTION_WORDS = {
    "rising": r"increas\w*|ris(?:e|es|ing)|rose|upward|grow\w*|climb\w*|surg\w*|went up|goes up|going up",
    "falling": r"decreas\w*|declin\w*|fall\w*|fell|drop\w*|downward|decay\w*|went down|goes down|going down",
    "flat": r"stable|flat|constant|steady|plateau\w*|unchanged|level(?:s|led)? off|no (?:clear|significant) (?:trend|change)",
}
_NUM = re.compile(r"(?<![\w.])-?\d{1,3}(?:[,'’ ]\d{3})+(?:\.\d+)?(?![\w])|(?<![\w.])-?\d+(?:\.\d+)?(?![\w])")


def caption_direction(text: str) -> str | None:
    """The direction word that comes last in the caption, which is where a caption ends up describing
    the latest weeks. None when the caption has no direction word."""
    last, where = None, -1
    for cls, pat in DIRECTION_WORDS.items():
        for m in re.finditer(rf"\b(?:{pat})\b", text.lower()):
            if m.start() > where:
                last, where = cls, m.start()
    return last


def caption_numbers(text: str) -> list[float]:
    """Every number written in the caption ("1,234" and "1 234" are one number)."""
    out = []
    for m in _NUM.finditer(text):
        s = re.sub(r"[,'’ ]", "", m.group(0))
        out.append(float(s))
    return out


def invented_numbers(text: str, case: dict) -> list[float]:
    """Numbers in the caption that are not a value of the case's 64-week window."""
    known = {float(v) for v in case["w64"]}
    return [x for x in caption_numbers(text) if x not in known]


def score_captions(cases: dict[str, dict], preds: dict[str, dict]) -> dict:
    covered = [i for i in cases if i in preds and isinstance(preds[i].get("answer"), str)]
    rows = []
    for i in covered:
        text = preds[i]["answer"]
        d = caption_direction(text)
        inv = invented_numbers(text, cases[i])
        rows.append({"id": i, "direction": d, "direction_ok": d == cases[i]["recent"], "invented": inv})
    n = len(rows)
    return {"cases": len(cases), "covered": n,
            "direction_ok": round(sum(r["direction_ok"] for r in rows) / n, 4) if n else None,
            "no_direction_word": sum(r["direction"] is None for r in rows),
            "no_invented_number": round(sum(not r["invented"] for r in rows) / n, 4) if n else None,
            "both_ok": round(sum(r["direction_ok"] and not r["invented"] for r in rows) / n, 4) if n else None,
            "per_case": rows, "cost": cost(preds[i] for i in covered)}


# ---------- report ----------

def score_all(d: Path) -> dict:
    d = Path(d)
    cases = by_id(read_jsonl(d / "cases.jsonl"))
    cap_path = d / "caption_cases.jsonl"
    cap_cases = by_id(read_jsonl(cap_path)) if cap_path.exists() else {}
    files = prediction_files(d)
    results = {"dir": str(d), "readers": {}}
    majority = None   # one row: against each label, always that label's most common class
    for target in TARGETS:
        one = score_direction(cases, majority_preds(cases, target), targets=(target,))
        if majority is None:
            majority = one
        else:
            majority["targets"].update(one["targets"])
    results["readers"]["majority class"] = {"direction": majority}
    for reader, kinds in files.items():
        r = results["readers"].setdefault(reader, {})
        if "direction" in kinds:
            r["direction"] = score_direction(cases, by_id(read_jsonl(kinds["direction"])))
        if "consistency" in kinds:
            r["consistency"] = score_consistency(read_jsonl(kinds["consistency"]))
        if "caption" in kinds:
            r["caption"] = score_captions(cap_cases, by_id(read_jsonl(kinds["caption"])))
    return results


def _f(x, pct=False) -> str:
    if x is None:
        return "-"
    return f"{100 * x:.0f}%" if pct else f"{x:.2f}"


def _cell(direction: dict, target: str, country: str) -> str:
    t = direction["targets"].get(target)
    if not t:
        return "-"
    s = t["country"].get(country)
    return _f(s["macro_f1"]) if s else "-"


def table(results: dict) -> str:
    head = ("| Reader | F1 recent FI | F1 recent CH | F1 window FI | F1 window CH | Cases | Parse failures "
            "| Consistency | s / case | Tokens / case |")
    lines = [head, "|---" * (head.count("|") - 1) + "|"]
    for reader, r in results["readers"].items():
        d = r.get("direction")
        if not d:
            continue
        fails = next(iter(d["targets"].values()))["all"]["all"]["parse_failures"]   # same answers for every target
        cons = r.get("consistency", {}).get("agreement")
        cov = f"{d['covered']}/{d['cases']}"
        lines.append(f"| {reader} | {_cell(d, 'recent', 'FI')} | {_cell(d, 'recent', 'CH')} | {_cell(d, 'window', 'FI')} "
                     f"| {_cell(d, 'window', 'CH')} | {cov} | {fails} | {_f(cons, pct=True)} "
                     f"| {_f(d['cost']['seconds_per_case'])} | {d['cost']['tokens_per_case'] or '-'} |")
    return "\n".join(lines)


def low_counts_table(results: dict) -> str:
    keys = ["FI/not_low", "FI/low", "CH/not_low", "CH/low"]
    lines = ["| Reader (F1 against recent) | " + " | ".join(keys) + " |", "|---" * (len(keys) + 1) + "|"]
    for reader, r in results["readers"].items():
        t = (r.get("direction") or {}).get("targets", {}).get("recent")
        if not t:
            continue
        lines.append(f"| {reader} | " + " | ".join(_f(t["low_counts"][k]["macro_f1"]) if k in t["low_counts"] else "-"
                                                    for k in keys) + " |")
    return "\n".join(lines)


def caption_table(results: dict) -> str:
    lines = ["| Reader | Captions | Direction right | No invented number | Both | No direction word |",
             "|---|---|---|---|---|---|"]
    for reader, r in results["readers"].items():
        c = r.get("caption")
        if c:
            lines.append(f"| {reader} | {c['covered']}/{c['cases']} | {_f(c['direction_ok'], True)} "
                         f"| {_f(c['no_invented_number'], True)} | {_f(c['both_ok'], True)} | {c['no_direction_word']} |")
    return "\n".join(lines) if len(lines) > 2 else ""


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dir", type=Path, default=DATA, help="cases and pred_*.jsonl (default data/tslm)")
    ap.add_argument("--out", type=Path, default=DATA / "results.json")
    args = ap.parse_args()
    t0 = time.perf_counter()
    if not (args.dir / "cases.jsonl").exists():
        sys.exit(f"{args.dir / 'cases.jsonl'} missing: run python -m experiments.tslm.cases")
    results = score_all(args.dir)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(results, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"Direction (macro-F1; cases scored / cases; consistency = mean share of runs giving the modal answer)\n")
    print(table(results))
    print("\nBy low_counts\n")
    print(low_counts_table(results))
    cap = caption_table(results)
    if cap:
        print("\nCaptions, checked in code\n")
        print(cap)
    print(f"\n{args.out}  ({time.perf_counter() - t0:.2f} s)")


if __name__ == "__main__":
    main()
