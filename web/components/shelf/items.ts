import "server-only";
import { cache } from "react";
import { callsToApprove } from "@/lib/comms/approvals";
import { illness, shelf, type ShelfRow } from "@/lib/data";
import { canSeeForecast, canSeeSellOut, unlockedVnrs, type Access } from "@/lib/access";
import { plan } from "@/lib/session";
import { adminDb } from "@/lib/supabase/admin";
import { countyFor, sellOut, type Pathogen } from "@/lib/surge";
import type { ShelfItem } from "./types";

// The app shell (the count next to Today) and the page both need the shelf, the illness forecast and the calls
// waiting for approval in one request; cache() answers each once instead of asking the database twice.
export const shelfRows = cache((pharmacyId: string) => shelf(pharmacyId));
export const illnessFor = cache((city: string | null) => illness(countyFor(city)));
/** Patient calls the system proposes and the pharmacist has not approved yet. Reads only; nothing is sent from here. */
export const proposalsFor = cache((id: string, name: string) => callsToApprove(adminDb(), { id, name }));

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

export type GatedRow = ShelfRow & { locked: boolean };

/** The shelf with the paywall already applied: what every page under /app reads. Once per request. */
export const gatedShelf = cache(async (pharmacyId: string) => {
  const [rows, p] = await Promise.all([shelfRows(pharmacyId), plan(pharmacyId)]);
  return gateRows(rows, p);
});

/**
 * The paywall applied to the shelf (lib/access.ts): a watched medicine beyond the free limit keeps its name, stock
 * and Fimea status, but its forecasts are removed here, before any page sees them. Nothing downstream can leak them.
 */
export function gateRows(rows: ShelfRow[], access: Pick<Access, "paid" | "watchLimit">): GatedRow[] {
  const open = unlockedVnrs(access, rows);
  return rows.map((r) => canSeeForecast(access, r.vnr, open) ? { ...r, locked: false }
    : { ...r, locked: true, onset: null, abstained: null, drivers: null, slip: null, predicted_end: null });
}

/**
 * Shelf rows with the sell-out forecast worked out for each, in the shape the client components take. Without the
 * plan (`access.paid` false) the sell-out forecast is not worked out at all: the stock count shows, the dates do not.
 */
export function toItems(rows: GatedRow[], ratios: Partial<Record<Pathogen, number>>, access: Pick<Access, "paid">): ShelfItem[] {
  const today = new Date().toISOString().slice(0, 10);
  const sell = canSeeSellOut(access);
  return rows.map((r) => {
    const s = sell ? sellOut({
      onHand: r.on_hand, monthlyUnits: r.monthly_units, atc: r.atc, form: r.form, shortageActive: r.shortage_active, ratios, today,
    }) : null;
    return {
      vnr: r.vnr, name: r.name, strength: r.strength, form: r.form, size_text: r.size_text, substance_names: r.substance_names,
      shortage_active: r.shortage_active, shortage_end: iso(r.shortage_end), onset: r.onset, abstained: r.abstained,
      slip: r.slip, predicted_end: iso(r.predicted_end), signals: r.signals,
      alts: r.alts, alts_available: r.alts_available, alts_mine: r.alts_mine,
      onHand: r.on_hand, locked: r.locked, sellOutLocked: !sell && r.on_hand != null && r.monthly_units != null,
      stock: s ? {
        coverDays: Math.round(s.coverDays), selloutDate: s.selloutDate, orderBy: s.orderBy, suggestedQty: s.suggestedQty, status: s.status, uplift: s.uplift,
      } : null,
    };
  });
}
