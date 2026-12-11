// "Thank you. We'll remind you in a week." (see_doctor, key 2). The notify cron keeps that
// promise: an opt-in whose newest contact was answered "remind" seven or more days ago gets
// the same script once more, through sendHeadsUp and all its checks (opt-in still there,
// R12 opener rules, daily cap, paid credits, one contact per patient, script and day).
//
// Once per answer without a column of its own: the reminder is a new contact for that
// opt-in, so the "remind" answer is no longer its newest and is not picked up again. A
// reminder that was blocked or failed went nowhere, so the next run tries again.
//
// Two limits since ARC-132. A reminder leaves only between 09:00 and 18:00 at the pharmacy
// (contact-hours.ts); outside them it stays due for the next run. And a reminder that still
// has not gone out REMIND_GIVE_UP_DAYS after it was due is given up: the answer's result is
// rewritten, which takes it off the due list, and one event line says why.

import { logError } from "@/lib/log-error";
import type { Db } from "@/lib/supabase/admin";
import { PHARMACY_COLUMNS, type Pharmacy } from "@/lib/supabase/pharmacy";
import { inContactHours, timeZoneOf } from "./contact-hours";
import { sendHeadsUp, type ContactResult } from "./heads-up";
import { SCRIPT_STOP_TEXT, type ScriptStop } from "./script-rule";
import type { Providers } from "./providers";
import { optionByAction, type Script } from "./scripts";
import { logEvent } from "./tools";

export const REMIND_AFTER_DAYS = 7;
/** Days a due reminder is tried before it is given up. "In a week" that arrives a month later helps nobody. */
export const REMIND_GIVE_UP_DAYS = 7;

const DAY_MS = 86_400_000;
const REMIND = optionByAction("see_doctor", "remind")!;
const WANTS_REMINDER = REMIND.meaning;
/** What the pharmacist's screen shows for an answer whose reminder was given up. English, like every `meaning`. */
export const REMINDER_NOT_SENT = "Wanted a reminder in a week: it could not be sent";

/** A contact that went out or is going out. Blocked and failed ones reached nobody. */
const CONTACTED = ["approved", "placed", "answered", "no_answer"];

type Due = { id: number; pharmacy_id: string; vnr: string; optin_id: number; script: Script; answered_at: string };

export type ReminderSend = Due & {
  result: ContactResult | null;
  skipped?: "shortage_over" | "error" | "quiet_hours" | "refused";
  /** Why sendHeadsUp refused the script (script-rule.ts), when it did. */
  refused?: ScriptStop;
  /** Not sent and too old to try again: taken off the due list. */
  gaveUp?: boolean;
};

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/** The "remind" answers that are due: seven days old or more, and still the newest contact of their opt-in. */
export async function dueReminders(db: Db, opts: { now?: Date; pharmacyId?: string } = {}): Promise<Due[]> {
  const before = new Date((opts.now ?? new Date()).getTime() - REMIND_AFTER_DAYS * DAY_MS).toISOString();
  let query = db
    .from("heads_up")
    .select("id, pharmacy_id, vnr, optin_id, script, answered_at")
    .eq("status", "answered")
    .eq("result->>meaning", WANTS_REMINDER)
    .lte("answered_at", before)
    .not("optin_id", "is", null)
    .order("id")
    .limit(500);
  if (opts.pharmacyId) query = query.eq("pharmacy_id", opts.pharmacyId);
  const { data: answers, error } = await query;
  fail("reminder lookup", error);
  if (!answers?.length) return [];

  const optins = [...new Set(answers.map((a) => a.optin_id as number))];
  const { data: contacts, error: contactError } = await db.from("heads_up").select("id, optin_id").in("optin_id", optins).in("status", CONTACTED);
  fail("contact lookup", contactError);
  const newest = new Map<number, number>();
  for (const c of contacts ?? []) newest.set(c.optin_id as number, Math.max(newest.get(c.optin_id as number) ?? 0, c.id as number));
  return (answers as Due[]).filter((a) => newest.get(a.optin_id) === a.id);
}

/** Why a reminder did not go out, for the event line. */
function whyNot(send: ReminderSend): string {
  if (send.skipped === "shortage_over") return "the shortage has ended, so the message would no longer be true";
  if (send.skipped === "refused" && send.refused) return SCRIPT_STOP_TEXT[send.refused];
  if (send.skipped === "error" || !send.result) return "an error stopped it";
  const failed = send.result.checks.find((c) => !c.ok);
  if (send.result.status === "blocked") return `stopped by a rule (${failed?.note ?? failed?.rule ?? "no reason recorded"})`;
  if (send.result.status === "failed") return send.result.reason === "not_configured" ? "this server is missing the provider settings" : "the call or message could not be placed";
  return `the contact ended as ${send.result.status}`;
}

/**
 * Stops trying one reminder. The result is rewritten only while it still says "remind", so two runs side by side
 * write one event line between them.
 */
async function giveUp(db: Db, send: ReminderSend): Promise<boolean> {
  const { data, error } = await db
    .from("heads_up")
    .update({ result: { key: REMIND.key, meaning: REMINDER_NOT_SENT } })
    .eq("id", send.id)
    .eq("result->>meaning", WANTS_REMINDER)
    .select("id");
  fail("reminder give-up", error);
  if (!data?.length) return false;
  await logEvent(db, send.pharmacy_id, `Reminder given up after ${REMIND_GIVE_UP_DAYS} days of trying: ${whyNot(send)}. The patient asked for it and was not reminded`, {
    heads_up: send.id,
  });
  return true;
}

/**
 * Sends every due reminder. Each one is tried on its own: one that throws is logged and skipped, so it cannot stop
 * the others. `now` decides what is due and the contact hours; the tests set it.
 */
export async function runReminders(db: Db, providers: Providers, opts: { now?: Date; pharmacyId?: string } = {}): Promise<ReminderSend[]> {
  const now = opts.now ?? new Date();
  const due = await dueReminders(db, { ...opts, now });
  if (!due.length) return [];

  const ids = [...new Set(due.map((d) => d.pharmacy_id))];
  const vnrs = [...new Set(due.map((d) => d.vnr))];
  const [{ data: pharmacies, error }, { data: shortages, error: shortageError }] = await Promise.all([
    db.from("pharmacy").select(PHARMACY_COLUMNS).in("id", ids),
    db.from("shortage_current").select("vnr, active").in("vnr", vnrs),
  ]);
  fail("pharmacy lookup", error);
  fail("shortage lookup", shortageError);
  const byId = new Map(((pharmacies ?? []) as Pharmacy[]).map((p) => [p.id, p]));
  const short = new Set((shortages ?? []).filter((s) => s.active).map((s) => s.vnr as string));

  const out: ReminderSend[] = [];
  for (const d of due) {
    const pharmacy = byId.get(d.pharmacy_id);
    if (!pharmacy) continue;
    // Outside contact hours it stays due and is not counted as a try: the next run inside them sends it.
    if (!inContactHours(now, timeZoneOf(pharmacy))) {
      out.push({ ...d, result: null, skipped: "quiet_hours" });
      continue;
    }
    let send: ReminderSend;
    try {
      // see_doctor tells them the shortage goes on. Once it has ended that is no longer true,
      // and what to tell them instead is the pharmacist's choice (back_in_stock), not a repeat.
      if (!short.has(d.vnr)) {
        send = { ...d, result: null, skipped: "shortage_over" };
      } else {
        const { results, refused } = await sendHeadsUp(db, providers, pharmacy, { vnr: d.vnr, script: d.script, optinId: d.optin_id });
        send = refused ? { ...d, result: null, skipped: "refused", refused } : { ...d, result: results[0] ?? null };
        if (send.result?.status === "placed") {
          await logEvent(db, pharmacy.id, `Reminder sent: the patient asked for one ${REMIND_AFTER_DAYS} days ago`, { heads_up: d.id });
        }
      }
    } catch (e) {
      logError(`reminder for heads_up ${d.id} failed`, e);
      send = { ...d, result: null, skipped: "error" };
    }
    const tooOld = now.getTime() - new Date(d.answered_at).getTime() >= (REMIND_AFTER_DAYS + REMIND_GIVE_UP_DAYS) * DAY_MS;
    if (send.result?.status !== "placed" && tooOld) {
      try {
        send.gaveUp = await giveUp(db, send);
      } catch (e) {
        // Still due: the next run gives it up.
        logError(`reminder for heads_up ${d.id} could not be given up`, e);
      }
    }
    out.push(send);
  }
  return out;
}
