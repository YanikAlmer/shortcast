"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { IconArrowUp, IconArrowUpRight, IconRefresh, IconX } from "@tabler/icons-react";
import { Aurora } from "@/components/aurora";
import { NIGHT_GLASS } from "@/components/insights/parts";
import { GlassLayer } from "@/components/liquid-glass/glass-layer";
import { Lumi } from "@/components/lumi";
import type { Dict } from "@/lib/i18n";

// The assistant's panel (lib/assistant, app/api/assistant): Lumi the reindeer (components/lumi.tsx) waits in the corner
// of every Finnish /app page and opens a conversation about the pharmacy's own shelf. The conversation lives in this tab only (sessionStorage) and
// is sent with each question; the server keeps none of it. On a phone the panel covers the page above the tab bar.
// Both the button and the panel are the forecast page's night glass (insights/parts.tsx, .ins-night): liquid glass
// over whatever page is open, in the night's own colours whatever the app theme is, with northern lights in its sky.

type Msg = { role: "user" | "assistant"; text: string; error?: boolean };
const KEY = "shortcast-assistant";
// The panel casts no shadow on its canvas (a tall glass keeps room below for one, about 0.8 of its height, to repaint
// every frame); a CSS shadow under it does the job, as GlassCard's does.
const PANEL_GLASS = { ...NIGHT_GLASS, shadow: 0 };

const read = (): Msg[] => {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as Msg[]; } catch { return []; }
};

export function Assistant({ t }: { t: Dict["assistant"] }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>(() => (typeof window === "undefined" ? [] : read()));
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-40))); } catch { /* private mode */ } }, [msgs]);
  // A new answer is read from its first line, so it scrolls to the top of the answer, not to the end of it.
  useEffect(() => {
    const box = list.current, last = box?.lastElementChild as HTMLElement | null;
    if (!open || !box || !last) return;
    box.scrollTo({ top: msgs.at(-1)?.role === "assistant" && !busy ? last.offsetTop - 8 : box.scrollHeight });
  }, [msgs, busy, open]);
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);

  async function send(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const history = msgs.filter((m) => !m.error).map(({ role, text }) => ({ role, text }));
    setMsgs((m) => [...m, { role: "user", text: q }]);
    setDraft("");
    setBusy(true);
    const res = await fetch("/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: q, history }) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { text?: string; error?: string } | null;
    setMsgs((m) => [...m, res?.ok && body?.text ? { role: "assistant", text: body.text } : { role: "assistant", text: body?.error ?? t.error, error: true }]);
    setBusy(false);
  }
  const submit = (e: FormEvent) => { e.preventDefault(); void send(draft); };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} aria-label={t.open} data-glass-host=""
        className="ins-night ins-glass fixed! right-4 bottom-[calc(env(safe-area-inset-bottom)+78px)] z-30 flex h-12 items-center gap-1 rounded-full pr-4 pl-1 text-[14.5px] font-semibold text-ink lg:bottom-6">
        <GlassLayer material="clear" tint={0.72} blur={10} optics={NIGHT_GLASS} />
        <span className="-mt-3 -mb-1"><Lumi size={46} move="hop" /></span>{t.open}
      </button>
    );
  }

  return (
    <section role="dialog" aria-label={t.name} data-glass-host=""
      className="ins-night ins-glass fixed! inset-x-3 top-[64px] bottom-[calc(env(safe-area-inset-bottom)+72px)] z-40 flex flex-col rounded-[26px] text-ink sm:inset-x-auto sm:top-auto sm:right-4 sm:h-[min(660px,calc(100svh-150px))] sm:w-[410px] lg:bottom-6">
      <GlassLayer material="clear" tint={0.8} blur={14} swell={false} optics={PANEL_GLASS} />
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 -z-2 rounded-[inherit] shadow-[0_28px_60px_-20px_rgba(3,6,20,.7)]" />
      {/* Northern lights over the glass and under the conversation (components/aurora.tsx). */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-1 overflow-hidden rounded-[inherit]"><Aurora className="size-full" /></div>
      <header className="relative shrink-0 px-4 pt-4 pb-6 text-white">
        <div className="flex items-center gap-3">
          <span className="-mt-2"><Lumi size={52} /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[18px] leading-tight font-semibold">{t.name}</h2>
            <p className="text-[12.5px] leading-snug text-white/75">{t.role}</p>
          </div>
          {msgs.length > 0 && (
            <button type="button" onClick={() => setMsgs([])} aria-label={t.clear} title={t.clear}
              className="grid size-9 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/15 hover:text-white"><IconRefresh size={17} aria-hidden="true" /></button>
          )}
          <button type="button" onClick={() => setOpen(false)} aria-label={t.close}
            className="grid size-9 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/15 hover:text-white"><IconX size={18} aria-hidden="true" /></button>
        </div>
        {/* a snowdrift line where the header meets the conversation */}
        <svg viewBox="0 0 400 24" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-x-0 -bottom-px h-5 w-full">
          <path d="M0 24 V14 C40 4 80 4 120 12 S200 22 250 12 S340 0 400 10 V24 Z" fill="rgba(190,212,255,.07)" />
          <path d="M0 14 C40 4 80 4 120 12 S200 22 250 12 S340 0 400 10" fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
        </svg>
      </header>

      <div ref={list} aria-live="polite" className="relative min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pt-2 pb-4">
        {msgs.length === 0 && (
          <div className="flex flex-col items-center pt-3 text-center">
            <Lumi size={92} />
            <p className="mt-2 text-[17px] font-semibold">{t.hello}</p>
            <p className="mt-1 max-w-[30ch] text-[13.5px] leading-snug text-ink-2">{t.lead}</p>
            <div className="mt-5 grid w-full gap-2 text-left">
              {[t.s1, t.s2, t.s3].map((s) => (
                <button key={s} type="button" onClick={() => void send(s)}
                  className="flex items-center gap-2 rounded-2xl bg-raise px-3.5 py-3 text-left text-[14px] text-ink shadow-[inset_0_0_0_1px_var(--line)] transition-colors hover:bg-raise-2">
                  <span className="flex-1">{s}</span><IconArrowUpRight size={16} aria-hidden="true" className="shrink-0 text-ink-3" />
                </button>
              ))}
            </div>
          </div>
        )}
        {msgs.map((m, i) => m.role === "user" ? (
          <p key={i} className="ml-auto w-fit max-w-[85%] rounded-[20px] rounded-br-md bg-[linear-gradient(135deg,#4d7cf0,#2a4fc0)] shadow-[0_6px_16px_-8px_rgba(40,80,200,.8)] px-3.5 py-2.5 text-[14px] whitespace-pre-wrap text-white">{m.text}</p>
        ) : (
          <div key={i} className="flex items-start gap-2">
            <span className="mt-0.5"><Lumi size={30} move="none" /></span>
            <div className={`min-w-0 flex-1 rounded-[20px] rounded-tl-md px-3.5 py-2.5 text-[14px] leading-relaxed ${m.error ? "bg-risk-critical/10 text-risk-critical" : "bg-raise shadow-[inset_0_0_0_1px_var(--line)]"}`}>
              <Rich text={m.text} onLink={() => setOpen(false)} />
            </div>
          </div>
        ))}
        {busy && (
          <div className="flex items-center gap-2" role="status">
            <Lumi size={30} move="think" />
            <span className="flex items-center gap-2 rounded-[20px] rounded-tl-md bg-raise px-3.5 py-3 text-[13px] text-ink-2">
              <span className="flex gap-1" aria-hidden="true">
                {[0, 1, 2].map((d) => <span key={d} className="size-1.5 rounded-full bg-ink-3 motion-safe:animate-bounce" style={{ animationDelay: `${d * 150}ms` }} />)}
              </span>
              {t.thinking}
            </span>
          </div>
        )}
      </div>

      <form onSubmit={submit} className="shrink-0 px-3 pt-1 pb-2.5">
        <div className="flex items-end gap-1.5 rounded-[20px] bg-raise p-1 pl-3.5 shadow-[inset_0_0_0_1px_var(--line-2)] focus-within:shadow-[inset_0_0_0_2px_var(--ice)]">
          <textarea ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} rows={1} maxLength={1000} placeholder={t.placeholder} aria-label={t.placeholder}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(draft); } }}
            // The rounded field around it shows the focus, so the box itself draws no second ring (as .finder does).
            style={{ outline: "none" }} className="max-h-28 min-h-8 flex-1 resize-none bg-transparent py-1.5 text-[13.5px] leading-5 [field-sizing:content]" />
          <button type="submit" disabled={busy || !draft.trim()} aria-label={t.send}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#3f6fe0,#2a4fc0)] text-white transition-opacity disabled:opacity-35">
            <IconArrowUp size={16} aria-hidden="true" />
          </button>
        </div>
        <p className="mt-1 px-2 text-[11px] text-ink-3">{t.privacy}</p>
      </form>
    </section>
  );
}

/** The few marks an answer may carry: "- " list lines, **bold**, and links to pages inside the app. Nothing else. */
function Rich({ text, onLink }: { text: string; onLink: () => void }) {
  const blocks: ReactNode[] = [];
  let items: string[] = [];
  const flush = () => { if (items.length) blocks.push(<ul key={blocks.length} className="list-disc space-y-1 pl-5">{items.map((x, i) => <li key={i}>{inline(x, onLink)}</li>)}</ul>); items = []; };
  for (const line of text.split("\n")) {
    const l = line.trim();
    if (/^[-•*] /.test(l)) { items.push(l.slice(2)); continue; }
    flush();
    if (l) blocks.push(<p key={blocks.length}>{inline(l, onLink)}</p>);
  }
  flush();
  return <div className="space-y-2">{blocks}</div>;
}

function inline(s: string, onLink: () => void): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of s.matchAll(/\[([^\]]+)\]\((\/app\/[^)\s]*)\)|\*\*([^*]+)\*\*/g)) {
    if (m.index > last) out.push(s.slice(last, m.index));
    out.push(m[2]
      ? <Link key={m.index} href={m[2]} onClick={onLink} className="font-semibold text-ice underline-offset-2 hover:underline">{m[1]}</Link>
      : <strong key={m.index}>{m[3]}</strong>);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}
