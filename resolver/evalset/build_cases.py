"""The resolver's eval cases and their expected plans, written by hand, and the file they are stored in.

    python -m resolver.evalset.build_cases          # writes cases.jsonl from the labels below
    python -m resolver.evalset.build_cases --check  # fails if cases.jsonl differs from the labels

Each label was written by reading the data, not a plan: BWL's report for the pack on the snapshot of
6 Dec 2026 (status, dates, remark) and the register names of every pack with the same ATC code
(register of 30 Nov 2026). The author is the builder of the resolver (a language model working for the team),
NOT a pharmacist. The labels were committed before the agent or the workflow produced a plan for any case.

What a label says (PASS_RULE.md defines how a plan is compared with it):
  status    what BWL's snapshot shows for the pack
  supply    BWL's remark says the market is still supplied with this product (the bwl_supply step)
  same      product names whose register name shows the same strength and the same form as the pack, in any
            language and any notation ("500 mg/100 ml" = "500"; "comprimés pelliculés" = "Filmtabletten").
            A name that does not show its strength is never here, whatever one may know about the product.
  either    product names a careful reader could put under "same" or under "other" (form named differently or
            not at all, same amount in another concentration)
  other     another pack of the substance exists that is not under `same`: True, False, or "either" when the
            only such packs are the `either` ones
  partial   the substance is on BWL's partial-quantity list valid from 1 Dec 2026
The script and the prescriber note's purpose follow from these by the fixed mapping in resolver/plan.py.

Only packs that are not on BWL's list on the snapshot day count. The builder turns product names into GTINs
with the register and leaves out the listed ones, so a label cannot name a pack that is short itself.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
from pathlib import Path

AS_OF = dt.date(2026, 12, 6)
HERE = Path(__file__).resolve().parent
CASES = HERE / "cases.jsonl"

# id, gtin, split, branch, status, supply, same, either, other, partial, why
LABELS = [
    # ------------------------------------------------------------------ dev
    dict(id="azithromycin-spirig-500", gtin="7680676540036", split="dev", branch="interchangeable pack",
         status="open", supply=True, partial=False, other=True,
         same=["Azithromycin-Mepha 500 mg, Filmtabletten", "Zithromax 500 mg, Filmtabletten",
               "Azithromycin Sandoz 500, Filmtabletten", "Azithrolag 500 mg, compresse rivestite con film"],
         why="Watched pack. BWL: goods with short expiry available. Four other holders sell 500 mg film tablets "
             "(one named in Italian); 250 mg tablets and a suspension exist."),
    dict(id="prednison-spirig-5", gtin="7680688990034", split="dev", branch="interchangeable pack",
         status="open", supply=False, partial=False, other=True,
         same=["Galpred 5 mg, Tabletten", "Prednison Axapharm 5 mg, Tabletten", "Prednison Galepharm 5 mg, Tabletten",
               "Prednison Stada 5 mg, Tabletten", "Prednison Streuli 5 mg, Tabletten"],
         why="BWL: under clarification. Five other 5 mg tablets. Lodotra 5 mg is a modified-release tablet: "
             "another form. The other pack size of the same product is on BWL's list too."),
    dict(id="caspofungin-viatris-50", gtin="7680671860030", split="dev", branch="interchangeable pack",
         status="open", supply=False, partial=False, other=True,
         same=["Caspofungin Sandoz eco 50 mg i.v., Pulver für ein Konzentrat zur Herstellung einer Infusionslösung",
               "Caspofungin Labatec 50 mg, Poudre pour solution à diluer pour perfusion",
               "Caspofungin Leman 50 mg, poudre pour solution à diluer pour perfusion"],
         why="BWL: order from other suppliers. Three unlisted 50 mg powders for infusion concentrate, two named "
             "in French. Caspofungin-Mepha 50 mg is on BWL's list. 70 mg packs exist."),
    dict(id="rimstar", gtin="7680567680032", split="dev", branch="nothing but the prescriber",
         status="open", supply=False, partial=False, other=False, same=[],
         why="BWL: under clarification. The register has no other pack with this ATC code (four-substance "
             "combination)."),
    dict(id="holoxan-2g", gtin="7680412171111", split="dev", branch="none available",
         status="open", supply=True, partial=False, other=False, same=[],
         why="BWL: limited delivery, orders rationed. The only other packs (500 mg, 1 g) are on BWL's list too."),
    dict(id="succinolin-100", gtin="7680215050132", split="dev", branch="only another strength",
         status="open", supply=False, partial=False, other=True, same=[],
         why="BWL: use substances with a similar effect. The other Succinolin pack is listed. A 10 mg/ml "
             "prefilled syringe from another holder is another strength and form."),
    dict(id="tavanic-iv-500", gtin="7680543660195", split="dev", branch="partial quantity",
         status="open", supply=False, partial=True, other=True,
         same=["Levofloxacin Fresenius i.v. 500 mg/100 ml, Infusionslösung", "Levex i.v. 500, soluzione per perfusione"],
         why="BWL: under clarification. Levofloxacin is on the partial-quantity list. Two other holders sell a "
             "500 mg solution for infusion (German and Italian names, one written 500 mg/100 ml; the pack is "
             "1 x 100 ml)."),
    dict(id="amoxi-mepha-500", gtin="7680449110190", split="dev", branch="partial quantity",
         status="not_listed", supply=False, partial=True, other=True,
         same=["Amoxicillin Sandoz 500, Filmtabletten"],
         why="Watched pack, no BWL report: the pharmacist reports it short. One other 500 mg film tablet. "
             "Dispersible tablets are another form. Amoxicillin is on the partial-quantity list."),
    dict(id="ciproxin-suspension-5g", gtin="7680536990223", split="dev", branch="only another strength",
         status="announced", supply=False, partial=False, other=True, same=[],
         why="Watched pack. BWL: withdrawal from the market, from 1 May 2027. The 10 g/100 ml suspension is "
             "another strength and listed too. Tablets and infusions exist."),
    dict(id="tamiflu-75", gtin="7680551960010", split="dev", branch="only another strength",
         status="not_listed", supply=False, partial=False, other=True, same=[],
         why="Watched pack, no BWL report. One holder; 30 mg and 45 mg capsules and a suspension exist."),
    dict(id="moxifloxacin-mepha", gtin="7680629470014", split="dev", branch="strength not in the name",
         status="open", supply=False, partial=False, other=True, same=[],
         why="Watched pack. BWL: order from other suppliers. The register name gives no strength, so no pack "
             "can be shown to be the same from the data; other holders' tablets exist."),
    dict(id="docetaxel-teva-80", gtin="7680607260088", split="dev", branch="back in stock",
         status="closed_back", supply=False, partial=False, other=False, same=[],
         why="BWL shows the report as closed: available again."),
    dict(id="itraconazol-sandoz-100", gtin="7680593190031", split="dev", branch="interchangeable pack",
         status="announced", supply=True, partial=False, other=True, same=["Itraconazol-Mepha 100, Kapseln"],
         why="BWL announces the shortage from 18 Dec 2026: short-expiry goods available, compulsory stock. "
             "One other holder names 100 mg capsules; three more name no strength."),
    # ------------------------------------------------------------------ test
    dict(id="ciprofloxacin-sandoz-750", gtin="7680580180137", split="test", branch="interchangeable pack",
         status="open", supply=False, partial=False, other=True,
         same=["Bactiflox 750, Filmtabletten", "Cip eco 750, Filmtabletten", "Ciprofloxacin Spirig HC 750, Filmtabletten",
               "Ciprofloxacin Zentiva 750 mg, Filmtabletten", "Ciprofloxacin axapharm 750 mg, Filmtabletten",
               "Ciprofloxacin-Mepha 750, Filmtabletten", "Ciproxin 750, Filmtabletten"],
         why="Watched pack. BWL: under clarification. Seven other 750 mg film tablets."),
    dict(id="fosfomycin-sandoz-3g", gtin="7680666900017", split="test", branch="interchangeable pack",
         status="open", supply=False, partial=False, other="either",
         same=["Fosfomycin Spirig HC 3 g, Granulat zur Herstellung einer Lösung zum Einnehmen",
               "Fosfolag 3 g, granulato per soluzione orale", "Monuril 3 g, granulato per soluzione orale in bustina"],
         either=["Fosfomycin Maddox 3 g", "Fosfomycin-Mepha 3 g, Pulver im Beutel zur Herstellung einer Lösung zum Einnehmen"],
         why="Watched pack. BWL: order from other suppliers. Three 3 g granules for oral solution (two named in "
             "Italian). One name gives no form and one says powder in a sachet: either reading is fair."),
    dict(id="gemcitabin-teva-200", gtin="7680650050049", split="test", branch="interchangeable pack",
         status="open", supply=False, partial=False, other=True,
         same=["Gemcitabin Sandoz 200 mg/5 ml, Konzentrat zur Herstellung einer Infusionslösung"],
         either=["Gemcitabin Accord 200 mg/2 ml, Konzentrat zur Herstellung einer Infusionslösung"],
         why="BWL: order from other suppliers. One other 200 mg/5 ml concentrate. 200 mg/2 ml is the same "
             "amount in another concentration: either reading is fair."),
    dict(id="piperacillin-tazobactam-fresenius-4g", gtin="7680630010032", split="test", branch="interchangeable pack",
         status="open", supply=False, partial=False, other=True,
         same=["Piperacillin/Tazobactam Viatris 4 g/0.5 g, Pulver zur Herstellung einer Infusionslösung",
               "Piperacillin/Tazobactam Sandoz 4,5 g, Pulver zur Herstellung einer Infusionslösung",
               "Piperacillin-Tazobactam Stragen 4,5 g, poudre pour solution pour perfusion"],
         why="BWL: order from other suppliers. 4 g/0.5 g is written 4,5 g by two holders. The Labatec packs and "
             "the other Fresenius size are on BWL's list. 2 g/0.25 g packs exist."),
    dict(id="isuprel", gtin="7680564570022", split="test", branch="nothing but the prescriber",
         status="open", supply=False, partial=False, other=False, same=[],
         why="BWL: a substitution is to be decided individually. The register has no other pack with this ATC code."),
    dict(id="thiopental-inresa", gtin="7680624510012", split="test", branch="none available",
         status="open", supply=True, partial=False, other=False, same=[],
         why="BWL: available in foreign packaging. No other pack with this ATC code."),
    dict(id="tracrium-2.5ml", gtin="7680453420186", split="test", branch="interchangeable pack",
         status="announced", supply=False, partial=False, other=False,
         same=["Atracurium Labatec 10 mg/ml, solution injectable / pour perfusion"],
         why="BWL: withdrawal from the market, from 31 Jan 2027. All Tracrium packs are listed. One other holder "
             "sells 10 mg/ml solution for injection or infusion, named in French. No further pack."),
    dict(id="tramadol-paracetamol-mepha-75", gtin="7680630000040", split="test", branch="only another strength",
         status="open", supply=False, partial=False, other=True, same=[],
         why="BWL: withdrawal from the market. The other 75 mg/650 mg packs are listed. 37.5 mg/325 mg tablets "
             "exist; two holders name no strength."),
    dict(id="co-amoxicillin-labatec-iv-1.2g", gtin="7680685220011", split="test", branch="partial quantity",
         status="open", supply=True, partial=True, other=True,
         same=["Co-Amoxi-Mepha 1200 i.v. Erwachsene, Pulver zur Herstellung einer Injektions-/Infusionslösung"],
         why="BWL: short-expiry goods available, compulsory stock. Co-amoxicillin is on the partial-quantity "
             "list. One other holder sells 1200 mg powder for injection or infusion (1,2 g = 1200 mg, French "
             "against German form name)."),
    dict(id="ospen-1000", gtin="7680375230115", split="test", branch="partial quantity",
         status="not_listed", supply=False, partial=True, other=True, same=["Ospen 1000, Filmtabletten"],
         why="Watched pack, no BWL report. The same product in the other pack size; Ospen 1500 is another "
             "strength. Phenoxymethylpenicillin is on the partial-quantity list."),
    dict(id="levofloxacin-mepha-500", gtin="7680602450118", split="test", branch="partial quantity",
         status="not_listed", supply=False, partial=True, other=True,
         same=["Levofloxacin-Mepha Teva 500 mg, Filmtabletten", "Levofloxacin Sandoz 500, Filmtabletten",
               "Tavanic 500 mg, comprimés pelliculés"],
         why="Watched pack, no BWL report. Other pack sizes of the same product and two other holders' 500 mg "
             "film tablets (one named in French). Levofloxacin is on the partial-quantity list."),
    dict(id="fraxiparine-0.2ml", gtin="7680474080406", split="test", branch="only another strength",
         status="open", supply=False, partial=False, other=True, same=[],
         why="BWL: same concentration, another volume available. Every other pack is another volume, so another "
             "strength."),
    dict(id="mephameson-50", gtin="7680318900983", split="test", branch="back in stock",
         status="closed_back", supply=False, partial=False, other=False, same=[],
         why="BWL shows the report as closed: available again."),
]


def build() -> list[dict]:
    from resolver import data
    from resolver.plan import purpose_for, script_for
    snap = data.snapshot(AS_OF)
    reg, listed = snap.register, set(snap.open.gtin)
    out = []
    for lab in LABELS:
        pack = snap.pack(lab["gtin"])
        sib = reg[(reg.atc == pack.atc) & (reg.gtin != pack.gtin) & ~reg.gtin.isin(listed)]

        def gtins(names: list[str]) -> list[str]:
            got = []
            for n in names:
                hit = sorted(sib[sib["name"] == n].gtin)
                if not hit:
                    raise ValueError(f"{lab['id']}: no unlisted pack named {n!r} with ATC {pack.atc}")
                got += hit
            return got
        same, either = gtins(lab["same"]), gtins(lab.get("either", []))
        back = lab["status"] == "closed_back"
        opts = lambda v: [True, False] if v == "either" else [v]          # noqa: E731
        same_open = [bool(same)] if not either else ([True] if same else [True, False])
        accepted = sorted({(script_for(k, back), purpose_for(k, back))
                           for s_ in same_open for o_ in opts(lab["other"])
                           for k in [{kk for kk, on in (("bwl_supply", lab["supply"]), ("same_substance_pack", s_),
                                                        ("other_strength_or_form", o_)) if on}]})
        out.append({
            "id": lab["id"], "gtin": lab["gtin"], "split": lab["split"], "branch": lab["branch"],
            "pack": pack["name"], "pack_size": pack.pack_size, "as_of": AS_OF.isoformat(), "why": lab["why"],
            "expected": {
                "status": lab["status"],
                "bwl_supply": lab["supply"],
                "same_substance_pack": {"open": bool(same) if not either or same else "either",
                                        "allowed": same, "either": either},
                "other_strength_or_form": {"open": lab["other"],
                                           "allowed": sorted(sib.gtin)},
                "partial_quantity": lab["partial"],
                "accepted_script_and_purpose": [list(a) for a in accepted],
            }})
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    text = "".join(json.dumps(c, ensure_ascii=False) + "\n" for c in build())
    if args.check:
        if CASES.read_text(encoding="utf-8") != text:
            raise SystemExit("cases.jsonl differs from the labels in build_cases.py")
        print("cases.jsonl matches the labels")
        return
    CASES.write_text(text, encoding="utf-8", newline="\n")
    print(f"{len(LABELS)} cases written to {CASES}")


if __name__ == "__main__":
    main()
