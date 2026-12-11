"""The fixed code path: every tool in one fixed order, the plan filled by rule. No model call.

This is the comparison the course question "why an agent" needs. It reads the same tool results the agent
reads and hands the same `Plan` to the same rules (rules.py).

  T1 get_shortage   T2 get_forecast   T3 find_interchangeable   T4 check_partial_quantity   T5 check_foreign_pack
  T6 the fixed citations (citations.py) in place of search_guidance, for the import and magistral steps

How the plan is filled:
  bwl_supply              BWL's remark matches one of the supply phrases below and is not a withdrawal; the
                          matching German phrase is the quote
  same_substance_pack     the tool's same_strength_and_form group has a pack that is not on BWL's list and was
                          not reported withdrawn
  other_strength_or_form  its other_strength_or_form group has one
  not_comparable          its not_comparable group has one: a register name shows no strength (ARC-128)
  partial_quantity        the tool says the substance is on BWL's list
  import, magistral       added when no bwl_supply step and no pack step is open, with the circular's quote: BAG's
                          order puts them after any Swiss alternative (ARC-128)
The first packs of each group are named, in the tool's own order (closest first, then packs of the short pack's
own dispensing category and pack size, then by holder).
"""
from __future__ import annotations

import re
import time

from resolver import citations, rules, tools
from resolver import plan as P
from resolver.data import Snapshot

ORDER = ("get_shortage", "get_forecast", "find_interchangeable", "check_partial_quantity", "check_foreign_pack")
# BWL's standard remarks that say the market is still supplied with the product itself.
NOT_COMPARABLE_NOTE = ("Authorised packs of the same substance. The register does not show whether their strength is the "
                       "same as this pack's: compare them by hand.")
SUPPLY = re.compile(r"pflichtlagerware|ausl.ndischer aufmachung|kurzem verfall|beschr.nkt lieferbar|aktuell lieferbar", re.I)


def supply_phrase(remark: str) -> str | None:
    """The German phrase of BWL's remark that says the product is still supplied, or None."""
    from predict_ch.duration import WITHDRAWN
    if not remark or WITHDRAWN.search(remark):
        return None
    for block in re.split(r"\s{2,}", remark):
        german = block.split(" / ")[0].strip()
        if SUPPLY.search(german):
            return german
    return None


def _unlisted(group: dict) -> list[str]:
    """The group's packs that can be offered: not on BWL's list, not reported withdrawn."""
    return [p["gtin"] for p in group["packs"] if not p["on_bwl_list"] and not p.get("withdrawn")]


def draft(calls: list[dict], gtin: str) -> dict:
    """The plan as a dict in the Plan schema, from the tool results."""
    by = {c["tool"]: (c["id"], c["result"]) for c in calls if c.get("ok")}
    steps = []
    status = by["get_shortage"][1]["status"] if "get_shortage" in by else "not_listed"
    back = status == "closed_back"
    if not back:
        if "get_shortage" in by:
            sid, sh = by["get_shortage"]
            phrase = supply_phrase(sh.get("bwl_remark") or "") if status in ("open", "announced") else None
            if phrase:
                steps.append({"kind": "bwl_supply", "evidence": [sid], "quotes": [{"passage": sid, "quote": phrase}],
                              "note": "BWL's remark on the report says the market is still supplied with this product."})
        if "find_interchangeable" in by:
            fid, fi = by["find_interchangeable"]
            same = _unlisted(fi["same_strength_and_form"])
            other = _unlisted(fi["other_strength_or_form"])
            unknown = _unlisted(fi["not_comparable"])
            if same:
                steps.append({"kind": "same_substance_pack", "evidence": [fid], "packs": same[: P.MAX_PACKS],
                              "note": "Authorised packs with the same substance, strength and form that are not on BWL's list."})
            if other:
                steps.append({"kind": "other_strength_or_form", "evidence": [fid], "packs": other[: P.MAX_PACKS],
                              "note": "Authorised packs of the same substance in another strength or form."})
            if unknown:
                steps.append({"kind": "not_comparable", "evidence": [fid], "packs": unknown[: P.MAX_PACKS],
                              "note": NOT_COMPARABLE_NOTE})
        if "check_partial_quantity" in by and by["check_partial_quantity"][1]["on_list"]:
            steps.append({"kind": "partial_quantity", "evidence": [by["check_partial_quantity"][0]],
                          "note": "The substance is on BWL's list for partial quantities."})
        kinds = {s["kind"] for s in steps}
        if not kinds & {"bwl_supply", *P.PACK_KINDS}:
            ev = [by["check_foreign_pack"][0]] if "check_foreign_pack" in by else []
            steps.append({"kind": "import", "evidence": ev, "quotes": citations.for_kind("import"),
                          "note": "Next in BAG's order after a Swiss alternative. Not checked for this pack."})
            steps.append({"kind": "magistral", "evidence": [], "quotes": citations.for_kind("magistral"),
                          "note": "Last in BAG's order. Not checked for this pack."})
    kinds = {s["kind"] for s in steps}
    purpose = P.purpose_for(kinds, back)
    return {"gtin": gtin, "steps": steps, "patient_script": P.script_for(kinds, back),
            "prescriber_note": {"purpose": purpose, "text": rules.NOTE_TEXT.get(purpose, "")}}


def run(snap: Snapshot, gtin: str) -> dict:
    """One run of the workflow. Same record shape as agent.run()."""
    t0 = time.perf_counter()
    calls = []
    for n, name in enumerate(ORDER, start=1):
        tt = time.perf_counter()
        rec = {"id": f"T{n}", "tool": name, "args": {"gtin": gtin}}
        try:
            rec.update(ok=True, result=tools.run_tool(snap, name, {"gtin": gtin}))
        except tools.ToolError as e:
            rec.update(ok=False, error=str(e))
        rec["seconds"] = round(time.perf_counter() - tt, 3)
        calls.append(rec)
    bad = citations.verify()
    calls.append({"id": f"T{len(ORDER) + 1}", "tool": "fixed_citations", "args": {}, "ok": True, "seconds": 0.0,
                  "result": {"passages": citations.passages(), "not_verified": bad}})
    out = {"mode": "workflow", "gtin": gtin, "model": None, "as_of": snap.as_of.isoformat(),
           "turns": [{"turn": 1, "action": "fixed order", "calls": calls}], "calls": calls,
           "tokens": {}, "tokens_total": 0, "model_seconds": 0.0}
    if not any(c["ok"] for c in calls[:1]):           # the GTIN is not in the register: nothing to plan
        out.update(status="failed", error=calls[0].get("error", "get_shortage failed"), raw_plan=None,
                   plan=None, interventions=[], seconds=round(time.perf_counter() - t0, 2))
        return out
    raw = draft(calls, gtin)
    try:
        plan = P.validate(raw, gtin)
    except P.InvalidPlan as e:
        out.update(status="failed", error=f"invalid plan: {e}", raw_plan=raw, plan=None, interventions=[],
                   seconds=round(time.perf_counter() - t0, 2))
        return out
    final, log = rules.apply(plan, calls, snap)
    out.update(status="ok", error=None, raw_plan=raw, plan=final, interventions=log,
               seconds=round(time.perf_counter() - t0, 2))
    return out
