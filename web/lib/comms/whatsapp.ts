// One incoming WhatsApp message → one reply. Either the patient is answering a
// Heads-up, or someone is writing to the pharmacy first.

import { logError } from "@/lib/log-error";
import type { Db } from "@/lib/supabase/admin";
import { PHARMACY_COLUMNS, type Pharmacy } from "@/lib/supabase/pharmacy";
import { config, normalizePhone, peerHash } from "./config";
import { passed, REPLY_LIMIT, splitReply, type Check } from "./guard";
import { bareKey, isStop, letteredKey, MAX_LISTED, textOnly, timeZoneOf, whichHeadsUp } from "./inbound";
import { forgetNumber } from "./opt-out";
import type { Providers } from "./providers";
import { addFacts, emptyFacts, guardReply, hasFacts, keptFacts } from "./reply-guard";
import { aiIntro, handoff, identityQuestion, opener, optionByKey, saysAI, stoppedMessage, type Script } from "./scripts";
import { frontDeskPrompt, headsUpPrompt, replyTo, type AgentReply } from "./text-agent";
import { CONVERSATION_COLUMNS, logEvent, recordChoice, stockOfOutcome, type Conversation, type Turn } from "./tools";
import { processOnce, type Progress } from "./webhook-event";

export type InboundMessage = { sid: string; from: string; to: string; body: string };

type Agent = typeof replyTo;
type Row = Conversation & { started_at: string };

const OPEN_FOR_MS = 24 * 60 * 60 * 1000;
/** How long a Heads-up can still be answered with "1" or "2" after its conversation closed. */
const LATE_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const ROW_COLUMNS = `${CONVERSATION_COLUMNS}, started_at`;

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

async function findOpen(db: Db, pharmacy: Pharmacy, hash: string): Promise<Row | null> {
  const { data, error } = await db
    .from("conversation")
    .select(ROW_COLUMNS)
    .eq("pharmacy_id", pharmacy.id)
    .eq("channel", "whatsapp")
    .eq("peer_hash", hash)
    .eq("status", "open")
    .gte("started_at", new Date(Date.now() - OPEN_FOR_MS).toISOString())
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  fail("conversation lookup", error);
  return (data as unknown as Row | null) ?? null;
}

async function createInbound(db: Db, pharmacy: Pharmacy, hash: string): Promise<Row> {
  const created = await db
    .from("conversation")
    .insert({ pharmacy_id: pharmacy.id, channel: "whatsapp", direction: "inbound", peer_hash: hash, turns: [] })
    .select(ROW_COLUMNS)
    .single();
  fail("conversation insert", created.error);
  return created.data as unknown as Row;
}

/** A Heads-up a "1" or "2" may answer, with the conversation it went out in. */
type Waiting = { conv: Row; script: Script };

/** This number's Heads-ups at this pharmacy, sent on WhatsApp since `since` and not answered yet, oldest first. */
async function unanswered(db: Db, pharmacyId: string, hash: string, since: number): Promise<Waiting[]> {
  const { data, error } = await db
    .from("conversation")
    .select(`${ROW_COLUMNS}, heads_up!inner(script, status)`)
    .eq("pharmacy_id", pharmacyId)
    .eq("channel", "whatsapp")
    .eq("peer_hash", hash)
    .not("heads_up_id", "is", null)
    .gte("started_at", new Date(since).toISOString())
    .eq("heads_up.status", "placed")
    .order("started_at", { ascending: true });
  fail("Heads-up lookup", error);
  const one = <T,>(v: T | T[]): T => (Array.isArray(v) ? v[0] : v);
  const seen = new Set<number>();
  const out: Waiting[] = [];
  for (const row of (data ?? []) as unknown as (Row & { heads_up: { script: Script } | { script: Script }[] })[]) {
    if (seen.has(row.heads_up_id!)) continue;
    seen.add(row.heads_up_id!);
    const { heads_up, ...conv } = row;
    out.push({ conv: conv as Row, script: one(heads_up).script });
  }
  return out;
}

/**
 * Which Heads-ups a bare "1" or "2" may answer, oldest first. In an open Heads-up conversation: that one,
 * plus any other unanswered Heads-up whose conversation is open too (two messages on one day). Outside one:
 * every unanswered Heads-up of the last 7 days, so an answer the next evening still lands (ARC-131).
 */
async function answerable(db: Db, pharmacy: Pharmacy, hash: string, conv: Row | null, script: Script | undefined): Promise<Waiting[]> {
  if (conv?.heads_up_id && script) {
    const others = (await unanswered(db, pharmacy.id, hash, Date.now() - OPEN_FOR_MS)).filter(
      (w) => w.conv.status === "open" && w.conv.heads_up_id !== conv.heads_up_id,
    );
    return [{ conv, script }, ...others].sort((a, b) => a.conv.started_at.localeCompare(b.conv.started_at)).slice(-MAX_LISTED);
  }
  return (await unanswered(db, pharmacy.id, hash, Date.now() - LATE_FOR_MS)).slice(-MAX_LISTED);
}

/** Returns what was sent back, or null when the message was a repeat or not for any pharmacy. */
export async function handleWhatsAppMessage(
  db: Db,
  providers: Providers,
  message: InboundMessage,
  agent: Agent = replyTo,
): Promise<string | null> {
  // Twilio can deliver a message twice, and a failed one is processed again (webhook-event.ts).
  // The sid is all we keep of it there: no text, no number.
  const run = await processOnce(db, { provider: "twilio", eventId: message.sid, eventType: "whatsapp.inbound" }, (progress) =>
    answer(db, providers, message, agent, progress),
  );
  return run.skipped ? null : run.value;
}

async function answer(db: Db, providers: Providers, message: InboundMessage, agent: Agent, progress: Progress): Promise<string | null> {
  // An earlier delivery of this message already replied and then failed: the patient gets no second reply.
  // What it left unrecorded (this exchange in the conversation's memory) stays unrecorded.
  if (progress.done.replied) return null;

  const from = normalizePhone(message.from);
  const { data: pharmacyRow, error } = await db
    .from("pharmacy")
    .select(PHARMACY_COLUMNS)
    .eq("whatsapp_line", normalizePhone(message.to))
    .maybeSingle();
  fail("pharmacy lookup", error);
  if (!pharmacyRow) {
    console.error(`WhatsApp message to a line no pharmacy owns (${message.sid})`);
    return null;
  }
  const pharmacy = pharmacyRow as Pharmacy;
  const hash = peerHash(from);
  const found = await findOpen(db, pharmacy, hash);
  // An empty turn, stored by an earlier version for a photo, would make every later model call fail.
  const history: Turn[] = (found?.turns ?? []).filter((t) => t.text.trim());
  const text = message.body.trim();
  // The pharmacy's language setting, not the patient's words, picks the language (COMMS_LANG).
  const lang = config.patientLang;
  const country = config.pharmacyCountry;
  const HANDOFF = handoff(lang);
  const send = async (bodies: string[]) => {
    // In order: the second message goes out only after the first was accepted.
    // Marked after the first message, so a retry never sends it twice.
    for (const body of bodies) {
      await providers.sendWhatsApp({ from: pharmacy.whatsapp_line!, to: from, body });
      if (!progress.done.replied) await progress.mark("replied");
    }
  };

  // A photo, a voice note or a sticker has no text. A fixed sentence, no model, and nothing stored.
  if (!text) {
    const unintroduced = !found || (found.direction === "inbound" && !history.some((t) => t.role === "assistant"));
    const reply = unintroduced ? `${aiIntro(pharmacy.name, lang)} ${textOnly(lang)}` : textOnly(lang);
    await send([reply]);
    return reply;
  }

  let conv = found;
  let script: Script | undefined;
  if (conv?.heads_up_id) {
    const headsUp = await db.from("heads_up").select("script").eq("id", conv.heads_up_id).maybeSingle();
    fail("heads_up lookup", headsUp.error);
    script = headsUp.data?.script as Script | undefined;
  }

  let reply: string;
  /** What is sent: one message, or a long reply as two (ARC-71). */
  let messages: string[] | null = null;
  let checks: Check[] = [];
  let closed = false;
  let facts = keptFacts(history);

  // In a conversation without a Heads-up, a bare key after the agent's own question ("How many packs do you
  // need?") answers that question: it goes to the agent, not to an older Heads-up (ARC-139). A lettered key
  // names its Heads-up and still records.
  const lastSaid = [...history].reverse().find((t) => t.role === "assistant")?.text.trim() ?? "";
  const key = !conv?.heads_up_id && lastSaid.endsWith("?") ? null : bareKey(text);
  const lettered = letteredKey(text);
  const pool = key || lettered ? await answerable(db, pharmacy, hash, conv, script) : [];
  const target = key ? (pool.length === 1 ? pool[0] : null) : lettered && pool.length > 1 ? (pool[lettered.letter] ?? null) : null;
  const chosen = target ? optionByKey(target.script, key ?? lettered!.key, lang) : undefined;

  if (isStop(text)) {
    // The patient withdraws the opt-in: the number is deleted, here and now, and with it every trace of it here.
    conv ??= await createInbound(db, pharmacy, hash);
    fail("opt-out", (await db.from("patient_optin").delete().eq("pharmacy_id", pharmacy.id).eq("phone", from)).error);
    await forgetNumber(db, pharmacy.id, from, hash);
    conv.outcome = { kind: "opt_out" };
    fail("conversation update", (await db.from("conversation").update({ outcome: conv.outcome }).eq("id", conv.id)).error);
    await logEvent(db, pharmacy.id, "A patient opted out of Heads-up messages", { conversation: conv.id });
    reply = stoppedMessage(pharmacy.name, lang);
    closed = true;
  } else if (target && chosen) {
    // "1" or "2": the scripted choice, recorded without a model in the loop. Its Heads-up may be an older one,
    // whose conversation has closed; this exchange is then kept in the conversation open now.
    const out = await recordChoice(db, target.conv, chosen.action, lang);
    reply = String(out.result.say ?? HANDOFF);
    conv ??= await createInbound(db, pharmacy, hash);
  } else if ((key || lettered) && pool.length > 1) {
    // More than one Heads-up could be meant. The question names no medicine: they are told apart by when they went out.
    reply = whichHeadsUp(pool.map((w) => new Date(w.conv.started_at)), lang, timeZoneOf(country));
    conv ??= await createInbound(db, pharmacy, hash);
  } else {
    conv ??= await createInbound(db, pharmacy, hash);
    let answer: AgentReply;
    // A choice the agent records waits until R13 has let its reply go (tools.ts whenSent).
    conv.pending = [];
    try {
      answer = await agent(db, conv, {
        system: script
          ? headsUpPrompt(pharmacy, script, opener(script, "whatsapp", pharmacy.name, lang), { lang, country })
          : frontDeskPrompt(pharmacy, { lang, country }),
        history,
        userText: text,
        peerPhone: from,
        lang,
      });
    } catch (agentError) {
      logError("WhatsApp agent failed", agentError);
      answer = { text: HANDOFF, facts: emptyFacts() };
    }
    const pending = conv.pending;
    delete conv.pending;
    reply = answer.text;
    facts = addFacts(facts, answer.facts);
    // The hand-off line and the identity question are fixed sentences of ours, not the model's: no R13 check.
    if (reply !== HANDOFF && reply !== identityQuestion(lang)) {
      checks = await guardReply(db, reply, {
        userTexts: [...history.filter((t) => t.role === "user").map((t) => t.text), text],
        facts,
        earlier: stockOfOutcome(conv.outcome),
        lang,
      });
      // Too long and nothing else wrong: two messages of whole sentences, each within the limit,
      // instead of the hand-off line. Never cut inside a sentence, so never inside a name, a dose or a date.
      const failed = checks.filter((c) => !c.ok);
      if (failed.length > 0 && failed.every((c) => c.rule === "R13 short reply")) {
        const limit = REPLY_LIMIT[lang] ?? REPLY_LIMIT.en;
        const intro = conv.direction === "inbound" && !history.some((t) => t.role === "assistant") && !saysAI(reply) ? aiIntro(pharmacy.name, lang).length + 1 : 0;
        const parts = splitReply(reply, limit, intro);
        if (parts && parts.length === 2) {
          messages = parts;
          checks = checks.map((c) =>
            c.rule === "R13 short reply" ? { ...c, ok: true, note: `${reply.length} characters, sent as 2 messages of ${parts.map((p) => p.length).join(" and ")}` } : c,
          );
        }
      }
      if (passed(checks)) {
        for (const write of pending) await write();
      } else {
        await logEvent(db, pharmacy.id, "R13 held back an agent reply; the patient was offered the pharmacist", {
          conversation: conv.id,
          failed: checks.filter((c) => !c.ok).map((c) => c.rule),
          ...(pending.length ? { not_recorded: pending.length } : {}),
        });
        reply = HANDOFF;
      }
    }
    // Someone who writes to the pharmacy first has not been told yet that this is an AI.
    if (conv.direction === "inbound" && !history.some((t) => t.role === "assistant") && !saysAI(reply)) {
      reply = `${aiIntro(pharmacy.name, lang)} ${reply}`;
      if (messages) messages[0] = `${aiIntro(pharmacy.name, lang)} ${messages[0]}`;
    }
  }

  await send(messages ?? [reply]);

  // Only the newest assistant turn keeps the facts: each holds everything returned so far.
  const turns: Turn[] = [
    ...history.map((t) => ({ role: t.role, text: t.text })),
    { role: "user", text },
    { role: "assistant", text: reply, ...(hasFacts(facts) ? { facts } : {}) },
  ];
  const earlierFailures = (conv.rule_checks ?? []).filter((c) => !c.ok);
  const update = db
    .from("conversation")
    .update({
      turns: closed ? null : turns.slice(-20),
      rule_checks: [...earlierFailures, ...checks],
      ...(closed ? { status: "closed", closed_at: new Date().toISOString(), outcome: conv.outcome } : {}),
    })
    .eq("id", conv.id);
  // A STOP that arrived meanwhile closed and cleared it: then this exchange is not written back into it.
  fail("conversation update", (await (closed ? update : update.eq("status", "open"))).error);
  return reply;
}
