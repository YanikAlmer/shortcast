"""Offline checks for the Claude reader: python -m unittest experiments.tslm.test_claude_text

No call reaches Claude: run() gets a fake caller.
"""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from experiments.tslm.readers import claude_text as ct

OK = {"type": "result", "subtype": "success", "is_error": False, "duration_ms": 1220, "result": '{"answer":"(b)"}',
      "structured_output": {"answer": "(b)"}, "api_error_status": None,
      "usage": {"input_tokens": 2, "cache_creation_input_tokens": 1531, "cache_read_input_tokens": 0,
                "output_tokens": 151, "service_tier": "standard"}}


def case(i, values=(1, 2, 3)):
    return {"id": i, "w16": list(values), "w64": list(values) * 4}


class FakeCaller:
    def __init__(self, fail_on=None, error=None):
        self.calls, self.fail_on, self.error = [], fail_on, error

    def __call__(self, prompt, model, schema, cwd):
        self.calls.append(prompt)
        if self.fail_on and self.fail_on in prompt:
            raise self.error
        return {"answer": "(b)" if schema else "A caption.", "raw": "x", "seconds": 1.0,
                "tokens": {"input_tokens": 10, "output_tokens": 5}}


class CommandTest(unittest.TestCase):
    def test_flags(self):
        cmd = ct.command("Q", "claude-haiku-5-5", ct.SCHEMA)
        for flag in ("-p", "--output-format", "--json-schema", "--system-prompt", "--tools", "--strict-mcp-config",
                     "--no-session-persistence", "--setting-sources"):
            self.assertIn(flag, cmd)
        self.assertEqual(cmd[cmd.index("--tools") + 1], "")
        self.assertEqual(cmd[cmd.index("--setting-sources") + 1], "")
        self.assertEqual(cmd[cmd.index("--output-format") + 1], "json")
        self.assertEqual(json.loads(cmd[cmd.index("--json-schema") + 1])["properties"]["answer"]["enum"], ["(a)", "(b)", "(c)"])
        self.assertNotIn("--json-schema", ct.command("Q", "m", None))

    def test_api_key_removed(self):
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-test", "ANTHROPIC_AUTH_TOKEN": "t", "KEEP": "1"}):
            env = ct.clean_env()
        self.assertNotIn("ANTHROPIC_API_KEY", env)
        self.assertNotIn("ANTHROPIC_AUTH_TOKEN", env)
        self.assertEqual(env["KEEP"], "1")

    def test_call_passes_clean_env_and_closed_stdin(self):
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-test"}), \
             mock.patch.object(ct.subprocess, "run") as run:
            run.return_value = mock.Mock(returncode=0, stdout=json.dumps(OK), stderr="")
            ct.call("Q", "m", ct.SCHEMA, cwd=".")
        kw = run.call_args.kwargs
        self.assertNotIn("ANTHROPIC_API_KEY", kw["env"])
        self.assertIs(kw["stdin"], ct.subprocess.DEVNULL)

    def test_prompt_is_the_tsqa_question(self):
        p = ct.direction_prompt([5, 8, 13])
        self.assertTrue(p.endswith("Only answer (a), (b), or (c)."))
        self.assertIn("5, 8, 13", p)
        self.assertTrue(ct.caption_prompt([1]).endswith(ct.CAPTION_CLOSING))


class ParseTest(unittest.TestCase):
    def test_success(self):
        r = ct.parse_result(json.dumps(OK))
        self.assertEqual((r["answer"], r["seconds"]), ("(b)", 1.22))
        self.assertEqual(r["tokens"], {"input_tokens": 2, "cache_creation_input_tokens": 1531,
                                       "cache_read_input_tokens": 0, "output_tokens": 151})

    def test_rate_limit(self):
        err = dict(OK, is_error=True, subtype="error_during_execution", api_error_status=429, result="Rate limited")
        with self.assertRaises(ct.RateLimited):
            ct.parse_result(json.dumps(err))
        with self.assertRaises(ct.RateLimited):
            ct.parse_result(json.dumps(dict(OK, is_error=True, result="Claude usage limit reached")))
        with self.assertRaises(RuntimeError):
            ct.parse_result(json.dumps(dict(OK, is_error=True, result="something else")))


class RunTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        rows = [case(f"c{i}", (i, i + 1, i + 2)) for i in range(60)]
        (self.dir / "cases.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
        (self.dir / "caption_cases.jsonl").write_text(json.dumps(case("k1")) + "\n", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def rows(self, name):
        return [json.loads(l) for l in (self.dir / name).read_text(encoding="utf-8").splitlines()]

    def test_limit_then_resume_never_repeats_a_call(self):
        fake = FakeCaller()
        s = ct.run("m", limit=20, data=self.dir, caller=fake)
        self.assertEqual((s["written"], len(fake.calls)), (20, 20))
        fake2 = FakeCaller()
        s = ct.run("m", data=self.dir, caller=fake2)
        self.assertEqual((s["written"], len(fake2.calls)), (40, 40))
        ids = [r["id"] for r in self.rows("pred_m-w16.jsonl")]
        self.assertEqual(sorted(ids), sorted(f"c{i}" for i in range(60)))
        fake3 = FakeCaller()
        ct.run("m", data=self.dir, caller=fake3)
        self.assertEqual(fake3.calls, [])

    def test_rate_limit_stops_and_is_not_retried(self):
        fake = FakeCaller(fail_on="30, 31, 32", error=ct.RateLimited("429"))
        s = ct.run("m", parallel=1, data=self.dir, caller=fake)
        self.assertIn("c30", s["stopped"])
        self.assertEqual(s["written"], 30)                      # c0..c29, then stop
        self.assertEqual(sum("30, 31, 32" in p for p in fake.calls), 1)

    def test_parallel_is_capped(self):
        seen = []
        with mock.patch.object(ct, "ThreadPoolExecutor", wraps=ct.ThreadPoolExecutor) as pool:
            ct.run("m", limit=1, parallel=50, data=self.dir, caller=FakeCaller())
            seen.append(pool.call_args.kwargs["max_workers"])
        self.assertEqual(seen, [5])

    def test_consistency_runs(self):
        ct.run("m", mode="consistency", data=self.dir, caller=FakeCaller())
        rows = self.rows("pred_m-w16__consistency.jsonl")
        self.assertEqual(len(rows), ct.CONSISTENCY_CASES * ct.RUNS)
        self.assertEqual({r["run"] for r in rows}, set(range(ct.RUNS)))
        fake = FakeCaller()
        ct.run("m", mode="consistency", data=self.dir, caller=fake)
        self.assertEqual(fake.calls, [])

    def test_caption(self):
        ct.run("m", mode="caption", data=self.dir, caller=FakeCaller())
        self.assertEqual(self.rows("pred_m-w16__caption.jsonl")[0]["answer"], "A caption.")


if __name__ == "__main__":
    unittest.main()
