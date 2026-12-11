// The country a pharmacy works in (table pharmacy_country, migration 0030). null means not chosen: the pharmacy then
// sees both countries' pages and the time zone follows the language, as before the setting existed.

import { timeZoneFor, type Lang } from "./i18n";

export const COUNTRIES = ["FI", "CH"] as const;
export type Country = (typeof COUNTRIES)[number];

export const isCountry = (s: unknown): s is Country => typeof s === "string" && (COUNTRIES as readonly string[]).includes(s);

/** The clock the app's times are shown in: the pharmacy's country, else the language's guess (timeZoneFor). */
export const zoneOf = (country: Country | null, lang: Lang): string =>
  country === "FI" ? "Europe/Helsinki" : country === "CH" ? "Europe/Zurich" : timeZoneFor(lang);

/** Whether a pharmacy sees the pages of a market. Not chosen sees both. */
export const sees = (country: Country | null, market: Country): boolean => country === null || country === market;

/** Where the app starts: a Swiss pharmacy has no Finnish start page, so it lands on its stock-up list. */
export const homeOf = (country: Country | null): string => (country === "CH" ? "/app/stockup" : "/app");

/** Only a preselection at sign-up: German is the Swiss pharmacies' language here, the rest are Finland's. */
export const guessCountry = (lang: Lang): Country => (lang === "de" ? "CH" : "FI");

/**
 * The places (nav items) a pharmacy sees. On a phone the Swiss places otherwise live only in the account menu; a
 * Swiss pharmacy would then have no bottom tabs, so for CH they all go into the tabs (menuOnPhone: false).
 */
export function placesFor<T extends { market: Country; menuOnPhone?: boolean }>(country: Country | null, items: T[]): T[] {
  const kept = items.filter((i) => sees(country, i.market));
  return country === "CH" ? kept.map((i) => ({ ...i, menuOnPhone: false })) : kept;
}
