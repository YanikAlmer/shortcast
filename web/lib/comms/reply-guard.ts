import type { Db } from "@/lib/supabase/admin";
import { checkReply, REPLY_LIMIT, words, type Check, type StockFact } from "./guard";
import type { PatientLang } from "./scripts";
import type { Facts, Turn } from "./tools";

export function emptyFacts(): Facts {
  return { names: [], strengths: [], stock: [], plan: false };
}

export function addFacts(into: Facts, more: Partial<Facts> | undefined): Facts {
  if (!more) return into;
  into.names.push(...(more.names ?? []));
  into.strengths.push(...(more.strengths ?? []));
  into.stock.push(...(more.stock ?? []));
  into.plan ||= Boolean(more.plan);
  return into;
}

/**
 * What the tools returned in this conversation so far, kept on the newest assistant turn (ARC-131). Shared by the
 * Finnish and the Swiss WhatsApp paths, so a name a briefing returned one message earlier still passes R13.
 */
export function keptFacts(history: readonly Turn[]): Facts {
  const last = [...history].reverse().find((t) => t.role === "assistant" && t.facts);
  return addFacts(emptyFacts(), last?.facts);
}

export const hasFacts = (f: Facts) => f.names.length + f.strengths.length + f.stock.length > 0 || f.plan;

const STRENGTH = /\b\d+(?:[.,]\d+)?\s?(?:mg|µg|mcg|g|ml|iu)\b/gi;

/**
 * R13 for one agent reply. The agent may name a medicine only if the other person
 * named it first or a stock lookup returned it, and may repeat a strength only
 * under the same condition. `earlier` is what stock lookups before this reply returned
 * (the conversation's stored answer), next to the ones in `facts`.
 */
export async function guardReply(
  db: Db,
  reply: string,
  context: { userTexts: readonly string[]; facts: Facts; earlier?: readonly StockFact[]; lang?: PatientLang },
): Promise<Check[]> {
  const replyWords = words(reply);
  const userWords = new Set(context.userTexts.flatMap(words));
  const candidates = [...new Set([...replyWords, ...userWords])];
  let known: string[] = [];
  if (candidates.length > 0) {
    const { data, error } = await db.rpc("known_medicine_names", { p_words: candidates });
    if (error) throw new Error(`known_medicine_names failed: ${error.message}`);
    known = (data ?? []) as string[];
  }
  return checkReply(reply, {
    knownNames: known.filter((n) => replyWords.includes(n)),
    allowedNames: [...context.facts.names, ...known.filter((n) => userWords.has(n))],
    allowedStrengths: [...context.facts.strengths, ...context.userTexts.flatMap((t) => t.match(STRENGTH) ?? [])],
    stock: [...(context.earlier ?? []), ...context.facts.stock],
    planGiven: context.facts.plan,
    maxLength: REPLY_LIMIT[context.lang ?? "en"],
  });
}
