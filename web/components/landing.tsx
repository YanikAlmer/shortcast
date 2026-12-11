// Landing page pieces. Everything shown is today's data from the forecast tables, nothing illustrative.
import { GlassCard } from "@/components/liquid-glass/glass-card";
import { MedGlyph } from "@/components/med-glyph";
import { levelOf, riskScore } from "@/components/shelf/risk";
import { Bars } from "@/components/ui";
import type { MovingDate, OutlookRow } from "@/lib/data";

// How the landing's glass cards are tuned (documented props of the liquid-glass kit): its frosted card, tinted with the
// ultramarine of the painting's night sky, so the village and the northern light glow through in their own colours.
export const CARD_GLASS = { dark: { tintColor: "#0a1036" } };
const MOOD_OF: Record<string, string> = { critical: "storm", high: "storm", watch: "watch", low: "calm" };

const DAY = 86_400_000;
const fmt = (d: Date | string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) =>
  new Date(d).toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });
const pct = (p: number) => `${Math.round(p * 100)}%`;
// "quetiapine fumarate + x hydrochloride" → "quetiapine + x": the salt adds length, not meaning, on a landing page.
export const substance = (s: string) => s.toLowerCase().split(" + ").map((x) => x.split(" ")[0]).join(" + ");

function sentence(r: OutlookRow, asOf: Date) {
  if (r.shortage_active) {
    if (!r.shortage_end) return "No return date yet.";
    return r.slip != null ? `Due back ${fmt(r.shortage_end)}. ${pct(r.slip)} chance it comes later.` : `Due back ${fmt(r.shortage_end)}.`;
  }
  const by = fmt(new Date(new Date(asOf).getTime() + 42 * DAY), { day: "numeric", month: "short" });
  return `Not short today. ${pct(r.onset ?? 0)} chance of a shortage by ${by}.`;
}

/** Tonight's bulletin: the packs most at risk in Finland, one glass tile each, ranked. Pilvi takes the weather of the tile under the pointer. */
export function Bulletin({ rows, forecastAsOf }: { rows: OutlookRow[]; forecastAsOf: Date }) {
  if (rows.length === 0) {
    return <p className="panel mt-6 p-5 text-[15px] text-ink-2">Tonight&apos;s forecast is still running. Come back in the morning.</p>;
  }
  return (
    <ol className="mt-6 grid gap-3 lg:grid-cols-3">
      {rows.map((r, i) => {
        const lv = levelOf(riskScore({ shortage_active: r.shortage_active, onset: r.onset, slip: r.slip, abstained: false }));
        return (
          <li key={r.vnr} data-mood={lv ? MOOD_OF[lv.name.toLowerCase()] ?? "watch" : "calm"} className="flex">
            <GlassCard className="flex w-full flex-col rounded-[20px] p-4" blur={8} tint={0.72} optics={CARD_GLASS}>
              <div className="flex items-center justify-between gap-2">
                <span className="figure text-[34px] text-ink-3" aria-hidden="true">{i + 1}</span>
                {lv && (
                  <span className="flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: lv.color }}>
                    <Bars level={lv.name} color={lv.color} size={15} />{r.shortage_active ? "Short now" : `${lv.name} risk`}
                  </span>
                )}
              </div>
              <p className="mt-3 flex items-center gap-2.5">
                <MedGlyph form={r.form} size={36} />
                <span className="min-w-0">
                  <span className="block text-[15px] leading-tight font-semibold break-words">{r.name} {r.strength}</span>
                  {r.substance_names && <span className="block truncate text-[13px] text-ink-2">{substance(r.substance_names)}</span>}
                </span>
              </p>
              <p className="mt-3 border-t border-line pt-3 text-[13.5px] text-ink-2">{sentence(r, forecastAsOf)}</p>
            </GlassCard>
          </li>
        );
      })}
    </ol>
  );
}

// Each announced return date as a bar from the day a source first showed it to the date it promised,
// then our own estimate, dashed. The axis runs from the first sighting to just past the furthest date.
export function MovingDateChart({ m, today }: { m: MovingDate; today: Date }) {
  const ends = [...m.history.map((h) => +new Date(h.end)), m.predicted_end ? +new Date(m.predicted_end) : 0, +today];
  const t0 = +new Date(m.history[0].seen) - 20 * DAY;
  const t1 = Math.max(...ends) + 40 * DAY;
  const x = (d: Date | number | string) => `${(((+new Date(d)) - t0) / (t1 - t0)) * 100}%`;
  const years: number[] = [];
  for (let y = new Date(t0).getUTCFullYear() + 1; Date.UTC(y, 0, 1) < t1; y++) years.push(y);

  const rows = m.history.map((h, i) => ({ key: `h${i}`, from: h.seen, to: h.end, label: fmt(h.end), note: `first seen ${fmt(h.seen)}`, ours: false }));
  if (m.predicted_end) rows.push({ key: "est", from: today, to: m.predicted_end, label: fmt(m.predicted_end, { month: "short", year: "numeric" }), note: "we expect", ours: true });

  // Labels sit on a solid plate so the year lines never run through the text.
  const plate = "rounded-md bg-[#0b1230]";
  return (
    <figure className="min-w-0">
      <div className="relative pt-9 pb-8">
        {years.map((y) => (
          <div key={y} className="absolute inset-y-0 border-l border-dashed border-line-2" style={{ left: x(Date.UTC(y, 0, 1)) }}>
            <span className="tnum absolute bottom-0 left-1.5 font-mono text-xs text-ink-2">{y}</span>
          </div>
        ))}
        <div className="absolute inset-y-0 border-l-2 border-ink" style={{ left: x(today) }}>
          <span className={`${plate} absolute top-0 -translate-x-1/2 px-1.5 py-0.5 text-xs font-bold`}>Today</span>
        </div>
        <ol className="relative space-y-5">
          {rows.map((r) => {
            const right = (+new Date(r.to) - t0) / (t1 - t0) > 0.72;
            return (
              <li key={r.key} className="relative h-9">
                <span
                  className={`absolute top-4 h-1 rounded-full ${r.ours ? "bg-[repeating-linear-gradient(90deg,var(--c-critical)_0_6px,transparent_6px_10px)]" : "bg-ice"}`}
                  style={{ left: x(r.from), width: `calc(${x(r.to)} - ${x(r.from)})` }}
                />
                <span className={`absolute top-[11px] z-10 h-3 w-3 -translate-x-1/2 rounded-full ring-2 ring-[#0b1230] ${r.ours ? "bg-risk-critical" : "bg-ice"}`} style={{ left: x(r.to) }} />
                <span className={`${plate} absolute -top-2 px-1.5 py-0.5 text-sm whitespace-nowrap ${right ? "-translate-x-full -ml-3 text-right" : "ml-3"}`} style={{ left: x(r.to) }}>
                  <span className={`tnum font-bold ${r.ours ? "text-risk-critical" : ""}`}>{r.label}</span>
                  <span className={`text-ink-2 ${r.ours ? "" : "hidden sm:inline"}`}> {r.note}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      <figcaption className="mt-3 text-sm text-ink-2">
        <strong className="font-semibold text-ink">{m.name} {m.strength}</strong>{m.substance_names ? ` (${substance(m.substance_names)})` : ""}.
        Solid lines: each return date announced so far. Dashed line: when we expect it back.
        Chance the date moves again: {pct(m.slip)}.
      </figcaption>
    </figure>
  );
}
