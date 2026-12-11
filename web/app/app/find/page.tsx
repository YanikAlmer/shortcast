import type { Metadata } from "next";
import Link from "next/link";
import { IconAlertTriangle, IconCheck, IconChevronRight, IconLock, IconPlus } from "@tabler/icons-react";
import { addToWatchlist } from "@/app/actions";
import { MedGlyph } from "@/components/med-glyph";
import { shelfRows } from "@/components/shelf/items";
import { Finder } from "@/components/shell/finder";
import { searchPacks } from "@/lib/data";
import { DICTS, fill } from "@/lib/i18n";
import { MIN_TERM } from "@/lib/search";
import { getLang, plan, requirePharmacy } from "@/lib/session";

// Find: the counter job as a page of its own (the phone tab, and where Enter in the top-bar finder lands).
// Every pack on the Finnish market by name, active substance or VNR; one tap opens its answer, one adds it to the shelf.
export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].w.nav.find };
}

export default async function Find({ searchParams }: PageProps<"/app/find">) {
  const { pharmacy } = await requirePharmacy();
  const q = String((await searchParams).q ?? "").trim();
  const [{ rows: found, total }, rows, lang, p] = await Promise.all([q ? searchPacks(q) : Promise.resolve({ rows: [], total: 0 }), shelfRows(pharmacy.id), getLang(), plan(pharmacy.id)]);
  const d = DICTS[lang], t = d.w.find;
  const mine = new Set(rows.map((r) => r.vnr));
  // The free plan's places are all used: Watch becomes the way to the plan instead of a button that does nothing.
  const full = rows.length >= p.watchLimit;

  return (
    <div className="mx-auto flex w-full max-w-[820px] flex-col gap-5">
      <header>
        <h1 className="display text-[34px] sm:text-[44px]">{t.title}</h1>
        <p className="mt-2 max-w-[62ch] text-[15px] text-ink-2">{t.lead}</p>
      </header>

      <Finder key={q} t={t} initial={q} autoFocus={!q} hotkey={false} size="lg" />

      {full && !p.paid && (
        <p className="note flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
          <span>{fill(d.gate.watchFull, { n: rows.length, m: p.watchLimit })}</span>
          <Link href="/app/billing" className="link font-semibold">{d.ui.upgrade}</Link>
        </p>
      )}
      {!q ? <p className="empty">{t.start}</p> : q.length < MIN_TERM ? <p className="empty">{d.site.lookupTooShort}</p> : found.length === 0 ? <p className="empty">{fill(t.none, { q })}</p> : (
        <section aria-labelledby="found-h">
          <h2 id="found-h" className="mb-2 px-1 text-sm font-medium text-ink-2">{fill(total === 1 ? t.countOne : t.count, { n: total, q })}</h2>
          <ul className="panel overflow-hidden">
            {found.map((f) => (
              <li key={f.vnr} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-3 first:border-t-0 sm:flex-nowrap">
                <Link href={`/app/pack/${f.vnr}`} className="group flex min-h-11 min-w-0 flex-1 basis-[240px] items-center gap-3">
                  <MedGlyph form={f.form} />
                  <span className="min-w-0">
                    <span className="block text-[15px] font-semibold break-words group-hover:text-ice">{f.name} {f.strength}</span>
                    <span className="tnum block truncate text-[13px] text-ink-2">{[f.size_text, `VNR ${f.vnr}`].filter(Boolean).join(" · ")}</span>
                  </span>
                </Link>
                {f.shortage_active
                  ? <span className="inline-flex shrink-0 items-center gap-1.5 text-[13.5px] font-semibold text-risk-critical"><IconAlertTriangle size={15} aria-hidden="true" />{t.short}</span>
                  : <span className="inline-flex shrink-0 items-center gap-1.5 text-[13.5px] text-ok"><IconCheck size={15} aria-hidden="true" />{t.ok}</span>}
                <span className="ml-auto flex shrink-0 items-center gap-2">
                  {mine.has(f.vnr) ? (
                    <span className="inline-flex min-h-9 items-center gap-1.5 px-2 text-[13px] text-ink-2"><IconCheck size={14} aria-hidden="true" />{t.mine}</span>
                  ) : full ? (
                    <Link href="/app/billing" className="btn btn-ghost btn-sm" title={d.ui.upgrade} aria-label={`${d.ui.upgrade}: ${f.name} ${f.strength ?? ""}`}><IconLock size={15} aria-hidden="true" />{t.watch}</Link>
                  ) : (
                    <form action={async (fd: FormData) => { "use server"; await addToWatchlist(undefined, fd); }}>
                      <input type="hidden" name="vnrs" value={f.vnr} />
                      <button className="btn btn-ghost btn-sm" aria-label={`${t.watch}: ${f.name} ${f.strength ?? ""}`}><IconPlus size={15} aria-hidden="true" />{t.watch}</button>
                    </form>
                  )}
                  <Link href={`/app/pack/${f.vnr}`} className="btn btn-ghost btn-sm" aria-label={`${t.open}: ${f.name} ${f.strength ?? ""}`}>{t.open}<IconChevronRight size={15} aria-hidden="true" /></Link>
                </span>
              </li>
            ))}
          </ul>
          {total > found.length && <p className="mt-2 px-1 text-[13px] text-ink-2">{fill(t.first, { n: found.length })}</p>}
        </section>
      )}
    </div>
  );
}
