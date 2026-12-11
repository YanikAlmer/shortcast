import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { IconArrowLeft, IconCheck, IconCoins, IconCreditCard, IconLockOpen, IconWebhook } from "@tabler/icons-react";
import { changeLocations, checkout, clearReferral, setAutoRefill } from "@/app/actions";
import { SubmitButton } from "@/components/pending-button";
import { Button } from "@/components/ui";
import { LiveRefresh } from "@/app/app/pack/[vnr]/live-refresh";
import { creditBackLink } from "@/lib/access";
import { checkoutWaiting, heldUntil, ledgerReason, planLine } from "@/lib/billing-state";
import { AFFILIATE_COOKIE, affiliateCode, MAX_LOCATIONS } from "@/lib/billing-options";
import { zoneOf } from "@/lib/country";
import { DICTS, fill, LOCALE } from "@/lib/i18n";
import { ShowMore } from "@/components/show-more";
import { keepRows } from "@/lib/show-more";
import { availableTrialDays, getLang, pharmacyCountry, plan, requirePharmacy } from "@/lib/session";
import { sql } from "@/lib/sql";

// Plan and credits: what the service costs, what is left, and the two things that can be bought.
// The money runs through CREEM: its hosted checkout takes the payment, its signed webhook unlocks the plan and adds
// the credits, and every movement shows in the history at the bottom. CREEM sends people back to this address
// (?checkout=complete), and a check that ran out of credits lands here with ?need=credits.

export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].w.nav.plan };
}

export default async function Billing({ searchParams }: PageProps<"/app/billing">) {
  const { pharmacy } = await requirePharmacy();
  const [sp, p, lang, { country }, ledger] = await Promise.all([searchParams, plan(pharmacy.id), getLang(), pharmacyCountry(pharmacy.id), sql<{ id: string; delta: number; reason: string; created_at: Date }[]>`
    select id, delta, reason, created_at from credit_ledger where pharmacy_id = ${pharmacy.id} order by created_at desc limit 20`]);
  const d = DICTS[lang], t = d.pay, w = d.w.plan, locale = LOCALE[lang];
  const trialDays = p.paid ? undefined : await availableTrialDays(pharmacy.id);
  const referral = affiliateCode((await cookies()).get(AFFILIATE_COOKIE)?.value);
  const refillEnabled = process.env.CREEM_AUTO_REFILL === "1";
  const [refill] = refillEnabled ? await sql<{ enabled: boolean }[]>`select enabled from billing_auto_refill where pharmacy_id = ${pharmacy.id}` : [];
  // The checkout action needs a CREEM product id for each offer. Without one it can only bounce back with an error, so say so up front.
  const canSubscribe = Boolean(process.env.CREEM_PRODUCT_PHARMACY);
  const canBuyPack = Boolean(process.env.CREEM_PRODUCT_CREDITS);
  const line = planLine(p, w, t.free, locale);
  const steps = [{ Icon: IconCreditCard, text: t.step1 }, { Icon: IconWebhook, text: t.step2 }, { Icon: IconLockOpen, text: t.step3 }];
  // Out of credits: the way back to where the pharmacist was (a medicine's check or patient contact).
  const backTo = creditBackLink(sp);
  const backFields = sp.need === "credits" && backTo ? <>
    {typeof sp.vnr === "string" && <input type="hidden" name="back_vnr" value={sp.vnr} />}
    {sp.from === "patients" && <input type="hidden" name="back_from" value="patients" />}
  </> : null;
  // Back from CREEM: the plan and credits come by webhook a few seconds later, so look again until they are in.
  const now = new Date();
  const waiting = checkoutWaiting(sp, p, ledger, now);
  // While a plan checkout waits for its webhook, a second Subscribe would open a second subscription.
  const planPending = waiting && sp.offer !== "credits";
  const untilTime = heldUntil(sp.until, now).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", timeZone: zoneOf(country, lang) });
  const error = sp.error === "locations" ? w.errLocations : sp.error === "trial" ? w.errTrial : sp.error === "refill" ? w.errRefill
    : sp.error === "portal" ? w.errPortal
    : sp.error === "pending" ? fill(w.errPending, { time: untilTime }) : sp.error ? w.errCheckout : null;
  const field = (id: string, label: string, input: React.ReactNode, cls = "") => <div className={cls}><label htmlFor={id} className="label">{label}</label>{input}</div>;
  const discount = (id: string) => field(id, w.discount, <input id={id} name="discount" maxLength={100} autoComplete="off" spellCheck={false} className="field" />, "min-w-[180px] flex-1");
  const locations = (id: string, value: number) => field(id, w.locations, <input id={id} name="units" type="number" inputMode="numeric" min={1} max={MAX_LOCATIONS} required defaultValue={value} className="field tnum" />, "w-32");

  return (
    <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-5">
      <header>
        <h1 className="display text-[34px] sm:text-[44px]">{w.title}</h1>
        <p className="mt-2 max-w-[62ch] text-[15px] text-ink-2">{w.lead}</p>
      </header>

      <LiveRefresh active={waiting} everyMs={4000} maxTimes={20} />
      {(sp.checkout === "complete" || sp.paid) && <p role="status" className="note note-ok flex items-start gap-2.5"><IconCheck size={18} aria-hidden="true" className="mt-0.5 shrink-0" />{w.okCheckout}</p>}
      {sp.locations === "updated" && <p role="status" className="note note-ok">{w.okLocations}</p>}
      {error && <p role="alert" className="note note-bad">{error}</p>}
      {p.paidCount > 1 && <p role="alert" className="note note-warn">{fill(w.twoPlans, { n: p.paidCount })}</p>}
      {sp.need === "credits" && (
        <p role="status" className={`note ${p.credits < 1 ? "note-warn" : "note-ok"} flex flex-wrap items-center justify-between gap-x-4 gap-y-2`}>
          <span>{p.credits < 1 ? w.need : fill(d.gate.haveCredits, { n: p.credits })}</span>
          {backTo && <Link href={backTo.href} className="link inline-flex min-h-9 items-center gap-1 font-semibold"><IconArrowLeft size={15} aria-hidden="true" />{backTo.to === "patients" ? d.gate.backPatients : w.needBack}</Link>}
        </p>
      )}
      {referral && (
        <form action={clearReferral} className="note flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <span className="flex items-center gap-2"><IconCheck size={16} aria-hidden="true" className="text-ok" />{w.referral}</span><Button variant="ghost" size="sm">{w.clearReferral}</Button>
        </form>
      )}

      <section aria-label={t.balance} className="panel grid grid-cols-1 md:grid-cols-[300px_minmax(0,1fr)]">
        <div className="p-4 sm:p-5">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-2"><IconCoins size={15} aria-hidden="true" />{t.balance}</p>
          <p className="figure mt-1 text-[64px]">{p.credits}</p>
          <p className="mt-2 text-sm text-ink-2">{line}</p>
        </div>
        <div className="border-t border-line p-4 sm:p-5 md:border-t-0 md:border-l">
          <h2 className="text-[13px] font-semibold text-ink-2">{t.how}</h2>
          <ol className="mt-2 flex flex-col gap-2.5">
            {steps.map(({ Icon, text }, i) => (
              <li key={text} className="flex items-center gap-3 text-sm">
                <span className="tile size-9 rounded-[10px]"><Icon size={18} aria-hidden="true" /></span>
                <span><b className="tnum mr-1.5 text-ink-2">{i + 1}</b>{text}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="panel flex flex-col p-4 sm:p-5" aria-labelledby="plan-h">
          <h2 id="plan-h" className="display">{w.subTitle}</h2>
          <p className="mt-1.5 flex items-baseline gap-2"><span className="figure text-[44px]">€49</span><span className="text-sm text-ink-2">{w.subUnit}</span></p>
          <ul className="mt-3 space-y-1.5 text-sm">
            {[w.f1, w.f2, w.f3].map((x) => <li key={x} className="flex items-start gap-2"><IconCheck size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-ok" />{x}</li>)}
          </ul>
          {p.paid ? (
            <>
              <p className="note note-ok mt-4 flex items-start gap-2.5"><IconCheck size={18} aria-hidden="true" className="mt-0.5 shrink-0" /><span>{line}</span></p>
              {p.subscription && p.subscription.units !== p.units && <p className="mt-2 text-sm text-ink-2">{fill(w.nextUnits, { n: p.subscription.units })}</p>}
              {p.subscription?.status === "active" && (
                <form action={changeLocations} className="mt-4 flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-end gap-3">{locations("units-change", p.subscription.units)}<Button variant="ghost">{w.update}</Button></div>
                  <p className="text-[13px] text-ink-2">{w.updateNote}</p>
                </form>
              )}
            </>
          ) : planPending ? (
            <p role="status" className="note mt-4">{w.waitPlan}</p>
          ) : (
            <form action={checkout} className="mt-4 flex flex-1 flex-col gap-3">
              <input type="hidden" name="kind" value="subscription" />{backFields}
              <div className="flex flex-wrap gap-3">{locations("units-new", 1)}{discount("discount-sub")}</div>
              <div className="mt-auto flex flex-wrap gap-2.5 pt-1">
                <SubmitButton disabled={!canSubscribe}><IconCreditCard size={18} aria-hidden="true" />{w.subscribe}</SubmitButton>
                {trialDays && <SubmitButton variant="ghost" name="offer" value="trial" disabled={!canSubscribe}>{fill(w.trial, { n: trialDays })}</SubmitButton>}
              </div>
              {!canSubscribe && <p className="note note-warn text-[13px]">{t.notSetUp}</p>}
              {trialDays && <p className="text-[13px] text-ink-2">{w.trialNote}</p>}
            </form>
          )}
        </section>

        <section className="panel flex flex-col p-4 sm:p-5" aria-labelledby="pack-h">
          <h2 id="pack-h" className="display">{w.packTitle}</h2>
          <p className="mt-1.5 flex items-baseline gap-2"><span className="figure text-[44px]">€19</span><span className="text-sm text-ink-2">{w.packUnit}</span></p>
          <p className="mt-3 max-w-[56ch] text-sm text-ink-2">{w.packLead}</p>
          <form action={checkout} className="mt-4 flex flex-1 flex-col gap-3">
            <input type="hidden" name="kind" value="credits" />{backFields}
            <div className="flex">{discount("discount-pack")}</div>
            <div className="mt-auto pt-1"><SubmitButton variant={p.paid ? "primary" : "ghost"} disabled={!canBuyPack}><IconCoins size={18} aria-hidden="true" />{w.buy}</SubmitButton></div>
            {!canBuyPack && <p className="note note-warn text-[13px]">{t.notSetUp}</p>}
          </form>
          {refillEnabled && (
            <form action={setAutoRefill} className="rule mt-4 flex flex-col gap-2 pt-4">
              <p className="text-[13px] text-ink-2">{w.refillLead} {w.refillNeed}</p>
              <div><Button variant="ghost" size="sm" name="enabled" value={refill?.enabled ? "no" : "yes"} disabled={!refill?.enabled && !pharmacy.creem_customer_id}>{refill?.enabled ? w.refillOff : w.refillOn}</Button></div>
            </form>
          )}
        </section>
      </div>

      <section className="panel overflow-hidden" aria-labelledby="ledger-h">
        <h2 id="ledger-h" className="display px-4 pt-4 pb-3 sm:px-5">{w.ledger}</h2>
        {ledger.length === 0 ? <p className="border-t border-line px-4 py-4 text-sm text-ink-2 sm:px-5">{t.ledgerEmpty}</p> : (
          <ShowMore more={ledger.length - keepRows(ledger.length)} words={d.grid}>
          <div className="overflow-x-auto">
            <table className="tbl min-w-[420px]">
              <thead><tr><th scope="col">{w.when}</th><th scope="col">{w.what}</th><th scope="col" className="text-right">{w.credits}</th></tr></thead>
              <tbody>
                {ledger.map((l, i) => (
                  <tr key={l.id} data-fold={i >= keepRows(ledger.length) ? "" : undefined}>
                    <td className="tnum whitespace-nowrap text-ink-2">{new Date(l.created_at).toLocaleString(locale, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: zoneOf(country, lang) })}</td>
                    <td>{ledgerReason(w.ledgerReasons, l.reason)}</td>
                    <td className={`tnum text-right font-semibold ${l.delta > 0 ? "text-ok" : "text-risk-critical"}`}>{l.delta > 0 ? "+" : "−"}{Math.abs(l.delta)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </ShowMore>
        )}
      </section>
    </div>
  );
}
