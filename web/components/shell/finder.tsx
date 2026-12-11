"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { IconAlertTriangle, IconCheck, IconSearch } from "@tabler/icons-react";
import { lookup, type Hit } from "@/app/app/find/actions";
import { MedGlyph } from "@/components/med-glyph";
import { fill, type Dict } from "@/lib/i18n";

// The counter job: a patient asks for a medicine, the pharmacist needs it on screen in a second.
// One field in the top bar of every page. "/" or Ctrl+K puts the cursor in it from anywhere, matches from
// Fimea's register appear while typing, arrow keys and Enter open one. Without scripts it is a plain search form
// that leads to /app/find.
export function Finder({ t, initial = "", autoFocus = false, hotkey = true, size }: { t: Dict["w"]["find"]; initial?: string; autoFocus?: boolean; hotkey?: boolean; size?: "lg" }) {
  const router = useRouter();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLFormElement>(null);
  const [q, setQ] = useState(initial);
  const [found, setFound] = useState<{ for: string; total: number; hits: Hit[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [, startTransition] = useTransition();
  const term = q.trim();

  useEffect(() => {
    if (term.length < 2) return;
    const timer = setTimeout(() => {
      startTransition(async () => {
        const r = await lookup(term);
        setFound({ for: term, ...r });
        setActive(-1);
      });
    }, 140);
    return () => clearTimeout(timer);
  }, [term]);

  useEffect(() => {
    if (!hotkey) return;
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      const slash = e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey;
      const k = e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey);
      if (!slash && !k) return;
      // The shelf has its own "/" (filter the table); it marks its field, and the finder leaves "/" to it there.
      if (slash && document.querySelector("[data-slash]")) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [hotkey]);

  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    addEventListener("pointerdown", away);
    return () => removeEventListener("pointerdown", away);
  }, []);

  const hits = found && term.length >= 2 ? found.hits : [];
  const showing = open && term.length >= 2 && found !== null;
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      setOpen(false);
      return;
    }
    if (!showing || hits.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (e.key === "ArrowDown" ? (i + 1) % hits.length : (i <= 0 ? hits.length : i) - 1));
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      setOpen(false);
      router.push(`/app/pack/${hits[active].vnr}`);
    }
  };

  return (
    <form ref={box} action="/app/find" role="search" className="relative">
      <label className={`finder ${size === "lg" ? "finder-lg" : ""}`}>
        <IconSearch size={17} aria-hidden="true" className="shrink-0 text-ink-2" />
        <span className="sr-only">{t.label}</span>
        <input ref={input} name="q" type="search" value={q} autoFocus={autoFocus} autoComplete="off" enterKeyHint="search"
          role="combobox" aria-expanded={showing} aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined} aria-keyshortcuts={hotkey ? "/ Control+K" : undefined}
          placeholder={t.ph} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none" />
        {hotkey && <kbd aria-hidden="true" className="kbd hidden lg:inline-flex">/</kbd>}
      </label>
      <div id={`${id}-list`} role="listbox" aria-label={t.label} hidden={!showing} className="finder-pop">
        {showing && hits.length === 0 && <p className="px-4 py-3 text-sm text-ink-2">{fill(t.none, { q: found!.for })}</p>}
        {showing && hits.map((h, i) => (
          <Link key={h.vnr} id={`${id}-${i}`} role="option" aria-selected={i === active} href={`/app/pack/${h.vnr}`} onClick={() => setOpen(false)}
            className={`flex min-h-[52px] items-center gap-3 px-3 py-2 ${i === active ? "bg-raise-2" : "hover:bg-raise"}`}>
            <MedGlyph form={h.form} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{h.name} {h.strength}</span>
              <span className="tnum block truncate text-[13px] text-ink-2">{[h.size, `VNR ${h.vnr}`, h.mine && t.mine].filter(Boolean).join(" · ")}</span>
            </span>
            {h.short
              ? <span className="flex shrink-0 items-center gap-1 text-[13px] font-semibold text-risk-critical"><IconAlertTriangle size={15} aria-hidden="true" />{t.short}</span>
              : <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-ok"><IconCheck size={15} aria-hidden="true" />{t.ok}</span>}
          </Link>
        ))}
        {showing && found!.total > hits.length && (
          <Link href={`/app/find?q=${encodeURIComponent(found!.for)}`} onClick={() => setOpen(false)} className="link flex min-h-11 items-center border-t border-line px-4 text-sm font-medium">
            {fill(t.all, { n: found!.total })}
          </Link>
        )}
      </div>
    </form>
  );
}
