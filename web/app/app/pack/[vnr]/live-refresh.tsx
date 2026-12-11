"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders the page every few seconds while something is still on its way (a call, a webhook), at most `maxTimes` times. */
export function LiveRefresh({ active, everyMs = 4000, maxTimes = Infinity }: { active: boolean; everyMs?: number; maxTimes?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    let n = 0;
    const id = setInterval(() => { if (++n > maxTimes) clearInterval(id); else router.refresh(); }, everyMs);
    return () => clearInterval(id);
  }, [active, everyMs, maxTimes, router]);
  return null;
}
