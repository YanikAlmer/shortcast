// Phone calls. ElevenLabs runs the call and the agent; this file is what our
// server does at the edges: before an inbound call starts, and after any call ends.

import { logError } from "@/lib/log-error";
import type { Db } from "@/lib/supabase/admin";
import { PHARMACY_COLUMNS, pharmacyInfo, type Pharmacy } from "@/lib/supabase/pharmacy";
import { config, normalizePhone, patientLangFor, peerHash } from "./config";
import { passed, type Check } from "./guard";
import { deliver, HEADS_UP_COLUMNS, refund, type HeadsUp } from "./heads-up";
import type { Providers } from "./providers";
import { addFacts, emptyFacts, guardReply } from "./reply-guard";
import { CALL_PLACEHOLDERS, frontDeskOpener, identityConfirmed } from "./scripts";
import { CONVERSATION_COLUMNS, factsOfResult, logEvent, type Conversation } from "./tools";
import { processOnce, type Progress } from "./webhook-event";

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/**
 * May a call bring this conversation its ElevenLabs id through `call_ref`? Only an open
 * conversation still waiting for one, and only the two kinds that are created that way (ARC-96):
 * a browser call (inbound, no id yet, no Heads-up) and a Heads-up call Twilio dialled (outbound,
 * still under its Twilio call sid CA...). `call_ref` comes from the browser on a browser call, so
 * anything else, such as an inbound phone call or a WhatsApp conversation, is never bound.
 */
export function mayBind(conv: Pick<Conversation, "channel" | "direction" | "heads_up_id" | "provider_ref" | "status">): boolean {
  if (conv.channel !== "voice" || conv.status !== "open") return false;
  if (!conv.provider_ref) return conv.direction === "inbound" && conv.heads_up_id === null;
  return conv.provider_ref.startsWith("CA") && conv.direction === "outbound" && conv.heads_up_id !== null;
}

/**
 * The voice conversation behind an ElevenLabs conversation id. A call Twilio dialled,
 * or a browser call, is first stored under our own id (`call_ref`, passed to the agent
 * as a variable); the first tool call or webhook that brings both ids binds the
 * ElevenLabs id to it. Only a conversation not yet bound to an ElevenLabs id can be bound (mayBind).
 */
export async function findVoiceConversation(
  db: Db,
  ref: string,
  callRef: unknown,
  { openOnly = false } = {},
): Promise<Conversation | null> {
  if (!ref) return null;
  const query = () => {
    const q = db.from("conversation").select(CONVERSATION_COLUMNS).eq("channel", "voice");
    return openOnly ? q.eq("status", "open") : q;
  };
  const direct = await query().eq("provider_ref", ref).maybeSingle();
  fail("conversation lookup", direct.error);
  if (direct.data) return direct.data as unknown as Conversation;

  if (typeof callRef !== "string" || !/^[0-9a-f-]{36}$/i.test(callRef)) return null;
  const pending = await query().eq("id", callRef).maybeSingle();
  fail("conversation lookup", pending.error);
  const conv = pending.data as unknown as Conversation | null;
  if (!conv || !mayBind(conv)) return null;
  // The update repeats what was just read, so of two calls claiming one conversation only one binds it.
  const claim = db.from("conversation").update({ provider_ref: ref }).eq("id", conv.id).eq("status", "open");
  const bound = await (conv.provider_ref ? claim.eq("provider_ref", conv.provider_ref) : claim.is("provider_ref", null)).select("id");
  fail("conversation bind", bound.error);
  if (!bound.data?.length) {
    // Bound a moment ago: by this same call's other request, or by another call.
    const again = await query().eq("provider_ref", ref).maybeSingle();
    fail("conversation lookup", again.error);
    return again.data as unknown as Conversation | null;
  }
  if (conv.heads_up_id) {
    fail("heads_up bind", (await db.from("heads_up").update({ provider_ref: ref }).eq("id", conv.heads_up_id)).error);
  }
  return { ...conv, provider_ref: ref };
}

type InitiationRequest = { caller_id?: string; called_number?: string; conversation_id?: string };

/**
 * ElevenLabs asks this before it answers an inbound call. We find the pharmacy by
 * the number that was dialled, open the conversation, and hand back what the agent
 * needs: its scripted greeting and the pharmacy's name and hours.
 */
type InitiationResponse = { type: "conversation_initiation_client_data"; dynamic_variables: Record<string, string> };

export async function startInboundCall(db: Db, body: InitiationRequest): Promise<InitiationResponse> {
  const lang = patientLangFor("voice");
  const fill = CALL_PLACEHOLDERS[lang];
  const variables = (pharmacy: Pick<Pharmacy, "name" | "opening_hours" | "info"> | null) => ({
    type: "conversation_initiation_client_data" as const,
    dynamic_variables: {
      opener: pharmacy ? frontDeskOpener(pharmacy.name, lang) : fill.notInService,
      pharmacy_name: pharmacy?.name ?? fill.pharmacy,
      opening_hours: pharmacy?.opening_hours ?? fill.notOnFile,
      pharmacy_info: pharmacy ? pharmacyInfo(pharmacy) : fill.nothingOnFile,
      // request_callback reads it; the caller's number reaches the agent only through us.
      caller_phone: body.caller_id ? normalizePhone(body.caller_id) : "unknown",
    },
  });

  // No dialled number means a browser call: the page already passed the variables.
  if (!body.called_number) return { type: "conversation_initiation_client_data" as const, dynamic_variables: {} };

  const { data: pharmacy, error } = await db
    .from("pharmacy")
    .select(PHARMACY_COLUMNS)
    .eq("voice_line", normalizePhone(body.called_number ?? ""))
    .maybeSingle();
  fail("pharmacy lookup", error);
  if (!pharmacy || !body.conversation_id) return variables(null);

  const inserted = await db.from("conversation").insert({
    pharmacy_id: pharmacy.id,
    channel: "voice",
    direction: "inbound",
    provider_ref: body.conversation_id,
    peer_hash: body.caller_id ? peerHash(body.caller_id) : null,
  });
  if (inserted.error && inserted.error.code !== "23505") fail("conversation insert", inserted.error);
  return variables(pharmacy as Pharmacy);
}

type TranscriptTurn = {
  role?: string;
  message?: string | null;
  tool_calls?: { tool_name?: string }[] | null;
  tool_results?: { tool_name?: string; result_value?: string }[] | null;
};

type VoiceEvent = {
  type?: string;
  data?: {
    conversation_id?: string;
    failure_reason?: string;
    transcript?: TranscriptTurn[];
    metadata?: { phone_call?: { call_result?: string } | null } | null;
    conversation_initiation_client_data?: { dynamic_variables?: Record<string, unknown> | null } | null;
  };
};

/** R13 after the fact: a call cannot be held back like a text, so its transcript is checked once and then dropped. */
export async function auditTranscript(db: Db, transcript: TranscriptTurn[]): Promise<Check[]> {
  const facts = emptyFacts();
  for (const turn of transcript) {
    for (const result of turn.tool_results ?? []) {
      if (!["check_stock", "medicine_briefing", "shortage_status"].includes(result.tool_name ?? "") || !result.result_value) continue;
      try {
        addFacts(facts, factsOfResult(JSON.parse(result.result_value)));
      } catch {
        // Unreadable result: nothing is known from it, so a stock claim in this call is flagged for review.
      }
    }
  }
  const userTexts = transcript.filter((t) => t.role === "user").map((t) => t.message ?? "");
  const spoken = transcript.filter((t) => t.role === "agent" && t.message).slice(1); // the first is our own script
  const failures: Check[] = [];
  for (const turn of spoken) {
    const checks = await guardReply(db, turn.message!, { userTexts, facts });
    // A spoken answer may run longer than a text; length is not audited on calls.
    failures.push(...checks.filter((c) => !c.ok && c.rule !== "R13 short reply"));
  }
  failures.push(...identityAudit(transcript));
  return failures.length > 0 ? failures : [{ rule: "R13 call audited", ok: true, note: `${spoken.length} agent turns` }];
}

/**
 * The medicine may be named on a call only after the identity question and a plain yes
 * (ARC-72). medicine_briefing already checks that during the call; this checks the whole
 * transcript afterwards, so a briefing shared without it shows up for the pharmacist.
 */
export function identityAudit(transcript: TranscriptTurn[]): Check[] {
  const shared = transcript.findIndex((t) =>
    (t.tool_results ?? []).some((r) => {
      if (r.tool_name !== "medicine_briefing" || !r.result_value) return false;
      try {
        return (JSON.parse(r.result_value) as { shared?: unknown }).shared === true;
      } catch {
        return false;
      }
    }),
  );
  if (shared === -1) return [];
  const before = transcript.slice(0, shared).flatMap((t) =>
    t.message?.trim() && (t.role === "agent" || t.role === "user") ? [{ role: t.role === "agent" ? ("assistant" as const) : ("user" as const), text: t.message.trim() }] : [],
  );
  return identityConfirmed(before, "spoken") ? [] : [{ rule: "R12 identity confirmed before the briefing", ok: false, note: "the briefing was shared without the identity question and a plain yes" }];
}

function nobodyReached(event: VoiceEvent): boolean {
  if (event.type === "call_initiation_failure") return true;
  const result = event.data?.metadata?.phone_call?.call_result;
  if (result && result !== "answered") return true;
  const transcript = event.data?.transcript ?? [];
  if (transcript.some((t) => (t.tool_calls ?? []).some((c) => c.tool_name === "voicemail_detection"))) return true;
  return !transcript.some((t) => t.role === "user" && (t.message ?? "").trim() !== "");
}

/** Nobody picked up: the same Heads-up goes out as a text on the same credit, or the credit is returned. */
async function textInstead(db: Db, providers: Providers, headsUp: HeadsUp) {
  const [{ data: pharmacy }, { data: optin }] = await Promise.all([
    db.from("pharmacy").select(PHARMACY_COLUMNS).eq("id", headsUp.pharmacy_id).maybeSingle(),
    headsUp.optin_id
      ? db.from("patient_optin").select("phone").eq("id", headsUp.optin_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (!pharmacy?.whatsapp_line || !optin?.phone || !config.whatsappConfigured) {
    return refund(db, headsUp, "reached nobody");
  }
  const { data: row, error } = await db
    .from("heads_up")
    .insert({
      pharmacy_id: headsUp.pharmacy_id,
      vnr: headsUp.vnr,
      optin_id: headsUp.optin_id,
      channel: "whatsapp",
      script: headsUp.script,
      status: "approved",
      rule_checks: [{ rule: "Sent as a text after an unanswered call", ok: true }],
      idem_key: `${headsUp.idem_key}:text`,
    })
    .select("id")
    .single();
  if (error?.code === "23505") {
    // A retry of the same call event: the text went out or is going out, so nothing is sent again. If it failed, only
    // the refund may be missing; it is keyed, so it is never given twice.
    const earlier = await db.from("heads_up").select("status").eq("idem_key", `${headsUp.idem_key}:text`).maybeSingle();
    fail("heads_up lookup", earlier.error);
    if (earlier.data?.status === "failed") await refund(db, headsUp, "reached nobody");
    return;
  }
  fail("heads_up insert", error);
  const { status } = await deliver(
    db,
    providers,
    pharmacy as Pharmacy,
    { id: row.id, script: headsUp.script, idem_key: headsUp.idem_key, pharmacy_id: headsUp.pharmacy_id, channel: "whatsapp" },
    optin.phone,
  );
  if (status === "placed") {
    await logEvent(db, headsUp.pharmacy_id, "Nobody answered the Heads-up call; sent as a WhatsApp message instead", { heads_up: row.id });
  } else {
    await refund(db, headsUp, "reached nobody");
  }
}

/**
 * Twilio's last status for a call it dialled (when ElevenLabs holds no number of ours).
 * Busy, unanswered, failed or cancelled calls never reach ElevenLabs: nobody was reached.
 */
export async function handleTwilioCallStatus(db: Db, providers: Providers, input: { callSid: string; status: string }) {
  if (!["busy", "no-answer", "failed", "canceled"].includes(input.status)) return;
  await handleVoiceEvent(db, providers, { type: "call_initiation_failure", data: { conversation_id: input.callSid } });
}

/**
 * A verified ElevenLabs webhook event: a call ended, or could not be started. Processed once (webhook-event.ts); the
 * event's payload is not stored, since the transcript is audited and never kept.
 */
export async function handleVoiceEvent(db: Db, providers: Providers, event: VoiceEvent): Promise<void> {
  const ref = event.data?.conversation_id;
  if (!ref || (event.type !== "post_call_transcription" && event.type !== "call_initiation_failure")) return;
  await processOnce(db, { provider: "elevenlabs", eventId: `${event.type}:${ref}`, eventType: event.type }, (progress) => endCall(db, providers, event, ref, progress));
}

/** The work for one call event. Safe to run again after a failure half-way: no second text, refund, close or review line. */
async function endCall(db: Db, providers: Providers, event: VoiceEvent, ref: string, progress: Progress): Promise<void> {
  const conv = await findVoiceConversation(db, ref, event.data?.conversation_initiation_client_data?.dynamic_variables?.call_ref);
  if (!conv) return;

  const transcript = event.data?.transcript ?? [];
  const checks = transcript.length > 0 ? await auditTranscript(db, transcript) : [];
  // Marked once written: a second delivery of an event that failed further down must not ask for the review twice (ARC-132).
  if (!passed(checks) && !progress.done.flagged) {
    await logEvent(db, conv.pharmacy_id, "R13 audit flagged a call: please review", {
      conversation: conv.id,
      failed: checks.filter((c) => !c.ok).map((c) => c.rule),
    });
    await progress.mark("flagged");
  }

  let outcome = conv.outcome;
  if (conv.heads_up_id) {
    const found = await db.from("heads_up").select(HEADS_UP_COLUMNS).eq("id", conv.heads_up_id).maybeSingle();
    fail("heads_up lookup", found.error);
    const headsUp = found.data as HeadsUp | null;
    // `placed` means no tool recorded a choice during the call. `no_answer` here is a retry of this event after it
    // failed half-way: textInstead finishes what is left.
    if (headsUp?.status === "no_answer" && nobodyReached(event)) {
      outcome = { kind: "no_answer" };
      await textInstead(db, providers, headsUp);
    } else if (headsUp?.status === "placed") {
      if (nobodyReached(event)) {
        fail("heads_up update", (await db.from("heads_up").update({ status: "no_answer" }).eq("id", headsUp.id)).error);
        outcome = { kind: "no_answer" };
        await textInstead(db, providers, headsUp);
      } else {
        const update = await db
          .from("heads_up")
          .update({ status: "answered", result: { key: null, meaning: "Listened, made no choice" }, answered_at: new Date().toISOString() })
          .eq("id", headsUp.id);
        fail("heads_up update", update.error);
        outcome = { kind: "no_choice" };
        await logEvent(db, conv.pharmacy_id, "Heads-up call answered, no choice made", { heads_up: headsUp.id });
      }
    }
  } else if (!outcome) {
    outcome = { kind: "no_request" };
  }

  const closed = await db
    .from("conversation")
    .update({ status: "closed", closed_at: new Date().toISOString(), outcome, rule_checks: checks })
    .eq("id", conv.id);
  fail("conversation update", closed.error);

  if (event.type === "post_call_transcription" && process.env.COMMS_KEEP_TRANSCRIPTS !== "1") {
    await providers.forgetCall(ref).catch((forgetError) => logError(`could not delete call ${ref} at ElevenLabs`, forgetError));
  }
}
