import "server-only";
import type { TransactionSql } from "postgres";
import { QUESTIONS_PER_DAY } from "./ch-rules";
import { sql } from "./sql";

// Per-pharmacy limits on work that runs on our keys and our machine: the live Keenable read on the pack page,
// a question to the Swiss rules service and a question to the assistant (lib/assistant). Each use writes one event_log row (data.budget), and the count of those
// rows in the last 24 hours is the budget, so no table changes. The lock makes count and insert one step.

export const BUDGETS = {
  live_check: { source: "keenable", perDay: 20, label: "Live read" },
  rules_question: { source: "rules", perDay: QUESTIONS_PER_DAY, label: "Rules question" },
  assistant_question: { source: "assistant", perDay: 60, label: "Assistant question" },
} as const;
export type Budget = keyof typeof BUDGETS;

const used = async (q: typeof sql | TransactionSql, pharmacyId: string, kind: Budget) => {
  const [{ n }] = await (q as typeof sql)<{ n: number }[]>`
    select count(*)::int n from event_log
    where pharmacy_id = ${pharmacyId} and at > now() - interval '24 hours' and data->>'budget' = ${kind}`;
  return n;
};

/** How many uses are left in the last 24 hours. */
export async function budgetLeft(pharmacyId: string, kind: Budget): Promise<number> {
  return Math.max(0, BUDGETS[kind].perDay - (await used(sql, pharmacyId, kind)));
}

/** Takes one use, or returns false without writing anything when all of them were used in the last 24 hours. */
export async function takeBudget(pharmacyId: string, kind: Budget, ref: Record<string, unknown> = {}): Promise<boolean> {
  const { source, perDay, label } = BUDGETS[kind];
  return sql.begin(async (tx) => {
    // A key of its own, so a budget never waits on the credit lock (lib/credits.ts).
    await tx`select pg_advisory_xact_lock(hashtextextended(${`budget:${kind}:`} || ${pharmacyId}::uuid::text, 0))`;
    const n = await used(tx, pharmacyId, kind);
    if (n >= perDay) return false;
    await tx`insert into event_log (pharmacy_id, source, message, data)
             values (${pharmacyId}, ${source}, ${`${label} ${n + 1} of ${perDay} in 24 hours`}, ${tx.json({ budget: kind, ...ref } as never)})`;
    return true;
  });
}
