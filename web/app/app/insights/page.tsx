import type { CSSProperties, ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { IconArrowRight, IconChevronDown, IconLock } from "@tabler/icons-react";
import { insightsPage, type InsightsPage } from "@/components/insights/context";
import { QualityTable, TopTable } from "@/components/insights/analyst";
import { OutlookChart } from "@/components/insights/outlook-chart";
import {
  Columns, Glass, GhostRows, LockedGlass, ONSET_BIN_COLORS, ONSET_BIN_LABELS, Reliability, SignalWeeks, ShareBar, SLIP_BIN_LABELS, slipColor,
} from "@/components/insights/parts";
import { Timeline, type LineRow, type LineWords } from "@/components/insights/timeline";
import type { GlassOptics } from "@/components/liquid-glass/glass-layer";
import { MotionToggle } from "@/components/motion";
import { Painting } from "@/components/scene/painting";
import { ShowMore } from "@/components/show-more";
import { DICTS } from "@/lib/i18n";
import { getLang } from "@/lib/session";
import { keepRows } from "@/lib/show-more";

// The forecast page: the painting at dawn, when what was short comes back. Each watched medicine is a line across the
// coming months: Fimea's announced return, the date it would come back if it slips, and the trail of dates announced
// before, with a key that says how to read them. The plan adds the same lines for the shortages across Finland most
// likely to come back late, and the medicines most likely to go short; then today's shortages week by week. Long
// lists fold after the rows that need action. The three lists of medicines are tabs of one card (?view=late|soon). The model's own checks (calibration, spread, data coverage) are for the
// curious, so they sit closed at the bottom.

export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].ins.title };
}

// Dawn glass: the violet of the morning sky with a warm line inside the rim.
const DAWN_GLASS: GlassOptics = { tintColor: "#17143f", borderColor: "#ffd9c4", borderAlpha: 0.32, saturation: 1.3, dispersion: 0.3 };
const TL_VARS = { "--tl-name-bg": "rgba(22, 21, 62, 0.94)", "--tl-label-bg": "rgba(20, 20, 58, 0.78)", "--tl-ring": "#16153f", "--tl-past": "rgba(255, 255, 255, 0.035)" } as CSSProperties;

export default async function ForecastPage({ searchParams }: PageProps<"/app/insights">) {
  const [ctx, sp] = await Promise.all([insightsPage(), searchParams]);
  // Three lists of medicines share one card: yours (the default), and across Finland the ones most likely to come back
  // late and most likely to go short. They overlap (a medicine you watch is often on the Finland lists too), so one
  // shows at a time, like the tabs on the order page.
  const view = sp.view === "late" || sp.view === "soon" ? sp.view : "mine";
  const { t, d, data, nf, pc, fill, locale, level, date } = ctx;
  const o = data.onset, s = data.slip;
  const words: LineWords = {
    today: t.tl.today, fimea: t.mine.fimea, ours: t.mine.ours, ifSlips: t.mine.ifSlips, later: t.mine.later, chance: t.mine.chance,
    noDate: t.mine.noDate, locked: t.mine.locked, earlier: t.mine.earlier, short: t.mine.short, scroll: t.tl.scroll,
  };
  // Short ones first, the most likely to slip on top; then the rest by shortage risk; locked ones last.
  const mine: LineRow[] = [...data.watched]
    .sort((a, b) => Number(a.locked) - Number(b.locked) || Number(b.short) - Number(a.short) || (b.slip ?? b.onset ?? 0) - (a.slip ?? a.onset ?? 0))
    .map((w) => ({ ...w }));
  const across: LineRow[] = (data.top?.slip ?? []).map((r) => ({
    vnr: r.vnr, name: r.name, strength: r.strength, short: true, locked: false, end: r.end, endIfSlips: r.endIfSlips,
    predictedEnd: null, slip: r.p, onset: null, history: r.history,
  }));
  // Short ones need action (they sort first, the locked ones last); the rest fold under "Show n more".
  const keepMine = keepRows(mine.length, mine.filter((w) => w.short && !w.locked).length);
  const keepAcross = keepRows(across.length);
  const keepOnset = keepRows(data.top?.onset.length ?? 0);
  const tabs: [typeof view, string, number | null][] = [
    ["mine", t.mine.title, mine.length],
    ["late", t.read.tabLate, data.top ? across.length : null],
    ["soon", t.read.tabSoon, data.top ? data.top.onset.length : null],
  ];
  const weeks = Math.round((data.onset?.horizonDays ?? 42) / 7);
  const stats = [
    { label: t.kpi.short, value: nf(data.counts.short), sub: t.kpi.shortSub },
    { label: t.kpi.slips, value: nf(data.slip?.likely), sub: fill(t.kpi.slipsSub, { n: nf(data.slip?.n) }) },
    { label: t.kpi.fresh, value: data.onset ? `≈${nf(data.onset.expectedNew)}` : "–", sub: data.onset ? fill(t.kpi.freshSub, { n: weeks, sd: nf(data.onset.sd) }) : "" },
    { label: t.kpi.watched, value: nf(data.counts.watched), sub: t.read.watchedSub },
  ];

  return (
    <div className="ins-night relative isolate -mx-4 -mt-5 min-h-[calc(100svh-56px)] px-4 pt-6 pb-12 [--tl-name:128px] sm:-mx-6 sm:px-6 sm:[--tl-name:190px] lg:-mt-7 lg:pt-10" style={TL_VARS}>
      <Painting stage="dawn" />

      <header className="grid gap-4 lg:grid-cols-[1fr_auto] lg:items-end">
        <div className="relative isolate">
          <div aria-hidden="true" className="sky-scrim" />
          <p className="cap on-sky">{t.title} · {fill(t.asOf, { date: date(data.today) })}</p>
          <h1 className="display on-sky mt-2 max-w-[16ch] text-[40px] sm:text-[56px] lg:text-[72px]">{t.read.title}</h1>
          <p className="on-sky mt-3 max-w-[56ch] text-[16px]">{t.read.lead}</p>
        </div>
        <div className="flex items-center gap-2">
          <MotionToggle labels={{ pause: d.ui.motionPause, play: d.ui.motionPlay }} className="icon-btn size-11 rounded-full bg-surface/70 shadow-[inset_0_0_0_1px_var(--line)]" />
        </div>
      </header>

      <Glass optics={DAWN_GLASS} className="mt-7 rounded-[26px] px-2 py-3 sm:rounded-full sm:px-4">
        <dl className="grid grid-cols-2 sm:grid-cols-4 sm:divide-x sm:divide-[var(--line)]">
          {stats.map((s) => (
            <div key={s.label} className="px-3 py-1.5 sm:px-5">
              <dt className="text-[12.5px] text-ink-2">{s.label}</dt>
              <dd><span className="figure text-[34px]">{s.value}</span>{s.sub && <span className="tnum block text-[12px] leading-snug text-ink-3">{s.sub}</span>}</dd>
            </div>
          ))}
        </dl>
      </Glass>

      <Glass as="section" optics={DAWN_GLASS} aria-labelledby="lists-h" className="mt-4 rounded-[28px] p-4 sm:p-6">
        <h2 id="lists-h" className="sr-only">{t.mine.title}</h2>
        <nav aria-label={t.mine.title} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <div className="seg seg-row">
            {tabs.map(([v, text, n]) => (
              <Link key={v} href={v === "mine" ? "/app/insights" : `/app/insights?view=${v}`} aria-current={v === view ? "page" : undefined} scroll={false}>
                {text} {n == null ? <IconLock size={14} aria-label={d.gate.locked} /> : <b className="tnum">{nf(n)}</b>}
              </Link>
            ))}
          </div>
        </nav>
        <p className="mt-4 max-w-[70ch] text-[14px] text-ink-2">{view === "mine" ? t.read.mineLead : view === "late" ? t.read.lateLead : t.read.onsetLead}</p>
        {view !== "soon" && (mine.length > 0 || view === "late") && <Key t={t} />}
        {view !== "soon" && <p className="mt-3 text-[12px] text-ink-3 sm:hidden">{t.tl.scroll} →</p>}
        <div className="mt-3">
          {view === "mine" ? (
            mine.length ? (
              <ShowMore more={mine.length - keepMine} words={d.grid}>
                <Timeline rows={mine} keep={keepMine} today={data.today} words={words} locale={locale} pc={pc} level={level} />
              </ShowMore>
            ) : (
              <div>
                <p className="text-[15px] text-ink-2">{t.mine.empty}</p>
                <Link href="/app/shelf?add=1" className="btn btn-sm mt-3">{t.mine.add}<IconArrowRight size={15} aria-hidden="true" /></Link>
              </div>
            )
          ) : !data.top ? <LockedGlass title={t.top.lockTitle} text={t.top.lockText} cta={t.top.cta}><GhostRows n={5} /></LockedGlass>
          : view === "late" ? (
            <ShowMore more={across.length - keepAcross} words={d.grid}>
              <Timeline rows={across} keep={keepAcross} today={data.today} words={words} locale={locale} pc={pc} level={level} />
            </ShowMore>
          ) : (
            <ShowMore more={data.top.onset.length - keepOnset} words={d.grid}>
              <TopTable rows={data.top.onset} keep={keepOnset} ctx={ctx} />
            </ShowMore>
          )}
        </div>
      </Glass>

      <div className="mt-4">
        <Panel title={t.outlook.title} lead={t.read.outlookLead}>
          <OutlookChart points={data.outlook} words={ctx.outlookWords} locale={locale} />
        </Panel>
      </div>

      <Glass as="section" optics={DAWN_GLASS} className="mt-4 rounded-[28px]">
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-4 sm:p-6 [&::-webkit-details-marker]:hidden">
            <span>
              <span className="block text-[17px] font-semibold">{t.read.checks}</span>
              <span className="block text-[13px] text-ink-2">{t.read.checksLead}</span>
            </span>
            <IconChevronDown size={20} aria-hidden="true" className="shrink-0 text-ink-2 transition-transform duration-150 group-open:rotate-180" />
          </summary>
          <div className="grid grid-cols-1 gap-x-8 gap-y-8 border-t border-line p-4 sm:p-6 lg:grid-cols-2">
            <Block title={t.calib.title}>
              <QualityTable ctx={ctx} />
              <Link href="/track-record" className="link mt-3 inline-block text-[13px]">{d.w.med.trackLink}</Link>
            </Block>
            {s && (
              <Block title={t.dist.slip} lead={t.calib.slipLead}>
                <Reliability points={s.calibration} words={t.calib} />
              </Block>
            )}
            {o && (
              <Block title={t.dist.onset} lead={t.calib.onsetLead}>
                <Columns values={o.calibration.map((c) => c.y)} labels={o.calibration.map((_, i) => String(i + 1))}
                  colors={o.calibration.map((_, i) => `color-mix(in srgb, var(--aurora-2) ${30 + i * 7}%, transparent)`)}
                  notes={o.calibration.map((c, i) => `${i + 1}/10: ${(c.y * 100).toFixed(1)}% (n=${c.n})`)} base={o.baseRate ?? undefined}
                  baseLabel={o.baseRate != null ? `${t.calib.base} ${(o.baseRate * 100).toFixed(1)}%` : undefined} height={172} />
                <p className="mt-1 flex justify-between text-[11px] text-ink-3"><span>{t.calib.lowest}</span><span>{t.calib.highest}</span></p>
              </Block>
            )}
            <Block title={t.dist.title} lead={t.dist.note}>
              {o && (
                <div>
                  <p className="text-[12.5px] font-medium text-ink-2">{t.dist.onset}</p>
                  <div className="mt-2"><Columns values={o.bins} labels={ONSET_BIN_LABELS} colors={ONSET_BIN_COLORS} notes={o.bins.map((n, i) => `${ONSET_BIN_LABELS[i]}: ${nf(n)}`)} height={64} /></div>
                </div>
              )}
              {s && (
                <div className="mt-4">
                  <p className="text-[12.5px] font-medium text-ink-2">{t.dist.slip}</p>
                  <div className="mt-2"><Columns values={s.bins} labels={SLIP_BIN_LABELS} colors={s.bins.map((_, i) => slipColor(i))} notes={s.bins.map((n, i) => `${i * 10}–${i * 10 + 10}%: ${nf(n)}`)} height={64} /></div>
                </div>
              )}
            </Block>
            <Block title={t.starts.title} lead={t.starts.lead}>
              <Columns values={data.startsByMonth.map((m) => m.n)}
                labels={data.startsByMonth.map((m) => new Date(`${m.month}-01`).toLocaleDateString(locale, { month: "short", timeZone: "UTC" }))}
                colors={data.startsByMonth.map(() => "var(--c-violet)")} notes={data.startsByMonth.map((m) => `${m.month}: ${m.n}`)} />
            </Block>
            <Block title={t.cover.title} lead={t.cover.lead}>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
                {dataTiles(ctx).map((k) => (
                  <div key={k.label} className="min-w-0">
                    <dt className="truncate text-[12px] text-ink-2">{k.label}</dt>
                    <dd className="tnum text-[22px] leading-tight font-semibold">{k.value}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-5 text-[12.5px] font-medium text-ink-2">{t.cover.sources}</p>
              <div className="mt-2">
                <ShareBar locale={locale} parts={data.sources.map((x) => ({ label: t.cover[x.source as keyof typeof t.cover] ?? x.source, n: x.n, color: SOURCE_COLOR[x.source] ?? "var(--ink-3)" }))} />
              </div>
              <p className="mt-5 text-[12.5px] font-medium text-ink-2">{t.signals.title}</p>
              <div className="mt-2"><SignalWeeks weeks={data.signalWeeks} words={t.signals} locale={locale} height={72} /></div>
              <p className="tnum mt-4 font-mono text-[11.5px] text-ink-3">
                {[data.register && `${t.kpi.register} ${data.register.batch}`, fill(t.run, { id: `${o?.run ?? "–"}/${s?.run ?? "–"}` })].filter(Boolean).join("  ·  ")}
              </p>
            </Block>
          </div>
        </details>
      </Glass>
    </div>
  );
}

const SOURCE_COLOR: Record<string, string> = {
  fimea_file: "var(--ink-3)", keenable_live: "var(--aurora-2)", keenable_stored: "var(--aurora-1)", keenable_timemachine: "var(--aurora-3)",
};

function dataTiles({ t, data, nf }: InsightsPage) {
  return [
    { label: t.kpi.products, value: nf(data.counts.products) },
    { label: t.kpi.packs, value: nf(data.counts.packs) },
    { label: t.kpi.signals, value: nf(data.counts.signals) },
    { label: t.kpi.obs, value: nf(data.counts.observations) },
  ];
}

function Panel({ title, lead, children, className = "" }: { title: string; lead?: string; children: ReactNode; className?: string }) {
  return (
    <Glass as="section" optics={DAWN_GLASS} className={`min-w-0 rounded-[28px] p-4 sm:p-6 ${className}`}>
      <h2 className="text-[17px] font-semibold">{title}</h2>
      {lead && <p className="text-[13px] text-ink-2">{lead}</p>}
      <div className="mt-4">{children}</div>
    </Glass>
  );
}

function Block({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {lead && <p className="text-[13px] text-ink-2">{lead}</p>}
      <div className="mt-3">{children}</div>
    </div>
  );
}

// How to read a line: each mark of the timeline with what it means.
function Key({ t }: { t: InsightsPage["t"] }) {
  const items: [ReactNode, string][] = [
    [<span key="s" className="h-[5px] w-5 rounded-full bg-ice" />, t.read.solid],
    [<span key="d" className="h-[3px] w-5 rounded-full" style={{ background: "repeating-linear-gradient(90deg,var(--c-critical) 0 5px,transparent 5px 8px)" }} />, t.read.dashed],
    [<span key="e" className="size-[11px] rounded-full border-2 border-ink-3" />, t.read.dots],
    [<span key="g" className="h-3 w-5 rounded-full" style={{ background: "linear-gradient(90deg, color-mix(in srgb, var(--c-high) 70%, transparent), transparent)" }} />, t.read.glow],
  ];
  return (
    <div className="mt-4 rounded-2xl bg-surface/40 p-3 shadow-[inset_0_0_0_1px_var(--line)] sm:p-4">
      <p className="text-[12.5px] font-semibold text-ink-2">{t.read.how}</p>
      <ul className="mt-2 grid gap-x-6 gap-y-2 text-[13px] text-ink-2 sm:grid-cols-2">
        {items.map(([mark, text]) => (
          <li key={text} className="flex items-start gap-2.5"><span className="mt-[7px] flex w-5 shrink-0 justify-center">{mark}</span><span>{text}</span></li>
        ))}
      </ul>
    </div>
  );
}
