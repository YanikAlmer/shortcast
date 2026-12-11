import Form from "next/form";
import Link from "next/link";
import { IconAlertTriangle, IconArrowRight, IconBasket, IconBook2, IconCheck, IconFlag, IconListCheck, IconScale, IconSearch, IconSection, IconX } from "@tabler/icons-react";
import { HowItWorks, type FlowSample } from "@/components/how-it-works";
import { IceFooter } from "@/components/ice-footer";
import { Bulletin, CARD_GLASS, MovingDateChart, substance } from "@/components/landing";
import { GlassCard } from "@/components/liquid-glass/glass-card";
import { GlassLayer } from "@/components/liquid-glass/glass-layer";
import { Pilvi, type Mood } from "@/components/mascot";
import { GlassPills } from "@/components/glass-pills";
import { Painting } from "@/components/scene/painting";
import { GlassNav, navLink, SiteChrome } from "@/components/site";
import { landing, searchPacks, trackRecord } from "@/lib/data";
import { lookupStatus } from "@/lib/search";
import { onsetPairs } from "@/lib/onset-rank";
import { DICTS, fill, LOCALE } from "@/lib/i18n";
import { getLang } from "@/lib/session";
import { cookies } from "next/headers";
import { ScenerySwitch } from "@/components/scenery-switch";
import { SCENERY_COOKIE, sceneryOf } from "@/lib/scenery";

export const dynamic = "force-dynamic";

const signup = "/login?mode=signup";
// The lookup capsule: clear glass in the ultramarine of the painting's night, a bright line inside the rim, a little colour split where it bends.
const LOOKUP_GLASS = { tintColor: "#090e30", borderColor: "#ffffff", borderAlpha: 0.36, dispersion: 0.4, saturation: 1.3 };
const cta = "btn min-h-[52px] px-6 text-[15px]";
// Type on the open painting: its block, and no wider, stands on a soft plate of night (.sky-scrim).
const plate = "relative isolate w-fit max-w-full";

// How many matches the public lookup lists; the rest are counted and wait behind the sign-up.
const LOOKUP_ROWS = 5;

export default async function Home(props: PageProps<"/">) {
  const raw = (await props.searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 80) ?? "";
  const [{ onset, counts }, { outlook, moving, today }, lang, search] = await Promise.all([
    trackRecord(), landing(), getLang(), q ? searchPacks(q) : Promise.resolve({ rows: [], total: 0 }),
  ]);
  const found = search.rows;
  const status = lookupStatus(DICTS[lang].site, q, search.total);
  // The ranking against the rule of thumb in plain words: the 13-date headline once a run has it, else its one test date.
  const rank = onsetPairs(onset?.metrics);
  const day = new Date(today);
  const { site: t, ui } = DICTS[lang];
  // The landscape the visitor last picked (lib/scenery.ts), so the painting starts on it; the countries in their language.
  const scenery = sceneryOf((await cookies()).get(SCENERY_COOKIE)?.value);
  const region = new Intl.DisplayNames([LOCALE[lang]], { type: "region" });
  const sceneryNames = { fi: region.of("FI") ?? "Finland", ch: region.of("CH") ?? "Switzerland" };
  // Pilvi wears the weather: of the medicine just looked up, or else of today's outlook.
  const mood: Mood = q && found.length ? (found.some((f) => f.shortage_active) ? "storm" : "calm") : outlook.some((r) => r.shortage_active) ? "watch" : "calm";
  // The medicine the "How it works" scenes show: the first row of tonight's bulletin, in the reader's language.
  const top = outlook[0];
  const date = (d: Date | number, o: Intl.DateTimeFormatOptions) => new Date(d).toLocaleDateString(LOCALE[lang], { timeZone: "UTC", ...o });
  const pct = (p: number) => `${Math.round(p * 100)}%`;
  const chance = top ? (top.shortage_active ? top.slip : top.onset) : null;
  const sample: FlowSample | null = top ? {
    query: top.name, name: [top.name, top.strength].filter(Boolean).join(" "), sub: top.substance_names ? substance(top.substance_names) : null,
    vnr: top.vnr, form: top.form, short: top.shortage_active,
    announced: top.shortage_end ? date(top.shortage_end, { day: "numeric", month: "short", year: "numeric" }) : null,
    expected: top.predicted_end ? date(top.predicted_end, { month: "short", year: "numeric" }) : null,
    chance: chance ?? 0,
    line: chance == null ? null : top.shortage_active ? fill(t.flow.later, { p: pct(chance) })
      : fill(t.flow.onset, { p: pct(chance), date: date(+new Date(onset?.as_of ?? day) + 42 * 86_400_000, { day: "numeric", month: "short" }) }),
  } : null;
  const plan = DICTS[lang].w.plan, med = DICTS[lang].w.med;
  const flowWords = { ...t.flow, placeholder: t.lookupPlaceholder, short: t.lookupShort, ok: t.lookupOk, ours: med.backOurs,
    planName: plan.subTitle, planUnit: plan.subUnit, packName: plan.packTitle, packUnit: plan.packUnit };

  return (
    <main id="main" className="flex-1 overflow-x-clip">
      {/* The painting walks through one polar day as the page scrolls: each section's data-stage is its hour. */}
      <Painting follow stage="night" scenery={scenery} />
      <SiteChrome />
      {/* On a phone or small tablet the nav capsule has no room for the flags: they float beside the pause switch, the painting's other control. */}
      <ScenerySwitch initial={scenery} names={sceneryNames} className="glass-deep fixed right-16 bottom-3 z-30 flex rounded-full px-1 md:hidden" />
      <div className="mx-auto w-full max-w-[1240px] px-4 sm:px-6">
        <GlassNav>
          <ScenerySwitch initial={scenery} names={sceneryNames} className="hidden md:flex" />
          <a href="#how" className={`${navLink} hidden sm:inline-flex`}>{t.flow.title}</a>
          <a href="#ch" className={`${navLink} hidden md:inline-flex`}>{t.ch.nav}</a>
          <a href="#price" className={`${navLink} hidden sm:inline-flex`}>{t.navPrices}</a>
          <Link href="/track-record" className={`${navLink} hidden lg:inline-flex`}>{t.navTrack}</Link>
          <Link href="/login" className={`${navLink} inline-flex`}>{t.auth.toSignin}</Link>
        </GlassNav>

        {/* HERO: the headline, one line, the lookup, one action. The glass forecasters float in the free sky around them. */}
        <section data-stage="night" className="relative isolate flex min-h-[100svh] flex-col items-center justify-center pt-40 pb-16 text-center lg:pt-28">
          <GlassPills mood={mood} title={ui.forecaster} />
          <div className="relative isolate flex flex-col items-center">
            <div aria-hidden="true" className="sky-scrim" />
            <h1 data-pills-anchor="" className="display on-sky text-[clamp(44px,12.4vw,84px)] lg:text-[clamp(84px,7.4vw,116px)]">
              <span className="block">Know what </span>
              <span className="block">runs short </span>
              <span className="block">before it does</span>
            </h1>
            <p className="on-sky mt-5 max-w-[36ch] text-[17px] sm:text-[19px]">Medicine shortage forecasts for pharmacies, six weeks ahead.</p>
          </div>

          <div id="lookup" data-pills-avoid="" className="relative z-10 mt-8 w-full max-w-[560px] scroll-mt-28">
            <Form action="/" scroll={false} role="search" data-glass-host="" className="lookup glass-deep">
              <GlassLayer material="clear" tint={0.56} blur={6} swell={false} optics={LOOKUP_GLASS} />
              <IconSearch size={20} aria-hidden="true" className="ml-4 shrink-0 text-ink-2" />
              <input name="q" type="search" defaultValue={q} aria-label={t.lookupLabel} placeholder={t.lookupPlaceholder}
                autoComplete="off" enterKeyHint="search" minLength={2} required className="lookup-input" />
              <button type="submit" aria-label={t.lookupBtn} title={t.lookupBtn} className="icon-btn mr-1.5 size-11 shrink-0 rounded-full bg-raise-2"><IconArrowRight size={20} aria-hidden="true" /></button>
            </Form>
            {q && (
              <GlassCard className="mt-3 rounded-[20px] p-4 text-left sm:p-5" blur={8} tint={0.72} optics={CARD_GLASS}>
                <div className="flex items-center justify-between gap-3">
                  <p role="status" className="cap">{fill(status.text, status.vars)}</p>
                  <Link href="/#lookup" scroll={false} aria-label={t.lookupClear} className="icon-btn -my-2 -mr-2"><IconX size={18} aria-hidden="true" /></Link>
                </div>
                {found.length > 0 && (
                  <ul className="mt-2">
                    {found.slice(0, LOOKUP_ROWS).map((f) => (
                      <li key={f.vnr} data-mood={f.shortage_active ? "storm" : "calm"} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-[15px] font-semibold">{f.name} {f.strength}</p>
                          <p className="tnum truncate text-[13px] text-ink-2">{[f.size_text && (/^\d+$/.test(f.size_text) ? fill(DICTS[lang].grid.packOf, { n: f.size_text }) : f.size_text), `VNR ${f.vnr}`].filter(Boolean).join(" · ")}</p>
                        </div>
                        {f.shortage_active ? (
                          <span className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-risk-critical"><IconAlertTriangle size={17} aria-hidden="true" />{t.lookupShort}</span>
                        ) : (
                          <span className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-ok"><IconCheck size={17} aria-hidden="true" />{t.lookupOk}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {search.total > LOOKUP_ROWS && <p className="border-t border-line pt-3 text-[13px] text-ink-2">{fill(t.lookupMore, { n: search.total - LOOKUP_ROWS })}</p>}
              </GlassCard>
            )}
            {q && <Link href={signup} data-glass-host="" className={`${cta} mt-6`}><GlassLayer material="tinted" />{t.lookupCta}<IconArrowRight size={18} aria-hidden="true" /></Link>}
          </div>
        </section>
        {/* /HERO */}

        {/* 1. What the forecast says tonight. */}
        <section data-stage="night" className="pt-10 lg:pt-16" aria-labelledby="bulletin-h">
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
            <div className={plate}>
              <div aria-hidden="true" className="sky-scrim" />
              <h2 id="bulletin-h" className="display on-sky text-[40px] sm:text-[60px]">Tonight&apos;s bulletin</h2>
              <p className="on-sky mt-4 max-w-[46ch] text-[17px] leading-relaxed">The medicines to watch in Finland today.</p>
            </div>
            <div className={plate}>
              <div aria-hidden="true" className="sky-scrim sky-scrim-sm" />
              <p className="cap on-sky pb-1.5">{day.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}</p>
            </div>
          </div>
          <Bulletin rows={outlook.slice(0, 3)} forecastAsOf={onset?.as_of ?? day} />
        </section>

        {/* 2. The second forecast, on one real shortage: its return date kept moving. */}
        <section data-stage="dawn" className="pt-28 lg:pt-40" aria-labelledby="moving-h">
          <div className={plate}>
            <div aria-hidden="true" className="sky-scrim" />
            <h2 id="moving-h" className="display on-sky text-[40px] sm:text-[60px]">When is it really back?</h2>
            <p className="on-sky mt-4 max-w-[46ch] text-[17px] leading-relaxed">Return dates often move. We keep every earlier version of the page, so we see each change and give you our own date.</p>
          </div>
          {moving ? <div className="panel mt-8 p-6 sm:p-9"><MovingDateChart m={moving} today={day} /></div> : null}
        </section>

        {/* 3. How the forecast is made, told by the forecasters themselves. The voice is theirs; every fact is the pipeline's
            (pipeline/ingest_fimea.py, keenable_signals.py, keenable_history.py, forecast_onset.py) and the figures are the last backtest's. */}
        <section data-stage="day" className="pt-28 lg:pt-40" aria-labelledby="shift-h">
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
            <div className={plate}>
              <div aria-hidden="true" className="sky-scrim" />
              <p className="cap on-sky">Station log</p>
              <h2 id="shift-h" className="display on-sky mt-2 text-[40px] sm:text-[60px]">Meet the night shift</h2>
              <p className="on-sky mt-4 max-w-[46ch] text-[17px] leading-relaxed">We are Pilvi, the forecasters. You sleep, we read.</p>
            </div>
            <div aria-hidden="true" className="flex items-end gap-1 pr-1"><Pilvi mood="calm" size={84} /><Pilvi mood="watch" size={62} /></div>
          </div>
          <GlassCard className="mt-8 rounded-[20px] p-6 sm:p-8" blur={8} tint={0.72} optics={CARD_GLASS}>
            <ol className="grid gap-x-10 gap-y-8 lg:grid-cols-3">
              <li>
                <span className="flex size-11 items-center justify-center rounded-full bg-paper text-paper-ink"><IconBook2 size={22} aria-hidden="true" /></span>
                <h3 className="mt-4 text-[19px] font-semibold">First we read</h3>
                <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">
                  Fimea&apos;s whole register and its shortage list, cover to cover. Then we bring in the night&apos;s post from the web:
                  regulators abroad, shortage news, and the return-date pages with their older versions.
                </p>
              </li>
              <li>
                <span className="flex size-11 items-center justify-center rounded-full bg-paper text-paper-ink"><IconFlag size={22} aria-hidden="true" /></span>
                <h3 className="mt-4 text-[19px] font-semibold">Then we warn</h3>
                <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">
                  A medicine gets a warning flag when trouble gathers near it: another pack with the same substance is short,
                  its maker has other shortages, or it is running out abroad.
                </p>
              </li>
              <li>
                <span className="flex size-11 items-center justify-center rounded-full bg-paper text-paper-ink"><IconScale size={22} aria-hidden="true" /></span>
                <h3 className="mt-4 text-[19px] font-semibold">And we doubt ourselves</h3>
                {rank ? (
                  <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">
                    Forecasters miss. Take one pack that went short and one that did not: on past shortages our ranking put
                    the right one higher in <strong className="font-semibold text-ink">about {rank.ours} of 100 such pairs</strong>
                    {rank.dates ? `, averaged over ${rank.dates} weekly tests` : ""}, a pharmacist&apos;s rule of thumb in about {rank.rule}.
                    We still miss most shortages, so read us as an early warning, not a promise.
                  </p>
                ) : (
                  <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">We test ourselves on shortages that have already happened, and we show what we missed.</p>
                )}
              </li>
            </ol>
            <div className="mt-7 flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t border-line pt-5">
              <p className="cap">By morning the bulletin is on your screen.</p>
              <Link href="/track-record" className="btn btn-ghost min-h-11">See the full test<IconArrowRight size={18} aria-hidden="true" /></Link>
            </div>
          </GlassCard>
        </section>

        {/* 4. How a pharmacy uses it, step by step: the one section that plays. Scrolling moves the steps on: the component
            sizes the empty room after the card (data-flow-room; padding would not count, a pinned box only travels through its
            parent's content) and the card stays pinned under the nav while that room passes. */}
        <section id="how" data-stage="front" data-flow-track="" className="scroll-mt-24 pt-28 lg:pt-40" aria-labelledby="flow-h">
          <div className={plate}>
            <div aria-hidden="true" className="sky-scrim" />
            <h2 id="flow-h" className="display on-sky text-[40px] sm:text-[60px]">{t.flow.title}</h2>
            <p className="on-sky mt-4 max-w-[46ch] text-[17px] leading-relaxed">{t.flow.lead}</p>
          </div>
          <div data-flow-start="" aria-hidden="true" className="mt-8" />
          <div className="in-data-scrolly:sticky in-data-scrolly:top-24">
            <GlassCard className="rounded-[20px] p-4 sm:p-8" blur={8} tint={0.72} optics={CARD_GLASS}>
              <HowItWorks t={flowWords} sample={sample} />
            </GlassCard>
          </div>
          <div data-flow-room="" aria-hidden="true" />
        </section>

        {/* 5. The second country. Its words (lib/i18n.ts site.ch) claim only what the Swiss pages state themselves: a demo
            pharmacy, a substance ranking for vital medicines, a draft plan. Same hour as the section before it. */}
        <section id="ch" data-stage="front" className="scroll-mt-24 pt-28 lg:pt-40" aria-labelledby="ch-h">
          <div className={plate}>
            <div aria-hidden="true" className="sky-scrim" />
            <p className="cap on-sky">{t.ch.kicker}</p>
            <h2 id="ch-h" className="display on-sky mt-2 text-[40px] sm:text-[60px]">{t.ch.title}</h2>
            <p className="on-sky mt-4 max-w-[46ch] text-[17px] leading-relaxed">{t.ch.lead}</p>
          </div>
          <GlassCard className="mt-8 rounded-[20px] p-6 sm:p-8" blur={8} tint={0.72} optics={CARD_GLASS}>
            <ul className="grid gap-x-10 gap-y-8 lg:grid-cols-3">
              {([[IconBasket, t.ch.c1Title, t.ch.c1], [IconListCheck, t.ch.c2Title, t.ch.c2], [IconSection, t.ch.c3Title, t.ch.c3]] as const).map(([Icon, title, text]) => (
                <li key={title}>
                  <span className="flex size-11 items-center justify-center rounded-full bg-paper text-paper-ink"><Icon size={22} aria-hidden="true" /></span>
                  <h3 className="mt-4 text-[19px] font-semibold">{title}</h3>
                  <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{text}</p>
                </li>
              ))}
            </ul>
            <div className="mt-7 border-t border-line pt-5">
              <Link href="/app/stockup" className="btn btn-ghost min-h-11">{t.ch.cta}<IconArrowRight size={18} aria-hidden="true" /></Link>
            </div>
          </GlassCard>
        </section>

        {/* 6. What it costs. */}
        <section id="price" data-stage="dusk" className="scroll-mt-24 pt-28 lg:pt-40" aria-labelledby="price-h">
          <div className={plate}>
            <div aria-hidden="true" className="sky-scrim" />
            <h2 id="price-h" className="display on-sky text-[40px] sm:text-[60px]">What it costs</h2>
            <p className="on-sky mt-4 max-w-[46ch] text-[17px] leading-relaxed">Start free. Pay when you need more.</p>
          </div>
          <div className="mt-8 grid gap-3 lg:grid-cols-3">
            {[
              { name: "Free", price: "€0", unit: "no card", lines: ["10 medicines watched"], go: "Watch 10 medicines free", main: false },
              { name: "Pharmacy plan", price: "€49", unit: "per location, per month, plus VAT", lines: ["Up to 500 medicines watched per location", "100 credits every month per location"], go: "Start free, upgrade later", main: true },
              { name: "Credit pack", price: "€19", unit: "for 50 credits, plus VAT", lines: ["1 credit = one check of what you may give instead, or one patient contact", "No usable answer, no charge"], go: "", main: false },
            ].map((p) => (
              <GlassCard key={p.name} className="flex flex-col rounded-[20px] p-6" blur={8} tint={p.main ? 0.62 : 0.76} optics={CARD_GLASS}>
                <h3 className="text-[17px] font-semibold">{p.name}</h3>
                <p className="mt-2 flex items-baseline gap-2.5"><span className="figure text-[64px]">{p.price}</span><span className="text-sm text-ink-2">{p.unit}</span></p>
                <ul className="mt-4 mb-6 space-y-2 text-[15px]">
                  {p.lines.map((x) => <li key={x} className="flex items-start gap-2.5"><IconCheck size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-ok" />{x}</li>)}
                </ul>
                {p.go && <Link href={signup} className={`btn mt-auto min-h-11 ${p.main ? "" : "btn-ghost"}`}>{p.go}<IconArrowRight size={18} aria-hidden="true" /></Link>}
              </GlassCard>
            ))}
          </div>
          <div className={`${plate} mt-6`}>
            <div aria-hidden="true" className="sky-scrim sky-scrim-sm" />
            <p className="on-sky text-[15px]">Paid through CREEM, the merchant of record. Cancel any month. No patient records.</p>
          </div>
        </section>

        {/* The closing scene: a block of ice in the snow. The last word and action reuse the hero's headline and the free plan's button. */}
        <IceFooter className="mt-32 mb-6 lg:mt-44" close={
          <div className="mt-8 max-w-[640px] sm:mt-10">
            <p className="display text-[clamp(40px,9vw,60px)] text-ink lg:text-[76px]">Know what runs short before it does</p>
            <p className="mt-5 text-[17px] text-ink sm:text-[19px]">Start free. Pay when you need more.</p>
            <Link href={signup} className={`${cta} mt-7`}>Watch 10 medicines free<IconArrowRight size={18} aria-hidden="true" /></Link>
          </div>
        }>
          <div className="flex flex-col gap-1">
            <p>Shortcast never recommends a different medicine. The pharmacist decides.</p>
            <p>Data: Fimea open data (CC BY 4.0), register {counts.register}, and the web through Keenable. Payments: CREEM.</p>
            <p>{t.ch.data}</p>
          </div>
          <Link href="/track-record" className="link inline-flex min-h-6 shrink-0 items-center">How often we are right</Link>
        </IceFooter>
      </div>
    </main>
  );
}
