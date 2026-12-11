import { IconFlask, IconMessage, IconUsers } from "@tabler/icons-react";
import { SubmitButton } from "@/components/pending-button";
import { Button } from "@/components/ui";
import { loadChPanel, purgeChPatients, type ChPanel } from "@/lib/comms/ch-patient";
import { COMMS_TEXT, replyText } from "@/lib/comms/ui-text";
import { logError } from "@/lib/log-error";
import { fill, type Dict, type Lang } from "@/lib/i18n";
import { adminDb } from "@/lib/supabase/admin";
import { addChPatient, notifyChPatients, removeChPatient, replyAsChPatient } from "./patients-actions";

// The step after the pharmacist's decision on a Swiss plan (ARC-110): the opted-in patients of this pack, the
// exact German text that would go out, the send button, and the conversation. Demo only (lib/comms/ch-patient.ts):
// fictional numbers, nothing sent, and whoever is at the screen plays the patient.
// The page's words follow the page's language; what a patient reads is German and is shown as it is.

type T = Dict["resolver"]["patients"];
type Query = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function Frame({ t, children }: { t: T; children: React.ReactNode }) {
  return (
    <section id="patients" aria-labelledby="patients-h" className="panel grid scroll-mt-32 gap-4 p-4 sm:p-5">
      <div>
        <h2 id="patients-h" className="text-[20px] font-semibold">{t.title}</h2>
        <p className="text-[14px] text-ink-2">{t.lead}</p>
      </div>
      {children}
    </section>
  );
}

/** German text a patient would read, set apart from the page's own words. */
function Quote({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <p className="cap">{label}</p>
      <div lang="de" className="rounded-[10px] bg-raise p-3 text-[15px]">{children}</div>
    </div>
  );
}

export async function ChPatientsPanel({ pharmacyId, gtin, precondition, t, lang, locale, query }: {
  pharmacyId: string; gtin: string; precondition: string; t: T; lang: Lang; locale: string; query: Query;
}) {
  const comms = COMMS_TEXT[lang];
  let panel: ChPanel;
  try {
    const db = adminDb();
    // The promise that a number goes when the shortage ends is kept here too, not only by the nightly job.
    await purgeChPatients(db).catch((error) => logError("Swiss patient clean-up failed", error));
    panel = await loadChPanel(db, pharmacyId, gtin);
  } catch (error) {
    // Whatever is wrong with this step, the plan above it still renders.
    logError("Swiss patient panel could not be loaded", error);
    panel = { state: "unavailable" };
  }
  if (panel.state === "unavailable") return <Frame t={t}><p role="note" className="note">{t.unavailable}</p></Frame>;

  const { optins, send, contacts, conversations } = panel;
  const p = one(query.p);
  const message = p === "sent"
    ? fill(t.sent, { n: one(query.n) || "0", b: one(query.b) || "0", f: one(query.f) || "0", d: one(query.d) || "0" })
    : (t.msg as Record<string, string>)[p] ?? (t.why as Record<string, string>)[p] ?? "";
  const good = p === "added" || p === "removed" || p === "sent";
  const time = (iso: string) => new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Zurich" });

  return (
    <Frame t={t}>
      <div role="note" className="rounded-[10px] p-3 text-[14px]" style={{ boxShadow: "inset 0 0 0 1px var(--c-watch)" }}>
        <p className="cap" style={{ color: "var(--c-watch)" }}>{t.demoTitle}</p>
        <p className="mt-1">{t.demo}</p>
      </div>
      {message && <p role={good ? "status" : "alert"} className={`note ${good ? "note-ok" : "note-bad"} text-sm`}>{message}</p>}

      <div className="grid gap-2">
        <p className="inline-flex items-center gap-1.5 text-sm font-semibold"><IconUsers size={16} aria-hidden="true" />{optins.length ? fill(t.count, { n: optins.length }) : t.none}</p>
        {optins.length > 0 && (
          <ul className="text-sm">
            {optins.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2 first:border-t-0">
                <span className="font-mono text-[13px]">{o.phone}</span>
                <span className="text-[13px] text-ink-2">{fill(t.optedIn, { date: time(o.optedInAt) })}</span>
                <form action={removeChPatient} className="ml-auto">
                  <input type="hidden" name="gtin" value={gtin} /><input type="hidden" name="id" value={o.id} />
                  <SubmitButton variant="ghost" size="sm">{t.remove}</SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <form action={addChPatient}>
            <input type="hidden" name="gtin" value={gtin} /><input type="hidden" name="demo" value="1" />
            <SubmitButton variant="ghost" size="sm"><IconFlask size={16} aria-hidden="true" />{t.addDemo}</SubmitButton>
          </form>
          <details className="min-w-0 flex-1 basis-[280px] text-sm">
            <summary className="cursor-pointer text-ink-2">{t.phone}</summary>
            <form action={addChPatient} className="mt-2 grid gap-2">
              <input type="hidden" name="gtin" value={gtin} />
              <input name="phone" type="tel" inputMode="tel" autoComplete="off" required placeholder="+44 7700 900123" aria-label={t.phone} className="field max-w-[260px]" />
              <label className="flex items-start gap-2.5 text-[13px] text-ink-2"><input type="checkbox" name="consent" required className="mt-1" /> <span>{t.consent}</span></label>
              <div><Button variant="ghost" size="sm">{t.add}</Button></div>
            </form>
          </details>
        </div>
      </div>

      <div className="rule grid gap-3 pt-4">
        {!send.ok ? <p role="note" className="note text-sm">{t.why[send.why]}</p> : (
          <>
            <h3 className="text-[16px] font-semibold">{t.previewTitle}</h3>
            <Quote label={fill(t.opener, { key: send.briefing.script })}><p>{send.opener}</p></Quote>
            <Quote label={t.identity}><p>{send.identity}</p></Quote>
            <Quote label={t.briefing}><ul className="grid gap-1">{send.briefing.lines.map((line) => <li key={line}>{line}</li>)}</ul></Quote>
            <p className="text-[14px]">{fill(t.names, { name: send.briefing.medicine })} {t.never}</p>
            <form action={notifyChPatients} className="grid gap-3">
              <input type="hidden" name="gtin" value={gtin} /><input type="hidden" name="runId" value={send.runId} />
              <label className="flex items-start gap-2.5 text-[14px]">
                <input type="checkbox" name="confirmed" required className="mt-1" />
                <span>{precondition ? fill(t.confirm, { x: precondition }) : t.confirmPlain}</span>
              </label>
              <div><SubmitButton disabled={optins.length === 0}><IconMessage size={17} aria-hidden="true" />{fill(t.send, { n: optins.length })}</SubmitButton></div>
            </form>
          </>
        )}
      </div>

      {conversations.map((c) => {
        const failed = c.checks.filter((k) => !k.ok);
        return (
          <div key={c.id} className="rule grid gap-3 pt-4">
            <div>
              <h3 className="text-[16px] font-semibold">{fill(t.convTitle, { phone: c.phone ?? "–" })}</h3>
              <p className="text-[13px] text-ink-2">{t.convLead}</p>
            </div>
            <ol lang="de" className="grid gap-2 text-[15px]">
              {c.turns.map((turn, i) => (
                <li key={i} className={`max-w-[640px] rounded-[10px] p-3 ${turn.role === "user" ? "justify-self-end" : "bg-raise"}`} style={turn.role === "user" ? { boxShadow: "inset 0 0 0 1px var(--line-2)" } : undefined}>
                  <span className="cap block">{turn.role === "user" ? t.patient : t.assistant}</span>
                  <span className="whitespace-pre-line break-words">{turn.text}</span>
                </li>
              ))}
            </ol>
            {one(query.held) === "1" && <p role="status" className="note note-bad text-sm">{t.held}</p>}
            {c.checks.length > 0 && (
              <details className="text-[13px]" open={failed.length > 0}>
                <summary className="cursor-pointer text-ink-2">{t.checks}</summary>
                <ul className="mt-1 grid gap-0.5">
                  {c.checks.map((k, i) => (
                    <li key={i} style={k.ok ? undefined : { color: "var(--c-high)" }}>{k.rule}: {k.ok ? t.passed : t.failed}{k.note ? ` (${k.note})` : ""}</li>
                  ))}
                </ul>
              </details>
            )}
            <form action={replyAsChPatient} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <input type="hidden" name="gtin" value={gtin} /><input type="hidden" name="conversation" value={c.id} />
              <label className="min-w-0">
                <span className="label">{t.replyLabel}</span>
                <input name="text" lang="de" required maxLength={1000} autoComplete="off" className="field" />
              </label>
              <SubmitButton variant="ghost">{t.replyButton}</SubmitButton>
              <p lang="de" className="text-[13px] text-ink-2 sm:col-span-2">{t.replyHint}</p>
            </form>
          </div>
        );
      })}

      <div className="rule pt-4">
        <h3 className="text-[13px] font-semibold text-ink-2">{t.recent}</h3>
        {contacts.length === 0 ? <p className="mt-1 text-sm text-ink-2">{t.noRecent}</p> : (
          <ul className="mt-1 text-sm">
            {contacts.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2 first:border-t-0">
                <span className="tnum w-32 shrink-0 text-ink-2">{time(r.createdAt)}</span>
                <span className="w-28 shrink-0 font-mono text-[13px]">{r.phone ?? "–"}</span>
                <span className="text-[13px] text-ink-2">{comms.scripts[r.script] ?? r.script}</span>
                <span className="ml-auto text-[13px] font-semibold">
                  {r.stopped ? t.stopped : replyText(comms, r.script, r.meaning) ?? (t.status as Record<string, string>)[r.status] ?? r.status}{r.failed.length > 0 ? `: ${r.failed.join(", ")}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Frame>
  );
}
