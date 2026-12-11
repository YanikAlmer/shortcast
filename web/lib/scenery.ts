// Which landscape the public painting shows: the Finnish village under the polar sky, or the Swiss Alps. A visitor's
// choice on the landing, kept in a cookie so the next visit paints the right one from the first frame. It is only the
// scenery: the pharmacy's own country (lib/country.ts) is a different setting.
export const SCENERIES = ["fi", "ch"] as const;
export type Scenery = (typeof SCENERIES)[number];
export const SCENERY_COOKIE = "scenery";
export const isScenery = (v: unknown): v is Scenery => v === "fi" || v === "ch";
/** The cookie's value as a scenery; Finland when there is none. */
export const sceneryOf = (v: string | undefined): Scenery => (isScenery(v) ? v : "fi");
