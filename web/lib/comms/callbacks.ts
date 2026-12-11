// Call backs the agent promised: "Our pharmacist will call you back." Two places hold them,
// and this is the one list the pharmacist works from (ARC-130):
// - the inbound line: `conversation.callback_phone`, the number the caller asked to be called on;
// - a Heads-up answered "call me": the opt-in's number.
// Every query is filtered on the pharmacy id the caller passes, which must come from the
// session (requirePharmacy), never from the browser: the list holds full phone numbers.

import type { Db } from "@/lib/supabase/admin";
import { optionByAction, type Script } from "./scripts";
import { logEvent } from "./tools";

/** What a Heads-up's result says once the pharmacist has called back. The pack page shows `meaning` as it is. */
export const CALLED_BACK = { key: "called_back", meaning: "Called back by the pharmacist" } as const;

const WANTS_CALLBACK = optionByAction("set_aside", "callback")!.meaning;

export type Callback = {
  /** `c:<conversation id>` or `h:<heads_up id>`: what the "done" button sends back. */
  ref: string;
  source: "front_desk" | "heads_up";
  channel: string;
  phone: string;
  askedAt: string;
  /** What it was about, when the app knows: the Heads-up's pack, or the pack a front-desk stock lookup found. */
  vnr: string | null;
  product: string | null;
  script: Script | null;
};

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

/** This pharmacy's open call backs, newest first. */
export async function openCallbacks(db: Db, pharmacyId: string, limit = 100): Promise<Callback[]> {
  const [inbound, answered] = await Promise.all([
    db
      .from("conversation")
      .select("id, channel, callback_phone, outcome, started_at")
      .eq("pharmacy_id", pharmacyId)
      .eq("direction", "inbound")
      .not("callback_phone", "is", null)
      .order("started_at", { ascending: false })
      .limit(limit),
    db
      .from("heads_up")
      .select("id, vnr, script, channel, answered_at, created_at, patient_optin(phone)")
      .eq("pharmacy_id", pharmacyId)
      .eq("status", "answered")
      .eq("result->>meaning", WANTS_CALLBACK)
      .order("id", { ascending: false })
      .limit(limit),
  ]);
  fail("call-back lookup", inbound.error);
  fail("Heads-up call-back lookup", answered.error);

  const out: Callback[] = [];
  for (const c of inbound.data ?? []) {
    const outcome = (c.outcome ?? {}) as { asked_at?: unknown; vnr?: unknown; product?: unknown };
    out.push({
      ref: `c:${c.id}`,
      source: "front_desk",
      channel: c.channel as string,
      phone: c.callback_phone as string,
      askedAt: typeof outcome.asked_at === "string" ? outcome.asked_at : (c.started_at as string),
      vnr: typeof outcome.vnr === "string" ? outcome.vnr : null,
      product: typeof outcome.product === "string" ? outcome.product : null,
      script: null,
    });
  }

  // An opt-in that was removed took its number with it (R12): nothing left to call, so it is not listed.
  const heads = (answered.data ?? []).filter((h) => one(h.patient_optin as { phone: string } | { phone: string }[] | null)?.phone);
  const vnrs = [...new Set(heads.map((h) => h.vnr as string))];
  const names = new Map<string, string>();
  if (vnrs.length) {
    const { data: packs, error } = await db.from("pack").select("vnr, product(name)").in("vnr", vnrs);
    fail("pack lookup", error);
    for (const p of packs ?? []) {
      const name = one(p.product as { name: string } | { name: string }[] | null)?.name;
      if (name) names.set(p.vnr as string, name);
    }
  }
  for (const h of heads) {
    out.push({
      ref: `h:${h.id}`,
      source: "heads_up",
      channel: h.channel as string,
      phone: one(h.patient_optin as { phone: string } | { phone: string }[] | null)!.phone,
      askedAt: (h.answered_at ?? h.created_at) as string,
      vnr: h.vnr as string,
      product: names.get(h.vnr as string) ?? null,
      script: h.script as Script,
    });
  }
  return out.sort((a, b) => b.askedAt.localeCompare(a.askedAt));
}

/**
 * The pharmacist has called back. Front desk: the number is cleared at once (nothing else needs it).
 * Heads-up: the result becomes CALLED_BACK; the number stays with the opt-in. False when the call back
 * is not open (done already, or not this pharmacy's).
 */
export async function markCalledBack(db: Db, pharmacyId: string, ref: string): Promise<boolean> {
  const now = new Date().toISOString();
  const conv = /^c:([0-9a-f-]{36})$/i.exec(ref);
  if (conv) {
    const { data: row, error } = await db
      .from("conversation")
      .select("id, outcome")
      .eq("id", conv[1])
      .eq("pharmacy_id", pharmacyId)
      .not("callback_phone", "is", null)
      .maybeSingle();
    fail("call-back lookup", error);
    if (!row) return false;
    const { data: done, error: updateError } = await db
      .from("conversation")
      .update({ callback_phone: null, outcome: { ...((row.outcome ?? {}) as Record<string, unknown>), called_back_at: now } })
      .eq("id", row.id)
      .eq("pharmacy_id", pharmacyId)
      .not("callback_phone", "is", null)
      .select("id");
    fail("call-back update", updateError);
    if (!done?.length) return false;
    await logEvent(db, pharmacyId, "Call back done: the pharmacist called the caller back", { conversation: row.id });
    return true;
  }

  const head = /^h:(\d{1,18})$/.exec(ref);
  if (!head) return false;
  const { data: done, error } = await db
    .from("heads_up")
    .update({ result: { ...CALLED_BACK, called_back_at: now } })
    .eq("id", Number(head[1]))
    .eq("pharmacy_id", pharmacyId)
    .eq("status", "answered")
    .eq("result->>meaning", WANTS_CALLBACK)
    .select("id");
  fail("Heads-up call-back update", error);
  if (!done?.length) return false;
  await logEvent(db, pharmacyId, "Call back done: the pharmacist called the patient back", { heads_up: Number(head[1]) });
  return true;
}
