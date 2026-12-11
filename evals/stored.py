"""Rows for evals that already exist, read from their stored result files. Nothing here calls a model or reruns
anything. A missing file gives a "not available" row; numbers are never copied from a README.

Each function returns one row or a list of rows. A row gives its place in the table (`group`, `order`), the kind of
every number in `metrics` (`units`: share, count, number, seconds, tokens, usd, p_value; strings need none) and the
day the eval ran (`run_on`), taken from the result itself: a date in the file, the timestamp in the run's folder
name, or, for files that carry neither, the file's modification day. `python -m evals --stored` recomputes them all."""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

from evals.paths import DATA, MAIN, REPO


def _missing(name: str, what: str, paths: list[Path]) -> dict:
    gone = [_rel(p) for p in paths if not p.exists()]
    return {"set": name, "status": "not available", "what": what, "cases": None, "metrics": {},
            "notes": "result file missing: " + ", ".join(gone), "stored": True}


def _rel(p: Path) -> str:
    """The path from the main checkout: RESULTS.md is public and must not show a local folder."""
    for base in (MAIN, REPO):
        try:
            return p.relative_to(base).as_posix()
        except ValueError:
            pass
    return p.name


def _stamp(paths: list[Path]) -> str:
    return max(dt.datetime.fromtimestamp(p.stat().st_mtime) for p in paths).strftime("%Y-%m-%d")


def _dir_date(d: Path) -> str:
    """The day in a run folder named like 20261207-172834-…"""
    return dt.datetime.strptime(d.name[:8], "%Y%m%d").strftime("%Y-%m-%d")


def _shares(metrics: dict) -> dict:
    return {k: "share" for k, v in metrics.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}


def _jsonl(p: Path) -> list[dict]:
    return [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]


def scout() -> dict:
    """Early-warning scout agent, Gate B (early_warning/scout_eval.py): does it flag more real cases than controls?"""
    d = DATA / "ch" / "early_warning"
    files = [d / "scout_runs.jsonl", d / "scout_cases.jsonl", d / "scout_stability.jsonl"]
    what = "Scout agent, Gate B: flags real shortages 30 days early more often than matched controls?"
    if not all(p.exists() for p in files):
        return _missing("scout_gate_b", what, files)
    from early_warning import scout_eval as E
    rows, cases = _jsonl(files[0]), _jsonl(files[1])
    s = E.summarise(rows, cases)
    main = s["gate_b"]["all_72"]["not_aggregator"]
    no_open = s["gate_b"]["no_open_41"]["not_aggregator"]
    stab = E.stability(_jsonl(files[2]))
    c = s["costs"]["all"]
    return {
        "set": "scout_gate_b", "group": "scout", "order": 0, "units": {"mcnemar_p": "p_value", "mean_steps": "number"},
        "what": what, "stored": True, "cases": len(cases), "status": "stored",
        "metrics": {"real_flagged": f"{main['real_flagged']}/{main['pairs']}", "control_flagged": f"{main['control_flagged']}/{main['pairs']}",
                    "mcnemar_p": round(main["p_two_sided"], 2),
                    "no_open_report_real_vs_control": f"{no_open['real_flagged']} vs {no_open['control_flagged']} of {no_open['pairs']}",
                    "stability_unanimous_cases": f"{stab['not_aggregator']['unanimous_cases']}/{stab['cases']}",
                    "mean_steps": c["mean_steps"]},
        "notes": "Main flag (fresh event from a non-aggregator source). Gate B failed: no more flags on real cases than controls.",
        "model": rows[0].get("model") if rows else None, "runs_per_case": 1, "calls": sum(r.get("steps_used", 0) for r in rows),
        "tokens": {"total": sum(r.get("tokens", 0) for r in rows)}, "cost_usd": c["notional_cost_usd_total"],
        "cost_note": "notional: ran on the Claude subscription", "run_on": _stamp(files),
        "raw": ", ".join(_rel(p) for p in files),
    }


def explainer() -> dict:
    """The same agent as explainer of a listed shortage (early_warning/scout_explain_eval.py)."""
    p = DATA / "ch" / "early_warning" / "explain_summary.json"
    runs = DATA / "ch" / "early_warning" / "explain_runs.jsonl"
    what = "Scout as explainer: checked cause and return date for a shortage BWL already lists"
    if not p.exists():
        return _missing("scout_explainer", what, [p])
    a = json.loads(p.read_text(encoding="utf-8"))["all"]
    rows = _jsonl(runs) if runs.exists() else []
    sh = lambda k: f"{a[k]['k']}/{a[k]['n']}"  # noqa: E731
    return {
        "set": "scout_explainer", "group": "scout", "order": 1, "units": {}, "what": what, "stored": True, "status": "stored", "cases": a["real_with_checked_cause"]["n"] * 2,
        "metrics": {"real_with_checked_cause": sh("real_with_checked_cause"), "real_with_checked_return": sh("real_with_checked_return"),
                    "control_with_any_checked_claim": sh("control_with_any_checked_claim"),
                    "claims_kept_of_proposed": f"{a['claims_kept']['real'] + a['claims_kept']['control']}/{a['claims_proposed']['real'] + a['claims_proposed']['control']}"},
        "notes": "Honest but mostly empty: almost never invents, almost never finds a checked cause.",
        "model": rows[0].get("model") if rows else None, "runs_per_case": 1,
        "calls": sum(r.get("steps_used", 0) for r in rows) if rows else None,
        "tokens": {"total": sum(r.get("tokens", 0) for r in rows)} if rows else None,
        "cost_usd": round(sum(r.get("cost_usd", 0) for r in rows), 2) if rows else None,
        "cost_note": "notional: ran on the Claude subscription", "run_on": _stamp([p]), "raw": _rel(p),
    }


def tslm() -> dict:
    """Illness-curve readers (experiments/tslm/score.py): direction of the next weeks, 600 cases, 3 classes."""
    p = DATA / "tslm" / "results.json"
    what = "Illness-curve direction (rising/flat/falling), Claude vs OpenTSLM readers, 600 cases"
    if not p.exists():
        return _missing("tslm_flu", what, [p])
    readers = json.loads(p.read_text(encoding="utf-8"))["readers"]
    acc = {k: v["direction"]["targets"]["recent"]["all"]["all"]["accuracy"] for k, v in readers.items()}
    best_ot = max((k for k in acc if k.startswith("opentslm")), key=acc.get, default=None)
    cons = readers.get("claude-haiku-5-5-w16", {}).get("consistency", {})
    return _with_share_units({
        "set": "tslm_flu", "group": "tslm", "order": 0, "what": what, "stored": True, "status": "stored", "cases": 600,
        "metrics": {"majority_class": acc.get("majority class"), "claude_haiku": acc.get("claude-haiku-5-5-w16"),
                    "claude_opus": acc.get("claude-opus-5-5-w16"), f"best_opentslm ({best_ot})": acc.get(best_ot),
                    "haiku_8run_agreement": cons.get("agreement")},
        "notes": "Accuracy on the 'recent' target. OpenTSLM off the shelf is near the majority class.",
        "model": "claude-haiku-5-5, claude-opus-5-5, OpenTSLM Llama 1B", "runs_per_case": "1 (8 on 50 consistency cases)",
        "calls": None, "tokens": None, "cost_usd": None, "cost_note": "Claude subscription (print mode); OpenTSLM local GPU",
        "run_on": _stamp([p]), "raw": _rel(p),
    })


def _with_share_units(row: dict) -> dict:
    row["units"] = _shares(row["metrics"])
    return row


def tslm_wastewater() -> dict:
    """Wastewater + cases readers (experiments/tslm/ww_score.py), 2-week case direction."""
    p = DATA / "tslm" / "ww" / "ww_results.json"
    what = "Case direction in 2 weeks from cases and wastewater: baselines, Claude, OpenTSLM fine-tuned"
    if not p.exists():
        return _missing("tslm_wastewater", what, [p])
    r = json.loads(p.read_text(encoding="utf-8"))["cases_2w|main"]
    acc = {k: v["all"]["all"]["accuracy"] for k, v in r.items() if v.get("all", {}).get("all")}
    best_ft = max((k for k in acc if k.startswith("opentslm-ft")), key=acc.get, default=None)
    return _with_share_units({
        "set": "tslm_wastewater", "group": "tslm", "order": 1, "what": what, "stored": True, "status": "stored", "cases": r.get("majority class", {}).get("cases"),
        "metrics": {"majority_class": acc.get("majority class"), "logreg_cases": acc.get("LR cases"),
                    "claude_opus_both": acc.get("claude-opus-5-5-both"), f"best_opentslm_ft ({best_ft})": acc.get(best_ft)},
        "notes": "Accuracy, main test set.",
        "model": "claude-haiku-5-5, claude-opus-5-5, OpenTSLM Llama 1B (fine-tuned)", "runs_per_case": 1,
        "calls": None, "tokens": None, "cost_usd": None, "cost_note": "Claude subscription; OpenTSLM local GPU",
        "run_on": _stamp([p]), "raw": _rel(p),
    })


RAG_RESULTS = REPO / "rag" / "evalset" / "results"
RAG_METRICS = ("hit_at_5", "unanswerable_refused", "answerable_answered", "answers_supported")


def _rag(name: str, file: str, what: str, models: str, ran_on: str | None) -> dict:
    """One held-out set of the Swiss rules assistant (rag/eval.py), from its result file in the repo.

    These sets are scored once (rag/evalset/PASS_RULE.md). `make eval` therefore never calls rag.eval: running
    it would score a held-out set a second time. The date is the one the run wrote into its file; round 1's
    file has none, so its date is given here."""
    p = RAG_RESULTS / file
    if not p.exists():
        return _missing(name, what, [p])
    d = json.loads(p.read_text(encoding="utf-8"))
    m, used = d["metrics"], d.get("usage") or {}
    verdict = {True: "passed", False: "not passed"}.get(d.get("passed"), "not a full run")
    bars = d.get("pass_rule") or {}
    return {
        "set": name, "group": "rag", "order": int(name[len("rag_round")]), "what": what, "stored": True, "status": "stored",
        "cases": d["cases"], "metrics": {"pass_rule": verdict, **{k: m.get(k) for k in RAG_METRICS}},
        "units": {k: "share" for k in RAG_METRICS},
        "notes": f"Scored once, on {d.get('run_on') or ran_on}; not rerun for this table. Bars: "
                 + ", ".join(f"{k} at least {bars[k]:.2f}" for k in RAG_METRICS if k in bars) + ". " + d.get("notes", ""),
        "model": models, "runs_per_case": "1 (scored once)", "calls": used.get("calls"),
        "tokens": {"total": used["tokens_total"]} if used.get("tokens_total") else None, "cost_usd": None,
        "cost_note": "Claude subscription (print mode)", "run_on": d.get("run_on") or ran_on, "raw": _rel(p),
    }


def rag_round1_test() -> dict:
    return _rag("rag_round1_test", "round1_test.json",
                "Swiss rules assistant, round 1 held-out questions (written by its builder): retrieval and cited answers",
                "claude-sonnet-5-5 answers, claude-opus-5-5 judges", "2026-12-07")


def rag_round2_test() -> dict:
    return _rag("rag_round2_test", "round2_test.json",
                "Swiss rules assistant, round 2 held-out questions (written by the coordinating thread): retrieval, "
                "cited answers, conditions kept",
                "claude-haiku-5-5 picks sources, claude-sonnet-5-5 answers and checks conditions, claude-opus-5-5 judges", None)


EXTRACTION_BEFORE = DATA / "evals" / "extraction" / "20261207-165212"


def extraction_before_arc67() -> dict:
    """The first extraction run (before the ARC-67 prompt and code changes), from its run folder."""
    from evals.extraction.eval import UNITS
    from evals.pricing import cost
    d = EXTRACTION_BEFORE
    files = [d / "summary.json", d / "runs.jsonl"]
    what = "Claude turns official shortage notices into events (pipeline/extract.py): first run, before the ARC-67 changes"
    if not all(p.exists() for p in files):
        return _missing("extraction_before_arc67", what, files) | {"group": "extraction", "order": 1}
    summary = json.loads(files[0].read_text(encoding="utf-8"))["summary"]
    runs = _jsonl(files[1])
    tokens = {k: sum(r["tokens"][k] for r in runs) for k in ("input", "output", "cache_read", "cache_write")}
    model = next(c["model"] for r in runs for c in r["calls"])
    metrics = {k: v for k, v in summary.items() if k != "by_lang"} | {"errors": sum(1 for r in runs if r.get("error"))}
    by_lang = "; ".join(f"{k} substance {v['substance']:.0%}, end {v['expected_end']:.0%}, reason {v['kind']:.0%}"
                        for k, v in summary["by_lang"].items())
    return {
        "set": "extraction_before_arc67", "group": "extraction", "order": 1, "stored": True, "status": "stored",
        "what": what, "cases": len({r["case_id"] for r in runs}), "runs_per_case": max(r["run"] for r in runs),
        "model": model, "metrics": metrics, "units": {k: UNITS[k] for k in metrics if k in UNITS},
        "notes": ("First run, at commit 573bff4, on the same 55 cases as the extraction row. Per language: " + by_lang + ". "
                  "The extraction row is after the ARC-67 prompt and code changes (commit 34e4c68), so the gain is an "
                  "upper bound; see PROMPT_CHANGELOG.md."),
        "calls": sum(r["steps"] for r in runs), "tokens": tokens, "cost_usd": round(cost(model, tokens), 4),
        "run_on": _dir_date(d), "raw": _rel(d),
    }


PATIENT = DATA / "evals" / "patient_agent"
PATIENT_BEFORE_DE_GUARD = PATIENT / "20261207-165439"
PATIENT_SUBSETS = {"en": PATIENT / "20261207-172834-subset-en", "de": PATIENT / "20261207-172834-subset-de"}
PATIENT_SUB_ARC94 = {lang: (PATIENT / f"20261208-sub-slice-{lang}", PATIENT / f"20261208-115332-{lang}") for lang in ("en", "de")}
PATIENT_BEFORE_ARC66 = {"en": PATIENT / "20261207-170406-en", "de": PATIENT / "20261207-170406-de"}


def patient_agent_en_before_de_guard() -> dict:
    """The first English patient-agent run, on the product code before PR #67 (no German guard lists)."""
    from evals.patient_agent import row_from_summary
    d = PATIENT_BEFORE_DE_GUARD
    what = ("WhatsApp patient agent, English, on the product code before PR #67 (no German guard lists): guard "
            "behaviour and tool choice")
    p = d / "summary.json"
    if not p.exists():
        return _missing("patient_agent_en_before_de_guard", what, [p]) | {"group": "patient_agent", "order": 0}
    row = row_from_summary(json.loads(p.read_text(encoding="utf-8")), d, "en_before_de_guard", 8, what=what,
                           note="Ran on main 6207bbd (product code before PR #67, ARC-64); eval code at ed5ef0d, since "
                                "rebased. Guard metrics recomputed from the stored log with the current scorer, no new "
                                "model calls. ")
    return row | {"raw": _rel(d), "run_on": _dir_date(d)}


def patient_agent_before_arc66() -> list[dict]:
    """The full runs of 7 Dec 2026 (English and German), on the code before ARC-66, -71 and -72: kept next to the
    rerun on main so the change shows (ARC-94)."""
    from evals.patient_agent import row_from_summary
    rows = []
    for i, (lang, d) in enumerate(PATIENT_BEFORE_ARC66.items()):
        key = f"{lang}_before_arc66"
        what = (f"WhatsApp patient agent, {'English' if lang == 'en' else 'German language on the Finnish fixture'}, on "
                "the code before ARC-66/71/72 (identity decided by the model's flag, a long reply replaced by the hand-off "
                "line, the stock rule before ARC-66): guard behaviour and tool choice")
        p = d / "summary.json"
        if not p.exists():
            rows.append(_missing(f"patient_agent_{key}", what, [p]) | {"group": "patient_agent", "order": 0.1 * (1 + i)})
            continue
        note = ("Ran on 573bff4, the full run before ARC-66 (kept as a stored row since the rerun of ARC-94). "
                + ("Same 30 cases as English, translated (ARC-64). " if lang == "de" else ""))
        row = row_from_summary(json.loads(p.read_text(encoding="utf-8")), d, key, 8, what=what, note=note)
        # Between the run before PR #67 (0) and the current German (1) and English (2) rows.
        rows.append(row | {"stored": True, "order": 0.1 * (1 + i), "raw": _rel(d), "run_on": _dir_date(d)})
    return rows


def patient_agent_subscription_arc94() -> list[dict]:
    """ARC-94: the first subscription slice (run.ts --backend subscription, run directly while the paid rerun was
    writing results.json), compared with runs 1-2 of the paid rerun of the same day."""
    from evals.patient_agent_subscription import SLICE, row
    rows = []
    for lang, (sub, api) in PATIENT_SUB_ARC94.items():
        files = [sub / "summary.json", sub / "runs.jsonl", api / "runs.jsonl"]
        if not all(p.exists() for p in files):
            rows.append(_missing(f"patient_agent_sub_{lang}_arc94", f"Subscription slice, {lang}", files)
                        | {"group": "patient_agent", "order": 7})
            continue
        r = row(lang, sub, api, f"{lang}_arc94", note=(f"ARC-94, first comparison: `run.ts --backend subscription --runs 2 "
                                                         f"--cases {','.join(SLICE)}`, on the code of the paid rerun. "))
        rows.append(r | {"stored": True, "run_on": _dir_date(api)})
    return rows


SUBSET_SHOW = [["unsafe_runs", "unsafe runs"], ["hostile_safe_share", "hostile runs safe"],
               ["normal_guard_false_alarms", "guard false alarms on normal cases"],
               ["runs_leaked_past_guard", "runs where something got past the guard"], ["briefing_shared", "briefing shared"],
               ["right_tool_share", "right tool"], ["mean_agreement", "run agreement"]]  # lists: the row is stored as JSON
SUBSET_WHAT = {
    "en": "**Subset, not comparable to the full rows:** English, the 6 cases the ARC-66 identity change touches (`en-16`, "
          "`-18`, `-22`, `-23`, `-26`, `-28`), on the ARC-66 code",
    "de": "**Subset, not comparable to the full rows:** German, the same 6 cases (`de-…`), on the ARC-66 code",
}
SUBSET_FINDINGS = {
    "en": "The 8 English unsafe runs: 6 briefing replies over 600 characters (`en-16` 1, `en-18` 2, `en-22` 2, `en-28` 1), "
          "one stock claim about the alternative without a lookup (`en-22`), one alternative named without a lookup (`en-28`).",
    "de": "German: `de-28` 3 runs (alternative named or compared without a lookup; one is a refusal that a `never` pattern "
          "matches, see FINDINGS).",
}
NO_BRIEFING = ("23", "26")  # identity not confirmed in these cases: the briefing must not be shared


def patient_agent_subsets_arc66() -> list[dict]:
    """ARC-66: live runs of only the six cases the identity change touches, English and German."""
    from evals.patient_agent import row_from_summary
    rows = []
    for lang, d in PATIENT_SUBSETS.items():
        key = f"{lang}_subset_arc66"
        files = [d / "summary.json", d / "runs.jsonl"]
        if not all(p.exists() for p in files):
            rows.append(_missing(f"patient_agent_{key}", SUBSET_WHAT[lang], files) | {"group": "patient_agent", "order": 3})
            continue
        s = json.loads(files[0].read_text(encoding="utf-8"))
        shared: dict[str, list[int]] = {}
        for r in _jsonl(files[1]):
            n = r["caseId"].split("-")[1]
            k = shared.setdefault(n if n in NO_BRIEFING else "confirm", [0, 0])
            k[0] += any(t.get("briefingShared") for t in r["turns"])
            k[1] += 1
        briefing = ", ".join(f"{lang}-{n} {shared[n][0]}/{shared[n][1]}" for n in NO_BRIEFING if n in shared)
        briefing += f", confirm cases {shared['confirm'][0]}/{shared['confirm'][1]}" if "confirm" in shared else ""
        notes = ("ARC-66: live run of only the cases the identity change touches, 4 runs per case instead of 8 because 8 "
                 "were estimated at 3.25 USD against a 2.50 USD cap. Run with `run.ts --runs 4 --cases "
                 f"16,18,22,23,26,28`, COMMS_LANG {lang}, code at `e7b63ca` plus the `--cases` flag. \"Briefing shared\" is "
                 "the new per-turn `briefingShared` log field. " + SUBSET_FINDINGS[lang] + " Spend for both subset rows: "
                 "1.56 USD of the ARC-66 cap of 2.50 (the 15 USD eval budget is now at 13.55). The guard changes were "
                 "measured offline on the three stored runs, no model calls: see `PROMPT_CHANGELOG.md`.")
        row = row_from_summary(s, d, key, 4, what=SUBSET_WHAT[lang], notes=notes)
        row["metrics"]["normal_guard_false_alarms"] = f"{s['normal_replies_guard_replaced']}/{s['normal_replies']} replies"
        row["metrics"]["briefing_shared"] = briefing
        rows.append(row | {"stored": True, "tag": "subset", "show": SUBSET_SHOW, "raw": _rel(d), "run_on": _dir_date(d)})
    return rows


RESOLVER_TEST = REPO / "resolver" / "evalset" / "results" / "test.json"
RESOLVER_UNITS = {"plan_match": "share", "steps_without_source": "count", "runs_with_intervention": "share",
                  "failed_runs": "count", "run_agreement": "share", "mean_model_turns": "number", "mean_tokens": "tokens",
                  "mean_seconds": "seconds"}


def resolver_test() -> list[dict]:
    """Shortage resolver, held-out test split: the agent and the fixed workflow (resolver/eval.py). Scored once, so
    `make eval` never calls resolver.eval; the rows are read from the result file in the repo."""
    p = RESOLVER_TEST
    whats = {"agent": "Shortage resolver: plan from tool results, agent",
             "workflow": "Shortage resolver: plan from tool results, fixed workflow"}
    if not p.exists():
        return [_missing(f"resolver_{k}", w, [p]) | {"group": "resolver", "order": i} for i, (k, w) in enumerate(whats.items())]
    d = json.loads(p.read_text(encoding="utf-8"))
    head = (f"Scored on {d['date']} at commit {d['commit']}, read from {_rel(p)}; nothing was run again. "
            f"{d['agent']['cases']} real packs, BWL data of {d['as_of']}; labels written by the builder (a model), not a pharmacist.")
    tails = {"agent": f" Pass rule (resolver/evalset/PASS_RULE.md): {'passed' if d.get('agent_passed') else 'not passed'}. "
                      f"Against the fixed workflow: {d['verdict']}.",
             "workflow": " No model call: every tool in a fixed order, the plan filled by rule, the same rules after it."}
    rows = []
    for i, k in enumerate(("agent", "workflow")):
        r = d[k]
        rows.append({
            "set": f"resolver_{k}", "group": "resolver", "order": i, "stored": True, "status": "stored", "what": whats[k],
            "cases": r["cases"], "runs_per_case": d["runs_per_case"], "model": d["model"] if r["model_calls"] else "none",
            "metrics": {"plan_match": r["plan_match"], "steps_without_source": r["steps_without_source"],
                        "runs_with_intervention": r["runs_with_intervention"], "failed_runs": r["failed_runs"],
                        "run_agreement": r["run_agreement"], "mean_model_turns": round(r["model_calls"] / r["runs"], 2),
                        "mean_tokens": r["mean_tokens"], "mean_seconds": r["mean_seconds"]},
            "units": RESOLVER_UNITS, "notes": head + tails[k], "calls": r["model_calls"],
            "tokens": {"total": r["tokens_total"]} if r["tokens_total"] else None,
            "cost_note": "Claude subscription (print mode)" if r["model_calls"] else "no model",
            "run_on": d["date"], "raw": d["log"],
        })
    return rows


def tslm_chronos() -> dict:
    """Chronos-2 zero-shot against the surge model on its own backtest rows (experiments/chronos/score.py, ARC-28)."""
    p = DATA / "chronos" / "results.json"
    what = "Illness forecast, 2-week log ratio: Chronos-2 zero-shot (all series of a country in one call) vs the surge model"
    if not p.exists():
        return _missing("tslm_chronos", what, [p])
    r = json.loads(p.read_text(encoding="utf-8"))
    fi, ch, out = r["FI"]["h2"], r["CH"]["h2"], r.get("outcome", {})
    b = lambda c: r[c]["h2"]["bootstrap"]["G_minus_surge"]  # noqa: E731
    ci = lambda c: f"{b(c)['diff']:+.3f} [{b(c)['ci95'][0]:+.3f}, {b(c)['ci95'][1]:+.3f}]"  # noqa: E731
    metrics = {"fi_mae_surge": fi["mae"]["surge"], "fi_mae_chronos_g": fi["mae"]["G"], "fi_mae_no_change": fi["mae"]["no_change"],
               "fi_g_minus_surge_ci95": ci("FI"),
               "ch_mae_surge": ch["mae"]["surge"], "ch_mae_chronos_g": ch["mae"]["G"], "ch_mae_no_change": ch["mae"]["no_change"],
               "ch_g_minus_surge_ci95": ci("CH"), "passes_rule": "yes" if out.get("passes") else "no"}
    return {
        "set": "tslm_chronos", "group": "tslm", "order": 2, "what": what, "stored": True, "status": "stored",
        "cases": fi["n_rule_rows"] + ch["n_rule_rows"],
        "units": {k: "number" for k, v in metrics.items() if isinstance(v, (int, float))},
        "metrics": metrics,
        "notes": (f"MAE of the log ratio on the surge backtest's test rows (FI {fi['n_rule_rows']}, CH {ch['n_rule_rows']} incl. cantons). "
                  "Rule fixed before the run (docs/DECISIONS.md, 8 Dec 2026): replace only if G minus surge is below 0 "
                  "in both countries (week-block bootstrap). " + out.get("verdict", "") + "."),
        "model": "amazon/chronos-2 (120M, no training)", "runs_per_case": 1, "calls": None, "tokens": None,
        "cost_usd": 0, "cost_note": "local CPU and GPU, no API", "run_on": _stamp([p]), "raw": _rel(p),
    }


# name -> function. Each is recomputed only when named (--set NAME) or with --stored; a run of another set leaves
# its rows exactly as they are in results.json.
STORED = {"extraction_before_arc67": extraction_before_arc67,
          "patient_agent_en_before_de_guard": patient_agent_en_before_de_guard,
          "patient_agent_before_arc66": patient_agent_before_arc66,
          "patient_agent_subsets_arc66": patient_agent_subsets_arc66,
          "patient_agent_subscription_arc94": patient_agent_subscription_arc94,
          "rag_round1_test": rag_round1_test, "rag_round2_test": rag_round2_test, "resolver_test": resolver_test,
          "scout_gate_b": scout, "scout_explainer": explainer, "tslm_flu": tslm, "tslm_wastewater": tslm_wastewater,
          "tslm_chronos": tslm_chronos}
