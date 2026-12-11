import { safeEqual } from "@/lib/comms/config";
import { chargeCreditPack } from "@/lib/creem";
import { logEvent, sql } from "@/lib/sql";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const productId = process.env.CREEM_PRODUCT_CREDITS;
  if (process.env.CREEM_AUTO_REFILL !== "1" || !productId || !process.env.CREEM_API_KEY) {
    return Response.json({ enabled: false });
  }

  // Reserve attempts before calling CREEM so concurrent runs and ambiguous network failures cannot double-charge.
  const attempts = await sql<{ pharmacy_id: string; creem_customer_id: string; request_key: string }[]>`
    with eligible as (
      select r.pharmacy_id, p.creem_customer_id
      from billing_auto_refill r join pharmacy p on p.id = r.pharmacy_id
      where r.enabled and p.creem_customer_id is not null
        and (r.last_attempt_at is null or r.last_attempt_at <= now() - interval '32 days')
        and (select coalesce(sum(delta), 0) from credit_ledger where pharmacy_id = r.pharmacy_id) between 0 and 5
      order by r.last_attempt_at nulls first, r.pharmacy_id
      limit 10 for update of r skip locked
    )
    update billing_auto_refill r set last_attempt_at = now()
    from eligible e where r.pharmacy_id = e.pharmacy_id
    returning r.pharmacy_id, e.creem_customer_id,
      'shortcast-refill:' || r.pharmacy_id || ':' || extract(epoch from r.last_attempt_at)::text as request_key`;

  await Promise.all(attempts.map(async (attempt) => {
    const status = await chargeCreditPack(attempt.creem_customer_id, productId, attempt.request_key)
      .catch(() => null);
    await logEvent("creem", status === null ? "Auto-refill payment status unavailable" : `Auto-refill request returned HTTP ${status}`, undefined, attempt.pharmacy_id);
  }));
  return Response.json({ attempted: attempts.length });
}
