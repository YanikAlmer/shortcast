// The Swiss stock-up list (early-warning plan, task E6): what to order earlier this week, and why.
// early_warning/stockup.py builds the list every week into the ch_ tables; this module reads it and turns each
// row into a draft quantity through rule R5. Models predict, rules decide, pharmacists approve: nothing here
// places an order, and a pack the supplier cannot deliver gets no quantity at all.
//
// Reading takes the database client as an argument (the page passes lib/sql.ts), so the rules below are unit-tested
// without a database.

import type { Sql } from "postgres";
import { r5Cap, r5SurgeCap, type RuleResult } from "./rules";
import { HORIZON_DAYS, LEAD_DAYS, SAFETY_DAYS } from "./surge";

export type Level = "low" | "watch" | "high";
export type Kind = "supplier" | "shelf" | "both";
export type ReasonType = "bwl_sibling" | "bwl_announced" | "bwl_duration" | "illness_wave";
export type Reason = { type: ReasonType; text: string; source_url: string; source_label: string; data_url?: string | null }; // data_url: the CSV behind a BAG page link

export type StockupItem = {
  gtin: string;
  name: string;
  packSize: string | null;
  holder: string | null;
  atc: string | null;
  risk: Level;
  kind: Kind | null;
  reasons: Reason[];
  supplierRisk: Level;
  supplierRank: number | null;
  supplierNote: string | null;
  reportedShort: boolean;
  shelfRisk: Level | null;
  shelfStatus: string | null;
  shelfNote: string | null;
  uplift: number | null;
  onHand: number | null;
  monthlyUnits: number | null;
  selloutDate: string | null;
  orderBy: string | null;
  alternativeAvailable: boolean | null;
  alternative: { gtin: string; name: string; pack_size: string | null; holder: string } | null;
  suggestion: Suggestion;
};

export type Pathogen = {
  ratio_2w: number; ratio_used: number; ratio_4w: number | null; validated: boolean; alert: boolean;
  cases_last_2w: number; cases_prev_2w: number | null; week: string; unit: string; summary: string; source_url: string; data_url?: string;
};

export type RunParams = {
  cutoffs: { rank_high: number; rank_watch: number; band_rates: Record<"high" | "watch" | "low" | "all", [number, number]> };
  bwl_last_snapshot: string;
  bwl_source: string;
  substances: number;
  register_date: string;
  register_source: string;
  illness: { data_version: string; pathogens: Record<string, Pathogen> };
  illness_map: { wave: string; medicines: string; categories: string[] }[];
  categories: Record<string, { label: string; elasticity: number; mix: Record<string, number> }>;
};

export type Stockup = {
  pharmacy: { id: string; name: string; canton: string | null; demo: boolean };
  run: { id: number; asOf: string; createdAt: string; params: RunParams };
  items: StockupItem[];
};

// ───────────────────────── quantities (R5) ─────────────────────────

/** The days a draft order covers. A supplier risk stocks up to R5's 30-day window, never beyond it; a shelf
 *  run-out only bridges to the next delivery after the wave (lead + two weeks + safety, as web/lib/surge.ts). */
export const SUPPLIER_DAYS = 30;
export const SHELF_DAYS = LEAD_DAYS + HORIZON_DAYS + SAFETY_DAYS;

export type Suggestion =
  | { kind: "blocked"; units: null; text: string }          // the pack itself is short at the supplier
  | { kind: "none"; units: 0; text: string }                // low risk: nothing extra to order
  | { kind: "pharmacist"; units: null; rule: RuleResult; text: string } // usage unknown
  | { kind: "draft"; units: number; requested: number; days: number; rule: RuleResult; text: string };

type ForSuggestion = Pick<StockupItem, "risk" | "kind" | "reportedShort" | "uplift" | "onHand" | "monthlyUnits">;

/** Units sold over `days` when the first two weeks run at `u` times the normal rate (as web/lib/surge.ts). */
export function demand(monthlyUnits: number, u: number, days: number): number {
  const daily = monthlyUnits / 30;
  const surge = Math.min(days, HORIZON_DAYS);
  return daily * (surge * u + (days - surge));
}

export function suggest(it: ForSuggestion): Suggestion {
  if (it.reportedShort)
    return { kind: "blocked", units: null, text: "No quantity: BWL lists this pack as short. An order would not arrive and would only drain what stock is left." };
  if (it.risk === "low") return { kind: "none", units: 0, text: "No extra order needed this week." };
  if (!it.monthlyUnits) {
    const { rule } = r5Cap(0, null);
    return { kind: "pharmacist", units: null, rule, text: "Usage unknown: you set the quantity." };
  }
  const u = Math.max(1, it.uplift ?? 1);
  const onHand = it.onHand ?? 0;
  const days = it.kind === "shelf" ? SHELF_DAYS : SUPPLIER_DAYS;
  const requested = Math.max(0, Math.ceil(demand(it.monthlyUnits, u, days) - onHand));
  const { allowed, rule } = r5SurgeCap(requested, it.monthlyUnits, u, onHand);
  const text = allowed === 0
    ? `Your stock already covers ${days} days of forecast need.`
    : `Enough for ${days} days at the forecast rate, minus the ${onHand} you have.`;
  return { kind: "draft", units: allowed, requested, days, rule, text };
}

/** A quantity the pharmacist types in, checked against the same cap. */
export function checkQuantity(q: number, it: Pick<StockupItem, "uplift" | "onHand" | "monthlyUnits">): { allowed: number; rule: RuleResult } {
  const requested = Math.max(0, Math.floor(q));
  if (!it.monthlyUnits) return r5Cap(requested, null);
  return r5SurgeCap(requested, it.monthlyUnits, Math.max(1, it.uplift ?? 1), it.onHand ?? 0);
}

// ───────────────────────── reading ─────────────────────────

export type ItemRow = {
  gtin: string; name: string; pack_size: string | null; holder: string | null; atc: string | null;
  risk: Level; kind: Kind | null; reasons: Reason[] | null; supplier_risk: Level; supplier_rank: number | null;
  supplier_note: string | null; reported_short: boolean; shelf_risk: Level | null; shelf_status: string | null;
  shelf_note: string | null; uplift: number | null; on_hand: number | null; monthly_units: number | null;
  sellout_date: string | null; order_by: string | null; alternative_available: boolean | null;
  alternative: StockupItem["alternative"];
};

const ORDER: Record<Level, number> = { high: 0, watch: 1, low: 2 };

export function toItem(r: ItemRow): StockupItem {
  const base = {
    gtin: r.gtin, name: r.name, packSize: r.pack_size, holder: r.holder, atc: r.atc, risk: r.risk, kind: r.kind,
    reasons: r.reasons ?? [], supplierRisk: r.supplier_risk, supplierRank: r.supplier_rank, supplierNote: r.supplier_note,
    reportedShort: r.reported_short, shelfRisk: r.shelf_risk, shelfStatus: r.shelf_status, shelfNote: r.shelf_note,
    uplift: r.uplift == null ? null : Number(r.uplift), onHand: r.on_hand,
    monthlyUnits: r.monthly_units == null ? null : Number(r.monthly_units),
    selloutDate: r.sellout_date, orderBy: r.order_by, alternativeAvailable: r.alternative_available, alternative: r.alternative,
  };
  return { ...base, suggestion: suggest(base) };
}

/** Most urgent first: risk, then the earliest order-by date, then the name. */
export function sortItems(items: StockupItem[]): StockupItem[] {
  return [...items].sort((a, b) => ORDER[a.risk] - ORDER[b.risk] || (a.orderBy ?? "9999").localeCompare(b.orderBy ?? "9999") || a.name.localeCompare(b.name));
}

/** The pharmacy's own Swiss list if it has one; otherwise the demo pharmacy's, which the page labels as demo data. */
export async function loadStockup(db: Sql, pharmacyId: string): Promise<Stockup | null> {
  const [ph] = await db<{ id: string; name: string; canton: string | null; demo: boolean }[]>`
    select id::text, name, canton, demo from ch_pharmacy
    where pharmacy_id = ${pharmacyId} or demo
    order by (pharmacy_id = ${pharmacyId}) desc nulls last, created_at limit 1`;
  if (!ph) return null;
  const [run] = await db<{ id: number; as_of: string; created_at: string; params: RunParams }[]>`
    select r.id::int, r.as_of::text, r.created_at::text, r.params from ch_stockup_run r
    where r.id = (select max(run_id) from ch_stockup_item where ch_pharmacy_id = ${ph.id}::uuid)`;
  if (!run) return null;
  const rows = await db<ItemRow[]>`
    select i.gtin, p.name, p.pack_size, p.holder, p.atc, i.risk, i.kind, i.reasons, i.supplier_risk, i.supplier_rank,
           i.supplier_note, i.reported_short, i.shelf_risk, i.shelf_status, i.shelf_note, i.uplift::float8 uplift,
           i.on_hand, i.monthly_units::float8 monthly_units, i.sellout_date::text, i.order_by::text,
           i.alternative_available, i.alternative
    from ch_stockup_item i join ch_pack p using (gtin)
    where i.run_id = ${run.id} and i.ch_pharmacy_id = ${ph.id}::uuid`;
  return {
    pharmacy: ph,
    run: { id: run.id, asOf: run.as_of, createdAt: run.created_at, params: run.params },
    items: sortItems(rows.map(toItem)),
  };
}
