import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { planOf, type PlanSub } from "./access";
import { configuredTrialDays } from "./billing-options";
import { isCountry, type Country } from "./country";
import { cache } from "react";
import { LANG_COOKIE, pickLang, type Lang } from "./i18n";
import { sql } from "./sql";
import { supabaseServer } from "./supabase/server";

export type Pharmacy = { id: string; name: string; city: string | null; creem_customer_id: string | null };

// cache(): the app layout and the page both ask for the user, pharmacy and plan in one request; this answers
// them once per request instead of making the same Auth and database round trips twice.
export const currentUser = cache(async () => {
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser(); // verified with the Auth server, not just the cookie
  return data.user;
});

export const requirePharmacy = cache(async (): Promise<{ user: { id: string; email?: string }; pharmacy: Pharmacy }> => {
  const user = await currentUser();
  if (!user) redirect("/login");
  const [pharmacy] = await sql<Pharmacy[]>`select id, name, city, creem_customer_id from pharmacy where owner = ${user.id}`;
  if (!pharmacy) redirect("/onboarding");
  return { user, pharmacy };
});

// Migration 0030 waits for the team's approval, so the app must run without its table. Once it exists it stays, so a
// yes is kept for the process; a no is asked again, so the setting appears without a restart once the table is made.
let countryTable = false;
export async function countryTableExists(): Promise<boolean> {
  if (countryTable) return true;
  const [row] = await sql<{ t: string | null }[]>`select to_regclass('public.pharmacy_country')::text t`;
  countryTable = !!row?.t;
  return countryTable;
}

/** The pharmacy's country (lib/country.ts). ready: false while the table is missing, so the setting can stay hidden;
 *  country null means not chosen (no row): both countries' pages, time zone from the language. */
export const pharmacyCountry = cache(async (pharmacyId: string): Promise<{ ready: boolean; country: Country | null }> => {
  if (!(await countryTableExists())) return { ready: false, country: null };
  const [row] = await sql<{ country: string }[]>`select country from pharmacy_country where pharmacy_id = ${pharmacyId}`;
  return { ready: true, country: isCountry(row?.country) ? row.country : null };
});

// Paid means a subscription whose paid period has not ended (subscriptionPaid), not just a status: a missed closing
// event must not keep the plan open for good (ARC-105).
// Locations count from the newest grant of each subscription (planOf, ARC-119): the grant's ref is the subscription id.
export const plan = cache(async (pharmacyId: string) => {
  const [subs, [bal]] = await Promise.all([sql<PlanSub[]>`
    select s.id, s.status, s.units, s.current_period_end,
      (select g.delta from credit_ledger g
       where g.pharmacy_id = s.pharmacy_id and g.reason = 'subscription_grant' and g.ref = s.id
       order by g.created_at desc limit 1) paid_credits
    from subscription s
    where s.pharmacy_id = ${pharmacyId} and s.status in ('active','trialing','scheduled_cancel')
    order by s.updated_at desc`,
    sql<{ balance: number }[]>`select coalesce(sum(delta),0)::int balance from credit_ledger where pharmacy_id = ${pharmacyId}`]);
  return planOf(subs, bal?.balance ?? 0, new Date());
});

export async function availableTrialDays(pharmacyId: string) {
  const days = configuredTrialDays();
  if (!days) return undefined;
  const [previous] = await sql`select 1 from subscription where pharmacy_id = ${pharmacyId} limit 1`;
  return previous ? undefined : days;
}

/** The language chosen with the language switch (its cookie), else the browser's; English when neither is supported. */
export async function getLang(): Promise<Lang> {
  const [jar, head] = await Promise.all([cookies(), headers()]);
  return pickLang(jar.get(LANG_COOKIE)?.value, head.get("accept-language"));
}
