"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconAlertTriangle, IconArrowDown, IconArrowUp, IconArrowsSort, IconCheck, IconFilter, IconNews, IconTrash } from "@tabler/icons-react";
import { removeFromWatchlist } from "@/app/actions";
import { MedGlyph } from "@/components/med-glyph";
import { LockedCell } from "@/components/locked";
import { ShowMore } from "@/components/show-more";
import { Bars } from "@/components/ui";
import { keepRows } from "@/lib/show-more";
import { fill, type Dict } from "@/lib/i18n";
import { dayMonth } from "./dates";
import { isLate } from "./needs";
import { LEVELS, levelOf, riskScore, type Level } from "./risk";
import type { ShelfItem } from "./types";

// The shelf as a working table: every watched medicine on one line, the answer columns in the order a pharmacist asks
// them (is it here now, when is it back, will it go short, how long does mine last, what instead).
// Click a column head to sort by it; type to narrow ("/" jumps to the field); the pills filter by risk level.

type SortKey = "risk" | "name" | "back" | "stock" | "reports";
type Sort = { key: SortKey; dir: 1 | -1 };
const FAR = "9999-12-31";

export function ShelfTable({ items, d, locale }: { items: ShelfItem[]; d: Pick<Dict, "grid" | "level" | "status" | "gate"> & { w: Dict["w"]["shelf"] }; locale: string }) {
  const t = d.w, g = d.grid;
  const date = dayMonth(locale);
  const [level, setLevel] = useState<Level | "all">("all");
  const [q, setQ] = useState("");
  const [asking, setAsking] = useState<string | null>(null); // the medicine whose removal waits for a yes
  const [sort, setSort] = useState<Sort>({ key: "risk", dir: -1 });
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if (e.key !== "/" || typing || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      field.current?.focus();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const scored = useMemo(() => items.map((r) => ({ r, score: riskScore(r), back: r.shortage_active ? ((isLate(r) ? r.predicted_end : r.shortage_end) ?? FAR) : null })), [items]);
  const count = (l: Level) => scored.filter((x) => levelOf(x.score)?.name === l).length;
  const term = q.trim().toLowerCase();
  const shown = useMemo(() => {
    const rows = scored.filter(({ r, score }) =>
      (level === "all" || levelOf(score)?.name === level) && (!term || `${r.name} ${r.strength ?? ""} ${r.substance_names ?? ""} ${r.vnr}`.toLowerCase().includes(term)));
    const by: Record<SortKey, (a: (typeof scored)[number], b: (typeof scored)[number]) => number> = {
      risk: (a, b) => (a.score ?? -1) - (b.score ?? -1),
      name: (a, b) => a.r.name.localeCompare(b.r.name, locale),
      // Medicines that are not short have no return date: they go last whichever way the column is sorted.
      back: (a, b) => (a.back == null || b.back == null ? (a.back == null ? 1 : 0) - (b.back == null ? 1 : 0) : a.back.localeCompare(b.back) * sort.dir) * sort.dir,
      reports: (a, b) => a.r.signals - b.r.signals,
      stock: (a, b) => (a.r.stock == null || b.r.stock == null ? (a.r.stock == null ? 1 : 0) - (b.r.stock == null ? 1 : 0) : (a.r.stock.coverDays - b.r.stock.coverDays) * sort.dir) * sort.dir,
    };
    return [...rows].sort((a, b) => by[sort.key](a, b) * sort.dir || a.r.name.localeCompare(b.r.name, locale));
  }, [scored, level, term, sort, locale]);

  // The whole shelf folds after its riskiest rows; once it is narrowed by level or by a search, every match shows.
  const keep = level === "all" && !term ? keepRows(shown.length, count("Critical") + count("High")) : shown.length;

  const pct = (p: number) => `${(p * 100).toLocaleString(locale, { maximumFractionDigits: p < 0.1 ? 1 : 0 })} %`;
  const head = (key: SortKey, label: string, cls = "") => {
    const on = sort.key === key;
    const Icon = !on ? IconArrowsSort : sort.dir === 1 ? IconArrowUp : IconArrowDown;
    return (
      <th scope="col" className={cls} aria-sort={on ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
        <button type="button" className="th-sort" onClick={() => setSort(on ? { key, dir: sort.dir === 1 ? -1 : 1 } : { key, dir: key === "risk" || key === "reports" ? -1 : 1 })}>
          {label}<Icon size={14} aria-hidden="true" className={on ? "" : "opacity-60"} />
        </button>
      </th>
    );
  };

  return (
    <section aria-labelledby="shelf-h">
      <div className="mb-3 flex flex-wrap items-center gap-2.5">
        <div role="group" aria-label={g.filter} className="seg">
          {(["all", ...LEVELS.map((l) => l.name)] as const).map((l) => {
            const on = level === l;
            const meta = LEVELS.find((x) => x.name === l);
            return (
              <button key={l} type="button" aria-pressed={on} onClick={() => setLevel(l)}>
                {meta && <Bars level={meta.name} color={on ? "var(--paper-ink)" : meta.color} size={12} />}
                {l === "all" ? g.all : d.level[l]} <b className="tnum">{l === "all" ? items.length : count(l)}</b>
              </button>
            );
          })}
        </div>
        <label className="finder ml-auto w-full sm:w-72">
          <IconFilter size={16} className="shrink-0 text-ink-2" aria-hidden="true" />
          <span className="sr-only">{g.searchLabel}</span>
          <input ref={field} data-slash="" type="search" name="filter" autoComplete="off" spellCheck={false} value={q} onChange={(e) => setQ(e.target.value)} placeholder={g.searchPh}
            onKeyDown={(e) => { if (e.key === "Escape") { setQ(""); e.currentTarget.blur(); } }} aria-keyshortcuts="/"
            className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink outline-none" />
          <kbd aria-hidden="true" className="kbd hidden lg:inline-flex">/</kbd>
        </label>
      </div>

      <div className="panel overflow-clip">
        <ShowMore more={shown.length - keep} words={g}>
        <table className="tbl tbl-sticky table-fixed">
          <caption id="shelf-h" className="sr-only">{t.title}</caption>
          <thead>
            <tr>
              {head("name", g.colMedicine)}
              <th scope="col" className="hidden w-[132px] sm:table-cell">{t.now}</th>
              {head("back", t.back, "hidden w-[176px] md:table-cell")}
              {head("risk", t.risk, "w-[112px] sm:w-[150px]")}
              {head("stock", t.stock, "hidden w-[132px] lg:table-cell")}
              <th scope="col" className="hidden w-[150px] xl:table-cell">{t.instead}</th>
              {head("reports", t.reports, "hidden w-[104px] xl:table-cell")}
              <th scope="col" className="w-12"><span className="sr-only">{t.remove}</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ r, score }, i) => {
              const lv = levelOf(score);
              const late = isLate(r);
              const due = r.stock && (r.stock.status === "order now" || r.stock.status === "order this week");
              const now = r.shortage_active
                ? <span className="inline-flex items-center gap-1.5 font-semibold text-risk-critical"><IconAlertTriangle size={15} aria-hidden="true" />{t.shortNow}</span>
                : <span className="inline-flex items-center gap-1.5 text-ok"><IconCheck size={15} aria-hidden="true" />{t.okNow}</span>;
              const back = !r.shortage_active ? null : (
                <>
                  <span className="tnum block">{r.shortage_end ? date(r.shortage_end) : t.noDate}</span>
                  {late && <span className="tnum block font-semibold text-risk-critical">{fill(t.est, { date: date(r.predicted_end) })}</span>}
                </>
              );
              return (
                <tr key={r.vnr} className="row-hover group" data-fold={i >= keep ? "" : undefined}>
                  <td>
                    <Link href={`/app/pack/${r.vnr}`} className="flex min-h-11 items-center gap-3">
                      <span className="hidden sm:block"><MedGlyph form={r.form} /></span>
                      <span className="min-w-0">
                        <span title={`${r.name} ${r.strength ?? ""}`.trim()} className="block text-[15px] font-semibold break-words group-hover:text-ice sm:truncate">{r.name} {r.strength}</span>
                        <span className="tnum block truncate text-[13px] text-ink-2">
                          {[r.substance_names, r.size_text && (/^\d+$/.test(r.size_text) ? fill(g.packOf, { n: r.size_text }) : r.size_text), `VNR ${r.vnr}`].filter(Boolean).join(" · ")}
                        </span>
                        {back && <span className="mt-0.5 block text-[13px] md:hidden [&>span]:inline [&>span+span]:ml-2">{back}</span>}
                      </span>
                    </Link>
                  </td>
                  <td className="hidden text-[13.5px] sm:table-cell">
                    {now}
                    {due && <span className="mt-0.5 block font-semibold text-risk-critical">{d.status[r.stock!.status]}</span>}
                  </td>
                  <td className="hidden text-[13.5px] md:table-cell">{back ?? <span className="text-ink-3" aria-hidden="true">–</span>}</td>
                  <td className="text-[13.5px]">
                    {r.shortage_active ? (
                      <>
                        <span className="inline-flex items-center gap-1.5 font-semibold text-risk-critical max-sm:hidden"><Bars level="Critical" color="var(--c-critical)" size={14} />{d.level.Critical}</span>
                        <span className="sm:hidden">{now}</span>
                      </>
                    ) : lv && r.onset != null ? (
                      <span className="inline-flex flex-wrap items-center gap-x-1.5 font-semibold" style={{ color: lv.color }}>
                        <Bars level={lv.name} color={lv.color} size={14} />
                        <span className="tnum">{pct(r.onset)}</span>
                        <span className="font-medium max-sm:hidden">{d.level[lv.name]}</span>
                      </span>
                    ) : r.locked ? <LockedCell label={d.gate.locked} title={d.gate.seePlan} />
                      : <span className="text-ink-2">{r.abstained ? g.abstain : g.noForecast}</span>}
                  </td>
                  <td className="hidden text-[13.5px] lg:table-cell">
                    {r.onHand != null ? (
                      <>
                        <span className={`tnum block ${due ? "font-semibold text-risk-critical" : ""}`}>{fill(g.onHand, { n: r.onHand })}</span>
                        {r.stock && <span className="tnum block text-ink-2">{fill(t.days, { n: r.stock.coverDays > 365 ? "365+" : r.stock.coverDays })}</span>}
                        {r.sellOutLocked && <LockedCell label={d.gate.locked} title={d.gate.sellOutTitle} />}
                      </>
                    ) : <span className="text-ink-2">{t.noStock}</span>}
                  </td>
                  <td className={`hidden text-[13.5px] xl:table-cell ${r.alts ? "" : "text-ink-2"}`}>{r.alts ? fill(g.altsShort, { a: r.alts_available, n: r.alts }) : g.noAlt}</td>
                  <td className="tnum hidden text-[13.5px] xl:table-cell" title={r.signals ? fill(g.reports, { n: r.signals }) : undefined}>
                    {r.signals > 0 ? <span className="inline-flex items-center gap-1.5"><IconNews size={15} aria-hidden="true" className="text-ice" />{r.signals}</span> : <span className="text-ink-3" aria-hidden="true">–</span>}
                  </td>
                  <td className="relative !px-1 !py-1.5 text-right">
                    <button type="button" title={fill(g.stop, { name: r.name })} aria-label={fill(g.stop, { name: r.name })} aria-expanded={asking === r.vnr}
                      onClick={() => setAsking(asking === r.vnr ? null : r.vnr)} className="icon-btn text-ink-3 hover:text-risk-critical">
                      <IconTrash size={16} aria-hidden="true" />
                    </button>
                    {asking === r.vnr && (
                      <form action={removeFromWatchlist} role="group" aria-label={fill(g.stop, { name: r.name })}
                        onKeyDown={(e) => { if (e.key === "Escape") setAsking(null); }}
                        className="panel absolute top-1/2 right-1 z-10 flex -translate-y-1/2 items-center gap-1.5 bg-surface p-1.5 shadow-[0_10px_28px_-12px_rgba(3,6,20,.6),inset_0_0_0_1px_var(--line-2)]">
                        <input type="hidden" name="vnr" value={r.vnr} />
                        <button autoFocus className="btn btn-sm whitespace-nowrap"><IconTrash size={15} aria-hidden="true" />{g.stopYes}</button>
                        <button type="button" onClick={() => setAsking(null)} className="btn btn-ghost btn-sm whitespace-nowrap">{g.stopNo}</button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </ShowMore>
        {shown.length === 0 && <p className="px-6 py-10 text-center text-sm text-ink-2">{items.length === 0 ? t.empty : g.noHits}</p>}
        <p role="status" className="sr-only">{shown.length} / {items.length}</p>
      </div>
    </section>
  );
}
