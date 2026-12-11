import "server-only";
import { sql } from "./sql";
import type { TransactionSql } from "postgres";
import { clawbackAmount } from "./creem-events";
import { settlePlan, SENSOR_BONUS_PER_WEEK } from "./settle";

type Reason = "subscription_grant" | "renewal_grant" | "credit_pack" | "action_plan" | "refund_no_answer" | "sensor_bonus" | "manual"
  | "heads_up" | "stock_inquiry" | "creem_refund" | "creem_dispute";

// One lock per pharmacy for every path that checks the balance and then writes (ARC-98). The key is the one the
// database function debit_credit takes (0013_comms.sql), so plan charges, clawbacks and comms debits queue behind
// each other. The uuid cast gives Postgres' own spelling of the id, whatever case the caller passed.
const lockPharmacy = (tx: TransactionSql, pharmacyId: string) =>
  tx`select pg_advisory_xact_lock(hashtextextended(${pharmacyId}::uuid::text, 0))`;

// Append-only ledger. idemKey is unique, so a replayed webhook or a double click never grants or charges twice.
export async function addCredits(pharmacyId: string, delta: number, reason: Reason, idemKey: string, ref?: string) {
  const rows = await sql`insert into credit_ledger (pharmacy_id, delta, reason, idem_key, ref)
                         values (${pharmacyId}, ${delta}, ${reason}, ${idemKey}, ${ref ?? null})
                         on conflict (idem_key) do nothing returning id`;
  return rows.length === 1; // false = already applied
}

// CREEM refund or dispute (ARC-15): take back the share of the grant that payment produced. The pharmacy comes from
// the grant's own ledger row. All clawbacks of one grant together never exceed it; the balance may go negative,
// and chargePlan then refuses new plans until credits are bought again. Returns null when no grant of ours matches
// (yet: the webhook keeps such an event and applies it when the grant arrives, ARC-105).
// The grant is found by one of its keys or, for a credit pack, by the order kept in its ref (the same rule as
// reversesGrant in creem-events.ts, ARC-105). A key match wins over an order match.
export async function clawBack(input: {
  idemKey: string; grantKeys: string[]; orderId?: string | null; share: number; reason: "creem_refund" | "creem_dispute";
}) {
  const { idemKey, grantKeys, share, reason } = input;
  const orderId = input.orderId ?? null;
  return sql.begin(async (tx) => {
    const [grant] = await tx<{ pharmacy_id: string; delta: number; idem_key: string }[]>`
      select pharmacy_id, delta, idem_key from credit_ledger
      where delta > 0 and (idem_key = any(${grantKeys}) or (reason = 'credit_pack' and ref = ${orderId}))
      order by (idem_key = any(${grantKeys})) desc, id limit 1`;
    if (!grant) return null;
    await lockPharmacy(tx, grant.pharmacy_id);
    const [done] = await tx<{ delta: number }[]>`select delta from credit_ledger where idem_key = ${idemKey}`;
    if (done) return { pharmacyId: grant.pharmacy_id, taken: -done.delta, grant: grant.delta, replayed: true };
    const [{ back }] = await tx<{ back: number }[]>`
      select coalesce(-sum(delta), 0)::int back from credit_ledger
      where ref = ${grant.idem_key} and reason in ('creem_refund', 'creem_dispute')`;
    const taken = clawbackAmount(grant.delta, share, back);
    if (taken > 0) {
      await tx`insert into credit_ledger (pharmacy_id, delta, reason, idem_key, ref)
               values (${grant.pharmacy_id}, ${-taken}, ${reason}, ${idemKey}, ${grant.idem_key})`;
    }
    return { pharmacyId: grant.pharmacy_id, taken, grant: grant.delta, replayed: false };
  });
}

export type PlanCharge =
  | { outcome: "insufficient"; balance: number }
  | { outcome: "replayed"; planId: string }
  | { outcome: "charged" | "refunded"; planId: string };

// One plan = one credit, idempotent per idemKey (pack and day). The debit, the plan row and the
// "no answer, no charge" refund are written in ONE transaction under the pharmacy's lock, so a crash can't
// leave a charge without a plan, and a plan without an answer is never left charged (ARC-16).
export async function chargePlan(input: {
  pharmacyId: string; idemKey: string; vnr: string; ladder: unknown; note: string; answered: boolean;
}): Promise<PlanCharge> {
  const { pharmacyId, idemKey, vnr, ladder, note, answered } = input;
  return sql.begin(async (tx) => {
    await lockPharmacy(tx, pharmacyId);
    const [plan] = await tx<{ id: string }[]>`select id from action_plan where idem_key = ${idemKey}`;
    const [debit] = await tx`select 1 from credit_ledger where idem_key = ${idemKey}`;
    const [refund] = await tx`select 1 from credit_ledger where idem_key = ${"refund:" + idemKey}`;
    const [{ balance }] = await tx<{ balance: number }[]>`select coalesce(sum(delta),0)::int balance from credit_ledger where pharmacy_id = ${pharmacyId}`;
    const s = settlePlan({ hasPlan: !!plan, hasDebit: !!debit, hasRefund: !!refund, balance, answered });
    if (s.kind === "replay") return { outcome: "replayed" as const, planId: plan!.id };
    if (s.kind === "insufficient") return { outcome: "insufficient" as const, balance };
    if (s.debit) {
      await tx`insert into credit_ledger (pharmacy_id, delta, reason, idem_key, ref) values (${pharmacyId}, -1, 'action_plan', ${idemKey}, ${vnr})`;
    }
    const [row] = await tx<{ id: string }[]>`
      insert into action_plan (pharmacy_id, vnr, idem_key, ladder, prescriber_note, charged)
      values (${pharmacyId}, ${vnr}, ${idemKey}, ${tx.json(ladder as never)}, ${note}, ${answered}) returning id`;
    if (s.refund) {
      await tx`insert into credit_ledger (pharmacy_id, delta, reason, idem_key, ref)
               values (${pharmacyId}, 1, 'refund_no_answer', ${"refund:" + idemKey}, ${row.id}) on conflict (idem_key) do nothing`;
    }
    return { outcome: answered ? ("charged" as const) : ("refunded" as const), planId: row.id };
  });
}

// Pharmacies as sensors: any real pack can be reported; the +1 credit only for a pack on the pharmacy's own
// watchlist, once per pack per week and at most SENSOR_BONUS_PER_WEEK a week (ARC-14).
// Returns null for a VNR that isn't in Fimea's register (nothing recorded).
export async function reportStockoutWithBonus(pharmacyId: string, vnr: string, note: string | null, week: number) {
  return sql.begin(async (tx) => {
    await lockPharmacy(tx, pharmacyId);
    const [known] = await tx`select 1 from pack_index where vnr = ${vnr}`;
    if (!known) return null;
    await tx`insert into stockout_report (pharmacy_id, vnr, note) values (${pharmacyId}, ${vnr}, ${note})`;
    const [watched] = await tx`select 1 from watchlist_item where pharmacy_id = ${pharmacyId} and vnr = ${vnr}`;
    if (!watched) return { bonus: false };
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int n from credit_ledger
                                              where pharmacy_id = ${pharmacyId} and reason = 'sensor_bonus' and created_at > now() - interval '7 days'`;
    if (n >= SENSOR_BONUS_PER_WEEK) return { bonus: false };
    const rows = await tx`insert into credit_ledger (pharmacy_id, delta, reason, idem_key, ref)
                          values (${pharmacyId}, 1, 'sensor_bonus', ${`sensor:${pharmacyId}:${vnr}:${week}`}, ${vnr})
                          on conflict (idem_key) do nothing returning id`;
    return { bonus: rows.length === 1 };
  });
}
