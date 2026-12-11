import "server-only";
import { cache } from "react";
import { gatedShelf } from "@/components/shelf/items";
import { inEpisodeSql, latestRun, slipCurrentSql } from "./data";
import { outlookOf } from "./outlook";
import { sql } from "./sql";

// The forecast page (/app/insights): its one loader. Every number is read from the
// tables the nightly pipeline writes; where there is no history to chart, a series is derived from real rows and
// says so in its name (`derived`). Nothing here is invented.
//
// The paywall is applied here, before any page sees the data (lib/access.ts, components/shelf/items.ts):
//   free and plan:  the platform overview, the model's track record, the outlook built from all forecasts (an
//                   aggregate, no medicine named), and the forecasts of the pharmacy's own unlocked medicines.
//   plan only:      the platform-wide lists of named medicines (`top`), which are null without the plan.
// Runs are the newest with rows (lib/data.ts), slip rows count only while they still hold (lib/estimate.ts), and
// date histories keep only the current shortage (ARC-117).

export type DatePoint = { seen: string; end: string };
export type Watched = {
  vnr: string; name: string; strength: string | null; form: string | null; substance: string | null;
  short: boolean; end: string | null; locked: boolean;
  onset: number | null; slip: number | null; predictedEnd: string | null; endIfSlips: string | null;
  history: DatePoint[]; spark: number[];
};
export type TopRow = {
  vnr: string; name: string; strength: string | null; form: string | null; substance: string | null;
  p: number; end: string | null; endIfSlips: string | null; history: DatePoint[]; spark: number[];
};
export type { OutlookPoint } from "./outlook";
export type Insights = Awaited<ReturnType<typeof loadInsights>>;

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const num = (x: unknown) => (x == null ? null : Number(x));

type Metrics = Record<string, unknown>;
const at = <T,>(o: unknown, ...path: string[]): T | null => {
  let v: unknown = o;
  for (const k of path) v = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined;
  return (v ?? null) as T | null;
};

/** The months the sparklines cover: the last six, oldest first, as "YYYY-MM". */
function lastMonths(today: Date, n = 6) {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (n - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}
const sparkOf = (months: string[], rows: { m: string; n: number }[] | null) =>
  months.map((m) => rows?.find((r) => r.m === m)?.n ?? 0);

async function loadInsights(pharmacyId: string, paid: boolean) {
  const [
    [counts], [register], runs, active, [onsetAgg], [slipAgg], signalWeeks, starts, sources, shelfRows,
  ] = await Promise.all([
    sql<{ products: number; packs: number; short: number; signals: number; signals_tm: number; observations: number; watched: number }[]>`
      select (select count(*) from product)::int products, (select count(*) from pack_index where on_market)::int packs,
             (select count(*) from pack_index where shortage_active and human)::int short, (select count(*) from signal)::int signals,
             (select count(*) from signal where via = 'timemachine')::int signals_tm,
             (select count(*) from end_date_observation)::int observations,
             (select count(*) from watchlist_item where pharmacy_id = ${pharmacyId})::int watched`,
    sql<{ batch: string; run_date: Date | null; loaded_at: Date }[]>`
      select batch, run_date, loaded_at from register_version order by loaded_at desc limit 1`,
    sql<{ id: string; kind: "onset" | "slip"; as_of: Date; trained_at: Date | null; metrics: Metrics }[]>`
      select id, kind, as_of, trained_at, metrics from model_run where id in (${latestRun("onset")}, ${latestRun("slip")})`,
    sql<{ end: Date | null; p: number | null; eis: string | null }[]>`
      select pi.shortage_end "end", fs.probability p, fs.explanation->>'end_if_slips' eis
      from pack_index pi
      left join forecast fs on fs.vnr = pi.vnr and fs.kind = 'slip' and fs.run_id = ${latestRun("slip")} and ${slipCurrentSql()}
      where pi.shortage_active and pi.human`,
    // Onset bins follow the shelf's risk bands (components/shelf/risk.ts): under 3.5 % Low, to 6 % Watch, then High.
    // "New shortages" leaves out packs that are short already.
    sql<{ n: number; sum: number; variance: number; bins: number[] }[]>`
      select count(*)::int n, coalesce(sum(probability), 0)::float sum, coalesce(sum(probability * (1 - probability)), 0)::float variance,
             array[count(*) filter (where probability < 0.01), count(*) filter (where probability >= 0.01 and probability < 0.02),
                   count(*) filter (where probability >= 0.02 and probability < 0.035), count(*) filter (where probability >= 0.035 and probability < 0.06),
                   count(*) filter (where probability >= 0.06 and probability < 0.12), count(*) filter (where probability >= 0.12)]::int[] bins
      from forecast fo left join pack_index pi on pi.vnr = fo.vnr
      where fo.kind = 'onset' and fo.run_id = ${latestRun("onset")} and not fo.abstained and not coalesce(pi.shortage_active, false)`,
    // Slip rows that still hold, on human packs short today.
    sql<{ n: number; sum: number; likely: number; bins: number[] }[]>`
      with s as (
        select fs.probability from forecast fs join pack_index pi on pi.vnr = fs.vnr
        where fs.kind = 'slip' and fs.run_id = ${latestRun("slip")} and pi.shortage_active and pi.human and ${slipCurrentSql()})
      select count(*)::int n, coalesce(sum(probability), 0)::float sum, count(*) filter (where probability >= 0.5)::int likely,
             array(select count(s2.probability)::int from generate_series(0, 9) b
                   left join s s2 on least(floor(s2.probability * 10), 9) = b
                   group by b order by b) bins
      from s`,
    sql<{ week: Date; n: number; tm: number }[]>`
      select date_trunc('week', published_at)::date "week", count(*)::int n, count(*) filter (where via = 'timemachine')::int tm
      from signal where published_at >= date_trunc('week', now()) - interval '25 weeks'
      group by 1 order by 1`,
    sql<{ month: Date; n: number }[]>`
      select date_trunc('month', start_date)::date "month", count(*)::int n from shortage_current
      where active and start_date >= date_trunc('month', now()) - interval '11 months'
      group by 1 order by 1`,
    sql<{ source: string; n: number }[]>`
      select source, count(*)::int n from end_date_observation group by 1 order by 2 desc`,
    gatedShelf(pharmacyId),
  ]);

  const onsetRun = runs.find((r) => r.kind === "onset") ?? null;
  const slipRun = runs.find((r) => r.kind === "slip") ?? null;
  const today = new Date(register?.run_date ?? onsetRun?.as_of ?? Date.now());
  const months = lastMonths(today);

  // The pharmacy's own medicines: their date history and signal months, fetched only for the unlocked ones.
  const open = shelfRows.filter((r) => !r.locked).map((r) => r.vnr);
  const [extra, top] = await Promise.all([
    open.length
      ? sql<{ vnr: string; substance: string | null; eis: string | null; history: DatePoint[] | null; spark: { m: string; n: number }[] | null }[]>`
          select pi.vnr, pi.substance_names substance, fs.explanation->>'end_if_slips' eis,
                 (select jsonb_agg(jsonb_build_object('seen', h.seen, 'end', h.end_date) order by h.seen) from (
                    select min(observed_at)::date seen, end_date from end_date_observation e
                    where e.vnr = pi.vnr and end_date is not null and ${inEpisodeSql()} group by end_date) h) history,
                 (select jsonb_agg(jsonb_build_object('m', s.m, 'n', s.n)) from (
                    select to_char(date_trunc('month', s.published_at), 'YYYY-MM') m, count(*)::int n
                    from signal_product sp join signal s on s.id = sp.signal_id
                    where sp.product_id = pi.product_id and s.published_at >= ${months[0] + "-01"}::date group by 1) s) spark
          from pack_index pi
          left join forecast fs on fs.vnr = pi.vnr and fs.kind = 'slip' and fs.run_id = ${latestRun("slip")} and ${slipCurrentSql()}
          where pi.vnr = any(${open}::text[])`
      : Promise.resolve([]),
    paid ? topLists(months) : Promise.resolve(null),
  ]);
  const byVnr = new Map(extra.map((e) => [e.vnr, e]));

  const watched: Watched[] = shelfRows.map((r) => {
    const e = r.locked ? undefined : byVnr.get(r.vnr);
    return {
      vnr: r.vnr, name: r.name, strength: r.strength, form: r.form, substance: e?.substance ?? r.substance_names,
      short: !!r.shortage_active, end: iso(r.shortage_end), locked: r.locked,
      onset: r.locked || r.abstained ? null : num(r.onset), slip: r.locked ? null : num(r.slip),
      predictedEnd: r.locked ? null : iso(r.predicted_end), endIfSlips: e?.eis ?? null,
      history: (e?.history ?? []).map((h) => ({ seen: iso(h.seen)!, end: iso(h.end)! })),
      spark: e ? sparkOf(months, e.spark) : [],
    };
  });

  const om = onsetRun?.metrics, sm = slipRun?.metrics;
  return {
    today: iso(today)!,
    register: register ? { batch: register.batch, date: iso(register.run_date), loadedAt: register.loaded_at.toISOString() } : null,
    counts,
    sources,
    paid,
    months,
    signalWeeks: signalWeeks.map((w) => ({ week: iso(w.week)!, n: w.n, tm: w.tm })),
    startsByMonth: starts.map((s) => ({ month: iso(s.month)!.slice(0, 7), n: s.n })),
    outlook: outlookOf(active.map((a) => ({ end: iso(a.end), p: num(a.p), eis: a.eis })), today),
    onset: onsetRun && {
      run: Number(onsetRun.id), asOf: iso(onsetRun.as_of)!, trainedAt: onsetRun.trained_at?.toISOString() ?? null,
      n: onsetAgg.n, expectedNew: onsetAgg.sum, sd: 1.96 * Math.sqrt(onsetAgg.variance), bins: onsetAgg.bins,
      horizonDays: at<number>(om, "horizon_days") ?? 42,
      auc: at<number>(om, "auc"), aucBaseline: at<number>(om, "auc_baseline"), aucCi: at<[number, number]>(om, "ci95", "auc"),
      caught: at<number>(om, "model", "caught"), baselineCaught: at<number>(om, "baseline", "caught"),
      randomCaught: at<number>(om, "random", "expected_caught"),
      topN: at<number>(om, "model", "top_n"), positives: at<number>(om, "model", "positives"),
      leadDays: at<number>(om, "model", "median_days_before_fimea_notice"), baseRate: at<number>(om, "base_rate"),
      testRows: at<number>(om, "test_rows"),
      calibration: (at<{ score: number; observed: number; n: number }[]>(om, "calibration") ?? []).map((c) => ({ x: c.score, y: c.observed, n: c.n })),
    },
    slip: slipRun && {
      run: Number(slipRun.id), asOf: iso(slipRun.as_of)!, n: slipAgg.n, expected: slipAgg.sum, likely: slipAgg.likely, bins: slipAgg.bins,
      auc: at<number>(sm, "backtest", "auc"),
      brier: at<number>(sm, "backtest", "brier", "model"), brierTrust: at<number>(sm, "backtest", "brier", "trust_the_date"),
      maeDays: at<number>(sm, "backtest", "end_date_mae_days", "model"), maeTrust: at<number>(sm, "backtest", "end_date_mae_days", "trust_the_date"),
      labelled: at<number>(sm, "measured", "labelled_end_dates"), slipped: at<number>(sm, "measured", "slipped"),
      medianSlipMonths: at<number>(sm, "measured", "median_slip_months"),
      calibration: (at<{ mean_predicted: number; observed: number; n: number }[]>(sm, "calibration") ?? []).map((c) => ({ x: c.mean_predicted, y: c.observed, n: c.n })),
    },
    watched,
    top,
  };
}

/** Plan only: the named medicines most at risk across Finland (oral and topical, one row per product and strength). */
async function topLists(months: string[]) {
  const spark = (pi: string) => sql`
    (select jsonb_agg(jsonb_build_object('m', s.m, 'n', s.n)) from (
       select to_char(date_trunc('month', s.published_at), 'YYYY-MM') m, count(*)::int n
       from signal_product sp join signal s on s.id = sp.signal_id
       where sp.product_id = ${sql(pi)}.product_id and s.published_at >= ${months[0] + "-01"}::date group by 1) s)`;
  type Raw = Omit<TopRow, "spark" | "history" | "end"> & { end: Date | null; spark: { m: string; n: number }[] | null; history: DatePoint[] | null };
  const [onset, slip] = await Promise.all([
    sql<Raw[]>`
      select * from (
        select distinct on (pi.name, pi.strength) pi.vnr, pi.name, pi.strength, pi.form, pi.substance_names substance,
               fo.probability p, null::date "end", null::text "endIfSlips", null::jsonb history, ${spark("pi")} spark
        from forecast fo join pack_index pi on pi.vnr = fo.vnr
        where fo.kind = 'onset' and fo.run_id = ${latestRun("onset")} and not fo.abstained
          and pi.human and pi.on_market and not coalesce(pi.shortage_active, false) and pi.form !~* '(injektio|infuusio)'
        order by pi.name, pi.strength, fo.probability desc) t
      order by p desc, name limit 8`,
    sql<Raw[]>`
      select * from (
        select distinct on (pi.name, pi.strength) pi.vnr, pi.name, pi.strength, pi.form, pi.substance_names substance,
               fs.probability p, pi.shortage_end "end", fs.explanation->>'end_if_slips' "endIfSlips",
               (select jsonb_agg(jsonb_build_object('seen', h.seen, 'end', h.end_date) order by h.seen) from (
                  select min(observed_at)::date seen, end_date from end_date_observation e
                  where e.vnr = pi.vnr and end_date is not null and ${inEpisodeSql()} group by end_date) h) history,
               ${spark("pi")} spark
        from forecast fs join pack_index pi on pi.vnr = fs.vnr
        where fs.kind = 'slip' and fs.run_id = ${latestRun("slip")} and ${slipCurrentSql()}
          and pi.human and pi.on_market and pi.shortage_active and pi.form !~* '(injektio|infuusio)'
        order by pi.name, pi.strength, fs.probability desc) t
      order by p desc, name limit 8`,
  ]);
  const shape = (r: Raw): TopRow => ({
    ...r, p: Number(r.p), end: iso(r.end), spark: sparkOf(months, r.spark),
    history: (r.history ?? []).map((h) => ({ seen: iso(h.seen)!, end: iso(h.end)! })),
  });
  return { onset: onset.map(shape), slip: slip.map(shape) };
}

/** Once per request: the index and a design page may both ask. */
export const insights = cache(loadInsights);
