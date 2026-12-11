"""Publish the resolver's plans for the app: one plan per watched pack of every Swiss pharmacy.

    python -m resolver.publish --dry-run            # build the plans, print the summary, write nothing
    python -m resolver.publish                      # one run in ch_resolver_run, its plans in ch_resolver_plan
    python -m resolver.publish --mode agent --gtin 7680676540036 [--gtin ...]   # the agent, for single packs

Reads the watch lists from `ch_watch_item` and builds each plan on the newest BWL snapshot in the main
checkout's `data/`. The default is the fixed workflow: it is what ships (resolver/README.md), it calls no
model and takes about 20 ms per pack. The agent costs a model call per turn, so it runs only for packs that
are named.

A plan does not depend on the pharmacy (no tool reads a shelf), so each pack is planned once and written for
every pharmacy that watches it. The `plan` column holds the final plan exactly as `rules.apply` returns it.
A pack whose run fails gets a row with status 'failed' and the error; the other packs are still written.

A pharmacist's decision belongs to one run (ch_resolver_decision, migration 0023). When a pack's new plan has the
same steps, patient script and BWL status as its previous plan, the decision on the previous plan is copied to the
new run in the same transaction, unchanged, so a republish does not undo approvals (ARC-136).

Tables: supabase/migrations/0022_ch_resolver.sql and 0023. Nothing else is written, nothing is sent, nothing is ordered.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from collections import Counter

from resolver import agent, data, eval as E, forms, workflow
from resolver.data import BWL_CUBE, BWL_LABEL, REGISTER_LABEL, REGISTER_URL


def read_watch(conn) -> list[tuple[str, str]]:
    """(ch_pharmacy_id, gtin) of every watched pack."""
    return [(a, g) for a, g in conn.execute("select ch_pharmacy_id::text, gtin from ch_watch_item order by 1, 2").fetchall()]


def first_step(rec: dict) -> str:
    """The first open step of a run's plan, for the summary."""
    if rec["status"] != "ok":
        return "failed"
    if rec["plan"]["patient_script"] == "back_in_stock":
        return "back in stock"
    steps = rec["plan"]["steps"]
    return steps[0]["kind"] if steps else "no step"


def bwl_status(rec: dict) -> str:
    return rec["plan"]["bwl"]["status"] if rec["status"] == "ok" else "failed"


def build(snap, gtins: list[str], mode: str, searcher=None) -> dict[str, dict]:
    """One run record per GTIN. A crash on one pack is that pack's failed run, not the job's."""
    out = {}
    for g in gtins:
        try:
            out[g] = workflow.run(snap, g) if mode == "workflow" else agent.run(snap, g, searcher=searcher)
        except Exception as e:  # noqa: BLE001
            if type(e).__name__ == "RateLimited":
                raise
            out[g] = {"status": "failed", "plan": None, "interventions": [], "error": f"{type(e).__name__}: {str(e)[:300]}"}
    return out


def params(snap, mode: str, records: dict[str, dict], pharmacies: int) -> dict:
    cov = forms.coverage(snap.register)
    p = {"mode": mode, "commit": E.commit(), "draft": True,
         "note": "Plans are drafts for the pharmacist. The ladder is a model's reading of official documents; "
                 "no pharmacist has confirmed it. Nothing is sent or ordered.",
         "bwl_snapshot": snap.bwl_day.isoformat(), "register_date": snap.register_date,
         "partial_quantity_list_valid_from": snap.partial["valid_from"],
         "packs": len(records), "pharmacies": pharmacies,
         "first_step": dict(sorted(Counter(first_step(r) for r in records.values()).items())),
         "bwl_status": dict(sorted(Counter(bwl_status(r) for r in records.values()).items())),
         "form_table": {k: cov[k] for k in ("packs", "packs_mapped", "packs_unmapped", "packs_without_form", "names_in_table")},
         "sources": [{"label": BWL_LABEL, "url": BWL_CUBE, "date": snap.bwl_day.isoformat()},
                     {"label": REGISTER_LABEL, "url": REGISTER_URL, "date": snap.register_date},
                     {"label": snap.partial["title"], "url": snap.partial["url"], "date": snap.partial["valid_from"]}]}
    if mode == "agent":
        p.update(model=agent.MODEL, prompt_version=agent.PROMPT_VERSION, turn_budget=agent.TURN_BUDGET)
    return p


def _json(x):
    return json.loads(json.dumps(x, ensure_ascii=False, default=str))


def rows(run_id: int, watch: list[tuple[str, str]], records: dict[str, dict], mode: str) -> list[tuple]:
    from psycopg.types.json import Jsonb
    out = []
    for pharmacy, g in watch:
        r = records[g]
        out.append((run_id, pharmacy, g, mode, r["status"], Jsonb(_json(r["plan"])) if r["plan"] is not None else None,
                    Jsonb(_json(r.get("interventions") or [])), r.get("error")))
    return out


def unchanged(old: dict | None, new: dict | None) -> bool:
    """Whether a pharmacist's decision on `old` holds for `new`: the same steps, patient script and BWL status.
    Dates, the forecast and the notes may differ; they follow from BWL's newer snapshot, not from the ladder."""
    if not isinstance(old, dict) or not isinstance(new, dict):
        return False
    return (old.get("steps") == new.get("steps") and old.get("patient_script") == new.get("patient_script")
            and (old.get("bwl") or {}).get("status") == (new.get("bwl") or {}).get("status"))


# The plan each pack had in the newest earlier run, with that plan's decision if there is one.
PREVIOUS_SQL = ("select distinct on (p.ch_pharmacy_id, p.gtin) p.ch_pharmacy_id::text, p.gtin, p.status, p.plan, "
                "d.decision, d.note, d.decided_by, d.decided_by_pharmacy, d.decided_at "
                "from ch_resolver_plan p left join ch_resolver_decision d "
                "on d.run_id = p.run_id and d.ch_pharmacy_id = p.ch_pharmacy_id and d.gtin = p.gtin "
                "where p.run_id < %s order by p.ch_pharmacy_id, p.gtin, p.run_id desc")
CARRY_SQL = ("insert into ch_resolver_decision (run_id, ch_pharmacy_id, gtin, decision, note, decided_by, decided_by_pharmacy, decided_at) "
             "values (%s,%s,%s,%s,%s,%s,%s,%s) on conflict (run_id, ch_pharmacy_id, gtin) do nothing")


def carried(run_id: int, watch: list[tuple[str, str]], records: dict[str, dict], previous: list[tuple]) -> list[tuple]:
    """The decision rows to copy to the new run: only from the pack's immediately previous plan, only when that plan
    was decided and the new one is unchanged. The copy keeps decided_by and decided_at, so the page can tell it was
    decided on the earlier plan (web/lib/resolver-plan.ts loadDecision)."""
    prev = {(r[0], r[1]): r for r in previous}
    out = []
    for pharmacy, g in watch:
        rec, p = records[g], prev.get((pharmacy, g))
        if rec["status"] != "ok" or p is None or p[2] != "ok" or p[4] is None:
            continue
        if unchanged(p[3], _json(rec["plan"])):
            out.append((run_id, pharmacy, g, *p[4:9]))
    return out


def carry_decisions(conn, run_id: int, watch: list[tuple[str, str]], records: dict[str, dict]) -> int:
    """Copies the decisions that still hold to the new run (ARC-136). Without the decision table (migration 0023)
    there is nothing to carry."""
    if not conn.execute("select to_regclass('public.ch_resolver_decision') is not null").fetchone()[0]:
        return 0
    todo = carried(run_id, watch, records, conn.execute(PREVIOUS_SQL, (run_id,)).fetchall())
    if todo:
        with conn.cursor() as cur:
            cur.executemany(CARRY_SQL, todo)
    return len(todo)


def write(conn, snap, watch: list[tuple[str, str]], records: dict[str, dict], mode: str) -> tuple[int, int]:
    """The run, its plans and the decisions carried over, in the caller's transaction. Returns (run id, decisions carried)."""
    from psycopg.types.json import Jsonb
    par = params(snap, mode, records, len({a for a, _ in watch}))
    run_id = conn.execute("insert into ch_resolver_run (as_of, params) values (%s, %s) returning id",
                          (snap.bwl_day, Jsonb(_json(par)))).fetchone()[0]
    with conn.cursor() as cur:
        cur.executemany("insert into ch_resolver_plan (run_id, ch_pharmacy_id, gtin, mode, status, plan, interventions, error) "
                        "values (%s,%s,%s,%s,%s,%s,%s,%s)", rows(run_id, watch, records, mode))
    return run_id, carry_decisions(conn, run_id, watch, records)


def counts(conn) -> dict[str, int | None]:
    """Rows in the two tables (None when a table does not exist yet)."""
    out = {}
    for t in ("ch_resolver_run", "ch_resolver_plan"):
        exists = conn.execute("select to_regclass(%s) is not null", (f"public.{t}",)).fetchone()[0]
        out[t] = conn.execute(f"select count(*) from {t}").fetchone()[0] if exists else None
    return out


def summary(snap, watch: list[tuple[str, str]], records: dict[str, dict], mode: str) -> str:
    names = snap.register.set_index("gtin")["name"]
    lines = [f"Mode {mode}, BWL snapshot of {snap.bwl_day}, register of {snap.register_date}.",
             f"{len(watch)} watched packs of {len({a for a, _ in watch})} pharmacies, {len(records)} distinct packs.", ""]
    for g, r in records.items():
        kinds = "+".join(s["kind"] for s in r["plan"]["steps"]) if r["status"] == "ok" else f"FAILED: {r.get('error')}"
        script = r["plan"]["patient_script"] if r["status"] == "ok" else "-"
        lines.append(f"  {g}  {str(names.get(g, '?'))[:58]:58}  {first_step(r):22}  {script:14}  {kinds or 'no step'}")
    lines += ["", "First step of each plan:"]
    lines += [f"  {n:3d}  {k}" for k, n in sorted(Counter(first_step(records[g]) for _, g in watch).items(), key=lambda x: -x[1])]
    lines += ["", "BWL status of the watched packs (a plan for a pack without a report says what would be open if it "
                  "were short at this pharmacy):"]
    lines += [f"  {n:3d}  {k}" for k, n in sorted(Counter(bwl_status(records[g]) for _, g in watch).items(), key=lambda x: -x[1])]
    n_int = sum(len(r.get("interventions") or []) for r in records.values())
    lines.append(f"Corrections by the rules: {n_int}.")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dry-run", action="store_true", help="build and print, write nothing")
    ap.add_argument("--mode", default="workflow", choices=["workflow", "agent"])
    ap.add_argument("--gtin", action="append", default=[], help="only these packs (needed for --mode agent)")
    ap.add_argument("--as-of", default=None, help="BWL snapshot on or before this day (default: the newest)")
    args = ap.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if args.mode == "agent" and not args.gtin:
        ap.error("--mode agent needs --gtin: the agent runs for named packs only (a model call per turn)")
    from early_warning.stockup import connect
    snap = data.snapshot(dt.date.fromisoformat(args.as_of) if args.as_of else None)
    with connect() as conn:
        watch = read_watch(conn)
        if args.gtin:
            watch = [(a, g) for a, g in watch if g in set(args.gtin)]
            missing = sorted(set(args.gtin) - {g for _, g in watch})
            if missing:
                print(f"Not on any watch list, so not published: {', '.join(missing)}")
        if not watch:
            print("No watched pack to plan.")
            return 0
        records = build(snap, list(dict.fromkeys(g for _, g in watch)), args.mode)
        print(summary(snap, watch, records, args.mode))
        before = counts(conn)
        if args.dry_run:
            print(f"\nDry run: nothing written. Rows now: {before}.")
            return 0
        if before["ch_resolver_run"] is None:
            raise SystemExit("ch_resolver_run does not exist: apply supabase/migrations/0022_ch_resolver.sql first")
        run_id, kept = write(conn, snap, watch, records, args.mode)
        conn.commit()
        print(f"\nPublished run {run_id}: {len(watch)} plans, {kept} decisions carried over to unchanged plans. "
              f"Rows before: {before}. Rows after: {counts(conn)}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
