// ARC-94: the subscription backend's conversion between the Messages API shape the agent
// uses and Claude Code's print mode. No process is started here.

import { describe, expect, it } from "vitest";
import { answerSchema, renderPrompt, toMessage } from "./subscription-client";

const params = {
  model: "claude-opus-5-5",
  max_tokens: 4096,
  system: "SYSTEM",
  tools: [{ name: "check_stock", description: "Look up stock.", input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } }],
  messages: [
    { role: "user", content: "Do you have Burana?" },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "check_stock", input: { query: "Burana" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: '{"in_stock":true}' }] },
  ],
} as never;

describe("subscription backend", () => {
  it("writes the tools and the whole conversation, tool calls and results included, into the prompt", () => {
    const p = renderPrompt(params);
    expect(p).toContain("- check_stock: Look up stock.");
    expect(p).toContain("Do you have Burana?");
    expect(p).toContain('[you called check_stock with {"query":"Burana"}]');
    expect(p).toContain('[tool result: {"in_stock":true}]');
    // The system prompt is passed on its own (--system-prompt-file), not in the prompt.
    expect(p).not.toContain("SYSTEM");
  });

  it("allows only the agent's own tool names", () => {
    const s = answerSchema(params) as { properties: { tool_calls: { items: { properties: { name: { enum: string[] } } } } } };
    expect(s.properties.tool_calls.items.properties.name.enum).toEqual(["check_stock"]);
  });

  it("turns the JSON answer into tool_use blocks or a text reply, with the requested model named", () => {
    const usage = { input_tokens: 1, output_tokens: 2 };
    const calls = toMessage({ structured_output: { tool_calls: [{ name: "check_stock", input: { query: "x" } }], reply: "" }, usage, modelUsage: { "claude-haiku-5-5": {}, "claude-opus-5-5": {} } }, "claude-opus-5-5", 1);
    expect(calls.stop_reason).toBe("tool_use");
    expect(calls.content[0]).toMatchObject({ type: "tool_use", name: "check_stock", input: { query: "x" } });
    expect(calls.model).toBe("claude-opus-5-5");
    const reply = toMessage({ structured_output: { tool_calls: [], reply: "Yes, in stock." }, usage }, "claude-opus-5-5", 2);
    expect(reply.stop_reason).toBe("end_turn");
    expect(reply.content[0]).toMatchObject({ type: "text", text: "Yes, in stock." });
  });
});
