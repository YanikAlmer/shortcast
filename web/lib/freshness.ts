// How old the BWL snapshot behind a Swiss page is (ARC-136). Nothing schedules the stock-up run or the resolver's
// publish (tools/daily_status.py names the three jobs that are scheduled), so both pages can show data that is a week
// old while printing its date as if it were today's. docs/demo-switzerland.md has the order to refresh them in.

/** A snapshot older than this many days gets the notice. BWL's cube changes daily; three days covers a weekend. */
export const STALE_AFTER_DAYS = 3;

/** Whole days from the snapshot day (YYYY-MM-DD, read as a UTC day) to `now`'s UTC day; null if the date is unreadable. */
export function snapshotAgeDays(snapshot: string | null | undefined, now: Date = new Date()): number | null {
  if (!snapshot || !/^\d{4}-\d{2}-\d{2}/.test(snapshot)) return null;
  const day = Date.parse(`${snapshot.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(day)) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.floor((today - day) / 86_400_000);
}

/** The snapshot's age when the page should say the data is old, else null. */
export function staleDays(snapshot: string | null | undefined, now: Date = new Date()): number | null {
  const n = snapshotAgeDays(snapshot, now);
  return n !== null && n > STALE_AFTER_DAYS ? n : null;
}
