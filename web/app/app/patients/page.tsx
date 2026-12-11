import type { Metadata } from "next";
import Link from "next/link";
import { IconCheck, IconChevronRight, IconCoins, IconExternalLink, IconMessage, IconMinus, IconPhone, IconPhoneCall, IconUsers } from "@tabler/icons-react";
import { notifyPatients } from "@/app/app/pack/[vnr]/patients-actions";
import { proposalsFor } from "@/components/shelf/items";
import { SubmitButton } from "@/components/pending-button";
import { Button } from "@/components/ui";
import { needCreditsHref } from "@/lib/access";
import { automaticMode, type NotifyMode } from "@/lib/comms/auto-notify";
import { openCallbacks } from "@/lib/comms/callbacks";
import { config } from "@/lib/comms/config";
import { isDemoNumber } from "@/lib/comms/demo";
import { isScriptStop } from "@/lib/comms/script-rule";
import { COMMS_TEXT } from "@/lib/comms/ui-text";
import { zoneOf } from "@/lib/country";
import { DICTS, fill, LOCALE } from "@/lib/i18n";
import { getLang, pharmacyCountry, plan, requirePharmacy } from "@/lib/session";
import { adminDb } from "@/lib/supabase/admin";
import { markCallbackDone, runNotifyNow, saveNotifyMode, savePharmacyInfo } from "./actions";

// Patients: who is waiting to hear about a medicine, and what the pharmacy is about to tell them.
// First the call backs the assistant promised, then the messages that wait for a yes (nothing leaves before it),
// then how contacting works for this pharmacy.

function Ready({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13.5px] font-semibold ${ok ? "text-ok" : "text-ink-2"}`}>
      {ok ? <IconCheck size={15} aria-hidden="true" /> : <IconMinus size={15} aria-hidden="true" />}{ok ? yes : no}
    </span>
  );
}
const Saved = ({ text }: { text: string }) => <span role="status" className="inline-flex items-center gap-1.5 text-sm font-semibold text-ok"><IconCheck size={16} aria-hidden="true" />{text}</span>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].w.nav.patients };
}

export default async function Patients({ searchParams }: PageProps<"/app/patients">) {
  const { pharmacy } = await requirePharmacy();
  const [lang, q, p, proposals, { country }] = await Promise.all([getLang(), searchParams, plan(pharmacy.id), proposalsFor(pharmacy.id, pharmacy.name), pharmacyCountry(pharmacy.id)]);
  const d = DICTS[lang], w = d.w.patients, c = COMMS_TEXT[lang], t = c.settings, a = c.approve;
  const db = adminDb();
  const [{ data: row }, { data: optins }, callbacks] = await Promise.all([
    db.from("pharmacy").select("notify_mode, whatsapp_line, opening_hours, info").eq("id", pharmacy.id).single(),
    db.from("patient_optin").select("vnr").eq("pharmacy_id", pharmacy.id),
    // Full numbers: read here on the server for the session's pharmacy only, never through the browser's client.
    openCallbacks(db, pharmacy.id),
  ]);
  const mode = (row?.notify_mode ?? "manual") as NotifyMode;
  const env = process.env;
  const callerId = env.ELEVENLABS_PHONE_NUMBER_ID ? env.TWILIO_VOICE_NUMBER : env.TWILIO_CALLER_ID;
  const callsReady = Boolean(env.ELEVENLABS_HEADSUP_AGENT_ID && callerId);
  const textsReady = Boolean(row?.whatsapp_line && env.TWILIO_ACCOUNT_SID);
  const base = (env.PUBLIC_BASE_URL ?? env.APP_URL ?? "").replace(/\/+$/, "");
  const callLink = `${base}/call/${pharmacy.id}`;
  const medicines = new Set((optins ?? []).map((o) => o.vnr)).size;
  const when = (iso: string) => new Date(iso).toLocaleString(LOCALE[lang], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: zoneOf(country, lang) });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h1 className="display text-[34px] sm:text-[44px]">{w.title}</h1>
          <p className="mt-2 max-w-[62ch] text-[15px] text-ink-2">{w.lead}</p>
        </div>
        <p className="inline-flex items-center gap-1.5 text-sm text-ink-2"><IconUsers size={16} aria-hidden="true" />{fill(t.optins, { n: optins?.length ?? 0, m: medicines })}</p>
      </header>

      {q.notified !== undefined && (
        <p role="status" className="note note-ok text-sm">
          {fill(c.panel.result, { n: Number(q.notified) || 0, b: Number(q.blocked) || 0, f: Number(q.failed) || 0, d: Number(q.duplicate) || 0 })}
          {Number(q.demo) > 0 && <> {c.panel.resultDemo}</>}
          {Number(q.unconfigured) > 0 && <> {fill(c.panel.resultNotSent, { n: Number(q.unconfigured) })}</>}
          {typeof q.vnr === "string" && /^\d{4,8}$/.test(q.vnr) && <> <Link href={`/app/pack/${q.vnr}#patients`} className="link font-semibold">{w.open}</Link></>}
          {q.credits === "out" && <> {c.panel.outOfCredits} <Link href={needCreditsHref({ from: "patients" })} className="link font-semibold">{d.ui.getCredits}</Link></>}
          {q.paid === "needed" && <> {c.panel.needPaid} <Link href={needCreditsHref({ from: "patients" })} className="link font-semibold">{d.ui.getCredits}</Link></>}
          {q.country === "other" && <> {fill(c.panel.otherCountry, { codes: config.dialCodes.join(", ") })}</>}
        </p>
      )}

      {isScriptStop(q.refused) && (
        <p role="alert" className="note note-bad text-sm">
          {c.panel.refused} {c.panel.stops[q.refused]}
          {typeof q.vnr === "string" && /^\d{4,8}$/.test(q.vnr) && <> <Link href={`/app/pack/${q.vnr}#patients`} className="link font-semibold">{w.open}</Link></>}
        </p>
      )}

      <section id="callbacks" aria-labelledby="callbacks-h" className="scroll-mt-20">
        <h2 id="callbacks-h" className="display flex items-baseline gap-2">{w.callbacks}{callbacks.length > 0 && <span className="tnum text-ink-2">{callbacks.length}</span>}</h2>
        <p className="mt-1 mb-2.5 max-w-[62ch] text-sm text-ink-2">{w.callbacksLead}</p>
        {q.called === "1" && <p role="status" className="note note-ok mb-2.5 flex items-center gap-2 text-sm"><IconCheck size={16} aria-hidden="true" />{w.cbSaved}</p>}
        {q.called === "gone" && <p role="alert" className="note mb-2.5 text-sm">{w.cbGone}</p>}
        <div className="panel p-4 sm:p-5">
          {callbacks.length === 0 ? <p className="text-[15px] font-semibold">{w.callbacksNone}</p> : (
            <ul className="text-sm">
              {callbacks.map((cb) => (
                <li key={cb.ref} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line py-3 first:border-t-0 first:pt-0">
                  <div className="min-w-0 flex-1 basis-[260px]">
                    <a href={`tel:${cb.phone}`} className="link font-mono text-[15px] font-semibold">{cb.phone}</a>
                    {isDemoNumber(cb.phone) && <span className="chip ml-1.5">{c.panel.demoTag}</span>}
                    <p className="mt-0.5 inline-flex flex-wrap items-center gap-1.5 text-[13px] text-ink-2">
                      {cb.channel === "whatsapp" ? <IconMessage size={14} aria-hidden="true" /> : <IconPhone size={14} aria-hidden="true" />}
                      {cb.source === "heads_up" ? w.cbHeadsUp : w.cbFront} · {cb.channel === "whatsapp" ? c.panel.text : c.panel.call} · {fill(w.cbAsked, { when: when(cb.askedAt) })}
                    </p>
                    {cb.script ? (
                      <p className="mt-0.5">
                        {cb.vnr && <><Link href={`/app/pack/${cb.vnr}#patients`} className="link font-semibold">{cb.product ?? cb.vnr}</Link> · </>}
                        <span className="text-ink-2">{c.scripts[cb.script]}</span>
                      </p>
                    ) : cb.product && <p className="mt-0.5">{fill(w.cbStock, { product: cb.product })}</p>}
                  </div>
                  <form action={markCallbackDone}>
                    <input type="hidden" name="ref" value={cb.ref} />
                    <SubmitButton variant="ghost" size="sm"><IconCheck size={16} aria-hidden="true" />{w.cbDone}</SubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <p className="rule mt-3 pt-3 text-[13px] text-ink-2">{w.callbacksKeep}</p>
        </div>
      </section>

      <section aria-labelledby="approve-h">
        <h2 id="approve-h" className="display mb-2.5 flex items-baseline gap-2">{w.approveTitle}{proposals.length > 0 && <span className="tnum text-ink-2">{proposals.length}</span>}</h2>
        {proposals.length === 0 ? (
          <div className="panel flex items-start gap-4 p-5">
            <span className="tile"><IconPhoneCall size={20} aria-hidden="true" /></span>
            <div><p className="text-[15px] font-semibold">{w.none}</p><p className="mt-0.5 max-w-[62ch] text-sm text-ink-2">{w.noneLead}</p></div>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {proposals.map((x) => (
              <li key={x.vnr} className="panel p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                  <div className="min-w-0 flex-1 basis-[280px]">
                    <p className="text-[13px] text-ink-2">{fill(a.patients, { n: x.patients })} · {x.lastContact ? fill(a.last, { when: when(x.lastContact) }) : a.never}</p>
                    <h3 className="text-[17px] font-semibold"><Link href={`/app/pack/${x.vnr}#patients`} className="hover:text-ice hover:underline">{x.product}</Link></h3>
                    <p className="mt-1 text-[15px]">{c.scripts[x.script]}</p>
                  </div>
                  <form action={notifyPatients} className="flex flex-col items-start gap-1.5 sm:items-end">
                    <input type="hidden" name="vnr" value={x.vnr} />
                    <input type="hidden" name="script" value={x.script} />
                    <input type="hidden" name="from" value="patients" />
                    {p.credits < 1 && !x.sentToday
                      ? <Link href={needCreditsHref({ from: "patients" })} className="btn btn-wrap"><IconCoins size={17} aria-hidden="true" />{d.ui.getCredits}</Link>
                      : <SubmitButton disabled={x.sentToday} className="btn-wrap">{fill(a.button, { n: x.patients })}</SubmitButton>}
                    <span className="text-[13px] text-ink-2">
                      {x.sentToday ? (x.sentScript && x.sentScript !== x.script ? fill(a.sentTodayOther, { message: c.scripts[x.sentScript] }) : a.sentToday) : p.credits < 1 ? a.noCredits : fill(a.cost, { n: x.patients, calls: x.byCall, texts: x.patients - x.byCall })}
                    </span>
                  </form>
                </div>
                <details className="group rule mt-3 text-sm">
                  <summary className="flex min-h-11 items-center gap-2 font-medium text-ink-2 hover:text-ink">
                    <IconChevronRight size={16} aria-hidden="true" className="shrink-0 transition-transform duration-150 group-open:rotate-90" />
                    {fill(a.preview, { message: c.scripts[x.script] })}
                  </summary>
                  <div className="pb-1 pl-6">
                    {x.openers.map((o, i) => (
                      <div key={o.channel} className={i ? "mt-3" : undefined}>
                        <p className="text-[13px] font-semibold text-ink-2">{o.channel === "voice" ? a.byCall : a.byText} · {o.channel === "voice" ? a.hears : a.sends}</p>
                        <p className="mt-1 max-w-[70ch]">“{o.text}”</p>
                      </div>
                    ))}
                    <p className="mt-3 text-[13px] font-semibold text-ink-2">{a.canSay}</p>
                    <ul className="mt-1 max-w-[70ch] list-disc space-y-1 pl-5 text-ink-2 marker:text-ink-3">{x.canSay.map((line) => <li key={line}>{line}</li>)}</ul>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="how-h">
        <h2 id="how-h" className="display mb-2.5">{w.settings}</h2>
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="panel p-4 sm:p-5">
            <form action={saveNotifyMode} className="flex flex-col gap-2">
              <fieldset className="flex flex-col">
                <legend className="sr-only">{t.title}</legend>
                {/* One automatic option: the channel is each patient's own choice, not the mode's (auto-notify.ts). */}
                {(["manual", automaticMode(mode)] as const).map((m) => (
                  <label key={m} className="flex cursor-pointer gap-3 rounded-[12px] border-t border-line p-3 first-of-type:border-t-0 hover:bg-raise has-[:checked]:bg-raise-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--focus)]">
                    <input type="radio" name="mode" value={m} defaultChecked={m === mode} className="mt-0.5" />
                    <span><span className="font-semibold">{t.modes[m].label}</span><span className="mt-0.5 block text-sm text-ink-2">{t.modes[m].help}</span></span>
                  </label>
                ))}
              </fieldset>
              <p className="mt-1 text-[13px] text-ink-2">{t.autoNote}</p>
              <div className="mt-1 flex flex-wrap items-center gap-3"><Button variant="ghost">{t.save}</Button>{q.saved === "1" && <Saved text={t.saved} />}</div>
            </form>
            {mode !== "manual" && (
              <form action={runNotifyNow} className="rule mt-4 flex flex-wrap items-center gap-3 pt-4">
                <Button variant="ghost" size="sm">{t.runNow}</Button>
                {q.ran !== undefined && <span role="status" className="text-sm text-ink-2">{q.ran === "held" ? t.ranHeld : fill(t.ran, { n: String(q.ran) })}</span>}
              </form>
            )}
          </div>

          <div className="panel p-4 sm:p-5">
            <h3 className="text-[15px] font-semibold">{w.lines}</h3>
            <dl className="mt-1 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5">
                <dt className="text-ink-2">{t.calls}</dt>
                <dd className="text-right"><Ready ok={callsReady} yes={t.ready} no={t.notReady} />{callsReady && <span className="block text-[13px] text-ink-2">{fill(t.callsHelp, { id: callerId! })}</span>}</dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line py-2.5">
                <dt className="text-ink-2">{t.texts}</dt>
                <dd className="text-right"><Ready ok={textsReady} yes={t.ready} no={t.notReady} />{row?.whatsapp_line && <span className="tnum block text-[13px] text-ink-2">{row.whatsapp_line}</span>}</dd>
              </div>
              <div className="border-t border-line pt-2.5">
                <dt className="text-ink-2">{t.callLink}</dt>
                <dd className="mt-1 min-w-0">
                  <a href={callLink} target="_blank" rel="noreferrer" className="link inline-flex items-start gap-1.5 break-all">{callLink}<IconExternalLink size={15} aria-hidden="true" className="mt-0.5 shrink-0" /></a>
                  <p className="mt-1 text-[13px] text-ink-2">{t.callLinkHelp} {t.callLinkCost}</p>
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      <details id="assistant" open={q.saved === "info"} className="panel group scroll-mt-20">
        <summary className="flex min-h-[52px] items-center gap-2.5 px-4 text-[15px] font-semibold sm:px-5">
          <IconChevronRight size={17} aria-hidden="true" className="text-ink-2 transition-transform duration-150 group-open:rotate-90" />{t.infoTitle}
        </summary>
        <div className="border-t border-line p-4 sm:p-5">
          <p className="max-w-[70ch] text-sm text-ink-2">{t.infoHelp}</p>
          <form action={savePharmacyInfo} className="mt-4 flex max-w-[720px] flex-col gap-3.5">
            <div><label htmlFor="opening_hours" className="label">{t.hours}</label><input id="opening_hours" name="opening_hours" defaultValue={row?.opening_hours ?? ""} maxLength={200} autoComplete="off" className="field" /></div>
            <div><label htmlFor="info" className="label">{t.info}</label><textarea id="info" name="info" defaultValue={row?.info ?? ""} rows={8} maxLength={3000} className="field" /></div>
            <div className="flex flex-wrap items-center gap-3"><Button variant="ghost">{t.infoSave}</Button>{q.saved === "info" && <Saved text={t.saved} />}</div>
          </form>
        </div>
      </details>
    </div>
  );
}
