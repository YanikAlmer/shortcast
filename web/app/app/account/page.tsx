import type { Metadata } from "next";
import Link from "next/link";
import { IconArrowRight, IconCoins, IconExternalLink, IconLanguage, IconLogout, IconMapPin, IconPalette } from "@tabler/icons-react";
import { billingPortal, signOut } from "@/app/actions";
import { CountrySwitch } from "@/components/country-switch";
import { LangSwitch } from "@/components/lang-switch";
import { ThemeToggle } from "@/components/theme";
import { Button } from "@/components/ui";
import { planLine } from "@/lib/billing-state";
import { DICTS, fill, LOCALE } from "@/lib/i18n";
import { getLang, pharmacyCountry, plan, requirePharmacy } from "@/lib/session";

// Account: whose workspace this is, what it is paying for, and how it looks on this device.
// Money is one step away (Plan and credits); cards and invoices are in CREEM's own portal.
export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].w.nav.account };
}

export default async function Account() {
  const { user, pharmacy } = await requirePharmacy();
  const [p, lang, country] = await Promise.all([plan(pharmacy.id), getLang(), pharmacyCountry(pharmacy.id)]);
  const d = DICTS[lang], w = d.w.plan, a = d.site.account, n = d.w.nav;
  const line = planLine(p, w, d.nav.free, LOCALE[lang]); // the same words as on Plan and credits
  const row = "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line py-3.5 first:border-t-0 first:pt-0 last:pb-0";

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-5">
      <header className="flex items-center gap-4">
        <span aria-hidden="true" className="figure flex size-16 shrink-0 items-center justify-center rounded-[18px] bg-paper text-[36px] text-paper-ink uppercase">
          {pharmacy.name.trim().charAt(0) || "S"}
        </span>
        <div className="min-w-0">
          <h1 className="display text-[34px] break-words sm:text-[44px]">{pharmacy.name}</h1>
          <p className="mt-1.5 text-sm break-words text-ink-2">{[pharmacy.city, fill(a.signedIn, { email: user.email ?? "–" })].filter(Boolean).join(" · ")}</p>
        </div>
      </header>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <div className="flex flex-col gap-5">
        <section aria-labelledby="plan-h" className="panel p-4 sm:p-5">
          <h2 id="plan-h" className="display">{a.planTitle}</h2>
          <p className="mt-1 text-[15px] text-ink-2">{line}</p>
          <p className="mt-4 flex items-baseline gap-2.5">
            <IconCoins size={22} aria-hidden="true" className="self-center text-ice" />
            <span className="figure text-[52px]">{p.credits}</span><span className="text-sm text-ink-2">{a.creditsLeft}</span>
          </p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <Link href="/app/billing" className="btn">{a.goPlan}<IconArrowRight size={18} aria-hidden="true" /></Link>
            {pharmacy.creem_customer_id && <form action={billingPortal}><Button variant="ghost">{w.manage}<IconExternalLink size={16} aria-hidden="true" /></Button></form>}
          </div>
        </section>

        {/* The country belongs to the pharmacy, not to this device, so it sits under the plan. Hidden until migration 0030. */}
        {country.ready && (
          <section aria-labelledby="country-h" className="panel p-4 sm:p-5">
            <h2 id="country-h" className="display mb-3">{a.country}</h2>
            <div className={row}>
              <div className="flex min-w-0 flex-1 basis-[200px] items-start gap-3">
                <span className="tile size-9 rounded-[10px]"><IconMapPin size={18} aria-hidden="true" /></span>
                <p>
                  <span className="block text-[15px] font-semibold">{a.country}{country.country && `: ${country.country === "CH" ? a.countryCH : a.countryFI}`}</span>
                  <span className="block text-[13px] text-ink-2">{country.country ? a.countryNote : a.countryUnset}</span>
                </p>
              </div>
              <CountrySwitch current={country.country} labels={{ FI: a.countryFI, CH: a.countryCH }} />
            </div>
          </section>
        )}
        </div>

        <section aria-labelledby="device-h" className="panel p-4 sm:p-5">
          <h2 id="device-h" className="display mb-3">{a.deviceTitle}</h2>
          <div>
          <div className={row}>
            <div className="flex min-w-0 flex-1 basis-[200px] items-start gap-3">
              <span className="tile size-9 rounded-[10px]"><IconPalette size={18} aria-hidden="true" /></span>
              <p><span className="block text-[15px] font-semibold">{a.theme}</span><span className="block text-[13px] text-ink-2">{a.themeNote}</span></p>
            </div>
            <ThemeToggle labels={{ light: n.light, dark: n.dark }} className="btn btn-ghost btn-sm" />
          </div>
          <div className={row}>
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span className="tile size-9 rounded-[10px]"><IconLanguage size={18} aria-hidden="true" /></span>
              <p><span className="block text-[15px] font-semibold">{a.language}: {a.langName}</span><span className="block text-[13px] text-ink-2">{a.languageNote}</span></p>
            </div>
            <LangSwitch className="btn btn-ghost btn-sm" />
          </div>
          </div>
        </section>
      </div>

      <form action={signOut}><Button variant="ghost"><IconLogout size={18} aria-hidden="true" />{n.signOut}</Button></form>
    </div>
  );
}
