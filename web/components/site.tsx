import type { ReactNode } from "react";
import { IconCheck } from "@tabler/icons-react";
import { GlassCard } from "@/components/liquid-glass/glass-card";
import { GlassLayer } from "@/components/liquid-glass/glass-layer";
import { LangSwitch } from "@/components/lang-switch";
import { Pilvi, type Mood } from "@/components/mascot";
import { ScrollMark } from "@/components/scroll-mark";
import { MotionToggle } from "@/components/motion";
import { Painting } from "@/components/scene/painting";
import type { StageName } from "@/components/scene/sky-shader";
import { Logo } from "@/components/ui";
import { DICTS, fill, type Dict } from "@/lib/i18n";
import { getLang } from "@/lib/session";

/** What every public page carries besides its content: a skip link, and the switch that holds the painting still. */
export async function SiteChrome() {
  const u = DICTS[await getLang()].ui;
  return (
    <>
      <a href="#main" className="btn btn-sm sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50">{u.skip}</a>
      <MotionToggle labels={{ pause: u.motionPause, play: u.motionPlay }}
        className="glass-deep icon-btn fixed right-3 bottom-3 z-30 size-11 rounded-full" />
    </>
  );
}

/** Top bar of the public pages: the wordmark on the painting, the links together in one glass pill. */
export function SiteHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-3 py-4 sm:py-5">
      <Logo />
      {children && <nav aria-label="Site" className="glass-deep flex items-center gap-1 rounded-full p-1 text-sm font-semibold">{children}</nav>}
    </header>
  );
}

/**
 * The landing page's top bar: one capsule of liquid glass (components/liquid-glass, MIT) pinned to the top, bending
 * the page that scrolls under it. Once the page has scrolled it draws itself together into a shorter capsule.
 * Before the glass has drawn, and without WebGL 2, the capsule keeps the frosted CSS look it is given here.
 */
export function GlassNav({ children }: { children?: ReactNode }) {
  return (
    <>
      <ScrollMark />
      <header className="nav-dock">
        <div data-glass-host="" className="nav-cap glass-deep">
          <GlassLayer material="clear" tint={0.58} blur={7} swell={false} optics={NAV_GLASS} />
          <Logo />
          <nav aria-label="Site" className="flex items-center gap-1 text-sm font-semibold">{children}<LangSwitch className="min-h-11 rounded-full px-2.5 text-ink transition-colors duration-150 hover:bg-raise-2 sm:px-3" /></nav>
        </div>
      </header>
    </>
  );
}
// Glass in the ultramarine of the painting's night, with a bright line inside the rim and a little colour split where it bends.
const NAV_GLASS = { tintColor: "#090e30", borderColor: "#ffffff", borderAlpha: 0.32, dispersion: 0.4, saturation: 1.3 };

// The sign-in card: the kit's frosted card, tinted night blue like the landing's.
const AUTH_GLASS = { dark: { tintColor: "#0a1036" } };

export const navLink ="min-h-11 items-center rounded-full px-4 text-ink hover:bg-raise-2 transition-colors duration-150";

export type AuthSteps = { current: 1 | 2 | 3; of: string; items: { title: string; text: string }[] };
/** The three steps from nothing to a first forecast, shared by sign-up and the pharmacy step. */
export const firstSteps = (a: Dict["site"]["auth"], current: 1 | 2 | 3): AuthSteps => ({
  current, of: fill(a.stepOf, { n: current }),
  items: [{ title: a.s1, text: a.s1Sub }, { title: a.s2, text: a.s2Sub }, { title: a.s3, text: a.s3Sub }],
});

/**
 * Sign-in, sign-up and naming the pharmacy. On the painting: what the pharmacist is about to get, and for a new account
 * the three steps to the first forecast with the current one marked. Beside it, one glass card with the one form.
 */
export function AuthFrame({ title, lead, headline, about, steps, children, footer, mood = "calm", stage = "dusk" }: {
  title: string; lead?: string; headline: string; about?: string; steps?: AuthSteps; children: ReactNode; footer?: ReactNode; mood?: Mood; stage?: StageName;
}) {
  return (
    <main id="main" className="mx-auto grid w-full max-w-[1080px] flex-1 content-center items-center gap-x-16 gap-y-7 px-4 py-8 sm:px-6 lg:grid-cols-[minmax(0,1fr)_440px]">
      <Painting stage={stage} />
      <SiteChrome />
      <div>
        <div className="flex items-center justify-between gap-3">
          <Logo />
          <LangSwitch className="glass-deep min-h-11 rounded-full px-3.5 text-sm font-semibold text-ink" />
        </div>
        <div className="relative isolate mt-5 w-fit max-w-full lg:mt-10">
          <div aria-hidden="true" className="sky-scrim" />
          <p className="display on-sky max-w-[12ch] text-[40px] sm:text-[56px] lg:text-[76px]">{headline}</p>
          {about && <p className="on-sky mt-4 hidden max-w-[44ch] text-[17px] leading-relaxed lg:block">{about}</p>}
        </div>
        {steps && (
          <ol className="mt-8 hidden max-w-[440px] flex-col gap-2.5 lg:flex">
            {steps.items.map((s, i) => {
              const n = i + 1, on = n === steps.current, done = n < steps.current;
              return (
                <li key={s.title} aria-current={on ? "step" : undefined}
                  className={`flex items-start gap-3.5 rounded-[16px] p-3.5 ${on ? "bg-paper text-paper-ink" : "glass-deep"}`}>
                  <span className={`figure flex size-9 shrink-0 items-center justify-center rounded-full text-[20px] ${on ? "bg-paper-ink text-paper" : "bg-raise-2"}`}>
                    {done ? <IconCheck size={18} aria-hidden="true" /> : n}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[15px] font-semibold">{s.title}</span>
                    <span className={`block text-sm ${on ? "" : "text-ink-2"}`}>{s.text}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      <div className="relative">
        <div className="absolute -top-9 right-5 z-10"><Pilvi mood={mood} size={76} /></div>
        <GlassCard className="rounded-[20px] p-6 sm:p-7" blur={8} tint={0.74} optics={AUTH_GLASS}>
          {steps && <p className="cap mb-2">{steps.of}</p>}
          <h1 className="max-w-[16ch] text-[26px] leading-tight font-semibold">{title}</h1>
          {lead && <p className="mt-1.5 text-[15px] text-ink-2">{lead}</p>}
          <div className="mt-5">{children}</div>
          {footer && <p className="mt-5 border-t border-line pt-4 text-sm text-ink-2">{footer}</p>}
        </GlassCard>
      </div>
    </main>
  );
}
