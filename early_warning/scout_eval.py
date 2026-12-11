"""Replay eval of the scout agent (early-warning plan, section 5): does it flag real cases more than controls?

Cases (`--build-cases` -> data/ch/early_warning/scout_cases.jsonl):
  real     the 72 new BWL reports (first seen after the cube's first snapshot, 12 Jun 2026). The report
           date is the earlier of BWL's publication date and the first snapshot that holds it; the agent
           runs as of 30 days before that date. `no_open_report` marks the 41 whose substance had no
           open report in the last snapshot before the report appeared (early_warning.panel.open_before).
  control  one per real case, same replay date: a notifiable substance that never appears in the cube
           (no report at any time), from the same ATC level-4 subgroup if one exists, else level 3,
           2 or 1 (`match_level`). Drawn with a fixed seed; a control substance is reused only when its
           group has no unused one left.
  Both kinds carry the same inputs: substance (register name), ATC code and Swiss brand names, so the
  agent cannot tell them apart. `leak_risk` is true when the report date (a control: its pair's) is on or
  before 30 Jun 2026, the end of the model's training-data cutoff month (June 2026).

Runs (`--run N`) -> data/ch/early_warning/scout_runs.jsonl, one row per finished run with every step,
the tool observations, the events kept and dropped, seconds, tokens and cost. Resumable: a case with a
row is never run again. At most 5 runs at once; a rate-limit or usage-limit error stops everything.

    python -m early_warning.scout_eval --build-cases
    python -m early_warning.scout_eval --run 10 --pilot      # 5 real (no open report) + their 5 controls
    python -m early_warning.scout_eval --run 144                 # the full replay
    python -m early_warning.scout_eval --stability 160           # 20 cases x 8 runs -> scout_stability.jsonl
    python -m early_warning.scout_eval --summary                 # Gate B tables

Flags are computed in scoring code from the kept events (`rescore`): an event counts only if dated within
180 days before the replay date (scout.is_stale), and three definitions are reported side by side: any
event, any event not from an aggregator site (the main one), and official sources (regulator or company).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import random
import statistics
import re
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd

from early_warning import panel as P
from early_warning import scout as S
from experiments.tslm.readers.claude_text import RateLimited

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "ch" / "early_warning"
CASES = DATA / "scout_cases.jsonl"
RUNS = DATA / "scout_runs.jsonl"
STABILITY = DATA / "scout_stability.jsonl"
STABILITY_PAIRS = 10
STABILITY_REPEATS = 8
STRUCTURE = DATA / "structure.csv"
PACKS = DATA / "raw" / "packungen.xlsx"
LEAD_DAYS = 30
CUTOFF_END = dt.date(2026, 6, 30)      # training-data cutoff of every current Claude model: June 2026
SEED = 20261206
MAX_PARALLEL = 5


# ---------------------------------------------------------------- cases

def brand(name: str) -> str:
    """'Co-Amoxi-Mepha 625 Lactab, Filmtabletten' -> 'Co-Amoxi-Mepha'."""
    head = name.split(",", 1)[0]
    m = re.match(r"(.+?)\s+\d", head)
    return (m.group(1) if m else head).strip()


def brands_by_atc() -> dict[str, list[str]]:
    from early_warning.structure import table
    from early_warning.xlsx import read_rows
    p = table(read_rows(PACKS), "Zulassungs")
    out: dict[str, list[str]] = {}
    for atc, name in zip(p["ATC-Code"].str.strip().str.upper(), p["Bezeichnung des Arzneimittels"]):
        b = brand(name)
        if b and b not in out.setdefault(atc, []):
            out[atc].append(b)
    return out


def match_control(atc: str, pool: list[str], used: set[str], rng: random.Random) -> tuple[str, int]:
    """A control substance from the deepest shared ATC level (4, 3, 2, 1) with an unused candidate."""
    for level, n in ((4, 5), (3, 4), (2, 3), (1, 1)):
        group = [c for c in pool if c[:n] == atc[:n]]
        if not group:
            continue
        fresh = [c for c in group if c not in used]
        if fresh or level == 1:
            pick = rng.choice(fresh or group)
            return pick, level
    pick = rng.choice(pool)
    return pick, 0


def build_cases() -> list[dict]:
    d = P.load_bwl()
    rep = P.reports(d)
    new = rep[rep.new].copy()
    new["open_before"] = P.open_before(d, new)
    new["report_date"] = new[["pub", "first_seen"]].min(axis=1)
    new = new.reset_index().sort_values(["report_date", "rid"]).reset_index(drop=True)

    names = pd.read_csv(STRUCTURE).set_index("atc")["substance"].to_dict()
    brands = brands_by_atc()
    units = [u["atc"] for u in P.substances.load()]
    ever = set(d.atc.unique())
    pool = sorted(u for u in units if u not in ever and len(u) == 7 and u in names)

    rng, used, cases = random.Random(SEED), set(), []
    for _, r in new.iterrows():
        report = r.report_date.date()
        as_of = report - dt.timedelta(days=LEAD_DAYS)
        leak = report <= CUTOFF_END
        rid = r.rid
        real_id = f"R-{r.atc}-{rid[:8]}"
        ctrl, level = match_control(r.atc, pool, used, rng)
        used.add(ctrl)
        ctrl_id = f"C-{ctrl}-{as_of:%Y%m%d}-{rid[:4]}"
        base = {"report_date": report.isoformat(), "as_of": as_of.isoformat(), "leak_risk": leak}
        cases.append({"id": real_id, "kind": "real", "atc": r.atc, "substance": names.get(r.atc, r.atc),
                      "brands": brands.get(r.atc, [])[:12], **base, "pair": ctrl_id,
                      "no_open_report": not bool(r.open_before), "rid": rid,
                      "first_seen": r.first_seen.date().isoformat(), "pub": r.pub.date().isoformat()
                      if pd.notna(r.pub) else None})
        cases.append({"id": ctrl_id, "kind": "control", "atc": ctrl, "substance": names.get(ctrl, ctrl),
                      "brands": brands.get(ctrl, [])[:12], **base, "pair": real_id, "match_level": level,
                      "no_open_report": None})
    return cases


def write_cases(cases: list[dict], path: Path = CASES) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as f:
        for c in cases:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")


def load_jsonl(path: Path) -> list[dict]:
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()] if path.exists() else []


def pilot(cases: list[dict], n_real: int = 5) -> list[dict]:
    """n_real real cases with no open report and no leak risk (seeded), each followed by its control."""
    by_id = {c["id"]: c for c in cases}
    pool = [c for c in cases if c["kind"] == "real" and c["no_open_report"] and not c["leak_risk"]]
    if len(pool) < n_real:
        pool += [c for c in cases if c["kind"] == "real" and c["no_open_report"] and c not in pool]
    picks = random.Random(SEED).sample(pool, n_real)
    return [x for c in picks for x in (c, by_id[c["pair"]])]


def pilot_ids(cases: list[dict]) -> set[str]:
    """The 10 cases whose results were seen under the first rules (scout_runs_pilot_v1.jsonl)."""
    return {c["id"] for c in pilot(cases)}


def stability_cases(cases: list[dict]) -> list[dict]:
    """10 pairs (20 cases) for the repeat runs: real cases with no open report and no leak risk, outside the
    pilot, seeded; each followed by its control."""
    by_id, seen = {c["id"]: c for c in cases}, pilot_ids(cases)
    pool = [c for c in cases if c["kind"] == "real" and c["no_open_report"] and not c["leak_risk"]
            and c["id"] not in seen]
    picks = random.Random(SEED + 1).sample(pool, STABILITY_PAIRS)
    return [x for c in picks for x in (c, by_id[c["pair"]])]


# ---------------------------------------------------------------- runs

def run(todo: list[dict], parallel: int = MAX_PARALLEL, out: Path = RUNS, model: str = S.MODEL,
        make_scout=None) -> dict:
    """Run each case not yet in `out`. A case may carry "repeat" (stability runs): then (id, repeat) is the key."""
    key = lambda r: (r["id"], r.get("repeat"))   # noqa: E731
    done = {key(r) for r in load_jsonl(out)}
    todo = [c for c in todo if key(c) not in done]
    lock, stop = threading.Lock(), threading.Event()
    summary = {"planned": len(todo), "written": 0, "errors": [], "stopped": None}
    make_scout = make_scout or (lambda: S.Scout(S.Keenable(), model=model))

    def work(case: dict) -> None:
        if stop.is_set():
            return
        try:
            with tempfile.TemporaryDirectory(prefix="scout-") as cwd:
                row = make_scout().run(case, dt.date.fromisoformat(case["as_of"]), cwd)
        except RateLimited as e:
            stop.set()
            with lock:
                summary["stopped"] = f"{case['id']}: {e}"
            return
        except Exception as e:   # noqa: BLE001 - recorded, not retried
            with lock:
                summary["errors"].append(f"{case['id']}: {type(e).__name__}: {e}")
                if len(summary["errors"]) >= 3:
                    stop.set()
                    summary["stopped"] = "three errors"
            return
        row.update({"kind": case["kind"], "atc": case["atc"], "substance": case["substance"],
                    "no_open_report": case.get("no_open_report"), "leak_risk": case["leak_risk"],
                    "report_date": case["report_date"], "pair": case["pair"], "repeat": case.get("repeat"),
                    "finished_at": dt.datetime.now(dt.timezone.utc).isoformat()})
        with lock:
            out.parent.mkdir(parents=True, exist_ok=True)
            with out.open("a", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
            summary["written"] += 1

    t0 = time.perf_counter()
    with ThreadPoolExecutor(max_workers=max(1, min(parallel, MAX_PARALLEL))) as pool:
        list(pool.map(work, todo))
    summary["wall_seconds"] = round(time.perf_counter() - t0, 1)
    return summary


def rescore(row: dict) -> dict:
    """R2 and the flags are pure functions of the kept events' URLs and dates: recompute them with the
    current lists and rules, so every row is scored the same way whenever it was run."""
    as_of = dt.date.fromisoformat(row["as_of"][:10])
    events = []
    for e in row["events"]:
        kind = S.source_kind(e["source_url"])
        e = {**e, "source_kind": kind, "official": kind in ("regulator", "company")}
        e["stale"] = S.is_stale(e, as_of)
        events.append(e)
    fl = S.flags(events)
    return {**row, "events": events, "flags": fl, "flagged": fl["not_aggregator"]}


# ---------------------------------------------------------------- Gate B

def exact_mcnemar(b: int, c: int) -> dict:
    """Exact McNemar (sign test on the discordant pairs): b = real flagged and control not, c = the reverse.
    Two-sided p and one-sided p for 'real flagged more often', from the binomial(b + c, 1/2)."""
    n = b + c
    if n == 0:
        return {"p_two_sided": 1.0, "p_one_sided": 1.0}
    tail = lambda k: sum(math.comb(n, i) for i in range(k, n + 1)) / 2 ** n   # noqa: E731  P(X >= k)
    return {"p_two_sided": min(1.0, 2 * tail(max(b, c))), "p_one_sided": tail(b)}


def pair_table(rows: list[dict], definition: str) -> dict:
    """Paired counts for one flag definition over the pairs whose real case and control both have a run."""
    by_id = {r["id"]: r for r in rows}
    t = {"pairs": 0, "both": 0, "real_only": 0, "control_only": 0, "neither": 0}
    for r in rows:
        if r["kind"] != "real" or r["pair"] not in by_id:
            continue
        a, c = r["flags"][definition], by_id[r["pair"]]["flags"][definition]
        t["pairs"] += 1
        t["both" if a and c else "real_only" if a else "control_only" if c else "neither"] += 1
    t["real_flagged"] = t["both"] + t["real_only"]
    t["control_flagged"] = t["both"] + t["control_only"]
    return {**t, **exact_mcnemar(t["real_only"], t["control_only"])}


def evidence_lead_days(rows: list[dict], definition: str = "not_aggregator") -> list[int]:
    """For each flagged real case: days from the earliest counting event to the report date. The replay date
    itself is always 30 days before the report."""
    out = []
    for r in rows:
        if r["kind"] != "real" or not r["flags"][definition]:
            continue
        days = [S._day(e.get("date")) for e in r["events"] if S.counts_for(e, definition)]
        days = [d for d in days if d]
        if days:
            out.append((dt.date.fromisoformat(r["report_date"]) - min(days)).days)
    return out


def subsets(rows: list[dict], cases: list[dict]) -> dict[str, list[dict]]:
    """The four report sets: all 72 pairs or the 41 with no open report, each with and without the 5 pilot
    pairs (whose results were seen under the first rules)."""
    no_open = {c["id"] for c in cases if c["kind"] == "real" and c["no_open_report"]}
    no_open |= {c["pair"] for c in cases if c["id"] in no_open}
    pilots = pilot_ids(cases)
    return {"all_72": rows,
            "all_72_without_pilot": [r for r in rows if r["id"] not in pilots],
            "no_open_41": [r for r in rows if r["id"] in no_open],
            "no_open_41_without_pilot": [r for r in rows if r["id"] in no_open and r["id"] not in pilots]}


def gate_b(rows: list[dict], cases: list[dict]) -> dict:
    rows = [rescore(r) for r in rows]
    leak = {c["id"] for c in cases if c["leak_risk"]}
    sets = subsets(rows, cases)
    sets["all_72_without_leak_risk"] = [r for r in rows if r["id"] not in leak]
    out = {}
    for name, rs in sets.items():
        out[name] = {d: pair_table(rs, d) for d in S.FLAG_DEFINITIONS}
        lead = evidence_lead_days(rs)
        out[name]["evidence_lead_days"] = ({"n": len(lead), "median": statistics.median(lead),
                                            "min": min(lead), "max": max(lead)} if lead else {"n": 0})
    return out


def costs(rows: list[dict]) -> dict:
    if not rows:
        return {}
    med = lambda k: round(statistics.median(r[k] for r in rows), 1)   # noqa: E731
    return {"runs": len(rows), "median_seconds": med("seconds"), "median_tokens": med("tokens"),
            "mean_seconds": round(statistics.mean(r["seconds"] for r in rows), 1),
            "mean_tokens": round(statistics.mean(r["tokens"] for r in rows)),
            "mean_keenable_calls": round(statistics.mean(r["keenable_calls"] for r in rows), 1),
            "mean_steps": round(statistics.mean(r["steps_used"] for r in rows), 1),
            "notional_cost_usd_total": round(sum(r["cost_usd"] for r in rows), 2),
            "events_kept": sum(len(r["events"]) for r in rows),
            "events_stale": sum(sum(bool(e.get("stale")) for e in r["events"]) for r in rows),
            "events_dropped": sum(len(r["dropped"]) for r in rows),
            "dropped_by_rule": dict(sorted(_count(d["rule"] for r in rows for d in r["dropped"]).items())),
            "results_blocked": sum(r["counts"].get("blocked_dropped", 0) for r in rows),
            "results_after_as_of": sum(r["counts"].get("date_dropped", 0) for r in rows)}


def _count(xs) -> dict:
    out: dict = {}
    for x in xs:
        out[x] = out.get(x, 0) + 1
    return out


def stability(rows: list[dict]) -> dict:
    """Per case, how many of its repeat runs flagged, for each definition; and the share of cases where all
    runs agree."""
    rows = [rescore(r) for r in rows]
    by_case: dict[str, list[dict]] = {}
    for r in rows:
        by_case.setdefault(r["id"], []).append(r)
    out = {"cases": len(by_case), "runs": len(rows)}
    for d in S.FLAG_DEFINITIONS:
        per = {i: sum(r["flags"][d] for r in rs) for i, rs in by_case.items()}
        n = {i: len(rs) for i, rs in by_case.items()}
        out[d] = {"unanimous_cases": sum(per[i] in (0, n[i]) for i in per),
                  "real_flag_rate": _rate([(per[i], n[i]) for i in per if by_case[i][0]["kind"] == "real"]),
                  "control_flag_rate": _rate([(per[i], n[i]) for i in per if by_case[i][0]["kind"] == "control"]),
                  "per_case": {i: f"{per[i]}/{n[i]}" for i in sorted(per)}}
    return out


def _rate(xs: list[tuple[int, int]]) -> float | None:
    tot = sum(n for _, n in xs)
    return round(sum(k for k, _ in xs) / tot, 3) if tot else None


def unknown_aggregator_like(rows: list[dict]) -> list[str]:
    """Hosts of counting 'other' events, for a manual look; reported, never reclassified after the fact."""
    return sorted({S.host(e["source_url"]) for r in rows for e in rescore(r)["events"]
                   if e["source_kind"] == "other"})


def summarise(rows: list[dict], cases: list[dict] | None = None) -> dict:
    cases = cases if cases is not None else load_jsonl(CASES)
    real = [r for r in rows if r["kind"] == "real"]
    ctrl = [r for r in rows if r["kind"] == "control"]
    return {"gate_b": gate_b(rows, cases), "costs": {"real": costs(real), "control": costs(ctrl), "all": costs(rows)},
            "other_hosts": unknown_aggregator_like(rows)}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--build-cases", action="store_true")
    ap.add_argument("--run", type=int, help="run at most this many cases not yet run")
    ap.add_argument("--pilot", action="store_true", help="with --run: the pilot selection (5 real + 5 controls)")
    ap.add_argument("--parallel", type=int, default=MAX_PARALLEL)
    ap.add_argument("--model", default=S.MODEL)
    ap.add_argument("--stability", type=int, help="run at most this many stability runs not yet run")
    ap.add_argument("--summary", action="store_true")
    a = ap.parse_args(argv)
    if a.build_cases:
        cases = build_cases()
        write_cases(cases)
        real = [c for c in cases if c["kind"] == "real"]
        ctrl = [c for c in cases if c["kind"] == "control"]
        print(f"{len(real)} real + {len(ctrl)} control cases -> {CASES}")
        print(f"  real with no open report: {sum(c['no_open_report'] for c in real)}")
        print(f"  leak risk (report on or before {CUTOFF_END}): {sum(c['leak_risk'] for c in real)} pairs")
        print(f"  control match level: {dict(pd.Series([c['match_level'] for c in ctrl]).value_counts().sort_index())}")
        print(f"  distinct control substances: {len({c['atc'] for c in ctrl})}")
    if a.run:
        cases = load_jsonl(CASES)
        todo = pilot(cases) if a.pilot else cases
        s = run(todo[: a.run] if not a.pilot else todo, a.parallel, model=a.model)
        print(json.dumps(s, indent=2))
        if s["stopped"]:
            return 2
    if a.stability:
        cases = load_jsonl(CASES)
        todo = [{**c, "repeat": k} for k in range(1, STABILITY_REPEATS + 1) for c in stability_cases(cases)]
        s = run(todo[: a.stability], a.parallel, out=STABILITY, model=a.model)
        print(json.dumps(s, indent=2))
        if s["stopped"]:
            return 2
    if a.summary or a.run or a.stability:
        print(json.dumps(summarise(load_jsonl(RUNS)), indent=2))
        if STABILITY.exists():
            print(json.dumps({"stability": stability(load_jsonl(STABILITY))}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
