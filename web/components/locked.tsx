import Link from "next/link";
import type { ReactNode } from "react";
import { IconArrowRight, IconLock } from "@tabler/icons-react";

// The paywall's one look (lib/access.ts): a lock, one plain line about what the plan adds, and the way to Plan & credits.
// A locked feature keeps its place on the page so the pharmacist sees what it would give; it never just vanishes.

/** A locked block: the line and a button to Plan & credits, optionally over a preview that is shown blurred. */
export function Locked({ text, cta, href = "/app/billing", title, preview, className = "" }: {
  text: string; cta: string; href?: string; title?: string; preview?: ReactNode; className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      {preview && <div aria-hidden="true" inert className="pointer-events-none select-none blur-[5px] saturate-50 opacity-60">{preview}</div>}
      <div className={preview ? "absolute inset-0 flex items-center justify-center p-4" : ""}>
        <div className={`flex max-w-[60ch] items-start gap-3 ${preview ? "panel bg-surface p-4 shadow-[0_12px_32px_-14px_rgba(3,6,20,.45),inset_0_0_0_1px_var(--line-2)]" : ""}`}>
          <span className="tile size-9 shrink-0 rounded-[10px]"><IconLock size={18} aria-hidden="true" /></span>
          <div className="min-w-0">
            {title && <p className="text-[15px] font-semibold">{title}</p>}
            <p className="text-sm text-ink-2">{text}</p>
            <Link href={href} className="btn btn-sm mt-2.5">{cta}<IconArrowRight size={15} aria-hidden="true" /></Link>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A locked cell in a table: a small lock and a word, linked to Plan & credits. */
export function LockedCell({ label, title, href = "/app/billing" }: { label: string; title: string; href?: string }) {
  return (
    <Link href={href} title={title} aria-label={title} className="link inline-flex min-h-9 items-center gap-1.5 text-[13px] font-medium">
      <IconLock size={14} aria-hidden="true" />{label}
    </Link>
  );
}
