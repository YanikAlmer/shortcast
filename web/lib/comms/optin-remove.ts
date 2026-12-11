// The pharmacy takes a patient off the list (R12, ARC-102): the patient withdrew
// consent at the counter, or has no STOP because they are reached by phone.
// The number goes from every place it is kept, right away:
//   * patient_optin: the row is deleted. heads_up.optin_id is set to null by the
//     foreign key; heads_up never copies the number, so the contact history stays.
//   * conversation: the keyed hash of the number (peer_hash), a call-back number and
//     the WhatsApp working memory (turns) are cleared on the opt-in's own contacts and
//     on this pharmacy's other conversations with the same number. Open ones are closed.
//     The row stays without them, with its outcome and rule checks.
//   * event_log: one line, without the number.
// Needs no migration, so it works before 0024 is applied.

import type { Db } from "@/lib/supabase/admin";
import { peerHash } from "./config";
import { logEvent } from "./tools";

export type RemoveResult = { removed: false } | { removed: true; vnr: string; conversations: number };

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/** Removes one opt-in of this pharmacy. An id that belongs to another pharmacy is treated as not found. */
export async function removeOptIn(db: Db, pharmacyId: string, optinId: number): Promise<RemoveResult> {
  const found = await db.from("patient_optin").select("id, vnr, phone").eq("id", optinId).eq("pharmacy_id", pharmacyId).maybeSingle();
  fail("opt-in lookup", found.error);
  if (!found.data) return { removed: false };
  const { vnr, phone } = found.data as { vnr: string; phone: string };

  const contacts = await db.from("heads_up").select("id").eq("pharmacy_id", pharmacyId).eq("optin_id", optinId);
  fail("heads_up lookup", contacts.error);
  const headsUpIds = (contacts.data ?? []).map((h) => h.id as number);

  // Without COMMS_SECRET no conversation can carry a hash, so there is nothing to match.
  let hash: string | null = null;
  try {
    hash = peerHash(phone);
  } catch {
    hash = null;
  }
  const or = [`callback_phone.eq.${phone}`];
  if (hash) or.push(`peer_hash.eq.${hash}`);
  if (headsUpIds.length) or.push(`heads_up_id.in.(${headsUpIds.join(",")})`);

  const touched = await db.from("conversation").select("id, status").eq("pharmacy_id", pharmacyId).or(or.join(","));
  fail("conversation lookup", touched.error);
  const ids = (touched.data ?? []).map((c) => c.id as string);
  const open = (touched.data ?? []).filter((c) => c.status === "open").map((c) => c.id as string);
  if (open.length) {
    const closed = await db.from("conversation").update({ status: "closed", closed_at: new Date().toISOString() }).in("id", open);
    fail("conversation close", closed.error);
  }
  if (ids.length) {
    const cleared = await db.from("conversation").update({ peer_hash: null, callback_phone: null, turns: null }).in("id", ids);
    fail("conversation clean-up", cleared.error);
  }

  const deleted = await db.from("patient_optin").delete().eq("id", optinId).eq("pharmacy_id", pharmacyId);
  fail("opt-in delete", deleted.error);
  await logEvent(db, pharmacyId, "The pharmacy removed an opted-in patient; their number is deleted", {
    vnr,
    heads_up: headsUpIds.length,
    conversations: ids.length,
  });
  return { removed: true, vnr, conversations: ids.length };
}
