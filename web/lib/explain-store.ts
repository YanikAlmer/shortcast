import "server-only";
import { illness, type IllnessRow } from "./data";
import { buildFacts, factsKey, type Facts, type RenderedSentence } from "./explain";
import type { Pharmacy } from "./session";
import { sql } from "./sql";
import { countyFor, sellOut, type SellOut } from "./surge";

export type StoredExplanation = {
  path: "claude" | "fallback"; sentences: RenderedSentence[] | null; reason: string | null; model: string | null; created_at: Date;
};

const toFact = (r: IllnessRow) => ({
  pathogen: r.pathogen, region: r.region, cases_prev_2w: r.cases_prev_2w, cases_last_2w: r.cases_last_2w,
  predicted_ratio: r.predicted_ratio, ratio_used: r.ratio_used, validated: r.validated, source_url: r.source_url,
});

/** Everything needed to explain one watched pack, recomputed on the server (never trusted from the form). */
export async function packFacts(pharmacy: Pharmacy, vnr: string, ill?: Awaited<ReturnType<typeof illness>>):
  Promise<{ forecast: SellOut; facts: Facts; key: string } | null> {
  const [row] = await sql<{ name: string; strength: string | null; atc: string | null; form: string | null; shortage_active: boolean | null;
    on_hand: number | null; monthly_units: number | null }[]>`
    select pi.name, pi.strength, pi.atc, pi.form, pi.shortage_active, w.on_hand, w.monthly_units
    from watchlist_item w join pack_index pi on pi.vnr = w.vnr
    where w.pharmacy_id = ${pharmacy.id} and w.vnr = ${vnr}`;
  if (!row || row.on_hand == null || !row.monthly_units) return null;
  const i = ill ?? await illness(countyFor(pharmacy.city));
  const forecast = sellOut({
    onHand: row.on_hand, monthlyUnits: row.monthly_units, atc: row.atc, form: row.form,
    shortageActive: row.shortage_active, ratios: i.ratios, today: new Date().toISOString().slice(0, 10),
  });
  if (!forecast) return null;
  const facts = buildFacts({
    product: [row.name, row.strength].filter(Boolean).join(" "), onHand: row.on_hand, monthlyUnits: row.monthly_units, forecast,
    national: i.national.map(toFact), county: i.county.map(toFact),
  });
  return { forecast, facts, key: factsKey(facts) };
}

// Until migration 0008 is applied the table does not exist: explanations then live in this process only.
const memory = new Map<string, StoredExplanation & { vnr: string; facts_key: string }>();
const missingTable = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: string }).code === "42P01";

export async function storedExplanation(pharmacyId: string, vnr: string, key: string): Promise<StoredExplanation | null> {
  try {
    const [r] = await sql<StoredExplanation[]>`
      select path, sentences, reason, model, created_at from pack_explanation
      where pharmacy_id = ${pharmacyId} and vnr = ${vnr} and facts_key = ${key}`;
    return r ?? null;
  } catch (e) {
    if (missingTable(e)) return memory.get(`${pharmacyId}:${vnr}:${key}`) ?? null;
    throw e;
  }
}

export async function saveExplanation(pharmacyId: string, vnr: string, key: string, facts: Facts, e: Omit<StoredExplanation, "created_at">) {
  try {
    await sql`insert into pack_explanation (pharmacy_id, vnr, facts_key, facts, sentences, path, reason, model)
              values (${pharmacyId}, ${vnr}, ${key}, ${sql.json(facts as never)}, ${e.sentences ? sql.json(e.sentences as never) : null},
                      ${e.path}, ${e.reason}, ${e.model})
              on conflict (pharmacy_id, vnr, facts_key) do update
              set sentences = excluded.sentences, path = excluded.path, reason = excluded.reason, model = excluded.model, created_at = now()`;
    return true;
  } catch (err) {
    if (missingTable(err)) {
      memory.set(`${pharmacyId}:${vnr}:${key}`, { ...e, vnr, facts_key: key, created_at: new Date() });
      return false;
    }
    throw err;
  }
}

/** Every explanation this pharmacy has for today's facts, by VNR (for the surge page). */
export async function explanationsFor(pharmacyId: string, keys: Map<string, string>): Promise<Map<string, StoredExplanation>> {
  if (!keys.size) return new Map();
  try {
    const rows = await sql<(StoredExplanation & { vnr: string; facts_key: string })[]>`
      select vnr, facts_key, path, sentences, reason, model, created_at from pack_explanation
      where pharmacy_id = ${pharmacyId} and vnr in ${sql([...keys.keys()])}`;
    return new Map(rows.filter((r) => keys.get(r.vnr) === r.facts_key).map((r) => [r.vnr, r]));
  } catch (e) {
    if (missingTable(e)) {
      const own = [...memory.entries()].filter(([k, r]) => k.startsWith(`${pharmacyId}:`) && keys.get(r.vnr) === r.facts_key);
      return new Map(own.map(([, r]) => [r.vnr, r]));
    }
    throw e;
  }
}

export type SurgeMetrics = {
  headline: string; seasons: string;
  scores: Record<"model" | "persistence" | "seasonal_naive" | "growth_only",
    { n: number; alerts: number; caught: number; recall: number; precision: number; surge_events: number; mae_log_ratio: number }>;
  as_of: Date;
};

export async function surgeMetrics(): Promise<SurgeMetrics | null> {
  const [r] = await sql<{ metrics: Omit<SurgeMetrics, "as_of">; as_of: Date }[]>`
    select metrics, as_of from model_run where kind = 'surge' order by id desc limit 1`;
  return r?.metrics?.scores ? { ...r.metrics, as_of: r.as_of } : null;
}
