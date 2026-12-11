"use client";

import { useId, useState } from "react";
import { deR5 } from "@/lib/ch-de";
import { fill } from "@/lib/i18n";
import { checkQuantity } from "@/lib/stockup";

// The pharmacist's own quantity, checked live against rule R5. Nothing is sent anywhere: the order is placed by the
// pharmacist in their own wholesaler system.
export function StockupQty({ uplift, onHand, monthlyUnits, initial, text, german = false }: {
  uplift: number | null; onHand: number | null; monthlyUnits: number | null; initial: number | null;
  /** The words, from lib/i18n.ts (`stockup.qty`, `qtyOk`, `qtyMax`). */
  text: { label: string; ok: string; max: string };
  /** R5's detail in German (lib/ch-de.ts deR5); otherwise as lib/rules.ts writes it. */
  german?: boolean;
}) {
  const id = useId();
  const [q, setQ] = useState(initial != null ? String(initial) : "");
  const n = Number(q);
  const res = q.trim() !== "" && Number.isFinite(n) && n >= 0 ? checkQuantity(n, { uplift, onHand, monthlyUnits }) : null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      <label htmlFor={id} className="text-ink-2">{text.label}</label>
      <input id={id} inputMode="numeric" value={q} onChange={(e) => setQ(e.target.value.replace(/[^0-9]/g, ""))}
        className="h-9 w-20 rounded-[8px] bg-surface px-2 tnum shadow-[inset_0_0_0_1px_var(--line-2)]" />
      {res && (
        <span className={res.rule.pass ? "text-ok" : "text-risk-high"} aria-live="polite">
          R5: {res.rule.pass ? text.ok : fill(text.max, { n: res.allowed })} ({german ? deR5(res.rule.detail) : res.rule.detail})
        </span>
      )}
    </div>
  );
}
