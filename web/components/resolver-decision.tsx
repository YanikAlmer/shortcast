"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { decide } from "@/app/app/stockup/[gtin]/actions";
import { fill, type Dict } from "@/lib/i18n";
import { MAX_NOTE, type Decision, type DecisionResult } from "@/lib/resolver-plan";

// The pharmacist's decision on a resolver plan (ARC-75): approve or reject, with an optional note, after a
// confirmation that says nothing is sent or ordered. The decision can be changed. Saved by the server action.

type T = Dict["resolver"];
type Choice = "approved" | "rejected";
type ErrorKey = keyof T["error"];

const stamp = (locale: string, s: string) => {
  const d = new Date(s.replace(" ", "T").replace(/\+00$/, "Z"));
  return isNaN(+d) ? s : d.toLocaleString(locale, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
const day = (locale: string, iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return isNaN(+d) ? iso : d.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};

export function ResolverDecision({ gtin, runId, decision, t, locale }: { gtin: string; runId: string; decision: Decision | null; t: T; locale: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(!decision);
  const [note, setNote] = useState(decision?.note ?? "");
  const [confirming, setConfirming] = useState<Choice | null>(null);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [pending, start] = useTransition();
  const tooLong = note.trim().length > MAX_NOTE;

  function record(choice: Choice) {
    setError(null);
    start(async () => {
      let res: DecisionResult;
      try {
        res = await decide({ gtin, runId, decision: choice, note });
      } catch {
        return setError("network");
      }
      if (!res.ok) return setError(res.error);
      setConfirming(null);
      setEditing(false);
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="decision" className="panel grid gap-3 p-4 sm:p-5" style={{ boxShadow: "inset 0 0 0 2px var(--line-2)" }}>
      <div>
        <h2 id="decision" className="text-[20px] font-semibold">{t.decisionTitle}</h2>
        <p className="text-[14px] text-ink-2">{t.decisionLead} {t.nothingSent}</p>
      </div>

      {decision && (
        <div role="status" className="rounded-[10px] bg-raise p-3 text-[15px]">
          <p className="font-semibold" style={{ color: decision.decision === "approved" ? "var(--c-low)" : "var(--c-high)" }}>
            {fill(t.decidedBy, {
              decision: t.decided[decision.decision],
              who: decision.byMe ? t.you : decision.byPharmacy || t.otherPharmacy,
              date: stamp(locale, decision.decidedAt),
            })}
          </p>
          {decision.carriedFrom && <p className="mt-1 text-[14px]">{fill(t.carried, { date: day(locale, decision.carriedFrom) })}</p>}
          {decision.note && <p className="mt-1 whitespace-pre-line">{decision.note}</p>}
          {!editing && <button type="button" className="btn btn-ghost btn-sm mt-2" onClick={() => setEditing(true)}>{t.change}</button>}
        </div>
      )}

      {editing && (
        <div className="grid gap-3">
          <div className="grid gap-1">
            <label htmlFor="decision-note" className="label">{t.noteLabel}</label>
            <textarea id="decision-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} className="field block w-full resize-y"
              aria-invalid={tooLong || undefined} disabled={pending} />
            <p className="tnum text-[13px] text-ink-2" style={tooLong ? { color: "var(--c-high)" } : undefined}>{note.trim().length} / {MAX_NOTE}</p>
          </div>

          {confirming ? (
            <div role="alertdialog" aria-labelledby="confirm-text" className="grid gap-3 rounded-[10px] p-3" style={{ boxShadow: "inset 0 0 0 1px var(--c-watch)" }}>
              <p id="confirm-text" className="text-[15px] font-semibold">{confirming === "approved" ? t.confirmApprove : t.confirmReject}</p>
              {decision && !decision.byMe && <p className="text-[14px]">{fill(t.replacesOther, { who: decision.byPharmacy || t.otherPharmacy })}</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn" disabled={pending || tooLong} onClick={() => record(confirming)} autoFocus>
                  {pending ? t.saving : t.confirm}
                </button>
                <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setConfirming(null)}>{t.cancel}</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn" disabled={tooLong} onClick={() => setConfirming("approved")}>{t.approve}</button>
              <button type="button" className="btn btn-ghost" disabled={tooLong} onClick={() => setConfirming("rejected")}>{t.reject}</button>
              {decision && <button type="button" className="btn btn-ghost" onClick={() => { setEditing(false); setNote(decision.note); }}>{t.cancel}</button>}
            </div>
          )}
        </div>
      )}

      {error && <p role="alert" className="text-[14px]" style={{ color: "var(--c-high)" }}>{fill(t.error[error], { max: MAX_NOTE })}</p>}
    </section>
  );
}
