import { freshTimestamp, signingKey, verifyKeenable } from "@/lib/keenable-webhook";
import { logEvent, sql } from "@/lib/sql";
import { MAX_BODY, readCapped, tooLarge } from "@/lib/webhook-body";

// Keenable Monitors webhook (Standard Webhooks, checked in lib/keenable-webhook.ts), deduplicated on webhook-id.
// The full Claude extraction runs in pipeline/keenable_signals.py; here we store the result and raise an alert
// for watchlists that hold a product with a substance named in the result.

export async function POST(req: Request) {
  const key = signingKey(process.env.KEENABLE_WEBHOOK_SECRET);
  const id = req.headers.get("webhook-id"), ts = req.headers.get("webhook-timestamp"), sig = req.headers.get("webhook-signature");
  // Everything that can be judged without the body is judged before it is read.
  if (!key || !id || !sig || !freshTimestamp(ts)) return new Response("invalid signature", { status: 401 });
  const raw = await readCapped(req, MAX_BODY.keenable);
  if (raw === null) return tooLarge();
  if (!verifyKeenable(raw, id, ts, sig, key)) return new Response("invalid signature", { status: 401 });
  const event = JSON.parse(raw) as { id: string; type: string; data?: { monitor_id?: string; result?: Record<string, string> } };
  const inserted = await sql`insert into webhook_event (provider, event_id, event_type, payload, processed_at)
                             values ('keenable', ${id}, ${event.type}, ${sql.json(event as never)}, now())
                             on conflict do nothing returning event_id`;
  if (!inserted.length) return Response.json({ ok: true, duplicate: true });

  if (event.type === "monitor.result.found" && event.data?.result) {
    const r = event.data.result;
    const text = `${r.title ?? ""} ${r.summary ?? ""}`.toLowerCase();
    // Substances named in the result (whole-word match on the first word of the INN, 5+ letters).
    const hits = await sql<{ substance: string; watchlists: number; packs: number }[]>`
      with s as (select distinct lower(split_part(name_en, ' ', 1)) w from substance where length(split_part(name_en, ' ', 1)) >= 5)
      select s.w substance, count(distinct wi.pharmacy_id)::int watchlists, count(distinct pi.vnr)::int packs
      from s join pack_index pi on lower(pi.substance_names) like s.w || '%'
      left join watchlist_item wi on wi.vnr = pi.vnr
      where ${text} ~ ('\\m' || s.w || '\\M') and pi.on_market
      group by s.w order by watchlists desc limit 5`;
    const summary = hits.length
      ? hits.map((h) => `${h.substance} (${h.packs} packs, ${h.watchlists} watchlists)`).join(", ")
      : "no Finnish product matched";
    await logEvent("keenable", `Monitor result: ${r.title ?? r.url} → ${summary}`, { url: r.url, monitor: event.data.monitor_id, hits });
  } else {
    await logEvent("keenable", `Monitor event ${event.type}`, { id });
  }
  return Response.json({ ok: true });
}
