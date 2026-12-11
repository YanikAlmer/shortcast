"use server";

import { shelfRows } from "@/components/shelf/items";
import { searchPacks } from "@/lib/data";
import { requirePharmacy } from "@/lib/session";

export type Hit = { vnr: string; name: string; strength: string | null; size: string | null; form: string | null; short: boolean; mine: boolean };

/** The finder in the top bar: the first matches in Fimea's register for what has been typed. Reads only. */
export async function lookup(q: string): Promise<{ total: number; hits: Hit[] }> {
  const { pharmacy } = await requirePharmacy();
  const term = String(q ?? "").trim().slice(0, 80);
  if (term.length < 2) return { total: 0, hits: [] };
  const [{ rows: found, total }, rows] = await Promise.all([searchPacks(term), shelfRows(pharmacy.id)]);
  const mine = new Set(rows.map((r) => r.vnr));
  return {
    total,
    hits: found.slice(0, 7).map((f) => ({
      vnr: f.vnr, name: f.name, strength: f.strength, size: f.size_text, form: f.form, short: Boolean(f.shortage_active), mine: mine.has(f.vnr),
    })),
  };
}
