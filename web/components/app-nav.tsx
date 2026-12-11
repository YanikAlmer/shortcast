"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import { IconBasket, IconChartLine, IconSearch, IconStack2, IconSunrise, IconTruckDelivery, IconUsers } from "@tabler/icons-react";

// The workspace's places, named for the pharmacist's jobs: the morning list, the shelf, what to order, the forecast,
// patients.
// On a wide screen they are words in the top bar; on a phone they are tabs under the thumb (Find is the header's icon).
// prefetch: each place loads in the background when the app opens (production only), so switching is instant.

const ICON = { today: IconSunrise, shelf: IconStack2, find: IconSearch, order: IconTruckDelivery, forecast: IconChartLine, patients: IconUsers, stockup: IconBasket };
// menuOnPhone: the item is a word in the top bar but no tab; the layout's menu carries it on a phone (ARC-138: eight
// tabs at 390 px cut every label).
export type NavItem = { href: string; label: string; segment: string | null; icon: keyof typeof ICON; badge?: string; menuOnPhone?: boolean };

export function AppNav({ items, variant, label }: { items: NavItem[]; variant: "top" | "tabs"; label: string }) {
  const seg = useSelectedLayoutSegment();
  // A medicine page is reached from everywhere, so no place is marked on it. Old addresses map onto the new places.
  const current = seg === "forecasts" ? "order" : seg === "settings" ? "patients" : seg;
  const shown = variant === "top" ? items : items.filter((it) => !it.menuOnPhone);

  if (variant === "top") {
    return (
      <nav aria-label={label} className="flex h-full items-stretch gap-1">
        {shown.map((it) => {
          const on = it.segment === current;
          return (
            <Link key={it.href} href={it.href} prefetch aria-current={on ? "page" : undefined}
              className={`relative flex items-center gap-2 rounded-[10px] px-2.5 text-sm font-medium whitespace-nowrap transition-colors duration-150 ${on ? "text-ink" : "text-ink-2 hover:bg-raise hover:text-ink"}`}>
              {it.label}
              {it.badge && <span className="tnum rounded-full bg-risk-high px-1.5 py-0.5 text-[11px] leading-none font-bold text-paper-ink">{it.badge}</span>}
              {on && <span aria-hidden="true" className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-ink" />}
            </Link>
          );
        })}
      </nav>
    );
  }
  return (
    <nav aria-label={label} className="grid" style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
      {shown.map((it) => {
        const on = it.segment === current;
        const Icon = ICON[it.icon];
        return (
          <Link key={it.href} href={it.href} prefetch aria-current={on ? "page" : undefined}
            className={`relative flex min-h-[58px] flex-col items-center justify-center gap-1 pt-1 text-[11px] leading-none font-medium ${on ? "text-ink" : "text-ink-2"}`}>
            <span className={`flex h-7 w-11 items-center justify-center rounded-[10px] ${on ? "bg-paper text-paper-ink" : ""}`}>
              <Icon size={20} stroke={on ? 2 : 1.7} aria-hidden="true" />
            </span>
            <span className="max-w-full truncate px-0.5">{it.label}</span>
            {it.badge && <span className="tnum absolute top-1 right-[calc(50%-24px)] rounded-full bg-risk-high px-1.5 py-0.5 text-[10px] leading-none font-bold text-paper-ink">{it.badge}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
