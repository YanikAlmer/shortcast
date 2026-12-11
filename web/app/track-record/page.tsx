import type { Metadata } from "next";
import Link from "next/link";
import { IconAlertTriangle, IconArrowRight, IconChevronRight } from "@tabler/icons-react";
import { CARD_GLASS } from "@/components/landing";
import { GlassCard } from "@/components/liquid-glass/glass-card";
import { Painting } from "@/components/scene/painting";
import { GlassNav, navLink, SiteChrome } from "@/components/site";
import { Logo } from "@/components/ui";
import { trackRecord } from "@/lib/data";
import { DICTS } from "@/lib/i18n";
import { getLang } from "@/lib/session";

export const dynamic = "force-dynamic";

// "How often are we right?": the three forecasts tested on what has already happened: will it go short, when is it
// really back, and will the illness wave grow (the one behind the order-by dates).
// Each forecast gets one answer in a sentence with a picture of the count, then the detail a sceptic asks for,
// and the test set-up behind a fold. Every figure is read from the model runs in the database; nothing is typed in.

type Stats = { positives: number; caught: number; recall_at_n: number | null; precision_at_n: number; median_days_before_fimea_notice: number | null; top_n: number };
type Metrics = { auc: number; auc_baseline: number; avg_precision: number; avg_precision_baseline: number; base_rate: number; test_cutoff: string;
  horizon_days: number; train_rows: number; train_positives: number; test_rows: number; signals_available: number; limitation: string;
  model: Stats; baseline: Stats; calibration: { decile: number; score: number; observed: number; n: number }[];
  // Written by pipeline/forecast_heavy.py (PR #4, Adrien; ranges and random list from commit b449faf). Older runs lack them.
  random?: { expected_caught: number }; ci95?: { auc?: [number, number]; auc_baseline?: [number, number]; hits?: [number, number] };
  selection?: { chosen: { model: string; features: string; history: number }; configurations: number };
  keenable_ablation?: Partial<Record<"all" | "no_keenable", { auc: number; top100_caught: number }>>;
  headline?: Headline };
// Seed-averaged over weekly test dates (ARC-90, docs/course/onset-headline.md). Only runs made after 8 Dec 2026 carry it.
type Headline = { n_dates: number; test_dates: [string, string]; top_n: number; auc_model: number; auc_rule: number;
  lift_model: number; lift_rule: number; ci95: { auc_model: [number, number]; auc_rule: [number, number]; lift_model: [number, number]; lift_rule: [number, number] } };
// Written by predict.publish (ARC-6, ARC-25): measured slips, substance-grouped backtest, calibration.
type SlipMetrics = {
  validation: string; caveats: string; scored: number; likely_to_slip: number;
  measured: { labelled_end_dates: number; slipped: number; products: number; median_slip_months: number;
    official_end_passed: number; official_end_passed_still_short: number; capture_gap_days: [number, number] };
  backtest: { brier: { model: number; base_rate: number; trust_the_date: number }; auc: number;
    flagged_likely_to_slip: number; precision_of_flags: number; recall_of_flags: number;
    end_date_mae_days: { model: number; trust_the_date: number; n: number } };
  calibration: { predicted: string; n: number; mean_predicted: number; observed: number }[];
};
const isSlip = (x: Record<string, unknown>): x is Record<string, unknown> & SlipMetrics => !!x.backtest && !!x.measured;
// Written by pipeline/forecast_surge.py (surge_model.backtest): walk-forward by season on THL's weekly lab-confirmed cases.
type SurgeScore = { n: number; alerts: number; caught: number; recall: number; precision: number; surge_events: number; mae_log_ratio: number };
type SurgeMetrics = {
  seasons: string; horizon_weeks: number;
  scores: Record<"model" | "growth_only" | "seasonal_naive" | "persistence", SurgeScore>;
  model_by_pathogen: Partial<Record<"flu" | "rsv" | "covid", SurgeScore>>;
  persistence_by_pathogen?: Partial<Record<"flu" | "rsv" | "covid", SurgeScore>>;
  unvalidated?: Record<string, { model: number; persistence: number }>;
  definitions?: { alert?: string; weeks?: string; target?: string; surge_event?: string };
};
const isSurge = (x: Record<string, unknown>): x is Record<string, unknown> & SurgeMetrics =>
  !!(x.scores as SurgeMetrics["scores"] | undefined)?.model && !!x.model_by_pathogen;
const p0 = (x: number) => `${Math.round(x * 100)}%`;
const p1 = (x: number) => `${(x * 100).toFixed(1)}%`;
const day = (d: Date | string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const glass = { blur: 8, tint: 0.74, optics: CARD_GLASS };

/** A share of a whole as a filled track, with the count written beside it. */
function Share({ part, whole, color = "var(--ice)" }: { part: number; whole: number; color?: string }) {
  return (
    <span aria-hidden="true" className="block h-2.5 w-full overflow-hidden rounded-full bg-raise-2">
      <span className="block h-full rounded-full" style={{ width: `${Math.max(1.5, Math.min(100, (part / whole) * 100))}%`, background: color }} />
    </span>
  );
}

/** The fold every section ends with: how the test was run, for the reader who wants to check it. */
function Method({ children }: { children: React.ReactNode }) {
  return (
    <details className="panel group mt-4">
      <summary className="flex min-h-[52px] items-center gap-2.5 px-5 text-[15px] font-semibold sm:px-6">
        <IconChevronRight size={17} aria-hidden="true" className="text-ink-2 transition-transform duration-150 group-open:rotate-90" />
        How this test was run
      </summary>
      <div className="border-t border-line p-5 sm:p-6">{children}</div>
    </details>
  );
}
const Facts = ({ rows }: { rows: [string, React.ReactNode][] }) => (
  <dl className="grid gap-x-10 text-sm sm:grid-cols-2">
    {rows.map(([k, v]) => (
      <div key={k} className="flex items-baseline justify-between gap-4 border-t border-line py-2.5">
        <dt className="text-ink-2">{k}</dt><dd className="tnum text-right font-semibold">{v}</dd>
      </div>
    ))}
  </dl>
);

/** Shortage rate in each tenth of the packs, lowest score to highest: a rising line, with the average rate drawn across it. */
function ScoreCurve({ m }: { m: Metrics }) {
  const pts = m.calibration;
  const top = Math.max(...pts.map((c) => c.observed), m.base_rate, 0.01) * 1.18;
  const W = 640, H = 220, L = 8, R = 8, T = 26, B = 30;
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(1, pts.length - 1);
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const line = pts.map((c, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(c.observed).toFixed(1)}`).join("");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" className="mt-4 h-auto w-full"
      aria-label={`Share of packs that went short, by tenth of the score from lowest to highest: ${pts.map((c) => p1(c.observed)).join(", ")}. Average for all packs: ${p1(m.base_rate)}.`}>
      <path d={`${line}L${x(pts.length - 1)} ${H - B}L${x(0)} ${H - B}Z`} fill="var(--ice)" opacity="0.14" />
      <line x1={L} x2={W - R} y1={y(m.base_rate)} y2={y(m.base_rate)} stroke="var(--c-watch)" strokeWidth="1.5" strokeDasharray="5 5" />
      <text x={L} y={y(m.base_rate) - 7} fontSize="12" fill="var(--c-watch)" className="font-mono">all packs {p1(m.base_rate)}</text>
      <path d={line} fill="none" stroke="var(--ice)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {pts.map((c, i) => (
        <g key={c.decile}>
          <circle cx={x(i)} cy={y(c.observed)} r="4.5" fill="var(--ice)" />
          <text x={x(i)} y={y(c.observed) - 11} fontSize="12" fontWeight="600" fill="var(--ink)" className="font-mono"
            textAnchor={i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle"}>{(c.observed * 100).toFixed(1)}</text>
        </g>
      ))}
      <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke="var(--line-2)" />
      <text x={L} y={H - 8} fontSize="12" fill="var(--ink-2)">Lowest scores</text>
      <text x={W - R} y={H - 8} fontSize="12" fill="var(--ink-2)" textAnchor="end">Highest scores</text>
    </svg>
  );
}

const range = (r: [number, number] | undefined, d = 2) => (r ? `95% range ${r[0].toFixed(d)} to ${r[1].toFixed(d)}` : null);
const times = (x: number) => (x >= 3 ? Math.round(x).toString() : x.toFixed(1));

function Onset({ m, script }: { m: Metrics; script: string | null }) {
  const { model: a, baseline: b } = m;
  const h = m.headline;
  const random = m.random?.expected_caught ?? (m.test_rows ? (a.top_n * a.positives) / m.test_rows : null);
  const noKeenable = m.selection?.chosen.features === "no_keenable";
  const ab = m.keenable_ablation;
  // The headline: seed-averaged over many test dates when the run has it, else the run's one test date.
  const rows: [string, number, [number, number] | undefined, string][] = [
    ["Shortcast", h ? h.auc_model : m.auc, h ? h.ci95.auc_model : m.ci95?.auc, "var(--ice)"],
    ["Rule of thumb", h ? h.auc_rule : m.auc_baseline, h ? h.ci95.auc_rule : m.ci95?.auc_baseline, "var(--c-watch)"],
    ["Random list", 0.5, undefined, "var(--line-2)"],
  ];
  return (
    <section id="short" aria-labelledby="short-h" className="scroll-mt-28 pt-14 lg:pt-20">
      <div className="relative isolate w-fit max-w-full">
        <div aria-hidden="true" className="sky-scrim" />
        <p className="cap on-sky">Forecast one</p>
        <h2 id="short-h" className="display on-sky mt-2 text-[40px] sm:text-[60px]">Will it go short?</h2>
      </div>
      <GlassCard className="mt-6 rounded-[20px] p-5 sm:p-8" {...glass}>
        <p className="max-w-[46ch] text-[20px] leading-snug sm:text-[24px]">
          Six weeks ahead, our ranking puts the packs that then went short higher than the usual rule of thumb does
          {h ? `, averaged over ${h.n_dates} weekly test dates` : ""}: AUC{" "}
          <strong className="font-semibold">{rows[0][1].toFixed(2)}</strong> against {rows[1][1].toFixed(2)}.
        </p>
        <ul className="mt-6 flex flex-col gap-4">
          {rows.map(([name, v, ci, color]) => (
            <li key={name}>
              <p className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="font-semibold">{name}</span>
                <span className="tnum text-ink-2">AUC {v.toFixed(2)}{ci ? `, ${range(ci)}` : name === "Random list" ? ", a coin flip" : ""}</span>
              </p>
              <Share part={v} whole={1} color={color} />
            </li>
          ))}
        </ul>
        <p className="mt-5 max-w-[70ch] border-t border-line pt-4 text-sm text-ink-2">
          AUC is the chance that a pack which went short is ranked above one that did not. The rule of thumb ranks packs
          by &ldquo;same substance already short&rdquo;, what a pharmacist would guess. Most shortages are still missed
          by both, so read the list as an early warning, not as a promise.
        </p>
      </GlassCard>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="panel flex flex-col p-5 sm:p-6">
          {h ? (
            <>
              <h3 className="text-[17px] font-semibold">Our top {h.top_n} against a random list</h3>
              <p className="mt-4 flex items-baseline gap-2.5"><span className="text-[17px] font-semibold">about</span><span className="figure text-[76px]">{times(h.lift_model)}</span><span className="text-[17px] font-semibold">times</span></p>
              <p className="mt-2 max-w-[40ch] text-sm text-ink-2">
                Our {h.top_n} riskiest packs held about {times(h.lift_model)} times as many new shortages as {h.top_n} packs
                picked at random ({range(h.ci95.lift_model, 1)}). The rule of thumb&apos;s list: {times(h.lift_rule)} times
                ({range(h.ci95.lift_rule, 1)}). Averaged over {h.n_dates} weekly test dates, {h.test_dates[0]} to {h.test_dates[1]}.
              </p>
            </>
          ) : random ? (
            <>
              <h3 className="text-[17px] font-semibold">Our top {a.top_n} against a random list, one test date</h3>
              <p className="mt-4 flex items-baseline gap-2.5"><span className="text-[17px] font-semibold">about</span><span className="figure text-[76px]">{times(a.caught / random)}</span><span className="text-[17px] font-semibold">times</span></p>
              <p className="mt-2 max-w-[40ch] text-sm text-ink-2">
                On {m.test_cutoff} our {a.top_n} riskiest packs held {a.caught} of the {a.positives} new shortages. A random list
                holds about {random.toFixed(1)}, the rule of thumb held {b.caught}. This is one draw of a noisy number
                {m.ci95?.hits ? `: its 95% range is ${m.ci95.hits[0]} to ${m.ci95.hits[1]}` : ""}, and it moves with the test date and the training run.
              </p>
            </>
          ) : (
            <h3 className="text-[17px] font-semibold">Our top {a.top_n}: {a.caught} of {a.positives} new shortages on one test date</h3>
          )}
          <dl className="mt-auto pt-5 text-sm">
            <div className="flex items-baseline justify-between gap-4 border-t border-line pt-2.5">
              <dt className="text-ink-2">Of all packs, went short</dt><dd className="tnum font-semibold">{p1(m.base_rate)}</dd>
            </div>
          </dl>
        </div>
        <div className="panel p-5 sm:p-6">
          <h3 className="text-[17px] font-semibold">A higher score means more shortages</h3>
          <p className="mt-1.5 max-w-[62ch] text-sm text-ink-2">
            All tested packs, sorted by our score and cut into ten equal groups. The line shows what share of each
            group went short, in percent.
          </p>
          <ScoreCurve m={m} />
        </div>
      </div>

      <Method>
        <p className="max-w-[75ch] text-sm text-ink-2">
          {script && <>Recomputed by <code className="font-mono text-[13px]">pipeline/{script}</code> on real Fimea data. </>}
          The backtest is rebuilt from one copy of Fimea&apos;s shortage file, which flatters it: Fimea removes a shortage from
          the file once it ends.
        </p>
        <div className="mt-3">
          <Facts rows={[
            ["Test date (single-date figures)", m.test_cutoff],
            ...(h ? [["Test dates averaged", `${h.n_dates}, weekly, ${h.test_dates[0]} to ${h.test_dates[1]}`] as [string, string]] : []),
            ["Looks ahead", `${m.horizon_days} days`],
            ["Packs tested (fine, no Fimea notice at the cutoff)", m.test_rows.toLocaleString("en")],
            ["Trained on, from earlier cutoffs", `${m.train_rows.toLocaleString("en")} pack-windows, ${m.train_positives} shortages`],
            ...(m.selection ? [["Model chosen on older test weeks", `${m.selection.chosen.model}, ${m.selection.chosen.history} training cutoffs, of ${m.selection.configurations} tried`] as [string, string]] : []),
            ["Web signals available", noKeenable
              ? `${m.signals_available.toLocaleString("en")}; the published model's own selection left them out`
              : m.signals_available.toLocaleString("en")],
            ...(ab?.all && ab.no_keenable ? [["AUC with web signals (without)", `${ab.all.auc} (${ab.no_keenable.auc})`] as [string, string]] : []),
            ["AUC on the test date (rule of thumb)", `${m.auc} (${m.auc_baseline})`],
            [`Top ${a.top_n} on the test date (rule of thumb, random)`, `${a.caught} (${b.caught}${random ? `, ${random.toFixed(1)}` : ""})`],
            ["Average precision (rule of thumb)", `${m.avg_precision} (${m.avg_precision_baseline})`],
            ["Base rate", p1(m.base_rate)],
          ]} />
        </div>
        <p className="note note-warn mt-4 flex items-start gap-2"><IconAlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span>Limitation: {m.limitation}</span></p>
      </Method>
    </section>
  );
}

function Back({ m, asOf }: { m: SlipMetrics; asOf: Date }) {
  const { measured: me, backtest: b } = m;
  const worst = Math.max(b.end_date_mae_days.model, b.end_date_mae_days.trust_the_date);
  const brier: [string, number, number | null][] = [
    ["Shortcast", b.brier.model, b.auc],
    ["One fixed chance for all shortages", b.brier.base_rate, 0.5],
    ["Take the announced date as given", b.brier.trust_the_date, 0.5],
  ];
  return (
    <section id="back" aria-labelledby="back-h" className="scroll-mt-28 pt-14 lg:pt-20">
      <div className="relative isolate w-fit max-w-full">
        <div aria-hidden="true" className="sky-scrim" />
        <p className="cap on-sky">Forecast two</p>
        <h2 id="back-h" className="display on-sky mt-2 text-[40px] sm:text-[60px]">When is it really back?</h2>
      </div>
      <GlassCard className="mt-6 rounded-[20px] p-5 sm:p-8" {...glass}>
        <p className="max-w-[48ch] text-[20px] leading-snug sm:text-[24px]">
          A shortage is announced with a return date. Of {me.labelled_end_dates} announced dates,{" "}
          <strong className="font-semibold">{me.slipped} moved later</strong>, by a median of {me.median_slip_months} months.
        </p>
        <ul className="mt-6 grid gap-x-10 gap-y-5 lg:grid-cols-2">
          <li>
            <p className="mb-2 flex items-baseline justify-between gap-3 text-sm"><span className="font-semibold">Announced dates that moved later</span><span className="tnum text-ink-2">{me.slipped} of {me.labelled_end_dates}</span></p>
            <Share part={me.slipped} whole={me.labelled_end_dates} color="var(--c-high)" />
          </li>
          <li>
            <p className="mb-2 flex items-baseline justify-between gap-3 text-sm"><span className="font-semibold">Not back when the announced date came</span><span className="tnum text-ink-2">{me.official_end_passed_still_short} of {me.official_end_passed}</span></p>
            <Share part={me.official_end_passed_still_short} whole={me.official_end_passed} color="var(--c-high)" />
          </li>
        </ul>
        <p className="mt-5 max-w-[75ch] border-t border-line pt-4 text-sm text-ink-2">
          We read the Fimea shortage notices of {me.products} products on Pharmaca Fennica twice through Keenable:
          the copy Keenable had stored in May 2026 and the live page today, {me.capture_gap_days[0]}–{me.capture_gap_days[1]} days apart.
        </p>
      </GlassCard>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="panel p-5 sm:p-6">
          <h3 className="text-[17px] font-semibold">How far off the date is</h3>
          <p className="mt-1.5 text-sm text-ink-2">Average error in days, on {b.end_date_mae_days.n} packs still short. Shorter is better.</p>
          <ul className="mt-5 flex flex-col gap-4">
            {([["The date we expect", b.end_date_mae_days.model, "var(--ice)"], ["Fimea's announced date", b.end_date_mae_days.trust_the_date, "var(--c-high)"]] as const).map(([name, days, color]) => (
              <li key={name}>
                <p className="mb-2 flex items-baseline justify-between gap-3"><span className="text-sm font-semibold">{name}</span><span className="figure text-[30px]">{days}<span className="ml-1.5 font-sans text-sm font-semibold">days</span></span></p>
                <Share part={days} whole={worst} color={color} />
              </li>
            ))}
          </ul>
        </div>
        <div className="panel overflow-hidden">
          <div className="p-5 pb-4 sm:p-6 sm:pb-4">
            <h3 className="text-[17px] font-semibold">When we give a chance, does it hold?</h3>
            <p className="mt-1.5 max-w-[62ch] text-sm text-ink-2">Shortages grouped by the chance we gave that the date would move, next to how many of them did move.</p>
          </div>
          <div className="overflow-x-auto border-t border-line">
            <table className="tbl min-w-[460px]">
              <thead><tr><th scope="col">Chance we gave</th><th scope="col">Our average</th><th scope="col" className="w-[38%]">Actually moved</th><th scope="col" className="text-right">Packs</th></tr></thead>
              <tbody>{m.calibration.map((c) => (
                <tr key={c.predicted}>
                  <td className="tnum whitespace-nowrap">{c.predicted}</td>
                  <td className="tnum">{p0(c.mean_predicted)}</td>
                  <td><span className="flex items-center gap-2.5"><span className="tnum w-9 shrink-0 font-semibold">{p0(c.observed)}</span><Share part={c.observed} whole={1} /></span></td>
                  <td className="tnum text-right text-ink-2">{c.n}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      </div>

      <p className="note mt-4">On {day(asOf)}: {m.scored} active shortages scored, {m.likely_to_slip} likely to move later.</p>

      <Method>
        <p className="max-w-[75ch] text-sm text-ink-2">
          {m.validation}: brands that list each other as alternatives share a fold, so no forecast learns from its own
          upstream shortage. Recomputed by <code className="font-mono text-[13px]">predict/</code>; run of {day(asOf)}.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="tbl min-w-[440px]">
            <thead><tr><th scope="col" className="!pl-0">Method</th><th scope="col">Brier (lower is better)</th><th scope="col">AUC (0.5 = coin flip)</th></tr></thead>
            <tbody>{brier.map(([name, score, auc], i) => (
              <tr key={name} className={i === 0 ? "font-semibold" : "text-ink-2"}><td className="!pl-0">{name}</td><td className="tnum">{score}</td><td className="tnum">{auc ?? "–"}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <p className="mt-3 max-w-[75ch] text-sm text-ink-2">
          Of {b.flagged_likely_to_slip} packs flagged &ldquo;likely to move later&rdquo;, {p0(b.precision_of_flags)} did; they cover {p0(b.recall_of_flags)} of
          all dates that moved. Use it to rank risk, not as a yes/no call.
        </p>
        <p className="note note-warn mt-4 flex items-start gap-2"><IconAlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span>Limitations: {m.caveats}</span></p>
      </Method>
    </section>
  );
}


const BUG = { flu: "Flu", rsv: "RSV", covid: "COVID-19", rhino: "Rhinovirus", mycoplasma: "Mycoplasma" } as Record<string, string>;
/** A typical miss as a factor: the mean absolute log error, back on the scale of case counts. */
const factor = (mae: number) => `×${Math.exp(mae).toFixed(2)}`;

function Wave({ m, asOf }: { m: SurgeMetrics; asOf: Date }) {
  const { model: a, persistence: none } = m.scores;
  const rows: [string, SurgeScore, string][] = [
    ["Shortcast", a, "var(--ice)"],
    ["Last fortnight's growth carries on", m.scores.growth_only, "var(--c-watch)"],
    ["Same weeks of earlier seasons", m.scores.seasonal_naive, "var(--line-2)"],
  ];
  const bugs = (["flu", "rsv", "covid"] as const).flatMap((k) => (m.model_by_pathogen[k] ? [[k, m.model_by_pathogen[k]!] as const] : []));
  const worst = Math.max(a.mae_log_ratio, none.mae_log_ratio);
  return (
    <section id="wave" aria-labelledby="wave-h" className="scroll-mt-28 pt-14 lg:pt-20">
      <div className="relative isolate w-fit max-w-full">
        <div aria-hidden="true" className="sky-scrim" />
        <p className="cap on-sky">Forecast three</p>
        <h2 id="wave-h" className="display on-sky mt-2 text-[40px] sm:text-[60px]">Will the illness wave grow?</h2>
      </div>
      <GlassCard className="mt-6 rounded-[20px] p-5 sm:p-8" {...glass}>
        <p className="max-w-[48ch] text-[20px] leading-snug sm:text-[24px]">
          {a.surge_events} times in our test seasons, flu, RSV or COVID cases rose by half or more in two weeks. We warned
          two weeks ahead of <strong className="font-semibold">{a.caught} of them</strong>, and {p0(a.precision)} of our warnings came true.
        </p>
        <ul className="mt-6 flex flex-col gap-4">
          {rows.map(([name, x, color]) => (
            <li key={name}>
              <p className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="font-semibold">{name}</span>
                <span className="tnum text-ink-2">{x.caught} of {x.surge_events} waves, {p0(x.precision)} of warnings right</span>
              </p>
              <Share part={x.caught} whole={x.surge_events} color={color} />
            </li>
          ))}
        </ul>
        <p className="mt-5 max-w-[70ch] border-t border-line pt-4 text-sm text-ink-2">
          Carrying the last fortnight&apos;s growth forward catches {m.scores.growth_only.caught} waves, but{" "}
          {p0(1 - m.scores.growth_only.precision)} of its warnings are false alarms, and each one would have you order stock you
          do not need. Assuming nothing changes never warns at all.
        </p>
      </GlassCard>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="panel p-5 sm:p-6">
          <h3 className="text-[17px] font-semibold">How far off the case count is</h3>
          <p className="mt-1.5 text-sm text-ink-2">
            A typical miss on the next two weeks&apos; cases, as a factor: ×1.35 means the real count was about a third higher
            or lower than forecast. Smaller is better.
          </p>
          <ul className="mt-5 flex flex-col gap-4">
            {([["Shortcast", a.mae_log_ratio, "var(--ice)"], ["Assume nothing changes", none.mae_log_ratio, "var(--c-high)"]] as const).map(([name, mae, color]) => (
              <li key={name}>
                <p className="mb-2 flex items-baseline justify-between gap-3"><span className="text-sm font-semibold">{name}</span><span className="figure text-[30px]">{factor(mae)}</span></p>
                <Share part={mae} whole={worst} color={color} />
              </li>
            ))}
          </ul>
        </div>
        <div className="panel overflow-hidden">
          <div className="p-5 pb-4 sm:p-6 sm:pb-4">
            <h3 className="text-[17px] font-semibold">Strong on flu and RSV, weak on COVID</h3>
            <p className="mt-1.5 max-w-[62ch] text-sm text-ink-2">Each illness on its own. COVID waves are rarer and less seasonal, so read its warnings with more doubt.</p>
          </div>
          <div className="overflow-x-auto border-t border-line">
            <table className="tbl min-w-[460px]">
              <thead><tr><th scope="col">Illness</th><th scope="col" className="w-[38%]">Waves caught</th><th scope="col">Warnings right</th><th scope="col" className="text-right">Typical miss (no change)</th></tr></thead>
              <tbody>{bugs.map(([k, x]) => (
                <tr key={k}>
                  <td className="font-semibold">{BUG[k]}</td>
                  <td><span className="flex items-center gap-2.5"><span className="tnum w-14 shrink-0 font-semibold">{x.caught} of {x.surge_events}</span><Share part={x.caught} whole={x.surge_events} /></span></td>
                  <td className="tnum">{p0(x.precision)}</td>
                  <td className="tnum text-right text-ink-2">
                    {factor(x.mae_log_ratio)}{m.persistence_by_pathogen?.[k] ? ` (${factor(m.persistence_by_pathogen[k]!.mae_log_ratio)})` : ""}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      </div>

      <Method>
        <p className="max-w-[75ch] text-sm text-ink-2">
          THL&apos;s weekly lab-confirmed cases, read through Keenable. Each season is forecast by a model fitted only on the
          seasons before it, so no forecast has seen its own weeks. Recomputed by <code className="font-mono text-[13px]">pipeline/forecast_surge.py</code>; run of {day(asOf)}.
        </p>
        <p className="mt-2 max-w-[75ch] text-sm text-ink-2">
          A wave: the next two weeks bring at least 1.5 times the cases of the last two, and at least 50. A warning: we
          expect at least 1.25 times the cases, and at least 50.
        </p>
        <div className="mt-3">
          <Facts rows={[
            ["Test seasons", m.seasons.replace("..", " to ")],
            ["Weeks tested", "October to mid-May (ISO weeks 40 to 20)"],
            ["Looks ahead", `${m.horizon_weeks} weeks`],
            ["Two-week forecasts tested", a.n.toLocaleString("en")],
            ["Warnings given (came true)", `${a.alerts} (${a.caught})`],
            ...Object.entries(m.unvalidated ?? {}).map(([k, v]) => [`${BUG[k] ?? k}: typical miss (no change)`, `${factor(v.model)} (${factor(v.persistence)}), not used`] as [string, string]),
          ]} />
        </div>
        <p className="note note-warn mt-4 flex items-start gap-2"><IconAlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span>
          Limitations: this tests the illness forecast, not your shelf. How much more of a medicine sells when cases rise is our
          assumption and has not been measured, so the order-by dates built on it are untested.
          {m.unvalidated && Object.keys(m.unvalidated).length > 0 && <> {Object.keys(m.unvalidated).map((k) => BUG[k] ?? k).join(" and ")} did worse than assuming no change, so the app does not use them.</>}
        </span></p>
      </Method>
    </section>
  );
}

export const metadata: Metadata = {
  title: "How often are we right?",
  description: "Shortcast's forecasts tested on past shortages: how well they rank, and where they are wrong.",
};

export default async function TrackRecord() {
  const [{ onset, slip, surge, counts }, lang] = await Promise.all([trackRecord(), getLang()]);
  const m = onset?.metrics as Metrics | undefined;
  const s = slip?.metrics as Record<string, unknown> | undefined;
  const w = surge && isSurge(surge.metrics) ? surge.metrics : undefined;
  const t = DICTS[lang].site;
  const jump = "glass-deep inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold hover:bg-raise-2";
  return (
    <main id="main" className="flex-1 overflow-x-clip">
      <Painting stage="day" />
      <SiteChrome />
      <div className="mx-auto w-full max-w-[1120px] px-4 pb-10 sm:px-6">
        <GlassNav>
          <Link href="/app" className={`${navLink} inline-flex`}>Open app</Link>
          <Link href="/login?mode=signup" className="btn btn-sm hidden min-h-10 sm:inline-flex">{t.navStart}</Link>
        </GlassNav>

        <header className="pt-28 lg:pt-36">
          <div className="relative isolate w-fit max-w-full">
            <div aria-hidden="true" className="sky-scrim" />
            <p className="cap on-sky">Track record</p>
            <h1 className="display on-sky mt-3 max-w-[11ch] text-[clamp(52px,13vw,76px)] lg:text-[104px]">How often are we right?</h1>
            <p className="on-sky mt-5 max-w-[56ch] text-[17px] leading-relaxed">
              We test every forecast on what has already happened: shortages, return dates and illness waves. Here is
              how well they did, what they missed, and how the tests were run.
            </p>
          </div>
          {(m || s || w) && (
            <nav aria-label="On this page" className="mt-6 flex flex-wrap gap-2.5">
              {m && <a href="#short" className={jump}>Will it go short?<IconArrowRight size={16} aria-hidden="true" className="rotate-90" /></a>}
              {s && <a href="#back" className={jump}>When is it really back?<IconArrowRight size={16} aria-hidden="true" className="rotate-90" /></a>}
              {w && <a href="#wave" className={jump}>Will the illness wave grow?<IconArrowRight size={16} aria-hidden="true" className="rotate-90" /></a>}
            </nav>
          )}
        </header>

        {!m && !s && !w && <div className="panel mt-10 p-6"><p className="text-[15px] font-semibold">No test has run yet.</p><p className="mt-1 text-sm text-ink-2">The first results appear here after tonight&apos;s forecast run.</p></div>}
        {m && <Onset m={m} script={typeof onset?.params?.script === "string" ? onset.params.script : null} />}
        {s && (isSlip(s) ? <Back m={s} asOf={slip!.as_of} /> : (
          <section id="back" className="panel mt-14 p-5 sm:p-6"><h2 className="display text-[26px]">When is it really back?</h2><pre className="mt-3 overflow-x-auto font-mono text-xs">{JSON.stringify(s, null, 1)}</pre></section>
        ))}
        {w && <Wave m={w} asOf={surge!.as_of} />}

        <section aria-labelledby="try-h" className="pt-14 lg:pt-20">
          <GlassCard className="flex flex-wrap items-center justify-between gap-x-8 gap-y-5 rounded-[20px] p-5 sm:p-8" {...glass}>
            <div>
              <h2 id="try-h" className="display text-[34px] sm:text-[44px]">See it on your own shelf.</h2>
              <p className="mt-2 max-w-[48ch] text-ink-2">The forecasts for 10 medicines are free. Paste your pack numbers (VNR) and read tomorrow morning&apos;s list.</p>
            </div>
            <Link href="/login?mode=signup" className="btn min-h-[52px] px-6 text-[15px]">Start free with 10 medicines<IconArrowRight size={18} aria-hidden="true" /></Link>
          </GlassCard>
        </section>

        <footer className="panel mt-14 mb-6 flex flex-col gap-4 p-5 text-[13px] leading-relaxed text-ink-2 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Logo />
          <p className="max-w-2xl sm:text-right">
            Data: {counts.products.toLocaleString("en")} products from Fimea register {counts.register}; {counts.short} active shortages;{" "}
            {counts.signals} external signals; {counts.observations} return-date observations.
          </p>
        </footer>
      </div>
    </main>
  );
}
