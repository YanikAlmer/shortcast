"use client";

import { useFormStatus } from "react-dom";

export function ExplainButton({ label = "Explain", pendingLabel = "Writing, then checking every number…" }: { label?: string; pendingLabel?: string }) {
  const { pending } = useFormStatus();
  return (
    <button disabled={pending} aria-busy={pending} className="btn btn-ghost btn-sm btn-wrap">
      {pending ? pendingLabel : label}
    </button>
  );
}
