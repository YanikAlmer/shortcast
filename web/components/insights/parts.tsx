// Shared pieces of the forecast page (/app/insights). Server components: the marks are SVG
// stretched to their box (strokes do not scale), and every word and number is HTML beside them, so a phone shows type
// at its real size. Each chart has a title in the page and its numbers in a hover title or a visually hidden table.
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { IconLock, IconArrowRight } from "@tabler/icons-react";
import { GlassLayer, type GlassOptics } from "@/components/liquid-glass/glass-layer";
import { levelOf, riskScore } from "@/components/shelf/risk";
import { Bars } from "@/components/ui";

/** Night glass (A, B): the ultramarine of the painting's sky with a bright line inside the rim. Frost glass (C): snow white. */
export const NIGHT_GLASS: GlassOptics = { tintColor: "#0a1036", borderColor: "#ffffff", borderAlpha: 0.26, saturation: 1.35, dispersion: 0.25 };
export const FROST_GLASS: GlassOptics = { tintColor: "#ffffff", borderColor: "#ffffff", borderAlpha: 0.9, saturation: 1.2 };

/** A panel of liquid glass (components/liquid-glass, MIT). Until the glass draws, and without WebGL 2, `.ins-glass` frosts it in CSS. */
export function Glass({ children, className = "", optics = NIGHT_GLASS, tint = 0.66, blur = 10, as: Tag = "div", style }: {
  children: ReactNode; className?: string; optics?: GlassOptics; tint?: number; blur?: number; as?: "div" | "section" | "li" | "article"; style?: CSSProperties;
}) {
  return (
    <Tag data-glass-host="" className={`ins-glass ${className}`} style={style}>
      <GlassLayer material="clear" tint={tint} blur={blur} swell={false} optics={optics} />
      {children}
    </Tag>
  );
}

/** A small lock where a plan-only element stands, with the way to Plan & credits. The preview never holds real rows. */
export function LockedGlass({ title, text, cta, children }: { title: string; text: string; cta: string; children?: ReactNode }) {
  return (
    <div className="relative">
      {children && <div aria-hidden="true" inert className="pointer-events-none select-none opacity-60 blur-[3px]">{children}</div>}
      <div className={children ? "absolute inset-0 flex items-center justify-center p-4" : ""}>
        <div className="flex max-w-[44ch] items-start gap-3 rounded-[16px] bg-surface p-4 shadow-[0_14px_36px_-14px_rgba(3,6,20,.55),inset_0_0_0_1px_var(--line-2)]">
          <span className="tile size-9 shrink-0 rounded-[10px]"><IconLock size={18} aria-hidden="true" /></span>
          <div className="min-w-0">
            <p className="text-[15px] font-semibold">{title}</p>
            <p className="text-sm text-ink-2">{text}</p>
            <Link href="/app/billing" className="btn btn-sm mt-2.5">{cta}<IconArrowRight size={15} aria-hidden="true" /></Link>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Placeholder rows under a lock: grey bars only, no names and no numbers, so nothing locked can be read from them. */
export function GhostRows({ n = 5 }: { n?: number }) {
  return (
    <ul className="space-y-3 py-2">
      {Array.from({ length: n }, (_, i) => (
        <li key={i} className="flex items-center gap-3">
          <span className="size-8 rounded-full bg-raise-2" />
          <span className="h-3 rounded-full bg-raise-2" style={{ width: `${70 - i * 7}%` }} />
          <span className="ml-auto h-3 w-12 rounded-full bg-raise-2" />
        </li>
      ))}
    </ul>
  );
}

/** Risk chip from the shelf's own scale (components/shelf/risk.ts): rain bars and a word, never colour alone. */
export function RiskMark({ short, onset, slip, label }: { short: boolean; onset: number | null; slip: number | null; label: (lv: string) => string }) {
  const lv = levelOf(riskScore({ shortage_active: short, onset, slip, abstained: false }));
  if (!lv) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: lv.color }}>
      <Bars level={lv.name} color={lv.color} size={14} />{label(lv.name)}
    </span>
  );
}

/** A sparkline of monthly counts: thin bars, the last month marked. */
export function Spark({ values, label, className = "h-7 w-24" }: { values: number[]; label: string; className?: string }) {
  const max = Math.max(1, ...values);
  const bw = 100 / values.length;
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label={`${label}: ${values.join(", ")}`} className={className}>
      <line x1="0" x2="100" y1="29.5" y2="29.5" stroke="var(--line-2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      {values.map((v, i) => (
        <rect key={i} x={i * bw + bw * 0.18} width={bw * 0.64} y={29 - (v / max) * 27} height={Math.max(v ? 1.5 : 0, (v / max) * 27)} rx="1.2"
          fill={i === values.length - 1 ? "var(--ice)" : "var(--ink-3)"} opacity={i === values.length - 1 ? 1 : 0.55} className="ins-grow" />
      ))}
    </svg>
  );
}

/**
 * Columns with their labels as HTML under them. `values` and `labels` line up; `colors` per column (a CSS colour).
 * `note` is the column's title text for hover. Used for the probability distributions and the decile chart.
 */
export function Columns({ values, labels, colors, notes, height = 132, base, baseLabel }: {
  values: number[]; labels: string[]; colors: string[]; notes: string[]; height?: number; base?: number; baseLabel?: string;
}) {
  const max = Math.max(...values, base ?? 0, 1e-9);
  return (
    <div>
      <div className="relative" style={{ height }}>
        <div className="absolute inset-0 flex items-end gap-[3px] border-b border-line-2">
          {values.map((v, i) => (
            <div key={i} title={notes[i]} className="ins-grow h-full flex-1" style={{ animationDelay: `${i * 60}ms` }}>
              <div className="flex h-full flex-col justify-end">
                <div className="rounded-t-[4px]" style={{ height: `${Math.max(v > 0 ? 1.5 : 0, (v / max) * 100)}%`, background: colors[i] }} />
              </div>
            </div>
          ))}
        </div>
        {base != null && (
          <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-ink-2" style={{ bottom: `${(base / max) * 100}%` }}>
            <span className="absolute left-0 -top-5 rounded bg-surface/80 px-1 text-[11px] text-ink-2">{baseLabel}</span>
          </div>
        )}
      </div>
      <div className="mt-1.5 flex gap-[3px]">
        {labels.map((l, i) => <span key={i} className="tnum flex-1 truncate text-center text-[10.5px] text-ink-3">{l}</span>)}
      </div>
      <table className="sr-only"><tbody>{values.map((v, i) => <tr key={i}><td>{labels[i]}</td><td>{notes[i]}</td></tr>)}</tbody></table>
    </div>
  );
}

/** Weekly signal counts, past web under live, one stacked column per week. */
export function SignalWeeks({ weeks, words, locale, height = 120 }: {
  weeks: { week: string; n: number; tm: number }[]; words: { past: string; live: string }; locale: string; height?: number;
}) {
  const max = Math.max(1, ...weeks.map((w) => w.n));
  const label = (s: string) => new Date(s).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <div>
      <div className="mb-2 flex gap-4 text-[12.5px] text-ink-2">
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-violet" />{words.past}</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-ice" />{words.live}</span>
      </div>
      <div className="flex items-end gap-[2px] border-b border-line-2" style={{ height }}>
        {weeks.map((w, i) => (
          <div key={w.week} title={`${label(w.week)}: ${w.n} (${words.past} ${w.tm}, ${words.live} ${w.n - w.tm})`}
            className="ins-grow flex h-full flex-1 flex-col justify-end gap-[2px]" style={{ animationDelay: `${i * 25}ms` }}>
            {w.n - w.tm > 0 && <div className="rounded-t-[3px] bg-ice" style={{ height: `${((w.n - w.tm) / max) * 100}%` }} />}
            {w.tm > 0 && <div className={`bg-violet ${w.n - w.tm > 0 ? "" : "rounded-t-[3px]"}`} style={{ height: `${(w.tm / max) * 100}%` }} />}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[10.5px] text-ink-3 tnum">
        <span>{weeks[0] && label(weeks[0].week)}</span><span>{weeks.at(-1) && label(weeks.at(-1)!.week)}</span>
      </div>
      <table className="sr-only"><tbody>{weeks.map((w) => <tr key={w.week}><td>{label(w.week)}</td><td>{w.n}</td><td>{w.tm}</td></tr>)}</tbody></table>
    </div>
  );
}

/** The slip forecast's reliability: each band's average forecast against how often the date really slipped, dot size by count. */
export function Reliability({ points, words, height = 220 }: {
  points: { x: number; y: number; n: number }[]; words: { predicted: string; observed: string; perfect: string }; height?: number;
}) {
  const maxN = Math.max(1, ...points.map((p) => p.n));
  const pc = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <div className="grid grid-cols-[auto_1fr] gap-x-2">
      <span className="row-span-2 self-center text-[11px] text-ink-3 [writing-mode:vertical-rl] rotate-180">{words.observed}</span>
      <div className="relative" style={{ height }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
          {[0.25, 0.5, 0.75].map((t) => (
            <g key={t}>
              <line x1={t * 100} x2={t * 100} y1="0" y2="100" stroke="var(--line)" vectorEffect="non-scaling-stroke" />
              <line x1="0" x2="100" y1={100 - t * 100} y2={100 - t * 100} stroke="var(--line)" vectorEffect="non-scaling-stroke" />
            </g>
          ))}
          <rect x="0" y="0" width="100" height="100" fill="none" stroke="var(--line-2)" vectorEffect="non-scaling-stroke" />
          <line x1="0" y1="100" x2="100" y2="0" stroke="var(--ink-3)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
          <polyline points={points.map((p) => `${p.x * 100},${100 - p.y * 100}`).join(" ")} fill="none" stroke="var(--aurora-2)" strokeWidth="2" vectorEffect="non-scaling-stroke" className="ins-fade" />
        </svg>
        {points.map((p, i) => {
          const s = 10 + 14 * Math.sqrt(p.n / maxN);
          return (
            <span key={i} title={`${words.predicted} ${pc(p.x)} · ${words.observed} ${pc(p.y)} · n=${p.n}`}
              className="ins-fade absolute -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-surface"
              style={{ left: `${p.x * 100}%`, bottom: `${p.y * 100}%`, width: s, height: s, background: "var(--aurora-2)", animationDelay: `${300 + i * 120}ms` }} />
          );
        })}
        <span className="absolute top-1 right-1 text-[11px] text-ink-3">{words.perfect}</span>
      </div>
      <div className="mt-1 flex justify-between text-[10.5px] text-ink-3 tnum"><span>0%</span><span>{words.predicted}</span><span>100%</span></div>
      <table className="sr-only"><thead><tr><th>{words.predicted}</th><th>{words.observed}</th><th>n</th></tr></thead>
        <tbody>{points.map((p, i) => <tr key={i}><td>{pc(p.x)}</td><td>{pc(p.y)}</td><td>{p.n}</td></tr>)}</tbody></table>
    </div>
  );
}

/** A horizontal stacked bar of shares with its legend under it. */
export function ShareBar({ parts, locale }: { parts: { label: string; n: number; color: string }[]; locale: string }) {
  const total = parts.reduce((a, p) => a + p.n, 0) || 1;
  return (
    <div>
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-full">
        {parts.map((p) => <span key={p.label} title={`${p.label}: ${p.n}`} className="ins-fade h-full" style={{ width: `${(p.n / total) * 100}%`, background: p.color }} />)}
      </div>
      <ul className="mt-2.5 grid grid-cols-1 gap-x-4 gap-y-1 text-[12.5px] sm:grid-cols-2">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: p.color }} />
            <span className="min-w-0 truncate text-ink-2">{p.label}</span>
            <span className="tnum ml-auto font-semibold">{p.n.toLocaleString(locale)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Onset bins by the shelf's bands: grey under 2 %, then Low, Watch, High in their own colours. */
export const ONSET_BIN_LABELS = ["<1%", "1–2%", "2–3.5%", "3.5–6%", "6–12%", "12%+"];
export const ONSET_BIN_COLORS = ["var(--c-low)", "var(--c-low)", "var(--c-low)", "var(--c-watch)", "var(--c-high)", "var(--c-critical)"];
export const SLIP_BIN_LABELS = Array.from({ length: 10 }, (_, i) => `${i * 10}`);
export const slipColor = (i: number) => (i >= 5 ? "var(--c-critical)" : i >= 3 ? "var(--c-high)" : "var(--aurora-2)");
