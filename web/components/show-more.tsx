"use client";

import { useRef, useState, type ReactNode } from "react";
import { IconChevronDown } from "@tabler/icons-react";

/**
 * A long list that shows its first rows and folds the rest (how many: keepRows in lib/show-more.ts). The rows past the
 * fold carry `data-fold` and are hidden by CSS (.fold in app/globals.css), so they are in the page already and
 * open at once, with no round trip. Closing it from far down brings its button back into view, so the reader is not
 * left in the empty space where the rows were.
 */
export function ShowMore({ more, words, children }: { more: number; words: { more: string; fewer: string }; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (more <= 0) return <>{children}</>;
  const toggle = () => {
    setOpen((o) => !o);
    if (open) requestAnimationFrame(() => { if ((button.current?.getBoundingClientRect().top ?? 0) < 64) button.current?.scrollIntoView({ block: "center" }); });
  };
  return (
    <div className="fold" data-open={open || undefined}>
      {children}
      <button ref={button} type="button" aria-expanded={open} onClick={toggle}
        className="flex min-h-11 w-full items-center justify-center gap-1.5 border-t border-line px-4 text-[14px] font-semibold text-ink-2 hover:bg-raise hover:text-ink">
        {open ? words.fewer : words.more.replace("{n}", String(more))}
        <IconChevronDown size={16} aria-hidden="true" className={`transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
      </button>
    </div>
  );
}
