"""The publish job without a database: which rows it would write, and that one broken pack does not stop it."""
import json
import pathlib
import unittest
from unittest import mock

from resolver import publish, workflow
from resolver.tests import fixture as F

PHARMACY_A, PHARMACY_B = "00000000-0000-0000-0000-00000000000a", "00000000-0000-0000-0000-00000000000b"
MIGRATION = pathlib.Path(__file__).resolve().parents[2] / "supabase" / "migrations" / "0022_ch_resolver.sql"


class Publish(unittest.TestCase):
    def setUp(self):
        patcher = F.patch_citations()
        patcher.start()
        self.addCleanup(patcher.stop)
        self.snap = F.snapshot()
        self.watch = [(PHARMACY_A, F.TARGET), (PHARMACY_A, F.BACK), (PHARMACY_A, F.FOREIGN), (PHARMACY_B, F.TARGET)]
        self.records = publish.build(self.snap, [F.TARGET, F.BACK, F.FOREIGN], "workflow")

    def test_first_steps(self):
        self.assertEqual({g: publish.first_step(r) for g, r in self.records.items()},
                         {F.TARGET: "bwl_supply", F.BACK: "back in stock", F.FOREIGN: "import"})
        self.assertEqual(publish.first_step({"status": "failed", "plan": None}), "failed")
        self.assertEqual(publish.bwl_status(self.records[F.FOREIGN]), "not_listed")

    def test_one_row_per_pharmacy_and_pack_with_the_plan_unchanged(self):
        rows = publish.rows(7, self.watch, self.records, "workflow")
        self.assertEqual([(r[0], r[1], r[2], r[3], r[4]) for r in rows],
                         [(7, a, g, "workflow", "ok") for a, g in self.watch])
        plan = rows[0][5].obj
        self.assertEqual(plan, json.loads(json.dumps(workflow.run(self.snap, F.TARGET)["plan"], default=str)))
        self.assertEqual(rows[0][5].obj, rows[3][5].obj)                 # the same plan for both pharmacies
        self.assertEqual(rows[0][6].obj, [])
        self.assertIsNone(rows[0][7])

    def test_a_pack_that_fails_gets_a_failed_row_and_the_rest_goes_on(self):
        real = workflow.run

        def flaky(snap, gtin):
            if gtin == F.BACK:
                raise RuntimeError("register row broken")
            return real(snap, gtin)
        with mock.patch.object(workflow, "run", flaky):
            records = publish.build(self.snap, [F.TARGET, F.BACK, "7680123456789"], "workflow")
        self.assertEqual([r["status"] for r in records.values()], ["ok", "failed", "failed"])
        rows = publish.rows(1, [(PHARMACY_A, F.BACK), (PHARMACY_A, "7680123456789")], records, "workflow")
        self.assertEqual([(r[4], r[5]) for r in rows], [("failed", None), ("failed", None)])
        self.assertIn("RuntimeError: register row broken", rows[0][7])
        self.assertIn("not in Swissmedic's register", rows[1][7])

    def test_params_name_mode_dates_and_sources(self):
        with mock.patch.object(publish.E, "commit", lambda: "abc1234"):
            p = publish.params(self.snap, "workflow", self.records, 2)
        self.assertEqual((p["mode"], p["commit"], p["bwl_snapshot"], p["register_date"], p["packs"], p["pharmacies"]),
                         ("workflow", "abc1234", "2026-12-06", "2026-11-30", 3, 2))
        self.assertEqual(p["first_step"], {"back in stock": 1, "bwl_supply": 1, "import": 1})
        self.assertEqual(len(p["sources"]), 3)
        self.assertTrue(p["draft"])
        self.assertNotIn("model", p)
        json.dumps(p)

    def test_summary_lists_every_pack(self):
        text = publish.summary(self.snap, self.watch, self.records, "workflow")
        for g in (F.TARGET, F.BACK, F.FOREIGN):
            self.assertIn(g, text)
        self.assertIn("4 watched packs of 2 pharmacies, 3 distinct packs", text)

    def test_agent_mode_needs_named_packs(self):
        with self.assertRaises(SystemExit):
            with mock.patch("sys.stderr"):
                publish.main(["--mode", "agent", "--dry-run"])


class CarryDecisions(unittest.TestCase):
    """ARC-136: a republish keeps a decision when the pack's plan did not change (runs 1 and 2 were equal for all 36)."""

    def setUp(self):
        patcher = F.patch_citations()
        patcher.start()
        self.addCleanup(patcher.stop)
        self.snap = F.snapshot()
        self.watch = [(PHARMACY_A, F.TARGET), (PHARMACY_A, F.BACK), (PHARMACY_B, F.TARGET)]
        self.records = publish.build(self.snap, [F.TARGET, F.BACK], "workflow")
        self.old = {g: publish._json(r["plan"]) for g, r in self.records.items()}

    def prev(self, pharmacy, gtin, plan=None, status="ok", decision="approved"):
        return (pharmacy, gtin, status, plan if plan is not None else self.old[gtin], decision,
                "Mepha ordered." if decision else None, "user-1" if decision else None,
                "pharmacy-1" if decision else None, "2026-12-08 09:00:00+00" if decision else None)

    def test_an_equal_plan_keeps_its_decision_with_who_and_when(self):
        rows = publish.carried(3, self.watch, self.records, [self.prev(PHARMACY_A, F.TARGET)])
        self.assertEqual(rows, [(3, PHARMACY_A, F.TARGET, "approved", "Mepha ordered.", "user-1", "pharmacy-1", "2026-12-08 09:00:00+00")])

    def test_dates_and_the_forecast_may_differ(self):
        old = json.loads(json.dumps(self.old[F.TARGET]))
        old["bwl"]["snapshot"], old["forecast"] = "2026-12-01", {"anything": 1}
        self.assertTrue(publish.unchanged(old, self.old[F.TARGET]))

    def test_a_changed_step_script_or_status_drops_the_decision(self):
        for change in ("steps", "script", "status"):
            old = json.loads(json.dumps(self.old[F.TARGET]))
            if change == "steps":
                old["steps"] = old["steps"][1:]
            elif change == "script":
                old["patient_script"] = "see_doctor"
            else:
                old["bwl"]["status"] = "announced"
            self.assertFalse(publish.unchanged(old, self.old[F.TARGET]), change)
            self.assertEqual(publish.carried(3, self.watch, self.records, [self.prev(PHARMACY_A, F.TARGET, plan=old)]), [], change)

    def test_nothing_is_carried_without_a_decision_or_from_a_failed_plan(self):
        prev = [self.prev(PHARMACY_A, F.TARGET, decision=None), self.prev(PHARMACY_A, F.BACK, status="failed", plan={})]
        self.assertEqual(publish.carried(3, self.watch, self.records, prev), [])
        failed = dict(self.records, **{F.TARGET: {"status": "failed", "plan": None, "interventions": [], "error": "x"}})
        self.assertEqual(publish.carried(3, self.watch, failed, [self.prev(PHARMACY_A, F.TARGET)]), [])

    def test_one_pharmacys_decision_stays_with_that_pharmacy(self):
        rows = publish.carried(3, self.watch, self.records, [self.prev(PHARMACY_B, F.TARGET)])
        self.assertEqual([(r[1], r[2]) for r in rows], [(PHARMACY_B, F.TARGET)])

    def test_carry_only_inserts_and_skips_a_database_without_the_decision_table(self):
        conn = mock.MagicMock()
        conn.execute.return_value.fetchone.return_value = (False,)
        self.assertEqual(publish.carry_decisions(conn, 3, self.watch, self.records), 0)
        self.assertEqual(len(conn.execute.call_args_list), 1)
        conn = mock.MagicMock()
        conn.execute.return_value.fetchone.return_value = (True,)
        conn.execute.return_value.fetchall.return_value = [self.prev(PHARMACY_A, F.TARGET)]
        self.assertEqual(publish.carry_decisions(conn, 3, self.watch, self.records), 1)
        sql = conn.cursor.return_value.__enter__.return_value.executemany.call_args.args[0].lower()
        self.assertTrue(sql.startswith("insert into ch_resolver_decision"))
        self.assertIn("do nothing", sql)
        self.assertNotIn("update", sql)
        self.assertTrue(publish.PREVIOUS_SQL.lower().startswith("select"))


class Migration(unittest.TestCase):
    def test_it_only_adds(self):
        sql = MIGRATION.read_text(encoding="utf-8").lower()
        code = "\n".join(line.split("--")[0] for line in sql.splitlines())
        for word in ("drop ", "alter table ch_pack", "alter table ch_pharmacy", "alter table ch_watch", "delete from", "truncate", "update ", "insert "):
            self.assertNotIn(word, code, word)
        self.assertEqual(code.count("create table if not exists"), 2)
        self.assertNotIn("create table ch_", code)
        self.assertIn("references ch_resolver_run (id) on delete cascade", code)
        self.assertIn("check (mode in ('workflow', 'agent'))", code)
        self.assertIn("check (status in ('ok', 'failed'))", code)
        self.assertIn("primary key (run_id, ch_pharmacy_id, gtin)", code)


if __name__ == "__main__":
    unittest.main()
