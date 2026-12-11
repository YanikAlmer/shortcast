"use server";

import { refresh, revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AFFILIATE_COOKIE, affiliateCode, checkoutUnits } from "@/lib/billing-options";
import { chargePlan, reportStockoutWithBonus } from "@/lib/credits";
import { canSeeSellOut, creditBackLink, needCreditsHref, watchRoom } from "@/lib/access";
import { claimSubscriptionCheckout, offerKey, recordSubscriptionCheckout, releaseSubscriptionCheckout, type Offer } from "@/lib/billing-state";
import { onboardingHref, safeNext } from "@/lib/next-path";
import { createCheckout, customerPortal, updateSubscriptionUnits } from "@/lib/creem";
import { ladderInputs } from "@/lib/data";
import { authErrorText } from "@/lib/auth-errors";
import { explainWithClaude } from "@/lib/explain-claude";
import { DICTS, isLang, LANG_COOKIE } from "@/lib/i18n";
import { packFacts, saveExplanation, storedExplanation } from "@/lib/explain-store";
import { buildLadder, step2ForNote, type Ladder } from "@/lib/rules";
import { planKey } from "@/lib/saved-plan";
import { isCountry } from "@/lib/country";
import { availableTrialDays, countryTableExists, currentUser, getLang, plan, requirePharmacy } from "@/lib/session";
import { logEvent, sql } from "@/lib/sql";
import { supabaseServer } from "@/lib/supabase/server";
import { watchResultHref } from "@/lib/watch-result";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
// The auth forms' messages in the browser's language, as the forms themselves (ARC-138).
const authWords = async () => DICTS[await getLang()].site.auth;

/** The language switch (components/lang-switch.tsx): keeps the choice in a cookie for a year. The page the form is on
 *  renders again in the new language; revalidating clears the browser's cached pages, which are in the old one. */
export async function setLanguage(f: FormData) {
  const lang = str(f, "lang");
  if (!isLang(lang)) return;
  (await cookies()).set(LANG_COOKIE, lang, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  revalidatePath("/", "layout");
}

export async function signIn(_: unknown, f: FormData) {
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithPassword({ email: str(f, "email"), password: str(f, "password") });
  if (error) return { error: authErrorText((await authWords()).err, error) };
  // The page a signed-out visitor first asked for (?next= from the proxy), checked so it cannot leave the app.
  redirect(safeNext(str(f, "next")));
}

export async function signUp(_: unknown, f: FormData) {
  const sb = await supabaseServer();
  // The confirmation link keeps the page asked for (checked by safeNext), as the direct path below does.
  const onboarding = onboardingHref(str(f, "next"));
  const { data, error } = await sb.auth.signUp({
    email: str(f, "email"), password: str(f, "password"),
    options: { emailRedirectTo: `${process.env.APP_URL}${onboarding}` },
  });
  if (error) return { error: authErrorText((await authWords()).err, error) };
  if (!data.session) return { info: (await authWords()).checkInbox };
  redirect(onboarding);
}

export async function signOut() {
  const sb = await supabaseServer();
  await sb.auth.signOut();
  redirect("/");
}

export async function createPharmacy(_: unknown, f: FormData) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const name = str(f, "name");
  if (name.length < 2) return { error: (await authWords()).nameMissing };
  await sql`insert into pharmacy (owner, name, city) values (${user.id}, ${name}, ${str(f, "city") || null})
            on conflict (owner) do nothing`;
  // The country picked at sign-up, once migration 0030 is in. A pharmacy that already had one keeps it.
  const country = str(f, "country");
  if (isCountry(country) && (await countryTableExists())) {
    await sql`insert into pharmacy_country (pharmacy_id, country) select id, ${country} from pharmacy where owner = ${user.id}
              on conflict (pharmacy_id) do nothing`;
  }
  redirect(safeNext(str(f, "next")));
}

/** The country setting on the account page (lib/country.ts): which pages the pharmacy sees and its time zone.
 *  Does nothing until migration 0030 has made the table. */
export async function setCountry(f: FormData) {
  const { pharmacy } = await requirePharmacy();
  const country = str(f, "country");
  if (!isCountry(country) || !(await countryTableExists())) return;
  await sql`insert into pharmacy_country (pharmacy_id, country) values (${pharmacy.id}, ${country})
            on conflict (pharmacy_id) do update set country = excluded.country, updated_at = now()`;
  revalidatePath("/app", "layout");
}

export async function addToWatchlist(_: unknown, f: FormData) {
  const { pharmacy } = await requirePharmacy();
  const p = await plan(pharmacy.id);
  // Accept one VNR or a pasted list (one per line, or separated by commas or spaces).
  const vnrs = [...new Set(str(f, "vnrs").split(/[\s,;]+/).map((v) => v.replace(/\D/g, "")).filter((v) => v.length >= 5))]
    .map((v) => v.padStart(6, "0"));
  if (!vnrs.length) return { error: "none" as const };
  const [known, mine] = await Promise.all([
    sql<{ vnr: string }[]>`select vnr from pack_index where vnr = any(${vnrs}) and human`,
    sql<{ vnr: string }[]>`select vnr from watchlist_item where pharmacy_id = ${pharmacy.id}`,
  ]);
  // Already watched packs take no new place; the rest fill what the plan allows (free: 10, plan: 500 per location).
  const have = new Set(mine.map((m) => m.vnr));
  const fresh = known.map((k) => k.vnr).filter((v) => !have.has(v));
  const room = watchRoom(p.watchLimit, mine.length, fresh.length);
  const toAdd = fresh.slice(0, room.add);
  if (toAdd.length) {
    await sql`insert into watchlist_item (pharmacy_id, vnr) select ${pharmacy.id}, unnest(${toAdd}::text[]) on conflict do nothing`;
  }
  revalidatePath("/app", "layout");
  const unknown = vnrs.length - known.length;
  // The first paste on the empty Today page replaces that page and its form: the result goes along in the address.
  if (toAdd.length && str(f, "from") === "first") redirect(watchResultHref({ added: toAdd.length, unknown, over: room.over }));
  return { added: toAdd.length, unknown, over: room.over, limit: p.watchLimit, paid: p.paid };
}

export async function removeFromWatchlist(f: FormData) {
  const { pharmacy } = await requirePharmacy();
  await sql`delete from watchlist_item where pharmacy_id = ${pharmacy.id} and vnr = ${str(f, "vnr")}`;
  revalidatePath("/app", "layout");
  refresh();
}

// The pharmacist's own stock count and usage for a watched pack: the inputs to the sell-out forecast.
export async function setStock(f: FormData) {
  const { pharmacy } = await requirePharmacy();
  const vnr = str(f, "vnr");
  const count = (k: string) => {
    const v = str(f, k);
    if (v === "") return null;
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 1_000_000 ? n : undefined;
  };
  const onHand = count("on_hand"), monthly = count("monthly_units");
  if (onHand === undefined || monthly === undefined) return;
  const rows = await sql`update watchlist_item set on_hand = ${onHand}, monthly_units = ${monthly}, stock_updated_at = now()
                         where pharmacy_id = ${pharmacy.id} and vnr = ${vnr} returning vnr`;
  if (rows.length) await logEvent("sensor", `Stock for ${vnr} set: ${onHand ?? "?"} on hand, ${monthly ?? "?"} a month`, { vnr }, pharmacy.id);
  revalidatePath(`/app/pack/${vnr}`);
  revalidatePath("/app", "layout");
  refresh();
}

/**
 * Demo stock for a pharmacy whose stock sync is not connected: fixed figures per pack for the watched medicines that
 * have none, so the order list can be tried. Marked in the event log (data.demo_stock), and the pages say so.
 */
export async function loadDemoStock() {
  const { pharmacy } = await requirePharmacy();
  const rows = await sql`update watchlist_item set on_hand = abs(hashtext(vnr)) % 30, monthly_units = 6 + abs(hashtext(vnr || 'm')) % 50, stock_updated_at = now()
                         where pharmacy_id = ${pharmacy.id} and on_hand is null returning vnr`;
  await logEvent("sensor", `Demo stock loaded for ${rows.length} watched medicines (stand-in for the pharmacy system sync)`, { demo_stock: true }, pharmacy.id);
  revalidatePath("/app", "layout");
  redirect("/app/order");
}

// ARC-34: Claude explains one sell-out recommendation. It writes placeholders only; code fills in and checks
// every number (lib/explain.ts). Runs only on the pharmacist's click; no pharmacy name or id is sent.
export async function explainPack(f: FormData) {
  const { pharmacy } = await requirePharmacy();
  const vnr = str(f, "vnr");
  const back = ["order", "forecasts"].includes(str(f, "back")) ? "/app/order" : `/app/pack/${vnr}`;
  // The explanation belongs to the sell-out forecast, which is the plan's (lib/access.ts). Without it nothing is sent to Claude.
  if (!canSeeSellOut(await plan(pharmacy.id))) redirect("/app/billing");
  const p = await packFacts(pharmacy, vnr);
  if (!p) return;
  if ((await storedExplanation(pharmacy.id, vnr, p.key))?.path === "claude") { revalidatePath(back); return; }
  const started = Date.now();
  const e = await explainWithClaude(p.facts);
  const kept = await saveExplanation(pharmacy.id, vnr, p.key, p.facts, e.path === "claude"
    ? { path: "claude", sentences: e.sentences, reason: null, model: e.model }
    : { path: "fallback", sentences: null, reason: e.reason, model: null });
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  await logEvent("claude", e.path === "claude"
    ? `Explained ${vnr}: ${e.sentences.length} sentences, every number filled in by code (${secs} s${e.attempts > 1 ? ", rewritten once after the check" : ""})${kept ? "" : ", not stored"}`
    : `Explanation for ${vnr} fell back to the template: ${e.reason}`, { vnr, path: e.path }, pharmacy.id);
  revalidatePath(back);
  if (back === "/app/order") revalidatePath(`/app/pack/${vnr}`);
}

export async function reportStockout(f: FormData) {
  const { pharmacy } = await requirePharmacy();
  const vnr = str(f, "vnr");
  // Pharmacies as sensors: any known pack is recorded; +1 credit only for a watched pack, once per pack
  // per week, capped per week (ARC-14).
  const week = Math.floor(Date.now() / (7 * 24 * 3600 * 1000));
  const r = await reportStockoutWithBonus(pharmacy.id, vnr, str(f, "note").slice(0, 500) || null, week);
  if (!r) return; // not a VNR in Fimea's register: nothing recorded
  await logEvent("sensor", `Stock-out reported for ${vnr}${r.bonus ? " (+1 credit)" : ""}`, { vnr }, pharmacy.id);
  revalidatePath(`/app/pack/${vnr}`);
  refresh();
}

function prescriberNote(l: Ladder, pharmacyName: string): string {
  const t = l.target;
  const lines = [
    `Re: ${t.name} ${t.strength ?? ""} ${t.form ?? ""} (VNR ${t.vnr})`,
    t.shortage ? `Fimea lists this pack as unavailable${t.shortage.start ? ` from ${t.shortage.start}` : ""}${t.shortage.end ? ` to ${t.shortage.end} (announced)` : ", with no return date announced"}.` : "This pack is currently available.",
  ];
  const s1 = l.steps[0].candidates.filter((c) => c.rules.every((r) => r.pass));
  if (s1.length) lines.push(`Interchangeable products available (Fimea substitution group ${t.substitutionGroup}): ${s1.map((c) => `${c.pack.name} ${c.pack.strength ?? ""}`).join(", ")}.`);
  // Step 2 in the ladder's order, closest to the prescription first. A pack that only the dosing rule holds back
  // (another release type, ratio, concentration or strength) is not a swap: it is listed as the prescriber's to decide (ARC-116).
  const s2 = step2ForNote(l);
  const named = (cs: typeof s2.allowed) => cs.map((c) => `${c.pack.name} ${c.pack.strength ?? ""} ${c.pack.form ?? ""}`).join("; ");
  if (s2.allowed.length) lines.push(`Same active substance in another strength or form is available: ${named(s2.allowed)}.`);
  if (s2.prescriber.length) lines.push(`Also available with the same active substance, but with another release type, ratio, concentration or strength. A switch to one of these needs your decision on the dose: ${named(s2.prescriber)}.`);
  const g = l.steps[3].guidance ?? [];
  if (g.length) {
    lines.push("Official guidance (quoted, for the prescriber's decision):");
    g.slice(0, 4).forEach((x) => lines.push(`- ${x.country}: "${x.quote}" (${x.sourceUrl})`));
  }
  lines.push(`Please advise if a different medicine is needed. ${pharmacyName}`);
  return lines.join("\n");
}

// One credit per plan, charged once per pack per day. "No answer, no charge": if no step 1-3 option exists,
// the credit is refunded in the same transaction as the debit and the plan (ARC-16, lib/credits.ts chargePlan).
export async function createPlan(f: FormData) {
  const { pharmacy } = await requirePharmacy();
  const vnr = str(f, "vnr");
  const day = new Date().toISOString().slice(0, 10);
  const idem = planKey(pharmacy.id, vnr, day);
  const [existing] = await sql<{ id: string }[]>`select id from action_plan where idem_key = ${idem}`;
  if (existing) {
    await logEvent("creem", `Plan for ${vnr} replayed: no second credit taken (idempotency key ${idem.slice(0, 18)}…)`, null, pharmacy.id);
    redirect(`/app/pack/${vnr}?plan=${existing.id}`);
  }
  // Look the pack up and build the ladder before any charge: an unknown VNR or a failed build costs nothing.
  const [row] = await sql`select * from pack_index where vnr = ${vnr}`;
  if (!row) redirect("/app");
  // The ladder is Finnish substitution law for human medicines; a veterinary pack gets no plan and no charge (ARC-124).
  if (!row.human) redirect(`/app/pack/${vnr}`);
  const { toPack } = await import("@/lib/data");
  const inputs = await ladderInputs(row as never);
  const ladder = buildLadder({ target: toPack(row as never), ...inputs, today: day });
  const note = prescriberNote(ladder, pharmacy.name);
  const answered = ladder.firstUsableStep !== null;

  const charge = await chargePlan({ pharmacyId: pharmacy.id, idemKey: idem, vnr, ladder, note, answered });
  if (charge.outcome === "insufficient") redirect(`/app/billing?need=credits&vnr=${vnr}`);
  if (charge.outcome === "replayed") redirect(`/app/pack/${vnr}?plan=${charge.planId}`);

  const rulesRun = ladder.steps.reduce((n, s) => n + s.candidates.reduce((m, c) => m + c.rules.length, 0), 0);
  await logEvent("rules", `Ladder for ${row.name} ${row.strength ?? ""}: ${rulesRun} rule checks, first usable step ${ladder.firstUsableStep ?? "none"}`, { vnr }, pharmacy.id);
  if (charge.outcome === "charged") await logEvent("creem", `1 credit used for plan ${charge.planId.slice(0, 8)}`, null, pharmacy.id);
  else await logEvent("creem", "No usable alternative found: credit refunded (no answer, no charge)", null, pharmacy.id);
  revalidatePath("/app", "layout"); // the credit count in the top bar
  redirect(`/app/pack/${vnr}?plan=${charge.planId}`);
}

export async function approvePlan(f: FormData) {
  const { pharmacy } = await requirePharmacy();
  const id = str(f, "plan");
  const rows = await sql`update action_plan set status = 'approved', approved_at = now()
                         where id = ${id} and pharmacy_id = ${pharmacy.id} and status = 'draft' returning vnr`;
  if (rows.length) await logEvent("rules", `R7 approval gate: pharmacist approved plan ${id.slice(0, 8)}`, null, pharmacy.id);
  revalidatePath(`/app/pack/${rows[0]?.vnr ?? ""}`);
  refresh();
}

export async function billingPortal() {
  const { pharmacy } = await requirePharmacy();
  if (!pharmacy.creem_customer_id) redirect("/app/billing");
  let url: string;
  try {
    url = await customerPortal(pharmacy.creem_customer_id);
  } catch (e) {
    // A refused customer id, a missing key or a slow CREEM: say so on Plan & credits instead of a server error page.
    console.error("CREEM portal did not open:", e instanceof Error ? e.message : e);
    redirect("/app/billing?error=portal");
  }
  redirect(url);
}

export async function checkout(f: FormData) {
  const { user, pharmacy } = await requirePharmacy();
  const kind = str(f, "kind");
  const isCredits = kind === "credits";
  const productId = isCredits ? process.env.CREEM_PRODUCT_CREDITS : process.env.CREEM_PRODUCT_PHARMACY;
  const units = checkoutUnits(str(f, "units") || "1");
  if (!productId || units === null || (!isCredits && kind !== "subscription")) redirect("/app/billing?error=checkout");
  if (!isCredits && (await plan(pharmacy.id)).paid) redirect("/app/billing");
  const discountCode = str(f, "discount");
  if (discountCode.length > 100) redirect("/app/billing?error=checkout");
  const jar = await cookies();
  const referral = affiliateCode(jar.get(AFFILIATE_COOKIE)?.value);
  const trialDays = !isCredits && str(f, "offer") === "trial" ? await availableTrialDays(pharmacy.id) : undefined;
  if (str(f, "offer") === "trial" && !trialDays) redirect("/app/billing?error=trial");
  // What was bought and when, so the billing page waits for that grant and not for any recent row (ARC-119).
  const offer: Offer = isCredits ? "credits" : trialDays ? "trial" : "subscription";
  // Bought because a check or a patient contact ran out of credits: CREEM sends the pharmacist back with the way back.
  const back = creditBackLink({ vnr: str(f, "back_vnr"), from: str(f, "back_from") });
  const returnQuery = [
    new URLSearchParams({ offer, since: String(Date.now()) }).toString(),
    back ? needCreditsHref(back.to === "patients" ? { from: "patients" } : { vnr: str(f, "back_vnr") }).split("?")[1] : "",
  ].filter(Boolean).join("&");
  // One open subscription checkout per pharmacy: until its webhook arrives, plan().paid is still false (ARC-119).
  const claim = isCredits ? null : await claimSubscriptionCheckout(sql, pharmacy.id,
    offerKey({ units, trial: !!trialDays, discount: discountCode, referral }));
  if (claim?.kind === "reuse") redirect(claim.url);
  if (claim?.kind === "busy") redirect(`/app/billing?error=pending&until=${claim.until.getTime()}`);
  let c: Awaited<ReturnType<typeof createCheckout>>;
  try {
    c = await createCheckout({
      productId, pharmacyId: pharmacy.id, email: user.email, units, requestId: crypto.randomUUID(),
      affiliateCode: referral, discountCode: discountCode || undefined, trialDays, returnQuery,
    });
  } catch (e) {
    // CREEM's own words go to the server log: a refused return address (APP_URL) looks the same to the buyer as a bad code.
    console.error("CREEM checkout did not open:", e instanceof Error ? e.message : e);
    if (claim?.kind === "new") await releaseSubscriptionCheckout(sql, pharmacy.id, claim.token);
    redirect("/app/billing?error=checkout");
  }
  if (claim?.kind === "new") await recordSubscriptionCheckout(sql, pharmacy.id, claim.token, c.checkout_url);
  await logEvent("creem", `Checkout created for ${kind === "credits" ? "credit pack" : `${units} location(s)`}`, { checkout: c.id }, pharmacy.id);
  redirect(c.checkout_url);
}

export async function clearReferral() {
  await requirePharmacy();
  (await cookies()).delete(AFFILIATE_COOKIE);
  redirect("/app/billing");
}

export async function setAutoRefill(f: FormData) {
  const { pharmacy } = await requirePharmacy();
  const enabled = str(f, "enabled") === "yes";
  if (enabled) {
    if (process.env.CREEM_AUTO_REFILL !== "1" || !pharmacy.creem_customer_id) redirect("/app/billing?error=refill");
    const [purchase] = await sql`
      select 1 from credit_ledger where pharmacy_id = ${pharmacy.id} and reason = 'credit_pack' limit 1`;
    if (!purchase) redirect("/app/billing?error=refill");
  }
  await sql`
    insert into billing_auto_refill (pharmacy_id, enabled) values (${pharmacy.id}, ${enabled})
    on conflict (pharmacy_id) do update set enabled = excluded.enabled`;
  redirect("/app/billing");
}

export async function changeLocations(f: FormData) {
  const { pharmacy } = await requirePharmacy();
  const { subscription } = await plan(pharmacy.id);
  const units = checkoutUnits(str(f, "units"));
  const productId = process.env.CREEM_PRODUCT_PHARMACY;
  if (!productId || units === null || !subscription || subscription.status !== "active") {
    redirect("/app/billing?error=locations");
  }
  try {
    await updateSubscriptionUnits(subscription.id, productId, units);
  } catch {
    redirect("/app/billing?error=locations");
  }
  redirect("/app/billing?locations=updated");
}
