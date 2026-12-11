"""Command line: the plan for one pack, with its sources.

    python -m resolver 7680676540036                # the agent (model calls through `claude -p`)
    python -m resolver 7680676540036 --workflow     # the fixed code path, no model call
    python -m resolver 7680676540036 --json         # the whole run record: turns, tool calls, tokens, seconds
    python -m resolver 7680676540036 --as-of 2026-12-06 --lang de

Nothing is sent or ordered. The patient message is printed from the fixed scripts (the English and German
texts of web/lib/comms/scripts.ts, copied in resolver/scripts.py and checked against that file by a test).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys

from resolver import scripts

TITLES = {
    "bwl_supply": "BWL's remark: the market is still supplied with this product",
    "same_substance_pack": "Another pack with the same substance, strength and form",
    "other_strength_or_form": "Same substance in another strength or form (the draft assumes: check with the prescriber)",
    "not_comparable": "Same substance; the register does not show whether the strength is the same: compare by hand",
    "partial_quantity": "Partial quantity (the substance is on BWL's list)",
    "import": "Import (BAG's order, step 2). Not checked for this pack",
    "magistral": "Magistral preparation (BAG's order, step 3). Not checked for this pack",
}
FLAGS = {
    "form_differs": "the register names the form differently: compare the forms before dispensing",
    "strength_notation_differs": "one name gives the amount alone, the other in a stated volume: compare the strengths before dispensing",
    "authorised_not_verified_available": "authorised packs; market, Spezialitätenliste and wholesaler stock are not checked",
    "not_checked_for_this_pack": "rests on the quoted passage only; nothing was checked for this pack",
    "narcotic": "narcotic (category A+): the narcotics rules are not checked (draft, not confirmed by a pharmacist)",
}


def render(run: dict, lang: str = "en") -> str:
    if run["status"] != "ok":
        return f"No plan: {run['error']}"
    p = run["plan"]
    pk, bwl = p["pack"], p["bwl"]
    out = [f"PLAN (draft) for {pk['name']}, {pk['pack_size']}  [GTIN {pk['gtin']}]",
           f"{pk['holder']}; substance {pk['substance']} (ATC {pk['atc']}); category {pk.get('dispensing_category') or '?'}",
           "", p["ladder_note"], "",
           f"BWL, snapshot {bwl['snapshot']}: {bwl['status']}"
           + (f", since {bwl['since']}. {bwl['expected_end_note']}" if bwl.get("since") else "")]
    if bwl.get("remark"):
        out += [f"  BWL's remark: {bwl['remark']}", f"  Source: {bwl['source_url']}"]
    if p["forecast"]:
        f = p["forecast"]["forecast"]
        if "text" in f:            # the calibrated reading of BWL's date (ARC-86)
            out += ["", f"BWL's date and its track record (from {f['counted_from']}): {f['text']}"]
        else:                      # a plan stored before ARC-86: the duration model's probabilities
            out += ["", f"Duration model: {f['still_short_in_30_days']:.0%} still short in 30 days, "
                        f"{f['still_short_in_90_days']:.0%} in 90 days (from {f['counted_from']})."]
        if p["forecast"].get("accuracy"):
            out.append(f"  {p['forecast']['accuracy']}")
    out += ["", "OPEN STEPS" if p["steps"] else "OPEN STEPS: none"]
    for n, s in enumerate(p["steps"], start=1):
        shown = f"  ({s['shown']} of {s['total']} shown)" if s.get("total", 0) > s.get("shown", s.get("total", 0)) else ""
        out.append(f"{n}. {TITLES[s['kind']]}{shown}")
        for pack in s["packs"]:
            out.append(f"     - {pack['name']}, {pack['pack_size']} ({pack['holder']})  GTIN {pack['gtin']}")
        if s.get("list_entry"):
            out.append(f"     List entry: {s['list_entry']}  ({s['list_source']['label']}, {s['list_source']['url']})")
        if s["note"]:
            out.append(f"     {s['note']}")
        for q in s["quotes"]:
            out.append(f"     «{q['quote']}»")
            out.append(f"       {q.get('where') or ''}{', ' + q['date'] if q.get('date') else ''}  {q.get('url') or ''}")
        for q in s.get("basis") or []:
            out.append(f"     Official basis: «{q['quote']}»")
            out.append(f"       {q['where']}{', ' + q['date'] if q.get('date') else ''}  {q['url']}")
        for fl in s["flags"]:
            out.append(f"     Note: {FLAGS[fl]}")
        if s.get("manual_check"):
            out.append(f"     Check by hand: {s['manual_check']['page']} ({s['manual_check']['look_for']})")
        out.append(f"     Rests on: {', '.join(s['evidence']) or 'the quoted passage'}")
    note = p["prescriber_note"]
    out += ["", f"NOTE TO THE PRESCRIBER (draft, purpose: {note['purpose']})", f"  {note['text'] or 'None needed.'}", "",
            f"PATIENT MESSAGE (fixed script '{p['patient_script']}', {lang}; not sent)",
            f"  {scripts.BODY[lang][p['patient_script']]}", f"  Before approving: {p['patient_script_precondition']}"]
    for m in p["manual_checks"]:
        out += ["", f"TO CHECK BY HAND: {m['page']}", f"  {m['why']}"]
    if run["interventions"]:
        out += ["", f"RULES: {len(run['interventions'])} correction(s) to the draft"]
        out += [f"  [{i['rule']}] {i['where']}: {i['what']}" for i in run["interventions"]]
    calls = run["calls"]
    out += ["", f"RUN: {run['mode']}" + (f", {run['model']}" if run.get("model") else "")
            + f", {len(run['turns'])} turn(s), {len(calls)} tool call(s), {run.get('tokens_total', 0):,} tokens, {run['seconds']} s"]
    out += [f"  [{c['id']}] {c['tool']}({c['args'].get('question') or c['args'].get('gtin') or ''}) "
            f"{'ok' if c['ok'] else 'ERROR: ' + c['error']}" for c in calls]
    return "\n".join(out)


def main() -> None:
    ap = argparse.ArgumentParser(prog="python -m resolver", description="Draft plan for one short Swiss pack.")
    ap.add_argument("gtin")
    ap.add_argument("--workflow", action="store_true", help="the fixed code path instead of the agent")
    ap.add_argument("--pharmacy", default="", help="the pharmacy's name (shown to the model; no data is read for it)")
    ap.add_argument("--as-of", default=None, help="YYYY-MM-DD: BWL's snapshot on or before this day (default: the newest)")
    ap.add_argument("--lang", default="en", choices=["en", "de"], help="language of the patient script shown")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    from resolver import agent, data, workflow
    snap = data.snapshot(dt.date.fromisoformat(args.as_of) if args.as_of else None)
    run = workflow.run(snap, args.gtin) if args.workflow else agent.run(snap, args.gtin, pharmacy=args.pharmacy)
    print(json.dumps(run, ensure_ascii=False, indent=1, default=str) if args.json else render(run, args.lang))


if __name__ == "__main__":
    main()
