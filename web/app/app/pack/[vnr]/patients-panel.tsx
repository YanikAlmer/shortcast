import Link from "next/link";
import { IconCheck, IconChevronRight, IconCoins, IconFlask, IconMessage, IconPhone, IconUsers } from "@tabler/icons-react";
import { SubmitButton } from "@/components/pending-button";
import { Button } from "@/components/ui";
import { needCreditsHref } from "@/lib/access";
import type { NotifyMode } from "@/lib/comms/auto-notify";
import { config } from "@/lib/comms/config";
import { isDemoNumber, isDemoRef } from "@/lib/comms/demo";
import { newestListCut } from "@/lib/comms/list-check";
import { isScriptStop, scriptStop } from "@/lib/comms/script-rule";
import { SCRIPTS, type Script } from "@/lib/comms/scripts";
import { COMMS_TEXT, replyText } from "@/lib/comms/ui-text";
import { zoneOf } from "@/lib/country";
import { fill, LOCALE, type Lang } from "@/lib/i18n";
import { pharmacyCountry } from "@/lib/session";
import { adminDb } from "@/lib/supabase/admin";
import { LiveRefresh } from "./live-refresh";
import { addDemoPatient, addPatient, notifyPatients } from "./patients-actions";
import { RemovePatient } from "./remove-patient";

type Contact = {
  id: number;
  channel: string;
  script: Script;
  status: string;
  provider_ref: string | null;
  result: { meaning?: string | null } | null;
  created_at: string;
  patient_optin: { phone: string } | null;
};

type OptIn = { id: number; phone: string; channel_pref: string; opted_in_at: string };

/** The message a pharmacist most likely wants, which they can change. */
function suggest(shortageActive: boolean, onHand: number | null, hasPlan: boolean, listCut: boolean): Script {
  if (!shortageActive && (!listCut || (onHand ?? 0) > 0)) return "back_in_stock";
  if (hasPlan) return "solution_ready";
  return (onHand ?? 0) > 0 ? "set_aside" : "see_doctor";
}

const masked = (phone: string | undefined) => (phone ? `${phone.slice(0, 4)} ••• ${phone.slice(-3)}` : "—");

/** Opted-in patients of one medicine: opt-ins, "Tell patients", and how the last contacts went. */
export async function PatientsPanel(props: {
  pharmacyId: string;
  vnr: string;
  lang: Lang;
  shortageActive: boolean;
  onHand: number | null;
  hasPlan: boolean;
  credits: number;
  getCredits: string;
  query: Record<string, string | string[] | undefined>;
}) {
  const t = COMMS_TEXT[props.lang];
  const p = t.panel;
  const db = adminDb();
  const [{ data: optins }, { data: contacts }, { data: settings }, listCut, { country }] = await Promise.all([
    db.from("patient_optin").select("id, phone, channel_pref, opted_in_at").eq("pharmacy_id", props.pharmacyId).eq("vnr", props.vnr).order("opted_in_at"),
    db
      .from("heads_up")
      .select("id, channel, script, status, provider_ref, result, created_at, patient_optin(phone)")
      .eq("pharmacy_id", props.pharmacyId)
      .eq("vnr", props.vnr)
      .order("id", { ascending: false })
      .limit(8),
    db.from("pharmacy").select("notify_mode").eq("id", props.pharmacyId).single(),
    !props.shortageActive && !((props.onHand ?? 0) > 0) ? newestListCut(db) : Promise.resolve(false),
    pharmacyCountry(props.pharmacyId),
  ]);
  const list = (optins ?? []) as OptIn[];
  const patients = list.length;
  const rows = (contacts ?? []) as unknown as Contact[];
  const mode = (settings?.notify_mode ?? "manual") as NotifyMode;
  // A demo call reached nobody, so no answer will come in: only real calls keep the panel refreshing.
  const inProgress = rows.some((r) => r.status === "approved" || (r.status === "placed" && r.channel === "voice" && !isDemoRef(r.provider_ref)));
  const added = props.query.patient === "added", bad = props.query.patient === "bad", addedDemo = props.query.patient === "demo";
  const removed = props.query.patient === "removed", gone = props.query.patient === "gone";
  const q = props.query, num = (k: string) => Number(q[k] ?? 0) || 0;
  const notified = q.notified !== undefined;
  // A message that promises a pack is offered only when the shelf or the shortage list backs it; sendHeadsUp checks
  // the same rule again when it sends (lib/comms/script-rule.ts).
  const stops = SCRIPTS.flatMap((script) => {
    const stop = scriptStop(script, { shortageActive: props.shortageActive, onHand: props.onHand, listCut });
    return stop ? [{ script, stop }] : [];
  });
  const day = (iso: string) => new Date(iso).toLocaleDateString(LOCALE[props.lang], { day: "numeric", month: "short", year: "numeric", timeZone: zoneOf(country, props.lang) });
  const time = (iso: string) => new Date(iso).toLocaleString(LOCALE[props.lang], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: zoneOf(country, props.lang) });

  return (
    <section id="patients" className="panel scroll-mt-32 p-4 sm:p-5" aria-labelledby="patients-h">
      <LiveRefresh active={inProgress} />
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="patients-h" className="display">{p.title}</h2>
        <p className="inline-flex items-center gap-1.5 text-sm text-ink-2"><IconUsers size={16} aria-hidden="true" />{patients ? fill(p.count, { n: patients }) : p.none}</p>
      </div>
      {mode !== "manual" && <p className="note mt-3">{p.auto}</p>}

      <form action={notifyPatients} className="rule mt-4 grid grid-cols-1 gap-3 pt-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <input type="hidden" name="vnr" value={props.vnr} />
        <label className="min-w-0">
          <span className="label">{p.notify}: {p.script}</span>
          <select name="script" defaultValue={suggest(props.shortageActive, props.onHand, props.hasPlan, listCut)} className="field">
            {SCRIPTS.map((s) => <option key={s} value={s} disabled={stops.some((x) => x.script === s)}>{t.scripts[s]}</option>)}
          </select>
        </label>
        {props.credits < 1 && patients > 0
          ? <Link href={needCreditsHref({ vnr: props.vnr })} className="btn btn-ghost btn-wrap"><IconCoins size={17} aria-hidden="true" />{props.getCredits}</Link>
          : <SubmitButton variant="ghost" disabled={patients === 0} className="btn-wrap">{fill(p.send, { n: patients })}</SubmitButton>}
        <p className="text-[13px] text-ink-2 sm:col-span-2">{fill(p.credits, { n: props.credits })}</p>
        {stops.map((x) => <p key={x.script} className="text-[13px] text-ink-2 sm:col-span-2">{fill(p.notOffered, { script: t.scripts[x.script] })} {p.stops[x.stop]}</p>)}
        {isScriptStop(q.refused) && <p role="alert" className="note note-bad text-sm sm:col-span-2">{p.refused} {p.stops[q.refused]}</p>}
        {notified && (
          <p role="status" className="note note-ok text-sm sm:col-span-2">
            {fill(p.result, { n: num("notified"), b: num("blocked"), f: num("failed"), d: num("duplicate") })}
            {num("demo") > 0 && <> {p.resultDemo}</>}
            {num("unconfigured") > 0 && <> {fill(p.resultNotSent, { n: num("unconfigured") })}</>}
            {q.credits === "out" && <> {p.outOfCredits} <Link href={needCreditsHref({ vnr: props.vnr })} className="link font-semibold">{props.getCredits}</Link></>}
            {q.paid === "needed" && <> {p.needPaid} <Link href={needCreditsHref({ vnr: props.vnr })} className="link font-semibold">{props.getCredits}</Link></>}
            {q.country === "other" && <> {fill(p.otherCountry, { codes: config.dialCodes.join(", ") })}</>}
          </p>
        )}
      </form>

      {(patients > 0 || removed || gone) && (
        <div className="rule mt-4 pt-3">
          {patients > 0 && (
            <ul className="text-sm">
              {list.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line py-2 first:border-t-0">
                  <span className="w-28 shrink-0 font-mono text-[13px]">{masked(o.phone)}{isDemoNumber(o.phone) && <span className="chip ml-1.5 font-sans">{p.demoTag}</span>}</span>
                  <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-2">
                    {o.channel_pref === "whatsapp" ? <IconMessage size={14} aria-hidden="true" /> : <IconPhone size={14} aria-hidden="true" />}
                    {o.channel_pref === "whatsapp" ? p.text : p.call} · {fill(p.since, { date: day(o.opted_in_at) })}
                  </span>
                  <span className="ml-auto"><RemovePatient vnr={props.vnr} optinId={o.id} label={masked(o.phone)} t={p} /></span>
                </li>
              ))}
            </ul>
          )}
          {removed && <p role="status" className="note note-ok mt-2 flex items-center gap-2 text-sm"><IconCheck size={16} aria-hidden="true" />{p.removed}</p>}
          {gone && <p role="alert" className="note note-bad mt-2 text-sm">{p.gone}</p>}
          <p className="mt-2 text-[13px] text-ink-2">{p.autoDelete}</p>
        </div>
      )}

      <details open={added || bad || addedDemo} className="group rule mt-4">
        <summary className="flex min-h-11 items-center gap-2 text-sm font-semibold">
          <IconChevronRight size={16} aria-hidden="true" className="text-ink-2 transition-transform duration-150 group-open:rotate-90" />{p.add}
        </summary>
        <form action={addPatient} className="flex flex-col gap-3 pb-2">
          <input type="hidden" name="vnr" value={props.vnr} />
          <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-[minmax(0,260px)_auto] sm:items-end">
            <label>
              <span className="label">{p.phone}</span>
              <input name="phone" type="tel" inputMode="tel" autoComplete="off" required placeholder="+358 40 123 4567" className="field" />
            </label>
            <fieldset className="flex flex-wrap gap-x-5 text-sm">
              <legend className="sr-only">{p.channel}</legend>
              <label className="flex min-h-11 items-center gap-2"><input type="radio" name="channel" value="voice" defaultChecked /> {p.call}</label>
              <label className="flex min-h-11 items-center gap-2"><input type="radio" name="channel" value="whatsapp" /> {p.text}</label>
            </fieldset>
          </div>
          <label className="flex min-h-11 items-center gap-2.5 text-[13px] text-ink-2">
            <input type="checkbox" name="consent" required /> <span>{p.consent}</span>
          </label>
          <div><Button variant="ghost" size="sm">{p.addButton}</Button></div>
          {added && <p role="status" className="note note-ok flex items-center gap-2"><IconCheck size={16} aria-hidden="true" />{p.added}</p>}
          {bad && <p role="alert" className="note note-bad">{p.badPhone}</p>}
          {props.query.patient === "country" && <p role="alert" className="note note-bad">{fill(p.otherCountry, { codes: config.dialCodes.join(", ") })}</p>}
        </form>
        <form action={addDemoPatient} className="rule mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 pt-3 pb-2">
          <input type="hidden" name="vnr" value={props.vnr} />
          <Button variant="ghost" size="sm"><IconFlask size={16} aria-hidden="true" />{p.demoAdd}</Button>
          <span className="min-w-0 flex-1 basis-[260px] text-[13px] text-ink-2">{p.demoHelp}</span>
          {addedDemo && <p role="status" className="note note-ok w-full text-sm">{p.addedDemo}</p>}
        </form>
      </details>

      <h3 className="rule mt-2 pt-4 text-[13px] font-semibold text-ink-2">{p.recent}</h3>
      {rows.length === 0 ? <p className="mt-1 text-sm text-ink-2">{p.noRecent}</p> : (
        <ul aria-live="polite" className="mt-1 text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2.5 first:border-t-0">
              <span className="tnum w-32 shrink-0 text-ink-2">{time(r.created_at)}</span>
              <span className="w-28 shrink-0 font-mono text-[13px]">{masked(r.patient_optin?.phone)}{r.patient_optin && isDemoNumber(r.patient_optin.phone) && <span className="chip ml-1.5 font-sans">{p.demoTag}</span>}</span>
              <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-2">
                {r.channel === "voice" ? <IconPhone size={14} aria-hidden="true" /> : <IconMessage size={14} aria-hidden="true" />}
                {r.channel === "voice" ? p.call : p.text} · {t.scripts[r.script]}
              </span>
              <span className="ml-auto text-[13px] font-semibold">
                {isDemoRef(r.provider_ref) ? (r.channel === "voice" ? p.demoCall : p.demoText) : replyText(t, r.script, r.result?.meaning) ?? t.status[r.status] ?? r.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
