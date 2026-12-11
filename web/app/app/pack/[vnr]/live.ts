"use server";
import { revalidatePath } from "next/cache";
import { takeBudget } from "@/lib/daily-budget";
import { fetchPages, search } from "@/lib/keenable";
import { matchesPack, parseBlock, RETURN_DATE_PROMPT, RETURN_DATE_SCHEMA, verifyLines, type ShortLine } from "@/lib/keenable-live";
import { requirePharmacy } from "@/lib/session";
import { logEvent, sql } from "@/lib/sql";

// "Check live now" on the pack page (ARC-32): two Keenable calls while the pharmacist waits.
// 1. Fetch with a JSON schema reads the pack's Pharmaca Fennica page live; R1 keeps only lines found verbatim and
//    the return date becomes an end_date_observation (source keenable_live), the same record the nightly pipeline
//    writes. It never writes forecast, model_run or signal rows (the slip trigger and the onset features own those).
// 2. Search in realtime mode finds shortage news from the last 30 days. Shown, not stored.
// No credit is charged; both calls are logged with their latency so the demo shows the machine.
// At most BUDGETS.live_check.perDay presses per pharmacy in 24 hours (lib/daily-budget.ts): the calls run on our key.

type Row = { vnr: string; product_id: string; name: string; form: string | null; strength: string | null; size_text: string | null;
             substance_names: string | null; shortage_end: Date | null };

export type LiveFetch = {
  kind: "live_fetch"; vnr: string; ms: number; url: string | null; method: "schema" | "parser" | null;
  line: ShortLine | null; lines: number; rejected: number; stored: boolean; error?: string;
};
export type LiveSearch = {
  kind: "live_search"; vnr: string; ms: number; query: string; results: { title: string; url: string; snippet: string; published_at: string | null }[];
  error?: string;
};

// Same rule as find_page in pipeline/keenable_history.py: a known source_page wins; otherwise an /spc/ page whose
// title starts with the product name and form. A found URL is used for this request only, never saved, so the
// nightly pipeline's source_page stays its own.
async function pageFor(row: Row): Promise<{ url: string | null; ms: number }> {
  const key = `${row.name.toUpperCase()}|${row.form ?? ""}`;
  const [known] = await sql<{ url: string }[]>`select url from source_page where product_key = ${key}`;
  if (known) return { url: known.url, ms: 0 };
  const { json, ms } = await search(`${row.name} ${row.form ?? ""} Pharmaca Fennica valmisteyhteenveto saatavuushäiriö`,
    { site: "pharmacafennica.fi", max_results: 5, snippet_max_length: 180 });
  const want = `${row.name} ${row.form ?? ""}`.trim().toUpperCase();
  const hit = json.results.find((r) => r.url.includes("/spc/") && r.title.toUpperCase().startsWith(want));
  return { url: hit?.url ?? null, ms };
}

async function liveFetch(row: Row, siblings: Row[], pharmacyId: string): Promise<LiveFetch> {
  const out: LiveFetch = { kind: "live_fetch", vnr: row.vnr, ms: 0, url: null, method: null, line: null, lines: 0, rejected: 0, stored: false };
  try {
    const page = await pageFor(row);
    out.url = page.url;
    if (!page.url) throw new Error("no Pharmaca Fennica page found for this product");
    const { json, ms } = await fetchPages([page.url], { schema: RETURN_DATE_SCHEMA, prompt: RETURN_DATE_PROMPT, max_chars: 20000 }, 0);
    out.ms = ms + page.ms;
    const r = json.results[0];
    if (!r?.content) throw new Error(r?.error ? JSON.stringify(r.error).slice(0, 160) : "empty page");
    const found = (r.structured?.unavailable as { line?: string }[] | undefined) ?? null;
    let lines: ShortLine[];
    if (found && !r.answer_error) {
      const v = verifyLines(found, r.content);
      lines = v.kept;
      out.rejected = v.rejected.length;
      out.method = "schema";
    } else {
      lines = parseBlock(r.content);
      out.method = "parser";
    }
    out.lines = lines.length;
    // Only a line that fits this pack and no other pack of the product (a wrong pack is worse than none).
    const mine = lines.filter((l) => matchesPack(l, row) && siblings.every((s) => s.vnr === row.vnr || !matchesPack(l, s)));
    out.line = mine.length === 1 ? mine[0] : null;
    if (out.line?.end) {
      // One live observation per pack, end date and day: "Check again" must not inflate the history.
      const ins = await sql`insert into end_date_observation (vnr, product_id, observed_at, start_date, end_date, source, source_url, quote)
                            select ${row.vnr}, ${row.product_id}, now(), ${out.line.start}, ${out.line.end}, 'keenable_live', ${page.url}, ${out.line.quote}
                            where not exists (select 1 from end_date_observation where vnr = ${row.vnr} and source = 'keenable_live'
                                              and end_date = ${out.line.end} and observed_at::date = current_date)
                            returning id`;
      out.stored = ins.length > 0;
    }
    const said = out.line
      ? `back ${out.line.end ?? "with no date"} ("${out.line.quote}")`
      : `${lines.length} short line(s) on the page, none matching only this pack`;
    await logEvent("keenable", `POST /v1/fetch live + JSON schema (${out.ms} ms): ${row.name} ${row.strength ?? ""} ${said}` +
      (out.rejected ? `; R1 dropped ${out.rejected} line(s) not on the page` : ""), out, pharmacyId);
  } catch (e) {
    // Keenable's own words (up to 200 characters of its body) stay in data; the message is ours.
    out.error = String(e instanceof Error ? e.message : e);
    await logEvent("keenable", `Live page read failed for ${row.name}`, out, pharmacyId);
  }
  return out;
}

async function liveSearch(row: Row, pharmacyId: string): Promise<LiveSearch> {
  const substance = (row.substance_names ?? row.name).split(/[,;]/)[0].trim();
  const query = `${substance} medicine shortage, supply disruption or discontinuation`;
  const out: LiveSearch = { kind: "live_search", vnr: row.vnr, ms: 0, query, results: [] };
  try {
    const { json, ms } = await search(query, {
      mode: "realtime", published_after: "30d", max_results: 5, snippet_max_length: 280,
      objective: `A Finnish pharmacist holds ${row.name} ${row.strength ?? ""} (${substance}); find news from regulators, ` +
        "manufacturers or the press in any country that says it is or will be in short supply, and for how long.",
    });
    out.ms = ms;
    out.results = json.results.map((r) => ({ title: r.title, url: r.url, snippet: r.snippet ?? "", published_at: r.published_at ?? null }));
    await logEvent("keenable", `POST /v1/search realtime (${ms} ms): ${out.results.length} result(s) from the last 30 days for ${substance}`, out, pharmacyId);
  } catch (e) {
    out.error = String(e instanceof Error ? e.message : e);
    await logEvent("keenable", `Realtime search failed for ${substance}`, out, pharmacyId);
  }
  return out;
}

export async function checkLive(f: FormData) {
  const { pharmacy } = await requirePharmacy();
  const vnr = String(f.get("vnr") ?? "");
  const [row] = await sql<Row[]>`select vnr, product_id, name, form, strength, size_text, substance_names, shortage_end from pack_index where vnr = ${vnr}`;
  if (!row) return;
  // Used up: no Keenable call; the page shows the limit instead of the button.
  if (!(await takeBudget(pharmacy.id, "live_check", { vnr }))) {
    revalidatePath(`/app/pack/${vnr}`);
    return;
  }
  const siblings = await sql<Row[]>`select vnr, product_id, name, form, strength, size_text, substance_names, shortage_end from pack_index
                                    where upper(name) = upper(${row.name}) and coalesce(form,'') = coalesce(${row.form},'')`;
  await Promise.all([liveFetch(row, siblings, pharmacy.id), liveSearch(row, pharmacy.id)]);
  revalidatePath(`/app/pack/${vnr}`);
}
