import "server-only";
import crypto from "node:crypto";

const BASE = process.env.CREEM_API_BASE ?? "https://test-api.creem.io";

export async function createCheckout(input: {
  productId: string; pharmacyId: string; email?: string; units?: number; requestId: string;
  affiliateCode?: string; discountCode?: string; trialDays?: number;
  /** Extra query for the return address, e.g. "need=credits&vnr=384498": the way back to what ran out of credits. */
  returnQuery?: string;
}) {
  const key = process.env.CREEM_API_KEY;
  if (!key) throw new Error("CREEM_API_KEY is not set");
  const res = await fetch(`${BASE}/v1/checkouts`, {
    method: "POST",
    headers: { "x-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      product_id: input.productId,
      request_id: input.requestId,
      units: input.units ?? 1,
      affiliate_code: input.affiliateCode,
      discount_code: input.discountCode,
      trial_period_days: input.trialDays,
      customer: input.email ? { email: input.email } : undefined,
      success_url: `${process.env.APP_URL}/app/billing?checkout=complete${input.returnQuery ? `&${input.returnQuery}` : ""}`,
      metadata: { pharmacy_id: input.pharmacyId },
    }),
  });
  if (!res.ok) throw new Error(`CREEM checkout failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as { id: string; checkout_url: string };
}

export async function updateSubscriptionUnits(id: string, productId: string, units: number) {
  const key = process.env.CREEM_API_KEY;
  if (!key) throw new Error("CREEM_API_KEY is not set");
  const headers = { "x-api-key": key, "content-type": "application/json" };
  const url = `${BASE}/v1/subscriptions/${encodeURIComponent(id)}`;
  const current = await fetch(`${BASE}/v1/subscriptions?subscription_id=${encodeURIComponent(id)}`, { headers, cache: "no-store" });
  if (!current.ok) throw new Error(`CREEM subscription lookup failed: ${current.status}`);
  const subscription = await current.json() as { items?: { id: string; product_id: string; units: number }[] };
  const item = subscription.items?.find((entry) => entry.product_id === productId);
  if (!item) throw new Error("CREEM subscription has no pharmacy item");
  if (item.units === units) return;
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ items: [{ id: item.id, units }], update_behavior: "proration-none" }),
  });
  if (!response.ok) throw new Error(`CREEM location update failed: ${response.status}`);
}

export async function chargeCreditPack(customerId: string, productId: string, idempotencyKey: string) {
  const key = process.env.CREEM_API_KEY;
  if (!key) throw new Error("CREEM_API_KEY is not set");
  const response = await fetch(`${BASE}/v1/customers/${encodeURIComponent(customerId)}/charge`, {
    method: "POST",
    headers: { "x-api-key": key, "content-type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ product_id: productId, currency: "EUR", amount: 1900 }),
    signal: AbortSignal.timeout(8000),
  });
  // CREEM sends checkout.completed for a successful charge. Only that webhook can grant credits.
  return response.status;
}

// One-time link to CREEM's hosted portal, where the customer manages cards, invoices and cancellation.
export async function customerPortal(customerId: string) {
  const key = process.env.CREEM_API_KEY;
  if (!key) throw new Error("CREEM_API_KEY is not set");
  const res = await fetch(`${BASE}/v1/customers/billing`, {
    method: "POST",
    headers: { "x-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ customer_id: customerId }),
    signal: AbortSignal.timeout(10_000), // the pharmacist waits on the button: a slow CREEM ends as an error line
  });
  if (!res.ok) throw new Error(`CREEM portal failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { customer_portal_link: string }).customer_portal_link;
}

// HMAC-SHA256 of the raw body with the webhook secret, compared in constant time.
export function verifyCreemSignature(raw: string, signature: string | null, secret: string): boolean {
  if (!signature || !/^[0-9a-f]+$/i.test(signature)) return false;
  const expected = crypto.createHmac("sha256", secret).update(raw).digest("hex");
  if (expected.length !== signature.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(signature, "hex"));
}
