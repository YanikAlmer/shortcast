import "server-only";
import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import { sql } from "@/lib/sql";

export const REQUESTS_PER_ORDER = 50;

const askSchema = z.object({
  action: z.enum(["provision", "top_up", "revoke", "revoke_credit"]),
  grantId: z.string().min(1),
  operationId: z.string().min(1),
  productId: z.string().min(1),
  test: z.boolean().optional(),
  order: z.object({ id: z.string().min(1), status: z.string().optional() }).optional(),
});

const ready = { status: "ready" };
const pending = { status: "pending" };
const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

/** How much of a return date the source stated. A month or quarter is stored as its last day (ARC-67). */
export type ExpectedEndPrecision = "day" | "month" | "quarter";
const PRECISIONS: readonly string[] = ["day", "month", "quarter"] satisfies ExpectedEndPrecision[];

/** One signal in a lookup response. */
export type MarketplaceSignal = {
  kind: string;
  country: string | null;
  published_at: Date | null;
  expected_end: Date | null;
  // null when unknown: signals extracted before ARC-67 have no stored precision, and their days may be filled in.
  expected_end_precision: ExpectedEndPrecision | null;
  source_url: string;
  official: boolean;
};

export type SignalRow = Omit<MarketplaceSignal, "expected_end_precision"> & { expected_end_precision: string | null };

export function toMarketplaceSignal(row: SignalRow): MarketplaceSignal {
  const p = row.expected_end_precision;
  return {
    kind: row.kind, country: row.country, published_at: row.published_at, expected_end: row.expected_end,
    expected_end_precision: row.expected_end !== null && p !== null && PRECISIONS.includes(p) ? (p as ExpectedEndPrecision) : null,
    source_url: row.source_url, official: row.official,
  };
}

export async function fulfillMarketplace(input: unknown): Promise<Response> {
  const parsed = askSchema.safeParse(input);
  const product = process.env.CREEM_PRODUCT_MARKETPLACE;
  const secret = process.env.MARKETPLACE_KEY_SECRET;
  const reply = (body: object) => Response.json(body, { headers: { "Cache-Control": "no-store" } });
  const fail = (failure_reason: string) => reply({ status: "failed", failure_reason });

  if (!parsed.success) return fail("Invalid marketplace grant request");
  if (!product || !secret) return reply(pending);
  const { grantId, operationId, productId, action, order } = parsed.data;
  const test = parsed.data.test === true;
  if (productId !== product) return fail("Unsupported marketplace product");

  const purchasing = action === "provision" || action === "top_up";
  if (purchasing && (!order || (!test && order.status !== "paid"))) return fail("Expected a paid order");
  if (action === "revoke_credit" && !order) return fail("Expected a top-up order");

  try {
    const result = await sql.begin(async (tx) => {
      // Serialize all purchases, reversals and request debits for this grant.
      await tx`
        insert into marketplace_grant (id, test) values (${grantId}, ${test})
        on conflict (id) do nothing`;
      const [grant] = await tx<{ test: boolean; revoked: boolean; provision_operation: string | null }[]>`
        select test, revoked, provision_operation from marketplace_grant where id = ${grantId} for update`;
      if (grant.test !== test) return { status: "failed", failure_reason: "Grant environment mismatch" };
      if (action === "revoke") {
        await tx`update marketplace_grant set revoked = true where id = ${grantId}`;
        return ready;
      }
      if (action === "revoke_credit" && order) {
        // Keep a zero-credit row so an out-of-order top-up cannot restore refunded credits.
        await tx`
          insert into marketplace_order (grant_id, order_id, remaining) values (${grantId}, ${order.id}, 0)
          on conflict (grant_id, order_id) do update set remaining = 0`;
        return ready;
      }
      if (grant.revoked) return { status: "failed", failure_reason: "Grant revoked" };
      if (action === "top_up" && !grant.provision_operation) return pending;
      if (action === "provision" && grant.provision_operation && grant.provision_operation !== operationId) {
        return { status: "failed", failure_reason: "Grant is already provisioned" };
      }
      if (order) {
        await tx`
          insert into marketplace_order (grant_id, order_id, remaining)
          values (${grantId}, ${order.id}, ${REQUESTS_PER_ORDER})
          on conflict (grant_id, order_id) do nothing`;
      }
      if (action === "top_up") return ready;

      // Derive the same key on every retry. The database stores only its hash.
      const key = "sc_" + createHmac("sha256", secret).update(JSON.stringify([grantId, operationId])).digest("hex");
      await tx`update marketplace_grant set provision_operation = ${operationId}, key_hash = ${hashKey(key)} where id = ${grantId}`;
      return {
        ...ready,
        env: { SHORTCAST_API_KEY: key },
        key_hint: key.slice(-4),
        account_ref: grantId,
        entitlement: { requests: REQUESTS_PER_ORDER },
      };
    });
    return reply(result);
  } catch {
    return reply(pending);
  }
}

export async function marketplaceLookup(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  const respond = (body: object, status = 200) => Response.json(body, { status, headers });
  const key = /^Bearer (sc_[a-f0-9]{64})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!key) return respond({ error: "A Shortcast bearer key is required" }, 401);
  const vnr = new URL(request.url).searchParams.get("vnr");
  if (vnr !== null && !/^\d{6}$/.test(vnr)) return respond({ error: "Expected a six-digit VNR" }, 400);

  const keyHash = hashKey(key);
  const unknownKey = () => respond({ error: "Unknown or revoked key" }, 401);
  const noRequests = () => respond({ error: "No requests remaining" }, 402);

  // What costs nothing is answered without the grant's row lock (ARC-118): a balance check, a review key, an empty
  // allowance and an unknown VNR. With the lock taken first, any key could queue such calls behind its own paid
  // lookups and hold the row and a connection for each.
  const [grant] = await sql<{ id: string; test: boolean }[]>`
    select id, test from marketplace_grant where key_hash = ${keyHash} and not revoked`;
  if (!grant) return unknownKey();
  const [balance] = await sql<{ remaining: number }[]>`
    select coalesce(sum(remaining), 0)::int as remaining from marketplace_order where grant_id = ${grant.id}`;
  if (vnr === null) return respond({ requests_remaining: balance.remaining, test: grant.test });
  if (grant.test) return respond({ error: "Review keys are valid for account checks only" }, 403);
  if (balance.remaining === 0) return noRequests();

  // in_shortage is today's state on Fimea's shortage list (shortage_current), as everywhere else in the app.
  // pack.in_shortage is the register's own flag from the last register load: on 8 Dec it differed from the list
  // for 37 packs on the team database.
  const [pack] = await sql<{ product_id: string; in_shortage: boolean }[]>`
    select p.product_id, coalesce(sc.active, false) in_shortage
    from pack p left join shortage_current sc on sc.vnr = p.vnr
    where p.vnr = ${vnr} limit 1`;
  if (!pack) return respond({ error: "VNR not found" }, 404);

  // A paid lookup: serialized per grant, and the key and the allowance are read again under the lock.
  return sql.begin(async (tx) => {
    const [live] = await tx`
      select 1 from marketplace_grant where id = ${grant.id} and key_hash = ${keyHash} and not revoked for update`;
    if (!live) return unknownKey();
    const [balance] = await tx<{ remaining: number }[]>`
      select coalesce(sum(remaining), 0)::int as remaining from marketplace_order where grant_id = ${grant.id}`;
    if (balance.remaining === 0) return noRequests();

    const rows = await tx<SignalRow[]>`
      select s.kind, s.country, s.published_at, s.expected_end, s.raw->>'expected_end_precision' as expected_end_precision,
             s.source_url, s.official
      from signal_product sp join signal s on s.id = sp.signal_id
      where sp.product_id = ${pack.product_id}
      order by s.published_at desc nulls last, s.id desc limit 10`;
    await tx`
      update marketplace_order set remaining = remaining - 1
      where grant_id = ${grant.id} and order_id = (
        select order_id from marketplace_order
        where grant_id = ${grant.id} and remaining > 0 order by order_id limit 1
      )`;
    const signals = rows.map(toMarketplaceSignal);
    return respond({ vnr, in_shortage: pack.in_shortage, signals, requests_remaining: balance.remaining - 1 });
  });
}
