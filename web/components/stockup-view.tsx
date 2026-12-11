import type { ReactNode } from "react";
import Link from "next/link";
import { IconExternalLink } from "@tabler/icons-react";
import { StaleDataNotice } from "@/components/stale-data-notice";
import { ShowMore } from "@/components/show-more";
import { StockupQty } from "@/components/stockup-qty";
import { Badge, Bars } from "@/components/ui";
import { fill, type Dict, type Lang } from "@/lib/i18n";
import { keepRows } from "@/lib/show-more";
import type { Level, Reason, RunParams, Stockup, StockupItem } from "@/lib/stockup";

// The Swiss stock-up list as a page body (task E6). app/app/stockup/page.tsx loads the data and renders this.
// Every reason links to its source, every quantity shows the R5 result, and the pharmacist approves every order.
// The words come from lib/i18n.ts (`stockup`); the reasons' own text comes with the data, in English, and the page
// passes German data through lib/ch-de.ts localizeStockup.

type T = Dict["stockup"];
type Ctx = { t: T; locale: string; lang?: Lang };

// Colours per risk level. `bars` is the Bars component's own level name, not shown text.
const LEVEL: Record<Level, { bars: string; color: string; tint: string }> = {
  high: { bars: "High", color: "var(--c-high)", tint: "var(--t-high)" },
  watch: { bars: "Watch", color: "var(--c-watch)", tint: "var(--t-watch)" },
  low: { bars: "Low", color: "var(--c-low)", tint: "transparent" },
};

const dateIn = (locale: string) => (iso: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "–";
const pct = (a: number, b: number) => `${Math.round((100 * a) / b)}%`;

/** Puts a node where `{key}` stands in a translated sentence, and fills its other placeholders from `vars`. */
function withNode(s: string, key: string, node: ReactNode, vars: Record<string, string | number> = {}): ReactNode {
  const [before, after = ""] = s.split(`{${key}}`);
  return <>{fill(before, vars)}{node}{fill(after, vars)}</>;
}

export function StockupView({ data, t, locale, lang, words }: { data: Stockup; words: { more: string; fewer: string } } & Ctx) {
  const { run, items } = data;
  const p = run.params;
  const date = dateIn(locale);
  const count = (l: Level) => items.filter((i) => i.risk === l).length;
  const groups: { level: Level; title: string; lead: string }[] = [
    { level: "high", title: t.highTitle, lead: t.highLead },
    { level: "watch", title: t.watchTitle, lead: t.watchLead },
    { level: "low", title: t.lowTitle, lead: t.lowLead },
  ];

  return (
    <div className="mx-auto grid max-w-[1100px] gap-6">
      <header>
        <p className="cap">{fill(t.kicker, { date: date(run.asOf) })}</p>
        <h1 className="display mt-2 text-[40px] sm:text-[56px]">{t.title}</h1>
        <p className="mt-2 max-w-[62ch] text-[16px] text-ink-2">{t.lead}</p>
        <p className="mt-3 max-w-[62ch] font-semibold">{t.approve}</p>
      </header>
      <StaleDataNotice snapshot={p.bwl_last_snapshot} title={t.staleTitle} text={t.stale} locale={locale} />

      <div className="grid gap-3 sm:grid-cols-2">
        {data.pharmacy.demo && (
          <Note title={t.demoTitle}>{withNode(t.demo, "name", <b>{data.pharmacy.name}</b>)}</Note>
        )}
        <Note title={t.mapNoteTitle}>{t.mapNote}</Note>
      </div>

      <div className="flex flex-wrap gap-2" aria-label={t.byRisk}>
        {(["high", "watch", "low"] as Level[]).map((l) => (
          <span key={l} className="chip" style={{ color: LEVEL[l].color, background: LEVEL[l].tint }}>
            <Bars level={LEVEL[l].bars} color={LEVEL[l].color} size={14} />{count(l)} {t.level[l].toLowerCase()}
          </span>
        ))}
        <span className="chip">{fill(t.watched, { n: items.length })}</span>
      </div>

      <Illness p={p} t={t} />

      {groups.map((g) => {
        const list = items.filter((i) => i.risk === g.level);
        if (!list.length) return null;
        // What to act on this week all shows; the calmer groups fold after their first cards.
        const keep = g.level === "high" ? list.length : keepRows(list.length);
        const body = (
          <ShowMore more={list.length - keep} words={words}>
            <ul className="grid gap-3">{list.map((it, i) => <Item key={it.gtin} it={it} t={t} locale={locale} lang={lang} demo={data.pharmacy.demo} fold={i >= keep} />)}</ul>
          </ShowMore>
        );
        return (
          <section key={g.level} aria-labelledby={`h-${g.level}`} className="grid gap-3">
            {g.level === "low" ? (
              <details className="panel p-4 sm:p-5">
                <summary className="cursor-pointer"><h2 id={`h-${g.level}`} className="inline text-[20px] font-semibold">{g.title} ({list.length})</h2>
                  <span className="ml-2 text-[14px] text-ink-2">{g.lead}</span></summary>
                <div className="mt-4">{body}</div>
              </details>
            ) : (
              <>
                <div>
                  <h2 id={`h-${g.level}`} className="text-[22px] font-semibold">{g.title} ({list.length})</h2>
                  <p className="text-[14px] text-ink-2">{g.lead}</p>
                </div>
                {body}
              </>
            )}
          </section>
        );
      })}

      <HowItWorks p={p} t={t} locale={locale} />
    </div>
  );
}

function Note({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="note" className="panel p-4 text-[14px]" style={{ boxShadow: "inset 0 0 0 1px var(--c-watch)" }}>
      <p className="cap" style={{ color: "var(--c-watch)" }}>{title}</p>
      <p className="mt-1">{children}</p>
    </div>
  );
}

function Source({ url, label, t }: { url: string; label: string; t: T }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] text-ink-2 underline underline-offset-2 hover:text-ink">
      {label}<IconExternalLink size={13} aria-hidden="true" /><span className="sr-only">{t.newTab}</span>
    </a>
  );
}

function ReasonLine({ r, t }: { r: Reason; t: T }) {
  return (
    <li className="grid gap-1 sm:grid-cols-[130px_1fr] sm:gap-3">
      <span className="cap pt-0.5">{(t.reason as Record<string, string>)[r.type] ?? r.type}</span>
      <span>{r.text} <Source url={r.source_url} label={r.source_label} t={t} /></span>
    </li>
  );
}

function Item({ it, t, locale, lang, demo, fold }: { it: StockupItem; demo: boolean; fold?: boolean } & Ctx) {
  const lv = LEVEL[it.risk];
  const date = dateIn(locale);
  const s = it.suggestion;
  return (
    <li className="panel grid gap-3 p-4 sm:p-5" data-fold={fold ? "" : undefined} style={{ boxShadow: `inset 3px 0 0 0 ${lv.color}, inset 0 0 0 1px var(--line)` }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[17px] font-semibold">{it.name}</h3>
          <p className="text-[13px] text-ink-2">
            {[it.packSize, it.holder, `GTIN ${it.gtin}`, it.atc].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="chip" style={{ color: lv.color, background: lv.tint }}><Bars level={lv.bars} color={lv.color} size={14} />{t.level[it.risk]}</span>
          {it.kind && <span className="chip">{t.kind[it.kind]}</span>}
        </div>
      </div>

      <dl className="grid gap-x-6 gap-y-1 text-[14px] sm:grid-cols-4">
        <Fact k={t.orderBy} v={it.orderBy ? date(it.orderBy) : "–"} strong={!!it.orderBy && it.risk !== "low"} />
        <Fact k={t.shelf} v={it.shelfStatus ? (t.status as Record<string, string>)[it.shelfStatus] ?? it.shelfStatus : "–"} />
        <Fact k={t.stockMonth} v={`${it.onHand ?? "?"} / ${it.monthlyUnits ?? t.unknown}`} />
        <Fact k={t.bwlRank} v={it.reportedShort ? t.onList : it.supplierRank ? `${it.supplierRank}` : t.notCovered} />
      </dl>

      {it.reasons.length > 0 && <ul className="grid gap-2 text-[14px]">{it.reasons.map((r, i) => <ReasonLine key={i} r={r} t={t} />)}</ul>}
      {(it.supplierNote || it.shelfNote) && (
        <div className="grid gap-1 text-[13px] text-ink-2">
          {it.supplierNote && <p>{it.supplierNote}</p>}
          {it.shelfNote && <p>{it.shelfNote}</p>}
        </div>
      )}

      <div className="rule grid gap-2 pt-3 text-[14px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">
            {s.kind === "draft" ? fill(t.suggested, { n: s.units }) : s.kind === "blocked" ? t.suggestedNone : s.kind === "pharmacist" ? t.suggestedYou : t.suggestedZero}
          </span>
          {/* The rule's detail is a whole sentence: it wraps, or the list scrolls sideways on a phone. */}
          {"rule" in s && <Badge pass={s.rule.pass} title={s.rule.detail} className="max-w-full whitespace-normal">R5 {s.rule.detail}</Badge>}
          <span className="text-ink-2">{s.text}</span>
        </div>
        {demo && s.kind === "draft" && <p className="text-[13px] text-ink-2">{t.sampleQty}</p>}
        {(s.kind === "draft" || s.kind === "pharmacist") && (
          <StockupQty uplift={it.uplift} onHand={it.onHand} monthlyUnits={it.monthlyUnits} initial={s.units} text={{ label: t.qty, ok: t.qtyOk, max: t.qtyMax }} german={lang === "de"} />
        )}
        <Alternative it={it} t={t} />
        <Link href={`/app/stockup/${it.gtin}`} className="link w-fit font-semibold">{t.planLink}</Link>
      </div>
    </li>
  );
}

function Fact({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div><dt className="cap">{k}</dt><dd className={`tnum ${strong ? "font-semibold" : ""}`}>{v}</dd></div>
  );
}

function Alternative({ it, t }: { it: StockupItem; t: T }) {
  if (it.alternativeAvailable && it.alternative) {
    const a = it.alternative;
    const pack = <span className="text-ink">{a.name}{a.pack_size ? `, ${a.pack_size}` : ""}</span>;
    return <p className="text-[13px] text-ink-2">{withNode(t.altAvailable, "pack", pack, { holder: a.holder ?? "" })}</p>;
  }
  if (it.alternativeAvailable === false) return <p className="text-[13px] text-ink-2">{t.altNone}</p>;
  return <p className="text-[13px] text-ink-2">{t.altUnchecked}</p>;
}

function Illness({ p, t }: { p: RunParams; t: T }) {
  const ill = p.illness.pathogens;
  const order = ["flu", "covid", "rsv"].filter((k) => ill[k]);
  const name = (k: string) => (t.pathogen as Record<string, string>)[k] ?? k;
  const forecastFor = (cats: string[]) => {
    const mix = new Set(cats.flatMap((c) => Object.keys(p.categories[c]?.mix ?? {})));
    if (!mix.size) return t.noSeries;
    return [...mix].filter((k) => ill[k]).map((k) => `${name(k)} ×${ill[k].ratio_used}`).join(", ");
  };
  return (
    <section aria-labelledby="h-ill" className="panel grid gap-4 p-4 sm:p-5">
      <div>
        <h2 id="h-ill" className="text-[20px] font-semibold">{t.illTitle}</h2>
        <p className="text-[14px] text-ink-2">{t.illLead}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {order.map((k) => {
          const v = ill[k];
          return (
            <div key={k} className="rounded-[12px] p-3 shadow-[inset_0_0_0_1px_var(--line)]">
              <p className="cap">{name(k)}</p>
              <p className="tnum mt-1 text-[22px] font-semibold">×{v.ratio_used}</p>
              <p className="text-[13px] text-ink-2">
                {fill(t.cases, { a: v.cases_prev_2w ?? "?", b: v.cases_last_2w, unit: v.unit, week: v.week })}{" "}
                {v.validated ? fill(t.fourWeeks, { r: v.ratio_4w ?? "?" }) : t.held}
              </p>
              {k === "covid" && <p className="text-[13px] text-ink-2">{t.covidWeak}</p>}
              <Source url={v.source_url} label={t.bagData} t={t} />
            </div>
          );
        })}
      </div>
      <div>
        <h3 className="text-[16px] font-semibold">{t.mapTitle} <span className="chip ml-1" style={{ color: "var(--c-watch)" }}>{t.mapDraft}</span></h3>
        <table className="mt-2 w-full text-left text-[14px]">
          <thead><tr className="text-ink-2"><th className="py-1 pr-3 font-normal">{t.colWave}</th><th className="py-1 pr-3 font-normal">{t.colMedicines}</th><th className="py-1 font-normal">{t.colWeek}</th></tr></thead>
          <tbody>
            {p.illness_map.map((m) => (
              <tr key={m.wave} className="border-t border-line align-top">
                <td className="py-2 pr-3">{m.wave}</td><td className="py-2 pr-3">{m.medicines}</td><td className="tnum py-2">{forecastFor(m.categories)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function HowItWorks({ p, t, locale }: { p: RunParams } & Ctx) {
  const r = p.cutoffs.band_rates;
  const date = dateIn(locale);
  const supplier = {
    substances: p.substances, high: pct(...r.high), rankHigh: p.cutoffs.rank_high, watch: pct(...r.watch),
    from: p.cutoffs.rank_high + 1, to: p.cutoffs.rank_watch, all: pct(...r.all),
  };
  return (
    <section aria-labelledby="h-how" className="panel grid gap-3 p-4 text-[14px] sm:p-5">
      <h2 id="h-how" className="text-[20px] font-semibold">{t.howTitle}</h2>
      <ul className="grid list-disc gap-2 pl-5">
        <li>
          <b>{t.supplierTitle}</b> {fill(t.supplier, supplier)}{" "}
          <Source url={p.bwl_source} label={fill(t.bwlData, { date: date(p.bwl_last_snapshot) })} t={t} />
        </li>
        <li>
          <b>{t.howLongTitle}</b> {t.howLong}
        </li>
        <li>
          <b>{t.runOutTitle}</b> {t.runOut}{" "}
          <Source url={p.illness.pathogens.flu?.source_url ?? "https://idd.bag.admin.ch/"} label={fill(t.bagVersion, { v: p.illness.data_version })} t={t} />
        </li>
        <li>
          <b>{t.altTitle}</b> {t.alt} <Source url={p.register_source} label={fill(t.register, { date: date(p.register_date) })} t={t} />
        </li>
        <li>
          <b>{t.notUsedTitle}</b> {t.notUsed}
        </li>
      </ul>
    </section>
  );
}
