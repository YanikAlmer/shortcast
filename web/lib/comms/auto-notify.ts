// Automatic Heads-up: when the pharmacy chose "automatic" on the settings page, a
// shortage starting or ending for a medicine with opted-in patients sends the
// Heads-up without the pharmacist pressing anything. Same scripts, rules, credits
// and idempotency as a manual send (sendHeadsUp).
//
// Nobody reads these messages before they leave, so the run sends only what the pharmacy's
// own shelf count backs, and only on a day whose shortage list is believable (ARC-132):
//   - "back in stock" for an ended shortage needs a shelf count above 0;
//   - "set aside" for a new or reopened shortage needs a count that covers every opted-in
//     patient of that pack, since each of them is promised one;
//   - the change must still be true in today's list, and its day must not be a cut list
//     (list-check.ts);
//   - each patient is contacted on the channel they chose, between 09:00 and 18:00 at the
//     pharmacy (contact-hours.ts).
// A change that sends nothing writes one event line, so the pharmacist can send by hand.
//
// One failure stays where it is: every change is tried on its own and the cursor moves past
// it at once, so tomorrow's run cannot repeat today's messages, and every pharmacy is run
// on its own, so one cannot keep the others from being reached.

import { logError } from "@/lib/log-error";
import type { Db } from "@/lib/supabase/admin";
import { PHARMACY_COLUMNS, type Pharmacy } from "@/lib/supabase/pharmacy";
import { inContactHours, timeZoneOf } from "./contact-hours";
import { sendHeadsUp, type ContactResult } from "./heads-up";
import { listCut, listDay } from "./list-check";
import type { Providers } from "./providers";
import type { Script } from "./scripts";
import { logEvent } from "./tools";

/**
 * `auto_call` and `auto_text` both mean "automatic" since ARC-132: the channel is each patient's
 * own choice, not the mode's. Both values stay because the column's check (migration 0015) and
 * stored rows have them; the settings page offers one automatic option.
 */
export const NOTIFY_MODES = ["manual", "auto_call", "auto_text"] as const;
export type NotifyMode = (typeof NOTIFY_MODES)[number];

export function isNotifyMode(value: unknown): value is NotifyMode {
  return typeof value === "string" && (NOTIFY_MODES as readonly string[]).includes(value);
}

/** The value the settings page stores for "automatic": the one already stored, else `auto_call`. */
export function automaticMode(current: NotifyMode): NotifyMode {
  return current === "manual" ? "auto_call" : current;
}

/** What the run knows about one pack at one pharmacy. */
export type Shelf = {
  /** The pharmacy's shelf count; null when there is none. */
  onHand: number | null;
  /** Opted-in patients of this pack at this pharmacy. */
  patients: number;
};

/**
 * The script an automatic run sends for one change in Fimea's shortage list, or null.
 * Both scripts promise a pack, so both need the shelf: the end of a shortage only says the
 * pack left Fimea's file, not that it is on this shelf, and "set aside" promises one pack to
 * each patient. Anything that needs a pharmacist's judgement (a moved date, an alternative,
 * a new prescription) stays manual.
 */
export function autoScript(kind: string, shelf: Shelf): Script | null {
  const onHand = shelf.onHand ?? 0;
  if (kind === "resolved") return onHand > 0 ? "back_in_stock" : null;
  if (kind === "new" || kind === "reopened") return shelf.patients > 0 && onHand >= shelf.patients ? "set_aside" : null;
  return null;
}

export type AutoSend = { vnr: string; kind: string; script: Script; results: ContactResult[] };

/** Why a change with opted-in patients sent nothing. */
export type AutoSkipReason = "list_cut" | "unknown_pack" | "list_changed" | "no_stock" | "not_covered" | "refused" | "error";
export type AutoSkip = { vnr: string; kind: string; why: AutoSkipReason };

export type AutoRun = {
  pharmacy: string;
  sent: AutoSend[];
  skipped: AutoSkip[];
  /** Outside 09:00 to 18:00 at the pharmacy: nothing was looked at, the changes wait for the next run. */
  held?: "quiet_hours";
  /** The run for this pharmacy stopped on an error; what it had sent is in `sent`, and its cursor is past that. */
  failed?: boolean;
};

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/** Where the automatic run starts: only changes after this moment, never the backlog. */
export async function latestChangeId(db: Db): Promise<number> {
  const { data, error } = await db.from("shortage_change").select("id").order("id", { ascending: false }).limit(1);
  fail("shortage_change lookup", error);
  return Number(data?.[0]?.id ?? 0);
}

type Change = { id: number; vnr: string; kind: string; seen_on: string };
type Row = Pharmacy & { notify_mode: NotifyMode; notify_cursor: number | null };

/** The changes an automatic run can act on. Date moves need the pharmacist. */
const ACTED_ON = ["resolved", "new", "reopened"];

const count = (n: number | null) => (n === null ? "no shelf count is on file" : `the shelf count is ${n}`);

/** The event line for a change that sent nothing, so the pharmacist knows to look at it. */
function skipLine(why: AutoSkipReason, change: Change, label: string, shelf: Shelf): string {
  const what = `Automatic Heads-up not sent for ${label}`;
  switch (why) {
    case "list_cut":
      return `${what}: the official shortage list of ${change.seen_on} looks incomplete, so its changes are not acted on`;
    case "unknown_pack":
      return `${what}: this pack number is not in the medicine register`;
    case "list_changed":
      return `${what}: the list has changed again since this change was seen`;
    case "no_stock":
      return `${what}: the shortage has ended, but ${count(shelf.onHand)}. Send "in stock again" yourself once a pack is on the shelf`;
    case "not_covered":
      return `${what}: a shortage has started, but ${count(shelf.onHand)} and ${shelf.patients} patient(s) opted in. "Set aside" promises each of them a pack`;
    case "refused":
      return `${what}: the shelf or the list changed while it was being sent`;
    case "error":
      return `${what}: an error stopped it. Check the latest contacts on the pack's page before sending by hand`;
  }
}

/**
 * Sends what the new shortage changes call for, for every pharmacy in an automatic
 * mode (or only `pharmacyId`), and moves each pharmacy's cursor past what it handled.
 * `now` decides the contact hours; the tests set it.
 */
export async function runAutoNotify(db: Db, providers: Providers, opts: { pharmacyId?: string; now?: Date } = {}): Promise<AutoRun[]> {
  let query = db.from("pharmacy").select(`${PHARMACY_COLUMNS}, notify_mode, notify_cursor`).neq("notify_mode", "manual");
  if (opts.pharmacyId) query = query.eq("id", opts.pharmacyId);
  const { data: pharmacies, error } = await query;
  fail("pharmacy lookup", error);

  const now = opts.now ?? new Date();
  // Whether a day's list is cut is the same for every pharmacy: looked up once per run.
  const days = new Map<string, Promise<boolean>>();
  const cut = (date: string) => {
    if (!days.has(date)) days.set(date, listDay(db, date).then((day) => listCut(day)));
    return days.get(date)!;
  };

  const out: AutoRun[] = [];
  for (const row of (pharmacies ?? []) as Row[]) {
    const run: AutoRun = { pharmacy: row.id, sent: [], skipped: [] };
    try {
      await runPharmacy(db, providers, row, now, cut, run);
    } catch (e) {
      // This pharmacy stops here; the others are still run.
      logError(`automatic Heads-up for pharmacy ${row.id} stopped`, e);
      run.failed = true;
    }
    out.push(run);
  }
  return out;
}

async function runPharmacy(db: Db, providers: Providers, row: Row, now: Date, cut: (date: string) => Promise<boolean>, run: AutoRun): Promise<void> {
  const moveCursor = async (id: number) => fail("cursor update", (await db.from("pharmacy").update({ notify_cursor: id }).eq("id", row.id)).error);
  if (row.notify_cursor == null) {
    // Switched on without a starting point: start from now.
    await moveCursor(await latestChangeId(db));
    return;
  }
  // Outside contact hours nothing is read and the cursor stays, so the next run inside them finds the same changes.
  if (!inContactHours(now, timeZoneOf(row))) {
    run.held = "quiet_hours";
    return;
  }

  const { data, error: changeError } = await db.from("shortage_change").select("id, vnr, kind, seen_on").gt("id", row.notify_cursor).order("id").limit(500);
  fail("shortage_change lookup", changeError);
  const changes = (data ?? []) as Change[];
  if (!changes.length) return;

  const { data: optins, error: optinError } = await db.from("patient_optin").select("vnr").eq("pharmacy_id", row.id).in("vnr", [...new Set(changes.map((c) => c.vnr))]);
  fail("opt-in lookup", optinError);
  const patients = new Map<string, number>();
  for (const o of optins ?? []) patients.set(o.vnr as string, (patients.get(o.vnr as string) ?? 0) + 1);
  const acted = changes.filter((c) => patients.has(c.vnr) && ACTED_ON.includes(c.kind));

  const onHand = new Map<string, number | null>();
  const labels = new Map<string, string>();
  const short = new Set<string>();
  if (acted.length) {
    const vnrs = [...new Set(acted.map((c) => c.vnr))];
    const [shelf, packs, shortages] = await Promise.all([
      db.from("watchlist_item").select("vnr, on_hand").eq("pharmacy_id", row.id).in("vnr", vnrs),
      db.from("pack").select("vnr, product(name)").in("vnr", vnrs),
      db.from("shortage_current").select("vnr, active").in("vnr", vnrs),
    ]);
    fail("watchlist lookup", shelf.error);
    fail("pack lookup", packs.error);
    fail("shortage lookup", shortages.error);
    for (const w of shelf.data ?? []) onHand.set(w.vnr as string, w.on_hand as number | null);
    for (const p of packs.data ?? []) {
      const product = (Array.isArray(p.product) ? p.product[0] : p.product) as { name: string } | null;
      labels.set(p.vnr as string, product?.name ?? (p.vnr as string));
    }
    for (const s of shortages.data ?? []) if (s.active) short.add(s.vnr as string);
  }

  const pharmacy: Pharmacy = { id: row.id, name: row.name, voice_line: row.voice_line, whatsapp_line: row.whatsapp_line, opening_hours: row.opening_hours, info: row.info };
  const cutDaysLogged = new Set<string>();
  for (const change of acted) {
    const shelf: Shelf = { onHand: onHand.get(change.vnr) ?? null, patients: patients.get(change.vnr) ?? 0 };
    // The pack number goes with the name: one product has several packs, and only this one changed.
    const label = labels.has(change.vnr) ? `${labels.get(change.vnr)} (pack ${change.vnr})` : `pack ${change.vnr}`;
    const skip = async (why: AutoSkipReason, line = true) => {
      run.skipped.push({ vnr: change.vnr, kind: change.kind, why });
      if (line) await logEvent(db, row.id, skipLine(why, change, label, shelf), { vnr: change.vnr, change: change.id, kind: change.kind, why });
    };
    try {
      const script = autoScript(change.kind, shelf);
      if (await cut(change.seen_on)) {
        // One line per day, not one per pack: a cut list can hold hundreds of changes.
        await skip("list_cut", !cutDaysLogged.has(change.seen_on));
        cutDaysLogged.add(change.seen_on);
      } else if (!labels.has(change.vnr)) {
        await skip("unknown_pack");
      } else if ((change.kind === "resolved") === short.has(change.vnr)) {
        // Held back or seen late: an ended shortage that is on the list again, or a started one that is off it.
        await skip("list_changed");
      } else if (!script) {
        await skip(change.kind === "resolved" ? "no_stock" : "not_covered");
      } else {
        const { results, refused } = await sendHeadsUp(db, providers, pharmacy, { vnr: change.vnr, script });
        if (refused) {
          // sendHeadsUp has written its own line with the reason.
          await skip("refused", false);
        } else {
          run.sent.push({ vnr: change.vnr, kind: change.kind, script, results });
          const missed = results.filter((r) => r.status === "blocked" || r.status === "failed").length;
          if (missed > 0) {
            // The cursor moves on, so these patients are not tried again by a later run: the pharmacist is told.
            await logEvent(db, row.id, `Automatic Heads-up for ${label}: ${missed} of ${results.length} patient(s) were not contacted. Send it from the pack's page once the cause is cleared`, {
              vnr: change.vnr,
              change: change.id,
              script,
            });
          }
        }
      }
    } catch (e) {
      logError(`automatic Heads-up for pharmacy ${row.id}, change ${change.id} failed`, e);
      try {
        await skip("error");
      } catch (logErr) {
        logError(`automatic Heads-up for pharmacy ${row.id}, change ${change.id} could not log error`, logErr);
      }
    }
    // Past this change at once, whatever happened: a later failure must not make the next run send it again.
    await moveCursor(change.id);
  }
  // Changes without opted-in patients have nothing to repeat, so one move at the end covers them.
  const last = changes[changes.length - 1].id;
  if (!acted.length || acted[acted.length - 1].id !== last) await moveCursor(last);
}
