import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ResolverPlanView } from "@/components/resolver-plan-view";
import { opener } from "@/lib/comms/scripts";
import { localizePlanPage } from "@/lib/ch-de";
import { DICTS, LOCALE } from "@/lib/i18n";
import { GTIN, loadPlan } from "@/lib/resolver-plan";
import { sql } from "@/lib/sql";
import { getLang, requirePharmacy } from "@/lib/session";
import { ChPatientsPanel } from "./patients-panel";

// The resolver's plan for one short Swiss pack (ARC-75), opened from a row of the Swiss stock-up list. It is the
// plan for the Swiss pharmacy that list shows (the demo pharmacy, labelled as demo, until a pharmacy has its own).
// The pharmacist reads it and records a decision. Approving sends and orders nothing. After an approval the
// panel below the decision lets the pharmacist tell the opted-in patients (ARC-110, demo numbers only).

export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].resolver.metaTitle };
}

export default async function PlanPage({ params, searchParams }: PageProps<"/app/stockup/[gtin]">) {
  const [{ user, pharmacy }, { gtin }, lang, query] = await Promise.all([requirePharmacy(), params, getLang(), searchParams]);
  if (!GTIN.test(gtin)) notFound();
  const page = await loadPlan(sql, { userId: user.id, pharmacyId: pharmacy.id }, gtin);
  // The patient message is the fixed script as a patient would read it (web/lib/comms/scripts.ts), not retyped.
  const patientMessage = page.state === "ok" && page.plan.patientScript
    ? opener(page.plan.patientScript, "whatsapp", page.pharmacy.name, lang === "de" ? "de" : "en")
    : "";
  // German: the plan's fixed English notes are rendered from their templates (lib/ch-de.ts, ARC-80); quotes stay.
  const shown = lang === "de" ? localizePlanPage(page) : page;
  const patients = shown.state === "ok"
    ? <ChPatientsPanel pharmacyId={pharmacy.id} gtin={gtin} precondition={shown.plan.patientScriptPrecondition} t={DICTS[lang].resolver.patients} lang={lang} locale={LOCALE[lang]} query={query} />
    : null;
  return <ResolverPlanView page={shown} gtin={gtin} patientMessage={patientMessage} patients={patients} t={DICTS[lang].resolver} locale={LOCALE[lang]} />;
}
