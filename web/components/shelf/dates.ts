// Day and month, plus the year when it isn't this year: "6 Dec" but "15 Feb 2027".
// Without the year, "Fimea 15 Feb" next to "we expect 25 Oct" read as if the pack came back early.
export function dayMonth(locale: string) {
  const thisYear = new Date().getFullYear();
  return (d: Date | string | null | undefined) => {
    if (!d) return "";
    const x = new Date(d);
    return x.toLocaleDateString(locale, {
      day: "numeric", month: "short", timeZone: "Europe/Helsinki", ...(x.getFullYear() === thisYear ? {} : { year: "numeric" }),
    });
  };
}

/** Whole days from today (Helsinki) to an ISO date; negative when it has passed. */
export function daysUntil(iso: string) {
  const today = new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Helsinki" }));
  return Math.round((new Date(iso.slice(0, 10)).getTime() - today.getTime()) / 86_400_000);
}
