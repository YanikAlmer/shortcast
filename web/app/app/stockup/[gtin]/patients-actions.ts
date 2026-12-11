"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { addChOptIn, handleChReply, removeChOptIn, sendChHeadsUp } from "@/lib/comms/ch-patient";
import { demoPhone } from "@/lib/comms/demo";
import { providers } from "@/lib/comms/providers";
import { GTIN } from "@/lib/resolver-plan";
import { requirePharmacy } from "@/lib/session";
import { adminDb } from "@/lib/supabase/admin";

// The step after the approval on a Swiss plan (ARC-110): opt-ins, the send button and the demo patient's
// replies. Every check is in lib/comms/ch-patient.ts and tested there; these actions read the form, call it
// and say on the page what happened. Demo only: nothing here can reach a phone.

const back = (gtin: string, q: Record<string, string>) => `/app/stockup/${gtin}?${new URLSearchParams(q)}#patients`;

// A reply lands on the plain plan URL, which the browser's router cache still holds for up to a minute
// (next.config.ts staleTimes). Revalidating makes the client drop that copy and render the new turns.
function done(gtin: string, q: Record<string, string>): never {
  revalidatePath(`/app/stockup/${gtin}`);
  redirect(back(gtin, q));
}

function gtinOf(form: FormData): string {
  const gtin = String(form.get("gtin") ?? "");
  if (!GTIN.test(gtin)) redirect("/app/stockup");
  return gtin;
}

/** Records an opt-in: a generated fictional number, or a typed one (refused unless it is fictional too). */
export async function addChPatient(form: FormData) {
  const { pharmacy } = await requirePharmacy();
  const gtin = gtinOf(form);
  const demo = form.get("demo") === "1";
  if (!demo && form.get("consent") !== "on") redirect(back(gtin, { p: "invalid" }));
  const result = await addChOptIn(adminDb(), pharmacy.id, { gtin, phone: demo ? demoPhone() : String(form.get("phone") ?? "") });
  done(gtin, { p: result.ok ? "added" : result.error });
}

export async function removeChPatient(form: FormData) {
  const { pharmacy } = await requirePharmacy();
  const gtin = gtinOf(form);
  const id = Number(form.get("id"));
  if (Number.isSafeInteger(id)) await removeChOptIn(adminDb(), pharmacy.id, id);
  done(gtin, { p: "removed" });
}

/** The send button on an approved plan. Never called by anything but the pharmacist's click. */
export async function notifyChPatients(form: FormData) {
  const { pharmacy } = await requirePharmacy();
  const gtin = gtinOf(form);
  const result = await sendChHeadsUp(adminDb(), providers, pharmacy.id, {
    gtin, runId: String(form.get("runId") ?? ""), confirmed: form.get("confirmed") === "on",
  });
  if (!result.ok) done(gtin, { p: result.error });
  const n = (s: string) => String(result.results.filter((r) => r.status === s).length);
  done(gtin, { p: "sent", n: n("placed"), b: n("blocked"), f: n("failed"), d: n("duplicate") });
}

/** What the demo patient writes back. The answer is the patient agent's, checked by R13. */
export async function replyAsChPatient(form: FormData) {
  const { pharmacy } = await requirePharmacy();
  const gtin = gtinOf(form);
  const result = await handleChReply(adminDb(), providers, pharmacy.id, {
    conversationId: String(form.get("conversation") ?? ""), text: String(form.get("text") ?? ""),
  });
  done(gtin, result.ok ? (result.held ? { held: "1" } : {}) : { p: result.error });
}
