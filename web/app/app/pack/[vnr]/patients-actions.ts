"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { needCreditsHref } from "@/lib/access";
import { config, normalizePhone } from "@/lib/comms/config";
import { contactStop, stoppedBy } from "@/lib/comms/contact-rule";
import { demoPhone } from "@/lib/comms/demo";
import { sendHeadsUp } from "@/lib/comms/heads-up";
import { providers } from "@/lib/comms/providers";
import { removeOptIn } from "@/lib/comms/optin-remove";
import { isScript } from "@/lib/comms/scripts";
import { plan, requirePharmacy } from "@/lib/session";
import { adminDb } from "@/lib/supabase/admin";
import { PHARMACY_COLUMNS, type Pharmacy } from "@/lib/supabase/pharmacy";

const back = (vnr: string, q: string) => `/app/pack/${encodeURIComponent(vnr)}?${q}#patients`;

/** Records a patient's opt-in, taken at the counter (rule R12 needs it before any contact). */
export async function addPatient(form: FormData) {
  const { pharmacy } = await requirePharmacy();
  const vnr = String(form.get("vnr") ?? "");
  if (!/^\d{4,8}$/.test(vnr)) redirect("/app");
  const phone = normalizePhone(String(form.get("phone") ?? ""));
  const channel = form.get("channel") === "whatsapp" ? "whatsapp" : "voice";
  if (!/^\+\d{7,15}$/.test(phone) || form.get("consent") !== "on") redirect(back(vnr, "patient=bad"));
  // A number outside the pharmacy's country would never be contacted (ARC-96), so it is not taken either.
  if (contactStop(phone, { paid: true, dialCodes: config.dialCodes }) === "country") redirect(back(vnr, "patient=country"));
  const { error } = await adminDb()
    .from("patient_optin")
    .upsert({ pharmacy_id: pharmacy.id, vnr, phone, channel_pref: channel }, { onConflict: "pharmacy_id,vnr,phone" });
  if (error) throw new Error(`saving the opt-in failed: ${error.message}`);
  revalidatePath("/app", "layout"); // the Today badge counts proposals for opted-in patients
  redirect(back(vnr, "patient=added"));
}

/**
 * A patient with a fictional number (the UK drama range), for trying patient contact without reaching anyone.
 * Contacts to it run in demo mode (lib/comms/demo.ts): the rules and the credit work as usual, nothing is sent.
 */
export async function addDemoPatient(form: FormData) {
  const { pharmacy } = await requirePharmacy();
  const vnr = String(form.get("vnr") ?? "");
  if (!/^\d{4,8}$/.test(vnr)) redirect("/app");
  const channel = form.get("channel") === "whatsapp" ? "whatsapp" : "voice";
  const { error } = await adminDb()
    .from("patient_optin")
    .upsert({ pharmacy_id: pharmacy.id, vnr, phone: demoPhone(), channel_pref: channel }, { onConflict: "pharmacy_id,vnr,phone" });
  if (error) throw new Error(`saving the demo opt-in failed: ${error.message}`);
  revalidatePath("/app", "layout");
  redirect(back(vnr, "patient=demo"));
}

/**
 * "Notify patients": one Heads-up per opted-in patient, with the message the pharmacist picked. With no credit left
 * it goes to Plan & credits first (and back). Afterwards it says how each contact went.
 */
export async function notifyPatients(form: FormData) {
  const { pharmacy } = await requirePharmacy();
  const vnr = String(form.get("vnr") ?? "");
  const script = form.get("script");
  const fromPatients = form.get("from") === "patients";
  if (!/^\d{4,8}$/.test(vnr) || !isScript(script)) redirect("/app");
  if ((await plan(pharmacy.id)).credits < 1) redirect(needCreditsHref(fromPatients ? { from: "patients" } : { vnr }));
  const db = adminDb();
  const { data, error } = await db.from("pharmacy").select(PHARMACY_COLUMNS).eq("id", pharmacy.id).single();
  if (error) throw new Error(`pharmacy lookup failed: ${error.message}`);
  const { results, refused } = await sendHeadsUp(db, providers, data as Pharmacy, { vnr, script });
  // The shelf or the shortage list does not back this message (script-rule.ts): the page says why, nothing was sent.
  if (refused) redirect(fromPatients ? `/app/patients?refused=${refused}&vnr=${vnr}` : back(vnr, `refused=${refused}`));
  const n = (s: string) => results.filter((r) => r.status === s).length;
  const outOfCredits = results.some((r) => r.checks.some((c) => c.rule === "Credits" && !c.ok));
  const q = new URLSearchParams({ notified: String(n("placed")), blocked: String(n("blocked")), failed: String(n("failed")), duplicate: String(n("duplicate")) });
  if (outOfCredits) q.set("credits", "out");
  // Why real numbers were stopped (ARC-96): no paid credits yet, or a number outside the pharmacy's country.
  if (results.some((r) => stoppedBy(r.checks, "paid"))) q.set("paid", "needed");
  if (results.some((r) => stoppedBy(r.checks, "country"))) q.set("country", "other");
  // The page says plainly when nothing was sent: placed on a fictional number (demo), or a real number on a server
  // without the provider settings (failed, credit returned; ARC-99).
  const demo = results.filter((r) => r.demo).length;
  if (demo) q.set("demo", String(demo));
  const notSent = results.filter((r) => r.reason === "not_configured").length;
  if (notSent) q.set("unconfigured", String(notSent));
  revalidatePath("/app", "layout"); // the credit count in the top bar
  redirect(fromPatients ? `/app/patients?${q}&vnr=${vnr}` : back(vnr, q.toString()));
}

/**
 * "Remove": the patient no longer wants to hear from the pharmacy. Deletes the number now (lib/comms/optin-remove.ts).
 * Only an opt-in of the signed-in pharmacy can be removed; any other id lands on the page as not found.
 */
export async function removePatient(form: FormData) {
  const { pharmacy } = await requirePharmacy();
  const vnr = String(form.get("vnr") ?? "");
  const id = Number(form.get("optin"));
  if (!/^\d{4,8}$/.test(vnr)) redirect("/app");
  if (!Number.isSafeInteger(id) || id < 1) redirect(back(vnr, "patient=gone"));
  const result = await removeOptIn(adminDb(), pharmacy.id, id);
  revalidatePath("/app", "layout");
  redirect(back(vnr, result.removed ? "patient=removed" : "patient=gone"));
}
