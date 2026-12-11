import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PharmacyForm } from "@/components/auth-forms";
import { AuthFrame, firstSteps } from "@/components/site";
import { DICTS } from "@/lib/i18n";
import { HOME, safeNext } from "@/lib/next-path";
import { guessCountry } from "@/lib/country";
import { countryTableExists, currentUser, getLang } from "@/lib/session";
import { sql } from "@/lib/sql";

// Step two of three for a new pharmacy: its name. Step three, pasting the shelf, is the first thing /app shows.
export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].site.auth.pharmacy };
}

export default async function Onboarding({ searchParams }: PageProps<"/onboarding">) {
  // The page asked for before sign-up (?next=), opened once the pharmacy exists.
  const raw = (await searchParams).next;
  const next = safeNext(Array.isArray(raw) ? raw[0] : raw);
  const user = await currentUser();
  if (!user) redirect("/login");
  const [p] = await sql`select id from pharmacy where owner = ${user.id}`;
  if (p) redirect(next);
  const [lang, hasCountry] = await Promise.all([getLang(), countryTableExists()]);
  const t = DICTS[lang].site, a = t.auth, c = t.account;
  // The country question only once its table exists (migration 0030); the language is just a first guess.
  const country = hasCountry ? { legend: c.country, fi: c.countryFI, ch: c.countryCH, initial: guessCountry(lang) } : undefined;
  return (
    <AuthFrame stage="dawn" title={a.pharmacy} lead={a.pharmacyLead} headline={a.asideSignup} steps={firstSteps(a, 2)}>
      <PharmacyForm next={next === HOME ? undefined : next} labels={{ name: t.pharmacyName, city: a.cityOptional, namePh: a.namePh, cityPh: a.cityPh, submit: a.next }} country={country} />
    </AuthFrame>
  );
}
