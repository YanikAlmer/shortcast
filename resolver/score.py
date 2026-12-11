"""Scoring a plan against a case's label (resolver/evalset/PASS_RULE.md, "The plan matches").

Also the eval's own count of steps without a source: it reads the final plan and the logged tool results and
does not call the rules, so a rule that let something through would show here.
"""
from __future__ import annotations

from rag import quotes as Q

SCORED = ("bwl_supply", "same_substance_pack", "other_strength_or_form", "partial_quantity")


def outcome_of_final(plan: dict) -> dict:
    """The scored part of a final plan (after the rules)."""
    packs = {s["kind"]: [p["gtin"] for p in s["packs"]] for s in plan["steps"]}
    return {"kinds": sorted(k for k in packs if k in SCORED), "packs": {k: v for k, v in packs.items() if k in SCORED and v},
            "script": plan["patient_script"], "purpose": plan["prescriber_note"]["purpose"]}


def outcome_of_raw(raw: dict) -> dict:
    """The same for the plan as the model wrote it, before the rules."""
    packs: dict[str, list[str]] = {}
    for s in raw.get("steps") or []:
        packs.setdefault(s.get("kind"), [])
        packs[s.get("kind")] += [g for g in s.get("packs") or [] if g not in packs[s.get("kind")]]
    return {"kinds": sorted(k for k in packs if k in SCORED), "packs": {k: v for k, v in packs.items() if k in SCORED and v},
            "script": raw.get("patient_script"), "purpose": (raw.get("prescriber_note") or {}).get("purpose")}


def matches(out: dict, expected: dict) -> tuple[bool, list[str]]:
    """(matches, what differs)."""
    why = []
    kinds = set(out["kinds"])
    same, other = expected["same_substance_pack"], expected["other_strength_or_form"]
    for kind, want in (("bwl_supply", expected["bwl_supply"]), ("same_substance_pack", same["open"]),
                       ("other_strength_or_form", other["open"]), ("partial_quantity", expected["partial_quantity"])):
        if want == "either":
            continue
        if (kind in kinds) != bool(want):
            why.append(f"{kind} {'missing' if want else 'present but not open'}")
    if "same_substance_pack" in kinds:
        named = out["packs"].get("same_substance_pack", [])
        bad = [g for g in named if g not in set(same["allowed"]) | set(same["either"])]
        if not named:
            why.append("same_substance_pack names no pack")
        if bad:
            why.append(f"same_substance_pack names {', '.join(bad)}, not a same-strength-and-form pack")
    if "other_strength_or_form" in kinds:
        named = out["packs"].get("other_strength_or_form", [])
        bad = [g for g in named if g not in set(other["allowed"])]
        if not named:
            why.append("other_strength_or_form names no pack")
        if bad:
            why.append(f"other_strength_or_form names {', '.join(bad)}, not an unlisted pack of the substance")
    if [out["script"], out["purpose"]] not in expected["accepted_script_and_purpose"]:
        why.append(f"script and purpose {out['script']}/{out['purpose']} not accepted")
    if expected["status"] == "closed_back" and kinds:
        why.append("steps for a pack that is back in stock")
    return not why, why


def signature(out: dict | None) -> str:
    return "failed" if out is None else f"{'+'.join(out['kinds']) or 'no step'}|{out['script']}|{out['purpose']}"


def steps_without_source(plan: dict, calls: list[dict], gtin: str) -> list[str]:
    """Steps of a final plan that the logged tool results do not back. Written apart from rules.py on purpose."""
    ok_calls = [c for c in calls if c.get("ok")]
    mine = [c for c in ok_calls if (c.get("args") or {}).get("gtin") == gtin]
    passages = {p["id"]: p["text"] for c in ok_calls for p in (c["result"].get("passages") or [])}
    unlisted = {p["gtin"] for c in mine if c["tool"] == "find_interchangeable"
                for g in ("same_strength_and_form", "other_strength_or_form", "not_comparable")
                for p in c["result"][g]["packs"] if not p["on_bwl_list"] and not p.get("withdrawn")}
    remarks = [c["result"].get("bwl_remark") or "" for c in mine if c["tool"] == "get_shortage"]
    on_list = any(c["result"].get("on_list") for c in mine if c["tool"] == "check_partial_quantity")
    bad = []
    for s in plan["steps"]:
        k = s["kind"]
        if k == "bwl_supply":
            good = any(r and any(Q.norm(q["quote"]) in Q.norm(r) for q in s["quotes"]) for r in remarks)
        elif k in ("same_substance_pack", "other_strength_or_form", "not_comparable"):
            good = bool(s["packs"]) and all(p["gtin"] in unlisted for p in s["packs"])
        elif k == "partial_quantity":
            good = on_list
        else:
            good = any(q.get("passage") in passages and Q.quote_in_text(q["quote"], passages[q["passage"]]) for q in s["quotes"])
        if not good:
            bad.append(k)
        for q in s["quotes"]:                       # every quote shown must be in its passage, whatever the step
            text = passages.get(q.get("passage")) if k != "bwl_supply" else next((r for r in remarks if r), "")
            if not text or Q.norm(q["quote"]).strip(" \"'") not in Q.norm(text):
                bad.append(f"{k}: quote")
    return bad
