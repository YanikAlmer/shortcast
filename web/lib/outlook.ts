// The outlook the forecast overview charts (lib/insights.ts). Pure, so it is tested without a database.

const DAY = 86_400_000;
export type OutlookPoint = { week: number; date: string; fimea: number; expected: number; lo: number; hi: number };

/**
 * Today's active shortages, week by week for 12 weeks: how many are still short if every announced return date holds
 * (Fimea's line), and how many we expect still short from the slip forecast (derived). A shortage counts 1 until its
 * announced date; after it, the chance it slips until the date it would come back if it slips, then 0. One that is
 * already past its date, or has none, stays short. The band is ±1.96 σ of that sum of independent chances.
 */
export function outlookOf(rows: { end: string | null; p: number | null; eis: string | null }[], today: Date, weeks = 12): OutlookPoint[] {
  const t0 = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Array.from({ length: weeks + 1 }, (_, k) => {
    const t = t0 + k * 7 * DAY;
    let fimea = 0, expected = 0, variance = 0;
    for (const r of rows) {
      const end = r.end ? Date.parse(r.end) : null;
      const overdue = end != null && end <= t0;
      if (end == null || end > t || overdue) { fimea += overdue && k > 0 ? 0 : 1; expected += 1; continue; }
      const eis = r.eis ? Date.parse(r.eis) : null;
      if (r.p != null && eis != null && eis > t) { expected += r.p; variance += r.p * (1 - r.p); }
    }
    const sd = 1.96 * Math.sqrt(variance);
    return { week: k, date: new Date(t).toISOString().slice(0, 10), fimea, expected, lo: Math.max(fimea, expected - sd), hi: expected + sd };
  });
}
