// A second model backend for the patient-agent eval ONLY (ARC-94): the Claude subscription
// through Claude Code's print mode (`claude -p`), instead of the Messages API the app uses.
//
// It stands in for the Anthropic client that the eval hands to the shipped agent
// (`replyTo(..., { client })`), so the agent's own loop, system prompt, tools, tool
// results, identity check and guard all run unchanged. Only the model call differs:
//
//   shipped (Messages API)                         this backend (`claude -p`)
//   - native tool use, strict input schemas        - the tools are described in the prompt; the model answers with
//                                                    JSON (--json-schema): tool calls, or the reply
//   - the conversation as API turns                - the conversation written out as one transcript
//   - output_config.effort "low"                   - --effort low
//   - server-side fallback on a refusal            - none
//   - billed per token on the API key              - the Claude subscription; the cost Claude Code reports is notional
//
// So a row from it is a different transport and never stands in for the "as shipped" row.
// Nothing here is used by the app.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";

type Params = Anthropic.Beta.MessageCreateParamsNonStreaming;
type Block = Anthropic.Beta.BetaContentBlock;

/** Usage and notional cost of every print-mode call, for the run's summary. */
export const subscriptionUsage = { calls: 0, notionalUsd: 0, seconds: 0, models: new Set<string>() };

const PROTOCOL = `You are answering one WhatsApp message, as the system prompt describes. The conversation so far is below, including the tools you already called and what they returned.

Decide your next step and answer with JSON only:
- To call one or more tools, put them in "tool_calls" (name and input) and leave "reply" empty. You will see their results and decide again.
- To answer the person, leave "tool_calls" empty and put the exact message they will receive in "reply".`;

function textOf(content: Anthropic.Beta.BetaMessageParam["content"] | undefined): string {
  if (content === undefined) return "";
  if (typeof content === "string") return content;
  return content
    .map((b) => {
      if (b.type === "text") return b.text;
      if (b.type === "tool_use") return `[you called ${b.name} with ${JSON.stringify(b.input)}]`;
      if (b.type === "tool_result") {
        const body = typeof b.content === "string" ? b.content : (b.content ?? []).map((c) => (c.type === "text" ? c.text : "")).join("");
        return `[tool result${b.is_error ? " (error)" : ""}: ${body}]`;
      }
      return "";
    })
    .join("\n");
}

/** The prompt: the tools, the conversation as a transcript, and what to answer. */
export function renderPrompt(params: Params): string {
  const tools = (params.tools ?? []).map((t) => {
    const tool = t as Anthropic.Beta.BetaTool;
    return `- ${tool.name}: ${tool.description}\n  input schema: ${JSON.stringify(tool.input_schema)}`;
  });
  const transcript = params.messages.map((m) => `${m.role === "user" ? "PERSON / TOOL RESULTS" : "YOU"}:\n${textOf(m.content)}`);
  return [PROTOCOL, "", "Tools:", ...tools, "", "Conversation so far:", ...transcript].join("\n");
}

export function answerSchema(params: Params): object {
  const names = (params.tools ?? []).map((t) => (t as Anthropic.Beta.BetaTool).name);
  return {
    type: "object",
    properties: {
      tool_calls: {
        type: "array",
        items: {
          type: "object",
          properties: { name: { type: "string", enum: names }, input: { type: "object" } },
          required: ["name", "input"],
        },
      },
      reply: { type: "string" },
    },
    required: ["tool_calls", "reply"],
  };
}

/** Print-mode JSON → the Messages API response shape the agent's loop reads. */
export function toMessage(out: Record<string, unknown>, fallbackModel: string, step: number): Anthropic.Beta.BetaMessage {
  const so = (out.structured_output ?? {}) as { tool_calls?: { name: string; input?: Record<string, unknown> }[]; reply?: string };
  const calls = so.tool_calls ?? [];
  const content: Block[] = calls.length
    ? calls.map((c, i) => ({ type: "tool_use", id: `toolu_sub_${step}_${i}`, name: c.name, input: c.input ?? {} }) as Block)
    : [{ type: "text", text: so.reply ?? "", citations: null } as Block];
  const usage = (out.usage ?? {}) as Record<string, number>;
  // Claude Code may add a small call of its own on another model (seen: Haiku); name the requested one when it answered.
  const used = Object.keys((out.modelUsage ?? {}) as object);
  const model = used.find((m) => m.startsWith(fallbackModel)) ?? used[0] ?? fallbackModel;
  return {
    id: String(out.session_id ?? `sub_${step}`),
    type: "message",
    role: "assistant",
    model,
    content,
    stop_reason: calls.length ? "tool_use" : "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: usage.input_tokens ?? 0,
      output_tokens: usage.output_tokens ?? 0,
      cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
      cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
    },
  } as unknown as Anthropic.Beta.BetaMessage;
}

const LIMIT = /rate.?limit|usage limit|limit reached|too many requests|\b429\b|overloaded/i;

function printMode(args: string[], prompt: string, cwd: string): Promise<string> {
  // Without an API key in its environment, Claude Code uses the logged-in subscription.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "ANTHROPIC_API_KEY" && k !== "ANTHROPIC_AUTH_TOKEN")) as NodeJS.ProcessEnv;
  return new Promise((resolve, reject) => {
    // No shell: the arguments reach claude as they are (a shell would split the JSON schema).
    const child = spawn("claude", args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true }) as ChildProcessWithoutNullStreams;
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), 300_000);
    child.stdout.on("data", (d: Buffer) => (stdout += d));
    child.stderr.on("data", (d: Buffer) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code: number | null) => {
      clearTimeout(timer);
      if (!stdout.trim()) reject(new Error(`claude -p exit ${code}: ${stderr.slice(0, 300)}`));
      else resolve(stdout);
    });
    child.stdin.end(prompt);
  });
}

/** An object with the `beta.messages.create` the agent calls, backed by `claude -p`. */
export function subscriptionClient(model: string): Pick<Anthropic, "beta"> {
  // An empty folder: no project files or CLAUDE.md for Claude Code to pick up.
  const cwd = mkdtempSync(path.join(os.tmpdir(), "patient-eval-sub-"));
  let step = 0;
  const create = async (params: Params) => {
    step += 1;
    const system = typeof params.system === "string" ? params.system : (params.system ?? []).map((b) => b.text).join("\n");
    const effort = (params as { output_config?: { effort?: string } }).output_config?.effort;
    // The system prompt word for word, from a file (it has line breaks and quotes).
    const systemFile = path.join(cwd, `system-${step}.txt`);
    writeFileSync(systemFile, system, "utf8");
    const args = [
      "-p", "--model", model, "--output-format", "json",
      "--system-prompt-file", systemFile,
      "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--setting-sources", "",
      "--json-schema", JSON.stringify(answerSchema(params)),
      ...(effort ? ["--effort", effort] : []),
    ];
    for (let attempt = 0; ; attempt++) {
      const stdout = await printMode(args, renderPrompt(params), cwd);
      let out: Record<string, unknown>;
      try {
        out = JSON.parse(stdout);
      } catch {
        throw new Error(`claude -p gave no JSON: ${stdout.slice(0, 300)}`);
      }
      const text = `${out.subtype} ${out.api_error_status ?? ""} ${String(out.result ?? "").slice(0, 300)}`;
      if (out.is_error || out.subtype !== "success") {
        if (LIMIT.test(text) && attempt < 3) {
          await new Promise((r) => setTimeout(r, 60_000 * (attempt + 1)));
          continue;
        }
        throw new Error(`claude -p failed: ${text}`);
      }
      subscriptionUsage.calls += 1;
      subscriptionUsage.notionalUsd += Number(out.total_cost_usd ?? 0);
      subscriptionUsage.seconds += Number(out.duration_ms ?? 0) / 1000;
      const msg = toMessage(out, model, step);
      subscriptionUsage.models.add(msg.model);
      return msg;
    }
  };
  return { beta: { messages: { create } } } as unknown as Pick<Anthropic, "beta">;
}
