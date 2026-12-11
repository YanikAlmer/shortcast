import { describe, expect, it } from "vitest";
import { clawbackAmount, eventTime, planCreemEvent, reversesGrant } from "./creem-events";

const products = { pharmacy: "prod_pharmacy", credits: "prod_credits" };

// Shapes follow the payloads CREEM test mode sent on 3 Dec 2026 (subscription.paid, checkout.completed).
const paid = (o: object = {}) => ({
  eventType: "subscription.paid",
  object: { id: "sub_1", product: { id: "prod_pharmacy" }, customer: { id: "cust_1" }, status: "active",
            last_transaction: { id: "tran_1" }, items: [{ product_id: "prod_pharmacy", units: 2 }], ...o },
});
const checkout = (product: string, o: object = {}) => ({
  eventType: "checkout.completed",
  object: { id: "ch_1", product: { id: product }, customer: { id: "cust_1" }, status: "completed", units: 1, order: { id: "ord_1" }, ...o },
});

describe("subscription.paid", () => {
  it("grants 100 per location, keyed on the transaction", () => {
    const p = planCreemEvent(paid(), products);
    expect(p).toMatchObject({ action: "grant", amount: 200, reason: "subscription_grant", idemKey: "creem:paid:tran_1", customerId: "cust_1" });
  });
  it("is tied to the pharmacy product (ARC-17)", () =>
    expect(planCreemEvent(paid({ product: { id: "prod_bike_hunter" } }), products).action).toBe("ignore"));
  it("does not grant without a transaction to deduplicate on", () =>
    expect(planCreemEvent(paid({ last_transaction: null }), products).action).toBe("ignore"));
  it("caps tampered units", () => expect(planCreemEvent(paid({ units: 10_000 }), products)).toMatchObject({ amount: 5000 }));
  it("ignores everything when the product ids are not configured", () =>
    expect(planCreemEvent(paid(), {}).action).toBe("ignore"));
});

describe("checkout.completed", () => {
  it("grants 50 per credit pack, keyed on the checkout", () =>
    expect(planCreemEvent(checkout("prod_credits", { units: 2 }), products)).toMatchObject({
      action: "grant", amount: 100, reason: "credit_pack", idemKey: "creem:checkout:ch_1", ref: "ord_1" }));
  it("links the plan without granting (credits come with subscription.paid)", () =>
    expect(planCreemEvent(checkout("prod_pharmacy", { subscription: { id: "sub_1", status: "active" } }), products))
      .toMatchObject({ action: "subscription", customerId: "cust_1" }));
  it("ignores another product in the shared store instead of retrying", () =>
    expect(planCreemEvent(checkout("prod_other"), products).action).toBe("ignore"));
  it("ignores a checkout that is not completed", () =>
    expect(planCreemEvent(checkout("prod_credits", { status: "pending" }), products).action).toBe("ignore"));
});

describe("other events", () => {
  it("uses subscription item units when a location change arrives", () => {
    const object = { id: "sub_1", product: "prod_pharmacy", status: "active",
      items: [{ product_id: "prod_pharmacy", units: 3 }] };
    expect(planCreemEvent({ eventType: "subscription.update", object }, products))
      .toMatchObject({ action: "subscription", subscription: { units: 3 } });
  });
  it("starts a trial without granting credits or overwriting an unspecified location count", () => {
    const object = { id: "sub_1", product: "prod_pharmacy" };
    expect(planCreemEvent({ eventType: "subscription.trialing", object }, products))
      .toMatchObject({ action: "subscription", subscription: { status: "trialing", units: null } });
  });
  it("updates our subscription status", () =>
    expect(planCreemEvent({ eventType: "subscription.canceled", object: { id: "sub_1", product: "prod_pharmacy", status: "canceled" } }, products).action).toBe("subscription"));
  it("records CREEM's own credit notifications without granting", () =>
    expect(planCreemEvent({ eventType: "credits.granted", object: {} }, products).action).toBe("ignore"));
});

// The reviewer's run of 9 Dec: each of these without object.status was stored as active.
describe("the status a subscription event states (ARC-118)", () => {
  const statusOf = (eventType: string, o: object = {}) => {
    const p = planCreemEvent({ eventType, object: { id: "sub_1", product: "prod_pharmacy", customer: "cust_1", ...o } }, products);
    if (p.action !== "subscription" && p.action !== "grant") throw new Error(`expected a subscription write, got ${p.action}`);
    return p.subscription?.status;
  };
  it.each(["active", "trialing", "canceled", "scheduled_cancel", "past_due", "unpaid", "paused", "expired"])(
    "subscription.%s without object.status is that status", (name) => expect(statusOf(`subscription.${name}`)).toBe(name));
  it("object.status wins over the type when both are there", () =>
    expect(statusOf("subscription.canceled", { status: "scheduled_cancel" })).toBe("scheduled_cancel"));
  it("subscription.update names no status: without object.status the stored one stays", () => {
    expect(statusOf("subscription.update")).toBeNull();
    expect(statusOf("subscription.update", { status: "" })).toBeNull();
    expect(statusOf("subscription.update", { status: "past_due" })).toBe("past_due");
  });
  it("a payment without object.status is active, and keeps a status it does state", () => {
    expect(statusOf("subscription.paid", { last_transaction_id: "tran_1" })).toBe("active");
    expect(statusOf("subscription.paid", { last_transaction_id: "tran_1", status: "scheduled_cancel" })).toBe("scheduled_cancel");
  });
  it("a completed plan checkout passes on the subscription's status, or none", () => {
    expect(planCreemEvent(checkout("prod_pharmacy", { subscription: { id: "sub_1", status: "trialing" } }), products))
      .toMatchObject({ subscription: { id: "sub_1", status: "trialing" } });
    expect(planCreemEvent(checkout("prod_pharmacy", { subscription: { id: "sub_1" } }), products))
      .toMatchObject({ subscription: { id: "sub_1", status: null } });
  });
});

// The webhook reads only the waiting refunds and disputes whose payload holds one of these ids.
describe("the ids a refund of a payment names (ARC-118)", () => {
  it("a plan payment: its transaction", () =>
    expect(planCreemEvent(paid(), products)).toMatchObject({ paymentIds: ["tran_1"] }));
  it("a credit pack: its checkout and its order", () =>
    expect(planCreemEvent(checkout("prod_credits"), products)).toMatchObject({ paymentIds: ["ch_1", "ord_1"] }));
  it("every key or order a refund looks for holds one of the payment's ids", () => {
    for (const grantEvent of [paid(), checkout("prod_credits")]) {
      const grant = planCreemEvent(grantEvent, products), back = planCreemEvent(refund(), products);
      if (grant.action !== "grant" || back.action !== "clawback") throw new Error("expected a grant and a clawback");
      expect(reversesGrant(back, grant)).toBe(true);
      expect(grant.paymentIds.some((id) => JSON.stringify(refund()).includes(id))).toBe(true);
    }
  });
});

// Shapes follow CREEM's documented refund.created / dispute.created payloads (docs.creem.io, webhook event types).
const refund = (o: object = {}) => ({
  eventType: "refund.created",
  object: { id: "ref_1", status: "succeeded", refund_amount: 5831, transaction: { id: "tran_1", amount: 4900, amount_paid: 5831, order: "ord_1" },
            checkout: { id: "ch_1" }, order: { id: "ord_1" }, ...o },
});

describe("refund.created and dispute.created (ARC-15)", () => {
  it("takes back the whole grant on a full refund, found by transaction or checkout", () =>
    expect(planCreemEvent(refund(), products)).toEqual({
      action: "clawback", kind: "refund", idemKey: "creem:refund:ref_1", grantKeys: ["creem:paid:tran_1", "creem:checkout:ch_1", "creem:order:ord_1"],
      orderId: "ord_1", share: 1, message: "Refund of 100% of a payment",
    }));
  it("takes back a share on a partial refund", () =>
    expect(planCreemEvent(refund({ refund_amount: 2915 }), products)).toMatchObject({ share: 2915 / 5831 }));
  it("never takes back more than the payment on an over-refund", () =>
    expect(planCreemEvent(refund({ refund_amount: 9999 }), products)).toMatchObject({ share: 1 }));
  it("takes back everything when the amounts are missing", () =>
    expect(planCreemEvent(refund({ refund_amount: undefined, transaction: "tran_1" }), products)).toMatchObject({ share: 1, grantKeys: ["creem:paid:tran_1", "creem:checkout:ch_1", "creem:order:ord_1"] }));
  it("ignores a refund that has not succeeded", () =>
    expect(planCreemEvent(refund({ status: "pending" }), products)).toMatchObject({ action: "ignore" }));
  it("ignores a refund that names no payment", () =>
    expect(planCreemEvent(refund({ transaction: undefined, checkout: undefined, order: undefined }), products)).toMatchObject({ action: "ignore" }));
  it("finds a credit pack keyed on its order through the transaction alone", () =>
    expect(planCreemEvent(refund({ checkout: undefined, order: undefined }), products)).toMatchObject({ grantKeys: ["creem:paid:tran_1", "creem:order:ord_1"] }));
  it("takes back the whole grant on a dispute, keyed on the dispute", () =>
    expect(planCreemEvent({ eventType: "dispute.created", object: { id: "disp_1", amount: 5831, transaction: { id: "tran_1" } } }, products))
      .toMatchObject({ action: "clawback", kind: "dispute", idemKey: "creem:dispute:disp_1", grantKeys: ["creem:paid:tran_1"], share: 1 }));
});

// Every key a grant can be written under must be one its refund looks for, or the credits outlive the money.
describe("a refund finds the grant of the payment it reverses (ARC-105)", () => {
  const grantOf = (event: Parameters<typeof planCreemEvent>[0]) => {
    const p = planCreemEvent(event, products);
    if (p.action !== "grant") throw new Error(`expected a grant, got ${p.action}`);
    return { idemKey: p.idemKey, reason: p.reason, ref: p.ref };
  };
  const reversalOf = (event: Parameters<typeof planCreemEvent>[0]) => {
    const p = planCreemEvent(event, products);
    if (p.action !== "clawback") throw new Error(`expected a clawback, got ${p.action}`);
    return p;
  };
  const dispute = (o: object) => ({ eventType: "dispute.created", object: { id: "disp_1", ...o } });

  it("a plan payment without a transaction id is not granted, even when the period start is known", () => {
    // Issue case, 9 Dec: this was granted as creem:paid:sub_1:2026-12-01T00:00:00Z, and the refund of tx_9 looked for creem:paid:tx_9.
    const p = planCreemEvent(paid({ last_transaction: null, current_period_start_date: "2026-12-01T00:00:00Z" }), products);
    expect(p).toMatchObject({ action: "ignore" });
  });
  it("reads the transaction id from last_transaction_id when the object is missing (both are in CREEM's payload)", () => {
    const p = planCreemEvent(paid({ last_transaction: undefined, last_transaction_id: "tx_9", current_period_start_date: "2026-12-01T00:00:00Z" }), products);
    expect(p).toMatchObject({ action: "grant", idemKey: "creem:paid:tx_9" });
  });
  it("a plan grant is found by a refund or a dispute of its transaction", () => {
    const grant = grantOf(paid({ last_transaction: { id: "tx_9", subscription: "sub_1", order: "ord_7" }, last_transaction_id: "tx_9" }));
    expect(reversesGrant(reversalOf(refund({ transaction: { id: "tx_9", amount_paid: 5831, order: "ord_7" }, checkout: undefined, order: { id: "ord_7" } })), grant)).toBe(true);
    expect(reversesGrant(reversalOf(refund({ transaction: "tx_9", checkout: undefined, order: undefined })), grant)).toBe(true);
    expect(reversesGrant(reversalOf(dispute({ transaction: { id: "tx_9" } })), grant)).toBe(true);
    expect(reversesGrant(reversalOf(refund({ transaction: { id: "tx_other" }, checkout: undefined, order: undefined })), grant)).toBe(false);
  });
  it("a credit pack is found by its checkout", () =>
    expect(reversesGrant(reversalOf(refund({ transaction: { id: "tran_5" }, order: undefined })), grantOf(checkout("prod_credits")))).toBe(true));
  it("a credit pack is found by its order when the refund names no checkout", () => {
    // Issue case: the grant is creem:checkout:ch_1 with the order only in ref; the refund looked for creem:order:ord_1.
    const grant = grantOf(checkout("prod_credits"));
    expect(grant).toEqual({ idemKey: "creem:checkout:ch_1", reason: "credit_pack", ref: "ord_1" });
    expect(reversesGrant(reversalOf(refund({ transaction: { id: "tran_5" }, checkout: undefined })), grant)).toBe(true);
    expect(reversesGrant(reversalOf(refund({ transaction: { id: "tran_5", order: "ord_1" }, checkout: undefined, order: undefined })), grant)).toBe(true);
    expect(reversesGrant(reversalOf(dispute({ transaction: { id: "tran_5", order: "ord_1" } })), grant)).toBe(true);
  });
  it("a credit pack once keyed on its order is still found", () =>
    expect(reversesGrant(reversalOf(refund({ checkout: undefined })), { idemKey: "creem:order:ord_1", reason: "credit_pack", ref: null })).toBe(true));
  it("an order does not reach another order's pack, or a plan grant that happens to keep the same text in ref", () => {
    const r = reversalOf(refund({ transaction: { id: "tran_5" }, checkout: undefined, order: { id: "ord_2" } }));
    expect(reversesGrant(r, grantOf(checkout("prod_credits")))).toBe(false);
    expect(reversesGrant(r, { idemKey: "creem:paid:tran_8", reason: "subscription_grant", ref: "ord_2" })).toBe(false);
  });
});

describe("clawbackAmount", () => {
  it("rounds a share up", () => expect(clawbackAmount(50, 0.5, 0)).toBe(25));
  it("rounds 0.3 of 50 up to 15, not 16 (float noise)", () => expect(clawbackAmount(50, 0.3, 0)).toBe(15));
  it("never takes back more than is left of the grant", () => expect(clawbackAmount(100, 1, 60)).toBe(40));
  it("takes nothing once the grant is fully back", () => expect(clawbackAmount(100, 1, 100)).toBe(0));
});

describe("event time for ordering subscription updates (ARC-17)", () => {
  const ms = Date.UTC(2026, 11, 3, 14, 0, 0);
  it("reads CREEM's created_at in milliseconds", () => expect(eventTime({ created_at: ms })?.getTime()).toBe(ms));
  it("reads seconds too", () => expect(eventTime({ created_at: ms / 1000 })?.getTime()).toBe(ms));
  it("reads a numeric string", () => expect(eventTime({ created_at: String(ms) })?.getTime()).toBe(ms));
  it("reads an ISO string", () => expect(eventTime({ created_at: "2026-12-03T14:00:00.000Z" })?.getTime()).toBe(ms));
  it("is null when missing", () => expect(eventTime({})).toBeNull());
  it("is null when unreadable", () => expect(eventTime({ created_at: "soon" })).toBeNull());
  it("a retry keeps the original time, so it sorts before a later cancel", () => {
    const active = eventTime({ created_at: ms });
    const canceled = eventTime({ created_at: ms + 60_000 });
    expect(active!.getTime()).toBeLessThan(canceled!.getTime());
  });
});
