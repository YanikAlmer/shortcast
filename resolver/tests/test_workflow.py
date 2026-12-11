"""The fixed code path and the tools it reads, on the made-up snapshot."""
import unittest

import pandas as pd

from resolver import score, tools, workflow
from resolver.tests import fixture as F


class SupplyPhrase(unittest.TestCase):
    def test_supply_remarks(self):
        for remark, phrase in [
            ("Die Versorgung des Marktes erfolgt mit Pflichtlagerware / marché alimenté / x", "Die Versorgung des Marktes erfolgt mit Pflichtlagerware"),
            ("In Abklärung / en cours / y  Ware in ausländischer Aufmachung verfügbar / emballage étranger / z", "Ware in ausländischer Aufmachung verfügbar"),
            ("Beschränkt lieferbar / livrable en quantité limitée / z", "Beschränkt lieferbar"),
        ]:
            self.assertEqual(workflow.supply_phrase(remark), phrase)

    def test_not_a_supply_of_this_product(self):
        for remark in ("", "In Abklärung / en cours de clarification / in fase di chiarimento",
                       "Bei anderen Lieferanten bestellen / commander auprès d'autres fournisseurs / x",
                       "Substitution individuell zu entscheiden / x / y",
                       "x / stocks obligatoires: Pflichtlagerware / y"):       # the phrase must be in the German part
            self.assertIsNone(workflow.supply_phrase(remark), remark)


class Run(unittest.TestCase):
    def setUp(self):
        patcher = F.patch_citations()
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_supplied_pack(self):
        snap = F.snapshot()
        rec = workflow.run(snap, F.TARGET)
        self.assertEqual(rec["status"], "ok")
        out = score.outcome_of_final(rec["plan"])
        self.assertEqual(out["kinds"], ["bwl_supply", "other_strength_or_form", "same_substance_pack"])   # scored kinds
        self.assertEqual(out["packs"]["same_substance_pack"], [F.SAME, F.SAME_IT])      # Italian form name, same form
        # closest first: same strength with an unknown form name, then the same form in another strength
        self.assertEqual(out["packs"]["other_strength_or_form"], [F.UNMAPPED, F.OTHER])
        unknown = [s for s in rec["plan"]["steps"] if s["kind"] == "not_comparable"]     # its own step, unscored (ARC-128)
        self.assertEqual([p["gtin"] for p in unknown[0]["packs"]], [F.NO_STRENGTH])
        self.assertEqual((out["script"], out["purpose"]), ("set_aside", "none"))
        self.assertEqual(rec["interventions"], [])
        self.assertEqual(score.steps_without_source(rec["plan"], rec["calls"], F.TARGET), [])
        self.assertEqual(rec["tokens_total"], 0)
        f = rec["plan"]["forecast"]
        self.assertEqual(f["forecast"]["status"], "dated")                 # BWL's end 2027-02-01, 57 days ahead
        self.assertEqual([(h["days"], h["bwl_date"], h["still_short"], h["reports"]) for h in f["forecast"]["horizons"]],
                         [(30, "after", 45, 55), (90, "before", 9, 56)])
        self.assertEqual(f["forecast"]["text"],
                         "BWL's date is more than 30 days away: in the reports so far, about 45 of 55 such packs were still "
                         "short after 30 days. BWL's date is within 90 days or already past: in the reports so far, "
                         "between 15% and 46% of such packs were still short after 90 days, depending on which "
                         "closures count as back in supply (about 9 of 56 with the labels used).")
        self.assertIn("43 reports", f["accuracy"])
        self.assertIn("did not beat this table", f["accuracy"])
        self.assertNotIn("still_short_in_30_days", f["forecast"])          # no model probability any more

    def test_remark_without_supply(self):
        snap = F.snapshot(remark="In Abklärung / en cours / y")
        out = score.outcome_of_final(workflow.run(snap, F.TARGET)["plan"])
        self.assertEqual(out["kinds"], ["other_strength_or_form", "same_substance_pack"])
        self.assertEqual((out["script"], out["purpose"]), ("set_aside", "inform_substitution"))

    def test_nothing_open_adds_the_later_steps_with_quotes(self):
        snap = F.snapshot()
        rec = workflow.run(snap, F.FOREIGN)                       # no sibling, no report, not on the list
        self.assertEqual([s["kind"] for s in rec["plan"]["steps"]], ["import", "magistral"])
        self.assertEqual(rec["plan"]["patient_script"], "see_doctor")
        self.assertEqual(rec["plan"]["manual_checks"][0]["page"], tools.SWISSMEDIC_OOS_PAGE)
        self.assertEqual(score.steps_without_source(rec["plan"], rec["calls"], F.FOREIGN), [])

    def test_pack_back_in_stock(self):
        rec = workflow.run(F.snapshot(), F.BACK)
        self.assertEqual((rec["plan"]["steps"], rec["plan"]["patient_script"]), ([], "back_in_stock"))

    def test_unknown_gtin_fails(self):
        rec = workflow.run(F.snapshot(), "7680123456789")
        self.assertEqual((rec["status"], rec["plan"]), ("failed", None))
        self.assertIn("not in Swissmedic's register", rec["error"])


class Tools(unittest.TestCase):
    def setUp(self):
        self.snap = F.snapshot()

    def test_errors_say_what_to_try(self):
        with self.assertRaises(tools.ToolError) as e:
            tools.run_tool(self.snap, "get_shortage", {"gtin": "123"})
        self.assertIn("not a Swiss GTIN", str(e.exception))
        with self.assertRaises(tools.ToolError) as e:
            tools.run_tool(self.snap, "order_pack", {"gtin": F.TARGET})
        self.assertIn("Unknown tool", str(e.exception))
        with self.assertRaises(tools.ToolError):
            tools.run_tool(self.snap, "search_guidance", {"question": "?"})

    def test_a_bug_inside_a_tool_is_a_tool_error(self):
        def broken(question, k):
            raise RuntimeError("database gone")
        with self.assertRaises(tools.ToolError) as e:
            tools.run_tool(self.snap, "search_guidance", {"question": "Import bei Lieferengpass?"}, broken)
        self.assertIn("Continue without it", str(e.exception))

    def test_every_result_names_its_source(self):
        for name in ("get_shortage", "get_forecast", "find_interchangeable", "check_partial_quantity", "check_foreign_pack"):
            r = tools.run_tool(self.snap, name, {"gtin": F.TARGET})
            self.assertTrue(r["source"]["label"] and r["source"]["url"], name)

    def test_states(self):
        self.assertEqual(tools.get_shortage(self.snap, F.TARGET)["status"], "open")
        self.assertEqual(tools.get_shortage(self.snap, F.BACK)["status"], "closed_back")
        self.assertEqual(tools.get_shortage(self.snap, F.SAME)["status"], "not_listed")
        self.assertEqual([p["gtin"] for p in tools.get_shortage(self.snap, F.SAME)["other_listed_packs_of_substance"]],
                         [F.TARGET, F.LISTED])

    def test_groups_and_listed_mark(self):
        r = tools.find_interchangeable(self.snap, F.TARGET)
        same = {p["gtin"]: p["on_bwl_list"] for p in r["same_strength_and_form"]["packs"]}
        self.assertEqual(same, {F.SAME: False, F.SAME_IT: False, F.LISTED: True})
        self.assertEqual(list(same)[-1], F.LISTED)                              # packs on BWL's list come last
        other = r["other_strength_or_form"]["packs"]
        self.assertEqual([(p["gtin"], p["strength_match"], p["same_form"]) for p in other],
                         [(F.UNMAPPED, "same", False), (F.OTHER, "other", True)])
        self.assertEqual([p["gtin"] for p in r["not_comparable"]["packs"]], [F.NO_STRENGTH])
        self.assertNotIn(F.FOREIGN, str(r))

    def test_the_cut_keeps_the_closest_and_says_how_many_it_dropped(self):
        from unittest import mock
        with mock.patch.object(tools, "MAX_OTHER", 1):
            g = tools.find_interchangeable(self.snap, F.TARGET)["other_strength_or_form"]
        self.assertEqual((g["total"], g["shown"], g["cut"]), (2, 1, 1))
        self.assertEqual([p["gtin"] for p in g["packs"]], [F.UNMAPPED])           # the same strength survives the cut
        self.assertIn("1 more packs", g["cut_note"])
        full = tools.find_interchangeable(self.snap, F.TARGET)["other_strength_or_form"]
        self.assertEqual(full["cut"], 0)
        self.assertNotIn("cut_note", full)

    def test_no_cut_pack_is_closer_than_a_shown_one(self):
        """Many packs of one substance in mixed order: whatever the cap, the shown ones are the closest."""
        import pandas as pd
        from unittest import mock
        own = self.snap.pack(F.TARGET)
        specs = [("250 mg", "Kapseln"), ("500 mg", "Kapseln"), ("250 mg", "Filmtabletten"), ("500 mg/100 ml", "Infusionslösung"),
                 ("500 mg/100 ml", "comprimés pelliculés"), ("1000 mg", "Sirup"), ("500 mg", "compresse filmate")] * 3
        rows = [F._pack(f"76801{n:08d}", f"A{n:02d} {st}, {fm}", own.atc, st, fm, f"Holder {n % 5}", "examplinum")
                for n, (st, fm) in enumerate(specs)]
        df = pd.DataFrame(rows)
        for cap in (1, 3, 5, 10, 21):
            g = tools._group(df, own, set(), cap)
            shown = {p["gtin"] for p in g["packs"]}
            ranks = {r["gtin"]: tools.closeness(own, pd.Series(r))[0] for r in rows}
            worst_shown = max(ranks[x] for x in shown)
            self.assertTrue(all(ranks[x] >= worst_shown for x in ranks if x not in shown), cap)
            self.assertEqual(g["cut"], len(rows) - cap)
        self.assertEqual([p["same_form"] for p in tools._group(df, own, set(), 3)["packs"]], [True, True, True])

    def test_foreign_pack_is_not_checked(self):
        r = tools.check_foreign_pack(self.snap, F.TARGET)
        self.assertFalse(r["checked"])
        self.assertIn("swissmedic.ch", r["manual_check"]["page"])

    def test_no_forecast_without_open_report(self):
        self.assertIsNone(tools.get_forecast(self.snap, F.SAME)["forecast"])

    def test_withdrawal_is_a_fact_without_a_share(self):
        snap = F.snapshot(remark="Marktrückzug / retrait du marché / ritiro dal mercato")
        r = tools.get_forecast(snap, F.TARGET)
        self.assertEqual(r["forecast"]["status"], "withdrawn")
        self.assertEqual(r["forecast"]["horizons"], [])
        self.assertEqual(r["forecast"]["text"], "BWL's remark says the product is withdrawn from the market; no return is announced.")
        self.assertNotRegex(r["forecast"]["text"] + r["note"] + r["accuracy"], r"\d+%")

    def test_no_end_date_is_a_fact_without_a_share(self):
        snap = F.snapshot()
        snap.open.loc[snap.open.gtin == F.TARGET, "expected"] = pd.NaT
        r = tools.get_forecast(snap, F.TARGET)
        self.assertEqual((r["forecast"]["status"], r["forecast"]["text"]), ("no_date", "No return is announced."))


if __name__ == "__main__":
    unittest.main()
