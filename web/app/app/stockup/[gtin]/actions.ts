"use server";

import { revalidatePath } from "next/cache";
import { saveDecision, type DecisionInput, type DecisionResult } from "@/lib/resolver-plan";
import { currentUser } from "@/lib/session";
import { sql } from "@/lib/sql";

/** The pharmacist approves or rejects a resolver plan (ARC-75). Records one row in ch_resolver_decision; sends
 *  nothing and orders nothing. The checks are in lib/resolver-plan.ts (saveDecision), tested there. */
export async function decide(input: DecisionInput): Promise<DecisionResult> {
  const user = await currentUser();
  const [pharmacy] = user ? await sql<{ id: string }[]>`select id from pharmacy where owner = ${user.id}` : [];
  const result = await saveDecision(sql, user && pharmacy ? { userId: user.id, pharmacyId: pharmacy.id } : null, input);
  if (result.ok) revalidatePath(`/app/stockup/${String(input.gtin)}`);
  return result;
}
