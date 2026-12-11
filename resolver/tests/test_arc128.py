"""ARC-128: same substance, strength, "not comparable", withdrawn packs, closed_unclear, narcotics and totals.

The first classes use a small made-up register shaped like the packs the review of 9 Dec 2026 named (Afstyla and
Esperoct, Rocephin i.v. and i.m., Moxifloxacin-Mepha, Itraconazol-Mepha, Vitamin D3 Streuli, a narcotic, Ibuprofen).
The last class runs the same packs on the real data of 7 Dec 2026 and is skipped without data/ch/.
"""
from __future__ import annotations

import datetime as dt
import unittest

import pandas as pd

from predict_ch.tests.tables import CAL, SCORES
from resolver import data, rules, tools, workflow
from resolver.data import Snapshot
from resolver.tests import fixture as F

DAY = dt.date(2026, 12, 7)
AFSTYLA, ESPEROCT, AFSTYLA_1000 = "7680660300103", "7680671560015", "7680660300110"
ROCEPHIN_IV, ROCEPHIN_IM = "7680446250028", "7680446250035"
MOXI, MOXI_OTHER, MOXI_INFUSION = "7680629470014", "7680620000011", "7680620000028"
ITRA, ITRA_MEPHA, ITRA_OTHER = "7680593190031", "7680573680019", "7680590000016"
D3_INJ, D3_INJ_OTHER = "7680324350253", "7680324350260"
NARC, NARC_OTHER = "7680535711669", "7680530000013"
IBU = "7680491560035"
IBU_D = ["7680400000011", "7680400000028", "7680400000035", "7680400000042"]   # category D, 10 tablets
IBU_B = ["7680400000059", "7680400000066"]                                        # category B, 20 tablets
INJ = "Pulver und Lösungsmittel zur Herstellung einer Injektionslösung"


def _pack(gtin, name, atc, strength, form, holder, substance, dispensing="B", size="1 DUR", declared=None):
    return {"gtin": gtin, "auth_no": gtin[4:9], "seq_no": "1", "pack_code": gtin[9:12], "name": name, "pack_size": size,
            "substance": substance, "atc": atc, "holder": holder, "form": form, "strength": strength,
            "dispensing": dispensing, "form_key": form.lower(), "holder_key": holder.lower(), "family": gtin[4:9],
            "declared": declared}


def _report(rid, gtin, status, remark, day=DAY, start="2026-11-01"):
    return {"rid": rid, "gtin": gtin, "status": status, "remark": remark, "atc": "X", "name": "X",
            "start": pd.Timestamp(start), "expected": pd.Timestamp("2027-02-01"), "updated": pd.Timestamp("2026-12-01"),
            "validFrom": pd.Timestamp(day), "obs": f"https://example.org/obs/{rid}"}


def snapshot() -> Snapshot:
    reg = pd.DataFrame([
        _pack(AFSTYLA, f"Afstyla 500 IE, {INJ}", "B02BD02", "500 IU", INJ, "CSL Behring AG", "lonoctocogum alfa"),
        _pack(AFSTYLA_1000, f"Afstyla 1000 IE, {INJ}", "B02BD02", "1000 IU", INJ, "CSL Behring AG", "lonoctocogum alfa"),
        _pack(ESPEROCT, f"Esperoct 500, {INJ}", "B02BD02", "500 IU", INJ, "Novo Nordisk Pharma AG", "turoctocogum alfa pegolum"),
        _pack(ROCEPHIN_IV, f"Rocephin 1 g i.v., {INJ}", "J01DD04", "1000 mg", INJ, "Roche Pharma (Schweiz) AG", "ceftriaxonum",
              dispensing="A"),
        _pack(ROCEPHIN_IM, f"Rocephin 1 g i.m., {INJ}", "J01DD04", "1000 mg", INJ, "Roche Pharma (Schweiz) AG",
              "ceftriaxonum, lidocaini hydrochloridum", dispensing="A"),
        _pack(MOXI, "Moxifloxacin-Mepha, Filmtabletten", "J01MA14", None, "Filmtabletten", "Mepha Pharma AG", "moxifloxacinum",
              dispensing="A", size="5 TABL"),
        _pack(MOXI_OTHER, "Avalox, Filmtabletten", "J01MA14", None, "Filmtabletten", "Bayer (Schweiz) AG", "moxifloxacinum",
              dispensing="A", size="5 TABL"),
        _pack(MOXI_INFUSION, "Avalox, Infusionslösung", "J01MA14", None, "Infusionslösung", "Bayer (Schweiz) AG",
              "moxifloxacinum", dispensing="A", size="250 ML"),
        _pack(ITRA, "Itraconazol Sandoz eco 100 mg, Kapseln", "J02AC02", "100 mg", "Kapseln", "Sandoz Pharmaceuticals AG",
              "itraconazolum", size="4 KAP"),
        _pack(ITRA_MEPHA, "Itraconazol-Mepha 100, Kapseln", "J02AC02", "100 mg", "Kapseln", "Mepha Pharma AG", "itraconazolum",
              size="4 KAP"),
        _pack(ITRA_OTHER, "Sporanox, Kapseln", "J02AC02", "100 mg", "Kapseln", "Janssen-Cilag AG", "itraconazolum", size="4 KAP"),
        _pack(D3_INJ, "Vitamin D3 Streuli, Injektionslösung", "A11CC05", None, "Injektionslösung", "Streuli Pharma AG",
              "cholecalciferolum", size="1 AMP"),
        _pack(D3_INJ_OTHER, "Vitamin D3 Wild, Injektionslösung", "A11CC05", None, "Injektionslösung", "Dr. Wild & Co. AG",
              "cholecalciferolum", size="1 AMP"),
        _pack(NARC, "Morphin HCl 10 mg/ml Bichsel, Injektionslösung", "N02AA01", "10 mg/ml", "Injektionslösung",
              "Bichsel AG", "morphini hydrochloridum trihydricum", dispensing="A+", size="10 AMP"),
        _pack(NARC_OTHER, "Morphini HCl Streuli 10 mg/ml, Injektionslösung", "N02AA01", "10 mg/ml", "Injektionslösung",
              "Streuli Pharma AG", "morphini hydrochloridum", dispensing="A+", size="10 AMP"),
        _pack(IBU, "Ibuprofen-Mepha Teva 400 mg, Filmtabletten", "M01AE01", "400 mg", "Filmtabletten", "Mepha Pharma AG",
              "ibuprofenum", size="20 TABL"),
        *[_pack(g, f"Ibu {h} 400 mg, Filmtabletten", "M01AE01", "400 mg", "Filmtabletten", f"{h} AG", "ibuprofenum",
                dispensing="D", size="10 TABL") for g, h in zip(IBU_D, ("Amavita", "Coop", "Saridon", "Ibufelan"))],
        *[_pack(g, f"Ibu {h} 400 mg, Filmtabletten", "M01AE01", "400 mg", "Filmtabletten", f"{h} AG", "ibuprofenum",
                size="20 TABL") for g, h in zip(IBU_B, ("Zentiva", "Irfen"))],
    ])
    rows = [
        _report("r-afstyla", AFSTYLA, "open", "In Abklärung / x / y"),
        _report("r-itra", ITRA, "open", "In Abklärung / x / y", start="2026-12-18"),
        # Itraconazol-Mepha: withdrawn, closed on 28 Oct, gone from BWL's cube long before the snapshot day.
        _report("r-itra-mepha", ITRA_MEPHA, "open", "Marktrückzug / retrait du marché / ritiro", day=dt.date(2026, 6, 13)),
        _report("r-itra-mepha", ITRA_MEPHA, "closed", "Marktrückzug / retrait du marché / ritiro", day=dt.date(2026, 10, 28)),
        _report("r-d3", D3_INJ, "closed", "Eine mögliche Substitution ist individuell zu bestimmen / x / y"),
        _report("r-moxi", MOXI, "open", "Bei anderen Anbietern beziehen / x / y"),
        _report("r-narc", NARC, "open", "In Abklärung / x / y"),
    ]
    bwl = pd.DataFrame(rows)
    last = bwl[bwl.validFrom == pd.Timestamp(DAY)]
    return Snapshot(as_of=DAY, bwl=bwl, bwl_day=DAY, open=data.per_gtin(last[last.status == "open"]),
                    closed=data.per_gtin(last[last.status == "closed"]), register=reg, register_date="2026-11-30",
                    partial={"entries": {}, "chunk_id": "x", "title": "x", "url": "x", "valid_from": "x", "text": ""},
                    notifiable=set(reg.atc), backtest=None, withdrawn=data.withdrawals(bwl),
                    _duration=pd.DataFrame({"p30": [0.8], "p90": [0.5]}, index=["r-afstyla"]),
                    _calibrated=CAL, _new_report_scores=SCORES)


def gtins(plan: dict, kind: str | None = None) -> list[str]:
    return [p["gtin"] for s in plan["steps"] if kind in (None, s["kind"]) for p in s["packs"]]


def kinds(plan: dict) -> list[str]:
    return [s["kind"] for s in plan["steps"]]


class Arc128Workflow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.patch = F.patch_citations()
        cls.patch.start()
        cls.snap = snapshot()

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()

    def plan(self, gtin):
        rec = workflow.run(self.snap, gtin)
        self.assertEqual(rec["status"], "ok", rec.get("error"))
        return rec["plan"]

    # ---- 1. same substance = same ATC code and same declared substances
    def test_another_factor_viii_is_not_the_same_substance(self):
        plan = self.plan(AFSTYLA)
        self.assertNotIn(ESPEROCT, gtins(plan))
        self.assertEqual(gtins(plan, "other_strength_or_form"), [AFSTYLA_1000])
        fi = tools.find_interchangeable(self.snap, AFSTYLA)
        self.assertEqual(fi["other_substance_same_atc"], 1)

    def test_a_solvent_with_lidocaine_is_another_set_of_substances(self):
        plan = self.plan(ROCEPHIN_IV)
        self.assertNotIn(ROCEPHIN_IM, gtins(plan))
        self.assertNotIn("same_substance_pack", kinds(plan))

    def test_a_model_that_names_another_substance_with_the_same_atc_code_meets_r10(self):
        from resolver import plan as P
        calls = F.tool_calls(self.snap, AFSTYLA)
        plan = P.validate({"gtin": AFSTYLA, "steps": [{"kind": "same_substance_pack", "evidence": ["T2"], "packs": [ESPEROCT]}],
                           "patient_script": "set_aside", "prescriber_note": {"purpose": "inform_substitution", "text": ""}},
                          AFSTYLA)
        final, log = rules.apply(plan, calls, self.snap)
        self.assertEqual(gtins(final), [])
        self.assertIn("R10", [x["rule"] for x in log])

    # ---- 3. not comparable is its own step; no import or magistral beside it
    def test_no_strength_gives_a_compare_step_and_no_import(self):
        plan = self.plan(MOXI)
        self.assertEqual(kinds(plan), ["other_strength_or_form", "not_comparable"])
        self.assertEqual(gtins(plan, "not_comparable"), [MOXI_OTHER])
        self.assertEqual(gtins(plan, "other_strength_or_form"), [MOXI_INFUSION])   # clearly another form
        self.assertEqual(plan["prescriber_note"]["purpose"], "compare_first")
        self.assertNotIn("was found", plan["prescriber_note"]["text"])
        self.assertNotIn("import", kinds(plan))

    def test_import_and_magistral_only_without_a_swiss_alternative(self):
        # D3_INJ is closed (not on BWL's open list), so the other injection has a pack to compare and no import.
        self.assertEqual(kinds(self.plan(D3_INJ_OTHER)), ["not_comparable"])
        self.assertEqual(kinds(self.plan(ESPEROCT))[-2:], ["import", "magistral"])     # no pack of its own substance
        # A plan that names import beside a pack step loses it by the order rule, even with checked quotes.
        from resolver import citations
        from resolver import plan as P
        calls = F.tool_calls(self.snap, MOXI) + [{"id": "T9", "tool": "fixed_citations", "args": {}, "ok": True,
                                                  "result": {"passages": citations.passages()}}]
        raw = {"gtin": MOXI, "patient_script": "solution_ready", "prescriber_note": {"purpose": "ask_agreement", "text": ""},
               "steps": [{"kind": "not_comparable", "evidence": ["T2"], "packs": [MOXI_OTHER]},
                         {"kind": "import", "evidence": [], "quotes": citations.for_kind("import")[:1]}]}
        final, log = rules.apply(P.validate(raw, MOXI), calls, self.snap)
        self.assertEqual(kinds(final), ["not_comparable"])
        self.assertIn("order", [x["rule"] for x in log])

    def test_a_model_step_for_a_pack_without_strength_moves_to_not_comparable(self):
        from resolver import plan as P
        calls = F.tool_calls(self.snap, MOXI)
        raw = {"gtin": MOXI, "patient_script": "set_aside", "prescriber_note": {"purpose": "inform_substitution", "text": ""},
               "steps": [{"kind": "same_substance_pack", "evidence": ["T2"], "packs": [MOXI_OTHER, MOXI_INFUSION]}]}
        final, log = rules.apply(P.validate(raw, MOXI), calls, self.snap)
        self.assertEqual(gtins(final, "not_comparable"), [MOXI_OTHER])
        self.assertEqual(gtins(final, "other_strength_or_form"), [MOXI_INFUSION])
        self.assertEqual(final["patient_script"], "solution_ready")

    # ---- 4. withdrawn at any time, not reopened
    def test_a_withdrawn_pack_is_never_offered(self):
        plan = self.plan(ITRA)
        self.assertNotIn(ITRA_MEPHA, gtins(plan))
        self.assertEqual(gtins(plan, "same_substance_pack"), [ITRA_OTHER])
        group = tools.find_interchangeable(self.snap, ITRA)["same_strength_and_form"]
        self.assertEqual((group["total"], group["withdrawn"], group["available"]), (2, 1, 1))

    def test_a_withdrawn_pack_has_its_own_status_after_its_report_left_the_list(self):
        status, row = tools.shortage_state(self.snap, ITRA_MEPHA)
        self.assertEqual(status, "closed_withdrawn")
        sh = tools.get_shortage(self.snap, ITRA_MEPHA)
        self.assertEqual(sh["last_listed"], "2026-10-28")
        self.assertEqual(self.plan(ITRA_MEPHA)["bwl"]["status"], "closed_withdrawn")

    # ---- 5. closed_back only with an "available" remark
    def test_a_closure_without_available_is_unclear_and_keeps_the_ladder(self):
        plan = self.plan(D3_INJ)
        self.assertEqual(plan["bwl"]["status"], "closed_unclear")
        self.assertEqual(kinds(plan), ["not_comparable"])
        self.assertNotEqual(plan["patient_script"], "back_in_stock")

    def test_a_closure_with_available_is_back(self):
        snap = F.snapshot()
        self.assertEqual(tools.shortage_state(snap, F.BACK)[0], "closed_back")
        self.assertEqual(workflow.run(snap, F.BACK)["plan"]["patient_script"], "back_in_stock")

    # ---- 6. narcotics
    def test_a_narcotic_gets_a_flag_on_each_pack_step_and_a_draft_sentence(self):
        plan = self.plan(NARC)
        pack_steps = [s for s in plan["steps"] if s["packs"]]
        self.assertTrue(pack_steps)
        self.assertTrue(all("narcotic" in s["flags"] for s in pack_steps))
        self.assertEqual(plan["narcotic"], {"category": "A+", "note": rules.NARCOTIC_LINE, "confirmed": False})
        self.assertIn(rules.NARCOTIC_LINE, plan["prescriber_note"]["text"])
        self.assertEqual(plan["pack"]["dispensing_category"], "A+")
        self.assertNotIn("narcotic", self.plan(ITRA))

    # ---- 7. which packs a step shows
    def test_packs_of_the_own_category_and_size_first_and_the_total(self):
        step = next(s for s in self.plan(IBU)["steps"] if s["kind"] == "same_substance_pack")
        self.assertEqual([p["gtin"] for p in step["packs"]][:2], [IBU_B[1], IBU_B[0]])   # Irfen, Zentiva: B, 20 tablets
        self.assertEqual((step["shown"], step["total"]), (4, 6))


class StockupAlternativeArc128(unittest.TestCase):
    def test_the_alternative_needs_the_same_declared_substances_and_no_withdrawal(self):
        from early_warning import stockup as S
        snap = snapshot()
        reg = snap.register.assign(family=snap.register.gtin)
        p = reg.set_index("gtin", drop=False)
        self.assertEqual(S.alternative(p.loc[AFSTYLA], reg, set()), (False, None))            # Esperoct is not it
        self.assertFalse(S.alternative(p.loc[ROCEPHIN_IV], reg, set())[0])                    # nor Rocephin i.m.
        ok, alt = S.alternative(p.loc[ITRA], reg, set(), {ITRA_MEPHA})
        self.assertEqual((ok, alt["gtin"]), (True, ITRA_OTHER))
        self.assertEqual(S.alternative(p.loc[ITRA], reg, set(), {ITRA_MEPHA, ITRA_OTHER}), (False, None))
        self.assertEqual(S.withdrawn_gtins(snap.bwl), {ITRA_MEPHA})


@unittest.skipUnless((data.data_root() / "ch" / "bwl" / "supply_disruptions.csv").exists()
                     and (data.data_root() / "ch" / "early_warning" / "raw" / "swissmedic_ogd.zip").exists(),
                     "needs data/ch/ (BWL copy and the register zip)")
class Arc128RealData(unittest.TestCase):
    """The packs of the issue on BWL's snapshot of 7 Dec 2026 and the register of 30 Nov 2026."""

    @classmethod
    def setUpClass(cls):
        cls.snap = data.snapshot(DAY)

    def plan(self, gtin):
        rec = workflow.run(self.snap, gtin)
        self.assertEqual(rec["status"], "ok", rec.get("error"))
        return rec["plan"]

    def test_afstyla_lists_only_lonoctocog_alfa(self):
        plan = self.plan(AFSTYLA)
        reg = self.snap.register.set_index("gtin")
        for g in gtins(plan):
            self.assertEqual(reg.loc[g].substance_key, reg.loc[AFSTYLA].substance_key, reg.loc[g]["name"])

    def test_rocephin_iv_does_not_list_the_im_pack(self):
        self.assertNotIn(ROCEPHIN_IM, gtins(self.plan(ROCEPHIN_IV)))

    def test_vitamin_b6_40_mg(self):
        plan = self.plan("7680341731097")
        self.assertEqual(plan["pack"]["strength"], "40 mg")
        self.assertFalse([p for s in plan["steps"] if s["kind"] == "same_substance_pack" for p in s["packs"]
                          if "300 mg" in p["name"]])

    def test_moxifloxacin_mepha(self):
        plan = self.plan(MOXI)
        self.assertEqual((plan["pack"]["strength"], plan["pack"]["strength_source"]), ("400 mg", "register"))
        self.assertIn("same_substance_pack", kinds(plan))
        self.assertFalse({"import", "magistral"} & set(kinds(plan)))
        self.assertNotIn("was found", plan["prescriber_note"]["text"])

    def test_vitamin_d3_streuli_injection_is_unclear(self):
        plan = self.plan(D3_INJ)
        self.assertEqual(plan["bwl"]["status"], "closed_unclear")
        self.assertNotEqual(plan["patient_script"], "back_in_stock")
        self.assertTrue(plan["steps"])

    def test_itraconazol_sandoz_eco_does_not_list_itraconazol_mepha(self):
        plan = self.plan(ITRA)
        self.assertFalse([g for g in gtins(plan) if g.startswith("768057368")])
        self.assertEqual(tools.shortage_state(self.snap, ITRA_MEPHA)[0], "closed_withdrawn")

    def test_strengths_of_the_review(self):
        reg = self.snap.register.set_index("gtin")
        self.assertEqual(reg.loc["7680674950011"].strength, "800 IU")       # Vitamin D3 Spirig HC 800 I.E.
        self.assertEqual(reg.loc["7680570020016"].strength, "0.2 mg")       # Actiq 200 Mikrogramm
        self.assertTrue(pd.isna(reg.loc["7680375230115"].strength))         # Ospen 1000: the register declares 654 mg


if __name__ == "__main__":
    unittest.main()
