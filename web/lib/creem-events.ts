import { MAX_LOCATIONS } from "./billing-options";

// What a verified CREEM webhook means for credits and subscriptions. Pure: no I/O, so it is unit-tested.
// The webhook route verifies the signature and deduplicates on the event id, then applies this plan.
//
// - Grants are tied to our products: subscription.paid grants only for the pharmacy plan, checkout.completed
//   only for the credit pack. A product we don't sell (the test store is shared) is ignored, never retried.
// - Grant amounts come from our catalog, not from the payload.
// - Ledger keys are unchanged (creem:paid:<transaction>, creem:checkout:<checkout>), so a resent event with a
//   new event id still grants once.
// - refund.created / dispute.created take credits back (ARC-15). They point at the grant they reverse through our
//   own ledger keys (the paid transaction, or the credit pack's checkout or order), so they need no metadata.
// - Every key a grant is written under is one its refund looks for (ARC-105, reversesGrant below).
// - A subscription status is written only when the event states one, in object.status or by its type. Nothing
//   defaults to active: a subscription.canceled without object.status used to be stored as active (ARC-118).

export const CREDITS_PER_MONTH = 100; // per location (units) per paid period
export const CREDITS_PER_PACK = 50; // per credit pack bought

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type Products = { pharmacy?: string; credits?: string };

/** The subscription of an event. `status` null: the event states none, the stored one stays. */
export type PlanSubscription = Obj & { status: string | null };

export type CreemPlan =
  | { action: "ignore"; reason: string }
  | { action: "subscription"; subscription: PlanSubscription; productId: string | null; customerId: string | null; message: string }
  | {
      action: "grant";
      amount: number;
      reason: "subscription_grant" | "credit_pack";
      idemKey: string;
      ref: string | null;
      paymentIds: string[]; // the ids a refund or dispute of this payment names: its transaction, or the pack's checkout and order
      subscription: PlanSubscription | null; // upsert alongside the grant
      productId: string;
      customerId: string | null;
      message: string;
    }
  | {
      action: "clawback";
      kind: "refund" | "dispute";
      idemKey: string; // creem:refund:<id> or creem:dispute:<id>
      grantKeys: string[]; // ledger keys of the grant this payment produced, whichever exists
      orderId: string | null; // a credit pack is keyed on its checkout and keeps the order in ref: found there too
      share: number; // 0..1 of that grant to take back
      message: string;
    };

const idOf = (v: unknown): string | null =>
  typeof v === "string" ? v : v && typeof v === "object" && typeof (v as Obj).id === "string" ? (v as Obj).id : null;

function knownUnits(o: Obj, productId: string | null): number | null {
  const items: Obj[] = Array.isArray(o.items) ? o.items : [];
  const fromItems = items.find((i) => i?.product_id === productId && Number(i?.units) > 0)?.units;
  const n = Math.trunc(Number(o.units ?? fromItems));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_LOCATIONS) : null;
}

const unitsOf = (o: Obj, productId: string | null) => knownUnits(o, productId) ?? 1;

/** Credits to take back from one grant: its share, rounded up, never more than what is still left of the grant. */
export function clawbackAmount(grant: number, share: number, alreadyBack: number): number {
  return Math.max(0, Math.min(Math.ceil(grant * share - 1e-9), grant - alreadyBack));
}

/**
 * Whether a refund or dispute reverses this grant row (ARC-105): one of its keys is the grant's key, or it names the
 * order a credit pack was bought with. clawBack in credits.ts runs the same rule as SQL; keep the two in step.
 */
export function reversesGrant(
  clawback: { grantKeys: string[]; orderId: string | null },
  grant: { idemKey: string; reason: string; ref: string | null },
): boolean {
  return clawback.grantKeys.includes(grant.idemKey)
    || (grant.reason === "credit_pack" && !!clawback.orderId && grant.ref === clawback.orderId);
}

// When CREEM created the event, from its top-level created_at (ms since epoch; seconds and ISO strings also read).
// The webhook stores it on the subscription row and ignores an older event, so a retry hours later or a hand resend
// can't flip a canceled subscription back to active (ARC-17). Null when missing or unreadable.
export function eventTime(event: { created_at?: unknown }): Date | null {
  const v = event.created_at;
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null;
  const d = n !== null ? new Date(n < 1e12 ? n * 1000 : n) : typeof v === "string" && v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

const STATUS_EVENTS = new Set([
  "subscription.active", "subscription.trialing", "subscription.update", "subscription.canceled",
  "subscription.scheduled_cancel", "subscription.past_due", "subscription.unpaid", "subscription.paused",
  "subscription.expired",
]);

const statedStatus = (o: Obj): string | null => (typeof o.status === "string" && o.status ? o.status : null);

/**
 * The status a subscription event states (ARC-118): object.status, else the one its type names
 * (subscription.canceled is canceled). subscription.update names none, so without object.status it is null and the
 * stored status stays.
 */
function statusOfEvent(type: string, o: Obj): string | null {
  return statedStatus(o) ?? (type === "subscription.update" ? null : type.slice("subscription.".length));
}

export function planCreemEvent(event: { eventType?: string; object?: Obj }, products: Products): CreemPlan {
  const type = event.eventType ?? "";
  const o: Obj = event.object ?? {};
  const productId = idOf(o.product) ?? idOf(o.order?.product);
  const customerId = idOf(o.customer);
  const ours = (p: string | undefined) => !!p && productId === p;

  if (type === "subscription.paid") {
    // Fires for the first payment and every renewal: one grant per paid transaction.
    if (!ours(products.pharmacy)) return { action: "ignore", reason: "subscription.paid for a product we don't grant on" };
    // Only the transaction id keys a grant: it is the one id the refund of this payment also carries. A key made
    // from the subscription and its period start could not be found by that refund, so there is none (ARC-105).
    const tx = idOf(o.last_transaction) ?? (typeof o.last_transaction_id === "string" && o.last_transaction_id ? o.last_transaction_id : null);
    if (!tx) return { action: "ignore", reason: "subscription.paid without a transaction id: cannot deduplicate, not granting" };
    const units = unitsOf(o, productId);
    return {
      action: "grant", amount: CREDITS_PER_MONTH * units, reason: "subscription_grant", idemKey: `creem:paid:${tx}`,
      // A payment was taken, so without a stated status the plan is active.
      ref: o.id ?? null, paymentIds: [tx], subscription: { ...o, status: statedStatus(o) ?? "active", units }, productId: productId!, customerId,
      message: `Subscription paid (${units} location${units > 1 ? "s" : ""}): +${CREDITS_PER_MONTH * units} credits`,
    };
  }

  if (type === "checkout.completed") {
    if (o.status && o.status !== "completed") return { action: "ignore", reason: `checkout status ${o.status}, not completed` };
    if (ours(products.credits)) {
      if (!o.id) return { action: "ignore", reason: "checkout.completed without a checkout id: cannot deduplicate, not granting" };
      const units = unitsOf(o, productId);
      return {
        action: "grant", amount: CREDITS_PER_PACK * units, reason: "credit_pack", idemKey: `creem:checkout:${o.id}`,
        ref: idOf(o.order), paymentIds: [String(o.id), idOf(o.order)].filter((v): v is string => !!v),
        subscription: null, productId: productId!, customerId,
        message: `Credit pack paid: +${CREDITS_PER_PACK * units} credits`,
      };
    }
    if (ours(products.pharmacy)) {
      // The plan's credits come with subscription.paid; this only links the customer and the subscription.
      // The subscription's status as the checkout carries it; without one the subscription's own events state it.
      const sub = o.subscription && typeof o.subscription === "object"
        ? { ...o.subscription, status: statedStatus(o.subscription), units: unitsOf(o, productId) } : null;
      return sub
        ? { action: "subscription", subscription: sub, productId, customerId, message: "Checkout completed: subscription linked" }
        : { action: "subscription", subscription: { id: null, status: null }, productId, customerId, message: "Checkout completed" };
    }
    return { action: "ignore", reason: "checkout.completed for a product we don't sell" };
  }

  if (type === "refund.created" || type === "dispute.created") {
    const kind = type === "refund.created" ? ("refund" as const) : ("dispute" as const);
    if (!o.id) return { action: "ignore", reason: `${type} without an id: cannot deduplicate` };
    if (kind === "refund" && o.status && o.status !== "succeeded") return { action: "ignore", reason: `refund status ${o.status}` };
    const tx: Obj = o.transaction && typeof o.transaction === "object" ? o.transaction : {};
    const txId = idOf(o.transaction), checkoutId = idOf(o.checkout), orderId = idOf(o.order) ?? idOf(tx.order);
    // Credit packs have been keyed on the checkout (this file) and, from another branch, on the order: try both.
    const grantKeys = [txId && `creem:paid:${txId}`, checkoutId && `creem:checkout:${checkoutId}`, orderId && `creem:order:${orderId}`]
      .filter((k): k is string => !!k);
    if (!grantKeys.length) return { action: "ignore", reason: `${type} names no transaction, checkout or order` };
    // A refund takes back its share of what was paid (partial refunds are partial); a dispute takes back everything.
    // Without amounts we take back the whole grant: credits must not outlive the money.
    const paidAmount = Number(tx.amount_paid ?? tx.amount), refunded = Number(o.refund_amount);
    const share = kind === "refund" && paidAmount > 0 && refunded > 0 ? Math.min(1, refunded / paidAmount) : 1;
    return {
      action: "clawback", kind, idemKey: `creem:${kind}:${o.id}`, grantKeys, orderId, share,
      message: kind === "refund" ? `Refund of ${Math.round(share * 100)}% of a payment` : "Dispute (chargeback) opened",
    };
  }

  if (STATUS_EVENTS.has(type)) {
    if (!ours(products.pharmacy)) return { action: "ignore", reason: `${type} for a product we don't sell` };
    const status = statusOfEvent(type, o);
    return { action: "subscription", subscription: { ...o, status, units: knownUnits(o, productId) }, productId, customerId, message: `Subscription ${status ?? "update"}` };
  }

  return { action: "ignore", reason: `${type || "unknown event"}: recorded, no effect on credits` };
}
