"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** A sideways-scrolling box that opens with `start` (a share of its track, after the sticky name column `stick` px) in view. */
export function Scroller({ start, stick, label, children }: { start: number; stick: number; label: string; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const s = el.current;
    if (!s || s.scrollWidth <= s.clientWidth) return;
    s.scrollLeft = Math.max(0, start * (s.scrollWidth - stick) - 24);
  }, [start, stick]);
  return (
    <div ref={el} tabIndex={0} role="region" aria-label={label} className="overflow-x-auto overscroll-x-contain pb-2 [scrollbar-width:thin]">
      {children}
    </div>
  );
}
