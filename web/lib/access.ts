// What a pharmacy may see and do, by plan. One place for the paywall, so every page gates the same way.
//
//   Free, no card:         watch up to FREE_WATCH medicines and see both shortage forecasts for them
//                          (will it go short, will the return date slip); the bulletin and the public lookup.
//   Pharmacy plan (CREEM): up to PLAN_WATCH medicines per location, every forecast for each, including the third
//                          one (when the pharmacy's own stock runs out in the illness wave, the last day to order,
//                          a draft order and Claude's explanation of it); 100 credits a month per location.
//   Credits (plan grant or the €19 pack): 1 credit = one check of what may be given instead (lib/rules.ts) or one
//                          patient contact. No usable answer, no charge.
//
// Pure functions only: the pages pass in what lib/session.ts plan() returned.

import { CREDITS_PER_MONTH } from "./creem-events";

export const FREE_WATCH = 10;
export const PLAN_WATCH = 500;

export type Access = { paid: boolean; watchLimit: number; credits: number };

/**
 * The watched medicines whose forecasts this pharmacy may see. On a plan, all of them. On the free plan, the first
 * `watchLimit` it added: a pharmacy whose plan ended keeps its list, but only that many show forecasts.
 */
export function unlockedVnrs(access: Pick<Access, "paid" | "watchLimit">, watched: { vnr: string; added_at: Date | string | null }[]): Set<string> {
  if (access.paid) return new Set(watched.map((w) => w.vnr));
  const order = [...watched].sort((a, b) => time(a.added_at) - time(b.added_at) || a.vnr.localeCompare(b.vnr));
  return new Set(order.slice(0, access.watchLimit).map((w) => w.vnr));
}
const time = (d: Date | string | null) => (d ? new Date(d).getTime() : 0);

/** Onset and slip forecasts for one medicine: on a plan always; on free only for an unlocked watched medicine. */
export function canSeeForecast(access: Pick<Access, "paid">, vnr: string, unlocked: Set<string>): boolean {
  return access.paid || unlocked.has(vnr);
}

/** The sell-out forecast (own stock against the illness wave), the draft order and Claude's explanation of it. */
export function canSeeSellOut(access: Pick<Access, "paid">): boolean {
  return access.paid;
}

/** How many of `requested` new medicines fit under the limit, given `watching` already. */
export function watchRoom(limit: number, watching: number, requested: number): { add: number; over: number } {
  const add = Math.max(0, Math.min(requested, limit - watching));
  return { add, over: requested - add };
}

/** Why a medicine the pharmacy opened shows no forecast, or null when it does. */
export function forecastLock(access: Pick<Access, "paid" | "watchLimit">, opts: { watched: boolean; unlocked: boolean; watching: number }):
  null | "watch" | "full" | "over" {
  if (access.paid || opts.unlocked) return null;
  if (opts.watched) return "over"; // watched, but beyond the free limit (a plan that ended)
  return opts.watching < access.watchLimit ? "watch" : "full";
}

export type CreditBack = { vnr?: string | null; from?: "patients" | null };

/** Where an action that needs a credit sends a pharmacy with none: Plan & credits, with the way back. */
export function needCreditsHref(back: CreditBack = {}): string {
  const q = new URLSearchParams({ need: "credits" });
  if (back.vnr && /^\d{4,8}$/.test(back.vnr)) q.set("vnr", back.vnr);
  if (back.from === "patients") q.set("from", "patients");
  return `/app/billing?${q}`;
}

/** The way back from Plan & credits after `?need=credits`, read from its search params. */
export function creditBackLink(sp: Record<string, string | string[] | undefined>): { href: string; to: "pack" | "patients" } | null {
  const vnr = typeof sp.vnr === "string" && /^\d{4,8}$/.test(sp.vnr) ? sp.vnr : null;
  if (sp.from === "patients") return { href: "/app/patients", to: "patients" };
  if (vnr) return { href: `/app/pack/${vnr}`, to: "pack" };
  return null;
}

/** A renewal's webhook can arrive after the period ended: CREEM retries one for about 7 hours. */
export const RENEWAL_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a subscription row counts as paid at `now` (ARC-105). The status alone is not enough: if the closing
 * event (canceled, expired, past_due) never arrives, the row keeps its last status for good.
 *   scheduled_cancel: paid until the period it paid for ends. No renewal comes, so no extra day, and no known end
 *                     means not paid.
 *   active, trialing: paid until RENEWAL_GRACE_MS after the period end. No known end counts as paid, so a payload
 *                     without the date cannot lock out a paying pharmacy.
 *   anything else:    not paid.
 */
export function subscriptionPaid(sub: { status: string; current_period_end: Date | string | null }, now: Date): boolean {
  const end = sub.current_period_end ? new Date(sub.current_period_end).getTime() : null;
  if (sub.status === "scheduled_cancel") return end !== null && end > now.getTime();
  if (sub.status === "active" || sub.status === "trialing") return end === null || Number.isNaN(end) || end + RENEWAL_GRACE_MS > now.getTime();
  return false;
}

export type PlanSub = {
  id: string; status: string; units: number; current_period_end: Date | null;
  /** The newest subscription_grant of this subscription: what its last payment paid for, 100 credits a location. */
  paid_credits: number | null;
};

/**
 * The plan from the pharmacy's subscription rows, newest first (ARC-119).
 * Locations follow what was paid, not subscription.units: a location change is sent to CREEM without proration and
 * the webhook writes the new number at once, but it is billed only from the next payment. Before any payment
 * (a trial) the number chosen at checkout counts. paidCount above 1 means CREEM bills this pharmacy twice.
 */
export function planOf(subs: PlanSub[], credits: number, now: Date) {
  const paidSubs = subs.filter((s) => subscriptionPaid(s, now));
  const sub = paidSubs[0] ?? null;
  const units = !sub ? 0 : sub.paid_credits && sub.paid_credits > 0 ? Math.max(1, Math.round(sub.paid_credits / CREDITS_PER_MONTH)) : sub.units;
  return { paid: !!sub, subscription: sub, units, paidCount: paidSubs.length, credits, watchLimit: sub ? PLAN_WATCH * units : FREE_WATCH };
}
