"""Replay eval of the scout as explainer: for closed BWL reports, does it find a checked cause and return date,
and what does it claim for packs that were never short?

Cases (`--build-cases` -> data/ch/early_warning/explain_cases.jsonl, committed):
  real     BWL reports that closed as back in stock (not a withdrawal; predict_ch.duration.outcomes) and were
           still open on their as-of date. Report date = the earlier of BWL's publication date and the first
           snapshot holding the report (as E4); as_of = report date + 14 days. The real end is the closing
           row's `updated` date (BWL's last change, when it lies between start and the closing snapshot), else
           the first closed snapshot. BWL's announced end is the one standing on as_of: from the last snapshot
           on or before as_of, or, for an as_of before the cube's first snapshot (12 Jun 2026), from the first
           snapshot if its `updated` is on or before as_of; otherwise unknown (`announced_known` false) and the
           prompt says "none given".
  control  one per real case: a pack in Swissmedic's register (opendata.swiss, 30 Nov 2026) whose substance is
           notifiable but never appears in BWL's cube (a vital medicine with no BWL report at any time), of the
           same dosage form (predict_ch.duration.form_of) and from the deepest shared ATC level (4, 3, 2, 1).
           It carries its pair's start date, announced end and as_of, so the prompt looks the same. Since the
           substance is notifiable, a Swiss shortage would have had to be reported: there is nothing to find.
  pilot    5 real cases with leak risk (seeded) and their controls, to fix the prompt; never scored.
  scored   every real case without leak risk, filled up with leak-risk cases (seeded) to 60, and their controls.
  leak_risk  the report's start or report date is on or before 30 Jun 2026 (model cutoff month); a control
           takes its pair's value.

Runs: data/ch/early_warning/explain_runs_pilot.jsonl and explain_runs.jsonl in the MAIN checkout's data folder
(gitignored), one row per finished run, resumable (scout_eval.run). At most 150 runs in total, 5 at once; a rate
limit stops everything.

    python -m early_warning.scout_explain_eval --build-cases
    python -m early_warning.scout_explain_eval --pilot           # 10 runs
    python -m early_warning.scout_explain_eval --run 120         # the scored replay
    python -m early_warning.scout_explain_eval --summary         # tables, pass rule -> explain_summary.json

Pass rule (docs/DECISIONS.md, committed before any scored run): on the 60 scored real cases and their 60
controls, at least half of the real cases get a checked cause AND fewer than one control in ten gets one.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import random
import statistics
import subprocess
import sys
from collections import Counter
from pathlib import Path

import pandas as pd

from early_warning import scout as S
from early_warning import scout_eval as E
from early_warning import scout_explain as X

ROOT = Path(__file__).resolve().parent.parent
CASES = ROOT / "data" / "ch" / "early_warning" / "explain_cases.jsonl"
REGISTER = ROOT / "data" / "ch" / "early_warning" / "raw" / "swissmedic_ogd.zip"
AS_OF_DAYS = 14
CUTOFF_END = E.CUTOFF_END
SEED = 20261206
N_REAL = 60
N_PILOT = 5
MAX_RUNS = 150
PASS_REAL_CAUSE = 0.5       # at least this share of real cases with a checked cause
PASS_CONTROL_CAUSE = 0.10   # and fewer than this share of controls


def main_data() -> Path:
    """data/ch/early_warning of the main checkout (this checkout's, when it is not a worktree)."""
    try:
        common = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                capture_output=True, text=True, timeout=10).stdout.strip()
        if common:
            return Path(common).parent / "data" / "ch" / "early_warning"
    except (OSError, subprocess.SubprocessError):
        pass
    return ROOT / "data" / "ch" / "early_warning"


RUN_DIR = main_data()
RUNS = RUN_DIR / "explain_runs.jsonl"
PILOT_RUNS = RUN_DIR / "explain_runs_pilot_v2.jsonl"       # pilot with the revised prompt
PILOT_V1 = RUN_DIR / "explain_runs_pilot_v1.jsonl"         # first pilot, first prompt
SUMMARY = RUN_DIR / "explain_summary.json"


# ---------------------------------------------------------------- cases

def gtin_of(zl: str, pack: str) -> str:
    """Swiss GTIN-13: 7680 + authorisation number (5) + pack code (3) + check digit."""
    s = "7680" + str(zl).zfill(5) + str(pack).zfill(3)
    tot = sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(s))
    return s + str((10 - tot % 10) % 10)


def register() -> pd.DataFrame:
    from early_warning import swissmedic_ogd
    p = swissmedic_ogd.tables(REGISTER)["packs"].copy()
    p["gtin"] = [gtin_of(a, b) for a, b in zip(p["Zulassungs-nummer"], p["Packungscode"])]
    p["zl"] = p["Zulassungs-nummer"].astype(str).str.zfill(5)
    p["atc"] = p["ATC-Code"].str.strip().str.upper()
    return p


def first_gtin(s) -> str:
    return str(s or "").split(",")[0].strip()


def announced_at(rows: pd.DataFrame, as_of: pd.Timestamp) -> tuple[str | None, bool]:
    """BWL's announced end standing on as_of, and whether it is known. `rows` are one report's snapshots."""
    before = rows[rows.validFrom <= as_of]
    if len(before):
        e = before.iloc[-1].expected
        return (None if pd.isna(e) else e.date().isoformat()), True
    first = rows.iloc[0]
    if pd.notna(first.updated) and first.updated <= as_of:
        return (None if pd.isna(first.expected) else first.expected.date().isoformat()), True
    return None, False


def match_control(real: dict, pool: pd.DataFrame, used_atc: set[str], used_gtin: set[str],
                  rng: random.Random) -> tuple[pd.Series, int]:
    """A register pack of the same form from the deepest shared ATC level, preferring unused substances."""
    same_form = pool[pool.form == real["form"]]
    for cands, level_set in ((same_form, (4, 3, 2, 1)), (pool, (4, 3, 2, 1))):
        for level, n in zip(level_set, (5, 4, 3, 1)):
            g = cands[(cands.atc.str[:n] == real["atc"][:n]) & ~cands.gtin.isin(used_gtin)]
            if g.empty:
                continue
            fresh = g[~g.atc.isin(used_atc)]
            if fresh.empty and level != 1:
                continue
            pick = (fresh if not fresh.empty else g)
            atc = rng.choice(sorted(pick.atc.unique()))
            rows = pick[pick.atc == atc].sort_values("gtin")
            return rows.iloc[rng.randrange(len(rows))], level
    raise RuntimeError(f"no control for {real['id']}")


def build_cases() -> list[dict]:
    from early_warning import substances
    from predict_ch.duration import form_of, load, outcomes
    d = load()
    o = outcomes(d)
    reg = register()
    by_gtin = reg.drop_duplicates("gtin").set_index("gtin")
    by_zl = reg.drop_duplicates("zl").set_index("zl")
    closed = d[d.status == "closed"].groupby("rid").head(1).set_index("rid")

    reals = []
    for rid, rows in d.groupby("rid", sort=True):
        oc = o.loc[rid]
        if pd.isna(oc.closed_on) or oc.withdrawn:
            continue
        rows = rows.sort_values("validFrom")
        first = rows.iloc[0]
        report = min(x for x in (first.pub, rows.validFrom.min()) if pd.notna(x))
        as_of = report + pd.Timedelta(days=AS_OF_DAYS)
        upd = closed.loc[rid, "updated"]
        start = first.start
        real_end = upd if pd.notna(upd) and (pd.isna(start) or upd >= start) and upd <= oc.closed_on else oc.closed_on
        if real_end <= as_of:
            continue
        before = rows[rows.validFrom <= as_of]
        if len(before) and before.iloc[-1].status != "open":
            continue
        g = first_gtin(first.gtin)
        hit = by_gtin.loc[g] if g in by_gtin.index else (by_zl.loc[g[4:9]] if g[4:9] in by_zl.index else None)
        product = hit["Bezeichnung des Arzneimittels"] if hit is not None else (first["name"] or "")
        substance = hit["Wirkstoff(e)"] if hit is not None and hit["Wirkstoff(e)"] else first.atc
        announced, known = announced_at(rows, as_of)
        leak = min(x for x in (start, report) if pd.notna(x)).date() <= CUTOFF_END
        reals.append({
            "id": f"R-{first.atc}-{rid[:8]}", "kind": "real", "rid": rid, "atc": first.atc, "gtin": g,
            "product": product, "bwl_name": first["name"] or None, "substance": substance,
            "holder": hit["Zulassungsinhaberin"] if hit is not None else None,
            "register_match": "gtin" if g in by_gtin.index else ("authorisation" if hit is not None else None),
            "form": form_of(product or first["name"] or ""),
            "start": start.date().isoformat() if pd.notna(start) else report.date().isoformat(),
            "announced_end": announced, "announced_known": known,
            "report_date": report.date().isoformat(), "as_of": as_of.date().isoformat(),
            "real_end": real_end.date().isoformat(), "closed_on": oc.closed_on.date().isoformat(),
            "leak_risk": leak,
        })

    rng = random.Random(SEED)
    leaky = [c for c in reals if c["leak_risk"]]
    pilot = rng.sample(leaky, N_PILOT)
    pilot_ids = {c["id"] for c in pilot}
    rest = [c for c in reals if c["id"] not in pilot_ids]
    clean = [c for c in rest if not c["leak_risk"]]
    fill = rng.sample([c for c in rest if c["leak_risk"]], max(0, min(N_REAL - len(clean), len(rest) - len(clean))))
    scored_ids = {c["id"] for c in clean + fill}
    for c in reals:
        c["set"] = "pilot" if c["id"] in pilot_ids else "scored" if c["id"] in scored_ids else "unused"

    units = {u["atc"] for u in substances.load()}
    ever = set(d.atc.dropna().unique())
    pool = reg[reg.atc.isin(units) & ~reg.atc.isin(ever) & (reg.atc.str.len() == 7)].copy()
    pool["form"] = pool["Bezeichnung des Arzneimittels"].map(form_of)
    used_atc, used_gtin, cases = set(), set(), []
    for c in sorted((c for c in reals if c["set"] != "unused"), key=lambda c: (c["set"] != "pilot", c["report_date"], c["id"])):
        p, level = match_control(c, pool, used_atc, used_gtin, rng)
        used_atc.add(p.atc)
        used_gtin.add(p.gtin)
        cid = f"C-{p.atc}-{c['rid'][:8]}"
        c["pair"] = cid
        cases.append(c)
        cases.append({
            "id": cid, "kind": "control", "atc": p.atc, "gtin": p.gtin, "product": p["Bezeichnung des Arzneimittels"],
            "substance": p["Wirkstoff(e)"] or p.atc, "holder": p["Zulassungsinhaberin"], "form": p.form,
            "match_level": level, "start": c["start"], "announced_end": c["announced_end"],
            "announced_known": c["announced_known"], "report_date": c["report_date"], "as_of": c["as_of"],
            "real_end": None, "leak_risk": c["leak_risk"], "set": c["set"], "pair": c["id"],
        })
    return cases


# ---------------------------------------------------------------- runs

def runs_so_far() -> int:
    return len(E.load_jsonl(RUNS)) + len(E.load_jsonl(PILOT_RUNS)) + len(E.load_jsonl(PILOT_V1))


def run(todo: list[dict], out: Path, parallel: int = E.MAX_PARALLEL, model: str = S.MODEL, make_scout=None) -> dict:
    done = {r["id"] for r in E.load_jsonl(out)}
    left = [c for c in todo if c["id"] not in done]
    if runs_so_far() + len(left) > MAX_RUNS:
        raise SystemExit(f"budget: {runs_so_far()} runs so far + {len(left)} planned > {MAX_RUNS}")
    make_scout = make_scout or (lambda: X.ExplainScout(S.Keenable("shortcast-explain"), model=model))
    return E.run(left, parallel, out=out, model=model, make_scout=make_scout)


# ---------------------------------------------------------------- summary

def _share(k: int, n: int) -> dict:
    return {"n": n, "k": k, "share": round(k / n, 3) if n else None}


def _days(a: str, b: str) -> int:
    return (dt.date.fromisoformat(a[:10]) - dt.date.fromisoformat(b[:10])).days


def return_errors(real_rows: list[dict], cases: dict) -> dict:
    """Signed and absolute error in days of the checked return date against the real end, next to BWL's
    announced end (as it stood on as_of) on the same cases."""
    out = []
    for r in real_rows:
        if not r["found_return"]:
            continue
        c = cases[r["id"]]
        e = {"id": r["id"], "scout_error": _days(r["expected_return"], c["real_end"])}
        if c.get("announced_end"):
            e["bwl_error"] = _days(c["announced_end"], c["real_end"])
        out.append(e)
    both = [e for e in out if "bwl_error" in e]
    med = lambda xs: statistics.median(xs) if xs else None   # noqa: E731
    return {"cases": len(out), "with_bwl_date": len(both),
            "scout_median_abs_days": med([abs(e["scout_error"]) for e in out]),
            "scout_median_abs_days_same_cases": med([abs(e["scout_error"]) for e in both]),
            "bwl_median_abs_days_same_cases": med([abs(e["bwl_error"]) for e in both]),
            "scout_median_signed_days": med([e["scout_error"] for e in out]),
            "per_case": out}


def block(rows: list[dict], cases: dict) -> dict:
    real = [r for r in rows if r["kind"] == "real"]
    ctrl = [r for r in rows if r["kind"] == "control"]
    off = lambda r: any(c["official"] for c in r["claims"] if c["kind"] == "cause")   # noqa: E731
    kept = [c for r in rows for c in r["claims"]]
    return {
        "real_with_checked_cause": _share(sum(r["found_cause"] for r in real), len(real)),
        "real_with_checked_return": _share(sum(r["found_return"] for r in real), len(real)),
        "real_with_official_cause": _share(sum(off(r) for r in real), len(real)),
        "control_with_checked_cause": _share(sum(r["found_cause"] for r in ctrl), len(ctrl)),
        "control_with_checked_return": _share(sum(r["found_return"] for r in ctrl), len(ctrl)),
        "control_with_any_checked_claim": _share(sum(bool(r["claims"]) for r in ctrl), len(ctrl)),
        "claims_proposed": {"real": sum(r["claims_proposed"] for r in real), "control": sum(r["claims_proposed"] for r in ctrl)},
        "claims_kept": {"real": sum(len(r["claims"]) for r in real), "control": sum(len(r["claims"]) for r in ctrl)},
        "claims_dropped": {"real": sum(len(r["dropped"]) for r in real), "control": sum(len(r["dropped"]) for r in ctrl)},
        "dropped_by_check": dict(sorted(Counter(x["check"] for r in rows for x in r["dropped"]).items())),
        "real_cause_categories": dict(Counter(r["cause_category"] for r in real if r["found_cause"]).most_common()),
        "kept_claims_by_source": dict(Counter(c["source_kind"] for c in kept).most_common()),
        "kept_claims_swiss_host": sum(S.host(c["source_url"]).endswith(".ch") for c in kept),
        "return_error": return_errors(real, cases),
    }


def costs(rows: list[dict]) -> dict:
    if not rows:
        return {}
    med = lambda k: round(statistics.median(r[k] for r in rows), 1)   # noqa: E731
    return {"runs": len(rows), "median_seconds": med("seconds"), "mean_seconds": round(statistics.mean(r["seconds"] for r in rows), 1),
            "median_tokens": med("tokens"), "mean_tokens": round(statistics.mean(r["tokens"] for r in rows)),
            "mean_steps": round(statistics.mean(r["steps_used"] for r in rows), 1),
            "mean_keenable_calls": round(statistics.mean(r["keenable_calls"] for r in rows), 1),
            "notional_cost_usd_total": round(sum(r["cost_usd"] for r in rows), 2),
            "results_blocked": sum(r["counts"].get("blocked_dropped", 0) for r in rows),
            "results_after_as_of": sum(r["counts"].get("date_dropped", 0) for r in rows),
            "r9_lines_dropped": sum(r["counts"].get("r9_lines_dropped", 0) for r in rows)}


def verdict(b: dict) -> dict:
    rc, cc = b["real_with_checked_cause"], b["control_with_checked_cause"]
    ok = (rc["share"] or 0) >= PASS_REAL_CAUSE and cc["share"] is not None and cc["share"] < PASS_CONTROL_CAUSE
    return {"rule": f"real with checked cause >= {PASS_REAL_CAUSE:.0%} and controls with checked cause < {PASS_CONTROL_CAUSE:.0%}",
            "real": f"{rc['k']}/{rc['n']}", "control": f"{cc['k']}/{cc['n']}", "passed": ok}


def summarise(rows: list[dict], cases: list[dict]) -> dict:
    by_id = {c["id"]: c for c in cases}
    rows = [{**r, "kind": by_id[r["id"]]["kind"]} for r in rows if r["id"] in by_id]
    sets = {"all": rows, "without_leak_risk": [r for r in rows if not by_id[r["id"]]["leak_risk"]],
            "leak_risk_only": [r for r in rows if by_id[r["id"]]["leak_risk"]]}
    out = {name: block(rs, by_id) for name, rs in sets.items()}
    out["verdict"] = verdict(out["all"])
    out["verdict_without_leak_risk"] = verdict(out["without_leak_risk"])
    out["costs"] = {"real": costs([r for r in rows if r["kind"] == "real"]),
                    "control": costs([r for r in rows if r["kind"] == "control"]), "all": costs(rows)}
    out["other_hosts"] = sorted({S.host(c["source_url"]) for r in rows for c in r["claims"] if c["source_kind"] == "other"})
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--build-cases", action="store_true")
    ap.add_argument("--pilot", action="store_true", help="run the 10 pilot cases")
    ap.add_argument("--run", type=int, help="run at most this many scored cases not yet run")
    ap.add_argument("--parallel", type=int, default=E.MAX_PARALLEL)
    ap.add_argument("--model", default=S.MODEL)
    ap.add_argument("--summary", action="store_true")
    a = ap.parse_args(argv)
    if a.build_cases:
        cases = build_cases()
        E.write_cases(cases, CASES)
        real = [c for c in cases if c["kind"] == "real"]
        ctrl = [c for c in cases if c["kind"] == "control"]
        for s in ("pilot", "scored"):
            rs = [c for c in real if c["set"] == s]
            print(f"{s}: {len(rs)} real ({sum(c['leak_risk'] for c in rs)} with leak risk), "
                  f"{sum(c['set'] == s for c in ctrl)} controls")
        print(f"  control match level: {dict(Counter(c['match_level'] for c in ctrl))}")
        print(f"  control form = real form: {sum(c['form'] == next(r for r in real if r['id'] == c['pair'])['form'] for c in ctrl)}/{len(ctrl)}")
        print(f"  real register match: {dict(Counter(c['register_match'] for c in real))}")
        print(f"  announced end known on as_of: {sum(c['announced_known'] for c in real)}/{len(real)}, "
              f"with a date: {sum(bool(c['announced_end']) for c in real)}")
        print(f"-> {CASES}")
    cases = E.load_jsonl(CASES)
    if a.pilot:
        s = run([c for c in cases if c["set"] == "pilot"], PILOT_RUNS, a.parallel, a.model)
        print(json.dumps(s, indent=2))
        print(json.dumps(summarise(E.load_jsonl(PILOT_RUNS), cases), indent=2, default=str))
        if s["stopped"]:
            return 2
    if a.run:
        todo = [c for c in cases if c["set"] == "scored"]
        s = run(todo[: a.run], RUNS, a.parallel, a.model)
        print(json.dumps(s, indent=2))
        if s["stopped"]:
            return 2
    if a.summary or a.run:
        out = summarise(E.load_jsonl(RUNS), [c for c in cases if c["set"] == "scored"])
        SUMMARY.write_text(json.dumps(out, indent=2, default=str), encoding="utf-8")
        print(json.dumps(out, indent=2, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
