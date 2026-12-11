// 3. The business case (Yannik), at dawn (plan, "Part 3"). Four rows, one idea each:
//   06  who pays, then the arithmetic: the value of two saved hours against the price. That contrast is the point.
//   07  why us: what exists, and the three things nobody offers yet.
//   08  the three KPIs, how each is measured, and a target for each (a target, never a result).
//   09  unit cost and market. First on the cut list: when the row is left out, the part ends after row 08.
// What a row has settled stays in a column over the speaker card (who pays, value and price, why us), so the
// case adds up on screen. The €30 an hour and the two hours saved wear the "assumption" plate.
import type { ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import { C, glide, pop, ramp } from "../theme";
import { LANDING, cuesOf, partT, segT, spanOf } from "../timing";
import { Approx, Arrow, Bar, Check, Count, Glass, MeasuredTag, Rise, Scene, Source, TargetTag } from "../ui/bits";
import { Pieces } from "../ui/Landing";
import { Shell } from "../ui/Presenter";

type Cues = Record<string, number>;

// The stage of this part: a main column, and a narrow one over the speaker card (same left edge and width as the card).
const MAIN = { x: 60, y: 40, w: 1396, h: 872 };
const SIDE = { x: 1484, y: 40, w: 396 };
const BLUE = "#1f4fd6", PAPER_CAP = "#33416e";

/** The plate of an assumed input: outlined and dashed like a target, so it cannot be read as a measurement. */
const Assumed: React.FC<{ twoLines?: boolean }> = ({ twoLines = false }) => (
  <span className="cap" style={{ display: "inline-block", fontSize: 22, lineHeight: 1.25, color: C.watch, border: `2px dashed ${C.watch}`, borderRadius: 10, padding: "4px 12px", whiteSpace: "nowrap" }}>
    assumption,{twoLines ? <br /> : " "}measured in the pilot
  </span>
);

// ---------- row 06, first half: who pays ----------
const WhoPays: React.FC<{ c: Cues }> = ({ c }) => {
  const frame = useCurrentFrame();
  return (
    <Glass pad={64} style={{ position: "absolute", left: MAIN.x, top: 150, width: MAIN.w, height: 620, display: "flex", flexDirection: "column", justifyContent: "center" }}>
      <Rise at={c.who - 3}><p className="display" style={{ margin: 0, fontSize: 140, color: C.ink2 }}>Who pays?</p></Rise>
      <div style={{ marginTop: 30, alignSelf: "flex-start", padding: "24px 44px 18px", borderRadius: 28, background: C.paper, color: C.paperInk, boxShadow: "0 0 0 10px rgba(169, 200, 255, 0.25)",
        transformOrigin: "0 50%", opacity: ramp(frame, c.owner, 6), transform: `scale(${pop(frame, c.owner).toFixed(4)})` }}>
        <span className="display" style={{ fontSize: 136, whiteSpace: "nowrap" }}>The pharmacy owner</span>
      </div>
      <div style={{ marginTop: 46, display: "flex", gap: 20 }}>
        <Rise at={c.carries} spring><span className="chip" style={{ fontSize: 34, padding: "14px 26px" }}><Check size={32} />Carries the cost of shortages</span></Rise>
        <Rise at={c.buys} spring><span className="chip" style={{ fontSize: 34, padding: "14px 26px" }}><Check size={32} />Can buy on their own</span></Rise>
      </div>
    </Glass>
  );
};

// ---------- row 06, second half: the value against the price ----------
const Unit: React.FC<{ children: ReactNode; size?: number }> = ({ children, size = 30 }) => (
  <span style={{ fontFamily: "IBM Plex Sans", fontSize: size, fontWeight: 600, letterSpacing: 0, marginLeft: size * 0.36, color: C.ink2 }}>{children}</span>
);

/** One of the two rows the eye should land on: what it is, the euros a month, and a bar. Both bars share one scale. */
const Hero: React.FC<{ at: number; figAt: number; label: string; sub: ReactNode; color: string; share: number; children: ReactNode }> = ({ at, figAt, label, sub, color, share, children }) => {
  const frame = useCurrentFrame();
  return (
  <div>
    <div style={{ display: "flex", alignItems: "flex-end", gap: 30 }}>
      <Rise at={at} style={{ width: 560, flexShrink: 0, paddingBottom: 12 }}>
        <p style={{ margin: 0, fontSize: 48, fontWeight: 700, lineHeight: 1.1 }}>{label}</p>
        <div style={{ marginTop: 12, height: 40 }}>{sub}</div>
      </Rise>
      <Rise at={figAt} spring style={{ transformOrigin: "0 100%" }}>
        <p className="figure" style={{ margin: 0, fontSize: 190, color, display: "flex", alignItems: "center", whiteSpace: "nowrap" }}>{children}<span style={{ alignSelf: "flex-end", marginBottom: 14 }}><Unit size={40}>a month</Unit></span></p>
      </Rise>
    </div>
    <div style={{ marginTop: 12, opacity: ramp(frame, at, 12) }}><Bar at={figAt} share={share} color={color} height={28} dur={30} /></div>
  </div>
  );
};

const Value: React.FC<{ c: Cues }> = ({ c }) => {
  const frame = useCurrentFrame();
  // Once the saving is named, the cost line steps back: the two rows under it carry the scene.
  const back = 1 - 0.42 * ramp(frame, c.save - 4, 18);
  // Until then it stands alone, in the middle of the card.
  const down = (1 - glide(frame, c.save - 14)) * 200;
  const fig = { margin: 0, fontSize: 104, whiteSpace: "nowrap" } as const;
  return (
    <Glass pad={40} style={{ position: "absolute", left: MAIN.x, top: MAIN.y, width: MAIN.w, height: MAIN.h, display: "flex", flexDirection: "column" }}>
      <div style={{ opacity: back, transform: `translateY(${down.toFixed(2)}px)` }}>
        <Rise at={c.twelve - 4}><p className="cap" style={{ margin: 0, fontSize: 24 }}>What shortages cost one pharmacy</p></Rise>
        <div style={{ marginTop: 14, display: "flex", alignItems: "flex-start", gap: 28 }}>
          <Rise at={c.twelve}>
            <p className="figure" style={fig}>12 h<Unit>a week</Unit></p>
            <p className="src" style={{ margin: "12px 0 0", fontSize: 22 }}>European estimate</p>
          </Rise>
          <Rise at={c.twelve + 10} style={{ display: "flex", alignItems: "flex-start", gap: 28 }}>
            <span style={{ fontSize: 70, lineHeight: "92px", color: C.ink2 }}>×</span>
            <div>
              <p className="figure" style={fig}>€30<Unit>an hour</Unit></p>
              <div style={{ marginTop: 10 }}><Assumed twoLines /></div>
            </div>
          </Rise>
          <Rise at={c.fifteen} style={{ display: "flex", alignItems: "flex-start", gap: 24 }}>
            <span style={{ height: 94, display: "flex", alignItems: "center" }}><Approx size={62} color={C.ink2} /></span>
            <p className="figure" style={fig}>€<Count at={c.fifteen} to={1560} dur={26} group /><Unit>a month</Unit></p>
          </Rise>
        </div>
      </div>
      <div style={{ height: 2, background: C.line2, margin: "20px 0 18px", opacity: ramp(frame, c.save - 4, 12) }} />
      <Hero at={c.save} figAt={c.worth} label="Save 2 h a week" sub={<Assumed />} color={C.low} share={1}>
        <Approx size={104} /><span style={{ marginLeft: 8 }}>€<Count at={c.worth} to={260} dur={24} /></span>
      </Hero>
      <div style={{ height: 22 }} />
      <Hero at={c.charge - 4} figAt={c.charge} label="We charge" sub={<span style={{ fontSize: 30, color: C.ink2 }}>per location per month</span>} color={C.paper} share={49 / 260}>
        €<Count at={c.charge} to={49} dur={16} />
      </Hero>
      <Rise at={c.twelve + 20} style={{ marginTop: "auto" }}>
        <Source>Sources: 12 h a week, PGEU Medicine Shortages Report 2025 (a European estimate). €49, our price list.</Source>
      </Rise>
    </Glass>
  );
};

// ---------- row 06, on "We charge forty-nine": the landing page's own price section, recorded ----------
// The plan (11 Dec) shows the real "What it costs" section here; it says €49 per location, per month. The plan's
// card gets a ring as the price is said. The arithmetic stays underneath, and the column over the speaker card
// keeps the worth against the price once the row is over.
const PRICE = { x: 60, y: 79, w: 1396, h: 794, pad: 10 };
/** The "Pharmacy plan" card in the recording, as shares of the frame (measured on the page: 445, 225, 389 × 284 of 1280 × 720). */
const PLAN_CARD = { x: 445.3 / 1280, y: 225.1 / 720, w: 389.3 / 1280, h: 283.8 / 720 };

const PriceShot: React.FC<{ from: number; to: number; ring: number }> = ({ from, to, ring }) => {
  const frame = useCurrentFrame();
  const clip = LANDING.price;
  if (!clip || frame < from - 1 || frame >= to) return null;
  const iw = PRICE.w - 2 * PRICE.pad, ih = PRICE.h - 2 * PRICE.pad;
  const r = ramp(frame, ring, 8), rk = pop(frame, ring);
  return (
    <div className="glass" style={{ position: "absolute", left: PRICE.x, top: PRICE.y, width: PRICE.w, height: PRICE.h, padding: PRICE.pad, borderRadius: 26,
      opacity: Math.min(ramp(frame, from, 8), 1 - ramp(frame, to - 8, 8)), transform: `scale(${(0.96 + 0.04 * pop(frame, from)).toFixed(4)})` }}>
      <div style={{ position: "relative", width: "100%", height: "100%", borderRadius: 17, overflow: "hidden", background: "#070b24" }}>
        <Pieces clip={clip} pieces={[{ at: from - 1, frames: to - from + 1, clipFrom: (clip.marks.hold ?? 0) + 0.6, rate: 1 }]} />
        <div style={{ position: "absolute", left: PLAN_CARD.x * iw - 8, top: PLAN_CARD.y * ih - 8, width: PLAN_CARD.w * iw + 16, height: PLAN_CARD.h * ih + 16, borderRadius: 22,
          border: `4px solid ${C.watch}`, opacity: r, transform: `scale(${(1.06 - 0.06 * rk).toFixed(4)})`, boxShadow: `0 0 34px rgba(255, 196, 92, ${(0.45 * r).toFixed(3)})` }} />
      </div>
    </div>
  );
};

// ---------- the column over the speaker card: what the rows before have settled ----------
const SideCard: React.FC<{ at: number; top: number; children: ReactNode }> = ({ at, top, children }) => (
  <Rise at={at} className="glass" style={{ position: "absolute", left: SIDE.x, top, width: SIDE.w, padding: "18px 24px 20px", borderRadius: 24 }}>{children}</Rise>
);
const sideCap = { margin: 0, fontSize: 22 } as const;
const sideFig = { margin: "4px 0 0", fontSize: 84, whiteSpace: "nowrap" } as const;

const Side: React.FC<{ owner: number; price: number; why: number }> = ({ owner, price, why }) => (
  <>
    <SideCard at={owner} top={SIDE.y}>
      <p className="cap" style={sideCap}>Who pays</p>
      <p style={{ margin: "4px 0 0", fontSize: 34, fontWeight: 700, whiteSpace: "nowrap" }}>The pharmacy owner</p>
    </SideCard>
    <SideCard at={price} top={SIDE.y + 126}>
      <p className="cap" style={sideCap}>Worth, an assumption</p>
      <p className="figure" style={{ ...sideFig, color: C.low, display: "flex", alignItems: "center" }}><Approx size={48} /><span style={{ marginLeft: 6 }}>€260</span><span style={{ alignSelf: "flex-end", marginBottom: 6 }}><Unit size={24}>a month</Unit></span></p>
      <div style={{ height: 2, background: C.line2, margin: "14px 0 12px" }} />
      <p className="cap" style={sideCap}>Price per location</p>
      <p className="figure" style={sideFig}>€49<Unit size={24}>a month</Unit></p>
    </SideCard>
    <SideCard at={why} top={SIDE.y + 126 + 304}>
      <p className="cap" style={sideCap}>Nobody else offers</p>
      <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
        {["Forecast", "Checked plan", "Patient message"].map((t) => (
          <span key={t} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 30, fontWeight: 600, whiteSpace: "nowrap" }}><Check size={28} />{t}</span>
        ))}
      </div>
    </SideCard>
  </>
);

// ---------- row 07: why us ----------
const Glyph: React.FC<{ kind: "forecast" | "plan" | "message" }> = ({ kind }) => (
  <svg width={104} height={104} viewBox="0 0 48 48" fill="none" stroke={BLUE} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block" }}>
    {kind === "forecast" && <><path d="M5 37l9-10 7 5 7-12" /><path d="M28 20l6-5 9-9" strokeDasharray="1.5 7" /><circle cx="28" cy="20" r="3.4" fill={BLUE} /><path d="M5 43h38" stroke={PAPER_CAP} strokeWidth="2.4" /></>}
    {kind === "plan" && <><rect x="9" y="6" width="30" height="37" rx="5" /><path d="M16 17l3 3 5-6M16 30l3 3 5-6" /><path d="M29 18h4M29 31h4" /></>}
    {kind === "message" && <><path d="M7 11a5 5 0 0 1 5-5h24a5 5 0 0 1 5 5v15a5 5 0 0 1-5 5H22l-9 9v-9h-1a5 5 0 0 1-5-5z" /><path d="M15 15h18M15 22h11" /></>}
  </svg>
);

const OFFERS = [
  { kind: "forecast", cue: "forecast", title: ["Forecast"], text: "Which medicines run short, and whether the return date holds" },
  { kind: "plan", cue: "plan", title: ["Checked", "plan"], text: "What you may give instead, every step with its source" },
  { kind: "message", cue: "message", title: ["Patient", "message"], text: "Sent to the patients who signed up" },
] as const;

const WhyUs: React.FC<{ c: Cues }> = ({ c }) => {
  const frame = useCurrentFrame();
  // What exists stands alone in the middle until "what nobody offers" is said, then makes room.
  const down = (1 - glide(frame, c.nobody - 12)) * 300;
  return (
    <div style={{ position: "absolute", left: MAIN.x, top: MAIN.y, width: MAIN.w, height: MAIN.h }}>
      {/* What exists: greyed. */}
      <Rise at={c.exist - 3} className="glass" style={{ position: "absolute", left: 0, top: down, width: MAIN.w, height: 214, padding: "0 44px", display: "flex", alignItems: "center", gap: 40, background: "rgba(10, 16, 54, 0.62)" }}>
        <div>
          <p className="cap" style={{ margin: 0, fontSize: 24, color: C.ink3 }}>Out there today</p>
          <p className="display" style={{ margin: "10px 0 0", fontSize: 96, color: C.ink3, whiteSpace: "nowrap" }}>Lists and alerts</p>
        </div>
        <Rise at={c.exist + 40} spring style={{ alignSelf: "flex-end", marginBottom: 40 }}>
          <span className="cap" style={{ display: "inline-flex", alignItems: "center", gap: 12, fontSize: 36, color: C.ink3, border: `3px solid ${C.ink3}`, borderRadius: 14, padding: "6px 20px" }}><Check size={34} color={C.ink3} />exist</span>
        </Rise>
        <p style={{ margin: "0 0 0 auto", fontSize: 28, color: C.ink3, textAlign: "right", lineHeight: 1.3 }}>The regulator's list,<br />wholesaler screens</p>
      </Rise>
      {/* What nobody offers yet: three slots, lit as each is named. */}
      <Rise at={c.nobody - 3} className="glass" style={{ position: "absolute", left: 0, top: 238, width: MAIN.w, height: MAIN.h - 238, padding: "32px 36px 36px", display: "flex", flexDirection: "column" }}>
        <p className="display" style={{ margin: 0, fontSize: 72 }}>What nobody offers yet</p>
        <div style={{ marginTop: 26, flex: 1, display: "flex", gap: 24 }}>
          {OFFERS.map((o, i) => {
            const at = c[o.cue];
            return (
              <div key={o.kind} style={{ position: "relative", flex: 1 }}>
                <div style={{ position: "absolute", inset: 0, borderRadius: 26, border: `2.5px dashed ${C.line2}`, display: "grid", placeItems: "center", opacity: ramp(frame, c.nobody + 2 + i * 5, 12) * (1 - ramp(frame, at, 6)) }}>
                  <span className="figure" style={{ fontSize: 200, color: C.ink3, opacity: 0.5 }}>{i + 1}</span>
                </div>
                <div style={{ position: "absolute", inset: 0, borderRadius: 26, padding: "30px 32px", background: C.paper, color: C.paperInk, boxShadow: "0 0 0 6px rgba(169, 200, 255, 0.28)", display: "flex", flexDirection: "column",
                  opacity: ramp(frame, at, 6), transform: `scale(${(0.8 + 0.2 * pop(frame, at)).toFixed(4)})` }}>
                  <Glyph kind={o.kind} />
                  <p className="display" style={{ margin: "auto 0 0", fontSize: 92, whiteSpace: "nowrap" }}>{o.title.map((t, j) => <span key={t}>{j > 0 && <br />}{t}</span>)}</p>
                  <p style={{ margin: "16px 0 0", fontSize: 27, fontWeight: 500, lineHeight: 1.25, color: PAPER_CAP, minHeight: 68 }}>{o.text}</p>
                </div>
              </div>
            );
          })}
        </div>
      </Rise>
    </div>
  );
};

// ---------- row 08: the three KPIs ----------
const KPIS = [
  { name: ["Hours on", "shortages"], sub: "", dir: "down", cue: "hours", measured: "Measured in the pilot", target: "2 h a week less per pharmacy after 3 months of pilot" },
  { name: ["Prescriptions", "saved"], sub: "", dir: "up", cue: "saved", measured: "Measured in the pilot", target: "Set after the first pilot month, against each pharmacy's own baseline" },
  { name: ["Days of", "warning"], sub: "before the official notice", dir: "up", cue: "warning", measured: "Measured every night", target: "First reading March 2027, after three months of nightly log" },
] as const;

const Kpis: React.FC<{ c: Cues }> = ({ c }) => {
  const frame = useCurrentFrame();
  return (
    <Glass pad={36} style={{ position: "absolute", left: MAIN.x, top: MAIN.y, width: MAIN.w, height: MAIN.h, display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
        <Rise at={c.kpis - 3}><h2 className="display" style={{ margin: 0, fontSize: 84 }}>Three KPIs</h2></Rise>
        <Rise at={c.kpis + 6}><p className="cap" style={{ margin: "0 0 8px", fontSize: 24 }}>How we track the value</p></Rise>
      </div>
      <div style={{ marginTop: 22, flex: 1, display: "flex", gap: 20 }}>
        {KPIS.map((kpi, i) => {
          const at = c[kpi.cue], slot = c.kpis + 6 + i * 6;
          const fill = ramp(frame, at, 10);
          // "That last one we can measure from day one": the third tile lights up.
          const lit = i === 2 ? ramp(frame, c.dayOne, 14) : 0;
          return (
            <div key={kpi.cue} style={{ position: "relative", flex: 1, borderRadius: 24, opacity: ramp(frame, slot, 10), transform: `scale(${(0.92 + 0.08 * pop(frame, slot)).toFixed(4)})` }}>
              <div style={{ position: "absolute", inset: 0, borderRadius: 24, border: `2.5px dashed ${C.line2}`, display: "grid", placeItems: "center", opacity: 1 - fill }}>
                <span className="figure" style={{ fontSize: 260, color: C.ink3, opacity: 0.55 }}>{i + 1}</span>
              </div>
              <div style={{ position: "absolute", inset: 0, borderRadius: 24, padding: "26px 26px 24px", display: "flex", flexDirection: "column", opacity: fill,
                background: lit > 0 ? `rgba(134, 227, 198, ${(0.08 + 0.08 * lit).toFixed(3)})` : C.raise2,
                boxShadow: lit > 0 ? `inset 0 0 0 ${(1.5 + 2 * lit).toFixed(2)}px ${C.low}` : `inset 0 0 0 1.5px ${C.line2}` }}>
                <span style={{ width: 80, height: 80, borderRadius: 80, flexShrink: 0, display: "grid", placeItems: "center", background: C.paper, transform: `scale(${pop(frame, at).toFixed(4)})` }}>
                  <Arrow dir={kpi.dir} size={52} color={C.paperInk} width={3} />
                </span>
                <p className="display" style={{ margin: "20px 0 0", fontSize: 62, whiteSpace: "nowrap" }}>{kpi.name[0]}<br />{kpi.name[1]}</p>
                <p style={{ margin: "8px 0 0", height: 34, fontSize: 26, fontWeight: 600, color: C.ink2, whiteSpace: "nowrap" }}>{kpi.sub}</p>
                <Rise at={at + 12} style={{ marginTop: 14 }}>
                  <MeasuredTag style={{ fontSize: 22, display: "inline-block", ...(lit > 0.5 ? { background: C.low } : {}) }}>{kpi.measured}</MeasuredTag>
                </Rise>
                <Rise at={at + 26} style={{ marginTop: "auto", paddingTop: 18, borderTop: `2px dashed ${C.line2}` }}>
                  <TargetTag style={{ fontSize: 22 }} />
                  <p style={{ margin: "10px 0 0", minHeight: 99, fontSize: 26, fontWeight: 600, lineHeight: 1.26 }}>{kpi.target}</p>
                </Rise>
              </div>
            </div>
          );
        })}
      </div>
      <Rise at={c.kpis + 26} style={{ marginTop: 20, height: 50, borderRadius: 25, display: "flex", alignItems: "center", justifyContent: "center", gap: 12, background: C.raise, boxShadow: `inset 0 0 0 1.5px ${C.line2}` }}>
        <Check size={26} />
        <span className="cap" style={{ fontSize: 22, color: C.ink }}>Guardrail: safe and sourced</span>
      </Rise>
    </Glass>
  );
};

// ---------- row 09: unit cost and market ----------
const Market: React.FC<{ c: Cues }> = ({ c }) => {
  const LEFT = 500, GAP = 24;
  const under = <span style={{ fontFamily: "IBM Plex Sans", fontSize: 34, fontWeight: 600, letterSpacing: 0, marginRight: 14, color: C.ink2 }}>under</span>;
  return (
    <div style={{ position: "absolute", left: MAIN.x, top: MAIN.y, width: MAIN.w, height: MAIN.h }}>
      <Rise at={c.credit - 3} className="glass" style={{ position: "absolute", left: 0, top: 0, width: LEFT, height: MAIN.h, padding: 36, display: "flex", flexDirection: "column" }}>
        <p className="cap" style={{ margin: 0, fontSize: 24 }}>Unit cost</p>
        <Rise at={c.credit} style={{ marginTop: 26 }}>
          <p style={{ margin: 0, fontSize: 30, fontWeight: 600 }}>One credit</p>
          <p className="figure" style={{ margin: "10px 0 0", fontSize: 124, whiteSpace: "nowrap" }}>{under}€0.50</p>
          <p style={{ margin: "12px 0 0", fontSize: 27, color: C.ink2, lineHeight: 1.3 }}>€0.38 in a pack,<br />€0.49 in the plan</p>
        </Rise>
        <Rise at={c.credit + 16} style={{ marginTop: 30, paddingTop: 28, borderTop: `2px solid ${C.line2}` }}>
          <p style={{ margin: 0, fontSize: 30, fontWeight: 600, lineHeight: 1.2 }}>Model cost per patient conversation</p>
          <p className="figure" style={{ margin: "10px 0 0", fontSize: 124, whiteSpace: "nowrap" }}>{under}2<Unit size={40}>cents</Unit></p>
        </Rise>
        <Rise at={c.credit + 32} spring style={{ marginTop: "auto", display: "flex", alignItems: "center", gap: 14, padding: "16px 20px", borderRadius: 18, background: C.raise2, boxShadow: `inset 0 0 0 2px ${C.low}` }}>
          <Check size={32} />
          <span style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.2 }}>No usable answer,<br />no charge</span>
        </Rise>
      </Rise>
      <Rise at={c.eu - 3} className="glass" style={{ position: "absolute", left: LEFT + GAP, top: 0, width: MAIN.w - LEFT - GAP, height: MAIN.h, padding: 36, display: "flex", flexDirection: "column" }}>
        <p className="cap" style={{ margin: 0, fontSize: 24 }}>The market: EU</p>
        <div style={{ marginTop: 14, display: "flex", alignItems: "flex-end", gap: 24 }}>
          <p className="figure" style={{ margin: 0, fontSize: 150, whiteSpace: "nowrap" }}><Count at={c.eu} to={160000} dur={30} group />+</p>
          <p style={{ margin: "0 0 10px", fontSize: 36, fontWeight: 600, lineHeight: 1.15 }}>EU<br />pharmacies</p>
        </div>
        <Rise at={c.eu + 34}><p style={{ margin: "14px 0 0", fontSize: 40, fontWeight: 600, color: C.ink2 }}>× €49 a month</p></Rise>
        <Rise at={c.market} spring style={{ marginTop: 20, paddingTop: 18, borderTop: `2px solid ${C.line2}`, transformOrigin: "0 60%" }}>
          <p className="figure" style={{ margin: 0, fontSize: 210, color: C.low, display: "flex", alignItems: "center", whiteSpace: "nowrap" }}>
            <Approx size={110} /><span style={{ marginLeft: 8 }}>€<Count at={c.market} to={94} dur={22} />M</span><span style={{ alignSelf: "flex-end", marginBottom: 16 }}><Unit size={44}>a year</Unit></span>
          </p>
        </Rise>
        <div style={{ marginTop: "auto" }}>
          <Rise at={c.market + 22}><p className="cap" style={{ margin: 0, fontSize: 22 }}>Later</p></Rise>
          <div style={{ marginTop: 10, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10 }}>
            {["Pharmacy software, through the signals API", "Hospitals"].map((t, i) => (
              <Rise key={t} at={c.market + 26 + i * 10} style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <Arrow size={38} color={C.ice} width={3} />
                <span style={{ fontSize: 32, fontWeight: 600, whiteSpace: "nowrap" }}>{t}</span>
              </Rise>
            ))}
          </div>
          <Rise at={c.eu + 10}><Source style={{ marginTop: 16 }}>Sources: PGEU Annual Report 2025; our price list. The €94M is our arithmetic, at full coverage.</Source></Rise>
        </div>
      </Rise>
    </div>
  );
};

export const Business: React.FC = () => {
  const part = partT("business"), end = part.frames;
  const s6 = segT(part, "06"), s7 = segT(part, "07"), s8 = segT(part, "08"), s9 = segT(part, "09");
  const c6 = cuesOf(s6), c7 = cuesOf(s7), c8 = cuesOf(s8), c9 = cuesOf(s9);
  // Where each row starts; a row that is left out starts "at the end", so the scene before it runs to the end.
  const at = (s: typeof s6) => Math.min(spanOf(s).from, end);
  const t7 = at(s7), t8 = at(s8), t9 = at(s9);
  const sums = Math.min(c6.twelve - 8, t7);
  return (
    <Shell part={part}>
      <Scene from={0} to={sums}><WhoPays c={c6} /></Scene>
      <Scene from={sums} to={t7}><Value c={c6} /></Scene>
      <PriceShot from={c6.charge - 6} to={Math.min(t7 + 10, c7.exist - 6)} ring={c6.charge + 14} />
      <Scene from={t7} to={t8}><WhyUs c={c7} /></Scene>
      <Scene from={t8} to={t9}><Kpis c={c8} /></Scene>
      {s9 && <Scene from={t9} to={end}><Market c={c9} /></Scene>}
      <Side owner={sums + 4} price={t7 + 4} why={t8 + 4} />
    </Shell>
  );
};
