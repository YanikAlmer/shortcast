"use server";

import { redirect } from "next/navigation";
import { isNotifyMode, latestChangeId, runAutoNotify } from "@/lib/comms/auto-notify";
import { markCalledBack } from "@/lib/comms/callbacks";
import { providers } from "@/lib/comms/providers";
import { requirePharmacy } from "@/lib/session";
import { adminDb } from "@/lib/supabase/admin";

/** Saves how patients are notified. Switching to an automatic mode starts from now: no backlog is sent. */
export async function saveNotifyMode(form: FormData) {
  const { pharmacy } = await requirePharmacy();
  const mode = form.get("mode");
  if (!isNotifyMode(mode)) redirect("/app/patients?error=mode");
  const db = adminDb();
  const { data: current } = await db.from("pharmacy").select("notify_mode").eq("id", pharmacy.id).single();
  const update: Record<string, unknown> = { notify_mode: mode };
  if (mode !== "manual" && current?.notify_mode === "manual") update.notify_cursor = await latestChangeId(db);
  const { error } = await db.from("pharmacy").update(update).eq("id", pharmacy.id);
  if (error) throw new Error(`saving the notification mode failed: ${error.message}`);
  redirect("/app/patients?saved=1");
}

/** Saves what the assistant may tell callers about the pharmacy itself. */
export async function savePharmacyInfo(form: FormData) {
  const { pharmacy } = await requirePharmacy();
  const text = (name: string, max: number) => String(form.get(name) ?? "").trim().slice(0, max) || null;
  const { error } = await adminDb()
    .from("pharmacy")
    .update({ opening_hours: text("opening_hours", 200), info: text("info", 3000) })
    .eq("id", pharmacy.id);
  if (error) throw new Error(`saving the pharmacy information failed: ${error.message}`);
  redirect("/app/patients?saved=info#assistant");
}

/** The pharmacist has called a patient back. Only a call back of the signed-in pharmacy can be closed. */
export async function markCallbackDone(form: FormData) {
  const { pharmacy } = await requirePharmacy();
  const done = await markCalledBack(adminDb(), pharmacy.id, String(form.get("ref") ?? ""));
  redirect(`/app/patients?called=${done ? "1" : "gone"}#callbacks`);
}

/** Runs the automatic check for this pharmacy right away (otherwise it runs after the nightly import). */
export async function runNotifyNow() {
  const { pharmacy } = await requirePharmacy();
  const [run] = await runAutoNotify(adminDb(), providers, { pharmacyId: pharmacy.id });
  // Outside 09:00 to 18:00 nothing is sent, also when the pharmacist presses the button: the page says so.
  if (run?.held) redirect("/app/patients?ran=held");
  const sent = run?.sent.reduce((n, s) => n + s.results.filter((r) => r.status === "placed").length, 0) ?? 0;
  redirect(`/app/patients?ran=${sent}`);
}
