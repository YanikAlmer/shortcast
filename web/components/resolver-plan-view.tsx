import type { ReactNode } from "react";
import Link from "next/link";
import { IconArrowLeft, IconExternalLink } from "@tabler/icons-react";
import { ResolverDecision } from "@/components/resolver-decision";
import { StaleDataNotice } from "@/components/stale-data-notice";
import { fill, type Dict } from "@/lib/i18n";
import type { PlanPack, PlanPage, PlanQuote, PlanStep, ResolverPlan } from "@/lib/resolver-plan";

// The resolver's plan for one short Swiss pack (ARC-75). app/app/stockup/[gtin]/page.tsx loads it and renders this.
// Everything from the plan is rendered as text, never as HTML; links come only as http(s) (lib/resolver-plan.ts).
// The plan's own notes and quotes stay in their language; the page's words come from lib/i18n.ts (`resolver`).

type T = Dict["resolver"];
type Ctx = { t: T; locale: string };

const dateIn = (locale: string, iso: string) => {
  const d = /^\d{4}-\d{2}-\d{2}/.test(iso) ? new Date(`${iso.slice(0, 10)}T00:00:00Z`) : null;
  return d && !isNaN(+d) ? d.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : iso;
};
const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 100)} %`);

function withNode(s: string, key: string, node: ReactNode): ReactNode {
  const [before, after = ""] = s.split(`{${key}}`);
  return <>{before}{node}{after}</>;
}

function Ext({ href, children, t }: { href: string | null; children: ReactNode; t: T }) {
  if (!href) return <span>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="link break-words">
      {children}<IconExternalLink size={13} aria-hidden="true" className="ml-1 inline align-[-1px]" /><span className="sr-only"> {t.newTab}</span>
    </a>
  );
}

function Shell({ t, children }: { t: T; children: ReactNode }) {
  return (
    <div className="mx-auto grid max-w-[900px] gap-6">
      <Link href="/app/stockup" className="link inline-flex w-fit items-center gap-1.5 text-[14px]"><IconArrowLeft size={16} aria-hidden="true" />{t.back}</Link>
      {children}
    </div>
  );
}

function Notice({ title, children, tone = "watch" }: { title: string; children: ReactNode; tone?: "watch" | "high" }) {
  const c = tone === "high" ? "var(--c-high)" : "var(--c-watch)";
  return (
    <div role="note" className="panel p-4 text-[14px]" style={{ boxShadow: `inset 0 0 0 1px ${c}` }}>
      <p className="cap" style={{ color: c }}>{title}</p>
      <div className="mt-1 grid gap-1">{children}</div>
    </div>
  );
}

/** `patients` is the step after the decision (ARC-110, app/app/stockup/[gtin]/patients-panel.tsx), rendered by the page. */
export function ResolverPlanView({ page, gtin, patientMessage, patients, t, locale }: { page: PlanPage; gtin: string; patientMessage: string; patients?: ReactNode } & Ctx) {
  if (page.state === "not_published" || page.state === "no_pharmacy" || page.state === "no_plan") {
    const title = page.state === "no_plan" ? t.noPlanTitle : t.notPublishedTitle;
    const text = page.state === "no_plan" ? t.noPlan : page.state === "no_pharmacy" ? t.noPharmacy : t.notPublished;
    return (
      <Shell t={t}>
        <header>
          <h1 className="display text-[36px]">{t.title}</h1>
          <p className="mt-2 text-[15px] text-ink-2">
            {page.state === "no_plan" && page.pack ? `${page.pack.name}${page.pack.packSize ? `, ${page.pack.packSize}` : ""} · ` : ""}GTIN {gtin}
          </p>
        </header>
        <div className="panel p-4 sm:p-5">
          <h2 className="text-[20px] font-semibold">{title}</h2>
          <p className="mt-1 text-ink-2">{text}</p>
        </div>
      </Shell>
    );
  }
  if (page.state === "failed") {
    return (
      <Shell t={t}>
        <header><h1 className="display text-[36px]">{t.title}</h1><p className="mt-2 text-[15px] text-ink-2">GTIN {gtin}</p></header>
        <Notice title={t.failedTitle} tone="high">
          <p>{fill(t.failed, { run: page.run.id, date: dateIn(locale, page.run.asOf) })}</p>
          <pre className="mt-1 whitespace-pre-wrap break-words text-[13px]">{page.error || "–"}</pre>
        </Notice>
      </Shell>
    );
  }

  const { plan, run, pharmacy, decision, interventions } = page;
  return (
    <Shell t={t}>
      <header>
        <p className="cap">{fill(t.kicker, { date: dateIn(locale, plan.bwl.snapshot || run.asOf) })}</p>
        <h1 className="mt-2 text-[28px] font-semibold leading-tight sm:text-[34px]">{plan.pack.name}</h1>
        <p className="mt-1 text-[14px] text-ink-2">{[plan.pack.packSize, plan.pack.holder, `GTIN ${plan.pack.gtin}`].filter(Boolean).join(" · ")}</p>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-[14px] sm:grid-cols-5">
          {([[t.substance, plan.pack.substance], [t.atc, plan.pack.atc], [t.strength, plan.pack.strength], [t.form, plan.pack.form], [t.category, plan.pack.dispensingCategory]] as const).map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="cap">{k}</dt><dd className="break-words">{v || "–"}</dd>
              {/* where the strength comes from (ARC-128): a parsed number is not stated as a fact */}
              {k === t.strength && v && strengthFrom(t, plan.pack.strengthSource) && <dd className="text-[12px] text-ink-2">{strengthFrom(t, plan.pack.strengthSource)}</dd>}
            </div>
          ))}
        </dl>
        {plan.pack.declared && <p className="mt-2 text-[13px] text-ink-2"><span className="cap">{t.declared}: </span>{plan.pack.declared}</p>}
      </header>
      <StaleDataNotice snapshot={plan.bwl.snapshot || run.asOf} title={t.staleTitle} text={t.stale} locale={locale} />

      <Notice title={t.draftTitle}>
        <p className="font-semibold">{t.draft}</p>
        <p>{t.notVerified}</p>
        <p className="font-semibold">{t.nothingSent}</p>
        {plan.ladderNote && <p className="text-ink-2">{plan.ladderNote}</p>}
      </Notice>
      {pharmacy.demo && <Notice title={t.demoTitle}><p>{withNode(t.demo, "name", <b>{pharmacy.name}</b>)}</p></Notice>}
      {/* The publish job plans every watched pack; most have no BWL report (resolver/publish.py). */}
      {plan.bwl.status === "not_listed" && <Notice title={t.notListedTitle}><p>{t.notListed}</p></Notice>}
      {plan.narcotic && (
        <Notice title={t.narcoticTitle} tone="high">
          {plan.narcotic.note && <p>{plan.narcotic.note}</p>}
          {!plan.narcotic.confirmed && <p className="text-ink-2">{t.narcoticDraft}</p>}
        </Notice>
      )}

      <Bwl plan={plan} t={t} locale={locale} />

      <section aria-labelledby="steps" className="grid gap-3">
        <h2 id="steps" className="text-[22px] font-semibold">{t.stepsTitle}</h2>
        {plan.steps.length
          ? <ol className="grid gap-3">{plan.steps.map((s, i) => <Step key={i} n={i + 1} s={s} t={t} locale={locale} />)}</ol>
          : <p className="panel p-4 text-ink-2">{t.noSteps}</p>}
      </section>

      <section aria-labelledby="prescriber" className="panel grid gap-2 p-4 sm:p-5">
        <h2 id="prescriber" className="text-[20px] font-semibold">{t.prescriberTitle}</h2>
        <p className="text-[14px] text-ink-2">{plan.prescriberNote.purpose ? t.purpose[plan.prescriberNote.purpose] : "–"} · {t.draftNotSent}</p>
        <p className="whitespace-pre-line rounded-[10px] bg-raise p-3 text-[15px]">{plan.prescriberNote.text || t.noNote}</p>
      </section>

      <section aria-labelledby="patient" className="panel grid gap-2 p-4 sm:p-5">
        <h2 id="patient" className="text-[20px] font-semibold">{t.patientTitle}</h2>
        {plan.patientScript && patientMessage ? (
          <>
            <p className="text-[14px] text-ink-2">{fill(t.patientLead, { key: t.scriptName[plan.patientScript] })}</p>
            <p className="rounded-[10px] bg-raise p-3 text-[15px]">{patientMessage}</p>
          </>
        ) : <p className="text-ink-2">{t.noScript}</p>}
        {plan.patientScriptPrecondition && (
          <p className="text-[14px]"><span className="font-semibold">{t.precondition}: </span><span>{plan.patientScriptPrecondition}</span></p>
        )}
      </section>

      {plan.manualChecks.length > 0 && (
        <section aria-labelledby="manual" className="panel grid gap-3 p-4 sm:p-5">
          <div>
            <h2 id="manual" className="text-[20px] font-semibold">{t.manualTitle}</h2>
            <p className="text-[14px] text-ink-2">{t.manualLead}</p>
          </div>
          <ul className="grid gap-3 text-[14px]">
            {plan.manualChecks.map((m, i) => (
              <li key={i} className="grid gap-1">
                {m.page && <Ext href={m.page} t={t}>{t.openPage}: {new URL(m.page).hostname}</Ext>}
                {m.lookFor && <p>{fill(t.lookFor, { x: m.lookFor })}</p>}
                {m.why && <p className="text-ink-2">{m.why}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {interventions.length > 0 && (
        <details className="panel p-4 text-[14px] sm:p-5">
          <summary className="cursor-pointer font-semibold">{fill(t.rulesTitle, { n: interventions.length })}</summary>
          <p className="mt-2 text-ink-2">{t.rulesLead}</p>
          <ul className="mt-2 grid gap-1">{interventions.map((x, i) => <li key={i}><code>{x.rule}</code> {x.where}: {x.what}</li>)}</ul>
        </details>
      )}

      <ResolverDecision key={run.id} gtin={gtin} runId={run.id} decision={decision} t={t} locale={locale} />

      {patients}

      <p className="text-[13px] text-ink-2">{fill(t.run, { run: run.id, mode: (t.modes as Record<string, string>)[run.mode] ?? run.mode, date: dateIn(locale, run.createdAt) })}</p>
    </Shell>
  );
}

function Bwl({ plan, t, locale }: { plan: ResolverPlan } & Ctx) {
  const b = plan.bwl;
  const status = (t.bwlStatus as Record<string, string>)[b.status] ?? b.status;
  return (
    <section aria-labelledby="bwl" className="panel grid gap-2 p-4 sm:p-5">
      <h2 id="bwl" className="text-[20px] font-semibold">{t.bwlTitle}</h2>
      <p className="text-[16px] font-semibold">{status || "–"}{b.since ? ` · ${fill(b.status === "announced" ? t.from : t.since, { date: dateIn(locale, b.since) })}` : ""}</p>
      {b.expectedEndNote && <p className="text-[14px] text-ink-2">{b.expectedEndNote}</p>}
      {b.lastListed && <p className="text-[14px] text-ink-2">{fill(t.lastListed, { date: dateIn(locale, b.lastListed) })}</p>}
      {b.remark && (
        <div className="text-[14px]">
          <p className="cap">{t.remark}</p>
          <blockquote className="mt-1 border-l-2 pl-3 italic" style={{ borderColor: "var(--line-2)" }}>«{b.remark}»</blockquote>
        </div>
      )}
      <p className="text-[13px]">
        <span className="text-ink-2">{t.source}: </span>
        <Ext href={b.sourceUrl} t={t}>{fill(t.snapshot, { date: dateIn(locale, b.snapshot) })}</Ext>
      </p>
      {plan.forecast && (
        <div className="rule grid gap-1 pt-2 text-[14px]">
          <p className="cap">{plan.forecast.text ? t.datesTitle : t.forecastTitle}</p>
          {plan.forecast.text
            ? <p>{plan.forecast.text} <span className="text-ink-2">{fill(t.datesCounted, { date: dateIn(locale, plan.forecast.countedFrom) })}</span></p>
            : <p>{fill(t.forecast, { a: pct(plan.forecast.in30), b: pct(plan.forecast.in90), date: dateIn(locale, plan.forecast.countedFrom) })}</p>}
          {plan.forecast.note && <p className="text-ink-2">{plan.forecast.note}</p>}
          {plan.forecast.accuracy && <details className="text-[13px] text-ink-2"><summary className="cursor-pointer">{plan.forecast.text ? t.datesBacktest : t.backtest}</summary><p className="mt-1">{plan.forecast.accuracy}</p></details>}
        </div>
      )}
    </section>
  );
}

function Step({ n, s, t, locale }: { n: number; s: PlanStep } & Ctx) {
  const title = s.kind ? t.kind[s.kind] : fill(t.unknownKind, { kind: s.rawKind || "?" });
  return (
    <li className="panel grid gap-3 p-4 sm:p-5" style={{ boxShadow: "inset 3px 0 0 0 var(--ice, var(--line-2)), inset 0 0 0 1px var(--line)" }}>
      <h3 className="text-[17px] font-semibold"><span className="tnum text-ink-2">{n}. </span>{title}</h3>
      {s.note && <p className="text-[15px]">{s.note}</p>}
      {s.packs.length > 0 && (
        <div>
          <p className="cap">
            {t.packs}
            {s.total != null && s.total > s.packs.length && <span className="ml-2 normal-case text-ink-2">{fill(t.shownOf, { shown: s.packs.length, total: s.total })}</span>}
          </p>
          <ul className="mt-1 grid gap-1.5 text-[14px]">{s.packs.map((p) => <PackLine key={p.gtin || p.name} p={p} />)}</ul>
        </div>
      )}
      {s.listEntry && (
        <p className="text-[14px]">
          <span className="cap">{t.listEntry}: </span><span className="font-semibold">{s.listEntry}</span>
          {s.listSource && <> · <Ext href={s.listSource.url} t={t}>{s.listSource.label}</Ext>{s.listSource.date ? ` (${dateIn(locale, s.listSource.date)})` : ""}</>}
        </p>
      )}
      {s.quotes.length > 0 && <Quotes label={t.quoted} qs={s.quotes} t={t} locale={locale} />}
      {s.basis.length > 0 && <Quotes label={t.basis} qs={s.basis.filter((b) => !s.quotes.some((q) => q.quote === b.quote))} t={t} locale={locale} />}
      {s.flags.length > 0 && (
        <ul className="grid gap-1 text-[14px]">
          {s.flags.map((f) => <li key={f} className="rounded-[8px] px-2 py-1" style={{ background: "var(--t-watch)" }}>{t.flag[f]}</li>)}
        </ul>
      )}
      {s.manualCheck && (
        <p className="text-[14px]">
          <span className="cap">{t.checkByHand}: </span>
          {s.manualCheck.page ? <Ext href={s.manualCheck.page} t={t}>{new URL(s.manualCheck.page).hostname}</Ext> : null}
          {s.manualCheck.lookFor && <span> · {fill(t.lookFor, { x: s.manualCheck.lookFor })}</span>}
        </p>
      )}
      <p className="text-[13px] text-ink-2">{t.restsOnLabel}: {s.kind ? t.restsOn[s.kind] : t.restsOnUnknown}</p>
    </li>
  );
}

function strengthFrom(t: T, source: string): string | null {
  return (t.strengthFrom as Record<string, string>)[source] ?? null;
}

function PackLine({ p }: { p: PlanPack }) {
  return (
    <li className="min-w-0">
      <span className="font-semibold">{p.name}</span>
      <span className="text-ink-2">{[p.packSize, p.holder, p.gtin && `GTIN ${p.gtin}`].filter(Boolean).map((x) => ` · ${x}`).join("")}</span>
    </li>
  );
}

function Quotes({ label, qs, t, locale }: { label: string; qs: PlanQuote[] } & Ctx) {
  if (!qs.length) return null;
  return (
    <div className="grid gap-2">
      <p className="cap">{label}</p>
      {qs.map((q, i) => (
        <div key={i} className="grid gap-1 text-[14px]">
          <blockquote className="border-l-2 pl-3 italic" style={{ borderColor: "var(--line-2)" }}>«{q.quote}»</blockquote>
          <p className="text-[13px]">
            <span className="text-ink-2">{t.source}: </span>
            <Ext href={q.url} t={t}>{q.where || q.url || "–"}</Ext>
            <span className="text-ink-2">{[q.publisher, q.date && dateIn(locale, q.date)].filter(Boolean).map((x) => ` · ${x}`).join("")}</span>
          </p>
        </div>
      ))}
    </div>
  );
}
