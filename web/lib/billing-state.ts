import type { Sql } from "postgres";
import { fill } from "./i18n";

// The billing pages' rules (ARC-119): when the page stops waiting for CREEM's webhook, what the plan line says, and
// the one open subscription checkout per pharmacy. The guard's SQL takes the connection as an argument, so the
// integration test runs it against the test database.

export type Offer = "subscription" | "trial" | "credits";

/** How long a pharmacy's subscription checkout blocks a second one with other details. */
export const CHECKOUT_HOLD_MS = 15 * 60 * 1000;
/** Without the checkout time in the return address (an older link), rows of the last 3 minutes count. */
const FALLBACK_SINCE_MS = 3 * 60 * 1000;

/**
 * Back from CREEM (?checkout=complete): keep looking while what was bought is not in yet. A grant counts only when it
 * is the one bought and newer than the checkout, so a bonus or a refund of a minute ago does not end the wait. A trial
 * grants no credits, so it ends when the plan is on.
 */
export function checkoutWaiting(
  q: { checkout?: unknown; offer?: unknown; since?: unknown },
  p: { paid: boolean; subscription: { status: string } | null },
  ledger: { delta: number; reason: string; created_at: Date | string }[],
  now: Date,
): boolean {
  if (q.checkout !== "complete") return false;
  const since = typeof q.since === "string" && /^\d{10,16}$/.test(q.since) ? Number(q.since) : now.getTime() - FALLBACK_SINCE_MS;
  const granted = (reason?: string) =>
    ledger.some((l) => l.delta > 0 && (!reason || l.reason === reason) && new Date(l.created_at).getTime() > since);
  if (q.offer === "trial") return !p.paid;
  if (q.offer === "subscription") return !(p.paid && granted("subscription_grant"));
  if (q.offer === "credits") return !granted("credit_pack");
  return !(granted() || p.subscription?.status === "trialing");
}

type PlanWords = { paid: string; paidOpen: string; stateTrial: string; stateEnding: string; stateActive: string };

/** One line for the plan, the same on Account and on Plan and credits: its state, the paid locations and the end date. */
export function planLine(
  p: { paid: boolean; units: number; subscription: { status: string; current_period_end: Date | string | null } | null },
  w: PlanWords, free: string, locale: string,
): string {
  if (!p.paid || !p.subscription) return free;
  const s = p.subscription;
  const state = s.status === "trialing" ? w.stateTrial : s.status === "scheduled_cancel" ? w.stateEnding : w.stateActive;
  const end = s.current_period_end ? new Date(s.current_period_end) : null;
  if (!end || Number.isNaN(end.getTime())) return fill(w.paidOpen, { state, n: p.units });
  return fill(w.paid, { state, n: p.units, date: end.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }) });
}

/** What a second checkout must match to reuse the open one: the same CREEM checkout would be wrong otherwise. */
export function offerKey(o: { units: number; trial: boolean; discount?: string; referral?: string }): string {
  return JSON.stringify([o.units, o.trial, o.discount ?? "", o.referral ?? ""]);
}

export type OpenCheckout = { opened_at: Date; offer: string; checkout_url: string | null };
export type CheckoutClaim =
  | { kind: "new"; token: string }
  | { kind: "reuse"; url: string }
  | { kind: "busy"; until: Date }
  | { kind: "unguarded" };

/**
 * A pharmacy already has a subscription checkout open from less than CHECKOUT_HOLD_MS ago. The same offer goes back to
 * that CREEM page, so someone who closed it can carry on at once; other details wait until the hold is over, since
 * paying both would start two subscriptions. A checkout whose page is not stored yet is being opened right now.
 */
export function openCheckoutAnswer(open: OpenCheckout, offer: string): Exclude<CheckoutClaim, { kind: "new" } | { kind: "unguarded" }> {
  if (open.offer === offer && open.checkout_url) return { kind: "reuse", url: open.checkout_url };
  return { kind: "busy", until: new Date(new Date(open.opened_at).getTime() + CHECKOUT_HOLD_MS) };
}

/** The time a held checkout frees, from ?until= (ms); a full hold from now when it is missing. */
export function heldUntil(v: unknown, now: Date): Date {
  return typeof v === "string" && /^\d{10,16}$/.test(v) ? new Date(Number(v)) : new Date(now.getTime() + CHECKOUT_HOLD_MS);
}

const missingTable = (e: unknown) => (e as { code?: string })?.code === "42P01";

/**
 * Take the pharmacy's one subscription checkout slot (table subscription_checkout, migration 0026). The insert or the
 * takeover of an expired row is one statement, so two clicks at the same moment cannot both get "new".
 * Without the migration the guard is off ("unguarded") and checkout works as before.
 */
export async function claimSubscriptionCheckout(sql: Sql, pharmacyId: string, offer: string): Promise<CheckoutClaim> {
  const token = crypto.randomUUID();
  const hold = CHECKOUT_HOLD_MS / 1000;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const won = await sql`
        insert into subscription_checkout (pharmacy_id, offer, claim) values (${pharmacyId}, ${offer}, ${token})
        on conflict (pharmacy_id) do update set opened_at = now(), offer = excluded.offer, claim = excluded.claim, checkout_url = null
          where subscription_checkout.opened_at <= now() - make_interval(secs => ${hold})
        returning claim`;
      if (won.length) return { kind: "new", token };
      const [open] = await sql<OpenCheckout[]>`
        select opened_at, offer, checkout_url from subscription_checkout where pharmacy_id = ${pharmacyId}`;
      if (open) return openCheckoutAnswer(open, offer);
      // Released between the two statements (that checkout failed to open): try once more.
    }
    return { kind: "busy", until: new Date(Date.now() + CHECKOUT_HOLD_MS) };
  } catch (e) {
    if (!missingTable(e)) throw e;
    console.warn("subscription_checkout is missing (migration 0026): the second-checkout guard is off");
    return { kind: "unguarded" };
  }
}

/** Store the CREEM page of the checkout this claim opened, for a second click with the same offer. */
export async function recordSubscriptionCheckout(sql: Sql, pharmacyId: string, token: string, url: string) {
  await sql`update subscription_checkout set checkout_url = ${url} where pharmacy_id = ${pharmacyId} and claim = ${token}`;
}

/** CREEM did not open the checkout: free the slot at once, only if it is still this claim's. */
export async function releaseSubscriptionCheckout(sql: Sql, pharmacyId: string, token: string) {
  await sql`delete from subscription_checkout where pharmacy_id = ${pharmacyId} and claim = ${token}`;
}

/** A credit ledger row's reason in the page's language (ARC-138); a reason with no words yet is shown readable. */
export const ledgerReason = (words: Record<string, string>, reason: string) => words[reason] ?? reason.replaceAll("_", " ");
