// The charging decision for one action plan. Pure, so "no answer, no charge" is unit-tested; credits.ts runs it
// inside the transaction that writes the debit, the plan and the refund.

export const SENSOR_BONUS_PER_WEEK = 5;

export type Settlement =
  | { kind: "replay" } // a plan already exists for this pack and day: show it, charge nothing
  | { kind: "insufficient" }
  | { kind: "settle"; debit: boolean; refund: boolean };

export function settlePlan(s: { hasPlan: boolean; hasDebit: boolean; hasRefund: boolean; balance: number; answered: boolean }): Settlement {
  if (s.hasPlan) return { kind: "replay" };
  // A debit without a plan is left over from a crash before this fix: don't charge again, settle it now.
  if (!s.hasDebit && s.balance < 1) return { kind: "insufficient" };
  return { kind: "settle", debit: !s.hasDebit, refund: !s.answered && !s.hasRefund };
}
