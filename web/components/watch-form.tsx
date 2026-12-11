"use client";
import Link from "next/link";
import { useActionState } from "react";
import { IconPlus } from "@tabler/icons-react";
import { addToWatchlist } from "@/app/actions";
import type { Dict } from "@/lib/i18n";
import { watchResultText } from "@/lib/watch-result";

type Result = Awaited<ReturnType<typeof addToWatchlist>> | undefined;

// Add many medicines at once: a column of VNR numbers copied out of the pharmacy's stock system.
// Over the plan's limit it says how many did not fit and links to Plan & credits.
// first: the form on the empty Today page, which the first paste replaces; the result then shows on the dashboard.
export function WatchForm({ placeholder, label, title, primary = false, first = false, gate }: {
  placeholder: string; label: string; title: string; primary?: boolean; first?: boolean; gate: Dict["gate"] & { upgrade: string };
}) {
  const [state, action, pending] = useActionState<Result, FormData>(addToWatchlist, undefined);
  const parts = state && !("error" in state) ? watchResultText(gate, state) : "";
  return (
    <form action={action} className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
      {first && <input type="hidden" name="from" value="first" />}
      <label className="min-w-0">
        <span className="label">{title}</span>
        <textarea name="vnrs" rows={4} placeholder={placeholder} spellCheck={false} className="field tnum block font-mono text-sm" />
      </label>
      <button disabled={pending} aria-busy={pending} className={`btn ${primary ? "" : "btn-ghost"}`}>
        {pending ? <span className="size-3.5 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" aria-hidden="true" /> : <IconPlus size={17} aria-hidden="true" />}{label}
      </button>
      <p aria-live="polite" className="text-sm empty:hidden sm:col-span-2">
        {state && "error" in state && <span className="text-risk-critical">{gate.watchNone}</span>}
        {parts && <span className="text-ink-2">{parts}</span>}
        {state && !("error" in state) && state.over > 0 && !state.paid && <> <Link href="/app/billing" className="link font-semibold">{gate.upgrade}</Link></>}
      </p>
    </form>
  );
}
