import Link from "next/link";
import { useId, type ReactNode } from "react";
import { IconCheck, IconX } from "@tabler/icons-react";

export const fmtDate = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "unknown";

export const pct = (p: number | null | undefined) => (p == null ? "–" : `${Math.round(p * 100)}%`);

/** A frosted panel: the surface everything readable sits on. */
export function Card({ children, className = "", id }: { children: ReactNode; className?: string; id?: string }) {
  return <div id={id} className={`panel p-5 sm:p-6 ${className}`}>{children}</div>;
}

/** Small uppercase mono label, the way an instrument is labelled. Add `on-sky` when it sits on the open painting. */
export function Cap({ children, className = "", as: Tag = "span" }: { children: ReactNode; className?: string; as?: "span" | "p" | "div" | "dt" | "h3" }) {
  return <Tag className={`cap ${className}`}>{children}</Tag>;
}

/** A rule check: a tick or a cross with its name, so pass and fail never rely on colour. */
export function Badge({ pass, children, title, className = "" }: { pass: boolean; children: ReactNode; title?: string; className?: string }) {
  return (
    <span title={title} className={`chip ${pass ? "text-ok" : "text-risk-critical"} ${className}`}
      style={{ boxShadow: `inset 0 0 0 1px ${pass ? "var(--b-low)" : "var(--b-critical)"}` }}>
      {pass ? <IconCheck size={13} aria-hidden="true" /> : <IconX size={13} aria-hidden="true" />}
      <span className="sr-only">{pass ? "Passed: " : "Failed: "}</span>{children}
    </span>
  );
}

// The logo's three rain bars, filled by risk level: none for Low, one for Watch, two for High, three for Critical.
export function Bars({ level, color, size = 18 }: { level: string; color: string; size?: number }) {
  const filled = { Low: 0, Watch: 1, High: 2, Critical: 3 }[level] ?? 0;
  return (
    <svg width={(size * 22) / 18} height={size} viewBox="0 0 22 18" aria-hidden="true" className="shrink-0">
      {[6, 10, 14].map((h, i) => (
        <line key={h} x1={4 + i * 7} x2={4 + i * 7} y1={16} y2={16 - h} strokeWidth="3.4" strokeLinecap="round"
          stroke={i < filled ? color : "var(--line-2)"} />
      ))}
    </svg>
  );
}

export function Risk({ p, short }: { p: number | null; short?: boolean | null }) {
  if (short) return <span className="chip text-risk-critical" style={{ background: "var(--t-critical)" }}><Bars level="Critical" color="var(--c-critical)" size={14} />Short now</span>;
  if (p == null) return <span className="chip">No forecast</span>;
  // Bands are relative to the base rate (~2% of packs start a shortage in any 6-week window).
  const [level, color] = p >= 0.06 ? ["High", "var(--c-high)"] : p >= 0.035 ? ["Watch", "var(--c-watch)"] : ["Low", "var(--c-low)"];
  return <span className="chip" style={{ color }}><Bars level={level} color={color} size={14} />{pct(p)} in 6 wk</span>;
}

export function Button({ children, variant = "primary", size, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost"; size?: "sm" }) {
  return (
    <button {...rest} className={`btn ${variant === "ghost" ? "btn-ghost" : ""} ${size === "sm" ? "btn-sm" : ""} ${rest.className ?? ""}`}>
      {children}
    </button>
  );
}

// A small piece of sky with the two-tone capsule and three rising rain bars: a medicine forecast. Same drawing as app/icon.svg.
export function LogoMark({ size = 28 }: { size?: number }) {
  const id = useId(); // one gradient per mark: a hidden copy elsewhere on the page must not own the id
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#071245" /><stop offset=".5" stopColor="#1f4fd6" /><stop offset="1" stopColor="#e0601f" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <path d="M16 6.5h-5a5 5 0 0 0 0 10h5z" fill="#fff" />
      <path d="M16 6.5h5a5 5 0 0 1 0 10h-5z" fill="#0a1230" />
      <path d="M11 20.5v2M16 20.5v4M21 20.5v6" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="flex min-h-11 items-center gap-2.5 text-ink">
      <LogoMark />
      <span translate="no" className="display text-[26px] tracking-[0.02em]">Shortcast</span>
    </Link>
  );
}

export const FEATURE_LABELS: Record<string, string> = {
  eu_critical: "on the EU critical medicines list",
  mandatory_reserve: "under mandatory reserve stocking",
  parallel_import: "parallel import",
  group_size_available: "interchangeable products available",
  substance_mahs: "companies selling this substance",
  short_same_group: "interchangeable packs already short",
  short_same_substance: "packs of this substance already short",
  short_same_mah: "packs of this company already short",
  short_same_atc4: "packs in this therapeutic group short",
  new30_same_substance: "new shortages of this substance (30 d)",
  new30_same_mah: "new shortages from this company (30 d)",
  new30_same_atc4: "new shortages in this group (30 d)",
  sig90_substance: "external signals for this substance (90 d)",
  sig90_mah: "external signals about this company (90 d)",
  sig90_foreign_shortage: "shortages abroad for this substance (90 d)",
  injectable: "injectable",
  years_on_market: "years on market",
  mah_products: "products from this company",
  n_active: "active substances",
  biological: "biological",
  special_permit: "special permit",
};
