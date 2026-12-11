"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { IconAlertTriangle, IconArrowRight, IconCheck, IconCreditCard, IconLock, IconLockOpen, IconSearch } from "@tabler/icons-react";
import { MedGlyph } from "@/components/med-glyph";
import { isStill, onMotionChange } from "@/components/motion";
import type { Dict } from "@/lib/i18n";

// The landing's "How it works": the pharmacist's five steps from a first search to an unlocked plan, as tabs.
// Each step has a small scene built from what the product really shows: the medicine in the scenes is the first row
// of tonight's bulletin, passed in by the page, and the prices and the four legal routes are the real ones.
// The steps follow the scroll: in the page's section (data-flow-track) an empty block after the card (data-flow-room) is
// sized here, the card stays pinned under
// the nav, and each stretch of scrolling moves on one step; picking a step scrolls to it. When the card is taller than
// the window the steps play one after another on a timer instead, start again after the last, and stop for good once a
// step is picked; pointing at the steps or focusing anything inside holds them. With reduced motion, or the page's pause
// switch, nothing plays and nothing animates: every scene shows its finished state and the steps are tabs.

/** The medicine shown in the scenes: today's first bulletin row, with its dates and chance already written out. */
export type FlowSample = {
  query: string; name: string; sub: string | null; vnr: string; form: string | null; short: boolean;
  announced: string | null; expected: string | null; chance: number; line: string | null;
};
/** The section's own words plus the few it shares with the lookup and the billing page. */
export type FlowWords = Dict["site"]["flow"] & {
  placeholder: string; short: string; ok: string; ours: string;
  planName: string; planUnit: string; packName: string; packUnit: string;
};

const N = 5;
// Pinned in the middle of the window, never closer to the top than this (under the nav). Each step lasts this share of
// the window's height.
const PIN_TOP = 96;
const STEP_VH = 0.4;
const REDUCED = "(prefers-reduced-motion: reduce)";
function watchStill(fn: () => void) {
  const mq = matchMedia(REDUCED);
  mq.addEventListener("change", fn);
  const off = onMotionChange(fn);
  return () => { mq.removeEventListener("change", fn); off(); };
}
const readStill = () => isStill() || matchMedia(REDUCED).matches;
const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;
const tile = "rounded-[14px] bg-raise shadow-[inset_0_0_0_1px_var(--line)]";

/** The query, typed one letter at a time. The whole word is always there for a screen reader. */
function Typed({ text, animate }: { text: string; animate: boolean }) {
  const [n, setN] = useState(animate ? 0 : text.length);
  useEffect(() => {
    if (!animate) return;
    let i = 0;
    const id = setInterval(() => {
      i += 1;
      setN(i);
      if (i >= text.length) clearInterval(id);
    }, 85);
    return () => clearInterval(id);
  }, [animate, text]);
  return (
    <>
      <span aria-hidden="true">{text.slice(0, n)}</span>
      <span className="sr-only">{text}</span>
      {animate && <span aria-hidden="true" className="flow-caret" />}
    </>
  );
}

function Status({ short, label }: { short: boolean; label: string }) {
  return short ? (
    <span className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-risk-critical"><IconAlertTriangle size={17} aria-hidden="true" />{label}</span>
  ) : (
    <span className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-ok"><IconCheck size={17} aria-hidden="true" />{label}</span>
  );
}

type SceneProps = { t: FlowWords; sample: FlowSample | null; anim: boolean };

function Search({ t, sample, anim }: SceneProps) {
  return (
    <div className="mx-auto w-full max-w-[440px]">
      <div className="flow-capsule">
        <IconSearch size={19} aria-hidden="true" className="ml-4 shrink-0 text-ink-2" />
        <span className="min-w-0 flex-1 truncate text-[16px]">
          {sample ? <Typed text={sample.query} animate={anim} /> : <span className="text-ink-3">{t.placeholder}</span>}
        </span>
        <span aria-hidden="true" className="mr-1.5 flex size-10 shrink-0 items-center justify-center rounded-full bg-raise-2 text-ink-2"><IconArrowRight size={18} /></span>
      </div>
      {sample && (
        <div className={`flow-in mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-4 ${tile}`} style={delay(500 + sample.query.length * 85)}>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold">{sample.name}</p>
            <p className="tnum text-[13px] text-ink-2">VNR {sample.vnr}</p>
          </div>
          <Status short={sample.short} label={sample.short ? t.short : t.ok} />
        </div>
      )}
    </div>
  );
}

function Forecast({ t, sample }: SceneProps) {
  if (!sample) return <p className="mx-auto max-w-[36ch] text-center text-[15px] text-ink-2">{t.s2}</p>;
  return (
    <div className="mx-auto w-full max-w-[440px]">
      <div className="flow-in flex flex-wrap items-center gap-x-3 gap-y-2">
        <MedGlyph form={sample.form} size={44} />
        <div className="min-w-0 flex-1">
          <p className="text-[17px] leading-tight font-semibold break-words">{sample.name}</p>
          {sample.sub && <p className="truncate text-[13px] text-ink-2">{sample.sub}</p>}
        </div>
        {!(sample.short && sample.announced) && <Status short={sample.short} label={sample.short ? t.short : t.notShort} />}
      </div>
      {sample.short && sample.announced && (
        <dl className={`mt-4 grid gap-2.5 ${sample.expected ? "grid-cols-2" : ""}`}>
          <div className={`flow-in p-3.5 ${tile}`} style={delay(150)}>
            <dt className="cap">{t.back}</dt><dd className="figure mt-1.5 text-[22px] sm:text-[26px]">{sample.announced}</dd>
          </div>
          {sample.expected && (
            <div className={`flow-in p-3.5 ${tile}`} style={delay(300)}>
              <dt className="cap">{t.ours}</dt><dd className="figure mt-1.5 text-[22px] text-risk-critical sm:text-[26px]">{sample.expected}</dd>
            </div>
          )}
        </dl>
      )}
      {sample.line && (
        <div className="flow-in mt-4" style={delay(450)}>
          <div aria-hidden="true" className="flow-meter"><span style={{ width: `${Math.max(2, Math.round(sample.chance * 100))}%` }} /></div>
          <p className="mt-2.5 text-[15px]">{sample.line}</p>
        </div>
      )}
    </div>
  );
}

function Options({ t }: SceneProps) {
  const routes = [[t.r1, t.who1], [t.r2, t.who2], [t.r3, t.who3], [t.r4, t.who4]];
  return (
    <div className="mx-auto w-full max-w-[480px]">
      <ol className="flex flex-col gap-2">
        {routes.map(([what, who], i) => (
          <li key={what} className={`flow-in flex items-center gap-3.5 px-3.5 py-2.5 ${tile}`} style={delay(i * 140)}>
            <span aria-hidden="true" className="figure flex size-8 shrink-0 items-center justify-center rounded-full bg-raise-2 text-[18px]">{i + 1}</span>
            <span className="min-w-0">
              <span className="block text-[15px] leading-snug font-semibold">{what}</span>
              <span className="block text-[13px] text-ink-2">{who}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="flow-in mt-3.5 text-[13px] leading-relaxed text-ink-2" style={delay(620)}>
        <strong className="font-semibold text-ink">{t.never}</strong> {t.law}
      </p>
    </div>
  );
}

function Pay({ t }: SceneProps) {
  const rows = [[t.planName, "€49", t.planUnit], [t.packName, "€19", t.packUnit]];
  return (
    <div className="mx-auto w-full max-w-[440px]">
      <p className="flow-in cap flex items-center gap-2"><IconCreditCard size={16} aria-hidden="true" />{t.checkout}</p>
      <ul className="mt-3 flex flex-col gap-2">
        {rows.map(([name, price, unit], i) => (
          <li key={name} className={`flow-in flex items-center justify-between gap-4 px-4 py-3 ${tile}`} style={delay(140 + i * 140)}>
            <span className="text-[15px] font-semibold">{name}</span>
            <span className="text-right"><span className="figure block text-[30px]">{price}</span><span className="block text-[13px] text-ink-2">{unit}</span></span>
          </li>
        ))}
      </ul>
      <p className="flow-in mt-3.5 flex items-center gap-2 text-[13px] text-ink-2" style={delay(480)}><IconLock size={15} aria-hidden="true" className="shrink-0" />{t.mor}</p>
    </div>
  );
}

function Unlock({ t }: SceneProps) {
  const party = "flex h-9 shrink-0 items-center rounded-full bg-raise-2 px-3.5 text-[13px] font-semibold shadow-[inset_0_0_0_1px_var(--line-2)]";
  return (
    <div className="mx-auto w-full max-w-[440px]">
      <div className="flow-in flex items-center gap-3 pt-5">
        <span className={party}>{t.paid}</span>
        <span className="relative flex-1">
          <span className="cap absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap">{t.webhook}</span>
          <span aria-hidden="true" className="flow-wire"><span className="flow-dot" /></span>
        </span>
        <span className={party}>Shortcast</span>
      </div>
      <div className="flow-in mt-6 flex items-center gap-3.5" style={delay(1300)}>
        <span aria-hidden="true" className="flow-lock"><IconLock size={24} className="flow-lock-a" /><IconLockOpen size={24} className="flow-lock-b" /></span>
        <p className="display text-[34px]">{t.unlocked}</p>
      </div>
      <ul className="mt-4 space-y-2 text-[15px]">
        {[t.got1, t.got2].map((x, i) => (
          <li key={x} className="flow-in flex items-start gap-2.5" style={delay(1500 + i * 150)}><IconCheck size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-ok" />{x}</li>
        ))}
      </ul>
    </div>
  );
}

const SCENES: ((p: SceneProps) => ReactNode)[] = [Search, Forecast, Options, Pay, Unlock];

export function HowItWorks({ t, sample }: { t: FlowWords; sample: FlowSample | null }) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const [step, setStep] = useState(0);
  const [auto, setAuto] = useState(true);       // false once the reader picks a step
  const [seen, setSeen] = useState(false);      // the section is on screen
  const [hover, setHover] = useState(false);    // a mouse rests on the steps
  const [inside, setInside] = useState(false);  // keyboard focus is inside
  // Still on the server, so the page arrives with every scene finished and plays only once the browser says it may.
  const still = useSyncExternalStore(watchStill, readStill, () => true);
  const anim = seen && !still;
  // Scroll-driven: the page's track (the section) and the marker where the pinned card would sit if it scrolled.
  const [scrolly, setScrolly] = useState(false);
  const geo = useRef<{ start: HTMLElement | null; stride: number; top: number }>({ start: null, stride: 0, top: PIN_TOP });
  const playing = anim && auto && !scrolly;

  useEffect(() => {
    const track = root.current?.closest<HTMLElement>("[data-flow-track]");
    const start = track?.querySelector<HTMLElement>("[data-flow-start]");
    const pin = start?.nextElementSibling as HTMLElement | null | undefined;
    const room = track?.querySelector<HTMLElement>("[data-flow-room]");
    if (still || !track || !start || !pin || !room) return;
    let on = false, raf = 0;
    const read = () => {
      raf = 0;
      if (!on) return;
      const d = geo.current.top - start.getBoundingClientRect().top;
      setStep(Math.max(0, Math.min(N - 1, Math.floor(d / geo.current.stride))));
    };
    const layout = () => {
      const stride = Math.round(innerHeight * STEP_VH);
      const top = Math.max(PIN_TOP, Math.round((innerHeight - pin.offsetHeight) / 2));
      on = pin.offsetHeight + PIN_TOP + 16 <= innerHeight;
      geo.current = { start, stride, top };
      pin.style.top = on ? `${top}px` : "";
      // The room the pinned card scrolls through: every step a stride, the last half a stride longer before it lets go.
      if (on) { track.dataset.scrolly = ""; room.style.height = `${Math.round(stride * (N - 0.5))}px`; }
      else { delete track.dataset.scrolly; room.style.height = ""; }
      setScrolly(on);
      read();
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(read); };
    const first = requestAnimationFrame(layout);
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", layout);
    return () => {
      cancelAnimationFrame(first); cancelAnimationFrame(raf);
      removeEventListener("scroll", onScroll); removeEventListener("resize", layout);
      delete track.dataset.scrolly; room.style.height = ""; pin.style.top = "";
      setScrolly(false);
    };
  }, [still]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const steps = [[t.s1Title, t.s1], [t.s2Title, t.s2], [t.s3Title, t.s3], [t.s4Title, t.s4], [t.s5Title, t.s5]];
  const pick = (i: number, focus = false) => {
    setAuto(false);
    setStep(i);
    if (focus) tabs.current[i]?.focus({ preventScroll: scrolly });
    // Scroll-driven, the step is a place on the page: go to the middle of its stretch.
    const { start, stride, top } = geo.current;
    if (scrolly && start) scrollBy({ top: i * stride + stride / 2 - (top - start.getBoundingClientRect().top), behavior: "smooth" });
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    const to = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % N
      : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i + N - 1) % N
      : e.key === "Home" ? 0 : e.key === "End" ? N - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    pick(to, true);
  };

  return (
    <div ref={root} className="flow grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-10"
      data-anim={anim ? "" : undefined} data-hold={hover || inside ? "" : undefined}
      onFocus={() => setInside(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setInside(false); }}>
      <div role="tablist" aria-label={t.title} className="flex items-center lg:flex-col lg:items-stretch"
        onPointerEnter={(e) => { if (e.pointerType === "mouse") setHover(true); }} onPointerLeave={() => setHover(false)}>
        {steps.map(([title, text], i) => (
          <button key={title} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" id={`${id}t${i}`}
            aria-selected={i === step} aria-controls={`${id}p${i}`} tabIndex={i === step ? 0 : -1}
            onClick={() => pick(i)} onKeyDown={(e) => onKey(e, i)} className={`flow-tab ${i < N - 1 ? "flex-1" : ""}`}>
            <span className="flow-mark">
              <span aria-hidden="true" className="flow-disc figure">{i + 1}</span>
              {i < N - 1 && <span aria-hidden="true" className="flow-seg"><span className="flow-fill" data-done={i < step ? "" : undefined} /></span>}
            </span>
            <span className="sr-only lg:not-sr-only lg:block lg:pt-2 lg:pb-4">
              <span className="sr-only">{i + 1}. </span>
              <span className="flow-title">{title}</span>
              <span className="flow-text">{text}</span>
            </span>
          </button>
        ))}
      </div>

      {/* On a phone the steps are five numbers in a row, so the words of the chosen one stand here. All five share one grid cell: the block is as tall as the longest and nothing below it jumps. */}
      <div aria-hidden="true" className="grid lg:hidden">
        {steps.map(([title, text], i) => (
          <div key={title} className={`[grid-area:1/1] ${i === step ? "" : "invisible"}`}>
            <p className="cap">{t.stepOf.replace("{n}", String(i + 1)).replace("{m}", String(N))}</p>
            <p className="mt-1.5 text-[20px] leading-snug font-semibold">{title}</p>
            <p className="mt-1.5 text-[15px] text-ink-2">{text}</p>
          </div>
        ))}
      </div>

      <div className="flow-frame">
        {playing && (
          <span key={step} aria-hidden="true" className="flow-dwell"
            onAnimationEnd={() => { if (!readStill()) setStep((step + 1) % N); }} />
        )}
        <div className="grid h-full">
          {SCENES.map((Scene, i) => (
            <div key={i} role="tabpanel" id={`${id}p${i}`} aria-labelledby={`${id}t${i}`} tabIndex={i === step ? 0 : -1}
              className={`flow-scene flex min-h-[300px] flex-col justify-center p-4 [grid-area:1/1] sm:p-7 lg:min-h-[400px] ${i === step ? "" : "invisible"}`}>
              {/* A new key when the step is chosen, or when motion is switched: the scene starts again from its first frame. */}
              <Scene key={`${i === step}${anim}`} t={t} sample={sample} anim={anim && i === step} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
