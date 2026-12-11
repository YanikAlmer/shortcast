// Heads-up: the pharmacist taps "Notify regular patients" and every opted-in
// patient of that medicine gets a scripted call or WhatsApp message, whichever
// they chose at the counter. One credit per patient contacted.

import { logError } from "@/lib/log-error";
import type { Db } from "@/lib/supabase/admin";
import { pharmacyInfo, type Pharmacy } from "@/lib/supabase/pharmacy";
import { config, patientLangFor, peerHash } from "./config";
import { CONTACT_CHECKS, contactStop, paidForContact } from "./contact-rule";
import { isDemoNumber, isDemoRef, NotConfiguredError } from "./demo";
import { checkOpener, passed, type Check } from "./guard";
import type { Providers } from "./providers";
import { SCRIPT_STOP_TEXT, scriptState, scriptStop, type ScriptStop } from "./script-rule";
import { opener, optionsBrief, voicemailMessage, type Channel, type Script } from "./scripts";
import { logEvent } from "./tools";

type OptIn = { id: number; phone: string; channel_pref: Channel; opted_in_at: string };

export type HeadsUp = {
  id: number;
  pharmacy_id: string;
  vnr: string;
  optin_id: number | null;
  channel: Channel | "sms";
  script: Script;
  status: string;
  idem_key: string;
};

export const HEADS_UP_COLUMNS = "id, pharmacy_id, vnr, optin_id, channel, script, status, idem_key";

export type ContactResult = {
  optin_id: number;
  channel: Channel;
  status: "placed" | "blocked" | "failed" | "duplicate";
  checks: Check[];
  /** Placed on a fictional number: nothing was sent (demo.ts). */
  demo?: boolean;
  /** Why a failed contact failed. `not_configured`: a real number, and this server lacks the channel's provider settings. */
  reason?: "not_configured" | "error";
};

/** What deliver did: placed with the provider's reference, or failed (nothing recorded as sent). */
export type Delivery = { status: "placed"; ref: string } | { status: "failed"; reason: "not_configured" | "error" };

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/** The product's name and its active ingredients: what the opener must not contain. */
async function medicineNames(db: Db, vnr: string): Promise<{ label: string; names: string[] } | null> {
  const { data: pack, error } = await db.from("pack").select("composition_id, product(name)").eq("vnr", vnr).maybeSingle();
  fail("pack lookup", error);
  if (!pack) return null;
  const product = (Array.isArray(pack.product) ? pack.product[0] : pack.product) as { name: string } | null;
  const names = product ? [product.name] : [];
  if (pack.composition_id) {
    const { data: parts, error: partsError } = await db
      .from("composition_ingredient")
      .select("substance(name_en)")
      .eq("composition_id", pack.composition_id);
    fail("ingredient lookup", partsError);
    for (const part of parts ?? []) {
      const substance = (Array.isArray(part.substance) ? part.substance[0] : part.substance) as { name_en: string } | null;
      if (substance) names.push(substance.name_en);
    }
  }
  return { label: product?.name ?? vnr, names };
}

/**
 * Gives one credit back. Used when a paid contact could not be placed or reached nobody.
 * Keyed on the row, so every path that refunds the same contact (a retried webhook too) refunds it once.
 */
export async function refund(db: Db, headsUp: Pick<HeadsUp, "id" | "pharmacy_id">, why: string) {
  const { error } = await db.from("credit_ledger").insert({
    pharmacy_id: headsUp.pharmacy_id,
    delta: 1,
    reason: "refund_no_answer",
    idem_key: `refund:heads_up:${headsUp.id}`,
    ref: String(headsUp.id),
  });
  if (error && error.code !== "23505") fail("refund", error);
  if (!error) await logEvent(db, headsUp.pharmacy_id, `Heads-up ${why} · credit returned`, { heads_up: headsUp.id });
}

/**
 * A contact that was not placed: its credit back, and its day slot freed (the row keeps its history under another
 * key), so the same Heads-up can be sent again (ARC-101). The refund goes first: if freeing the slot fails, the next
 * try finds the failed row and finishes this (releaseFailed).
 */
async function release(db: Db, headsUp: Pick<HeadsUp, "id" | "pharmacy_id" | "idem_key">, why: string) {
  await refund(db, headsUp, why);
  const freed = await db
    .from("heads_up")
    .update({ status: "failed", idem_key: `${headsUp.idem_key}:failed:${headsUp.id}` })
    .eq("id", headsUp.id);
  fail("heads_up release", freed.error);
}

/**
 * How long a contact may stay `approved` before it counts as lost (ARC-132). `approved` lasts from the insert to the
 * end of deliver, a few seconds; no request runs for an hour.
 */
export const STUCK_AFTER_MS = 60 * 60_000;

type Stuck = Pick<HeadsUp, "id" | "pharmacy_id" | "idem_key">;

/**
 * Ends a contact that stopped between its insert and its delivery: the request died after the credit was taken, so
 * the row stayed `approved`, the credit was gone and nobody was contacted. Only a row with no conversation and no
 * provider reference is touched: deliver opens the conversation before it calls the provider, so without one nothing
 * can have gone out. The credit comes back if one was taken, and the row ends as `failed` with its day slot freed.
 * False when the row is left alone. Safe to run twice or side by side: the refund is keyed and the update repeats
 * the status it read.
 */
async function failStuck(db: Db, row: Stuck): Promise<boolean> {
  const opened = await db.from("conversation").select("id", { count: "exact", head: true }).eq("heads_up_id", row.id);
  fail("conversation lookup", opened.error);
  if ((opened.count ?? 0) > 0) return false;

  // The text sent after an unanswered call runs on the call's credit (voice.ts, textInstead): the call's row is refunded.
  const text = row.idem_key.endsWith(":text");
  if (text) {
    const call = await db.from("heads_up").select("id, pharmacy_id").eq("idem_key", row.idem_key.slice(0, -":text".length)).maybeSingle();
    fail("heads_up lookup", call.error);
    if (call.data) await refund(db, call.data as Pick<HeadsUp, "id" | "pharmacy_id">, "reached nobody");
  } else {
    // The debit is keyed on the row since ARC-101 and on the slot before it; a row from then may have its refund already.
    const ledger = await db.from("credit_ledger").select("idem_key").in("idem_key", [`${row.idem_key}:${row.id}`, row.idem_key, `refund:${row.idem_key}`]);
    fail("ledger lookup", ledger.error);
    const keys = (ledger.data ?? []).map((l) => l.idem_key as string);
    if (keys.some((k) => !k.startsWith("refund:")) && !keys.includes(`refund:${row.idem_key}`)) await refund(db, row, "was never placed");
  }
  // The text keeps its key: a retry of the call's event looks the text up by it and must find it failed.
  const ended = await db
    .from("heads_up")
    .update({ status: "failed", ...(text ? {} : { idem_key: `${row.idem_key}:failed:${row.id}` }) })
    .eq("id", row.id)
    .eq("status", "approved")
    .is("provider_ref", null);
  fail("heads_up release", ended.error);
  return true;
}

/**
 * Ends every contact that has been `approved` for an hour or more with nothing sent (failStuck). The notify cron runs
 * it; a new send of the same contact does the same for its own slot (releaseFailed). Returns how many rows it ended.
 */
export async function sweepStuck(db: Db, opts: { now?: Date; pharmacyId?: string } = {}): Promise<number> {
  const before = new Date((opts.now ?? new Date()).getTime() - STUCK_AFTER_MS).toISOString();
  let query = db.from("heads_up").select("id, pharmacy_id, idem_key").eq("status", "approved").is("provider_ref", null).lt("created_at", before).order("id").limit(200);
  if (opts.pharmacyId) query = query.eq("pharmacy_id", opts.pharmacyId);
  const { data, error } = await query;
  fail("stuck lookup", error);
  let ended = 0;
  for (const row of (data ?? []) as Stuck[]) {
    try {
      if (await failStuck(db, row)) ended++;
    } catch (e) {
      // One row that cannot be ended must not keep the others stuck.
      logError(`stuck heads_up ${row.id} could not be ended`, e);
    }
  }
  return ended;
}

/** Frees the slot of a failed or credit-blocked contact that still holds it. False when the slot is held by a contact that went out or is going out. */
async function releaseFailed(db: Db, idem: string): Promise<boolean> {
  const { data, error } = await db.from("heads_up").select("id, pharmacy_id, idem_key, status, provider_ref, created_at, rule_checks").eq("idem_key", idem).maybeSingle();
  fail("heads_up lookup", error);
  // Going out for an hour: it never went (ARC-132).
  if (data?.status === "approved" && !data.provider_ref && Date.now() - new Date(data.created_at as string).getTime() >= STUCK_AFTER_MS) {
    return failStuck(db, data as Stuck);
  }
  // A contact stopped for credits before its slot was freed (crash or older row) releases its slot on retry (ARC-132).
  if (data?.status === "blocked" && Array.isArray(data.rule_checks) && (data.rule_checks as Check[]).some((c) => c.rule === "Credits" && !c.ok)) {
    fail("heads_up release", (await db.from("heads_up").update({ idem_key: `${idem}:blocked:${data.id}` }).eq("id", data.id)).error);
    return true;
  }
  if (data?.status !== "failed") return false;
  // Rows failed before ARC-101 were refunded under the slot's key; they must not get a second credit.
  const old = await db.from("credit_ledger").select("id").eq("idem_key", `refund:${idem}`).maybeSingle();
  fail("refund lookup", old.error);
  if (old.data) {
    fail("heads_up release", (await db.from("heads_up").update({ idem_key: `${idem}:failed:${data.id}` }).eq("id", data.id)).error);
  } else {
    await release(db, data, "could not be placed");
  }
  return true;
}

/**
 * Places one contact for a heads_up row that is already paid for: opens its
 * conversation, calls or texts, and moves the row to `placed` or `failed`.
 * Anything that goes wrong before the provider takes the contact ends in `failed` (never a throw), so the
 * caller can refund it. Once the provider has taken it, it counts as placed: it is never refunded or sent twice.
 */
export async function deliver(
  db: Db,
  providers: Providers,
  pharmacy: Pharmacy,
  headsUp: Pick<HeadsUp, "id" | "script" | "idem_key" | "pharmacy_id"> & { channel: Channel },
  phone: string,
): Promise<Delivery> {
  let convId: string | null = null;
  let ref: string;
  try {
    const text = opener(headsUp.script, headsUp.channel, pharmacy.name, patientLangFor(headsUp.channel));
    const { data: conv, error } = await db
      .from("conversation")
      .insert({
        pharmacy_id: pharmacy.id,
        channel: headsUp.channel,
        direction: "outbound",
        heads_up_id: headsUp.id,
        peer_hash: peerHash(phone),
        turns: headsUp.channel === "whatsapp" ? [{ role: "assistant", text }] : null,
      })
      .select("id")
      .single();
    fail("conversation insert", error);
    convId = conv.id;

    if (headsUp.channel === "voice") {
      ref = await providers.placeCall({
        to: phone,
        variables: {
          opener: text,
          pharmacy_name: pharmacy.name,
          pharmacy_info: pharmacyInfo(pharmacy),
          options: optionsBrief(headsUp.script, patientLangFor("voice")),
          voicemail_message: voicemailMessage(pharmacy.name, patientLangFor("voice")),
          caller_phone: phone, // the request_callback tool needs it; ElevenLabs refuses the call without it
          call_ref: conv.id,
        },
      });
    } else {
      // A demo number needs no line of the pharmacy's own: nothing is sent (demo.ts).
      if (!pharmacy.whatsapp_line && !isDemoNumber(phone)) throw new Error("the pharmacy has no WhatsApp line");
      ref = await providers.sendWhatsApp({ from: pharmacy.whatsapp_line ?? "", to: phone, body: text });
    }
  } catch (error) {
    logError(`heads_up ${headsUp.id} could not be placed`, error);
    if (convId) await db.from("conversation").update({ status: "closed", turns: null, closed_at: new Date().toISOString() }).eq("id", convId);
    await db.from("heads_up").update({ status: "failed" }).eq("id", headsUp.id);
    return { status: "failed", reason: error instanceof NotConfiguredError ? "not_configured" : "error" };
  }

  // A demo contact reached nobody, so no reply or call event will ever come: its conversation closes at once.
  const update = isDemoRef(ref) ? { provider_ref: ref, status: "closed", turns: null, closed_at: new Date().toISOString() } : { provider_ref: ref };
  const recorded = [
    (await db.from("conversation").update(update).eq("id", convId)).error,
    (await db.from("heads_up").update({ status: "placed", provider_ref: ref }).eq("id", headsUp.id)).error,
  ];
  for (const error of recorded) if (error) logError(`heads_up ${headsUp.id} was placed (${ref}) but not recorded`, error);
  return { status: "placed", ref };
}

/** The event log's words for a contact that failed: whether anything was sent, and why not. */
function failedWhy(kind: "call" | "message", reason: "not_configured" | "error"): string {
  if (reason === "not_configured") {
    return `${kind} not ${kind === "call" ? "placed" : "sent"}: nothing was sent, because this server is missing the ${kind === "call" ? "call" : "WhatsApp"} provider settings`;
  }
  return "could not be placed";
}

/**
 * Contacts every opted-in patient of `vnr` at this pharmacy with `script`. Safe to call twice: a contact is placed
 * once per patient, script and day. A contact that failed (credit returned) can be tried again the same day.
 */
export async function sendHeadsUp(
  db: Db,
  providers: Providers,
  pharmacy: Pharmacy,
  /**
   * Every patient is contacted on the channel they chose at the counter; no caller can change it (ARC-132).
   * `optinId` contacts that one patient only (the reminder a patient asked for, reminders.ts).
   */
  input: { vnr: string; script: Script; optinId?: number },
  /** `refused`: the script may not go out for this pack now (script-rule.ts). Nothing was written, charged or sent. */
): Promise<{ product: string; results: ContactResult[]; refused?: ScriptStop }> {
  const medicine = await medicineNames(db, input.vnr);
  if (!medicine) throw new Error(`no pack with vnr ${input.vnr}`);

  // A script that promises a pack goes out only when the shelf or the shortage list backs it (ARC-132). Checked
  // here, before any row or debit, so every caller passes it and a patient's slot for today stays free.
  if (input.script === "back_in_stock" || input.script === "set_aside") {
    const stop = scriptStop(input.script, await scriptState(db, pharmacy.id, input.vnr));
    if (stop) {
      await logEvent(db, pharmacy.id, `Heads-up not sent: ${SCRIPT_STOP_TEXT[stop]}`, { vnr: input.vnr, script: input.script, stop });
      return { product: medicine.label, results: [], refused: stop };
    }
  }

  const { data: optins, error } = await db
    .from("patient_optin")
    .select("id, phone, channel_pref, opted_in_at")
    .eq("pharmacy_id", pharmacy.id)
    .eq("vnr", input.vnr)
    .order("id");
  fail("opt-in lookup", error);

  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const today = dayStart.toISOString().slice(0, 10);
  const { count, error: countError } = await db
    .from("heads_up")
    .select("id", { count: "exact", head: true })
    .eq("pharmacy_id", pharmacy.id)
    .gte("created_at", dayStart.toISOString())
    // R7 caps contacts that went out. A blocked or failed one reached nobody (ARC-132).
    .not("status", "in", "(blocked,failed)");
  fail("daily count", countError);
  let sentToday = count ?? 0;

  const results: ContactResult[] = [];
  let outOfCredits = false;
  // ARC-96: bonus credits alone reach demo numbers only (contact-rule.ts).
  const paid = await paidForContact(db, pharmacy.id);

  for (const optin of ((optins ?? []) as OptIn[]).filter((o) => input.optinId === undefined || o.id === input.optinId)) {
    const channel = optin.channel_pref;
    // Stopped before any row or debit, so the patient's slot for today stays free for a later send.
    const stop = contactStop(optin.phone, { paid, dialCodes: config.dialCodes });
    if (stop) {
      results.push({ optin_id: optin.id, channel, status: "blocked", checks: [CONTACT_CHECKS[stop]] });
      continue;
    }
    // Once per patient, medicine, message and day; a double click or a second run changes nothing.
    // The demo rehearsal switch shortens that to a minute, for fictional numbers only (ARC-99).
    const slot = config.demoRepeat && isDemoNumber(optin.phone) ? new Date().toISOString().slice(0, 16) : today;
    const idem = `headsup:${pharmacy.id}:${input.vnr}:${optin.id}:${input.script}:${slot}`;
    const checks = checkOpener({
      opener: opener(input.script, channel, pharmacy.name, patientLangFor(channel)),
      optedInAt: optin.opted_in_at,
      medicineNames: medicine.names,
      sentToday,
      dailyCap: config.dailyCap,
    });
    if (outOfCredits) checks.push({ rule: "Credits", ok: false, note: "no credits left" });

    const insert = () =>
      db
        .from("heads_up")
        .insert({
          pharmacy_id: pharmacy.id,
          vnr: input.vnr,
          optin_id: optin.id,
          channel,
          script: input.script,
          status: passed(checks) ? "approved" : "blocked",
          rule_checks: checks,
          idem_key: idem,
        })
        .select("id")
        .single();
    let inserted = await insert();
    // A contact that failed earlier keeps its slot only until it is tried again (ARC-101).
    if (inserted.error?.code === "23505" && (await releaseFailed(db, idem))) inserted = await insert();
    const { data: row, error: insertError } = inserted;
    if (insertError?.code === "23505") {
      results.push({ optin_id: optin.id, channel, status: "duplicate", checks });
      continue;
    }
    fail("heads_up insert", insertError);
    // A contact stopped for credits gives its day slot back, so the same send works once credits are there (ARC-132).
    const blockedKey = `${idem}:blocked:${row.id}`;
    if (!passed(checks)) {
      if (outOfCredits) fail("heads_up release", (await db.from("heads_up").update({ idem_key: blockedKey }).eq("id", row.id)).error);
      results.push({ optin_id: optin.id, channel, status: "blocked", checks });
      continue;
    }

    // Keyed on the row: a retry of a failed contact is a new row and pays once more, after its refund.
    const debit = await db.rpc("debit_credit", { p_pharmacy: pharmacy.id, p_reason: "heads_up", p_idem: `${idem}:${row.id}`, p_ref: String(row.id) });
    fail("debit_credit", debit.error);
    if (debit.data === "insufficient") {
      outOfCredits = true;
      checks.push({ rule: "Credits", ok: false, note: "no credits left" });
      fail("heads_up release", (await db.from("heads_up").update({ status: "blocked", rule_checks: checks, idem_key: blockedKey }).eq("id", row.id)).error);
      results.push({ optin_id: optin.id, channel, status: "blocked", checks });
      continue;
    }

    const headsUp = { id: row.id as number, script: input.script, idem_key: idem, pharmacy_id: pharmacy.id, channel };
    let delivery: Delivery;
    try {
      delivery = await deliver(db, providers, pharmacy, headsUp, optin.phone);
    } catch (error) {
      // deliver does not throw by design; if it ever does, the credit still comes back.
      logError(`heads_up ${row.id} could not be placed`, error);
      delivery = { status: "failed", reason: "error" };
    }
    const kind = channel === "voice" ? "call" : "message";
    if (delivery.status === "placed") {
      sentToday++;
      const demo = isDemoRef(delivery.ref);
      await logEvent(db, pharmacy.id, `Heads-up ${kind} placed${demo ? " (demo: nothing sent)" : ""} · −1 credit`, {
        heads_up: row.id,
        script: input.script,
      });
      results.push({ optin_id: optin.id, channel, status: "placed", checks, ...(demo ? { demo } : {}) });
    } else {
      await release(db, headsUp, failedWhy(kind, delivery.reason));
      results.push({ optin_id: optin.id, channel, status: "failed", checks, reason: delivery.reason });
    }
  }

  return { product: medicine.label, results };
}
