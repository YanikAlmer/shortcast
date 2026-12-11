// Real rows from the team database on 9 Dec 2026 (read-only, ARC-117): slip run 18 (as of 3 Dec) against today's
// pack_index, and the return-date readings of four packs. Shared by the unit test and the SQL agreement test.
import type { SlipState } from "./estimate";

export const RUN_AS_OF = "2026-12-03";
export const TODAY = "2026-12-09";

export type SlipCase = {
  pack: string; vnr: string; shortageEnd: string; officialEnd: string; predictedEnd: string; probability: number;
  abstained: boolean; asOf: string; today: string; state: SlipState;
};

const row = (pack: string, vnr: string, shortageEnd: string, officialEnd: string, predictedEnd: string, probability: number, state: SlipState): SlipCase =>
  ({ pack, vnr, shortageEnd, officialEnd, predictedEnd, probability, abstained: false, asOf: RUN_AS_OF, today: TODAY, state });

export const SLIPS: SlipCase[] = [
  row("Diacomit 500 mg", "452133", "2027-03-31", "2026-12-31", "2026-12-31", 0.251, "moved"),
  row("Enalapril Krka 5 mg", "023716", "2026-12-10", "2027-05-06", "2027-05-06", 0.202, "moved"),
  row("Zumenon 2 mg", "524470", "2027-03-08", "2026-12-08", "2026-12-08", 0.098, "moved"),
  row("Febuxostat Krka 80 mg", "560982", "2027-04-15", "2027-01-14", "2027-01-14", 0.049, "moved"),
  row("Ketipinor 400 mg", "586049", "2027-05-24", "2027-05-24", "2028-01-31", 0.723, "current"),
  row("Accofil", "534589", "2026-12-08", "2026-12-08", "2026-12-08", 0.081, "current"),
  // The same Ketipinor row read on 11 Dec, eight days after its run, and the same row had the model abstained (R8).
  { ...row("Ketipinor 400 mg, 18 Dec", "586049", "2027-05-24", "2027-05-24", "2028-01-31", 0.723, "old"), today: "2026-12-18" },
  { ...row("Ketipinor 400 mg, 10 Dec", "586049", "2027-05-24", "2027-05-24", "2028-01-31", 0.723, "current"), today: "2026-12-10" },
  { ...row("Ketipinor 400 mg, abstained", "586049", "2027-05-24", "2027-05-24", "2028-01-31", 0.723, "abstained"), abstained: true },
];

export type Reading = { pack: string; observed_at: string; start_date: string | null; end_date: string | null; shortageStart: string; current: boolean };

const r = (pack: string, shortageStart: string, observed_at: string, start_date: string | null, end_date: string | null, current: boolean): Reading =>
  ({ pack, shortageStart, observed_at, start_date, end_date, current });

export const READINGS: Reading[] = [
  // Febuxostat Krka 80 mg (560982): the May readings are of the shortage that began 27 Mar 2026.
  r("560982", "2026-11-27", "2026-05-09T00:00:00Z", "2026-03-27", "2026-05-21", false),
  r("560982", "2026-11-27", "2026-05-09T00:00:00Z", "2026-03-27", "2026-05-21", false),
  r("560982", "2026-11-27", "2026-12-03T00:00:00Z", "2026-11-27", "2027-01-14", true),
  r("560982", "2026-11-27", "2026-12-03T12:00:00Z", "2026-11-27", "2027-01-14", true),
  r("560982", "2026-11-27", "2026-12-08T00:00:00Z", "2026-11-27", "2027-04-15", true),
  // 037398: a Time Machine copy from May of a shortage that began in Jan 2025 and was to end a week after today's began.
  r("037398", "2026-08-24", "2026-05-04T04:15:29Z", "2025-01-20", "2026-08-31", false),
  r("037398", "2026-08-24", "2026-12-08T00:00:00Z", "2026-08-24", "2027-04-30", true),
  // 037937 and 456852: Fimea revised the start of the same shortage. These readings stay.
  r("037937", "2026-12-07", "2026-12-03T00:00:00Z", "2026-12-14", "2027-01-29", true),
  r("456852", "2026-06-10", "2026-12-03T12:53:09Z", "2026-06-22", "2027-02-15", true),
  r("456852", "2026-06-10", "2026-05-11T06:33:44Z", null, null, true),
];
