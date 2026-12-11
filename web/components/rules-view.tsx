"use client";

import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { IconExternalLink, IconLoader2 } from "@tabler/icons-react";
import { MAX_QUESTION, QUESTIONS_PER_DAY, type RulesAnswer, type RulesReply, type RulesSource } from "@/lib/ch-rules";
import { fill, type Dict } from "@/lib/i18n";

// The Swiss rules question box (ARC-68). app/app/rules/page.tsx renders it; it posts to app/api/ch/rules.
// Everything the service returns is rendered as text, never as HTML. The statements are in the question's
// language (de, fr or it), whatever the page language, so that block carries its own `lang`.

type T = Dict["rules"];
type ErrorKey = keyof T["error"];
type View =
  | { kind: "idle" } | { kind: "loading" } | { kind: "offline" }
  | { kind: "error"; error: ErrorKey } | { kind: "answer"; answer: RulesAnswer };

const START_CMD = "make rules-serve";
const ENV_LINE = "RAG_SERVICE_URL=http://127.0.0.1:8787";

const dateIn = (locale: string, iso: string) => {
  const d = /^\d{4}-\d{2}-\d{2}/.test(iso) ? new Date(`${iso.slice(0, 10)}T00:00:00Z`) : null;
  return d && !isNaN(+d) ? d.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : iso;
};

/** Puts nodes where `{key}` placeholders stand in a translated sentence. */
function withNodes(s: string, nodes: Record<string, ReactNode>): ReactNode {
  return s.split(/(\{\w+\})/).map((part, i) => {
    const key = /^\{(\w+)\}$/.exec(part)?.[1];
    return <span key={i}>{key && key in nodes ? nodes[key] : part}</span>;
  });
}

export function RulesView({ t, locale, online }: { t: T; locale: string; online: boolean }) {
  const [question, setQuestion] = useState("");
  const [view, setView] = useState<View>(online ? { kind: "idle" } : { kind: "offline" });
  const [asked, setAsked] = useState("");
  const pending = useRef<AbortController | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const loading = view.kind === "loading";
  const tooLong = question.trim().length > MAX_QUESTION;

  async function ask(text: string) {
    const q = text.trim();
    if (!q) return setView({ kind: "error", error: "no_question" });
    if (q.length > MAX_QUESTION) return setView({ kind: "error", error: "question_too_long" });
    pending.current?.abort();
    const ctrl = new AbortController();
    pending.current = ctrl;
    setAsked(q);
    setView({ kind: "loading" });
    try {
      const res = await fetch("/api/ch/rules", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q }), signal: ctrl.signal,
      });
      const body = (await res.json().catch(() => null)) as RulesReply | null;
      if (ctrl.signal.aborted) return;
      if (body?.state === "answer") setView({ kind: "answer", answer: body.answer });
      else if (body?.state === "offline") setView({ kind: "offline" });
      else setView({ kind: "error", error: body?.state === "error" && body.error in t.error ? body.error : "service_error" });
    } catch {
      if (!ctrl.signal.aborted) setView({ kind: "error", error: "network" });
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(question);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!loading) void ask(question);
    }
  }

  function example(q: string) {
    setQuestion(q);
    box.current?.focus();
    void ask(q);
  }

  return (
    <div className="mx-auto grid max-w-[860px] gap-6">
      <header>
        <p className="cap">{t.kicker}</p>
        <h1 className="display mt-2 text-[40px] sm:text-[56px]">{t.title}</h1>
        <p className="mt-2 max-w-[62ch] text-[16px] text-ink-2">{t.lead}</p>
      </header>

      <div role="note" className="panel p-4 text-[14px]" style={{ boxShadow: "inset 0 0 0 1px var(--c-watch)" }}>
        <p className="cap" style={{ color: "var(--c-watch)" }}>{t.noteTitle}</p>
        <p className="mt-1 font-semibold">{t.note}</p>
        <p className="mt-1">{t.generated}</p>
      </div>

      <form onSubmit={onSubmit} className="panel grid gap-3 p-4 sm:p-5" aria-busy={loading}>
        <label htmlFor="rules-question" className="label">{t.label}</label>
        <textarea
          id="rules-question" ref={box} rows={3} value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={onKeyDown}
          placeholder={t.placeholder} aria-describedby="rules-hint rules-count" aria-invalid={tooLong || undefined}
          className="field block w-full resize-y text-[16px]"
        />
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 text-[13px] text-ink-2">
          <p id="rules-hint" className="max-w-[60ch]">{t.langHint} {t.enterHint}</p>
          <p id="rules-count" className="tnum" style={tooLong ? { color: "var(--c-high)" } : undefined}>
            {fill(t.count, { n: question.trim().length, max: MAX_QUESTION })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn" disabled={loading || tooLong}>{t.submit}</button>
        </div>
        <div className="rule grid gap-2 pt-3">
          <p className="cap">{t.examplesTitle}</p>
          <div className="flex flex-wrap gap-2">
            {t.examples.map((q) => (
              <button key={q} type="button" className="btn btn-ghost btn-sm btn-wrap text-left" disabled={loading} onClick={() => example(q)}>{q}</button>
            ))}
          </div>
        </div>
      </form>

      <section aria-live="polite" className="grid gap-4">
        {view.kind === "loading" && (
          <div className="panel flex items-start gap-3 p-4 sm:p-5" role="status">
            <IconLoader2 size={22} aria-hidden="true" className="mt-0.5 shrink-0 animate-spin text-ice" />
            <div>
              <p className="font-semibold">{t.searching}</p>
              <p className="mt-1 text-[14px] text-ink-2">{t.searchingNote}</p>
            </div>
          </div>
        )}
        {view.kind === "offline" && (
          <div className="panel p-4 sm:p-5" role="alert" style={{ boxShadow: "inset 0 0 0 1px var(--c-high)" }}>
            <p className="font-semibold">{t.offlineTitle}</p>
            <p className="mt-1 text-[14px]">{withNodes(t.offline, { cmd: <code className="whitespace-nowrap">{START_CMD}</code>, env: <code className="break-all">{ENV_LINE}</code> })}</p>
          </div>
        )}
        {view.kind === "error" && (
          <div className="panel p-4 sm:p-5" role="alert" style={{ boxShadow: "inset 0 0 0 1px var(--c-high)" }}>
            <p>{fill(t.error[view.error], { max: MAX_QUESTION, n: QUESTIONS_PER_DAY })}</p>
          </div>
        )}
        {view.kind === "answer" && <Answer a={view.answer} asked={asked} t={t} locale={locale} />}
      </section>

      <Covered t={t} />
    </div>
  );
}

function Answer({ a, asked, t, locale }: { a: RulesAnswer; asked: string; t: T; locale: string }) {
  const lang = a.lang || undefined;
  if (a.refused || !a.claims.length) {
    return (
      <div className="panel p-4 sm:p-5">
        <p className="text-[14px] text-ink-2" lang={lang}>{asked}</p>
        <h2 className="mt-2 text-[20px] font-semibold">{t.refusedTitle}</h2>
        {a.text && <p className="mt-1" lang={lang}>{a.text}</p>}
        <p className="mt-2 text-[14px] text-ink-2">{t.refusedHint}</p>
        {a.note && <p className="mt-3 text-[14px] font-semibold" lang={lang}>{a.note}</p>}
      </div>
    );
  }
  return (
    <article className="panel grid gap-4 p-4 sm:p-5">
      <div>
        <p className="text-[14px] text-ink-2" lang={lang}>{asked}</p>
        <h2 className="mt-2 text-[20px] font-semibold">{t.answerTitle}</h2>
        <p className="mt-1 text-[13px] text-ink-2">{t.checked}</p>
      </div>
      <ol className="grid gap-4">
        {a.claims.map((c, i) => (
          <li key={i} className={i ? "rule grid gap-2 pt-4" : "grid gap-2"}>
            <p className="text-[16px]" lang={lang}>{c.text}</p>
            {c.quote && (
              <blockquote className="border-l-2 pl-3 text-[15px] italic text-ink-2" style={{ borderColor: "var(--line-2)" }} lang={c.source?.lang || lang}>
                «{c.quote}»
              </blockquote>
            )}
            <SourceLine s={c.source} t={t} locale={locale} />
          </li>
        ))}
      </ol>
      {a.note && <p className="rule pt-3 text-[14px] font-semibold" lang={lang}>{a.note}</p>}
    </article>
  );
}

function SourceLine({ s, t, locale }: { s: RulesSource | null; t: T; locale: string }) {
  if (!s) return <p className="text-[13px] text-ink-2">{t.noSource}</p>;
  const place = [s.label, s.heading].filter(Boolean).join(" ");
  const meta = [s.publisher, s.docDate ? fill(t.asOf, { date: dateIn(locale, s.docDate) }) : t.noDate].filter(Boolean).join(" · ");
  const title = <>{s.title}{place && <> › {place}</>}</>;
  return (
    <p className="text-[13px]">
      <span className="text-ink-2">{t.source}: </span>
      {s.url ? (
        <a href={s.url} target="_blank" rel="noopener noreferrer" className="link break-words">
          {title}<IconExternalLink size={13} aria-hidden="true" className="ml-1 inline align-[-1px]" /><span className="sr-only"> {t.newTab}</span>
        </a>
      ) : <span>{title}</span>}
      <span className="text-ink-2"> · {meta}</span>
    </p>
  );
}

function Covered({ t }: { t: T }) {
  return (
    <section aria-labelledby="rules-covered" className="panel grid gap-4 p-4 text-[14px] sm:grid-cols-2 sm:p-5">
      <div className="sm:col-span-2">
        <h2 id="rules-covered" className="text-[20px] font-semibold">{t.coveredTitle}</h2>
        <p className="mt-1 text-ink-2">{t.coveredLead}</p>
      </div>
      <div>
        <ul className="grid list-disc gap-2 pl-5">{t.covered.map((x) => <li key={x}>{x}</li>)}</ul>
      </div>
      <div>
        <h3 className="cap">{t.missingTitle}</h3>
        <ul className="mt-2 grid list-disc gap-2 pl-5 text-ink-2">{t.missing.map((x) => <li key={x}>{x}</li>)}</ul>
      </div>
    </section>
  );
}
