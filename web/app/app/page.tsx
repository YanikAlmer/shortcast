import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  IconArrowRight, IconChevronRight, IconClockExclamation, IconCloudRain, IconExternalLink, IconPackageOff, IconPhoneCall,
  IconRefresh, IconShieldCheck, IconTrendingUp, IconTruckDelivery,
} from "@tabler/icons-react";
import { Pilvi } from "@/components/mascot";
import { dayMonth, daysUntil } from "@/components/shelf/dates";
import { gatedShelf, illnessFor, proposalsFor, toItems } from "@/components/shelf/items";
import { LockedCell } from "@/components/locked";
import { ShowMore } from "@/components/show-more";
import { needsOf, weatherOf, type Need } from "@/components/shelf/needs";
import { WatchForm } from "@/components/watch-form";
import { shelfNews } from "@/lib/data";
import { homeOf, zoneOf } from "@/lib/country";
import { DICTS, fill, LOCALE, type Dict } from "@/lib/i18n";
import { getLang, pharmacyCountry, plan, requirePharmacy } from "@/lib/session";
import { matchKind } from "@/lib/signal-match";
import { keepRows } from "@/lib/show-more";
import { readWatchResult, watchResultText } from "@/lib/watch-result";

// Today: the morning check. What needs the pharmacist, in groups in the order they would act (order, call patients,
// late, short, may go short), with a count of each at the top that jumps to its group. Each row leads with its own
// figure (the date to order by, the date it comes back, the chance), then the reason in a sentence and, where there is
// something to do now, the one thing to do. Beside it, what is coming: the illness wave and what Keenable found.
// Old addresses: /app?q= was the search and /app?add opened the paste box; both live elsewhere now.

type Group = "order" | "call" | "late" | "short" | "risk";
const LOOK = {
  order: { Icon: IconTruckDelivery, color: "var(--c-critical)", tint: "var(--t-critical)" },
  call: { Icon: IconPhoneCall, color: "var(--ice)", tint: "var(--raise-2)" },
  late: { Icon: IconClockExclamation, color: "var(--c-critical)", tint: "var(--t-critical)" },
  short: { Icon: IconPackageOff, color: "var(--c-high)", tint: "var(--t-high)" },
  risk: { Icon: IconCloudRain, color: "var(--c-watch)", tint: "var(--t-watch)" },
} as const;
/** An order that can wait until later this week is not red: red is for today. */
const CALM = { color: "var(--c-high)", tint: "var(--t-high)" };
// `fig` and `sub`: the row's own figure and the line under it; no figure shows the group's icon. `go`: the button,
// only where there is something to do now. `why` is left out where it would only repeat the figure (short with a
// date, may go short): those rows are one line, and the group's header says what the figure is.
type Task = { key: string; group: Group; urgent: boolean; fig: string; sub?: string; name: string; why?: string; href: string; go?: string };

export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].w.nav.today };
}

export default async function Today({ searchParams }: PageProps<"/app">) {
  const sp = await searchParams;
  const q = String(sp.q ?? "").trim();
  if (q) redirect(`/app/find?q=${encodeURIComponent(q)}`);
  if (sp.add != null) redirect("/app/shelf?add=1");

  const { pharmacy } = await requirePharmacy();
  // A Swiss pharmacy has no Finnish start page; the address itself stays open, only /app sends it home.
  const { country } = await pharmacyCountry(pharmacy.id);
  if (country === "CH") redirect(homeOf(country));
  const [rows, news, p, ill, lang, calls] = await Promise.all([
    gatedShelf(pharmacy.id), shelfNews(pharmacy.id, 3), plan(pharmacy.id), illnessFor(pharmacy.city), getLang(), proposalsFor(pharmacy.id, pharmacy.name),
  ]);
  const d = DICTS[lang], t = d.w.today, locale = LOCALE[lang];
  const date = dayMonth(locale);
  const items = toItems(rows, ill.ratios, p);
  const sellOutLocked = items.some((r) => r.sellOutLocked);
  const over = rows.filter((r) => r.locked).length;
  const needs = needsOf(items);
  const open = calls.filter((c) => !c.sentToday);
  const pasted = readWatchResult(sp, p.watchLimit);
  const pctOf = (x: number) => `${(x * 100).toLocaleString(locale, { maximumFractionDigits: x < 0.1 ? 1 : 0 })} %`;
  const rel = (iso: string) => {
    const n = daysUntil(iso);
    return n <= 0 ? d.brief.today : n === 1 ? d.brief.tomorrow : fill(d.brief.inDays, { n });
  };

  // A date as the row's figure: day and month big, the year under it when it is not this year.
  const thisYear = new Date().getFullYear();
  const fig = (iso: Date | string | null | undefined) => {
    if (!iso) return { fig: "–" };
    const x = new Date(iso);
    return { fig: x.toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "Europe/Helsinki" }), sub: x.getFullYear() === thisYear ? undefined : String(x.getFullYear()) };
  };

  const task = ({ kind, r, urgent }: Need): Task => {
    const name = `${r.name} ${r.strength ?? ""}`.trim(), base = `/app/pack/${r.vnr}`, key = `${kind}-${r.vnr}`;
    if (kind === "order") {
      const s = r.stock!;
      return { key, group: "order", urgent, ...fig(s.orderBy), sub: rel(s.orderBy), name, why: fill(t.orderWhy, { date: date(s.selloutDate) }), href: `${base}#stock`, go: t.goOrder };
    }
    if (kind === "late") {
      return { key, group: "late", urgent, ...fig(r.predicted_end), name, why: fill(t.lateWhy, { fimea: date(r.shortage_end) || d.brief.unknown, ours: date(r.predicted_end) }), href: `${base}#instead`, go: t.goInstead };
    }
    if (kind === "short") {
      return { key, group: "short", urgent, ...fig(r.shortage_end), name, why: r.shortage_end ? undefined : t.shortNoDate, href: `${base}#instead` };
    }
    return { key, group: "risk", urgent, fig: pctOf(r.onset!), name, href: `${base}#evidence` };
  };
  const tasks: Task[] = [
    ...needs.filter((n) => n.kind === "order").map(task),
    ...open.map((c): Task => ({
      key: `call-${c.vnr}`, group: "call", urgent: true, fig: "", name: c.product, why: fill(t.callWhy, { n: c.patients }), href: "/app/patients", go: t.goCall,
    })),
    ...needs.filter((n) => n.kind !== "order").map(task),
  ];
  const groups = ([
    { g: "order", label: t.orderGroup, chip: t.cOrder }, { g: "call", label: t.calls, chip: t.cCall },
    { g: "late", label: t.late, chip: t.cLate }, { g: "short", label: t.short, chip: t.cShort }, { g: "risk", label: t.risk, chip: t.cRisk },
  ] as const).map((x) => ({ ...x, rows: tasks.filter((k) => k.group === x.g) })).filter((x) => x.rows.length > 0);
  const count = tasks.length;
  const weather = weatherOf(needs, rows.length);
  const synced = rows.reduce<Date | null>((m, r) => (r.stock_updated_at && (!m || r.stock_updated_at > m) ? r.stock_updated_at : m), null);
  const today = new Date().toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", timeZone: zoneOf(country, lang) });
  const waiting = rows.length > 0 && count === 0 && !items.some((r) => r.stock) && !items.some((r) => r.onset != null && !r.abstained) && !items.some((r) => r.shortage_active);

  if (rows.length === 0) return <FirstRun t={t} shelf={d.shelf} name={pharmacy.name} forecaster={d.ui.forecaster} gate={{ ...d.gate, upgrade: d.ui.upgrade }} />;

  const li = (x: Task, fold: boolean) => {
    const { Icon } = LOOK[x.group];
    const { color, tint } = x.group === "order" && !x.urgent ? CALM : LOOK[x.group];
    return (
      <li key={x.key} data-fold={fold ? "" : undefined} className="border-t border-line first:border-t-0">
        <Link href={x.href} className={`row-hover group flex items-center gap-3 px-4 sm:gap-4 sm:px-5 ${x.why ? "py-3" : "py-2"}`}>
          <span className={`flex w-[76px] shrink-0 ${x.why ? "min-h-12" : "min-h-10"} flex-col items-center justify-center rounded-[12px] px-1 py-1 text-center`} style={{ background: tint, color }}>
            {x.fig ? <>
              <span className="figure text-[19px] whitespace-nowrap">{x.fig}</span>
              {x.sub && <span className="mt-0.5 text-[11px] leading-tight font-semibold">{x.sub}</span>}
            </> : <Icon size={21} aria-hidden="true" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] leading-snug font-semibold break-words">{x.name}</span>
            {x.why && <span className="block text-sm text-ink-2">{x.why}</span>}
          </span>
          {x.go && (
            <span className="btn btn-ghost btn-sm shrink-0 group-hover:bg-raise-2 max-sm:hidden">
              {x.go}<IconChevronRight size={16} aria-hidden="true" />
            </span>
          )}
          <IconChevronRight size={20} aria-hidden="true" className={`shrink-0 text-ink-3 group-hover:text-ink ${x.go ? "sm:hidden" : ""}`} />
        </Link>
      </li>
    );
  };

  const rising = ill.stale ? [] : ill.national.filter((r) => r.ratio_used >= 1.05).sort((a, b) => b.ratio_used - a.ratio_used);
  const thl = rising[0]?.source_url ?? ill.national[0]?.source_url;

  return (
    <div className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <header className="flex items-center gap-4 lg:col-span-2">
        <Pilvi mood={weather.mood} size={60} title={d.ui.forecaster} />
        <div className="min-w-0">
          <p className="text-sm text-ink-2 first-letter:uppercase">{today} · {pharmacy.name}</p>
          <h1 className="display mt-1 text-[34px] sm:text-[44px]">{count === 0 ? t.none : count === 1 ? t.one : fill(t.many, { n: count })}</h1>
        </div>
      </header>
      {count > 0 && (
        <nav aria-label={t.glance} className="-mt-1 flex flex-wrap gap-2 lg:col-span-2">
          {groups.map(({ g, chip, rows }) => {
            const { Icon, color, tint } = LOOK[g];
            return (
              <a key={g} href={`#g-${g}`}
                className="inline-flex min-h-11 items-center gap-2.5 rounded-full bg-surface py-1.5 pr-4 pl-1.5 text-[14px] font-medium shadow-[inset_0_0_0_1px_var(--line)] transition-colors hover:bg-raise">
                <span className="grid size-8 place-items-center rounded-full" style={{ background: tint, color }}><Icon size={17} aria-hidden="true" /></span>
                <span className="figure text-[21px]" style={{ color }}>{rows.length}</span>{chip}
              </a>
            );
          })}
        </nav>
      )}
      {pasted && (
        <p role="status" className="note note-ok text-sm lg:col-span-2">
          {watchResultText(d.gate, pasted)}
          {pasted.over > 0 && !p.paid && <> <Link href="/app/billing" className="link font-semibold">{d.ui.upgrade}</Link></>}
        </p>
      )}

      <section aria-label={d.w.nav.today} className="min-w-0">
        {count === 0 ? (
          <div className="panel flex flex-wrap items-center gap-4 p-5">
            <span className="tile" style={{ background: "var(--t-low)", color: "var(--c-low)" }}><IconShieldCheck size={21} aria-hidden="true" /></span>
            <p className="min-w-0 flex-1 basis-[240px] text-[15px]">{waiting ? t.waiting : t.noneLead}</p>
            <Link href="/app/shelf" className="btn btn-ghost btn-sm">{t.goShelf}<IconArrowRight size={16} aria-hidden="true" /></Link>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {groups.map(({ g, label, rows }) => {
              const { Icon, color, tint } = LOOK[g];
              const keep = keepRows(rows.length);
              return (
                <section key={g} id={`g-${g}`} aria-labelledby={`g-${g}-h`} className="panel scroll-mt-24 overflow-hidden">
                  <h2 id={`g-${g}-h`} className="display flex items-center gap-2.5 border-b border-line px-4 py-3 sm:px-5">
                    <span className="grid size-8 shrink-0 place-items-center rounded-[10px]" style={{ background: tint, color }}><Icon size={17} aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1 text-[16px]">{label}</span>
                    {g === "short" && <span className="text-[13px] font-normal text-ink-2">{t.shortHint}</span>}
                    <span className="tnum rounded-full bg-raise-2 px-2.5 py-0.5 text-[13px] font-semibold text-ink-2">{rows.length}</span>
                  </h2>
                  <ShowMore more={rows.length - keep} words={d.grid}>
                    <ul>{rows.map((x, i) => li(x, i >= keep))}</ul>
                  </ShowMore>
                  {g === "order" && <p className="border-t border-line px-4 py-2.5 text-[13px] text-ink-2 sm:px-5">{t.sellAssumed}</p>}
                </section>
              );
            })}
          </div>
        )}
        <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[13px] text-ink-2">
          <Link href="/app/shelf" className="link tap">{fill(t.shelf, { n: rows.length, m: p.watchLimit })}</Link>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1">
            <IconRefresh size={14} aria-hidden="true" />
            {synced
              ? fill(d.shelf.lastSync, { time: synced.toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: zoneOf(country, lang) }) })
              : d.shelf.waiting}
          </span>
          {!p.paid && rows.length >= p.watchLimit && <><span aria-hidden="true">·</span><Link href="/app/billing" className="link">{d.ui.upgrade}</Link></>}
        </p>
        {(sellOutLocked || over > 0) && (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[13px] text-ink-2">
            <span>{[sellOutLocked && d.gate.sellOutToday, over > 0 && fill(d.gate.overNote, { n: over, m: p.watchLimit })].filter(Boolean).join(" ")}</span>
            <LockedCell label={d.gate.seePlan} title={d.gate.seePlan} />
          </p>
        )}
      </section>

      <aside className="flex min-w-0 flex-col gap-4">
        <section aria-labelledby="wave-h" className="panel p-4 sm:p-5">
          <h2 id="wave-h" className="display">{t.wave}</h2>
          {rising.length === 0 ? <p className="mt-2 text-sm text-ink-2">{ill.stale ? fill(d.w.order.waveOld, { date: date(ill.national[0].forecast_end) }) : ill.national.length ? t.waveCalm : t.waveWait}</p> : (
            <ul className="mt-2.5 flex flex-col gap-2">
              {rising.map((r) => {
                const hot = r.ratio_used >= 1.5;
                return (
                  <li key={r.pathogen} className="flex items-center justify-between gap-3 text-[15px]">
                    <span>{d.pathogen[r.pathogen]}</span>
                    <span className="tnum inline-flex items-center gap-1.5 font-semibold" style={{ color: hot ? "var(--c-critical)" : "var(--c-watch)" }}>
                      <IconTrendingUp size={16} aria-hidden="true" />+{Math.round((r.ratio_used - 1) * 100)} %
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="rule mt-3 flex flex-wrap items-center justify-between gap-x-3 pt-2 text-[13px] text-ink-2">
            <Link href="/app/order" className="link inline-flex min-h-9 items-center">{t.waveGo}</Link>
            {thl && <a href={thl} target="_blank" rel="noreferrer" className="link inline-flex min-h-9 items-center gap-1">{t.source}: THL<IconExternalLink size={13} aria-hidden="true" /></a>}
          </p>
        </section>

        <section aria-labelledby="reports-h" className="panel p-4 sm:p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 id="reports-h" className="display">{t.reports}</h2>
            <span className="text-[13px] text-ink-2">{d.news.via}</span>
          </div>
          {news.length === 0 ? (
            <p className="mt-2 text-sm text-ink-2">{t.reportsNone} {d.news.noneSub}</p>
          ) : (
            <ul className="mt-1">
              {news.map((n) => {
                const kind = d.news.kinds[n.kind as keyof Dict["news"]["kinds"]] ?? d.news.kinds.other;
                const names = [...new Map(n.affected.map((a) => [a.name, a])).values()];
                // The report is about a substance, not about these packs: say which product it names and how each
                // pack is tied to it (ARC-125). Packs of another route were left out by the query.
                const ties = (["company", "substance", "other"] as const)
                  .map((k) => [k, names.filter((a) => matchKind({ ...n, match_on: a.match_on }, a.pack) === k)] as const)
                  .filter(([, packs]) => packs.length > 0);
                return (
                  <li key={n.id} className="border-t border-line py-3.5 first:border-t-0">
                    {/* Your medicines first, each group with how it is tied to the report; then who reported what. */}
                    {ties.map(([k, packs]) => (
                      <div key={k} className="mb-1">
                        <p className="flex flex-wrap gap-x-2 gap-y-0.5 text-[15px] leading-snug font-semibold">
                          {packs.map((a) => <Link key={a.vnr} href={`/app/pack/${a.vnr}#evidence`} className="tap hover:text-ice hover:underline">{a.name}</Link>)}
                        </p>
                        <p className="text-[12.5px] text-ink-3">{d.news.match[k]}</p>
                      </div>
                    ))}
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12.5px] text-ink-2">
                      {n.official && <span className="rounded-full bg-raise-2 px-2 py-0.5 font-semibold text-ink">{d.news.authority}</span>}
                      <span className="font-semibold text-ink">{kind}</span>
                    </p>
                    <p className="mt-1 text-[12.5px] text-ink-2">
                      {[n.company, n.country, n.published_at && fill(d.news.pageDated, { date: date(n.published_at) })].filter(Boolean).join(", ")}
                    </p>
                    <p className="text-[12.5px] text-ink-2">{n.product_text ? fill(d.news.names, { product: n.product_text }) : d.news.noProduct}</p>
                    <details className="group mt-1 text-sm">
                      <summary className="link inline-flex min-h-9 items-center text-[13px]">{d.news.original}</summary>
                      <blockquote className="mt-1 border-l-2 border-line-2 pl-3 text-ink-2">“{n.cause_quote}”</blockquote>
                      <a href={n.source_url} target="_blank" rel="noreferrer" className="link mt-1 inline-flex min-h-9 items-center gap-1 text-[13px]">
                        {n.source_domain}<IconExternalLink size={13} aria-hidden="true" />
                      </a>
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}

// The first morning: an empty shelf. Say what the page will do, and make adding medicines the only thing to do.
function FirstRun({ t, shelf, name, forecaster, gate }: { t: Dict["w"]["today"]; shelf: Dict["shelf"]; name: string; forecaster: string; gate: Dict["gate"] & { upgrade: string } }) {
  const steps = [t.step1, t.step2, t.step3];
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 pt-2 sm:pt-6">
      <header className="flex items-center gap-4">
        <Pilvi mood="calm" size={72} title={forecaster} />
        <div className="min-w-0">
          <p className="text-sm text-ink-2">{name}</p>
          <h1 className="display mt-1 text-[34px] sm:text-[44px]">{t.emptyTitle}</h1>
        </div>
      </header>
      <p className="max-w-[60ch] text-[16px] text-ink-2">{t.emptyLead}</p>
      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s} className={`flex items-center gap-3 rounded-[14px] px-4 py-3 text-sm font-medium ${i === 0 ? "bg-paper text-paper-ink" : "bg-surface text-ink-2 shadow-[inset_0_0_0_1px_var(--line)]"}`}>
            <span className="figure text-[22px]">{i + 1}</span>{s}
          </li>
        ))}
      </ol>
      <section aria-labelledby="first-h" className="panel p-5">
        <h2 id="first-h" className="display">{t.add}</h2>
        <p className="mt-1 mb-3 text-sm text-ink-2">{t.addHow}</p>
        <WatchForm placeholder={shelf.pastePh} label={shelf.pasteBtn} title={shelf.pasteTitle} primary first gate={gate} />
        <p className="rule mt-4 pt-3 text-sm text-ink-2">
          {t.addOne} <Link href="/app/find" className="link font-medium">{t.addOneGo}</Link>
        </p>
      </section>
    </div>
  );
}
