// Is one day's shortage list believable? (ARC-132)
//
// "Resolved" in shortage_change only means the pack is no longer in Fimea's file. A short or
// empty file therefore reads as "every shortage ended", and the first full file after it reads
// as "every shortage started". Neither may reach a patient. The ingest has its own guard
// (ARC-120); this is the second line, at the place that sends.
//
// A day counts as cut when the packs that left the list that day, or the packs that came onto
// it, are more than LIST_CUT_SHARE of the packs that were short the day before. Both numbers
// come from rows the ingest already writes, so nothing new is stored.

import type { Db } from "@/lib/supabase/admin";

/**
 * 0.2: between 3 and 8 Dec 2026 (five days in one step) 34 of 709 active rows resolved and 32
 * appeared, under 5%. A file that lost a fifth of its rows in a day is not a normal day.
 */
export const LIST_CUT_SHARE = 0.2;

export type ListDay = {
  /** The day the changes were seen (`shortage_change.seen_on`, the snapshot's date). */
  date: string;
  /** Packs that were short in the snapshot before `date`; null when there is no earlier snapshot. */
  before: number | null;
  /** Packs that left the list on `date`. */
  resolved: number;
  /** Packs that came onto the list on `date` (new or reopened). */
  appeared: number;
};

/** True when that day's changes are not to be acted on. A day with nothing to compare against is not trusted either. */
export function listCut(day: Omit<ListDay, "date">, share: number = LIST_CUT_SHARE): boolean {
  if (day.resolved === 0 && day.appeared === 0) return false;
  if (!day.before) return true;
  return day.resolved > share * day.before || day.appeared > share * day.before;
}

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/** The numbers listCut needs for the changes seen on `date`. */
export async function listDay(db: Db, date: string): Promise<ListDay> {
  const changes = (kinds: string[]) => db.from("shortage_change").select("id", { count: "exact", head: true }).eq("seen_on", date).in("kind", kinds);
  const [previous, resolved, appeared] = await Promise.all([
    db.from("shortage_snapshot").select("snapshot_date").lt("snapshot_date", date).order("snapshot_date", { ascending: false }).limit(1),
    changes(["resolved"]),
    changes(["new", "reopened"]),
  ]);
  fail("snapshot lookup", previous.error);
  fail("change count", resolved.error);
  fail("change count", appeared.error);
  const day = previous.data?.[0]?.snapshot_date as string | undefined;
  let before: number | null = null;
  if (day) {
    const active = await db.from("shortage_snapshot").select("vnr", { count: "exact", head: true }).eq("snapshot_date", day).eq("active", true);
    fail("snapshot count", active.error);
    before = active.count ?? 0;
  }
  return { date, before, resolved: resolved.count ?? 0, appeared: appeared.count ?? 0 };
}

/** Whether today's list (the newest snapshot) is cut. With no snapshot at all nothing is known, which counts as cut. */
export async function newestListCut(db: Db): Promise<boolean> {
  const { data, error } = await db.from("shortage_snapshot").select("snapshot_date").order("snapshot_date", { ascending: false }).limit(1);
  fail("snapshot lookup", error);
  const date = data?.[0]?.snapshot_date as string | undefined;
  return date ? listCut(await listDay(db, date)) : true;
}
