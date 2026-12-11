import { IconExternalLink, IconInfoCircle, IconTrendingUp } from "@tabler/icons-react";
import { explainPack } from "@/app/actions";
import { ExplainButton } from "@/components/explain-button";
import { Badge, Bars } from "@/components/ui";
import type { IllnessRow } from "@/lib/data";
import { fallbackKind, type Facts } from "@/lib/explain";
import type { StoredExplanation } from "@/lib/explain-store";
import { fill, type Dict } from "@/lib/i18n";
import { HORIZON_DAYS, LEAD_DAYS, waveFigure, waveRatios, type SellOut, type Status } from "@/lib/surge";

// The pharmacy's own stock against the illness wave: the stock block on a medicine's page, the wave behind the
// order list, and the explanation Claude writes for one row (numbers filled in and checked by code).

const SHOWN = ["flu", "covid", "rsv"];

// A status is a colour, the rain bars and the words, never the colour alone.
const TONE: Record<Status, { level: string; color: string }> = {
  "order now": { level: "Critical", color: "var(--c-critical)" },
  "order this week": { level: "Watch", color: "var(--c-watch)" },
  ok: { level: "Low", color: "var(--c-low)" },
  "short at supplier": { level: "High", color: "var(--c-violet)" },
};

export function StatusTag({ status, label }: { status: Status; label: string }) {
  const tone = TONE[status];
  return <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold whitespace-nowrap" style={{ color: tone.color }}><Bars level={tone.level} color={tone.color} size={13} />{label}</span>;
}

/** The illness wave behind every sell-out date, with THL's own rows as the citation (rule R1). */
export function Wave({ national, county, t, pathogens, date }: {
  national: IllnessRow[]; county: IllnessRow[]; t: Dict["w"]["order"]; pathogens: Dict["pathogen"]; date: (d: Date | string) => string;
}) {
  const rows = SHOWN.map((p) => national.find((r) => r.pathogen === p)).filter(Boolean) as IllnessRow[];
  if (!rows.length) return null;
  const local = new Map(county.map((r) => [r.pathogen, r]));
  const first = rows[0];
  // Same rule as the sell-out maths (lib/data.ts illness()): an ended window moves no stock, so no multiplier shows.
  const { stale } = waveRatios(national, new Date().toISOString().slice(0, 10));
  return (
    <section aria-labelledby="wave-h" className="panel p-4 sm:p-5">
      <h2 id="wave-h" className="display">{t.waveTitle}</h2>
      <p className="mt-0.5 text-[13px] text-ink-2">{fill(t.waveLead, { date: date(first.fetched_at), from: date(first.forecast_start), to: date(first.forecast_end) })}</p>
      {stale ? <p className="note note-warn mt-3 text-[13px]">{fill(t.waveOld, { date: date(first.forecast_end) })}</p> : (
      <ul className="mt-3 grid grid-cols-1 gap-x-6 sm:grid-cols-3">
        {rows.map((r) => {
          const c = local.get(r.pathogen);
          const moves = r.ratio_used > 1;
          const hot = r.surge_alert && moves;
          const [level, color, word] = hot ? ["Critical", "var(--c-critical)", t.surge] : moves ? ["Watch", "var(--c-watch)", t.rising] : ["Low", "var(--c-low)", t.flat];
          const fig = waveFigure(r);
          return (
            <li key={r.pathogen} className="border-t border-line py-3 sm:border-t-0 sm:border-l sm:py-0 sm:pl-6 sm:first:border-l-0 sm:first:pl-0">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[15px] font-semibold">{pathogens[r.pathogen]}</span>
                <span className="inline-flex items-center gap-1 text-[13px] font-semibold" style={{ color }}><Bars level={level} color={color} size={13} />{word}</span>
              </div>
              <div className="figure mt-1.5 text-[34px]" style={{ color: moves ? color : undefined }}>×{fig.used}</div>
              <div className="tnum mt-1 text-[13px]">{fill(t.cases, { a: r.cases_prev_2w ?? "?", b: r.cases_last_2w })}</div>
              {(fig.predicted || !r.validated) && (
                <div className="text-[13px] text-ink-2">{fig.predicted && `${fill(t.predicted, { r: fig.predicted })} `}{r.validated ? t.flatSmall : t.flatUnval}</div>
              )}
              {r.pathogen === "covid" && r.backtest && <div className="text-[13px] text-ink-2">{fill(t.covidWeak, { a: r.backtest.caught, b: r.backtest.surge_events })}</div>}
              {c && <div className="tnum text-[13px] text-ink-2">{c.region}: {fill(t.cases, { a: c.cases_prev_2w ?? "?", b: c.cases_last_2w })}</div>}
            </li>
          );
        })}
      </ul>
      )}
      <details className="rule mt-3 text-[13px] text-ink-2">
        <summary className="link inline-flex min-h-11 items-center">{t.thlRows}</summary>
        {rows.map((r) => <pre key={r.pathogen} className="inset mb-2 overflow-x-auto p-3 font-mono text-xs whitespace-pre-wrap text-ink">{r.quote}</pre>)}
        <p className="max-w-[80ch]">
          {t.ratioNote} <a className="link inline-flex items-center gap-1" href={first.source_url} target="_blank" rel="noreferrer">THL<IconExternalLink size={13} aria-hidden="true" /></a>
        </p>
      </details>
    </section>
  );
}

function SentenceSources({ ids, facts }: { ids: string[]; facts: Facts }) {
  const used = ids.map((id) => facts[id]).filter(Boolean);
  const links = [...new Map(used.filter((f) => f.source?.url).map((f) => [f.source!.url!, f.source!.title])).entries()];
  const tip = used.map((f) => `${f.label}: ${f.value}`).join("\n");
  return (
    <span className="text-xs whitespace-nowrap">
      {links.map(([url, title]) => <a key={url} href={url} target="_blank" rel="noreferrer" title={title} className="link ml-1">THL</a>)}
      <span title={tip} role="img" aria-label={tip.replaceAll("\n", "; ")} className="ml-1 inline-flex cursor-help align-[-3px] text-ink-3">
        <IconInfoCircle size={15} aria-hidden="true" />
      </span>
    </span>
  );
}

/** The reason for one recommendation: the plain calculation first; Claude's sentences on request, each traceable to its facts. */
export function WhyBlock({ vnr, facts, explanation, rationale, back = "pack", t }: {
  vnr: string; facts: Facts; explanation: StoredExplanation | null; rationale: string; back?: "pack" | "order"; t: Dict["w"]["med"];
}) {
  const form = (label: string) => (
    <form action={explainPack} className="mt-3">
      <input type="hidden" name="vnr" value={vnr} />
      <input type="hidden" name="back" value={back} />
      <ExplainButton label={label} />
    </form>
  );
  if (!explanation) {
    return (
      <div className="text-sm">
        <p className="max-w-[80ch]">{rationale}</p>
        {form(t.explain)}
        <p className="mt-2 max-w-[75ch] text-[13px] text-ink-2">{t.explainNote}</p>
      </div>
    );
  }
  if (explanation.path === "fallback" || !explanation.sentences) {
    return (
      <div className="text-sm">
        <p className="max-w-[80ch]">{rationale}</p>
        <p className="note note-warn mt-2 text-[13px]">{{ noModel: t.explainNoModel, check: t.explainFailed, noAnswer: t.explainNoAnswer }[fallbackKind(explanation.reason)]}</p>
        {form(t.explainAgain)}
      </div>
    );
  }
  return (
    <div className="text-sm">
      <ol className="max-w-[80ch] space-y-1.5">
        {explanation.sentences.map((s, i) => <li key={i}>{s.text} <SentenceSources ids={s.facts} facts={facts} /></li>)}
      </ol>
      <p className="mt-2 text-[13px] text-ink-2">{t.explainBy}</p>
      <details className="text-[13px] text-ink-2">
        <summary className="link inline-flex min-h-11 items-center">{t.explainFacts}</summary>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px]">
            <tbody>
              {Object.entries(facts).map(([id, f]) => (
                <tr key={id} className="border-t border-line align-top">
                  <td className="py-1 pr-3 font-mono text-xs">{id}</td><td className="py-1 pr-3">{f.label}</td><td className="tnum py-1 font-semibold text-ink">{f.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** A medicine's page, "Your stock": what is on the shelf, when it runs out, the last day to order and a draft order (rule R5 caps it; rule R7: the pharmacist decides). */
export function StockBlock({ watched, onHand, monthlyUnits, forecast, quotes, d, date, vnr, why }: {
  watched: boolean; onHand: number | null; monthlyUnits: number | null; forecast: SellOut | null; quotes: IllnessRow[];
  d: Pick<Dict, "stock" | "status" | "pathogen"> & { med: Dict["w"]["med"]; cats: Dict["w"]["order"]["cats"] }; date: (d: string) => string;
  vnr: string; why: { facts: Facts; explanation: StoredExplanation | null } | null;
}) {
  const t = d.stock;
  const early = forecast ? forecast.selloutDate < forecast.selloutDateNormal : false;
  const cell = "flex items-baseline justify-between gap-3 border-t border-line py-2.5 first:border-t-0";
  return (
    <section id="stock" aria-labelledby="stock-h" className="panel scroll-mt-32 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id="stock-h" className="display">{d.med.stock}</h2>
        {forecast && <StatusTag status={forecast.status} label={d.status[forecast.status]} />}
      </div>
      {!watched ? <p className="mt-2 text-sm text-ink-2">{t.notWatched}</p>
        : onHand == null || monthlyUnits == null ? <p className="mt-2 text-sm text-ink-2">{t.missing}</p>
        : (
          <dl className="mt-2 text-sm">
            <div className={cell}><dt className="text-ink-2">{t.onHand}</dt><dd className="figure text-[24px]">{onHand}</dd></div>
            <div className={cell}><dt className="text-ink-2">{t.monthly}</dt><dd className="figure text-[24px]">{monthlyUnits}</dd></div>
            {forecast && (
              <>
                <div className={cell}>
                  <dt className="text-ink-2">{t.empty}</dt>
                  <dd className="text-right">
                    <span className={`tnum block text-[16px] font-semibold ${early ? "text-risk-critical" : ""}`}>{date(forecast.selloutDate)}</span>
                    {forecast.selloutDate !== forecast.selloutDateNormal && <span className="block text-[13px] text-ink-2">{fill(t.usual, { date: date(forecast.selloutDateNormal) })}</span>}
                    <span className="block max-w-[30ch] text-[13px] text-ink-2">{t.assumed}</span>
                  </dd>
                </div>
                <div className={cell}>
                  <dt className="text-ink-2">{forecast.status === "short at supplier" ? t.next : t.orderBy}</dt>
                  <dd className="text-right">
                    {forecast.status === "short at supplier"
                      ? <a href="#instead" className="link flex min-h-11 max-w-[26ch] items-center font-semibold">{t.ladder}</a>
                      : <span className="tnum block text-[16px] font-semibold">{date(forecast.orderBy)}</span>}
                    <span className="block text-[13px] text-ink-2">{fill(t.lead, { n: LEAD_DAYS })}</span>
                  </dd>
                </div>
                <div className={cell}>
                  <dt className="text-ink-2">{t.draft}</dt>
                  <dd className="text-right">
                    <span className="tnum block text-[16px] font-semibold">{fill(t.packs, { n: forecast.suggestedQty })}</span>
                    <span className="mt-1 block"><Badge pass={forecast.cap.pass} title={forecast.cap.detail}>R5 {forecast.cap.label}</Badge></span>
                  </dd>
                </div>
              </>
            )}
          </dl>
        )}
      {forecast && forecast.drivers.length > 0 && (
        <p className="rule mt-1 flex items-start gap-2 pt-3 text-[13px] text-ink-2">
          <IconTrendingUp size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>
            {fill(t.follows, { cat: d.cats[forecast.category], drivers: forecast.drivers.map((x) => `${d.pathogen[x.pathogen]} ×${x.ratio}`).join(", "), n: HORIZON_DAYS })}
            {quotes[0] && <> <a className="link" href={quotes[0].source_url} target="_blank" rel="noreferrer">{t.thl}</a></>}
          </span>
        </p>
      )}
      {forecast && why && (
        <details className="rule group mt-3">
          <summary className="link inline-flex min-h-11 items-center text-sm font-medium">{d.med.evidence}</summary>
          <WhyBlock vnr={vnr} facts={why.facts} explanation={why.explanation} rationale={forecast.rationale} t={d.med} />
        </details>
      )}
    </section>
  );
}
