import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { IconChevronRight, IconLock, IconNews } from "@tabler/icons-react";
import { dayMonth } from "@/components/shelf/dates";
import { gatedShelf, illnessFor } from "@/components/shelf/items";
import { Locked, LockedCell } from "@/components/locked";
import { levelOf, riskScore } from "@/components/shelf/risk";
import { StatusTag, Wave, WhyBlock } from "@/components/surge";
import { Bars, FEATURE_LABELS } from "@/components/ui";
import { WhyRow } from "@/components/why-row";
import { ShowMore } from "@/components/show-more";
import { keepRows } from "@/lib/show-more";
import { explanationsFor, packFacts } from "@/lib/explain-store";
import { DICTS, fill, LOCALE } from "@/lib/i18n";
import { loadDemoStock } from "@/app/actions";
import { canSeeSellOut } from "@/lib/access";
import { sql } from "@/lib/sql";
import { getLang, plan, requirePharmacy } from "@/lib/session";
import { CATEGORIES, HORIZON_DAYS, LEAD_DAYS, SAFETY_DAYS, type Status } from "@/lib/surge";

// Order: what to buy before it is too late, in three views with an address each.
//   order: the pharmacy's own stock against the illness wave (the last day to order, and a draft order);
//   risk:  what is likely to appear on Fimea's shortage list in the next six weeks;
//   late:  what is short now and likely to come back later than announced.
// Each table says what to do; how the numbers are made opens underneath on request.

const GROUPS = (Object.keys(CATEGORIES) as (keyof typeof CATEGORIES)[]).filter((c) => c !== "other");
const RANK: Record<Status, number> = { "order now": 0, "order this week": 1, "short at supplier": 2, ok: 3 };
const DAY = 86_400_000;
type View = "order" | "risk" | "late";

export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].w.nav.order };
}

export default async function Order({ searchParams }: PageProps<"/app/order">) {
  const { pharmacy } = await requirePharmacy();
  const [sp, rows, ill, lang, p] = await Promise.all([searchParams, gatedShelf(pharmacy.id), illnessFor(pharmacy.city), getLang(), plan(pharmacy.id)]);
  // The sell-out forecast (own stock against the illness wave) is the plan's; without it the tab shows what it would give.
  const sell = canSeeSellOut(p);
  const [demoStock] = await sql`select 1 from event_log where pharmacy_id = ${pharmacy.id} and data->>'demo_stock' = 'true' limit 1`;
  const d = DICTS[lang], t = d.w.order, locale = LOCALE[lang];
  const view: View = sp.view === "risk" || sp.view === "late" ? sp.view : "order";
  const date = dayMonth(locale);
  const pct = (x: number) => `${(x * 100).toLocaleString(locale, { maximumFractionDigits: x < 0.1 ? 1 : 0 })} %`;

  // Medicines over the free limit stay in the lists, locked, at the bottom.
  const onset = rows.filter((r) => !r.shortage_active && (r.onset != null || r.locked))
    .sort((a, b) => Number(a.locked) - Number(b.locked) || Number(!!a.abstained) - Number(!!b.abstained) || (b.onset ?? 0) - (a.onset ?? 0));
  const slip = rows.filter((r) => r.shortage_active).sort((a, b) => Number(a.locked) - Number(b.locked) || (b.slip ?? -1) - (a.slip ?? -1));
  const stocked = rows.filter((r) => r.on_hand != null && r.monthly_units);
  // The same facts and forecast the explanation was written from, so Claude's reason always matches its row.
  const stock = !sell ? [] : (await Promise.all(stocked.map(async (r) => ({ r, p: await packFacts(pharmacy, r.vnr, ill) }))))
    .filter((x): x is { r: (typeof rows)[number]; p: NonNullable<typeof x.p> } => !!x.p)
    .sort((a, b) => RANK[a.p.forecast.status] - RANK[b.p.forecast.status] || a.p.forecast.selloutDate.localeCompare(b.p.forecast.selloutDate));
  const explained = view === "order" ? await explanationsFor(pharmacy.id, new Map(stock.map(({ r, p }) => [r.vnr, p.key]))) : new Map();

  const counts: Record<View, number> = {
    order: stock.filter(({ p }) => p.forecast.status === "order now" || p.forecast.status === "order this week").length,
    risk: onset.filter((r) => !r.abstained && r.onset != null && r.onset >= 0.035).length,
    late: slip.filter((r) => r.slip != null && r.slip >= 0.5).length,
  };
  const tabs: [View, string][] = [["order", t.tabOrder], ["risk", t.tabRisk], ["late", t.tabLate]];
  // A long list shows the rows that need action (what its tab counts; the lists are sorted most urgent first, so they
  // are the top ones), and folds the rest under "Show n more".
  const shown = (v: View, total: number) => keepRows(total, counts[v]);
  const fold = (v: View, total: number) => ({ more: total - shown(v, total), words: d.grid });
  const th = "hidden sm:table-cell";
  // The stock table has the most columns: under 1024 px it stacks like on a phone, so nothing is cut off at the side.
  const thW = "hidden lg:table-cell";

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="display text-[34px] sm:text-[44px]">{t.title}</h1>
        <p className="mt-2 max-w-[68ch] text-[15px] text-ink-2">{view === "order" ? t.lead : view === "risk" ? t.riskLead : t.lateLead}</p>
      </header>

      <nav aria-label={t.title} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div className="seg seg-row">
          {tabs.map(([v, text]) => (
            <Link key={v} href={v === "order" ? "/app/order" : `/app/order?view=${v}`} aria-current={v === view ? "page" : undefined} scroll={false}>
              {text} {v === "order" && !sell ? <IconLock size={14} aria-label={d.gate.locked} />
                : v === "order" ? <b className="tnum">{fill(t.tabOrderCount, { n: counts.order })}</b> : <b className="tnum">{counts[v]}</b>}
            </Link>
          ))}
        </div>
      </nav>

      {view === "order" && !sell && (
        <>
          <section className="panel overflow-clip p-4 sm:p-5">
            <h2 className="display">{d.gate.sellOutTitle}</h2>
            <Locked className="mt-3" text={d.gate.sellOutLead} cta={d.gate.seePlan}
              preview={stocked.length > 0 ? <SellOutPreview rows={stocked} t={t} d={d} /> : undefined} />
            {stocked.length === 0 && <DemoStock text={`${t.noStock} ${d.gate.demoStockLead}`} button={d.gate.demoStockBtn} />}
            {stocked.length > 0 && demoStock && <p className="mt-3 text-[13px] text-ink-2">{d.gate.demoStockNote}</p>}
          </section>
          <Wave national={ill.national} county={ill.county} t={t} pathogens={d.pathogen} date={date} />
        </>
      )}

      {view === "order" && sell && (
        <>
          <section className="panel overflow-clip">
            {stock.length > 0 && demoStock && <p className="border-b border-line px-4 py-2.5 text-[13px] text-ink-2 sm:px-5">{d.gate.demoStockNote}</p>}
            {stock.length === 0 ? <div className="p-5"><DemoStock text={`${t.noStock} ${d.gate.demoStockLead}`} button={d.gate.demoStockBtn} /></div> : (
              <ShowMore {...fold("order", stock.length)}>
              <table className="tbl tbl-sticky">
                <caption className="sr-only">{t.tabOrder}</caption>
                <thead>
                  <tr>
                    <th scope="col">{d.grid.colMedicine}</th>
                    <th scope="col" className={thW}>{d.grid.colStatus}</th>
                    <th scope="col" className={`${thW} text-right`}>{t.onHand}</th>
                    <th scope="col" className="hidden text-right xl:table-cell">{t.demand}</th>
                    <th scope="col" className="hidden text-right xl:table-cell">{t.lasts}</th>
                    <th scope="col" className={thW}>{t.empty}</th>
                    <th scope="col" className={thW}>{t.orderBy}</th>
                    <th scope="col" className={`${thW} text-right`}>{t.draft}</th>
                    <th scope="col"><span className="sr-only">{t.why}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {stock.map(({ r, p: { forecast: s, facts } }, i) => {
                    const name = `${r.name} ${r.strength ?? ""}`.trim();
                    const due = s.status === "order now" || s.status === "order this week";
                    return (
                      <WhyRow key={r.vnr} cols={9} ask={t.why} about={name} fold={i >= shown("order", stock.length)}
                        detail={<div className="max-w-[900px]"><WhyBlock vnr={r.vnr} facts={facts} explanation={explained.get(r.vnr) ?? null} rationale={s.rationale} back="order" t={d.w.med} /></div>}
                        cells={<>
                          <Med vnr={r.vnr} name={name} sub={s.category === "other" ? r.substance_names : t.cats[s.category]} anchor="stock" stack="lg"
                            mobile={<><StatusTag status={s.status} label={d.status[s.status]} /><span className="tnum w-full text-ink-2">{fill(d.grid.onHand, { n: r.on_hand ?? 0 })} · {t.empty.toLowerCase()} <b className="text-ink">{date(s.selloutDate)}</b>{due && <> · {t.orderBy.toLowerCase()} <b className="text-ink">{date(s.orderBy)}</b></>}</span></>} />
                          <td className={thW}><StatusTag status={s.status} label={d.status[s.status]} /></td>
                          <td className={`${thW} tnum text-right`}>{r.on_hand}</td>
                          <td className={`hidden tnum text-right xl:table-cell ${s.uplift > 1 ? "font-semibold text-risk-critical" : ""}`}>×{s.uplift}</td>
                          <td className="hidden tnum text-right whitespace-nowrap xl:table-cell">{fill(t.d, { n: s.coverDays > 365 ? "365+" : Math.round(s.coverDays) })}</td>
                          <td className={`${thW} tnum whitespace-nowrap`}>{date(s.selloutDate)}</td>
                          <td className={`${thW} tnum whitespace-nowrap ${due ? "font-semibold" : ""}`}>{s.status === "ok" ? <Dash /> : date(s.orderBy)}</td>
                          <td className={`${thW} tnum text-right font-semibold`}>{s.status === "short at supplier" || s.status === "ok" ? <Dash /> : fill(d.stock.packs, { n: s.suggestedQty })}</td>
                        </>} />
                    );
                  })}
                </tbody>
              </table>
              </ShowMore>
            )}
            {stock.length > 0 && <p className="border-t border-line px-4 py-2.5 text-[13px] text-ink-2 sm:px-5">{t.assumed}</p>}
          </section>

          <Wave national={ill.national} county={ill.county} t={t} pathogens={d.pathogen} date={date} />

          <details className="panel group">
            <summary className="flex min-h-[52px] items-center gap-2.5 px-4 text-[15px] font-semibold sm:px-5">
              <IconChevronRight size={17} aria-hidden="true" className="text-ink-2 transition-transform duration-150 group-open:rotate-90" />{t.how}
            </summary>
            <div className="border-t border-line p-4 sm:p-5">
              <ol className="max-w-[80ch] list-outside list-decimal space-y-1.5 pl-5 text-sm marker:font-semibold marker:text-ink-2">
                {[t.how1, t.how2, t.how3, fill(t.how4, { lead: LEAD_DAYS, safety: SAFETY_DAYS }), t.how5].map((x) => <li key={x}>{x}</li>)}
              </ol>
              <h3 className="mt-5 text-sm font-semibold">{t.groups}</h3>
              <div className="mt-1 overflow-x-auto">
                <table className="tbl min-w-[560px]">
                  <thead><tr><th scope="col">{t.colGroup}</th><th scope="col">{t.colFollows}</th><th scope="col">{t.colSens}</th><th scope="col">{t.colFrom}</th></tr></thead>
                  <tbody>
                    {GROUPS.map((g) => {
                      const c = CATEGORIES[g];
                      return (
                        <tr key={g}>
                          <td className="font-semibold">{t.cats[g]}</td>
                          <td>{Object.entries(c.mix).map(([k, w]) => `${d.pathogen[k as keyof typeof d.pathogen]} ${Math.round(w * 100)} %`).join(", ")}</td>
                          <td className="tnum">{c.elasticity}</td>
                          <td className="text-[13px] text-ink-2">{t.catSources[g]}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 max-w-[80ch] text-[13px] text-ink-2">{fill(t.formula, { n: HORIZON_DAYS })}</p>
            </div>
          </details>
        </>
      )}

      {view === "risk" && (
        <section className="panel overflow-clip">
          {onset.length === 0 ? <p className="p-5 text-sm text-ink-2">{t.riskNone}</p> : (
            <ShowMore {...fold("risk", onset.length)}>
            <table className="tbl tbl-sticky">
              <caption className="sr-only">{t.tabRisk}</caption>
              <thead>
                <tr>
                  <th scope="col">{d.grid.colMedicine}</th>
                  <th scope="col" className={th}>{t.colChance}</th>
                  <th scope="col" className="hidden md:table-cell">{t.colMoves}</th>
                  <th scope="col" className={`${th} text-right`}>{d.w.shelf.reports}</th>
                </tr>
              </thead>
              <tbody>
                {onset.map((r, i) => {
                  const lvl = r.abstained || r.locked ? null : levelOf(riskScore(r));
                  const chance = r.locked ? <LockedCell label={d.gate.locked} title={d.gate.seePlan} />
                    : r.abstained || !lvl ? <span className="text-[13px] text-ink-2">{d.grid.abstain}</span> : (
                    <span className="inline-flex items-center gap-2.5">
                      <Meter value={Math.min(1, r.onset! / 0.12)} color={lvl.color} />
                      <span className="tnum font-semibold" style={{ color: lvl.color }}>{pct(r.onset!)}</span>
                      <span className="inline-flex items-center gap-1 text-[13px] font-medium" style={{ color: lvl.color }}><Bars level={lvl.name} color={lvl.color} size={13} />{d.level[lvl.name]}</span>
                    </span>
                  );
                  return (
                    <tr key={r.vnr} className="row-hover" data-fold={i >= shown("risk", onset.length) ? "" : undefined}>
                      <Med vnr={r.vnr} name={`${r.name} ${r.strength ?? ""}`} sub={r.substance_names} anchor="evidence" mobile={chance} />
                      <td className={th}>{chance}</td>
                      <td className="hidden text-[13px] text-ink-2 md:table-cell">
                        {(r.drivers ?? []).slice(0, 2).map((x) => <div key={x.feature}>{FEATURE_LABELS[x.feature] ?? x.feature}: <b className="tnum text-ink">{Number.isInteger(x.value) ? x.value : x.value.toFixed(1)}</b></div>)}
                      </td>
                      <td className={`${th} tnum text-right`}>{r.signals > 0 ? <span className="inline-flex items-center gap-1.5"><IconNews size={15} aria-hidden="true" className="text-ice" />{r.signals}</span> : <Dash />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </ShowMore>
          )}
          <p className="border-t border-line px-4 py-3 text-[13px] text-ink-2 sm:px-5">{t.riskMethod} <Link href="/track-record" className="link">{d.w.med.trackLink}</Link></p>
        </section>
      )}

      {view === "late" && (
        <section className="panel overflow-clip">
          {slip.length === 0 ? <p className="p-5 text-sm text-ink-2">{t.lateNone}</p> : (
            <ShowMore {...fold("late", slip.length)}>
            <table className="tbl tbl-sticky">
              <caption className="sr-only">{t.tabLate}</caption>
              <thead>
                <tr>
                  <th scope="col">{d.grid.colMedicine}</th>
                  <th scope="col" className={th}>{t.colFimea}</th>
                  <th scope="col" className={th}>{t.colOurs}</th>
                  <th scope="col" className={th}>{t.colSlip}</th>
                </tr>
              </thead>
              <tbody>
                {slip.map((r, i) => {
                  const late = r.slip != null && r.slip >= 0.5;
                  const delay = r.shortage_end && r.predicted_end ? Math.round((+new Date(r.predicted_end) - +new Date(r.shortage_end)) / DAY) : null;
                  const verdict = r.slip == null ? null : late
                    ? <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-risk-critical"><Bars level="Critical" color="var(--c-critical)" size={13} />{t.later}{delay && delay > 0 ? ` · ${fill(t.plusDays, { n: delay })}` : ""}</span>
                    : <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-ok"><Bars level="Low" color="var(--c-low)" size={13} />{t.onTime}</span>;
                  const fimea = r.shortage_end ? date(r.shortage_end) : d.w.shelf.noDate;
                  const ours = late && r.predicted_end ? date(r.predicted_end) : r.shortage_end ? date(r.shortage_end) : null;
                  return (
                    <tr key={r.vnr} className="row-hover" data-fold={i >= shown("late", slip.length) ? "" : undefined}>
                      <Med vnr={r.vnr} name={`${r.name} ${r.strength ?? ""}`} sub={r.substance_names} anchor="instead"
                        mobile={<>{verdict}<span className="tnum w-full text-ink-2">{t.colFimea}: {fimea}{late && ours && <> · {t.colOurs.toLowerCase()} <b className="text-ink">{ours}</b></>}</span></>} />
                      <td className={`${th} tnum whitespace-nowrap`}>{fimea}</td>
                      <td className={`${th} tnum whitespace-nowrap font-semibold ${late ? "text-risk-critical" : ""}`}>{ours ?? <Dash />}</td>
                      <td className={th}>
                        {r.locked ? <LockedCell label={d.gate.locked} title={d.gate.seePlan} /> : r.slip == null ? <span className="text-[13px] text-ink-2">{d.grid.noForecast}</span> : (
                          <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <Meter value={r.slip} color={late ? "var(--c-critical)" : "var(--c-low)"} />
                            <span className="tnum font-semibold">{pct(r.slip)}</span>{verdict}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </ShowMore>
          )}
          <p className="border-t border-line px-4 py-3 text-[13px] text-ink-2 sm:px-5">{t.lateMethod} <Link href="/track-record" className="link">{d.w.med.trackLink}</Link></p>
        </section>
      )}
    </div>
  );
}

// No stock sync yet: say so, and offer demo figures so the list can be tried (marked as demo wherever they show).
function DemoStock({ text, button }: { text: string; button: string }) {
  return (
    <form action={loadDemoStock} className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
      <p className="min-w-0 flex-1 basis-[320px] text-sm text-ink-2">{text}</p>
      <button className="btn btn-ghost btn-sm">{button}</button>
    </form>
  );
}

const Dash = () => <span className="text-ink-3" aria-hidden="true">–</span>;

// What the sell-out tab would show, drawn under the lock: the pharmacy's own medicines and stock counts (its own data),
// with placeholder dates. No forecast is worked out for this, so none can leak through the page.
function SellOutPreview({ rows, t, d }: { rows: { vnr: string; name: string; strength: string | null; on_hand: number | null }[]; t: (typeof DICTS)["en"]["w"]["order"]; d: (typeof DICTS)["en"] }) {
  return (
    <table className="tbl">
      <thead><tr><th scope="col">{d.grid.colMedicine}</th><th scope="col" className="text-right">{t.onHand}</th><th scope="col">{t.empty}</th><th scope="col">{t.orderBy}</th><th scope="col" className="text-right">{t.draft}</th></tr></thead>
      <tbody>
        {rows.slice(0, 5).map((r, i) => (
          <tr key={r.vnr}>
            <td className="font-semibold">{`${r.name} ${r.strength ?? ""}`.trim()}</td>
            <td className="tnum text-right">{r.on_hand}</td>
            <td className="tnum">{12 + i} Dec</td><td className="tnum">{8 + i} Dec</td><td className="tnum text-right">{6 - i}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// On a phone the other columns are hidden, so the first cell carries the row's verdict itself. `stack` is the width
// up to which that holds: a phone's (sm), or for a wide table every screen under 1024 px (lg).
const STACK = {
  sm: { link: "sm:inline-flex sm:min-h-6", sub: "sm:max-w-64", line: "sm:hidden" },
  lg: { link: "lg:inline-flex lg:min-h-6", sub: "lg:max-w-64", line: "lg:hidden" },
};
function Med({ vnr, name, sub, mobile, anchor, stack = "sm" }: { vnr: string; name: string; sub: string | null; mobile?: ReactNode; anchor: string; stack?: keyof typeof STACK }) {
  const k = STACK[stack];
  return (
    <td>
      <Link href={`/app/pack/${vnr}#${anchor}`} className={`flex min-h-11 items-center text-[15px] font-semibold hover:text-ice ${k.link} pointer-coarse:min-h-11`}>{name.trim()}</Link>
      {sub && <div className={`truncate text-[13px] text-ink-2 ${k.sub}`}>{sub}</div>}
      {mobile && <div className={`mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] ${k.line}`}>{mobile}</div>}
    </td>
  );
}

function Meter({ value, color }: { value: number; color: string }) {
  return (
    <span className="block h-2 w-20 overflow-hidden rounded-full bg-raise-2" aria-hidden="true">
      <span className="block h-full rounded-full" style={{ width: `${Math.max(4, value * 100)}%`, background: color }} />
    </span>
  );
}
