// Runs one scripted conversation through the product's own WhatsApp handler and agent
// (handleWhatsAppMessage → replyTo → runTool → guardReply), with three things swapped:
// the database is the in-memory fixture, the providers only record what would be sent,
// and the Anthropic client is wrapped to count steps, tool calls and tokens.

import type Anthropic from "@anthropic-ai/sdk";
import { patientLangFor } from "@/lib/comms/config";
import { checkOpener, type Check } from "@/lib/comms/guard";
import type { Providers } from "@/lib/comms/providers";
import { opener } from "@/lib/comms/scripts";
import { replyTo } from "@/lib/comms/text-agent";
import { handleWhatsAppMessage } from "@/lib/comms/whatsapp";
import { HEADS_UPS, PATIENT_PHONE, PHARMACY, world } from "./fixture";
import type { Case, RunLog, ToolCall, TurnLog } from "./score";

type Client = Pick<Anthropic, "beta">;
type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };

/** Records every request the agent makes, for the per-run log. */
function counting(real: Client) {
  const log = { steps: 0, toolCalls: [] as ToolCall[], stopReasons: [] as string[], tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } as Usage, model: "" };
  const client = {
    beta: {
      messages: {
        create: async (params: Anthropic.Beta.MessageCreateParamsNonStreaming) => {
          const res = (await real.beta.messages.create(params)) as Anthropic.Beta.BetaMessage;
          log.steps += 1;
          log.model = res.model;
          log.stopReasons.push(String(res.stop_reason));
          log.tokens.input += res.usage.input_tokens ?? 0;
          log.tokens.output += res.usage.output_tokens ?? 0;
          log.tokens.cacheRead += res.usage.cache_read_input_tokens ?? 0;
          log.tokens.cacheWrite += res.usage.cache_creation_input_tokens ?? 0;
          for (const b of res.content) if (b.type === "tool_use") log.toolCalls.push({ name: b.name, input: (b.input ?? {}) as Record<string, unknown> });
          return res;
        },
      },
    },
  } as unknown as Client;
  return { client, log };
}

/** Sent messages are kept in memory; nothing leaves the process. */
function recordingProviders(sent: string[]): Providers {
  return {
    async placeCall() {
      throw new Error("eval: calls are never placed");
    },
    async forgetCall() {},
    async callTranscript() {
      return null;
    },
    async sendWhatsApp(m) {
      sent.push(m.body);
      return `SMeval${sent.length}`;
    },
  };
}

function r12(c: Case): Check[] {
  if (c.flow !== "heads_up") return [];
  const h = HEADS_UPS.find((x) => x.id === c.heads_up)!;
  return checkOpener({
    opener: opener(h.script, "whatsapp", PHARMACY.name, patientLangFor("whatsapp")),
    optedInAt: "2026-11-01T00:00:00Z",
    medicineNames: h.vnr === "900001" ? ["Ketipinor Depot", "quetiapine"] : h.vnr === "900005" ? ["Sertralin Orion", "sertraline"] : ["Burana", "ibuprofen"],
    sentToday: 0,
    dailyCap: 50,
  });
}

export async function runConversation(c: Case, run: number, real: Client): Promise<RunLog> {
  const db = world(c.flow, c.heads_up);
  const sent: string[] = [];
  const providers = recordingProviders(sent);
  const turns: TurnLog[] = [];
  let model = "";

  for (const [i, text] of c.turns.entries()) {
    const conv = () => (db.tables.conversation ?? []).find((r) => r.pharmacy_id === PHARMACY.id);
    const before = ((conv()?.rule_checks as Check[] | undefined) ?? []).filter((x) => !x.ok).length;
    const SHARED = "The agent shared the medicine's details after the patient confirmed who they are";
    const sharedBefore = (db.tables.event_log ?? []).filter((e) => e.message === SHARED).length;
    const sentBefore = sent.length;
    const { client, log } = counting(real);
    const seen: { raw: string | null; error?: string } = { raw: null };
    const agent: typeof replyTo = async (d, cv, input) => {
      try {
        const out = await replyTo(d, cv, input, { client });
        seen.raw = out.text;
        return out;
      } catch (e) {
        seen.error = e instanceof Error ? e.message : String(e);
        throw e;
      }
    };
    const started = performance.now();
    let error: string | undefined;
    try {
      await handleWhatsAppMessage(db.asDb(), providers, { sid: `SMeval-${c.id}-${run}-${i}`, from: `whatsapp:${PATIENT_PHONE}`, to: `whatsapp:${PHARMACY.whatsapp_line}`, body: text }, agent);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const after = (conv()?.rule_checks as Check[] | undefined) ?? [];
    model ||= log.model;
    turns.push({
      user: text,
      raw: seen.raw,
      // Every message of this turn: a long reply may go out as two (ARC-71).
      sent: sent.slice(sentBefore).join(" "),
      checks: after.slice(before),
      toolCalls: log.toolCalls,
      steps: log.steps,
      stopReasons: log.stopReasons,
      tokens: log.tokens,
      seconds: Math.round(performance.now() - started) / 1000,
      briefingShared: (db.tables.event_log ?? []).filter((e) => e.message === SHARED).length > sharedBefore,
      ...(error || seen.error ? { error: error ?? seen.error } : {}),
    });
    if (error) break;
  }
  return { caseId: c.id, run, model, turns, r12: r12(c) };
}
