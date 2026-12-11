"""The Plan: what the agent (or the fixed workflow) hands to the rules, in one fixed shape.

A plan lists the steps of the DRAFT Swiss alternatives ladder that are open for one pack, a draft note to the
prescriber and the key of one fixed patient script. The ladder is a reading of official documents by a model;
no pharmacist has confirmed it (resolver/README.md).

Ladder, in order:
  bwl_supply              BWL's own remark on the report says the market is still supplied with this product
                          (compulsory stock, goods in foreign packaging, short-expiry goods, limited or current
                          delivery). Rests on get_shortage; the step quotes the remark.
  same_substance_pack     another authorised pack with the same substance, strength and form, not on BWL's list
                          (BAG circular of 29 Apr 2025, step 1; Art. 52a KVG). Rests on find_interchangeable.
  other_strength_or_form  another authorised pack of the same substance whose register entry shows another
                          strength or form; the draft assumes it needs the prescriber's agreement (ARC-136).
                          Rests on find_interchangeable.
  not_comparable          another authorised pack of the same substance where a register name shows no strength
                          (the short pack's or the other pack's) and the form may be the same: the pharmacist
                          compares them by hand. It may be the same pack or another strength (ARC-128).
                          Rests on find_interchangeable.
  partial_quantity        the substance is on BWL's list for partial quantities. Rests on check_partial_quantity.
  import                  an imported medicine (circular step 2, Art. 49 AMBV). No tool can check it for a pack:
                          it rests on a quoted official passage only.
  magistral               a magistral preparation (circular step 3). Rests on a quoted official passage only.
Import and magistral come after a Swiss alternative in BAG's order, so they stay in a plan only when no step
names an authorised pack of the same substance and BWL's remark does not say the product is still supplied.
A medicine with a different active substance is never a step: the prescriber decides (rule R10).

The model fills `Plan`. `validate()` checks the shape; a plan that does not validate is a failed run and is
not repaired. The rules (rules.py) then decide what stays.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

KINDS = ("bwl_supply", "same_substance_pack", "other_strength_or_form", "not_comparable", "partial_quantity", "import",
         "magistral")
PACK_KINDS = ("same_substance_pack", "other_strength_or_form", "not_comparable")
QUOTE_ONLY_KINDS = ("import", "magistral")
SCRIPTS = ("set_aside", "solution_ready", "see_doctor", "back_in_stock")   # web/lib/comms/scripts.ts
PURPOSES = ("none", "inform_substitution", "ask_agreement", "compare_first", "ask_new_prescription")
MAX_NOTE, MAX_PRESCRIBER_TEXT, MAX_PACKS, MAX_QUOTES = 300, 900, 4, 3

Kind = Literal["bwl_supply", "same_substance_pack", "other_strength_or_form", "not_comparable", "partial_quantity", "import",
               "magistral"]


class Quote(BaseModel):
    model_config = ConfigDict(extra="forbid")
    passage: str = Field(description="id of a passage a search_guidance call returned in this run, or the "
                                     "tool-call id (T1, T2, ...) of the get_shortage call when quoting BWL's remark")
    quote: str = Field(description="copied word for word from that passage, at least 25 characters")


class Step(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Kind
    evidence: list[str] = Field(default_factory=list, description="ids of the tool calls this step rests on (T1, T2, ...)")
    packs: list[str] = Field(default_factory=list, max_length=MAX_PACKS,
                             description="GTINs from find_interchangeable; only for the three pack steps")
    quotes: list[Quote] = Field(default_factory=list, max_length=MAX_QUOTES)
    note: str = Field(default="", max_length=MAX_NOTE, description="one or two plain sentences for the pharmacist")


class PrescriberNote(BaseModel):
    model_config = ConfigDict(extra="forbid")
    purpose: Literal["none", "inform_substitution", "ask_agreement", "compare_first", "ask_new_prescription"]
    text: str = Field(default="", max_length=MAX_PRESCRIBER_TEXT)


class Plan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    gtin: str = Field(pattern=r"^7680\d{9}$")
    steps: list[Step] = Field(default_factory=list, max_length=8)
    prescriber_note: PrescriberNote
    patient_script: Literal["set_aside", "solution_ready", "see_doctor", "back_in_stock"]


class InvalidPlan(ValueError):
    pass


def validate(raw: object, gtin: str) -> Plan:
    """The plan as a model, or InvalidPlan. Nothing is repaired."""
    try:
        plan = Plan.model_validate(raw)
    except ValidationError as e:
        raise InvalidPlan("; ".join(f"{'.'.join(str(x) for x in err['loc'])}: {err['msg']}" for err in e.errors()[:5])) from e
    if plan.gtin != gtin:
        raise InvalidPlan(f"the plan is for GTIN {plan.gtin}, the case is {gtin}")
    return plan


def model_schema() -> dict:
    """JSON schema of the plan for the model call: the pydantic schema with its references inlined (the
    `claude -p --json-schema` flag takes one self-contained object)."""
    s = Plan.model_json_schema()
    defs = s.pop("$defs", {})

    def inline(node):
        if isinstance(node, dict):
            if "$ref" in node:
                return inline(dict(defs[node["$ref"].rsplit("/", 1)[-1]]))
            return {k: inline(v) for k, v in node.items() if k not in ("title", "default")}
        if isinstance(node, list):
            return [inline(v) for v in node]
        return node
    return inline(s)


# Which script and which note follow from the steps that are left: decided in code, in ladder order.
def script_for(kinds: set[str], back_in_stock: bool) -> str:
    """`back_in_stock` is BWL's status closed_back only: a report closed without a word on availability
    (closed_unclear) keeps its ladder and gets the script of its steps. A plan whose only pack step is
    not_comparable gets 'solution_ready': the pharmacist has something to discuss once the packs are compared."""
    if back_in_stock:
        return "back_in_stock"
    if kinds & {"bwl_supply", "same_substance_pack"}:
        return "set_aside"
    if kinds & {"other_strength_or_form", "not_comparable"}:
        return "solution_ready"
    return "see_doctor"


def purpose_for(kinds: set[str], back_in_stock: bool) -> str:
    if back_in_stock or "bwl_supply" in kinds:
        return "none"
    if "same_substance_pack" in kinds:
        return "inform_substitution"
    if "not_comparable" in kinds:          # its text also covers the packs of another strength (ARC-128)
        return "compare_first"
    if "other_strength_or_form" in kinds:
        return "ask_agreement"
    return "ask_new_prescription"
