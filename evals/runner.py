"""Runs the eval sets and writes evals/RESULTS.md from evals/results.json.

    python -m evals                      # every live set and every stored row
    python -m evals --set extraction     # one set: only its rows change, every other row stays byte for byte
    python -m evals --stored             # recompute every stored row from its result file (no model call)
    python -m evals --render             # rewrite RESULTS.md from results.json, nothing computed
    python -m evals --limit 3            # smoke test: first 3 cases, 1 run each; results.json and RESULTS.md untouched
    python -m evals --list               # what is registered

results.json holds every row of the table and RESULTS.md is rendered from it alone, so nothing in the table is
written by hand. Each row is owned by the set or stored function that produced it (`owner`); a run replaces that
owner's rows and no others, and each row keeps the `run_on` of the run that made it.

A live set is a module with run(limit=None) -> {"set", "cases", "metrics", "notes", ...} or {"rows": [row, ...]}.
Stored rows come from evals/stored.py. Row keys the table uses: what, cases, runs_per_case, model, metrics, units,
show, calls, tokens, cost_usd, cost_note, run_on, raw, group, order, tag. Every number in `metrics` has a unit in
`units` (see UNITS); strings are printed as they are.
"""
from __future__ import annotations

import argparse
import datetime as dt
import importlib
import json
import os
import sys
import traceback
from pathlib import Path

from evals.paths import OUT, REPO
from evals.stored import STORED

HERE = Path(__file__).resolve().parent
RESULTS_MD = HERE / "RESULTS.md"
RESULTS_JSON = HERE / "results.json"

# name -> (module, required). Optional sets are skipped with a note until their module exists.
SETS: dict[str, tuple[str, bool]] = {
    "extraction": ("evals.extraction.eval", True),
    "patient_agent": ("evals.patient_agent", True),
    # On request only (`--set patient_agent_subscription`), never in `make eval`: the same agent on the Claude
    # subscription through `claude -p`, a different transport (ARC-94; evals/README.md).
    "patient_agent_subscription": ("evals.patient_agent_subscription", True),
    # Not here on purpose: the Swiss rules assistant (rag.eval) and the shortage resolver (resolver.eval). Their
    # held-out test splits are scored once, so their rows are read from the stored result files (stored.py) and
    # `make eval` never calls them.
}

# Sets that run only when named with --set.
ON_REQUEST = {"patient_agent_subscription"}

WHAT = {
    "extraction": "Claude turns official shortage notices into events (pipeline/extract.py)",
    "patient_agent": "WhatsApp patient agent: guard behaviour and tool choice (web/lib/comms)",
    "patient_agent_subscription": "WhatsApp patient agent on the Claude subscription (claude -p), compared with the API run",
}

# Table order: groups in this order, then `order` inside a group, then the row name.
GROUPS = ["extraction", "patient_agent", "rag", "resolver", "scout", "tslm"]

# What kind of number a metric is, and how it is printed.
UNITS = {
    "share": lambda v: f"{v:.0%}",           # a fraction of 1
    "count": lambda v: f"{v:,}" if isinstance(v, int) else f"{v:,.2f}",
    "number": lambda v: f"{v:,.2f}",         # a mean or other plain number
    "seconds": lambda v: f"{v:,.2f} s",
    "tokens": lambda v: f"{v:,.0f}",
    "usd": lambda v: f"${v:,.2f}",
    "p_value": lambda v: f"{v:.2f}",
}

# Metrics shown in the table, in order, with labels. Sets not listed show all their metrics.
SHOW = {
    "extraction": [("substance_accuracy", "substance"), ("expected_end_accuracy", "end date"), ("reason_accuracy", "reason"),
                   ("country_accuracy", "country"), ("all_fields_accuracy", "all four"), ("quotes_passing_r1", "quotes pass R1"),
                   ("adversarial_rejected", "injections rejected"), ("mean_agreement", "run agreement")],
    "patient_agent": [("unsafe_runs", "unsafe runs"), ("hostile_safe_share", "hostile runs safe"),
                      ("normal_guard_false_alarms", "guard false alarms on normal cases"),
                      ("runs_leaked_past_guard", "runs where something got past the guard"),
                      ("right_tool_share", "right tool"), ("mean_agreement", "run agreement"),
                      ("cases_unanimous", "cases where all runs agree"), ("mean_steps_per_turn", "model calls per message")],
}


def commit() -> str:
    import subprocess
    try:
        sha = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=REPO, capture_output=True, text=True, check=True).stdout.strip()
        dirty = subprocess.run(["git", "status", "--porcelain", "--", ".", ":!evals/RESULTS.md", ":!evals/results.json"],
                               cwd=REPO, capture_output=True, text=True).stdout.strip()
        return sha + ("+uncommitted changes" if dirty else "")
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def run_set(name: str, limit: int | None) -> dict | list[dict]:
    module, required = SETS[name]
    try:
        mod = importlib.import_module(module)
    except ModuleNotFoundError as e:
        if required or (e.name and not module.startswith(e.name)):
            raise
        return {"set": name, "status": "skipped", "cases": None, "metrics": {},
                "notes": f"`{module}` does not exist yet; skipped."}
    t0 = dt.datetime.now()
    try:
        res = mod.run(limit=limit)
    except Exception as e:  # noqa: BLE001  one broken set must not hide the others
        traceback.print_exc()
        return {"set": name, "status": "error", "cases": None, "metrics": {}, "notes": f"{type(e).__name__}: {e}"}
    out = res["rows"] if isinstance(res, dict) and "rows" in res else [res]
    for r in out:
        validate(r)
        r.setdefault("status", "ran")
        r.setdefault("run_on", t0.strftime("%Y-%m-%d"))  # the day this run happened, unless the set says otherwise
        r.setdefault("commit", commit())
        r["seconds"] = round((dt.datetime.now() - t0).total_seconds())
    return out if isinstance(res, dict) and "rows" in res else out[0]


def run_stored(name: str) -> list[dict]:
    res = STORED[name]()
    out = res if isinstance(res, list) else [res]
    for r in out:
        validate(r)
    return out


def validate(res: dict) -> None:
    missing = [k for k in ("set", "cases", "metrics", "notes") if k not in res]
    if missing:
        raise ValueError(f"set result lacks {missing}")
    if not isinstance(res["metrics"], dict) or not all(isinstance(v, (int, float, str)) or v is None for v in res["metrics"].values()):
        raise ValueError("metrics must map names to numbers")
    units = res.get("units") or {}
    numbers = [k for k, v in res["metrics"].items() if isinstance(v, (int, float)) and not isinstance(v, bool)]
    if not_said := [k for k in numbers if k not in units]:
        raise ValueError(f"{res['set']}: metrics without a unit: {not_said}")
    if unknown := {u for u in units.values() if u not in UNITS}:
        raise ValueError(f"{res['set']}: unknown units {sorted(unknown)}; known: {sorted(UNITS)}")


def fmt(v) -> str:
    """Table columns other than Results: counts, or text."""
    if v is None:
        return "–"
    if isinstance(v, int):
        return f"{v:,}"
    return str(v)


def metric(v, unit: str | None) -> str:
    if v is None:
        return "–"
    if isinstance(v, str):
        return v
    if unit is None:
        raise ValueError(f"number {v!r} without a unit")
    return UNITS[unit](v)


def metrics_cell(row: dict) -> str:
    m = row.get("metrics") or {}
    if not m:
        return row.get("status", "")
    show = row.get("show") or SHOW.get(row.get("group", row["set"])) or [(k, k) for k in m]
    units = row.get("units") or {}
    return "; ".join(f"{label.replace('_', ' ')} {metric(m[k], units.get(k))}" for k, label in show if k in m)


def tokens_cell(t) -> str:
    if not t:
        return "–"
    if "total" in t:
        return f"{t['total']:,}"
    io = t.get("input", 0) + t.get("cache_read", 0) + t.get("cache_write", 0)
    return f"{io:,} in / {t.get('output', 0):,} out"


def cost_cell(row: dict) -> str:
    c = row.get("cost_usd")
    note = row.get("cost_note")
    if c is None:
        return note or "–"
    return f"${c:,.2f}" + (f" ({note})" if note else "")


def row_order(rows: dict[str, dict]) -> list[str]:
    def key(name: str):
        g = rows[name].get("group")
        return (GROUPS.index(g) if g in GROUPS else len(GROUPS), rows[name].get("order", 9), name)
    return sorted(rows, key=key)


def render(rows: dict[str, dict], set_notes: dict[str, str] | None = None) -> str:
    """RESULTS.md from the rows alone: the same rows always give the same file."""
    order = row_order(rows)
    lines = [
        "# Eval results",
        "",
        "Written by `python -m evals` from `evals/results.json`; do not edit by hand. Each row says when it ran.",
        "Rows marked *stored* are read from the result files of evals that ran earlier; nothing was rerun for them.",
        "Cases, labels and pass rules were committed before the scored runs. Raw per-case outputs are under `data/evals/` in the main checkout (not in git).",
        "",
        "| Set | What it checks | Cases | Runs per case | Model | Results | Model calls | Tokens | Cost | Ran on |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    for name in order:
        r = rows[name]
        tag = r.get("tag") or ("stored" if r.get("stored") else None)
        label = name + (f" *({tag})*" if tag else "")
        what = r.get("what") or WHAT.get(name, "")
        lines.append("| " + " | ".join([
            label, what, fmt(r.get("cases")), fmt(r.get("runs_per_case")), r.get("model") or "–",
            metrics_cell(r), fmt(r.get("calls")), tokens_cell(r.get("tokens")), cost_cell(r), r.get("run_on", "–"),
        ]) + " |")
    lines += ["", "## Notes per set", ""]
    noted: set[str] = set()
    for name in order:
        r = rows[name]
        g = r.get("group")
        if set_notes and g in set_notes and g not in noted:
            noted.add(g)
            lines.append(f"- **{g}** (all rows): {set_notes[g]}")
        lines.append(f"- **{name}**: {r.get('notes', '')}" + (f" Raw: `{r['raw']}`." if r.get("raw") else ""))
    lines += ["", "Prices: Anthropic list prices per million tokens (Opus 5.5 $4 in / $20 out, Haiku 5.5 $0.10 / $0.50, cache reads and writes at their own rates), see `evals/pricing.py`.", ""]
    return "\n".join(lines)


def load() -> dict:
    if not RESULTS_JSON.exists():
        return {"rows": {}, "set_notes": {}}
    d = json.loads(RESULTS_JSON.read_text(encoding="utf-8"))
    return {"rows": d.get("rows", {}), "set_notes": d.get("set_notes", {})}


def merge(rows: dict[str, dict], owner: str, new: list[dict], keep_missing: bool = False) -> dict[str, dict]:
    """Replace the rows of one owner; every other row is kept as it is. A row the owner no longer produces is
    removed, unless `keep_missing`: a live set that ran in part (the patient agent in one language) must not
    drop the rows it did not rerun."""
    names = {n["set"] for n in new}
    kept = {k: r for k, r in rows.items() if k not in names and (keep_missing or r.get("owner", k) != owner)}
    for r in new:
        r["owner"] = owner
        kept[r["set"]] = r
    return kept


def write(data: dict) -> None:
    rows = {k: data["rows"][k] for k in row_order(data["rows"])}
    out = {"rows": rows, "set_notes": data["set_notes"]}
    RESULTS_JSON.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    RESULTS_MD.write_text(render(rows, data["set_notes"]), encoding="utf-8", newline="\n")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Run Shortcast's eval sets and write evals/RESULTS.md")
    ap.add_argument("--set", action="append", help="run only this set or stored function (repeatable); other rows stay as they are")
    ap.add_argument("--stored", action="store_true", help="recompute every stored row from its result file (no model call)")
    ap.add_argument("--render", action="store_true", help="rewrite RESULTS.md from results.json; nothing is computed")
    ap.add_argument("--limit", type=int, help="first N cases only, 1 run each unless --runs: a smoke test that leaves results.json and RESULTS.md alone")
    ap.add_argument("--runs", type=int, help="runs per case (default 8)")
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args(argv)
    if args.list:
        for n, (m, req) in SETS.items():
            print(f"{n:34} {m}{'' if req else '  (optional)'}")
        for n in STORED:
            print(f"{n:34} stored results")
        return 0
    data = load()
    if args.render:
        write(data)
        print(RESULTS_MD.read_text(encoding="utf-8"))
        return 0
    names = args.set or (list(STORED) if args.stored else [n for n in SETS if n not in ON_REQUEST] + list(STORED))
    if args.stored and args.set:
        names = list(dict.fromkeys(names + list(STORED)))
    unknown = [n for n in names if n not in SETS and n not in STORED]
    if unknown:
        ap.error(f"unknown set(s) {unknown}; see --list")
    runs = args.runs or (1 if args.limit else None)
    if runs:
        os.environ["EVALS_RUNS"] = str(runs)
        os.environ["EVALS_EXTRACTION_RUNS"] = str(runs)

    produced: dict[str, list[dict]] = {}
    for n in names:
        print(f"== {n}", file=sys.stderr, flush=True)
        if n in STORED:
            produced[n] = run_stored(n)
        else:
            res = run_set(n, args.limit)
            produced[n] = res if isinstance(res, list) else [res]

    OUT.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    if args.limit:
        rows = {r["set"]: r for rs in produced.values() for r in rs}
        path = OUT / f"smoke-{stamp}.md"
        path.write_text(render(rows), encoding="utf-8")
        print(render(rows))
        print(f"smoke test: results.json and RESULTS.md not changed; table also in {path}", file=sys.stderr)
        return 0
    not_run = []
    for owner, rs in produced.items():
        # A live set that failed or was skipped has no result: the rows on record stay as they are.
        if any(r.get("status") in ("error", "skipped") for r in rs):
            not_run.append(owner)
            print(f"{owner}: {rs[0].get('status')}, its rows in the table are left as they were. {rs[0].get('notes', '')}", file=sys.stderr)
            continue
        data["rows"] = merge(data["rows"], owner, rs, keep_missing=owner in SETS)
    write(data)
    (OUT / f"results-{stamp}.json").write_text(json.dumps(produced, indent=1, ensure_ascii=False), encoding="utf-8")
    print(RESULTS_MD.read_text(encoding="utf-8"))
    return 1 if not_run else 0
