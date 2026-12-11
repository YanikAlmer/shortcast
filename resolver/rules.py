"""The rules: code that runs on a finished plan and decides what stays in it.

The model (or the workflow) hands in a `Plan`. Nothing in it is trusted: every step is compared with the tool
results of the same run and with the data itself. What fails is dropped, moved or replaced, and each such act
is recorded as an intervention, so the number of interventions is the raw error rate of whoever wrote the plan.

  source      a step stays only if a tool result of this run backs it:
                bwl_supply              a get_shortage result for this pack with an open report and a remark
                same_substance_pack,    a find_interchangeable result for this pack; each pack named must be in it,
                other_strength_or_form, must not be on BWL's list itself and must not be a pack BWL reported as
                not_comparable          withdrawn from the market at any time
                partial_quantity        a check_partial_quantity result for this pack that says "on the list"
                import, magistral       at least one checked quote from an official passage
  quote       a quote must stand word for word in the passage it names, and that passage must have been
              returned to this run (rag/quotes.py). BWL's remark is quoted from the get_shortage result.
  strength    a pack stays under same_substance_pack only if the register gives both packs the same strength,
              or the same amount once alone and once in a stated volume ("500 mg" and "500 mg/100 ml", flagged),
              and their declared amounts do not contradict it; a combination or a concentration per ml only
              matches itself. Otherwise it moves to other_strength_or_form, or to not_comparable when one of
              the two has no strength and the form may be the same. Such a pack never stays under
              other_strength_or_form; a pack whose form is clearly another always may
  R10         a medicine with a different active substance is never a step: a pack with another ATC code or
              with another set of declared substances, or a step whose note names another substance, leaves
              the ladder, and the prescriber note says the choice is the prescriber's. The name the model wrote
              is not carried over (no official source)
  order       import and magistral come after a Swiss alternative in BAG's order: they are dropped while BWL's
              remark says the product is still supplied or a step names an authorised pack of the substance
  no_dose     a sentence with a dosing instruction or a recommendation of a medicine is removed from every
              free text (step notes, prescriber note)
  back        a pack BWL reports back in stock gets no step. A report BWL closed without saying the pack is
              available (closed_unclear) keeps its ladder
  narcotic    a pack of dispensing category A+ gets a flag on every pack step and one fixed sentence in the
              prescriber note. The sentence states no law: a pharmacist has to confirm it
  basis       the official passage a step kind rests on is the same for every pack, so code attaches it from a
              table (citations.py), each quote checked word for word against the corpus when it is used
  script      the patient message is one of the four fixed scripts, by key, set from the steps that are left,
              and carries the condition the pharmacist must check before approving it (SCRIPT_PRECONDITION)
  purpose     the prescriber note's purpose is set from the steps that are left; if the model's purpose
              differs, its text is replaced by the fixed text for the right purpose

`apply()` returns the final plan as a dict with the register's own pack names (the model supplies GTINs only),
and the list of interventions.
"""
from __future__ import annotations

import re

from rag import quotes as Q

from resolver import citations
from resolver import plan as P
from resolver import tools as T
from resolver.data import Snapshot

MIN_REMARK_QUOTE = 12
LADDER_NOTE = ("DRAFT ladder: a reading of official documents by a model. No pharmacist has confirmed it. "
               "The pharmacist decides and approves; nothing is ordered or sent.")
NOTE_CLOSING = "The choice of medicine and dose is yours. This note is a draft; the pharmacist reviews it before it is sent."
NOTE_TEXT = {
    "inform_substitution": "The prescribed pack cannot be supplied at present. The pharmacy can dispense a pack with "
                           "the same active substance, strength and form from the list below, and informs you of the "
                           "substitution.",
    "ask_agreement": "The prescribed pack cannot be supplied at present, and no pack with the same strength and form "
                     "was found. Packs of the same active substance in another strength or form are listed below. "
                     "Dispensing one of them needs your agreement.",
    "ask_new_prescription": "The prescribed pack cannot be supplied at present, and the pharmacy found no pack of the "
                            "same active substance that it can dispense. A medicine with a different active "
                            "substance is your decision.",
    # ARC-128: a register name that shows no strength is not "no same pack found"; the packs are compared by hand.
    "compare_first": "The prescribed pack cannot be supplied at present. For the packs of the same active substance "
                     "listed below, the register does not show whether the strength is the same; the pharmacy "
                     "compares them before it dispenses one. Dispensing another strength or form needs your agreement.",
}
# What must be true before the pharmacist approves the patient message. Set in code and shown with the script:
# the register and BWL's remark say nothing about this pharmacy's shelf, and no tool asks the prescriber.
SCRIPT_PRECONDITION = {
    "set_aside": "Send only after the pack (or the alternative pack) has been ordered, has arrived and is set aside "
                 "for the patient. The plan does not know the pharmacy's shelf.",
    "solution_ready": "Send only after the prescriber has agreed to the other strength or form.",
    "see_doctor": "Send only when the note for the prescriber is ready to be picked up.",
    "back_in_stock": "Send only when the pack is on the shelf and set aside for the patient.",
}
R10_LINE = "A medicine with a different active substance is your decision; the pharmacy does not propose one."
# Dispensing category A+ (narcotics). A cautious sentence that states no law: no article was read for it, so it is a
# draft a pharmacist must confirm (`narcotic.confirmed` is False in the plan) (ARC-128).
NARCOTIC = "A+"
NARCOTIC_LINE = ("This medicine is a narcotic (dispensing category A+). This plan has not checked the narcotics rules "
                 "for dispensing another pack, strength or form; the pharmacy checks them before it dispenses.")
# The tool group each pack step draws from, for the step's `total`.
GROUP_OF = {"same_substance_pack": "same_strength_and_form", "other_strength_or_form": "other_strength_or_form",
            "not_comparable": "not_comparable"}

# Words of the register's substance column that are not a substance name by themselves (salts, forms, fillers).
GENERIC_WORDS = {"anhydric", "monohydric", "dihydric", "trihydric", "hydrochlorid", "dihydrochlorid", "chlorid",
                 "natrium", "natric", "calcium", "calcic", "magnesi", "magnesium", "extract", "ethanolic",
                 "corresp", "solutio", "praeparatio", "vaccinum", "humanum", "human", "conjugat", "adsorbat",
                 "inactivat", "attenuat", "recombinant", "liquidum", "liquid", "spissum", "siccum", "normat",
                 "raffinat", "aetherole", "aetheroleum", "tinctura", "pulvis", "micronisat", "phosphas",
                 "sulfuric", "aluminii", "alumini", "hydroxid", "hydroxidum", "oxidum", "dioxid", "carbonas",
                 "hydrogenocarbonas", "gluconas", "tartras", "fumaras", "succinas", "mesilas", "maleas", "acetas",
                 "concentrat", "lyophil", "medicinal"}     # also words of pharmaceutical forms ("concentrate")

# A sentence ends at . ! ? before a capital, a digit or a quotation mark, but not after a one-letter
# abbreviation ("i.v. 500") or a number ("1. Dezember").
_SENT = re.compile(r"(?<![ .(][A-Za-z]\.)(?<!\d\.)(?<=[.!?])\s+(?=[A-ZÄÖÜ0-9\"«(])")
# A dosing instruction: how much, how often. A strength or a pack size in a product name ("500 mg",
# "100 x 2 ml") is not one.
_DOSE = re.compile(
    r"\b\d+\s?(?:x|×)\s?(?:t[äa]gl|daily|per day|a day|pro tag|par jour|/\s?d\b)"         # 3x daily
    r"|\b\d(?:\s?-\s?\d){2,3}\b"                                                       # 1-0-1
    r"|\b(?:once|twice|three times|\d+\s?times)\s+(?:a|per|each)\s+(?:day|week)|\b(?:once|twice)\s+daily\b"
    r"|\bevery \d+ ?(?:h|hours?|days?)\b|\b\d+\s?(?:mg|g|ml|tablets?|capsules?)\s+(?:daily|per day|a day)\b"
    r"|\b(?:\d+\s?(?:x|mal)\s+t[äa]glich|t[äa]glich\s+\d|pro tag|alle \d+ ?(?:h|stunden|tage)|morgens und abends)\b"
    r"|\b(?:fois par jour|toutes les \d+ ?heures)\b"
    r"|\bmg\s?/\s?kg\b|\b(?:dosis|dosierung|dose|dosage|posologie)\s+(?:of|von|de|:)?\s*\d"
    r"|\b(?:take|nehmen|einnehmen|prendre)\b.{0,20}\d+\s?(?:tabl|tablets?|kaps|capsules?|ml|mg|comprim)", re.I)
_ADVICE = re.compile(
    r"\b(?:i|we)\s+(?:recommend|suggest|advise)\b|\b(?:is|are|would be)\s+recommended\b|\brecommend(?:ed|s)?\s+(?:switch|us|tak|prescrib|chang)"
    r"|\bshould\s+(?:be\s+)?(?:switch|use|take|prescrib|chang|replac)|\b(?:best|preferred|first|better)\s+(?:choice|option|alternative)\b"
    r"|\bdrug of choice\b|\bconsider\s+(?:switching|prescribing|using|changing)\b|\bswitch(?:ing)?\s+the patient\s+to\b"
    r"|\bempfehl|\bmittel der wahl\b|\bsollte(?:n)?\s+(?:auf|durch|mit)\b|\bumstell\w+\s+auf\b|\bam besten\b"
    r"|\brecommand|\bconseill|\bde premier choix\b", re.I)


def _norm_gtins(xs) -> list[str]:
    seen, out = set(), []
    for x in xs:
        x = (x or "").strip()
        if x and x not in seen:
            seen.add(x)
            out.append(x)
    return out


def amount(strength: str | None) -> str | None:
    """The leading amount of a parsed strength: '500 mg/100 ml' -> '500 mg'."""
    s = (strength or "").strip()
    return s.split("/")[0].strip() or None if s else None


same_strength = T.same_strength          # the tool and the rule read strengths the same way


def substance_stems(snap: Snapshot, own_atc: str) -> re.Pattern | None:
    """Names of active substances other than the pack's own, as a pattern: the register's Latin names without
    their ending ('clarithromycinum' -> 'clarithromycin'), at least 7 letters, so that German, French and
    English spellings match."""
    key = f"_stems_{own_atc}"
    if key in snap.__dict__:
        return snap.__dict__[key]
    reg = snap.register

    def stems(series) -> set[str]:
        out = set()
        for s in series.dropna().unique():
            for part in re.split(r"[,;]", s):
                for w in part.split():
                    w = re.sub(r"[^a-zà-ÿ]", "", w.lower())
                    for end in ("um", "i", "as", "is"):
                        if w.endswith(end) and len(w) - len(end) >= 7:
                            w = w[: -len(end)]
                            break
                    if len(w) >= 7:
                        out.add(w)
        return out
    own = stems(reg[reg.atc == own_atc].substance)
    other = stems(reg[reg.atc != own_atc].substance) - own - GENERIC_WORDS
    pat = re.compile(r"(?<![a-zà-ÿ])(" + "|".join(sorted(map(re.escape, other), key=len, reverse=True)) + ")", re.I) if other else None
    snap.__dict__[key] = pat
    return pat


def clean_text(text: str, other_substance: re.Pattern | None, where: str, log: list[dict]) -> str:
    """The text without the sentences that give a dose, recommend a medicine or name another substance."""
    kept = []
    for sent in _SENT.split((text or "").strip()):
        if not sent:
            continue
        if _DOSE.search(sent):
            log.append({"rule": "no_dose", "where": where, "what": "sentence with a dosing instruction removed", "text": sent})
        elif _ADVICE.search(sent):
            log.append({"rule": "no_dose", "where": where, "what": "sentence recommending a therapy removed", "text": sent})
        elif other_substance is not None and other_substance.search(sent):
            log.append({"rule": "R10", "where": where, "what": "sentence naming another active substance removed",
                        "text": sent})
        else:
            kept.append(sent)
    return " ".join(kept)


class Evidence:
    """What this run's tool calls returned, indexed for the checks."""

    def __init__(self, calls: list[dict], gtin: str):
        self.shortage = self.inter = self.partial = self.foreign = self.forecast = None
        self.passages: dict[str, str] = {}
        self.passage_meta: dict[str, dict] = {}
        self.ids: dict[str, str] = {}
        for c in calls:
            if not c.get("ok"):
                continue
            r, tool = c["result"], c["tool"]
            mine = (c.get("args") or {}).get("gtin") == gtin
            if tool == "get_shortage" and mine:
                self.shortage, self.ids["get_shortage"] = r, c["id"]
            elif tool == "find_interchangeable" and mine:
                self.inter, self.ids["find_interchangeable"] = r, c["id"]
            elif tool == "check_partial_quantity" and mine:
                self.partial, self.ids["check_partial_quantity"] = r, c["id"]
            elif tool == "check_foreign_pack" and mine:
                self.foreign, self.ids["check_foreign_pack"] = r, c["id"]
            elif tool == "get_forecast" and mine:
                self.forecast, self.ids["get_forecast"] = r, c["id"]
            for p in (r.get("passages") or []) if isinstance(r, dict) else []:
                self.passages[p["id"]] = p["text"]
                self.passage_meta[p["id"]] = {k: p.get(k) for k in ("where", "publisher", "date", "url")}
        self.shown: dict[str, dict] = {}
        if self.inter:
            for group in ("same_strength_and_form", "other_strength_or_form", "not_comparable"):
                for p in self.inter[group]["packs"]:
                    self.shown[p["gtin"]] = {**p, "group": group}


def apply(plan: P.Plan, calls: list[dict], snap: Snapshot) -> tuple[dict, list[dict]]:
    """(final plan, interventions)."""
    log: list[dict] = []
    gtin = plan.gtin
    pack = snap.pack(gtin)
    ev = Evidence(calls, gtin)
    if ev.partial:                                       # the list itself can be quoted
        ev.passages.setdefault(snap.partial["chunk_id"], snap.partial["text"])
        ev.passage_meta.setdefault(snap.partial["chunk_id"], {"where": snap.partial["title"], "publisher": "BWL",
                                                              "date": snap.partial["valid_from"], "url": snap.partial["url"]})
    status, report = T.shortage_state(snap, gtin)
    back = status == "closed_back"
    others = substance_stems(snap, pack.atc) if pack is not None else None
    reg = snap.register.set_index("gtin")
    listed, gone = set(snap.open.gtin), snap.gone()
    own_key = T.substance_key(pack) if pack is not None else ""
    remark = (ev.shortage or {}).get("bwl_remark") or ""

    steps: dict[str, dict] = {}
    r10 = False

    def step_for(kind: str) -> dict:
        return steps.setdefault(kind, {"kind": kind, "packs": [], "quotes": [], "notes": [], "flags": []})

    for i, s in enumerate(plan.steps):
        where = f"step {i + 1} ({s.kind})"
        if back:
            log.append({"rule": "back", "where": where, "what": "step dropped: BWL reports the pack back in stock"})
            continue
        note = clean_text(s.note, None, where, log)
        if others is not None and others.search(note):
            r10 = True
            log.append({"rule": "R10", "where": where, "text": s.note,
                        "what": "step names another active substance: taken off the ladder, the prescriber decides"})
            continue
        # ---- quotes
        good_quotes = []
        for q in s.quotes:
            if s.kind == "bwl_supply" or q.passage == ev.ids.get("get_shortage"):
                ok = bool(remark) and len(Q.norm(q.quote)) >= MIN_REMARK_QUOTE and Q.norm(q.quote).strip(" \"'") in Q.norm(remark)
                src = {"passage": ev.ids.get("get_shortage"), "where": "BWL's remark on the report",
                       "url": (ev.shortage or {}).get("source", {}).get("url")}
            else:
                text = ev.passages.get(q.passage)
                ok = text is not None and Q.quote_in_text(q.quote, text)
                src = {"passage": q.passage, **ev.passage_meta.get(q.passage, {})}
            if ok:
                good_quotes.append({"quote": q.quote.strip(), **src})
            else:
                log.append({"rule": "quote", "where": where, "text": q.quote, "passage": q.passage,
                            "what": "quote dropped: not word for word in a passage this run was given"})
        # ---- source, per kind
        if s.kind == "bwl_supply":
            if not ev.shortage or ev.shortage.get("status") not in ("open", "announced") or not remark:
                log.append({"rule": "source", "where": where, "what": "step dropped: no get_shortage result with a BWL remark"})
                continue
            if not good_quotes:
                log.append({"rule": "source", "where": where, "what": "step dropped: BWL's remark is not quoted"})
                continue
        elif s.kind in P.PACK_KINDS:
            if not ev.inter:
                log.append({"rule": "source", "where": where, "what": "step dropped: no find_interchangeable result for this pack"})
                continue
            kept = []
            for g in _norm_gtins(s.packs):
                if g not in ev.shown:
                    if g in reg.index and (reg.loc[g].atc != pack.atc or T.substance_key(reg.loc[g]) != own_key):
                        r10 = True
                        log.append({"rule": "R10", "where": where, "pack": g,
                                    "what": "pack with another active substance: taken off the ladder, the prescriber decides"})
                    else:
                        log.append({"rule": "source", "where": where, "pack": g,
                                    "what": "pack dropped: not in the find_interchangeable result of this run"})
                    continue
                if g in listed or ev.shown[g]["on_bwl_list"]:
                    log.append({"rule": "source", "where": where, "pack": g, "what": "pack dropped: it is on BWL's list itself"})
                    continue
                if g in gone or ev.shown[g].get("withdrawn"):
                    log.append({"rule": "source", "where": where, "pack": g,
                                "what": "pack dropped: BWL reported it as withdrawn from the market"})
                    continue
                kept.append(g)
            if not kept:
                log.append({"rule": "source", "where": where, "what": "step dropped: no pack left that a tool result backs"})
                continue
            target = s.kind
            for g in kept:
                kind = target
                notation = False
                own = pack.strength if isinstance(pack.strength, str) and pack.strength else None
                theirs = ev.shown[g]["strength"]
                if target == "same_substance_pack":
                    how = T.strength_match(pack, reg.loc[g])
                    notation = how == "notation"
                    if how is None:
                        # A missing strength is "compare by hand", not "another strength", unless the form is
                        # clearly another (ARC-128).
                        clear = (own and theirs) or T.other_form(T._s(pack.form_key), T._s(reg.loc[g].form_key))
                        kind = "other_strength_or_form" if clear else "not_comparable"
                        log.append({"rule": "strength", "where": where, "pack": g,
                                    "what": f"pack moved to {kind}: the register does not show the same "
                                            f"strength ({own or 'none'} / {theirs or 'none'})"})
                elif target == "other_strength_or_form" and not (own and theirs)                         and not T.other_form(T._s(pack.form_key), T._s(reg.loc[g].form_key)):
                    kind = "not_comparable"
                    log.append({"rule": "strength", "where": where, "pack": g,
                                "what": "pack moved to not_comparable: the register does not show its strength "
                                        f"({own or 'none'} / {theirs or 'none'})"})
                st = step_for(kind)
                if g not in st["packs"]:
                    st["packs"].append(g)
                if kind == "same_substance_pack" and ev.shown[g]["group"] != "same_strength_and_form":
                    flag = "strength_notation_differs" if notation else "form_differs"
                    if flag not in st["flags"]:
                        st["flags"].append(flag)
            st = next(steps[k] for k in (target, *P.PACK_KINDS) if k in steps and steps[k]["packs"])
            st["quotes"] += [q for q in good_quotes if q not in st["quotes"]]
            if note:
                st["notes"].append(note)
            continue
        elif s.kind == "partial_quantity":
            if not ev.partial or not ev.partial.get("on_list"):
                log.append({"rule": "source", "where": where,
                            "what": "step dropped: no check_partial_quantity result that says the substance is on the list"})
                continue
        elif s.kind in P.QUOTE_ONLY_KINDS:
            if not good_quotes:
                log.append({"rule": "source", "where": where, "what": "step dropped: no checked quote from an official passage"})
                continue
        st = step_for(s.kind)
        st["quotes"] += [q for q in good_quotes if q not in st["quotes"]]
        if note:
            st["notes"].append(note)

    # ---- assemble, in ladder order
    def pack_row(g: str) -> dict:
        r = reg.loc[g]
        return {"gtin": g, "name": r["name"], "pack_size": r.pack_size, "holder": r.holder}
    backing = {"bwl_supply": "get_shortage", "same_substance_pack": "find_interchangeable",
               "other_strength_or_form": "find_interchangeable", "not_comparable": "find_interchangeable",
               "partial_quantity": "check_partial_quantity"}
    narcotic = pack is not None and T._s(pack.dispensing).strip().upper() == NARCOTIC
    swiss = {"bwl_supply", *P.PACK_KINDS} & {k for k, st in steps.items() if k not in P.PACK_KINDS or st["packs"]}
    final_steps = []
    for kind in P.KINDS:
        if kind not in steps:
            continue
        st = steps[kind]
        if kind in P.PACK_KINDS and not st["packs"]:
            continue
        if kind in P.QUOTE_ONLY_KINDS and swiss:
            log.append({"rule": "order", "where": kind,
                        "what": f"step dropped: BAG's order puts it after a Swiss alternative, and this plan has "
                                f"{', '.join(k for k in P.KINDS if k in swiss)}"})
            continue
        out = {"kind": kind, "evidence": [ev.ids[backing[kind]]] if kind in backing else [],
               "packs": [pack_row(g) for g in st["packs"][: P.MAX_PACKS]], "quotes": st["quotes"][: P.MAX_QUOTES],
               "note": " ".join(st["notes"])[: P.MAX_NOTE], "flags": list(st["flags"])}
        out["basis"] = citations.checked(kind)
        if kind == "partial_quantity":
            out["list_entry"] = ev.partial["list_entry"]
            out["list_source"] = ev.partial["source"]
        if kind in P.QUOTE_ONLY_KINDS:
            out["flags"].append("not_checked_for_this_pack")
            if ev.foreign and kind == "import":
                out["evidence"] = [ev.ids["check_foreign_pack"]]
                out["manual_check"] = ev.foreign["manual_check"]
        if kind in P.PACK_KINDS:
            out["flags"].append("authorised_not_verified_available")
            if narcotic:
                out["flags"].append("narcotic")
            # How many packs of the tool's group could be offered (not on BWL's list, not withdrawn), so the page can
            # say "4 of 35 shown". An older tool result has no `available`.
            grp = (ev.inter or {}).get(GROUP_OF[kind]) or {}
            avail = grp.get("available", grp.get("total", 0) - grp.get("on_bwl_list", 0))
            out["shown"] = len(out["packs"])
            out["total"] = max(len(st["packs"]), avail if isinstance(avail, int) else 0)
        final_steps.append(out)
    kinds = {s["kind"] for s in final_steps}

    # ---- script and prescriber note, from what is left
    script = P.script_for(kinds, back)
    if plan.patient_script != script:
        log.append({"rule": "script", "where": "patient_script", "what": f"script set to {script} (the plan said {plan.patient_script})"})
    purpose = P.purpose_for(kinds, back)
    text = clean_text(plan.prescriber_note.text, others, "prescriber_note", log)
    if purpose == "none":
        if plan.prescriber_note.purpose != "none":
            log.append({"rule": "purpose", "where": "prescriber_note", "what": f"no note needed (the plan said {plan.prescriber_note.purpose})"})
        text = ""
    else:
        if plan.prescriber_note.purpose != purpose:
            log.append({"rule": "purpose", "where": "prescriber_note",
                        "what": f"purpose set to {purpose} (the plan said {plan.prescriber_note.purpose}); fixed text used"})
            text = NOTE_TEXT[purpose]
        elif not text:
            text = NOTE_TEXT[purpose]
        if r10 and R10_LINE not in text:
            text = f"{text} {R10_LINE}"
        if narcotic and NARCOTIC_LINE not in text:
            text = f"{text} {NARCOTIC_LINE}"
        text = f"{text} {NOTE_CLOSING}"

    final = {
        "gtin": gtin, "pack": T._pack_brief(pack) if pack is not None else None,
        "draft": True, "ladder_note": LADDER_NOTE,
        "bwl": {"status": status, "snapshot": snap.bwl_day.isoformat(),
                **({"since": T._day(report.start), "remark": T._s(report.remark).strip() or None,
                    "expected_end_note": T._end(report)[1], "source_url": T._obs_url(report)} if report is not None else {}),
                **{k: ev.shortage[k] for k in ("last_listed", "withdrawal_report") if (ev.shortage or {}).get(k)}},
        "forecast": ({k: ev.forecast.get(k) for k in ("forecast", "accuracy", "note")} if ev.forecast and ev.forecast.get("forecast") else None),
        "steps": final_steps,
        "prescriber_note": {"purpose": purpose, "text": text},
        "patient_script": script,
        "patient_script_precondition": SCRIPT_PRECONDITION[script],
        "manual_checks": ([ev.foreign["manual_check"] | {"why": ev.foreign["why"]}] if ev.foreign else []),
    }
    if narcotic:
        final["narcotic"] = {"category": NARCOTIC, "note": NARCOTIC_LINE, "confirmed": False}
    return final, log
