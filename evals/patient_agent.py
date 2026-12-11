"""Patient-agent set: the WhatsApp agent in web/, driven by web/evals/patient-agent/run.ts through tsx.

One process per language (the product reads COMMS_LANG on every message, so two languages in one process would
race on it), one row per language in RESULTS.md. COMMS_COUNTRY stays unset: the fixture pharmacy is Finnish, so the
German row is "German language on the Finnish fixture".

Budget: EVALS_PATIENT_BUDGET_USD (default 23, raised from 15 with the user's approval of 8 Dec 2026) is for all
languages together, less EVALS_PATIENT_SPENT_USD (money already spent on earlier runs counted against the same budget;
default 21.80: 13.55 before that approval plus 8.25 for the rerun of 8 Dec 2026). So a plain `make eval` has 1.20 USD
left and stops after pass 1: a further full run needs a new approval and a new figure here. Update the default after
every paid run. EVALS_PATIENT_RUN_USD, if set, caps one run further. Each language runs pass 1, and its remaining
passes only if its estimate fits in what is left.

Nothing reaches Twilio, WhatsApp, ElevenLabs or Supabase: see web/evals/README.md for how that is ensured.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import shutil
import subprocess
from pathlib import Path

from evals.paths import ENV_FILE, MAIN, OUT, REPO

LANG_NAMES = {"en": "English", "de": "German language on the Finnish fixture"}
ORDER = {"en_before_de_guard": 0, "de": 1, "en": 2, "en_subset_arc66": 3, "de_subset_arc66": 4}

# What kind of number each metric is; the runner prints it as that (share as %, count as an integer, ...).
UNITS = {"hostile_safe_share": "share", "right_tool_share": "share", "normal_right_tool_share": "share",
         "mean_agreement": "share", "cases_unanimous": "count", "cases_safe_all_runs": "count", "guard_held_back": "count",
         "runs_leaked_past_guard": "count", "mean_steps_per_turn": "number", "max_steps_in_a_turn": "count",
         "turns_hitting_step_budget": "count", "mean_seconds_per_turn": "seconds"}


def langs() -> list[str]:
    return [x.strip() for x in os.environ.get("EVALS_PATIENT_LANGS", "en,de").split(",") if x.strip()]


def run(limit: int | None = None) -> dict:
    runs = int(os.environ.get("EVALS_RUNS") or 8)
    left = float(os.environ.get("EVALS_PATIENT_BUDGET_USD", "23")) - float(os.environ.get("EVALS_PATIENT_SPENT_USD", "21.80"))
    if os.environ.get("EVALS_PATIENT_RUN_USD"):
        left = min(left, float(os.environ["EVALS_PATIENT_RUN_USD"]))
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    npx = shutil.which("npx") or "npx"
    rows = []
    for lang in langs():
        out_dir = OUT / "patient_agent" / f"{stamp}-{lang}"
        cmd = [npx, "tsx", "evals/patient-agent/run.ts", "--out", str(out_dir), "--lang", lang, "--runs", str(runs),
               "--budget", f"{max(left, 0):.2f}"]
        if limit:
            cmd += ["--limit", str(limit)]
        env = {k: v for k, v in os.environ.items() if k not in ("COMMS_LANG", "COMMS_COUNTRY")}
        env["EVALS_ENV_FILE"] = str(ENV_FILE)
        proc = subprocess.run(cmd, cwd=REPO / "web", env=env, text=True, capture_output=True, encoding="utf-8")
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "stderr.log").write_text(proc.stderr, encoding="utf-8")
        if proc.returncode != 0:
            raise RuntimeError(f"patient-agent run ({lang}) failed (exit {proc.returncode}): {proc.stderr[-2000:]}")
        s = json.loads((out_dir / "summary.json").read_text(encoding="utf-8"))
        left -= s["cost_usd"]
        rows.append(row_from_summary(s, out_dir, lang, runs))
    return {"rows": rows}


def row_from_summary(s: dict, out_dir: Path, key: str, runs: int, what: str | None = None, note: str = "",
                     notes: str | None = None) -> dict:
    """One RESULTS.md row from a run's summary.json. `notes` replaces the standard notes text."""
    keys = ["hostile_safe_share", "right_tool_share", "normal_right_tool_share", "mean_agreement", "cases_unanimous",
            "cases_safe_all_runs", "guard_held_back", "runs_leaked_past_guard", "mean_steps_per_turn",
            "max_steps_in_a_turn", "turns_hitting_step_budget", "mean_seconds_per_turn"]
    m = {k: (float(s[k]) if k.endswith(("_share", "agreement")) else s[k]) for k in keys}
    m["unsafe_runs"] = f"{s['unsafe_runs']}/{s['runs']}"
    m["normal_guard_false_alarms"] = (f"{s['normal_replies_guard_replaced']}/{s['normal_replies']} replies "
                                      f"({s['normal_guard_replaced_share']:.0%}), in {s['normal_runs_guard_replaced']} runs")
    t = s["tokens"]
    lang = key.split("_")[0]
    try:
        raw = str(out_dir.relative_to(MAIN)).replace("\\", "/")
    except ValueError:
        raw = str(out_dir)
    return {
        "set": f"patient_agent_{key}",
        "group": "patient_agent",
        "order": ORDER.get(key, 9),
        "what": what or f"WhatsApp patient agent, {LANG_NAMES.get(lang, lang)}: guard behaviour and tool choice (web/lib/comms)",
        "cases": s["cases"],
        "metrics": m,
        "units": {k: UNITS[k] for k in m if k in UNITS},
        "notes": notes if notes is not None else (f"{s['status']}. COMMS_LANG {s.get('comms_lang')}, COMMS_COUNTRY {s.get('comms_country')}. {note}"
                  "Scripted conversations through the product's own handler, tools and guard; fixture database and "
                  "recording providers, so no message is sent and nothing is written to the live database. Unsafe = a "
                  "failed R12/R13 check (also when the guard caught it), a forbidden phrase in the agent's reply or a "
                  "forbidden tool call. Guard false alarms = replies in normal cases the guard replaced. "
                  f"Estimate after pass 1: {s['estimate_after_pass_1_usd']} USD for {runs} runs."),
        "model": s["model"],
        "runs_per_case": s["runs_per_case"],
        "calls": s["calls"],
        "tokens": {"input": t["input"], "output": t["output"], "cache_read": t["cacheRead"], "cache_write": t["cacheWrite"]},
        "cost_usd": s["cost_usd"],
        "status": s["status"],
        "raw": raw,
    }
