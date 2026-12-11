// A patient withdraws their opt-in themselves: STOP on WhatsApp (whatsapp.ts), or on a
// Heads-up call by asking for no more contact (tools.ts stop_calls, ARC-133). Both clean
// up the same way. Kept apart from whatsapp.ts so tools.ts can use it without an import cycle.

import type { Db } from "@/lib/supabase/admin";

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/**
 * STOP: the number goes from every conversation of this pharmacy, not only the one the message came in on.
 * Open ones are closed; the keyed hash, a call-back number and the working memory are cleared on all of them
 * (as optin-remove.ts does when the pharmacy removes a patient). Runs before the reply is sent, so a reply
 * that fails to send leaves nothing behind.
 */
export async function forgetNumber(db: Db, pharmacyId: string, phone: string, hash: string) {
  const touched = await db
    .from("conversation")
    .select("id, status")
    .eq("pharmacy_id", pharmacyId)
    .or(`peer_hash.eq.${hash},callback_phone.eq.${phone}`);
  fail("conversation lookup", touched.error);
  const open = (touched.data ?? []).filter((c) => c.status === "open").map((c) => c.id as string);
  const ids = (touched.data ?? []).map((c) => c.id as string);
  if (open.length) fail("conversation close", (await db.from("conversation").update({ status: "closed", closed_at: new Date().toISOString() }).in("id", open)).error);
  if (ids.length) fail("conversation clean-up", (await db.from("conversation").update({ peer_hash: null, callback_phone: null, turns: null }).in("id", ids)).error);
}

/**
 * Every opt-in of this number at this pharmacy is deleted, then the number is forgotten as above. A call still
 * running is closed with the rest; the post-call webhook finds it by its ElevenLabs id all the same (voice.ts).
 * Returns how many opt-ins went.
 */
export async function optOut(db: Db, pharmacyId: string, phone: string, hash: string): Promise<number> {
  const deleted = await db.from("patient_optin").delete().eq("pharmacy_id", pharmacyId).eq("phone", phone).select("id");
  fail("opt-out", deleted.error);
  await forgetNumber(db, pharmacyId, phone, hash);
  return (deleted.data ?? []).length;
}
