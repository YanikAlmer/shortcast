// Design B's timeline: one line per medicine across the coming months. A short medicine runs from today to Fimea's
// announced return date (solid), then on to the date it would come back if it slips (dashed, as strong as the chance);
// earlier announced dates are hollow dots, so a date that kept moving shows as a trail. A medicine that is not short
// carries its six-week shortage risk as a glow from today. The names stay put while the months scroll sideways.
// Rows from `keep` on fold under "Show n more" (components/show-more.tsx); the months are still worked out from every
// row, so opening the fold does not move the dates.
import Link from "next/link";
import { IconLock } from "@tabler/icons-react";
import type { DatePoint } from "@/lib/insights";
import { RiskMark } from "./parts";
import { Scroller } from "./scroller";

export type LineRow = {
  vnr: string; name: string; strength: string | null; short: boolean; locked: boolean;
  end: string | null; endIfSlips: string | null; predictedEnd: string | null; slip: number | null; onset: number | null; history: DatePoint[];
};
export type LineWords = {
  today: string; fimea: string; ours: string; ifSlips: string; later: string; chance: string; noDate: string; locked: string; earlier: string; short: string; scroll: string;
};

const DAY = 86_400_000;
const PX_PER_DAY = 1.5;

export function Timeline({ rows, today, words, locale, pc, level, keep = rows.length, hrefFor = (v) => `/app/pack/${v}` }: {
  keep?: number; rows: LineRow[]; today: string; words: LineWords; locale: string; pc: (p: number | null) => string; level: (n: string) => string; hrefFor?: (vnr: string) => string;
}) {
  // From a little before the oldest earlier date shown (a year back at most), so a date that kept moving shows its trail.
  const oldest = Math.min(...rows.flatMap((r) => r.history.map((h) => Date.parse(h.end))), Date.parse(today));
  const t0 = Math.max(Date.parse(today) - 400 * DAY, Math.min(Date.parse(today) - 45 * DAY, oldest - 30 * DAY));
  const dates = rows.flatMap((r) => [r.end, r.endIfSlips, r.predictedEnd, ...r.history.map((h) => h.end)]).filter(Boolean).map((d) => Date.parse(d!));
  const t1 = Math.min(Date.parse(today) + 760 * DAY, Math.max(Date.parse(today) + 330 * DAY, ...dates) + 40 * DAY);
  const width = Math.round(((t1 - t0) / DAY) * PX_PER_DAY);
  const x = (d: string | number) => `${(((typeof d === "number" ? d : Date.parse(d)) - t0) / (t1 - t0)) * 100}%`;
  const months: { t: number; label: string; year: boolean }[] = [];
  for (let d = new Date(t0); d.getTime() < t1; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    const m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    if (m >= t0) months.push({ t: m, label: new Date(m).toLocaleDateString(locale, { month: "short", timeZone: "UTC" }), year: new Date(m).getUTCMonth() === 0 });
  }
  const fmt = (s: string) => new Date(s).toLocaleDateString(locale, { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });

  return (
    <div className="relative">
      {/* Opens a month before today, so what is coming is in view on a phone; the earlier trail is a scroll to the left. */}
      <Scroller start={(Date.parse(today) - 30 * DAY - t0) / (t1 - t0)} stick={128} label={words.scroll}>
        {/* Rows are flex lines, not grid cells: a sticky name can only travel inside its own box, and a grid cell is too small. */}
        <div style={{ minWidth: `calc(var(--tl-name, 168px) + ${width}px)`, ["--tl-w" as string]: `${width}px` }}>
          <div className="flex">
          <div className="sticky left-0 z-20 h-9 w-[var(--tl-name,168px)] shrink-0" style={{ background: "var(--tl-name-bg)" }} />
          <div className="relative h-9 min-w-[var(--tl-w)] flex-1 border-b border-line">
            {months.map((m) => (
              <span key={m.t} className={`tnum absolute top-2 -translate-x-1/2 text-[11.5px] ${m.year ? "font-bold text-ink" : "text-ink-3"}`} style={{ left: x(m.t) }}>
                {m.year ? new Date(m.t).getUTCFullYear() : m.label}
              </span>
            ))}
          </div>
          </div>

          {rows.map((r, i) => (
            <Row key={r.vnr} fold={i >= keep} r={r} x={x} today={today} words={words} fmt={fmt} pc={pc} level={level} href={hrefFor(r.vnr)} months={months} />
          ))}
        </div>
      </Scroller>
    </div>
  );
}

function Row({ r, x, today, words, fmt, pc, level, href, months, fold }: {
  fold?: boolean; r: LineRow; x: (d: string | number) => string; today: string; words: LineWords; fmt: (s: string) => string;
  pc: (p: number | null) => string; level: (n: string) => string; href: string; months: { t: number }[];
}) {
  const earlier = r.history.filter((h) => h.end !== r.end);
  // A label near the right end hangs to the left of its mark instead of running out of the track.
  const anchor = (d: string) => (parseFloat(x(d)) > 88 ? "-translate-x-[calc(100%-8px)]" : "-translate-x-1/2");
  const strength = r.slip ?? 0;
  return (
    <div className="flex" data-fold={fold ? "" : undefined}>
      <Link href={href} className="sticky left-0 z-10 flex min-h-[68px] w-[var(--tl-name,168px)] shrink-0 flex-col justify-center gap-0.5 border-b border-line pr-3 pl-3 hover:text-ice" style={{ background: "var(--tl-name-bg)" }}>
        <span className="truncate text-[14px] leading-tight font-semibold">{r.name}</span>
        <span className="truncate text-[12px] text-ink-3">{r.strength}</span>
        {r.locked ? <span className="inline-flex items-center gap-1 text-[12px] text-ink-3"><IconLock size={13} aria-hidden="true" />{words.locked}</span>
          : <RiskMark short={r.short} onset={r.onset} slip={r.slip} label={(n) => (r.short ? words.short : level(n))} />}
      </Link>
      <div className="relative min-h-[68px] min-w-[var(--tl-w)] flex-1 border-b border-line">
        {months.map((m) => <span key={m.t} aria-hidden="true" className="absolute inset-y-0 border-l border-line/60" style={{ left: x(m.t) }} />)}
        <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-[var(--tl-past)]" style={{ width: x(today) }} />
        <span aria-hidden="true" className="absolute inset-y-0 w-[2px] -translate-x-1/2 bg-ink shadow-[0_0_12px_rgba(255,255,255,.7)]" style={{ left: x(today) }} />

        {r.locked ? null : r.short ? (
          <>
            {r.end ? (
              <>
                <span className="ins-grow-x absolute top-[33px] h-[5px] rounded-full bg-ice" style={{ left: x(today), width: `calc(${x(r.end)} - ${x(today)})` }} />
                {r.endIfSlips && Date.parse(r.endIfSlips) > Date.parse(r.end) && (
                  <span className="absolute top-[34px] h-[3px] rounded-full"
                    style={{ left: x(r.end), width: `calc(${x(r.endIfSlips)} - ${x(r.end)})`, opacity: 0.35 + 0.65 * strength,
                      background: "repeating-linear-gradient(90deg,var(--c-critical) 0 7px,transparent 7px 12px)" }} />
                )}
                {earlier.length > 0 && (
                  <span aria-hidden="true" className="absolute top-[35px] h-px bg-ink-3/60"
                    style={{ left: x(earlier.reduce((a, h) => (h.end < a ? h.end : a), r.end)), width: `calc(${x(r.end)} - ${x(earlier.reduce((a, h) => (h.end < a ? h.end : a), r.end))})` }} />
                )}
                {earlier.map((h) => (
                  <span key={h.end}>
                    <span title={`${words.earlier}: ${fmt(h.end)}`} className="absolute top-[30px] size-[11px] -translate-x-1/2 rounded-full border-2 border-ink-3 bg-[var(--tl-ring)]" style={{ left: x(h.end) }} />
                    <span className="tnum absolute top-[46px] -translate-x-1/2 text-[11px] whitespace-nowrap text-ink-3" style={{ left: x(h.end) }}>{fmt(h.end)}</span>
                  </span>
                ))}
                <span title={`${words.fimea} ${fmt(r.end)}`} className="absolute top-[29px] size-[13px] -translate-x-1/2 rotate-45 rounded-[3px] bg-ice ring-2 ring-[var(--tl-ring)]" style={{ left: x(r.end) }} />
                <span className={`tnum absolute top-2 ${anchor(r.end)} rounded-md px-1 text-[11.5px] font-semibold whitespace-nowrap`} style={{ left: x(r.end), background: "var(--tl-label-bg)" }}>
                  {words.fimea} {fmt(r.end)}
                </span>
                {r.endIfSlips && Date.parse(r.endIfSlips) > Date.parse(r.end) && (
                  <>
                    <span title={`${words.ifSlips} ${fmt(r.endIfSlips)}`} className="absolute top-[29px] size-[13px] -translate-x-1/2 rounded-full bg-risk-critical ring-2 ring-[var(--tl-ring)]" style={{ left: x(r.endIfSlips), opacity: 0.45 + 0.55 * strength }} />
                    <span className={`tnum absolute top-[46px] ${anchor(r.endIfSlips)} rounded-md px-1 text-[11.5px] whitespace-nowrap text-ink-2`} style={{ left: x(r.endIfSlips), background: "var(--tl-label-bg)" }}>
                      <b className="text-risk-critical">{pc(r.slip)}</b> {words.ifSlips.toLowerCase()} {fmt(r.endIfSlips)}
                    </span>
                  </>
                )}
              </>
            ) : (
              <span className="absolute top-[26px] text-[12.5px] text-ink-2" style={{ left: `calc(${x(today)} + 10px)` }}>{words.noDate}</span>
            )}
          </>
        ) : r.onset != null ? (
          <>
            <span aria-hidden="true" className="absolute top-[24px] h-[24px] rounded-full"
              style={{ left: x(today), width: `calc(${x(Date.parse(today) + 42 * DAY)} - ${x(today)})`,
                background: `linear-gradient(90deg, color-mix(in srgb, var(--c-high) ${Math.round(Math.min(1, r.onset / 0.15) * 70 + 10)}%, transparent), transparent)` }} />
            <span className="tnum absolute top-[26px] text-[12.5px] whitespace-nowrap text-ink-2" style={{ left: `calc(${x(Date.parse(today) + 42 * DAY)} + 8px)` }}>
              {words.chance.replace("{p}", pc(r.onset))}
            </span>
          </>
        ) : null}
      </div>
    </div>
  );
}
