import Link from "next/link";
import { IconBasket, IconCoins, IconCreditCard, IconLogout, IconScale, IconSearch, IconUser } from "@tabler/icons-react";
import { signOut } from "@/app/actions";
import { AppNav, type NavItem } from "@/components/app-nav";
import { Assistant } from "@/components/assistant";
import { Finder } from "@/components/shell/finder";
import { Menu } from "@/components/shell/menu";
import { gatedShelf, illnessFor, proposalsFor, toItems } from "@/components/shelf/items";
import { needsOf } from "@/components/shelf/needs";
import { ThemeToggle } from "@/components/theme";
import { LogoMark } from "@/components/ui";
import { homeOf, placesFor, sees, type Country } from "@/lib/country";
import { DICTS, fill } from "@/lib/i18n";
import { getLang, pharmacyCountry, plan, requirePharmacy } from "@/lib/session";

// The workspace shell. One bar across the top: where you are, the finder (the counter job, reachable from every
// page with "/"), what is left to spend, and the pharmacy's own menu. On a phone the places move to tabs at the bottom.
// The backdrop is still and the surfaces are solid: this is where medicines are read off a screen under bright light.
export default async function AppLayout({ children }: LayoutProps<"/app">) {
  const { pharmacy } = await requirePharmacy();
  // The Finnish shelf work waits only for the country (a Swiss pharmacy skips it); plan and language run beside it.
  const finnish = pharmacyCountry(pharmacy.id).then(({ country }) => sees(country, "FI")
    ? Promise.all([gatedShelf(pharmacy.id), illnessFor(pharmacy.city), proposalsFor(pharmacy.id, pharmacy.name)]) : null);
  const [p, lang, { country }, fi] = await Promise.all([plan(pharmacy.id), getLang(), pharmacyCountry(pharmacy.id), finnish]);
  const d = DICTS[lang], n = d.w.nav, own = country === "CH";
  // The same count the Today page opens with: medicines that need a decision, plus patient calls not yet approved.
  const needs = fi ? needsOf(toItems(fi[0], fi[1].ratios, p)).length + fi[2].filter((c) => !c.sentToday).length : 0;
  const planText = p.paid ? fill(d.nav.paid, { n: p.units }) : d.nav.free;
  // Each place belongs to a market; a pharmacy with a country sees only its own (placesFor). A Swiss pharmacy's own
  // places need no "CH" in their names.
  const items = placesFor<NavItem & { market: Country }>(country, [
    { market: "FI", href: "/app", label: n.today, segment: null, icon: "today", badge: needs ? String(needs) : undefined },
    { market: "FI", href: "/app/shelf", label: n.shelf, segment: "shelf", icon: "shelf" },
    { market: "FI", href: "/app/order", label: n.order, segment: "order", icon: "order" },
    { market: "FI", href: "/app/insights", label: n.forecast, segment: "insights", icon: "forecast" },
    { market: "FI", href: "/app/patients", label: n.patients, segment: "patients", icon: "patients" },
    { market: "CH", href: "/app/stockup", label: own ? d.stockup.navOwn : d.stockup.nav, segment: "stockup", icon: "stockup", menuOnPhone: true }, // Swiss list (E6); Finnish and Swedish use the English text
    { market: "CH", href: "/app/rules", label: own ? d.rules.navOwn : d.rules.nav, segment: "rules", icon: "find", menuOnPhone: true }, // Swiss rules question box (ARC-68)
  ]);
  const row = "flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-2 text-left text-ink-2 hover:bg-raise-2 hover:text-ink";

  return (
    <div lang={lang} className="app relative flex min-h-screen flex-col">
      <a href="#main" className="btn btn-sm sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50">{d.ui.skip}</a>

      <header className="sticky top-0 z-30 border-b border-line bg-surface">
        <div className="mx-auto flex h-14 w-full max-w-[1400px] items-center gap-2 px-3 sm:gap-3 sm:px-6">
          <Link href={homeOf(country)} aria-label="Shortcast" className="flex min-h-11 min-w-11 shrink-0 items-center gap-2 pr-1">
            <LogoMark size={28} /><span translate="no" className="display hidden text-[22px] tracking-[0.02em] sm:block">Shortcast</span>
          </Link>
          {/* The words keep one line: the nav does not shrink, and between 1024 and 1279 px the finder is an icon. */}
          <div className="hidden h-full shrink-0 lg:block"><AppNav items={items} variant="top" label={d.ui.primaryNav} /></div>
          {/* The finder searches Finnish packs only; without it the credits pill takes the push to the right edge. */}
          {sees(country, "FI") && <>
            <div className="ml-auto hidden w-full max-w-[400px] min-w-0 md:block lg:hidden xl:block"><Finder t={d.w.find} /></div>
            <Link href="/app/find" aria-label={d.w.find.label} className="icon-btn ml-auto md:hidden lg:inline-flex xl:hidden"><IconSearch size={20} aria-hidden="true" /></Link>
          </>}
          <Link href="/app/billing" aria-label={`${fill(d.nav.credits, { n: p.credits })}. ${n.plan}`}
            className={`${sees(country, "FI") ? "" : "ml-auto "}flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold shadow-[inset_0_0_0_1px_var(--line-2)] hover:bg-raise`}>
            <IconCoins size={17} aria-hidden="true" className="text-ice" />
            <span className="tnum whitespace-nowrap">{p.credits}</span>
          </Link>
          <Menu className="group relative shrink-0">
            <summary aria-label={n.menu}
              className="flex size-11 items-center justify-center rounded-full bg-raise-2 text-sm font-bold uppercase shadow-[inset_0_0_0_1px_var(--line-2)] hover:bg-paper hover:text-paper-ink">
              {pharmacy.name.trim().charAt(0) || "S"}
            </summary>
            <div className="panel absolute top-[52px] right-0 z-40 w-64 bg-surface p-3 text-sm shadow-[0_12px_32px_-12px_rgba(3,6,20,.5),inset_0_0_0_1px_var(--line)]">
              <p className="font-semibold">{pharmacy.name}</p>
              <p className="text-[13px] text-ink-2">{[pharmacy.city, planText].filter(Boolean).join(" · ")}</p>
              <div className="rule mt-3 pt-2">
                {items.filter((it) => it.menuOnPhone).map((it) => (
                  <Link key={it.href} href={it.href} className={`${row} lg:hidden`}>{it.icon === "stockup" ? <IconBasket size={17} aria-hidden="true" /> : <IconScale size={17} aria-hidden="true" />}{it.label}</Link>
                ))}
                <Link href="/app/billing" className={row}><IconCreditCard size={17} aria-hidden="true" />{n.plan}</Link>
                <Link href="/app/account" className={row}><IconUser size={17} aria-hidden="true" />{n.account}</Link>
                <ThemeToggle labels={{ light: n.light, dark: n.dark }} className={row} />
                <form action={signOut}><button className={row}><IconLogout size={17} aria-hidden="true" />{n.signOut}</button></form>
              </div>
            </div>
          </Menu>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-[1400px] min-w-0 flex-1 px-4 pt-5 pb-28 sm:px-6 lg:pt-7 lg:pb-14">{children}</main>

      <div className="fixed right-0 bottom-0 left-0 z-20 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
        <AppNav items={items} variant="tabs" label={d.ui.primaryNav} />
      </div>

      {/* The assistant reads Finnish tables (lib/assistant), so it is offered where the Finnish pages are. */}
      {fi && <Assistant t={d.assistant} />}
    </div>
  );
}
