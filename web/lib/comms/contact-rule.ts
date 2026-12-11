// Which numbers a pharmacy may have contacted (ARC-96). Sign-up is self-service and a stock-out
// report earns a free credit, so without this a free account could place calls and messages to
// numbers of its choice in a pharmacy's name.
//   1. A real number is contacted only once the pharmacy holds credits it paid for: a plan
//      grant or a credit pack that CREEM has not taken back, or a grant we made by hand. Bonus
//      credits alone reach demo numbers only (demo.ts: fictional numbers, nothing is sent).
//   2. A real number must be in the pharmacy's own country (config.dialCodes).
// Credits are not tagged by origin when they are spent, so this asks "has this pharmacy paid",
// not "is this credit a paid one": a pharmacy that pays may spend its bonus credits as it likes.

import type { Db } from "@/lib/supabase/admin";
import { normalizePhone } from "./config";
import { isDemoNumber } from "./demo";
import type { Check } from "./guard";

/** Ledger rows that say money came in (or went back), plus grants made by us. */
export const PAID_REASONS = ["subscription_grant", "renewal_grant", "credit_pack", "creem_refund", "creem_dispute", "manual"] as const;

/** Paid grants minus what refunds and disputes took back: more than zero means the pharmacy has paid. */
export function hasPaidCredits(rows: { delta: number; reason: string }[]): boolean {
  return rows.filter((r) => (PAID_REASONS as readonly string[]).includes(r.reason)).reduce((sum, r) => sum + r.delta, 0) > 0;
}

export async function paidForContact(db: Db, pharmacyId: string): Promise<boolean> {
  const { data, error } = await db.from("credit_ledger").select("delta, reason").eq("pharmacy_id", pharmacyId).in("reason", [...PAID_REASONS]).limit(5000);
  if (error) throw new Error(`paid-credit lookup failed: ${error.message}`);
  return hasPaidCredits((data ?? []) as { delta: number; reason: string }[]);
}

export type ContactStop = "country" | "paid";

/** Why this number is not contacted, or null when it may be. No dial codes means no country rule. */
export function contactStop(phone: string, pharmacy: { paid: boolean; dialCodes: readonly string[] }): ContactStop | null {
  if (isDemoNumber(phone)) return null;
  const number = normalizePhone(phone);
  if (pharmacy.dialCodes.length > 0 && !pharmacy.dialCodes.some((code) => number.startsWith(code))) return "country";
  return pharmacy.paid ? null : "paid";
}

/** The failed check a stopped contact is reported with. */
export const CONTACT_CHECKS: Record<ContactStop, Check> = {
  country: { rule: "Number in the pharmacy's country", ok: false, note: "outside the pharmacy's country" },
  paid: { rule: "Paid credits before a real number", ok: false, note: "only bonus credits so far: demo numbers only" },
};

export const stoppedBy = (checks: Check[], stop: ContactStop) => checks.some((c) => c.rule === CONTACT_CHECKS[stop].rule && !c.ok);
