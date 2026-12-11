import type { Metadata } from "next";
import Link from "next/link";
import { IconChevronDown, IconPlus } from "@tabler/icons-react";
import { gatedShelf, illnessFor, toItems } from "@/components/shelf/items";
import { ShelfTable } from "@/components/shelf/shelf-table";
import { WatchForm } from "@/components/watch-form";
import { DICTS, fill, LOCALE } from "@/lib/i18n";
import { getLang, plan, requirePharmacy } from "@/lib/session";

// The shelf: every medicine the pharmacy watches, as one table that sorts and filters. Adding medicines opens here
// (/app/shelf?add=1 opens the box straight away).
export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].w.nav.shelf };
}

export default async function Shelf({ searchParams }: PageProps<"/app/shelf">) {
  const { pharmacy } = await requirePharmacy();
  const sp = await searchParams;
  const [rows, p, ill, lang] = await Promise.all([gatedShelf(pharmacy.id), plan(pharmacy.id), illnessFor(pharmacy.city), getLang()]);
  const d = DICTS[lang], t = d.w.shelf;
  const adding = sp.add != null || rows.length === 0;
  const full = rows.length >= p.watchLimit;
  const over = rows.filter((r) => r.locked).length;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="display text-[34px] sm:text-[44px]">{t.title}</h1>
          <p className="mt-2 max-w-[62ch] text-[15px] text-ink-2">{t.lead}</p>
        </div>
        <p className="tnum text-sm text-ink-2">
          {fill(d.w.today.shelf, { n: rows.length, m: p.watchLimit })}
          {full && !p.paid && <> · <Link href="/app/billing" className="link">{d.ui.upgrade}</Link></>}
        </p>
      </header>

      <details open={adding} className="panel group">
        <summary className="flex min-h-[52px] items-center gap-2.5 px-4 text-[15px] font-semibold sm:px-5">
          <span className="tile size-8 rounded-[10px] bg-paper text-paper-ink"><IconPlus size={17} aria-hidden="true" /></span>
          {d.w.today.add}
          <IconChevronDown size={17} aria-hidden="true" className="ml-auto text-ink-2 transition-transform duration-150 group-open:rotate-180" />
        </summary>
        <div className="border-t border-line p-4 sm:p-5">
          <p className="mb-3 max-w-[70ch] text-sm text-ink-2">
            {t.addLead} <Link href="/app/find" className="link font-medium">{d.w.today.addOneGo}</Link>
          </p>
          <WatchForm placeholder={d.shelf.pastePh} label={d.shelf.pasteBtn} title={d.shelf.pasteTitle} primary={rows.length === 0} gate={{ ...d.gate, upgrade: d.ui.upgrade }} />
        </div>
      </details>

      {over > 0 && (
        <p role="status" className="note note-warn flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <span>{fill(d.gate.overNote, { n: over, m: p.watchLimit })}</span>
          <Link href="/app/billing" className="link font-semibold">{d.gate.seePlan}</Link>
        </p>
      )}
      <ShelfTable items={toItems(rows, ill.ratios, p)} d={{ grid: d.grid, level: d.level, status: d.status, w: t, gate: d.gate }} locale={LOCALE[lang]} />
    </div>
  );
}
