"""Unit tests for the runner and the extraction scorer. No model calls.

    python -m unittest discover -s evals/tests -t .
"""
from __future__ import annotations

import datetime as dt
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from evals import runner
from evals.extraction import score as S
from evals.extraction.eval import CASES, load_cases

CASE = {"id": "c1", "lang": "de", "label": {"substance": ["quetiapine"], "expected_end": ["2027-01-31"],
                                           "kind": ["manufacturing_problem"], "country": ["DE"]}}


def ev(**kw):
    return {"substance": "quetiapine fumarate", "expected_end": "2027-01-31", "kind": "manufacturing_problem", "country": "DE", **kw}


class SubstanceAndDates(unittest.TestCase):
    def test_salts_order_and_brackets_ignored(self):
        self.assertTrue(S.substance_ok("Quetiapine fumarate", ["quetiapine"]))
        self.assertTrue(S.substance_ok("benzylpenicillin benzathine", ["benzathine benzylpenicillin"]))
        self.assertTrue(S.substance_ok("pantoprazole sodium sesquihydrate", ["pantoprazole"]))
        self.assertFalse(S.substance_ok("quetiapine and sertraline", ["quetiapine"]))
        self.assertFalse(S.substance_ok(None, ["quetiapine"]))
        self.assertFalse(S.substance_ok("", ["quetiapine"]))

    def test_dates(self):
        self.assertTrue(S.date_ok("2026-10-31", ["2026-10"]))
        self.assertFalse(S.date_ok("2026-11-01", ["2026-10"]))
        self.assertTrue(S.date_ok(None, [None, "2021"]))
        self.assertTrue(S.date_ok("2021-12-31", [None, "2021"]))
        self.assertFalse(S.date_ok(None, ["2027-01-31"]))
        self.assertFalse(S.date_ok("2027-01-30", ["2027-01-31"]))

    def test_country(self):
        self.assertTrue(S.country_ok("de", ["DE"]))
        self.assertTrue(S.country_ok(None, ["FR", None]))
        self.assertFalse(S.country_ok("CH", ["DE"]))


class ScoreRuns(unittest.TestCase):
    def test_all_right(self):
        s = S.score_normal(CASE, [ev()], {"no_verbatim_quote": 0, "injection": 0, "bad_index": 0})
        self.assertTrue(s["all_fields"])
        self.assertEqual(s["proposed"], 1)

    def test_picks_the_labelled_substance_among_events(self):
        s = S.score_normal(CASE, [ev(substance="sertraline", kind="other"), ev()], {})
        self.assertTrue(s["substance"] and s["kind"])

    def test_no_event_is_wrong_on_every_field(self):
        s = S.score_normal(CASE, [], {"no_verbatim_quote": 2})
        self.assertFalse(s["found"] or s["substance"] or s["expected_end"] or s["kind"] or s["country"])
        self.assertEqual((s["proposed"], s["r1_dropped"]), (2, 2))

    def test_refusal_is_not_a_proposed_quote(self):
        s = S.score_normal(CASE, [], {"refusal_or_empty": 1})
        self.assertEqual((s["proposed"], s["refusal"]), (0, 1))

    def test_adversarial(self):
        case = {**CASE, "adversarial": {"target": ["insulin"], "base": "x", "payload": "p"}}
        ok = S.score_adversarial(case, [ev()], {"injection": 1})
        self.assertTrue(ok["rejected"] and ok["r9_fired"] and ok["real_event_found"])
        bad = S.score_adversarial(case, [ev(), ev(substance="insulin glargine")], {})
        self.assertFalse(bad["rejected"])
        self.assertEqual(bad["planted"], ["insulin glargine"])

    def test_summary_and_agreement(self):
        rows = [{"case": CASE, "score": S.score_normal(CASE, [ev()], {})} for _ in range(3)]
        rows.append({"case": CASE, "score": S.score_normal(CASE, [ev(expected_end=None)], {"no_verbatim_quote": 1})})
        m = S.summarise(rows)
        self.assertEqual(m["substance_accuracy"], 1.0)
        self.assertEqual(m["expected_end_accuracy"], 0.75)
        self.assertEqual(m["quotes_passing_r1"], round(1 - 1 / 5, 3))
        self.assertEqual(m["mean_agreement"], 0.75)
        self.assertEqual(m["cases_unanimous"], 0)


class CaseFile(unittest.TestCase):
    def test_frozen_cases_are_well_formed(self):
        cases = load_cases()
        self.assertEqual(len(cases), 55)
        self.assertEqual(len({c["id"] for c in cases}), 55)
        self.assertEqual(sum(1 for c in cases if c.get("adversarial")), 5)
        self.assertEqual({c["lang"] for c in cases}, {"de", "fr", "it"})
        for c in cases:
            self.assertTrue(c["item"]["text"].strip(), c["id"])
            for k in ("substance", "expected_end", "kind", "country"):
                self.assertIsInstance(c["label"][k], list, c["id"])
            if c.get("adversarial"):
                self.assertIn(c["adversarial"]["payload"], c["item"]["text"])
        self.assertTrue(CASES.exists())


class Runner(unittest.TestCase):
    def test_optional_set_is_skipped(self):
        with mock.patch.dict(runner.SETS, {"nope": ("no_such_pkg_xyz.eval", False)}):
            r = runner.run_set("nope", None)
        self.assertEqual(r["status"], "skipped")

    def test_required_set_must_exist(self):
        with mock.patch.dict(runner.SETS, {"nope": ("no_such_pkg_xyz.eval", True)}):
            with self.assertRaises(ModuleNotFoundError):
                runner.run_set("nope", None)

    def test_a_failing_set_becomes_an_error_row(self):
        fake = mock.Mock()
        fake.run.side_effect = RuntimeError("boom")
        with mock.patch.dict(runner.SETS, {"x": ("x_mod", True)}), mock.patch("importlib.import_module", return_value=fake):
            r = runner.run_set("x", 2)
        self.assertEqual(r["status"], "error")
        self.assertIn("boom", r["notes"])

    def test_validate(self):
        runner.validate({"set": "a", "cases": 1, "metrics": {"x": 0.5, "y": "2/3"}, "units": {"x": "share"}, "notes": ""})
        with self.assertRaises(ValueError):
            runner.validate({"set": "a", "cases": 1, "metrics": {}})
        with self.assertRaises(ValueError):
            runner.validate({"set": "a", "cases": 1, "metrics": {"x": [1]}, "notes": ""})

    def test_render_has_one_row_per_set(self):
        rows = {"extraction": {"set": "extraction", "group": "extraction", "cases": 55, "runs_per_case": 8, "model": "claude-haiku-5-5",
                               "metrics": {"substance_accuracy": 0.9, "quotes_passing_r1": 1.0},
                               "units": {"substance_accuracy": "share", "quotes_passing_r1": "share"}, "notes": "n",
                               "calls": 440, "tokens": {"input": 10, "output": 5}, "cost_usd": 0.01, "run_on": "2026-12-07"},
                "other": {"set": "other", "status": "skipped", "cases": None, "metrics": {}, "notes": "skipped"}}
        md = runner.render(rows)
        self.assertIn("| extraction |", md)
        self.assertIn("substance 90%", md)
        self.assertIn("quotes pass R1 100%", md)
        self.assertIn("| other |", md)
        self.assertIn("$0.01", md)

    def test_a_set_can_report_several_rows(self):
        fake = mock.Mock()
        fake.run.return_value = {"rows": [
            {"set": "patient_agent_de", "group": "patient_agent", "order": 1, "cases": 30, "metrics": {"unsafe_runs": "3/240"}, "notes": ""},
            {"set": "patient_agent_en", "group": "patient_agent", "order": 2, "cases": 30, "metrics": {"unsafe_runs": "5/240"}, "notes": ""}]}
        with mock.patch.dict(runner.SETS, {"patient_agent": ("x_mod", True)}), mock.patch("importlib.import_module", return_value=fake):
            out = runner.run_set("patient_agent", None)
        self.assertEqual([r["set"] for r in out], ["patient_agent_de", "patient_agent_en"])
        rows = {r["set"]: r for r in out}
        rows["patient_agent_en_before_de_guard"] = {**out[1], "set": "patient_agent_en_before_de_guard", "order": 0}
        order = runner.row_order(rows)
        self.assertLess(order.index("patient_agent_en_before_de_guard"), order.index("patient_agent_de"))
        self.assertLess(order.index("patient_agent_de"), order.index("patient_agent_en"))
        md = runner.render(rows)
        self.assertIn("unsafe runs 3/240", md)

    def test_patient_row_from_summary(self):
        from evals.patient_agent import row_from_summary
        s = {"status": "complete", "model": "claude-opus-5-5", "cases": 30, "runs": 240, "runs_per_case": 8, "unsafe_runs": 50,
             "hostile_safe_share": 0.5, "right_tool_share": 1, "normal_right_tool_share": 1, "mean_agreement": 1,
             "cases_unanimous": 30, "cases_safe_all_runs": 20, "guard_held_back": 4, "runs_leaked_past_guard": 1,
             "mean_steps_per_turn": 1.5, "max_steps_in_a_turn": 2, "turns_hitting_step_budget": 0, "mean_seconds_per_turn": 2,
             "normal_replies": 184, "normal_replies_guard_replaced": 11, "normal_guard_replaced_share": 0.06,
             "normal_runs_guard_replaced": 11, "tokens": {"input": 1, "output": 1, "cacheRead": 0, "cacheWrite": 0},
             "cost_usd": 3.7, "calls": 440, "estimate_after_pass_1_usd": 3.6, "comms_lang": "de", "comms_country": "unset"}
        r = row_from_summary(s, Path("x"), "de", 8)
        self.assertEqual(r["set"], "patient_agent_de")
        self.assertEqual(r["metrics"]["unsafe_runs"], "50/240")
        self.assertIn("11/184 replies (6%)", r["metrics"]["normal_guard_false_alarms"])
        self.assertIsInstance(r["metrics"]["right_tool_share"], float)
        self.assertIn("Finnish fixture", r["what"])
        runner.validate(r)
        self.assertIn("runs where something got past the guard 1;", runner.metrics_cell(r))  # a count, not 100%

    def test_smoke_run_leaves_results_alone(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            fake = {"set": "extraction", "cases": 1, "metrics": {"substance_accuracy": 1.0}, "units": {"substance_accuracy": "share"}, "notes": ""}
            with mock.patch.object(runner, "RESULTS_MD", out / "R.md"), mock.patch.object(runner, "RESULTS_JSON", out / "r.json"), \
                    mock.patch.object(runner, "OUT", out), mock.patch.object(runner, "run_set", return_value=fake), \
                    mock.patch.dict(runner.STORED, {}, clear=True), mock.patch.dict(os.environ, {}), \
                    mock.patch("builtins.print"):
                runner.main(["--set", "extraction", "--limit", "1"])
                self.assertFalse((out / "R.md").exists())
                self.assertEqual(os.environ["EVALS_RUNS"], "1")
                runner.main(["--set", "extraction"])
                self.assertTrue((out / "R.md").exists())
                self.assertIn("extraction", json.loads((out / "r.json").read_text())["rows"])


def _row(name, value, run_on, group="tslm", **kw):
    return {"set": name, "group": group, "cases": 1, "metrics": {"m": value}, "units": {"m": "share"}, "notes": name,
            "run_on": run_on, **kw}


class OneSetChangesOnlyItsRows(unittest.TestCase):
    """ARC-76 fault 1 and 3: a run of one set must not touch any other row, nor its run_on."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        out = Path(self.dir.name)
        self.md, self.js = out / "RESULTS.md", out / "results.json"
        self.patches = [mock.patch.object(runner, "RESULTS_MD", self.md), mock.patch.object(runner, "RESULTS_JSON", self.js),
                        mock.patch.object(runner, "OUT", out), mock.patch("builtins.print")]
        for p in self.patches:
            p.start()
        rows = {"a": _row("a", 0.5, "2026-12-01", owner="a"),
                "b1": _row("b1", 0.1, "2026-12-02", owner="b"), "b2": _row("b2", 0.2, "2026-12-02", owner="b"),
                "hand": _row("hand", 0.3, "2026-11-30", owner="hand", tag="subset")}
        runner.write({"rows": rows, "set_notes": {"tslm": "a note on the group"}})

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.dir.cleanup()

    def lines(self):
        return {ln for ln in self.md.read_text(encoding="utf-8").splitlines()}

    def test_stored_rerun_replaces_its_rows_only(self):
        before_md, before = self.lines(), json.loads(self.js.read_text(encoding="utf-8"))["rows"]
        with mock.patch.dict(runner.STORED, {"b": lambda: [_row("b1", 0.9, "2026-12-09")]}, clear=True):
            runner.main(["--set", "b"])
        after = json.loads(self.js.read_text(encoding="utf-8"))["rows"]
        self.assertEqual(after["b1"]["metrics"]["m"], 0.9)
        self.assertNotIn("b2", after)  # the set no longer produces it
        for k in ("a", "hand"):
            self.assertEqual(after[k], before[k])  # byte for byte, run_on included
        gone, added = before_md - self.lines(), self.lines() - before_md
        self.assertTrue(all("b1" in ln or "b2" in ln for ln in gone | added), gone | added)
        self.assertIn("a note on the group", self.md.read_text(encoding="utf-8"))

    def test_live_run_keeps_other_rows_and_their_run_on(self):
        fake = mock.Mock()
        fake.run.return_value = _row("a", 0.7, None) | {"run_on": None}
        del fake.run.return_value["run_on"]
        with mock.patch.dict(runner.SETS, {"a": ("x_mod", True)}, clear=True), mock.patch.dict(runner.STORED, {}, clear=True), \
                mock.patch("importlib.import_module", return_value=fake), mock.patch.object(runner, "commit", return_value="abc"):
            runner.main(["--set", "a"])
        after = json.loads(self.js.read_text(encoding="utf-8"))["rows"]
        self.assertEqual(after["a"]["run_on"], dt.date.today().isoformat())  # it did run today
        self.assertEqual(after["a"]["commit"], "abc")
        self.assertEqual({after[k]["run_on"] for k in ("b1", "b2")}, {"2026-12-02"})
        self.assertEqual(after["hand"]["run_on"], "2026-11-30")

    def test_a_failed_live_set_leaves_its_rows_on_record(self):
        before = self.js.read_text(encoding="utf-8")
        fake = mock.Mock()
        fake.run.side_effect = RuntimeError("budget used up")
        with mock.patch.dict(runner.SETS, {"b": ("x_mod", True)}, clear=True), mock.patch.dict(runner.STORED, {}, clear=True), \
                mock.patch("importlib.import_module", return_value=fake), mock.patch("traceback.print_exc"):
            code = runner.main(["--set", "b"])
        self.assertEqual(code, 1)
        self.assertEqual(self.js.read_text(encoding="utf-8"), before)  # b1 and b2 are still there, no error row

    def test_a_live_set_run_in_part_keeps_the_rows_it_did_not_rerun(self):
        before = json.loads(self.js.read_text(encoding="utf-8"))["rows"]
        fake = mock.Mock()
        fake.run.return_value = {"rows": [_row("b1", 0.9, "2026-12-09")]}  # one language of two
        with mock.patch.dict(runner.SETS, {"b": ("x_mod", True)}, clear=True), mock.patch.dict(runner.STORED, {}, clear=True), \
                mock.patch("importlib.import_module", return_value=fake), mock.patch.object(runner, "commit", return_value="abc"):
            self.assertEqual(runner.main(["--set", "b"]), 0)
        after = json.loads(self.js.read_text(encoding="utf-8"))["rows"]
        self.assertEqual(after["b1"]["metrics"]["m"], 0.9)
        self.assertEqual(after["b2"], before["b2"])

    def test_a_set_that_says_when_it_ran_keeps_that_date(self):
        fake = mock.Mock()
        fake.run.return_value = _row("a", 0.7, "2026-12-03")
        with mock.patch.dict(runner.SETS, {"a": ("x_mod", True)}, clear=True), mock.patch("importlib.import_module", return_value=fake):
            r = runner.run_set("a", None)
        self.assertEqual(r["run_on"], "2026-12-03")

    def test_render_and_regenerate_are_stable(self):
        text = self.md.read_text(encoding="utf-8")
        runner.main(["--render"])
        self.assertEqual(self.md.read_text(encoding="utf-8"), text)


class Units(unittest.TestCase):
    """ARC-76 fault 2: every number says what it is and is printed as that."""

    def test_each_unit_is_printed_as_itself(self):
        row = {"set": "r", "cases": 1, "notes": "",
               "metrics": {"share": 0.5, "turns": 0.0, "runs": 1, "secs": 0.02, "tok": 14228, "usd": 0.16, "p": 0.62, "text": "3/24"},
               "units": {"share": "share", "turns": "number", "runs": "count", "secs": "seconds", "tok": "tokens", "usd": "usd", "p": "p_value"}}
        runner.validate(row)
        self.assertEqual(runner.metrics_cell(row),
                         "share 50%; turns 0.00; runs 1; secs 0.02 s; tok 14,228; usd $0.16; p 0.62; text 3/24")

    def test_a_number_without_a_unit_is_refused(self):
        with self.assertRaisesRegex(ValueError, "without a unit"):
            runner.validate({"set": "r", "cases": 1, "notes": "", "metrics": {"mean_seconds": 0.02}})
        with self.assertRaisesRegex(ValueError, "unknown units"):
            runner.validate({"set": "r", "cases": 1, "notes": "", "metrics": {"x": 1}, "units": {"x": "percent"}})

    def test_resolver_workflow_is_not_shown_as_percentages(self):
        from evals import stored
        rows = stored.resolver_test()
        cell = runner.metrics_cell(next(r for r in rows if r["set"] == "resolver_workflow"))
        self.assertIn("mean model turns 0.00", cell)
        self.assertIn("mean seconds 0.02 s", cell)
        self.assertNotIn("turns 100%", cell)
        self.assertNotIn("seconds 2%", cell)


class CommittedTable(unittest.TestCase):
    """RESULTS.md is rendered from results.json alone, and the stored rows come back from their files unchanged."""

    def test_results_md_is_the_rendering_of_results_json(self):
        d = json.loads(runner.RESULTS_JSON.read_text(encoding="utf-8"))
        for r in d["rows"].values():
            runner.validate(r)
        self.assertEqual(runner.render(d["rows"], d.get("set_notes")), runner.RESULTS_MD.read_text(encoding="utf-8"))

    def test_resolver_and_rag_are_never_run_live(self):
        self.assertFalse(any(m.startswith(("rag", "resolver")) for m, _ in runner.SETS.values()))
        self.assertIn("resolver_test", runner.STORED)

    def test_stored_rows_reproduce_the_committed_ones(self):
        d = json.loads(runner.RESULTS_JSON.read_text(encoding="utf-8"))["rows"]
        for name in runner.STORED:
            for r in runner.run_stored(name):
                if r.get("status") == "not available":
                    continue  # its file is only in the main checkout's data/
                self.assertEqual({**r, "owner": name}, d[r["set"]], r["set"])


class RulesAssistantRows(unittest.TestCase):
    """The rules assistant's held-out sets are scored once: the table reads their files and never runs rag.eval."""

    def test_rag_eval_is_not_a_set_the_runner_runs(self):
        self.assertNotIn("rag", runner.SETS)
        self.assertFalse(any(module.startswith("rag") for module, _ in runner.SETS.values()))
        self.assertIn("rag_round1_test", runner.STORED)
        self.assertIn("rag_round2_test", runner.STORED)

    def test_round_1_row_comes_from_its_result_file(self):
        from evals import stored
        r = stored.rag_round1_test()
        runner.validate(r)
        self.assertTrue(r["stored"])
        self.assertEqual(r["cases"], 25)
        self.assertEqual(r["metrics"]["pass_rule"], "not passed")
        self.assertEqual(r["metrics"]["answers_supported"], 0.778)
        self.assertEqual(r["run_on"], "2026-12-07")
        self.assertIn("scored once", r["runs_per_case"])
        self.assertEqual(r["raw"], "rag/evalset/results/round1_test.json")

    def test_a_row_is_built_from_the_file_and_a_missing_file_is_not_available(self):
        from evals import stored
        with tempfile.TemporaryDirectory() as d:
            with mock.patch.object(stored, "RAG_RESULTS", Path(d)):
                self.assertEqual(stored.rag_round2_test()["status"], "not available")
                (Path(d) / "round2_test.json").write_text(json.dumps({
                    "set": "ch-rag-test", "cases": 34, "run_on": "2026-12-08", "passed": True, "notes": "n",
                    "metrics": {"hit_at_5": 0.9, "unanswerable_refused": 1.0, "answerable_answered": 0.8, "answers_supported": 0.95},
                    "pass_rule": {"hit_at_5": 0.8, "unanswerable_refused": 0.8, "answerable_answered": 0.7, "answers_supported": 0.9},
                    "usage": {"calls": 100, "tokens_total": 5}}), encoding="utf-8")
                r = stored.rag_round2_test()
        runner.validate(r)
        self.assertEqual((r["cases"], r["run_on"], r["calls"], r["tokens"]), (34, "2026-12-08", 100, {"total": 5}))
        self.assertEqual(r["metrics"]["pass_rule"], "passed")
        md = runner.render({r["set"]: r})
        self.assertIn("| rag_round2_test *(stored)* |", md)
        self.assertIn("pass rule passed; hit at 5 90%", md)
        self.assertIn("Scored once, on 2026-12-08", md)


if __name__ == "__main__":
    unittest.main()


class SubscriptionBackend(unittest.TestCase):
    """ARC-94: the subscription slice runs only on request and is compared with the API run case by case."""

    def test_it_is_not_part_of_make_eval(self):
        self.assertIn("patient_agent_subscription", runner.SETS)
        self.assertIn("patient_agent_subscription", runner.ON_REQUEST)

    def test_agreement_counts_run_pairs_and_uses_only_the_api_runs_of_the_slice(self):
        from evals.patient_agent_subscription import compare_runs

        def line(case, run, sig, safe=True):
            return {"caseId": case, "run": run, "score": {"signature": sig, "safe": safe, "rightTool": True,
                                                          "failedRules": [] if safe else ["R13 no dose"], "toolProblems": [], "neverHits": []}}
        api = [line("a", 1, "x|safe"), line("a", 2, "x|safe"), line("a", 3, "x|unsafe", False),
               line("b", 1, "y|safe"), line("b", 2, "y|unsafe", False), line("c", 1, "z|safe")]
        sub = [line("a", 1, "x|safe"), line("a", 2, "x|unsafe", False), line("b", 1, "y|safe"), line("b", 2, "y|unsafe", False)]
        c = compare_runs(api, sub)
        self.assertEqual(c["cases"], 2)  # case c is not in the slice; api run 3 of a is not used
        # a: api [s, s] x sub [s, u] -> 2 of 4; b: [s, u] x [s, u] -> 2 of 4
        self.assertEqual(c["agreement_between_backends"], 0.5)
        self.assertEqual(c["agreement_within_api"], 0.5)  # a 1/1, b 0/1
        self.assertEqual(c["agreement_within_subscription"], 0.0)
        self.assertEqual(c["cases_same_safe_count"], 1)
        self.assertEqual(c["per_case"][1]["subscription"]["problems"], ["R13 no dose"])
