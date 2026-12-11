import "server-only";
import { sql } from "./sql";
import { inEpisode, SLIP_MAX_AGE_DAYS } from "./estimate";
import type { Guidance, Pack, RegulatorRule } from "./rules";
import { likeEscape, parseTerm, SEARCH_LIMIT } from "./search";
import { ORAL_FORM, ORAL_ROUTE, ORAL_TEXT, PARENTERAL_FORM, PARENTERAL_TEXT } from "./signal-match";
import { waveRatios, type Pathogen } from "./surge";

export type ShelfRow = {
  vnr: string; name: string; strength: string | null; form: string | null; size_text: string | null;
  substance_names: string | null; mah: string | null;
  shortage_active: boolean | null; shortage_start: Date | null; shortage_end: Date | null;
  onset: number | null; abstained: boolean | null; drivers: { feature: string; value: number }[] | null;
  slip: number | null; predicted_end: Date | null; signals: number; latest_signal: string | null;
  // Interchangeable packs (same Fimea substitution group): all, not short now, and on this pharmacy's shelf.
  alts: number; alts_available: number; alts_mine: number;
  atc: string | null; on_hand: number | null; monthly_units: number | null; stock_updated_at: Date | null; added_at: Date | null;
};

// The newest run that wrote rows: a run that committed with none (slip run 3) would otherwise blank every forecast.
export const latestRun = (kind: "onset" | "slip" | "surge") => kind === "surge"
  ? sql`(select max(r.id) from model_run r where r.kind = 'surge' and exists (select 1 from illness_forecast f where f.run_id = r.id))`
  : sql`(select max(r.id) from model_run r where r.kind = ${kind} and exists (select 1 from forecast f where f.run_id = r.id))`;

// True when a report's product text names another route than the pack's: an injection or infusion against a pack
// taken by mouth, or the reverse (lib/signal-match.ts, otherRoute; a test checks the two agree). Reads the signal
// as `s` and the pack as `pi`. Text that names no form, or both, is false: the report stays on the pack (ARC-125).
export const otherRouteSql = () => sql`coalesce(
  (s.product_text ~* ${PARENTERAL_TEXT} and s.product_text !~* ${ORAL_TEXT} and coalesce(pi.form, '') !~* ${PARENTERAL_FORM}
     and (pi.route = ${ORAL_ROUTE} or (pi.route is null and pi.form ~* ${ORAL_FORM})))
  or (s.product_text ~* ${ORAL_TEXT} and s.product_text !~* ${PARENTERAL_TEXT} and pi.form ~* ${PARENTERAL_FORM}), false)`;

// lib/estimate.ts in SQL (ARC-117; a test checks they agree). The slip row `fs` still holds for the pack `pi`: not
// abstained, computed against today's official end, and from a run at most SLIP_MAX_AGE_DAYS old.
export const slipCurrentSql = () => sql`coalesce(not fs.abstained and (fs.explanation->>'official_end')::date = pi.shortage_end
  and exists (select 1 from model_run r where r.id = fs.run_id and r.as_of >= current_date - ${SLIP_MAX_AGE_DAYS}::int), false)`;
// The reading `e` belongs to the current shortage of the pack `pi` (inEpisode).
export const inEpisodeSql = () => sql`(pi.shortage_start is null or (coalesce(e.end_date >= pi.shortage_start, true)
  and not coalesce(e.start_date < pi.shortage_start and (e.observed_at at time zone 'UTC')::date < pi.shortage_start, false)))`;

export async function shelf(pharmacyId: string, db = sql): Promise<ShelfRow[]> {
  return db<ShelfRow[]>`
    select pi.vnr, pi.name, pi.strength, pi.form, pi.size_text, pi.substance_names, pi.mah, pi.atc,
           w.on_hand, w.monthly_units, w.stock_updated_at, w.added_at, pi.shortage_active, pi.shortage_start, pi.shortage_end,
           fo.probability onset, fo.abstained, fo.drivers, fs.probability slip, fs.predicted_end,
           coalesce(sg.n, 0)::int signals, sg.latest latest_signal,
           coalesce(al.alts, 0) alts, coalesce(al.alts_available, 0) alts_available, coalesce(al.alts_mine, 0) alts_mine
    from watchlist_item w
    join pack_index pi on pi.vnr = w.vnr
    left join forecast fo on fo.vnr = pi.vnr and fo.kind = 'onset' and fo.run_id = ${latestRun("onset")}
    left join forecast fs on fs.vnr = pi.vnr and fs.kind = 'slip' and fs.run_id = ${latestRun("slip")} and ${slipCurrentSql()}
    left join lateral (
      select count(*) n, max(s.published_at)::text latest from signal_product sp join signal s on s.id = sp.signal_id
      where sp.product_id = pi.product_id and s.published_at > now() - interval '120 days' and not ${otherRouteSql()}) sg on true
    left join lateral (
      select count(*)::int alts,
             count(*) filter (where not coalesce(a.shortage_active, false))::int alts_available,
             count(*) filter (where exists (select 1 from watchlist_item w2 where w2.pharmacy_id = ${pharmacyId} and w2.vnr = a.vnr))::int alts_mine
      from pack_index a
      where pi.substitution_group is not null and a.substitution_group = pi.substitution_group
        and a.vnr <> pi.vnr and a.human and a.on_market) al on true
    where w.pharmacy_id = ${pharmacyId}
    order by pi.shortage_active desc nulls last, coalesce(fs.probability, fo.probability, 0) desc, pi.name`;
}

export type ShelfNews = {
  id: string; kind: string; country: string | null; company: string | null; cause_quote: string;
  product_text: string | null; substance_text: string | null;
  published_at: Date | null; source_url: string; source_domain: string; official: boolean;
  // `pack` is the register name alone (the label compares it with the report's product text); `name` adds the strength.
  affected: { vnr: string; name: string; pack: string; match_on: string }[];
};

// Latest Keenable signals that touch a medicine on this pharmacy's shelf, official sources first. A pack whose
// route the report's product text rules out is not listed; a report with no pack left is not shown (ARC-125).
export async function shelfNews(pharmacyId: string, limit = 5, db = sql): Promise<ShelfNews[]> {
  return db<ShelfNews[]>`
    select s.id::text, s.kind, s.country, s.company, s.cause_quote, s.product_text, s.substance_text, s.published_at,
           s.source_url, s.source_domain, s.official,
           jsonb_agg(distinct jsonb_build_object('vnr', pi.vnr, 'name', concat_ws(' ', pi.name, pi.strength), 'pack', pi.name,
                                                 'match_on', sp.match_on)) affected
    from watchlist_item w
    join pack_index pi on pi.vnr = w.vnr
    join signal_product sp on sp.product_id = pi.product_id
    join signal s on s.id = sp.signal_id
    where w.pharmacy_id = ${pharmacyId} and s.published_at > now() - interval '90 days' and not ${otherRouteSql()}
    group by s.id
    order by s.official desc, s.published_at desc nulls last
    limit ${limit}`;
}

export type IllnessRow = {
  region: string; pathogen: Pathogen; validated: boolean; last_complete_week: Date; forecast_start: Date; forecast_end: Date;
  cases_last_2w: number; cases_prev_2w: number | null; predicted_ratio: number; ratio_used: number; surge_alert: boolean;
  summary: string; source_url: string; quote: string; fetched_at: Date;
  // This run's own walk-forward score for the pathogen (metrics.model_by_pathogen), null if the run stored none.
  backtest: { caught: number; surge_events: number } | null;
};

/** The rows of the newest illness run, with that run's backtest per pathogen. `db` lets a test run it in a transaction. */
export const illnessRows = (county: string | null, db = sql) => db<IllnessRow[]>`
    select f.region, f.pathogen, f.validated, f.last_complete_week, f.forecast_start, f.forecast_end, f.cases_last_2w, f.cases_prev_2w,
           f.predicted_ratio, f.ratio_used, f.surge_alert, f.summary, f.source_url, f.quote, f.fetched_at,
           r.metrics->'model_by_pathogen'->f.pathogen backtest
    from illness_forecast f join model_run r on r.id = f.run_id
    where f.run_id = ${latestRun("surge")} and f.region in ('FI', ${county ?? "FI"})
    order by f.region, f.pathogen`;

/** Latest published illness forecast: the national rows (they drive the sell-out maths) and the pharmacy's county. */
export async function illness(county: string | null) {
  const rows = await illnessRows(county);
  const national = rows.filter((r) => r.region === "FI");
  const { ratios, stale } = waveRatios(national, new Date().toISOString().slice(0, 10));
  return { national, county: rows.filter((r) => r.region !== "FI"), ratios, stale };
}

export type PackHit = { vnr: string; name: string; strength: string | null; form: string | null; size_text: string | null; shortage_active: boolean | null };

/** The first SEARCH_LIMIT packs on the market for a name, substance or VNR, and how many match in all. */
export async function searchPacks(q: string): Promise<{ rows: PackHit[]; total: number }> {
  const term = parseTerm(q);
  if (!term) return { rows: [], total: 0 };
  // Typed % and _ are letters here, not wildcards. The count rides on the same scan (about 10 ms on the register).
  // substance_names is English only; atc_name is Fimea's Finnish name for the ATC code (parasetamoli, metformiini).
  const named = (t: string) => {
    const like = likeEscape(t);
    return sql`(name ilike ${like + "%"} or substance_names ilike ${"%" + like + "%"} or atc_name ilike ${"%" + like + "%"})`;
  };
  const strength = term.strength ? sql`or (strength ~ ${term.strength.re} and ${named(term.strength.base)})` : sql``;
  const found = await sql<(PackHit & { total: number })[]>`
    select vnr, name, strength, form, size_text, shortage_active, count(*) over ()::int as total from pack_index
    where human and on_market and (vnr = ${term.vnr} or ${named(term.text)} ${strength})
    order by (vnr = ${term.vnr}) desc, name, strength limit ${SEARCH_LIMIT}`;
  return { rows: found as PackHit[], total: found[0]?.total ?? 0 };
}

type PackRow = {
  vnr: string; product_id: string; name: string; strength: string | null; form: string | null; route: string | null;
  size_text: string | null; substitution_group: string | null; substance_ids: number[]; substance_names: string | null;
  narcotic: string | null; pkv: string | null; special_permit: boolean; human: boolean; on_market: boolean;
  shortage_active: boolean | null; shortage_start: Date | null; shortage_end: Date | null; shortage_notified: Date | null;
  mah: string | null; atc: string | null; atc_name: string | null; eu_critical: boolean | null; mandatory_reserve: boolean | null;
  market_end?: Date | null;
};

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export function toPack(r: PackRow): Pack {
  return {
    vnr: r.vnr, productId: r.product_id, name: r.name, strength: r.strength, form: r.form, route: r.route,
    sizeText: r.size_text, substitutionGroup: r.substitution_group, substanceIds: r.substance_ids ?? [],
    narcotic: r.narcotic, pkv: r.pkv, specialPermit: r.special_permit, human: r.human, onMarket: r.on_market,
    shortage: r.shortage_active ? { start: iso(r.shortage_start), end: iso(r.shortage_end) } : null, mah: r.mah,
    marketEnd: iso(r.market_end ?? null),
  };
}

// Written by predict.publish (migration 0008): only what the slip model and its labels say.
export type SlipExplanation = {
  drivers: string[]; // plain language, ending in "(+)" (raises the slip risk) or "(-)" (lowers it)
  evidence: { text: string; sources: string[] }[];
  rationale: string; official_end: string; end_if_slips: string | null; expected_slip_days: number;
};

export type PackSignal = {
  id: string; kind: string; country: string | null; company: string | null; cause_quote: string; expected_end: Date | null;
  product_text: string | null; substance_text: string | null;
  published_at: Date | null; source_url: string; source_domain: string; official: boolean; match_on: string;
  other_route: boolean; // the product text names an injection or infusion and the pack is taken by mouth, or the reverse
};

/** Web reports tied to a pack's product in the shelf's 120 days. Reports that name another route come last, so they
 *  never push one that may concern the pack out of the 30. `db` lets a test run it in a transaction. */
export const packSignals = (vnr: string, db = sql) => db<PackSignal[]>`
    select s.id, s.kind, s.country, s.company, s.cause_quote, s.expected_end, s.product_text, s.substance_text, s.published_at,
           s.source_url, s.source_domain, s.official, sp.match_on, ${otherRouteSql()} other_route
    from pack_index pi join signal_product sp on sp.product_id = pi.product_id join signal s on s.id = sp.signal_id
    where pi.vnr = ${vnr} and s.published_at > now() - interval '120 days'
    order by other_route, s.official desc, s.published_at desc nulls last limit 30`;

export async function packDetail(vnr: string) {
  // All six queries at once (each is a database round trip); signals look up the product through the pack itself.
  const [[row], [onset], [slip], history, changes, signals] = await Promise.all([
    sql<PackRow[]>`select * from pack_index where vnr = ${vnr}`,
    sql`select probability, abstained, drivers, horizon_days, (select as_of from model_run where id = run_id) as_of from forecast
        where vnr = ${vnr} and kind = 'onset' and run_id = ${latestRun("onset")}`,
    sql<{ probability: number; predicted_end: Date | null; drivers: unknown; abstained: boolean; explanation: SlipExplanation | null; as_of: Date }[]>`
    select probability, predicted_end, drivers, abstained, explanation, (select as_of from model_run where id = run_id) as_of from forecast
    where vnr = ${vnr} and kind = 'slip' and run_id = ${latestRun("slip")}`,
    sql<{ observed_at: Date; end_date: Date | null; start_date: Date | null; source: string; source_url: string | null }[]>`
    select observed_at, end_date, start_date, source, source_url from end_date_observation where vnr = ${vnr} order by observed_at`,
    sql`select seen_on, kind, old_value, new_value from shortage_change where vnr = ${vnr} order by seen_on`,
    packSignals(vnr),
  ]);
  if (!row) return null;
  // Readings of an earlier shortage of the same pack would make the date look as if it had moved (ARC-117).
  return { pack: row, onset: onset ?? null, slip: slip ?? null, history: history.filter((h) => inEpisode(h, row.shortage_start)), changes, signals };
}

/** The pharmacy's watch row for one pack (stock and usage for the sell-out forecast), or null if not watched. */
export async function watchRow(pharmacyId: string, vnr: string) {
  const [w] = await sql<{ on_hand: number | null; monthly_units: number | null; stock_updated_at: Date | null }[]>`
    select on_hand, monthly_units, stock_updated_at from watchlist_item where pharmacy_id = ${pharmacyId} and vnr = ${vnr}`;
  return w ?? null;
}

export async function ladderInputs(target: PackRow) {
  const ids = target.substance_ids ?? [];
  const same = ids.length
    ? await sql<PackRow[]>`select * from pack_index where human and on_market and substance_ids = ${ids}::int[]`
    : [];
  // Step 3 offers other packs that can be had: the same filter as `same`, never the prescribed pack (ARC-104).
  const sp = ids.length
    ? await sql<PackRow[]>`select * from pack_index where special_permit and human and on_market
                           and substance_ids = ${ids}::int[] and vnr <> ${target.vnr}`
    : [];
  const rules = await sql<{ country: string; substance_text: string; rule_text: string; valid_from: Date | null; valid_to: Date | null; source_url: string }[]>`
    select country, substance_text, rule_text, valid_from, valid_to, source_url from regulator_rule
    where substance_id = any(${ids}::int[]) and official`;
  const guidance = await sql<{ country: string | null; cause_quote: string; source_url: string; published_at: Date | null }[]>`
    select s.country, s.cause_quote, s.source_url, s.published_at from signal s
    where s.substance_id = any(${ids}::int[]) and s.official and s.kind in ('regulator_rule','foreign_shortage')
    order by s.published_at desc nulls last limit 8`;
  return {
    sameSubstance: same.map(toPack),
    specialPermit: sp.map(toPack),
    rules: rules.map<RegulatorRule>((r) => ({ country: r.country, substanceText: r.substance_text, ruleText: r.rule_text, validFrom: iso(r.valid_from), validTo: iso(r.valid_to), sourceUrl: r.source_url })),
    guidance: guidance.map<Guidance>((g) => ({ country: g.country ?? "EU", quote: g.cause_quote, sourceUrl: g.source_url, publishedAt: iso(g.published_at) })),
  };
}

// The queries run at the same time: each is a network round trip to the database, and in sequence they added up.
export async function trackRecord() {
  const [[onset], [slip], [surge], [counts]] = await Promise.all([
    sql<{ id: string; as_of: Date; params: Record<string, unknown> | null; metrics: Record<string, unknown> }[]>`
    select id, as_of, params, metrics from model_run where id = ${latestRun("onset")}`,
    sql<{ id: string; as_of: Date; metrics: Record<string, unknown> }[]>`
    select id, as_of, metrics from model_run where id = ${latestRun("slip")}`,
    sql<{ id: string; as_of: Date; metrics: Record<string, unknown> }[]>`
    select id, as_of, metrics from model_run where id = ${latestRun("surge")}`,
    sql<{ products: number; packs: number; short: number; signals: number; observations: number; register: string }[]>`
    select (select count(*) from product)::int products, (select count(*) from pack_index where on_market)::int packs,
           (select count(*) from shortage_current where active)::int short, (select count(*) from signal)::int signals,
           (select count(*) from end_date_observation)::int observations,
           (select batch || ' (' || run_date || ')' from register_version order by loaded_at desc limit 1) register`,
  ]);
  return { onset: onset ?? null, slip: slip ?? null, surge: surge ?? null, counts };
}

// Landing page: today's real outlook (no example rows) and one shortage whose announced return date kept moving.
// Oral and topical packs only: hospital injectables would mean nothing to a community pharmacy.
export type OutlookRow = {
  vnr: string; name: string; strength: string | null; form: string | null; substance_names: string | null;
  shortage_active: boolean; shortage_end: Date | null; onset: number | null; slip: number | null; predicted_end: Date | null;
};
export type MovingDate = {
  vnr: string; name: string; strength: string | null; substance_names: string | null; shortage_end: Date | null;
  slip: number; predicted_end: Date | null; history: { seen: Date; end: Date }[];
};

export async function landing() {
  const [short, risk, [moving], [reg]] = await Promise.all([
    sql<OutlookRow[]>`
    select * from (
      select distinct on (pi.name, pi.strength) pi.vnr, pi.name, pi.strength, pi.form, pi.substance_names, true shortage_active,
             pi.shortage_end, null::real onset, fs.probability slip, fs.predicted_end
      from forecast fs join pack_index pi on pi.vnr = fs.vnr
      where fs.kind = 'slip' and fs.run_id = ${latestRun("slip")} and ${slipCurrentSql()}
        and pi.human and pi.on_market and pi.shortage_active and pi.form !~* '(injektio|infuusio)'
      order by pi.name, pi.strength, fs.probability desc) t
    order by slip desc, name limit 2`,
    sql<OutlookRow[]>`
    select * from (
      select distinct on (pi.name, pi.strength) pi.vnr, pi.name, pi.strength, pi.form, pi.substance_names, false shortage_active,
             null::date shortage_end, fo.probability onset, null::real slip, null::date predicted_end
      from forecast fo join pack_index pi on pi.vnr = fo.vnr
      where fo.kind = 'onset' and fo.run_id = ${latestRun("onset")} and not fo.abstained
        and pi.human and pi.on_market and not coalesce(pi.shortage_active, false) and pi.form !~* '(injektio|infuusio)'
      order by pi.name, pi.strength, fo.probability desc) t
    order by onset desc, name limit 3`,
    // The example that tells the story best: every new date later than the one before, and our own date later still.
    // Most changes and the highest chance break ties; a shortage whose dates jumped back and forth only if none fits.
    sql<Omit<MovingDate, "history">[]>`
    with dates as (
      select e.vnr, e.end_date, min(e.observed_at) seen from end_date_observation e join pack_index pi on pi.vnr = e.vnr
      where e.end_date is not null and ${inEpisodeSql()} group by e.vnr, e.end_date),
    steps as (select vnr, end_date, end_date < lag(end_date) over (partition by vnr order by seen) earlier from dates),
    moves as (select vnr, count(*) n, not coalesce(bool_or(earlier), false) only_later from steps group by vnr having count(*) >= 2)
    select pi.vnr, pi.name, pi.strength, pi.substance_names, pi.shortage_end, fs.probability slip, fs.predicted_end
    from moves m join pack_index pi on pi.vnr = m.vnr
    join forecast fs on fs.vnr = m.vnr and fs.kind = 'slip' and fs.run_id = ${latestRun("slip")} and ${slipCurrentSql()}
    where pi.shortage_active and pi.human and pi.on_market and pi.form !~* '(injektio|infuusio)'
    order by m.only_later desc, coalesce(fs.predicted_end > pi.shortage_end, false) desc, m.n desc, fs.probability desc, pi.name limit 1`,
    sql<{ run_date: Date | null }[]>`select run_date from register_version order by loaded_at desc limit 1`,
  ]);
  // One point per announced date, at the first time a source showed it (the same date is often seen by several sources).
  const history = moving
    ? await sql<{ seen: Date; end: Date }[]>`
        select min(e.observed_at) seen, e.end_date "end" from end_date_observation e join pack_index pi on pi.vnr = e.vnr
        where e.vnr = ${moving.vnr} and e.end_date is not null and ${inEpisodeSql()} group by e.end_date order by min(e.observed_at)`
    : [];
  return {
    outlook: [...short, ...risk],
    moving: moving && history.length >= 2 ? { ...moving, history } as MovingDate : null,
    today: reg?.run_date ?? new Date(),
  };
}
