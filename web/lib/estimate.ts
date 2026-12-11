// Which stored slip forecast and which return-date readings still describe the shortage of today (ARC-117).
// A slip row is computed against the official end date of its run day. When Fimea moves that date, or the run is
// old, the row answers a question nobody asks any more: the page then shows Fimea's date until a new run is
// published. The SQL twins (slipCurrentSql and inEpisodeSql in lib/data.ts) say the same; a test checks they agree.

// 14, not 7 (coordinator at review, 9 Dec): the slip model is republished by hand (make slip-publish, ARC-24), and with
// 7 every estimate of the 3 Dec run would have gone on 11 Dec. The date-moved check is the one that catches a row
// answering the wrong question; the age limit only stops a forgotten run, and the page prints the run date.
export const SLIP_MAX_AGE_DAYS = 14;

export type SlipState = "current" | "abstained" | "moved" | "old";

const DAY = 86_400_000;
const day = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/** Whether a stored slip row may be shown and acted on today, and if not, why. */
export function slipState(
  slip: { abstained: boolean; officialEnd: string | null; asOf: Date | string },
  shortageEnd: Date | string | null,
  today: string,
): SlipState {
  if (slip.abstained) return "abstained";
  const now = day(shortageEnd);
  if (!slip.officialEnd || !now || slip.officialEnd.slice(0, 10) !== now) return "moved";
  return Date.parse(today) - Date.parse(day(slip.asOf)!) > SLIP_MAX_AGE_DAYS * DAY ? "old" : "current";
}

/** True when a reading belongs to the current shortage of the pack. An end before the current start is an earlier
 *  shortage, and so is a reading seen before the current start that names an earlier start. A different start alone
 *  is not enough: Fimea revises the start of the same shortage. Without a known start every reading stays. */
export function inEpisode(
  r: { observed_at: Date | string; start_date: Date | string | null; end_date: Date | string | null },
  shortageStart: Date | string | null,
): boolean {
  const start = day(shortageStart);
  if (!start) return true;
  const end = day(r.end_date), began = day(r.start_date), seen = day(r.observed_at)!;
  if (end && end < start) return false;
  return !(began && began < start && seen < start);
}
