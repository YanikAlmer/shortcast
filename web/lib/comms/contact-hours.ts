// Contacts nobody pressed a button for (the automatic Heads-up and the reminders) leave only
// between 09:00 and 18:00 at the pharmacy (ARC-132). Outside those hours nothing is sent and
// nothing is marked as seen, so the next run inside the window sends it. A send the pharmacist
// presses is not held back: they are at the counter and chose the moment.
//
// The window needs a run inside it. The notify cron runs once a day (web/vercel.json), so its
// hour must fall between 09:00 and 18:00 in Helsinki in both winter and summer time.

import type { Pharmacy } from "@/lib/supabase/pharmacy";
import { config } from "./config";

/** From 09:00, up to but not including 18:00, local time. */
export const CONTACT_HOURS = { from: 9, to: 18 } as const;

/**
 * The pharmacy table has no time zone and no country, and this adds no column. What exists is the
 * pharmacy's own phone line and, for the whole deployment, COMMS_COUNTRY (config.dialCodes). A
 * country not listed here gets Helsinki's time.
 */
const ZONE_BY_DIAL_CODE: Record<string, string> = { "+358": "Europe/Helsinki", "+41": "Europe/Zurich" };
export const DEFAULT_TIME_ZONE = "Europe/Helsinki";

export function timeZoneOf(pharmacy: Pick<Pharmacy, "voice_line">): string {
  const codes = Object.keys(ZONE_BY_DIAL_CODE);
  const own = codes.find((code) => pharmacy.voice_line?.startsWith(code));
  const deployment = codes.find((code) => config.dialCodes.includes(code));
  return ZONE_BY_DIAL_CODE[own ?? deployment ?? ""] ?? DEFAULT_TIME_ZONE;
}

/** The hour of day (0 to 23) at `now` in `timeZone`. */
export function localHour(now: Date, timeZone: string): number {
  return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone }).format(now));
}

export function inContactHours(now: Date, timeZone: string): boolean {
  const hour = localHour(now, timeZone);
  return hour >= CONTACT_HOURS.from && hour < CONTACT_HOURS.to;
}
