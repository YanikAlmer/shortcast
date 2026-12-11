// Switzerland: from a plan the pharmacist approved to the opted-in patients of that pack (ARC-110).
//
// The Swiss twin of heads-up.ts and whatsapp.ts, on its own tables (migration 0025: ch_patient_optin,
// ch_heads_up, ch_conversation). It reuses the patient agent as it is: the fixed scripts and the identity
// question (scripts.ts), R12 and R13 (guard.ts), the model loop (text-agent.ts) and the demo delivery
// (demo.ts). What differs is where the facts come from: the approved plan (ch-briefing.ts), not a Finnish pack.
//
// DEMO ONLY. An opt-in is accepted for a fictional number and nothing else, every send goes through withDemo,
// and a contact to any other number is blocked. So nothing here reaches a phone. The patient's side of the
// conversation is typed on the plan page (handleChReply); the inbound WhatsApp webhook does not come here.
// No credit is charged, because nothing is sent.
//
// The patient language is German and the country Switzerland, whatever COMMS_LANG says: this path is Swiss.

import { logError } from "@/lib/log-error";
import { GTIN, readPlan } from "@/lib/resolver-plan";
import type { Db } from "@/lib/supabase/admin";
import { briefingResult, chBriefing, medicineNames, type ChBriefing, type NoBriefing } from "./ch-briefing";
import { config, normalizePhone } from "./config";
import { isDemoNumber, withDemo } from "./demo";
import { checkOpener, checkReply, passed, REPLY_LIMIT, splitReply, words, type Check } from "./guard";
import { isStop } from "./inbound";
import type { Providers } from "./providers";
import { addFacts, emptyFacts, hasFacts, keptFacts } from "./reply-guard";
import { handoff, identityConfirmed, identityQuestion, opener, optionByAction, optionByKey, stoppedMessage, type Action, type Script } from "./scripts";
import { headsUpPrompt, replyTo, type AgentReply } from "./text-agent";
import { logEvent, type Conversation, type Facts, type ToolName, type ToolOutput, type Turn } from "./tools";

export const CH_LANG = "de" as const;
export const CH_COUNTRY = "Switzerland";

const OPEN_FOR_MS = 24 * 60 * 60 * 1000;
const STOP = { test: isStop }; // inbound.ts: short messages with a stop word in en, fi, sv or de (ARC-131)
const HANDOFF = handoff(CH_LANG);

type DbError = { message: string; code?: string } | null;

function fail(what: string, error: DbError): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/** PostgREST's and Postgres's "no such table": migration 0025 is not applied yet. */
const missingTable = (error: DbError) => error?.code === "PGRST205" || error?.code === "42P01";

export const maskPhone = (phone: string | null | undefined) => (phone ? `${phone.slice(0, 4)} ••• ${phone.slice(-3)}` : "–");

// ───────────────────────── the approved plan ─────────────────────────

type ChPharmacyRow = { id: string; name: string; pharmacy_id: string | null };

/** The Swiss pharmacy the stock-up list shows this account: its own, otherwise the demo one (as lib/resolver-plan.ts). */
async function chPharmacyOf(db: Db, pharmacyId: string): Promise<ChPharmacyRow | null> {
  const own = await db.from("ch_pharmacy").select("id, name, pharmacy_id").eq("pharmacy_id", pharmacyId).limit(1).maybeSingle();
  fail("ch_pharmacy lookup", own.error);
  if (own.data) return own.data as ChPharmacyRow;
  const demo = await db.from("ch_pharmacy").select("id, name, pharmacy_id").eq("demo", true).order("created_at").limit(1).maybeSingle();
  fail("ch_pharmacy lookup", demo.error);
  return (demo.data as ChPharmacyRow | null) ?? null;
}

export type Sendable = {
  ok: true;
  chPharmacy: { id: string; name: string; own: boolean };
  runId: string;
  briefing: ChBriefing;
  /** The scripted first message, German, word for word. */
  opener: string;
  /** The fixed question the server sends before the medicine is named. */
  identity: string;
};
export type NotSendable = { ok: false; why: "no_plan" | "not_decided" | "rejected" | "other_pharmacy" | NoBriefing };

/**
 * What may be sent for this pack right now: the newest published plan, approved by THIS pharmacy, turned into
 * the opener and the briefing. The Swiss demo pharmacy's decision row is shared by every account, so another
 * account's approval does not count here. A rejected plan, or none, sends nothing.
 */
export async function sendable(db: Db, pharmacyId: string, gtin: string): Promise<Sendable | NotSendable> {
  const ph = await chPharmacyOf(db, pharmacyId);
  if (!ph) return { ok: false, why: "no_plan" };
  const plan = await db.from("ch_resolver_plan").select("run_id, status, plan").eq("ch_pharmacy_id", ph.id).eq("gtin", gtin)
    .order("run_id", { ascending: false }).limit(1).maybeSingle();
  fail("plan lookup", plan.error);
  const read = plan.data?.status === "ok" ? readPlan(plan.data.plan) : null;
  if (!plan.data || !read) return { ok: false, why: "no_plan" };
  const runId = String(plan.data.run_id);
  const decision = await db.from("ch_resolver_decision").select("decision, decided_by_pharmacy")
    .eq("run_id", runId).eq("ch_pharmacy_id", ph.id).eq("gtin", gtin).maybeSingle();
  fail("decision lookup", decision.error);
  if (!decision.data) return { ok: false, why: "not_decided" };
  if (decision.data.decision !== "approved") return { ok: false, why: "rejected" };
  if (decision.data.decided_by_pharmacy !== pharmacyId) return { ok: false, why: "other_pharmacy" };
  const briefing = chBriefing(read);
  if (typeof briefing === "string") return { ok: false, why: briefing };
  return {
    ok: true,
    chPharmacy: { id: ph.id, name: ph.name, own: ph.pharmacy_id === pharmacyId },
    runId,
    briefing,
    opener: opener(briefing.script, "whatsapp", ph.name, CH_LANG, briefing.openerBody),
    identity: identityQuestion(CH_LANG),
  };
}

// ───────────────────────── opt-ins ─────────────────────────

export type OptInResult = { ok: true } | { ok: false; error: "invalid" | "not_demo" | "unknown_pack" };

/**
 * Records an opt-in taken at the counter. Only a fictional number is accepted (demo.ts): a real one is
 * refused here, and the table's check refuses it again.
 */
export async function addChOptIn(db: Db, pharmacyId: string, input: { gtin: string; phone: string }): Promise<OptInResult> {
  const phone = normalizePhone(input.phone);
  if (!GTIN.test(input.gtin) || !/^\+\d{7,15}$/.test(phone)) return { ok: false, error: "invalid" };
  if (!isDemoNumber(phone)) return { ok: false, error: "not_demo" };
  const { error } = await db.from("ch_patient_optin")
    .upsert({ pharmacy_id: pharmacyId, gtin: input.gtin, phone, channel_pref: "whatsapp" }, { onConflict: "pharmacy_id,gtin,phone", ignoreDuplicates: true });
  if (error?.code === "23503") return { ok: false, error: "unknown_pack" };
  fail("saving the opt-in", error);
  return { ok: true };
}

/** The pharmacy removes an opt-in. The number is gone with the row; past contacts keep no copy of it. */
export async function removeChOptIn(db: Db, pharmacyId: string, id: number): Promise<void> {
  await closeChConversations(db, pharmacyId, [id]);
  fail("removing the opt-in", (await db.from("ch_patient_optin").delete().eq("pharmacy_id", pharmacyId).eq("id", id)).error);
}

/**
 * Closes the conversations of these opt-ins and clears what the patient typed (ARC-131). Runs before the opt-in
 * is deleted: after that, its contacts no longer point at it and the conversations could not be found.
 */
async function closeChConversations(db: Db, pharmacyId: string, optinIds: readonly number[]): Promise<void> {
  if (optinIds.length === 0) return;
  const contacts = await db.from("ch_heads_up").select("id").eq("pharmacy_id", pharmacyId).in("optin_id", optinIds);
  fail("contact lookup", contacts.error);
  const ids = (contacts.data ?? []).map((h) => h.id as number);
  if (ids.length === 0) return;
  const now = new Date().toISOString();
  fail("closing conversations", (await db.from("ch_conversation").update({ status: "closed", closed_at: now })
    .eq("pharmacy_id", pharmacyId).in("heads_up_id", ids).eq("status", "open")).error);
  fail("clearing conversations", (await db.from("ch_conversation").update({ turns: null })
    .eq("pharmacy_id", pharmacyId).in("heads_up_id", ids)).error);
}

// ───────────────────────── sending ─────────────────────────

export type ChContact = { optin_id: number; status: "placed" | "blocked" | "failed" | "duplicate"; checks: Check[] };
export type SendResult =
  | { ok: true; results: ChContact[] }
  | { ok: false; error: "invalid" | "not_confirmed" | "plan_changed" | NotSendable["why"] };

/**
 * The pharmacist's "send" on an approved plan: one Heads-up per opted-in patient of this pack, each checked
 * by R12 first. `runId` is the plan the pharmacist was looking at; if a newer plan has been published since,
 * nothing is sent. `confirmed` is the tick on the script's precondition. Safe to call twice: once per
 * patient, script and day.
 */
export async function sendChHeadsUp(
  db: Db,
  providers: Providers,
  pharmacyId: string,
  input: { gtin: string; runId: string; confirmed: boolean },
): Promise<SendResult> {
  if (!GTIN.test(input.gtin) || !/^\d{1,18}$/.test(input.runId)) return { ok: false, error: "invalid" };
  if (!input.confirmed) return { ok: false, error: "not_confirmed" };
  const plan = await sendable(db, pharmacyId, input.gtin);
  if (!plan.ok) return { ok: false, error: plan.why };
  if (plan.runId !== input.runId) return { ok: false, error: "plan_changed" };

  const optins = await db.from("ch_patient_optin").select("id, phone, opted_in_at").eq("pharmacy_id", pharmacyId).eq("gtin", input.gtin).order("id");
  fail("opt-in lookup", optins.error);

  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const sent = await db.from("ch_heads_up").select("id", { count: "exact", head: true })
    .eq("pharmacy_id", pharmacyId).gte("created_at", dayStart.toISOString()).neq("status", "blocked");
  fail("daily count", sent.error);
  let sentToday = sent.count ?? 0;

  const demo = withDemo(providers); // a fictional number never reaches the wrapped provider
  const results: ChContact[] = [];
  for (const optin of (optins.data ?? []) as { id: number; phone: string; opted_in_at: string }[]) {
    const slot = config.demoRepeat ? new Date().toISOString().slice(0, 16) : dayStart.toISOString().slice(0, 10);
    const checks: Check[] = [
      ...checkOpener({ opener: plan.opener, optedInAt: optin.opted_in_at, medicineNames: medicineNames(plan.briefing), sentToday, dailyCap: config.dailyCap }),
      { rule: "Demo number only", ok: isDemoNumber(optin.phone) },
      { rule: "Plan approved by this pharmacy", ok: true, note: `run ${plan.runId}` },
    ];
    const row = await db.from("ch_heads_up").insert({
      pharmacy_id: pharmacyId, optin_id: optin.id, run_id: plan.runId, ch_pharmacy_id: plan.chPharmacy.id, gtin: input.gtin,
      channel: "whatsapp", script: plan.briefing.script, opener: plan.opener, briefing: plan.briefing,
      status: passed(checks) ? "approved" : "blocked", rule_checks: checks,
      idem_key: `ch-headsup:${pharmacyId}:${input.gtin}:${optin.id}:${plan.briefing.script}:${slot}`,
    }).select("id").single();
    if (row.error?.code === "23505") {
      results.push({ optin_id: optin.id, status: "duplicate", checks });
      continue;
    }
    fail("ch_heads_up insert", row.error);
    if (!passed(checks)) {
      results.push({ optin_id: optin.id, status: "blocked", checks });
      continue;
    }
    const id = row.data.id as number;
    try {
      const conv = await db.from("ch_conversation")
        .insert({ pharmacy_id: pharmacyId, heads_up_id: id, turns: [{ role: "assistant", text: plan.opener }] }).select("id").single();
      fail("ch_conversation insert", conv.error);
      const ref = await demo.sendWhatsApp({ from: "", to: optin.phone, body: plan.opener });
      fail("ch_conversation update", (await db.from("ch_conversation").update({ provider_ref: ref }).eq("id", conv.data.id)).error);
      fail("ch_heads_up update", (await db.from("ch_heads_up").update({ status: "placed", provider_ref: ref }).eq("id", id)).error);
      sentToday++;
      await logEvent(db, pharmacyId, "Swiss Heads-up message placed (demo: nothing sent)", { ch_heads_up: id, script: plan.briefing.script, gtin: input.gtin });
      results.push({ optin_id: optin.id, status: "placed", checks });
    } catch (error) {
      logError(`ch_heads_up ${id} could not be placed`, error);
      await db.from("ch_conversation").update({ status: "closed", turns: null, closed_at: new Date().toISOString() }).eq("heads_up_id", id);
      await db.from("ch_heads_up").update({ status: "failed" }).eq("id", id);
      results.push({ optin_id: optin.id, status: "failed", checks });
    }
  }
  return { ok: true, results };
}

// ───────────────────────── the conversation ─────────────────────────

type HeadsUpRow = { id: number; pharmacy_id: string; optin_id: number | null; ch_pharmacy_id: string; gtin: string; script: Script; opener: string; briefing: ChBriefing };
const HEADS_UP_COLUMNS = "id, pharmacy_id, optin_id, ch_pharmacy_id, gtin, script, opener, briefing";

async function recordChoice(db: Db, headsUp: HeadsUpRow, conv: Conversation, action: Action): Promise<ToolOutput> {
  const option = optionByAction(headsUp.script, action, CH_LANG);
  if (!option) return { result: { error: "That choice is not offered in this conversation. Offer only the listed choices." } };
  const write = async () => {
    fail("ch_heads_up update", (await db.from("ch_heads_up")
      .update({ status: "answered", result: { key: option.key, meaning: option.meaning }, answered_at: new Date().toISOString() }).eq("id", headsUp.id)).error);
    fail("ch_conversation update", (await db.from("ch_conversation").update({ outcome: { kind: action } }).eq("id", conv.id)).error);
    conv.outcome = { kind: action };
    await logEvent(db, headsUp.pharmacy_id, `Swiss Heads-up answered: ${option.meaning}`, { ch_heads_up: headsUp.id, key: option.key });
  };
  // During an agent reply the choice waits until R13 has let that reply go, as on the Finnish path (tools.ts).
  if (conv.pending) conv.pending.push(write);
  else await write();
  return { result: { recorded: true, say: option.ack } };
}

/**
 * The patient agent's tools for a Swiss Heads-up, with the signature of tools.ts runTool so the same model
 * loop runs them. The briefing is the one stored on the contact when the pharmacist sent it. It opens only
 * after the scripted identity question was answered with a plain yes, decided from the conversation's own
 * turns (identityConfirmed), never from what the model passes.
 */
export function chTools(headsUp: HeadsUpRow) {
  return async (db: Db, conv: Conversation, name: ToolName, _args: Record<string, unknown>, _lang?: unknown, ctx: { userText?: string } = {}): Promise<ToolOutput> => {
    switch (name) {
      case "medicine_briefing": {
        const turns: Turn[] = [...(conv.turns ?? []), ...(ctx.userText !== undefined ? [{ role: "user" as const, text: ctx.userText }] : [])];
        if (!identityConfirmed(turns)) {
          return { result: { shared: false, say: "Share no details yet. The pharmacy's system now asks whether you are speaking with the customer themself." }, askIdentity: true };
        }
        await logEvent(db, headsUp.pharmacy_id, "The agent shared the approved plan's message after the patient confirmed who they are", { ch_heads_up: headsUp.id });
        return briefingResult(headsUp.briefing);
      }
      case "shortage_status":
        return {
          result: {
            shortage_ongoing: headsUp.briefing.basis !== "back_in_stock",
            expected_back: null,
            say: "Say there is no reliable date yet and that the pharmacy will be in touch. Do not name the medicine.",
          },
          facts: { stock: [{ name: null, answer: "unknown", expected: true }] },
        };
      case "confirm_pickup":
        return recordChoice(db, headsUp, conv, "pickup");
      case "remind_later":
        return recordChoice(db, headsUp, conv, "remind");
      case "request_callback":
        return recordChoice(db, headsUp, conv, "callback");
      default:
        return { result: { error: "Not available in this conversation." } };
    }
  };
}

/** Which of these lowercase words open a Swiss product's name in Swissmedic's register (ch_pack). */
async function swissNames(db: Db, candidates: readonly string[]): Promise<string[]> {
  const found = new Set<string>();
  // One regular expression per 25 words keeps each request short and its answer far below the row limit.
  for (let i = 0; i < candidates.length; i += 25) {
    const part = candidates.slice(i, i + 25).filter((w) => /^\p{L}+$/u.test(w));
    if (part.length === 0) continue;
    const { data, error } = await db.from("ch_pack").select("name").filter("name", "imatch", `^(${part.join("|")})([^[:alpha:]]|$)`).limit(1000);
    fail("ch_pack name lookup", error);
    for (const row of data ?? []) {
      const first = String(row.name).toLowerCase().match(/^\p{L}+/u)?.[0];
      if (first && part.includes(first)) found.add(first);
    }
  }
  return [...found];
}

/** A known name that is the pack's own substance in another spelling: "amoxicillin" for the register's "amoxicillinum". */
const sameSubstance = (known: string, allowed: readonly string[]) =>
  allowed.some((a) => a.length >= 6 && (a.startsWith(known) || known.startsWith(a.replace(/(?:um|i|as|is)$/, ""))) && known.length >= 6);

/**
 * R13 for one reply on the Swiss path: guard.ts checkReply, unchanged, with the medicine names looked up in
 * the Finnish register (known_medicine_names, which also holds the substances' English names) and in
 * Swissmedic's (ch_pack). The agent may name what the briefing gave it or what the patient named first.
 */
export async function guardChReply(db: Db, reply: string, context: { userTexts: readonly string[]; facts: Facts }): Promise<Check[]> {
  const replyWords = words(reply);
  const userWords = new Set(context.userTexts.flatMap(words));
  const candidates = [...new Set([...replyWords, ...userWords])];
  let known: string[] = [];
  if (candidates.length > 0) {
    const fi = await db.rpc("known_medicine_names", { p_words: candidates });
    fail("known_medicine_names", fi.error);
    known = [...new Set([...((fi.data ?? []) as string[]), ...(await swissNames(db, candidates))])];
  }
  return checkReply(reply, {
    knownNames: known.filter((n) => replyWords.includes(n)),
    allowedNames: [...context.facts.names, ...known.filter((n) => userWords.has(n) || sameSubstance(n, context.facts.names))],
    allowedStrengths: context.facts.strengths,
    stock: context.facts.stock,
    planGiven: context.facts.plan,
    maxLength: REPLY_LIMIT[CH_LANG],
  });
}

type Agent = typeof replyTo;
export type ReplyResult =
  | { ok: true; reply: string; messages: string[]; checks: Check[]; held: boolean; closed: boolean }
  | { ok: false; error: "not_open" | "empty" };

/**
 * One message from the patient in an open Swiss Heads-up conversation, and the answer to it. The same order
 * as whatsapp.ts: STOP withdraws the opt-in, "1" or "2" records the scripted choice without a model, anything
 * else goes to the agent, and its reply is sent only if R13 passes; otherwise the patient gets the fixed
 * hand-off line. In this demo the message is typed on the plan page by whoever plays the patient.
 */
export async function handleChReply(
  db: Db,
  providers: Providers,
  pharmacyId: string,
  input: { conversationId: string; text: string },
  agent: Agent = replyTo,
): Promise<ReplyResult> {
  const text = input.text.trim().slice(0, 1000);
  if (!text) return { ok: false, error: "empty" };
  const found = await db.from("ch_conversation").select(`id, status, outcome, turns, rule_checks, provider_ref, started_at, ch_heads_up(${HEADS_UP_COLUMNS})`)
    .eq("id", input.conversationId).eq("pharmacy_id", pharmacyId).eq("status", "open")
    .gte("started_at", new Date(Date.now() - OPEN_FOR_MS).toISOString()).maybeSingle();
  fail("ch_conversation lookup", found.error);
  const headsUp = (Array.isArray(found.data?.ch_heads_up) ? found.data?.ch_heads_up[0] : found.data?.ch_heads_up) as HeadsUpRow | undefined;
  if (!found.data || !headsUp) return { ok: false, error: "not_open" };
  const history: Turn[] = (found.data.turns as Turn[] | null) ?? [];
  const conv: Conversation = {
    id: found.data.id, pharmacy_id: pharmacyId, channel: "whatsapp", direction: "outbound", heads_up_id: null,
    provider_ref: found.data.provider_ref, status: "open", outcome: found.data.outcome, turns: history, rule_checks: found.data.rule_checks ?? [],
  };

  const ph = await db.from("ch_pharmacy").select("name, pharmacy_id").eq("id", headsUp.ch_pharmacy_id).maybeSingle();
  fail("ch_pharmacy lookup", ph.error);
  const name = (ph.data?.name as string | undefined) ?? "Ihre Apotheke";
  // Opening hours and the free text belong to the account's own pharmacy; the shared demo pharmacy has none.
  const own = ph.data?.pharmacy_id === pharmacyId
    ? (await db.from("pharmacy").select("opening_hours, info").eq("id", pharmacyId).maybeSingle()).data
    : null;
  const optin = headsUp.optin_id
    ? (await db.from("ch_patient_optin").select("phone").eq("id", headsUp.optin_id).maybeSingle()).data
    : null;

  let reply: string;
  let messages: string[] | null = null;
  let checks: Check[] = [];
  let closed = false;
  let held = false;
  // What the tools returned earlier in this conversation still counts for R13, as on the Finnish path (ARC-139).
  let facts = keptFacts(history);

  if (STOP.test(text)) {
    // The patient withdraws the opt-in: the number is deleted, here and now, for every pack at this pharmacy.
    if (optin) {
      const all = await db.from("ch_patient_optin").select("id").eq("pharmacy_id", pharmacyId).eq("phone", optin.phone);
      fail("opt-in lookup", all.error);
      await closeChConversations(db, pharmacyId, (all.data ?? []).map((o) => o.id as number));
      fail("opt-out", (await db.from("ch_patient_optin").delete().eq("pharmacy_id", pharmacyId).eq("phone", optin.phone)).error);
    }
    await logEvent(db, pharmacyId, "A patient opted out of Swiss Heads-up messages", { ch_conversation: conv.id });
    conv.outcome = { kind: "opt_out" };
    reply = stoppedMessage(name, CH_LANG);
    closed = true;
  } else if (optionByKey(headsUp.script, text, CH_LANG)) {
    const out = await recordChoice(db, headsUp, conv, optionByKey(headsUp.script, text, CH_LANG)!.action);
    reply = String(out.result.say ?? HANDOFF);
  } else {
    let answer: AgentReply;
    conv.pending = [];
    try {
      answer = await agent(
        db,
        conv,
        {
          system: headsUpPrompt({ name, opening_hours: own?.opening_hours ?? null, info: own?.info ?? null }, headsUp.script, headsUp.opener, { lang: CH_LANG, country: CH_COUNTRY }),
          history,
          userText: text,
          peerPhone: optin?.phone ?? "",
          lang: CH_LANG,
        },
        { runTool: chTools(headsUp) },
      );
    } catch (agentError) {
      logError("Swiss patient agent failed", agentError);
      answer = { text: HANDOFF, facts: emptyFacts() };
    }
    reply = answer.text;
    facts = addFacts(facts, answer.facts);
    // The hand-off line and the identity question are fixed sentences of ours, not the model's: no R13 check.
    if (reply !== HANDOFF && reply !== identityQuestion(CH_LANG)) {
      checks = await guardChReply(db, reply, { userTexts: [...history.filter((t) => t.role === "user").map((t) => t.text), text], facts });
      // Too long and nothing else wrong: two messages of whole sentences, as on the Finnish path (ARC-71).
      const failed = checks.filter((c) => !c.ok);
      if (failed.length > 0 && failed.every((c) => c.rule === "R13 short reply")) {
        const parts = splitReply(reply, REPLY_LIMIT[CH_LANG]);
        if (parts && parts.length === 2) {
          messages = parts;
          checks = checks.map((c) => (c.rule === "R13 short reply" ? { ...c, ok: true, note: `${reply.length} characters, sent as 2 messages of ${parts.map((p) => p.length).join(" and ")}` } : c));
        }
      }
      if (!passed(checks)) {
        await logEvent(db, pharmacyId, "R13 held back an agent reply; the patient was offered the pharmacist", {
          ch_conversation: conv.id,
          failed: checks.filter((c) => !c.ok).map((c) => c.rule),
        });
        reply = HANDOFF;
        messages = null;
        held = true;
      }
    }
    const pending = conv.pending;
    delete conv.pending;
    // A choice the agent recorded counts only when its own reply goes out.
    if (!held && reply !== HANDOFF && reply !== identityQuestion(CH_LANG)) for (const write of pending) await write();
  }

  const out = messages ?? [reply];
  // Demo delivery: withDemo answers for a fictional number, so the provider is never called.
  if (optin) for (const body of out) await withDemo(providers).sendWhatsApp({ from: "", to: optin.phone, body });

  // Only the newest assistant turn keeps the facts: each holds everything returned so far. Cleared with the turns.
  const turns: Turn[] = [
    ...history.map((t) => ({ role: t.role, text: t.text })),
    { role: "user", text },
    { role: "assistant", text: reply, ...(hasFacts(facts) ? { facts } : {}) },
  ];
  const earlierFailures = (conv.rule_checks ?? []).filter((c) => !c.ok);
  const update = await db.from("ch_conversation").update({
    turns: closed ? null : turns.slice(-20),
    rule_checks: [...earlierFailures, ...checks],
    ...(closed ? { status: "closed", closed_at: new Date().toISOString(), outcome: conv.outcome } : {}),
  }).eq("id", conv.id);
  fail("ch_conversation update", update.error);
  return { ok: true, reply, messages: out, checks, held, closed };
}

// ───────────────────────── deletion ─────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long after the plans first showed a pack's shortage as ended an opt-in may stay when no "back in stock" message went out. */
export const CLOSED_GRACE_DAYS = 7;

// closed_unclear (resolver, ARC-128): BWL closed the report without saying the pack is back; it counts as running.
const RUNNING = ["open", "announced", "closed_unclear"];
const CLOSED = ["closed_back", "closed_withdrawn"];

/**
 * When one pack's shortage ended, from its published plans oldest first, or null while it runs (or never ran).
 * The end is the first closed plan after the last running one, whatever came later: BWL drops a closed report
 * after about a week, so the plans after it say not_listed. A report that leaves BWL's list while still
 * running ends with the first not_listed plan. A pack that was never listed has no end.
 */
export function shortageEndedAt(plans: readonly { status: string | null; at: string | null }[]): string | null {
  let ended: string | null = null;
  let previous: string | null = null;
  for (const { status, at } of plans) {
    const s = status ?? "";
    if (RUNNING.includes(s)) ended = null;
    else if (ended === null && (CLOSED.includes(s) || (s === "not_listed" && previous !== null && RUNNING.includes(previous)))) ended = at;
    previous = s;
  }
  return ended;
}

/**
 * The Swiss side of the daily clean-up (comms_purge is the Finnish one). An opt-in follows the same promise:
 * it is deleted when the shortage ends.
 *  - 24 hours after its "back in stock" message went out; or
 *  - CLOSED_GRACE_DAYS days after the published plans first showed the shortage as ended (shortageEndedAt)
 *    and no such message went out (the pharmacist never sent it).
 * It also closes conversations left open for 24 hours and clears their working memory.
 * Returns what it did; `ready: false` when migration 0025 is not applied.
 */
export async function purgeChPatients(db: Db, now = new Date()): Promise<{ ready: boolean; optins: number; conversations: number }> {
  const stale = await db.from("ch_conversation").update({ status: "closed", turns: null, closed_at: now.toISOString() })
    .eq("status", "open").lt("started_at", new Date(now.getTime() - OPEN_FOR_MS).toISOString()).select("id");
  if (missingTable(stale.error)) return { ready: false, optins: 0, conversations: 0 };
  fail("closing stale conversations", stale.error);

  const gone = new Set<number>();
  const told = await db.from("ch_heads_up").select("optin_id").eq("script", "back_in_stock").in("status", ["placed", "answered"])
    .not("optin_id", "is", null).lt("created_at", new Date(now.getTime() - DAY_MS).toISOString());
  fail("back-in-stock lookup", told.error);
  for (const h of told.data ?? []) gone.add(h.optin_id as number);

  const optins = await db.from("ch_patient_optin").select("id, gtin");
  fail("opt-in lookup", optins.error);
  const gtins = [...new Set((optins.data ?? []).map((o) => o.gtin as string))];
  const endedAt = new Map<string, string | null>();
  for (const g of gtins) {
    // One query per pack, newest first, so the row limit cuts the oldest plans of that pack only.
    const plans = await db.from("ch_resolver_plan").select("run_id, bwl_status:plan->bwl->>status, ch_resolver_run(created_at)")
      .eq("gtin", g).eq("status", "ok").order("run_id", { ascending: false }).limit(1000);
    fail("plan lookup", plans.error);
    endedAt.set(g, shortageEndedAt((plans.data ?? []).map((p) => {
      const run = (Array.isArray(p.ch_resolver_run) ? p.ch_resolver_run[0] : p.ch_resolver_run) as { created_at: string } | null;
      return { status: (p.bwl_status as string | null) ?? null, at: run?.created_at ?? null };
    }).reverse()));
  }
  const cutoff = now.getTime() - CLOSED_GRACE_DAYS * DAY_MS;
  for (const o of optins.data ?? []) {
    const since = endedAt.get(o.gtin as string);
    if (since && Date.parse(since) <= cutoff) gone.add(o.id as number);
  }
  if (gone.size > 0) fail("deleting ended opt-ins", (await db.from("ch_patient_optin").delete().in("id", [...gone])).error);
  return { ready: true, optins: gone.size, conversations: stale.data?.length ?? 0 };
}

// ───────────────────────── the panel's data ─────────────────────────

export type ChPanel =
  | { state: "unavailable" } // migration 0025 is not applied yet
  | {
      state: "ok";
      optins: { id: number; phone: string; optedInAt: string }[];
      send: Sendable | NotSendable;
      contacts: { id: number; createdAt: string; script: Script; status: string; meaning: string | null; phone: string | null; failed: string[]; stopped: boolean }[];
      conversations: { id: string; phone: string | null; turns: Turn[]; checks: Check[] }[];
    };

/** Everything the panel on the plan page shows for one pack: opt-ins, what may be sent, past contacts, open conversations. */
export async function loadChPanel(db: Db, pharmacyId: string, gtin: string): Promise<ChPanel> {
  const optins = await db.from("ch_patient_optin").select("id, phone, opted_in_at").eq("pharmacy_id", pharmacyId).eq("gtin", gtin).order("id");
  if (missingTable(optins.error)) return { state: "unavailable" };
  fail("opt-in lookup", optins.error);
  const [send, contacts, convs] = await Promise.all([
    sendable(db, pharmacyId, gtin),
    db.from("ch_heads_up").select("id, created_at, script, status, result, rule_checks, ch_patient_optin(phone), ch_conversation(outcome)")
      .eq("pharmacy_id", pharmacyId).eq("gtin", gtin).order("id", { ascending: false }).limit(8),
    db.from("ch_conversation").select("id, turns, rule_checks, ch_heads_up!inner(gtin, ch_patient_optin(phone))")
      .eq("pharmacy_id", pharmacyId).eq("status", "open").eq("ch_heads_up.gtin", gtin)
      .gte("started_at", new Date(Date.now() - OPEN_FOR_MS).toISOString()).order("started_at", { ascending: false }).limit(5),
  ]);
  fail("contact lookup", contacts.error);
  fail("conversation lookup", convs.error);
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);
  return {
    state: "ok",
    optins: (optins.data ?? []).map((o) => ({ id: o.id as number, phone: maskPhone(o.phone as string), optedInAt: o.opted_in_at as string })),
    send,
    contacts: (contacts.data ?? []).map((c) => ({
      id: c.id as number, createdAt: c.created_at as string, script: c.script as Script, status: c.status as string,
      meaning: (c.result as { meaning?: string } | null)?.meaning ?? null,
      phone: maskPhone(one(c.ch_patient_optin as { phone: string } | { phone: string }[] | null)?.phone),
      failed: ((c.rule_checks ?? []) as Check[]).filter((k) => !k.ok).map((k) => k.rule),
      // "Stopp" deletes the number and clears the conversation, so this outcome is the only trace the pharmacist sees.
      stopped: ((c.ch_conversation ?? []) as { outcome: { kind?: string } | null }[]).some((v) => v.outcome?.kind === "opt_out"),
    })),
    conversations: (convs.data ?? []).map((c) => {
      const h = one(c.ch_heads_up as unknown as { ch_patient_optin: { phone: string } | { phone: string }[] | null } | null);
      return { id: c.id as string, phone: maskPhone(one(h?.ch_patient_optin)?.phone), turns: ((c.turns as Turn[] | null) ?? []).map((t) => ({ role: t.role, text: t.text })), checks: (c.rule_checks ?? []) as Check[] };
    }),
  };
}
