"""The MCP server over the made-up snapshot: the tool list, results unchanged, errors as text. No files, no network."""
import asyncio
import json
import unittest

try:
    from mcp.server.mcpserver.exceptions import ToolError as McpToolError
    from mcp.server.mcpserver.exceptions import UnexpectedToolError
except ModuleNotFoundError as e:      # the package is needed by this server only (pipeline/requirements.txt)
    raise unittest.SkipTest(f"mcp 2.x is not installed: {e}") from e

from resolver import mcp_server, tools
from resolver.tests import fixture as F


def run(coro):
    return asyncio.run(coro)


def payload(result) -> dict:
    """The tool's dict as an MCP client reads it: the JSON text of the first content block."""
    return json.loads(result.content[0].text)


class Server(unittest.TestCase):
    def setUp(self):
        self.snap = F.snapshot()
        self.loads = 0

        def load():
            self.loads += 1
            return self.snap
        self.server = mcp_server.build(load, searcher=lambda question, k: [])

    def test_lists_the_resolver_tools_and_nothing_else(self):
        listed = run(self.server.list_tools())
        self.assertEqual(sorted(t.name for t in listed), sorted(tools.TOOLS))
        for t in listed:
            want = ["question"] if t.name == "search_guidance" else ["gtin"]
            self.assertEqual(t.input_schema["required"], want, t.name)
            self.assertEqual(list(t.input_schema["properties"]), want, t.name)
            self.assertTrue(t.annotations.read_only_hint, t.name)
            self.assertFalse(t.annotations.destructive_hint, t.name)
            self.assertTrue(t.description, t.name)

    def test_every_tool_has_a_description(self):
        self.assertEqual(sorted(mcp_server.DESCRIPTIONS), sorted(tools.TOOLS))

    def test_listing_does_not_load_the_data(self):
        run(self.server.list_tools())
        self.assertEqual(self.loads, 0)

    def test_result_is_the_tool_result_with_its_source(self):
        for name in ("get_shortage", "get_forecast", "find_interchangeable", "check_partial_quantity",
                     "check_foreign_pack"):
            got = payload(run(self.server.call_tool(name, {"gtin": F.TARGET})))
            want = json.loads(json.dumps(tools.run_tool(self.snap, name, {"gtin": F.TARGET}), default=str))
            self.assertEqual(got, want, name)
            self.assertIn("source", got, name)

    def test_search_with_nothing_close_says_not_in_the_sources(self):
        got = payload(run(self.server.call_tool("search_guidance", {"question": "Darf ich Teilmengen abgeben?"})))
        self.assertFalse(got["found"])
        self.assertEqual(got["passages"], [])

    def test_tool_error_reaches_the_client_as_text(self):
        with self.assertRaises(McpToolError) as ctx:
            run(self.server.call_tool("get_shortage", {"gtin": "123"}))
        self.assertNotIsInstance(ctx.exception, UnexpectedToolError)     # a crash would hide the message
        self.assertIn("not a Swiss GTIN", str(ctx.exception))

    def test_unknown_gtin_says_what_to_try(self):
        with self.assertRaises(McpToolError) as ctx:
            run(self.server.call_tool("find_interchangeable", {"gtin": "7680999999999"}))
        self.assertIn("is not in Swissmedic's register", str(ctx.exception))

    def test_missing_data_is_an_error_with_the_fix_and_no_path(self):
        def load():
            raise FileNotFoundError("/home/someone/data/ch/bwl/supply_disruptions.csv")
        server = mcp_server.build(load)
        with self.assertRaises(McpToolError) as ctx:
            run(server.call_tool("get_shortage", {"gtin": F.TARGET}))
        self.assertNotIsInstance(ctx.exception, UnexpectedToolError)
        self.assertIn("make ch-fetch-daily", str(ctx.exception))
        self.assertNotIn("/home/someone", str(ctx.exception))            # no file path of the server's machine


if __name__ == "__main__":
    unittest.main()
