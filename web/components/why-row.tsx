"use client";

import { useState, type ReactNode } from "react";
import { IconChevronDown } from "@tabler/icons-react";

/** A table row whose reason opens in a full-width row under it, so the table stays a table until someone asks why. */
/** `fold` marks it as past the fold of a long list (components/fold.tsx). */
export function WhyRow({ cells, detail, cols, ask, about, fold }: { cells: ReactNode; detail: ReactNode; cols: number; ask: string; about: string; fold?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr className={open ? "bg-raise" : ""} data-fold={fold ? "" : undefined}>
        {cells}
        <td className="!py-2 text-right">
          <button type="button" aria-expanded={open} aria-label={`${ask} ${about}`} onClick={() => setOpen((o) => !o)} className="btn btn-ghost btn-sm">
            {ask}<IconChevronDown size={15} aria-hidden="true" className={`transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
          </button>
        </td>
      </tr>
      <tr hidden={!open} className="bg-raise !border-t-0" data-fold={fold ? "" : undefined}>
        <td colSpan={cols} className="!pt-0 !pb-5">{detail}</td>
      </tr>
    </>
  );
}
