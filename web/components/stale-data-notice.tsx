import { fill } from "@/lib/i18n";
import { staleDays } from "@/lib/freshness";

// The notice on the Swiss stock-up list and plan page when the BWL snapshot behind them is old (ARC-136). It renders
// nothing while the data is fresh. `text` takes {date} and {n}; each page passes its own words.

export function StaleDataNotice({ snapshot, title, text, locale, now }: {
  snapshot: string | null | undefined; title: string; text: string; locale: string; now?: Date;
}) {
  const n = staleDays(snapshot, now);
  if (n === null || !snapshot) return null;
  const date = new Date(`${snapshot.slice(0, 10)}T00:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div role="note" className="panel p-4 text-[14px]" style={{ boxShadow: "inset 0 0 0 1px var(--c-high)" }}>
      <p className="cap" style={{ color: "var(--c-high)" }}>{title}</p>
      <p className="mt-1">{fill(text, { date, n })}</p>
    </div>
  );
}
