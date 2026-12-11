import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  IconAlertTriangle, IconArrowDownRight, IconArrowLeft, IconArrowUpRight, IconBolt, IconCheck, IconChevronRight, IconCoins,
  IconExternalLink, IconLock, IconPlus,
} from "@tabler/icons-react";
import { addToWatchlist, approvePlan, reportStockout } from "@/app/actions";
import { MedGlyph } from "@/components/med-glyph";
import { PendingButton, SubmitButton } from "@/components/pending-button";
import { Locked } from "@/components/locked";
import { gatedShelf, illnessFor } from "@/components/shelf/items";
import { levelOf, riskScore } from "@/components/shelf/risk";
import { StockBlock } from "@/components/surge";
import { Badge, Bars, Button, FEATURE_LABELS } from "@/components/ui";
import { canSeeSellOut, forecastLock } from "@/lib/access";
import { packDetail, watchRow, type PackSignal } from "@/lib/data";
import { durationAction, durationText, type State } from "@/lib/duration";
import { slipState } from "@/lib/estimate";
import { packFacts, storedExplanation } from "@/lib/explain-store";
import { DICTS, fill, LOCALE, type Dict } from "@/lib/i18n";
import { ShowMore } from "@/components/show-more";
import { keepRows } from "@/lib/show-more";
import { ladderText } from "@/lib/ladder-words";
import { headline, type Ladder } from "@/lib/rules";
import { planOffer } from "@/lib/saved-plan";
import { getLang, plan as getPlan, requirePharmacy } from "@/lib/session";
import { matchKind } from "@/lib/signal-match";
import { sql } from "@/lib/sql";
import { budgetLeft, BUDGETS } from "@/lib/daily-budget";
import { categoryFor, CATEGORIES, sellOut } from "@/lib/surge";
import { checkLive, type LiveFetch, type LiveSearch } from "./live";
import { PatientsPanel } from "./patients-panel";
import { PlanButton } from "./plan-button";

// One medicine, read the way it is asked about at the counter. The top of the page answers three questions without
// scrolling: can I get it, when is it back, what may I hand over instead. Everything that backs those answers
// (the rules, the patients, the stock, the sources) is one jump below, and the proof itself opens on request.

type M = Dict["w"]["med"];
type Saved = { id: string; ladder: Ladder; prescriber_note: string; status: string; charged: boolean; created_at: Date; idem_key: string };
const BUCKET: Record<State, { key: "bucketShort" | "bucketMedium" | "bucketLong" | "bucketOverdue"; level: string; color: string }> = {
  short: { key: "bucketShort", level: "Low", color: "var(--c-low)" },
  medium: { key: "bucketMedium", level: "Watch", color: "var(--c-watch)" },
  long: { key: "bucketLong", level: "Critical", color: "var(--c-critical)" },
  overdue: { key: "bucketOverdue", level: "Critical", color: "var(--c-critical)" },
};
const isoDay = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "source"; } };
const SOURCE: Record<string, string> = {
  fimea_file: "Fimea", keenable_stored: "Web", keenable_live: "Web, live", keenable_timemachine: "Web, earlier version",
};

export async function generateMetadata({ params }: PageProps<"/app/pack/[vnr]">): Promise<Metadata> {
  const { vnr } = await params;
  const [pack] = /^\d{1,8}$/.test(vnr) ? await sql<{ name: string; strength: string | null }[]>`select name, strength from pack_index where vnr = ${vnr}` : [];
  return { title: pack ? `${pack.name} ${pack.strength ?? ""}`.trim() : `VNR ${vnr}` };
}

export default async function Medicine({ params, searchParams }: PageProps<"/app/pack/[vnr]">) {
  // Everything that needs only the pharmacy and the pack runs at the same time: each query is a database round trip.
  const [{ pharmacy }, { vnr }, query] = await Promise.all([requirePharmacy(), params, searchParams]);
  const planId = String(query.plan ?? "");
  const [detail, p, watch, ill, lang, [stored], live, shelf, liveLeft] = await Promise.all([
    packDetail(vnr), getPlan(pharmacy.id), watchRow(pharmacy.id, vnr), illnessFor(pharmacy.city), getLang(),
    planId
      ? sql<Saved[]>`select id, ladder, prescriber_note, status, charged, created_at, idem_key from action_plan where id = ${planId} and pharmacy_id = ${pharmacy.id}`
      : sql<Saved[]>`select id, ladder, prescriber_note, status, charged, created_at, idem_key from action_plan where pharmacy_id = ${pharmacy.id} and vnr = ${vnr}
          order by created_at desc limit 1`,
    sql<{ at: Date; data: LiveFetch | LiveSearch }[]>`
      select distinct on (data->>'kind') at, data from event_log
      where pharmacy_id = ${pharmacy.id} and source = 'keenable' and data->>'vnr' = ${vnr} and data->>'kind' in ('live_fetch', 'live_search')
      order by data->>'kind', at desc`,
    gatedShelf(pharmacy.id),
    budgetLeft(pharmacy.id, "live_check"),
  ]);
  const [demoStock] = await sql`select 1 from event_log where pharmacy_id = ${pharmacy.id} and data->>'demo_stock' = 'true' limit 1`;
  if (!detail) notFound();
  const d = DICTS[lang], m = d.w.med, locale = LOCALE[lang];
  // The paywall (lib/access.ts): our own forecasts show for a watched medicine within the plan's limit, or on a plan.
  // Fimea's status and announced date are public facts and always show.
  const mine = shelf.find((r) => r.vnr === vnr);
  const lock = forecastLock(p, { watched: !!watch, unlocked: !!mine && !mine.locked, watching: shelf.length });
  const sell = canSeeSellOut(p);
  const { pack, history, signals } = detail;
  const reports = signals.filter((s) => !s.other_route), elsewhere = signals.filter((s) => s.other_route);
  const onset = lock ? null : detail.onset, slip = lock ? null : detail.slip;
  const lockText = lock === "watch" ? fill(d.gate.watchToSee, { n: shelf.length, m: p.watchLimit })
    : lock === "full" ? fill(d.gate.fullToSee, { m: p.watchLimit }) : lock === "over" ? fill(d.gate.overToSee, { m: p.watchLimit }) : "";
  const date = (x: Date | string | null | undefined) => (x ? new Date(x).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }) : "");
  const pct = (x: number) => `${(x * 100).toLocaleString(locale, { maximumFractionDigits: x < 0.1 ? 1 : 0 })} %`;
  const today = new Date().toISOString().slice(0, 10);
  // Our estimate is shown and acted on only while it still holds: computed against today's official date, from a
  // recent run, not abstained (lib/estimate.ts, ARC-117). Otherwise the action goes by Fimea's date.
  const slipNow = slip && slipState({ abstained: slip.abstained, officialEnd: slip.explanation?.official_end ?? null, asOf: slip.as_of }, pack.shortage_end, today);
  const est = slipNow === "current" ? slip : null;
  // The saved plan is the availability of the day it was made; only a plan of today is shown again for free (ARC-124).
  // A veterinary pack is not covered: no check, no charge, and a plan stored before the guard is not shown.
  const offer = planOffer({ human: pack.human, savedKey: stored?.idem_key ?? null, pharmacyId: pharmacy.id, vnr, today, credits: p.credits });
  const saved = offer === "vet" ? undefined : stored;
  const stale = !!saved && offer !== "free";
  const forecast = watch && sell ? sellOut({
    onHand: watch.on_hand, monthlyUnits: watch.monthly_units, atc: pack.atc, form: pack.form, shortageActive: pack.shortage_active, ratios: ill.ratios, today,
  }) : null;
  const pf = watch && sell ? await packFacts(pharmacy, vnr, ill) : null;
  const stockWhy = pf ? { facts: pf.facts, explanation: await storedExplanation(pharmacy.id, vnr, pf.key) } : null;
  const mix = Object.keys(CATEGORIES[categoryFor(pack.atc, pack.form)].mix);
  const quotes = ill.national.filter((r) => mix.includes(r.pathogen));
  const officialEnd = isoDay(pack.shortage_end);
  const action = pack.shortage_active && officialEnd ? durationAction({
    today, officialEnd, predictedEnd: isoDay(est?.predicted_end), probability: est?.probability ?? null, endIfSlips: est?.explanation?.end_if_slips ?? null,
  }) : null;
  const actionText = action ? durationText(m.dur, action, locale) : null;
  const why = est?.explanation ?? null;
  const ends = history.filter((h) => h.end_date);
  const firstEnd = ends[0]?.end_date, lastEnd = ends.at(-1)?.end_date;
  const moved = firstEnd && lastEnd ? Math.round((+new Date(lastEnd) - +new Date(firstEnd)) / 86400000) : 0;
  const short = !!pack.shortage_active;
  const level = short ? null : levelOf(riskScore({ shortage_active: false, onset: onset?.probability ?? null, slip: null, abstained: onset?.abstained ?? null }));
  const first = saved?.ladder.steps.find((s) => s.step === saved.ladder.firstUsableStep);
  const tags = [
    pack.substitution_group && fill(m.group, { g: pack.substitution_group }), pack.eu_critical && m.euCritical, pack.mandatory_reserve && m.reserve,
    pack.pkv && "PKV", pack.narcotic,
  ].filter(Boolean) as string[];
  const jumps = [["#instead", m.instead], ["#patients", m.patients], ["#stock", m.stock], ["#evidence", m.evidence]] as const;
  const label = "text-[13px] font-semibold text-ink-2";

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-[320px]">
          <Link href="/app/shelf" className="-ml-1 inline-flex min-h-11 items-center gap-1.5 px-1 text-sm text-ink-2 hover:text-ink"><IconArrowLeft size={15} aria-hidden="true" />{d.w.nav.shelf}</Link>
          <div className="mt-1 flex items-start gap-3.5">
            <MedGlyph form={pack.form} size={52} />
            <div className="min-w-0">
              <h1 className="display text-[32px] break-words sm:text-[42px]">{pack.name} {pack.strength}</h1>
              <p className="mt-1.5 text-sm text-ink-2">
                {[pack.form, pack.size_text].filter(Boolean).join(" · ")} · <span className="tnum">VNR {pack.vnr}</span> · {[pack.substance_names, pack.atc, pack.mah].filter(Boolean).join(" · ")}
              </p>
              {tags.length > 0 && <ul className="mt-2 flex flex-wrap gap-1.5">{tags.map((x) => <li key={x} className="chip">{x}</li>)}</ul>}
            </div>
          </div>
        </div>
        {watch ? (
          <p className="inline-flex min-h-11 items-center gap-1.5 text-sm text-ink-2"><IconCheck size={16} aria-hidden="true" className="text-ok" />{d.w.find.mine}</p>
        ) : shelf.length >= p.watchLimit ? (
          <Link href="/app/billing" className="btn btn-ghost"><IconLock size={17} aria-hidden="true" />{d.ui.upgrade}</Link>
        ) : (
          <form action={async (fd: FormData) => { "use server"; await addToWatchlist(undefined, fd); }}>
            <input type="hidden" name="vnrs" value={vnr} />
            <Button variant="ghost"><IconPlus size={17} aria-hidden="true" />{m.watch}</Button>
          </form>
        )}
      </header>

      <section aria-label={m.answer} className="panel grid grid-cols-1 md:grid-cols-3">
        <div className="p-4 sm:p-5">
          <h2 className={label}>{m.q1}</h2>
          {short ? (
            <>
              <p className="mt-1.5 flex items-center gap-2 text-[26px] leading-tight font-bold text-risk-critical"><IconAlertTriangle size={24} aria-hidden="true" className="shrink-0" />{m.shortTitle}</p>
              <p className="mt-1.5 text-sm text-ink-2">{fill(m.shortSince, { date: date(pack.shortage_start) })}. {pack.shortage_notified && fill(m.notified, { date: date(pack.shortage_notified) })}</p>
            </>
          ) : (
            <>
              <p className="mt-1.5 flex items-center gap-2 text-[26px] leading-tight font-bold text-ok"><IconCheck size={24} aria-hidden="true" className="shrink-0" />{m.noShort}</p>
              <p className="mt-1.5 text-sm text-ink-2">{m.noShortSub}</p>
            </>
          )}
        </div>

        <div className="border-t border-line p-4 sm:p-5 md:border-t-0 md:border-l">
          <h2 className={label}>{short ? m.q2 : m.q2ok}</h2>
          {short ? (
            <>
              <dl className="mt-1.5 grid grid-cols-2 gap-x-4">
                <div>
                  <dt className="text-[13px] text-ink-2">{m.backFimea}</dt>
                  <dd className="tnum text-[19px] font-semibold">{pack.shortage_end ? date(pack.shortage_end) : m.noDate}</dd>
                </div>
                {est?.predicted_end && (
                  <div>
                    <dt className="text-[13px] text-ink-2">{m.backOurs}</dt>
                    <dd className={`tnum text-[19px] font-bold ${est.probability >= 0.5 ? "text-risk-critical" : ""}`}>{date(est.predicted_end)}</dd>
                  </div>
                )}
              </dl>
              {lock ? <LockLine text={lockText} cta={lock === "watch" ? null : d.gate.seePlan} />
                : <p className="mt-1.5 text-sm text-ink-2">{est ? <>{fill(m.slip, { p: pct(est.probability) })} · {fill(d.ins.asOf, { date: date(est.as_of) })}</>
                  : slipNow === "abstained" ? `${d.grid.abstain} (R8)`
                  : slip ? fill(slipNow === "old" ? m.slipOld : m.slipMoved, { date: date(slip.as_of) }) : m.noOwn}</p>}
              {action && (
                <p className="mt-1.5 inline-flex flex-wrap items-center gap-x-1.5 text-[13.5px] font-semibold" style={{ color: BUCKET[action.bucket].color }}>
                  <Bars level={BUCKET[action.bucket].level} color={BUCKET[action.bucket].color} size={13} />{m[BUCKET[action.bucket].key]}
                  <span className="font-normal text-ink-2">· {action.bucket === "overdue" ? fill(m.daysPast, { n: action.daysPast }) : fill(m.daysLeft, { n: action.daysLeft })}</span>
                </p>
              )}
            </>
          ) : onset && !onset.abstained ? (
            <>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 text-[26px] leading-tight font-bold" style={{ color: level?.color }}>
                <span className="tnum">{pct(onset.probability)}</span>
                {level && <span className="inline-flex items-center gap-1.5 text-[15px] font-semibold"><Bars level={level.name} color={level.color} size={15} />{d.level[level.name]}</span>}
              </p>
              <p className="mt-1.5 text-sm text-ink-2">{m.chance}{onset.as_of && <> · {fill(d.ins.asOf, { date: date(onset.as_of) })}</>}</p>
              <details className="mt-1 text-[13px]">
                <summary className="link inline-flex min-h-9 items-center">{m.drivers}</summary>
                <ul className="text-ink-2">
                  {(onset.drivers as { feature: string; value: number }[]).map((x) => <li key={x.feature}>{FEATURE_LABELS[x.feature] ?? x.feature}: <span className="tnum text-ink">{x.value}</span></li>)}
                </ul>
              </details>
            </>
          ) : lock ? <LockLine text={lockText} cta={lock === "watch" ? null : d.gate.seePlan} />
            : <p className="mt-1.5 text-[15px] text-ink-2">{onset?.abstained ? `${d.grid.abstain} (R8)` : d.grid.noForecast}</p>}
        </div>

        <div className="border-t border-line p-4 sm:p-5 md:border-t-0 md:border-l">
          <h2 className={label}>{m.q3}</h2>
          {offer === "vet" ? (
            <>
              <p className="mt-1.5 text-[19px] leading-snug font-semibold">{m.vetTitle}</p>
              <p className="mt-1 text-sm text-ink-2">{m.vetLead}</p>
            </>
          ) : saved ? (
            <>
              <p className="mt-1.5 text-[19px] leading-snug font-semibold">{first ? fill(m.firstStep, { n: first.step }) : m.noStep}</p>
              {first && <p className="mt-1 text-sm text-ink-2">{ladderText(m.ladder, first.title)}{headline(first) && <>: <span className="text-ink">{headline(first)!.text}</span></>}</p>}
              <p className={`mt-1 text-[13px] ${stale ? "font-semibold text-risk-watch" : "text-ink-2"}`}>{fill(stale ? m.planStale : m.planToday, { date: date(saved.created_at) })}</p>
              <a href="#instead" className="btn btn-sm mt-3">{m.seeRoutes}<IconChevronRight size={15} aria-hidden="true" /></a>
            </>
          ) : (
            <>
              <p className="mt-1.5 text-[15px] text-ink-2">{m.notChecked}</p>
              <div className="mt-2.5"><PlanButton offer={offer} saved={false} vnr={vnr} credits={p.credits} m={m} getCredits={d.ui.getCredits} /></div>
            </>
          )}
        </div>
      </section>

      <nav aria-label={m.jump} className="sticky top-14 z-20 -mx-4 overflow-x-auto bg-[var(--bg)] px-4 py-2 sm:-mx-6 sm:px-6">
        <div className="seg seg-row">{jumps.map(([href, text]) => <a key={href} href={href}>{text}</a>)}</div>
      </nav>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-5">
          <section id="instead" aria-labelledby="instead-h" className="panel scroll-mt-32 p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1 basis-[280px]">
                <h2 id="instead-h" className="display">{m.instead}</h2>
                <p className="mt-1 max-w-[62ch] text-sm text-ink-2">{m.insteadLead}</p>
              </div>
              {saved && <div className="max-w-[320px]"><PlanButton offer={offer} saved vnr={vnr} credits={p.credits} m={m} getCredits={d.ui.getCredits} /></div>}
            </div>

            {actionText && (
              <div className="rule mt-4 pt-4">
                <h3 className="text-[15px] font-semibold">{m.todo}: {actionText.title}</h3>
                <ul className="mt-2 list-outside list-disc space-y-1 pl-5 text-sm marker:text-ink-3">{actionText.steps.map((s) => <li key={s}>{s}</li>)}</ul>
                {actionText.hedge && <p className="note note-warn mt-3">{actionText.hedge}</p>}
                <p className="mt-2 text-sm"><span className="font-semibold">{m.who}:</span> {actionText.contact}</p>
                <p className="mt-2 text-[13px] text-ink-2">{fill(m.ruleNote, { basis: est ? m.basisOurs : m.basisFimea })}</p>
              </div>
            )}

            {saved && <LadderView plan={saved} m={m} />}
          </section>

          <PatientsPanel pharmacyId={pharmacy.id} vnr={vnr} lang={lang} shortageActive={short} onHand={watch?.on_hand ?? null}
            hasPlan={!!saved} credits={p.credits} getCredits={d.ui.getCredits} query={query} />

          <section id="evidence" aria-labelledby="evidence-h" className="panel scroll-mt-32">
            <h2 id="evidence-h" className="display px-4 pt-4 sm:px-5 sm:pt-5">{m.evidence}</h2>
            <LiveCheck vnr={vnr} officialEnd={pack.shortage_end} live={live} m={m} date={date} limit={liveLeft ? null : fill(d.budget.live, { n: BUDGETS.live_check.perDay })} />

            {why && (
              <Fold title={m.slipWhy} note={est ? pct(est.probability) : undefined}>
                <ul className="space-y-2 text-sm">
                  {why.drivers.map((x) => {
                    const up = x.endsWith("(+)");
                    return (
                      <li key={x} className="flex items-start gap-2.5">
                        <span className={`inline-flex w-[132px] shrink-0 items-center gap-1 text-[13px] font-semibold ${up ? "text-risk-critical" : "text-ok"}`}>
                          {up ? <IconArrowUpRight size={15} aria-hidden="true" /> : <IconArrowDownRight size={15} aria-hidden="true" />}{up ? m.raises : m.lowers}
                        </span>
                        <span>{x.replace(/ \([+-]\)$/, "")}</span>
                      </li>
                    );
                  })}
                </ul>
                {why.evidence.length > 0 && (
                  <>
                    <h4 className="mt-4 text-[13px] font-semibold text-ink-2">{m.track}</h4>
                    <ul className="mt-1 space-y-1.5 text-sm">
                      {why.evidence.map((e) => (
                        <li key={e.text}>{e.text}{e.sources.slice(0, 3).map((u, i) => <a key={u} href={u} target="_blank" rel="noreferrer" className="link ml-1.5 text-[13px]">{i === 0 ? host(u) : i + 1}</a>)}</li>
                      ))}
                    </ul>
                  </>
                )}
                {why.end_if_slips && est && est.probability < 0.5 && <p className="mt-3 text-sm text-ink-2">{fill(m.ifSlips, { date: date(why.end_if_slips) })}</p>}
                <p className="mt-3 text-[13px] text-ink-2">{m.method} <Link href="/track-record" className="link">{m.trackLink}</Link></p>
              </Fold>
            )}

            {ends.length > 0 && (
              <Fold title={m.history} note={String(ends.length)}>
                <p className="text-sm text-ink-2">{moved > 0 ? fill(m.movedBy, { n: moved, m: ends.length }) : fill(m.readings, { m: ends.length })}</p>
                <ShowMore more={ends.length - keepRows(ends.length)} words={d.grid}>
                <ol className="mt-2 text-sm">
                  {ends.map((h, i) => (
                    <li key={i} className="flex flex-wrap gap-x-3 gap-y-0.5 border-t border-line py-2" data-fold={i >= keepRows(ends.length) ? "" : undefined}>
                      <span className="tnum w-28 shrink-0 text-ink-2">{date(h.observed_at)}</span>
                      <span className="tnum w-32 shrink-0 font-semibold">→ {date(h.end_date)}</span>
                      <span className="text-[13px] text-ink-2">{SOURCE[h.source] ?? h.source}{h.source_url && <> · <a className="link" href={h.source_url} target="_blank" rel="noreferrer">{m.source}</a></>}</span>
                    </li>
                  ))}
                </ol>
                </ShowMore>
              </Fold>
            )}

            {/* Reports whose product text names another route than this pack's are not counted; they stay readable below (ARC-125). */}
            <Fold title={m.web} note={String(reports.length)} open={reports.length > 0 && !why}>
              <p className="text-[13px] text-ink-2">{m.webLead} {d.news.window} {d.news.dateNote}</p>
              {reports.length === 0 ? <p className="mt-2 text-sm text-ink-2">{m.webNone}</p>
                : <ShowMore more={reports.length - keepRows(reports.length)} words={d.grid}>
                    <ul className="mt-3 space-y-4">{reports.map((s, i) => <Report key={s.id} s={s} pack={pack.name} d={d} date={date} fold={i >= keepRows(reports.length)} />)}</ul>
                  </ShowMore>}
              {elsewhere.length > 0 && (
                <details className="group mt-4 text-sm">
                  <summary className="link inline-flex min-h-9 items-center text-[13px]">{fill(d.news.otherRoute, { n: elsewhere.length })}</summary>
                  <p className="mt-1 text-[13px] text-ink-2">{d.news.otherRouteLead}</p>
                  <ul className="mt-3 space-y-4 text-ink-2">{elsewhere.map((s) => <Report key={s.id} s={s} pack={pack.name} d={d} date={date} />)}</ul>
                </details>
              )}
            </Fold>
          </section>
        </div>

        <aside className="flex min-w-0 flex-col gap-5">
          {!sell ? (
            <section id="stock" aria-labelledby="stock-h" className="panel scroll-mt-32 p-4 sm:p-5">
              <h2 id="stock-h" className="display">{m.stock}</h2>
              {watch?.on_hand != null && <p className="mt-2 flex items-baseline justify-between gap-3 text-sm"><span className="text-ink-2">{d.stock.onHand}</span><span className="figure text-[24px]">{watch.on_hand}</span></p>}
              <Locked className="rule mt-3 pt-3" title={d.gate.sellOutTitle} text={d.gate.sellOutLead} cta={d.gate.seePlan} />
            </section>
          ) : <StockBlock watched={!!watch} onHand={watch?.on_hand ?? null} monthlyUnits={watch?.monthly_units ?? null} forecast={forecast} quotes={quotes}
            d={{ stock: d.stock, status: d.status, pathogen: d.pathogen, med: m, cats: d.w.order.cats }} date={date} vnr={vnr} why={stockWhy} />}
          {demoStock && watch?.on_hand != null && <p className="-mt-3 px-1 text-[13px] text-ink-2">{d.gate.demoStockNote}</p>}

          <section aria-labelledby="report-h" className="panel p-4 sm:p-5">
            <h2 id="report-h" className="display">{m.report}</h2>
            <p className="mt-1 text-sm text-ink-2">{watch ? m.reportLeadOn : m.reportLeadOff}</p>
            <form action={reportStockout} className="mt-3 flex flex-col gap-2.5">
              <input type="hidden" name="vnr" value={vnr} />
              <label><span className="label">{m.reportNote}</span><input name="note" autoComplete="off" className="field" /></label>
              {/* Same rule as reportStockoutWithBonus: the credit is only for packs on this pharmacy's shelf. */}
              <div><Button variant="ghost" size="sm">{m.reportBtn}{watch ? " (+1)" : ""}</Button></div>
            </form>
          </section>
        </aside>
      </div>
    </div>
  );
}

// Our forecast, locked: the reason in one line, and the way to the plan (none when watching it for free is enough).
function LockLine({ text, cta }: { text: string; cta: string | null }) {
  return (
    <p className="mt-1.5 flex items-start gap-1.5 text-sm text-ink-2">
      <IconLock size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
      <span>{text}{cta && <> <Link href="/app/billing" className="link font-semibold">{cta}</Link></>}</span>
    </p>
  );
}

// A part of the proof that stays closed until asked for.
function Fold({ title, note, open = false, children }: { title: string; note?: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details open={open} className="group border-t border-line">
      <summary className="flex min-h-[52px] items-center gap-2.5 px-4 text-[15px] font-semibold hover:bg-raise sm:px-5">
        <IconChevronRight size={17} aria-hidden="true" className="shrink-0 text-ink-2 transition-transform duration-150 group-open:rotate-90" />
        {title}{note && <span className="tnum text-[13px] font-medium text-ink-2">{note}</span>}
      </summary>
      <div className="px-4 pb-5 sm:px-5 sm:pl-[46px]">{children}</div>
    </details>
  );
}

// One web report: what it is, which product it names, how it is tied to this pack, and its quote. The date is the
// page's own date as Keenable gives it (signal.published_at), so it is labelled as that and not as the event's.
function Report({ s, pack, d, date, fold }: { s: PackSignal; pack: string; d: Dict; date: (x: Date | string | null | undefined) => string; fold?: boolean }) {
  const m = d.w.med;
  return (
    <li className="text-sm" data-fold={fold ? "" : undefined}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
        <span className="font-semibold">{d.news.kinds[s.kind as keyof Dict["news"]["kinds"]] ?? d.news.kinds.other}</span>
        <Badge pass={s.official} title="R2">{s.official ? m.official : m.news}</Badge>
        <span className="text-ink-2">{[s.country, s.published_at && fill(d.news.pageDated, { date: date(s.published_at) }), s.source_domain].filter(Boolean).join(" · ")}</span>
      </p>
      <p className="mt-1 text-[13px]">
        <span className="font-semibold">{d.news.match[matchKind(s, pack)]}</span>
        <span className="text-ink-2"> · {s.product_text ? fill(d.news.names, { product: s.product_text }) : d.news.noProduct}</span>
      </p>
      <blockquote className="mt-1.5 border-l-2 border-line-2 pl-3">“{s.cause_quote}” <a href={s.source_url} target="_blank" rel="noreferrer" className="link text-[13px]">{m.source}</a></blockquote>
    </li>
  );
}

// Search snippets are markdown; show them as one line of plain text.
const plainSnippet = (s: string) =>
  s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\|?\s*-{3,}\s*/g, " ").replace(/[|#*_>`]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);

// Keenable, live: one press reads the pack's own page and the month's news while the pharmacist waits.
function LiveCheck({ vnr, officialEnd, live, m, date, limit }: {
  vnr: string; officialEnd: Date | null; live: { at: Date; data: LiveFetch | LiveSearch }[]; m: M; date: (x: Date | string | null | undefined) => string;
  limit: string | null; // set when the pharmacy has used its live reads for 24 hours (lib/daily-budget.ts)
}) {
  const f = live.find((l) => l.data.kind === "live_fetch") as { at: Date; data: LiveFetch } | undefined;
  const s = live.find((l) => l.data.kind === "live_search") as { at: Date; data: LiveSearch } | undefined;
  const pageEnd = f?.data.line?.end ?? null;
  const official = officialEnd ? officialEnd.toISOString().slice(0, 10) : null;
  const differs = pageEnd && official && pageEnd !== official;
  const meta = "tnum font-mono text-[12px] text-ink-2";
  return (
    <div className="px-4 pt-3 pb-5 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-[260px]">
          <h3 className="text-[15px] font-semibold">{m.liveTitle}</h3>
          <p className="mt-0.5 max-w-[62ch] text-sm text-ink-2">{m.liveLead}</p>
        </div>
        {!limit && (
          <form action={checkLive}>
            <input type="hidden" name="vnr" value={vnr} />
            <PendingButton variant="ghost" pendingText={m.livePending} icon={<IconBolt size={16} aria-hidden="true" />}>{f || s ? m.liveAgain : m.liveBtn}</PendingButton>
          </form>
        )}
      </div>
      {limit && <p className="note mt-3 text-sm">{limit}</p>}
      {!f && !s && <p className="mt-3 text-sm text-ink-2">{m.liveNone}</p>}
      {f && (
        <div className="inset mt-3 p-3.5 text-sm">
          <p className={meta}>{date(f.at)} · POST /v1/fetch · {f.data.ms} ms{f.data.method === "parser" && " · parser"}</p>
          {f.data.error ? <p className="note note-bad mt-2">{m.liveFetchFailed}</p> : f.data.line ? (
            <>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                <b>{fill(m.pageSays, { date: pageEnd ? date(pageEnd) : m.noDateWord })}</b>
                {differs && <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-risk-watch"><IconAlertTriangle size={14} aria-hidden="true" />{fill(m.fimeaSays, { date: date(official) })}</span>}
                <span className="text-[13px] text-ink-2">{f.data.stored ? m.stored : m.already}</span>
              </p>
              <blockquote className="mt-2 border-l-2 border-line-2 pl-3 text-[13px] text-ink-2">
                “{f.data.line.quote}” <Badge pass title="R1">{m.verbatim}</Badge>{" "}
                {f.data.url && <a className="link inline-flex items-center gap-1" href={f.data.url} target="_blank" rel="noreferrer">{m.source}<IconExternalLink size={12} aria-hidden="true" /></a>}
              </blockquote>
            </>
          ) : <p className="mt-1.5 text-ink-2">{m.noLine}</p>}
          {f.data.rejected > 0 && <p className="mt-2 text-[13px] text-ink-2">{fill(m.dropped, { n: f.data.rejected })}</p>}
        </div>
      )}
      {s && (
        <div className="inset mt-2.5 p-3.5 text-sm">
          <p className={meta}>{date(s.at)} · POST /v1/search · {s.data.ms} ms</p>
          {s.data.error ? <p className="note note-bad mt-2">{m.liveSearchFailed}</p> : s.data.results.length === 0 ? <p className="mt-1.5 text-ink-2">{m.noNews}</p> : (
            <ul className="mt-2 space-y-3">
              {s.data.results.map((r) => (
                <li key={r.url}>
                  <a className="link font-semibold" href={r.url} target="_blank" rel="noreferrer">{r.title}</a>
                  <span className="ml-2 text-[13px] text-ink-2">{[date(r.published_at), host(r.url)].filter(Boolean).join(" · ")}</span>
                  <p className="mt-0.5 max-w-[85ch] text-[13px] text-ink-2">{plainSnippet(r.snippet)}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// The legal routes, in the order the law gives them. Step titles and rule names come from lib/rules and are shown in
// the page's language (lib/ladder-words.ts); rule details and the note stay as lib/rules writes them.
function LadderView({ plan, m }: { plan: Saved; m: M }) {
  const l = plan.ladder;
  return (
    <div className="rule mt-4 pt-4">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
        {m.national}: <Badge pass={l.nationalShortage}>{l.nationalShortage ? m.yes : m.no}</Badge>
        <span className="inline-flex items-center gap-1 text-[13px] text-ink-2"><IconCoins size={14} aria-hidden="true" />{plan.charged ? m.charged : m.notCharged}</span>
      </p>
      <ol className="mt-3">
        {l.steps.map((s) => {
          const first = s.step === l.firstUsableStep;
          return (
            <li key={s.step} className="border-t border-line py-3.5">
              <div className="flex gap-3">
                <span className={`figure flex size-8 shrink-0 items-center justify-center rounded-full text-[17px] ${first ? "bg-paper text-paper-ink" : "bg-raise-2 text-ink-2"}`}>
                  <span className="sr-only">{fill(m.step, { n: "" })}</span>{s.step}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <h3 className="text-[15px] font-semibold">{ladderText(m.ladder, s.title)}</h3>
                    {first && <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-ok"><IconCheck size={14} aria-hidden="true" />{m.firstUsable}</span>}
                  </div>
                  <p className="text-[13px] text-ink-2">{fill(m.decides, { who: ladderText(m.ladder, s.whoDecides) })} · <a className="link" href={s.legalBasis.url} target="_blank" rel="noreferrer">{ladderText(m.ladder, s.legalBasis.text)}</a></p>
                  {s.note && <p className="mt-1.5 text-[13px] text-ink-2">{ladderText(m.ladder, s.note)}</p>}
                  {s.candidates.length > 0 && (
                    <ul className="mt-2.5 space-y-3">
                      {s.candidates.slice(0, 8).map((c) => (
                        <li key={c.pack.vnr} className="text-sm">
                          <Link href={`/app/pack/${c.pack.vnr}`} className="font-semibold hover:text-ice hover:underline">{c.pack.name} {c.pack.strength}</Link>{" "}
                          <span className="text-[13px] text-ink-2">{c.pack.form} · {c.pack.sizeText} · <span className="tnum">VNR {c.pack.vnr}</span></span>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">{c.rules.map((r) => <Badge key={r.id} pass={r.pass} title={r.detail}>{r.id} {ladderText(m.ladder, r.label)}</Badge>)}</div>
                          {c.rules.every((r) => r.pass) && c.manualChecks.length > 0 && (
                            <ul className="mt-1.5 list-outside list-disc pl-5 text-[13px] text-ink-2">{c.manualChecks.map((x) => <li key={x}>{ladderText(m.ladder, x)}</li>)}</ul>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {s.step < 4 && s.candidates.length === 0 && <p className="mt-1.5 text-sm text-ink-2">{m.noCand}</p>}
                  {(s.rules ?? []).map((r) => (
                    <blockquote key={r.sourceUrl} className="mt-2 border-l-2 border-line-2 pl-3 text-[13px] text-ink-2">{r.country}: “{r.ruleText}” <a className="link" href={r.sourceUrl} target="_blank" rel="noreferrer">{m.source}</a></blockquote>
                  ))}
                  {s.step === 4 && <p className="mt-1.5 text-[13px] text-ink-2">{m.r10}</p>}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <details className="group border-t border-line">
        <summary className="flex min-h-11 items-center gap-2 text-sm font-semibold">
          <IconChevronRight size={16} aria-hidden="true" className="text-ink-2 transition-transform duration-150 group-open:rotate-90" />{plan.status === "draft" ? m.note : m.noteApproved}
        </summary>
        <pre className="inset mb-3 p-4 font-sans text-[13px] whitespace-pre-wrap">{plan.prescriber_note}</pre>
      </details>
      <div className="border-t border-line pt-4">
        {plan.status === "draft" ? (
          <form action={approvePlan}><input type="hidden" name="plan" value={plan.id} /><SubmitButton>{m.approve} (R7)</SubmitButton></form>
        ) : <p className="note note-ok flex items-center gap-2 font-semibold"><IconCheck size={16} aria-hidden="true" />{m.approved}</p>}
      </div>
    </div>
  );
}
