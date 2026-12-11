// 5a. The map and the four models (Adrien), at dusk. Adrien fills the frame for two seconds; as he shrinks into
// the corner the demo's tags fly out of the place of the "what just ran" panel into one map: the official data on
// the left, Sense, Predict, Guard, Act, the pharmacist on the right. The map is a strip, and Predict opens into
// the table the voice is about: four forecast models (the illness model runs in two countries, so five rows),
// each with its test on unseen data, its figure and the baseline's. Then the nightly scoreboard in the right
// column, and the last line across the bottom. Every number is from the plan, 5a.
import { Easing, interpolate, useCurrentFrame } from "remotion";
import { C, clamp01, mix, pop, ramp } from "../theme";
import { cuesOf, partT } from "../timing";
import { Arrow, Count, Rise, Source } from "../ui/bits";
import { CARD, FULL, Shell } from "../ui/Presenter";

// ---------- the map ----------
const SOURCES = ["BWL", "Swissmedic register", "BAG", "Fedlex", "Fimea", "THL"];
const STAGES = ["Sense", "Predict", "Guard", "Act"];
const PREDICT = 1;
const PILL = { x0: 520, w: 200, gap: 40, y: 63, h: 64 };
const pillX = (i: number) => PILL.x0 + i * (PILL.w + PILL.gap);
/** The demo's tags, and the stage each one lands in. */
const TAGS = [
  { text: "Lumi", to: 3 }, { text: "Live page read", to: 0 }, { text: "Slip forecast", to: 1 },
  { text: "Illness forecast", to: 1 }, { text: "Checked plan", to: 2 }, { text: "Patient messages", to: 3 },
];
const TAG_W = 260, TAG_H = 46, FLIGHT = 16;

const Person: React.FC = () => (
  <svg width={38} height={38} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
    <circle cx="12" cy="8" r="3.600" /><path d="M5 20c0-4 3-6.500 7-6.500s7 2.500 7 6.500" />
  </svg>
);

// The tags leave as Adrien starts to shrink, and are gone before the stage names have to be read.
const flyAt = (t0: number, i: number) => t0 + 6 + i * 1.5;

const MapStrip: React.FC<{ t0: number }> = ({ t0 }) => {
  const frame = useCurrentFrame();
  const fly = (i: number) => flyAt(t0, i);
  const dark = "rgba(10, 16, 54, 0.82)";
  return (
    <>
      <div style={{ position: "absolute", left: 60, top: 22, width: 420, opacity: ramp(frame, t0, 12) }}>
        <p className="cap on-sky" style={{ margin: 0, fontSize: 22 }}>Official data</p>
        <div style={{ marginTop: 6, display: "flex", flexWrap: "wrap", gap: "6px 8px" }}>
          {SOURCES.map((s) => (
            <span key={s} style={{ height: 36, padding: "0 12px", borderRadius: 10, display: "flex", alignItems: "center", fontSize: 22, fontWeight: 500, whiteSpace: "nowrap",
              background: dark, boxShadow: `inset 0 0 0 1.5px ${C.line2}` }}>{s}</span>
          ))}
        </div>
      </div>
      <div style={{ position: "absolute", left: 482, top: PILL.y + (PILL.h - 30) / 2, opacity: ramp(frame, t0 + 2, 12) }}><Arrow size={30} color={C.ink2} /></div>
      {STAGES.map((name, i) => {
        const x = pillX(i);
        const lit = i === PREDICT ? ramp(frame, t0 + 14, 10) : 0;
        // A stage glows for a moment as one of the demo's tags lands in it.
        const land = Math.max(0, ...TAGS.map((t, n) => (t.to === i && frame >= fly(n) + FLIGHT - 3 ? 1 - ramp(frame, fly(n) + FLIGHT - 3, 26) : 0)));
        return (
          <div key={name} style={{ opacity: ramp(frame, t0 + i * 2, 12) }}>
            <div style={{ position: "absolute", left: x, top: PILL.y, width: PILL.w, height: PILL.h, borderRadius: PILL.h, display: "grid", placeItems: "center", overflow: "hidden",
              background: dark, color: i === PREDICT ? C.ink : C.ink2,
              boxShadow: `inset 0 0 0 2px ${C.line2}, 0 0 0 ${(6 * land).toFixed(2)}px rgba(169,200,255,${(0.4 * land).toFixed(3)})` }}>
              <span style={{ position: "absolute", inset: 0, background: C.paper, opacity: lit }} />
              <span className="display" style={{ position: "relative", fontSize: 38, letterSpacing: "0.03em", color: lit > 0.5 ? C.paperInk : undefined }}>{name}</span>
            </div>
            {i < STAGES.length - 1 && <div style={{ position: "absolute", left: x + PILL.w + (PILL.gap - 30) / 2, top: PILL.y + (PILL.h - 30) / 2 }}><Arrow size={30} color={C.ink2} /></div>}
          </div>
        );
      })}
      <div style={{ position: "absolute", left: pillX(3) + PILL.w + 7, top: PILL.y + (PILL.h - 30) / 2, opacity: ramp(frame, t0 + 8, 12) }}><Arrow size={30} color={C.ink2} /></div>
      <div style={{ position: "absolute", left: CARD.x, top: PILL.y, width: CARD.w, height: PILL.h, borderRadius: PILL.h, display: "flex", alignItems: "center", justifyContent: "center", gap: 12,
        background: dark, color: C.ink, boxShadow: `inset 0 0 0 2px ${C.line2}`, opacity: ramp(frame, t0 + 8, 12) }}>
        <Person /><span style={{ fontSize: 30, fontWeight: 600 }}>Pharmacist</span>
      </div>
      {/* Predict opens into the table below it. */}
      <div style={{ position: "absolute", left: pillX(PREDICT) + PILL.w / 2 - 2, top: PILL.y + PILL.h, width: 4, height: T.y - PILL.y - PILL.h, background: C.paper, opacity: ramp(frame, t0 + 14, 10) }} />
    </>
  );
};

/** The demo's tags on their way into the map: from where the "what just ran" panel stood, each to its stage. */
const FlyingTags: React.FC<{ t0: number }> = ({ t0 }) => {
  const frame = useCurrentFrame();
  return (
    <>
      {TAGS.map((t, i) => {
        const s = flyAt(t0, i);
        if (frame < s - 5 || frame > s + FLIGHT) return null;
        const k = interpolate(frame, [s, s + FLIGHT], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic) });
        const x = mix(CARD.x + 16, pillX(t.to) + (PILL.w - TAG_W) / 2, k), y = mix(170 + i * 88, PILL.y + (PILL.h - TAG_H) / 2, k);
        return (
          <div key={t.text} style={{ position: "absolute", left: x, top: y, width: TAG_W, height: TAG_H, borderRadius: 14, display: "grid", placeItems: "center", fontSize: 24, fontWeight: 600,
            background: "rgba(22, 32, 84, 0.94)", boxShadow: `inset 0 0 0 1.5px ${C.ice}`, opacity: Math.min(ramp(frame, s - 5, 5), 1 - clamp01((k - 0.72) / 0.24)),
            transform: `scale(${mix(1, 0.8, k).toFixed(4)})` }}>{t.text}</div>
        );
      })}
    </>
  );
};

// ---------- the table ----------
type Model = { n: string; name: string; sub: string; test: string; metric: string; better: "higher" | "lower"; model: string; base: string; against: string };
const MODELS: Model[] = [
  { n: "1", name: "Shortage radar, Finland", sub: "gradient boosting, six weeks ahead", test: "rolling-origin backtest",
    metric: "AUC", better: "higher", model: "0.71", base: "0.66", against: "rule: “same substance already short”" },
  { n: "2", name: "Return-date slip", sub: "logistic regression, 431 dates", test: "cross-validation grouped by active substance",
    metric: "Brier score", better: "lower", model: "0.157", base: "0.188", against: "the base rate" },
  { n: "3", name: "Illness wave, Finland", sub: "flu, RSV and COVID, two weeks ahead", test: "walk-forward by season",
    metric: "Error", better: "lower", model: "0.298", base: "0.451", against: "“no change”" },
  { n: "3", name: "Illness wave, Switzerland", sub: "the same model, flu and COVID", test: "walk-forward by season",
    metric: "Error", better: "lower", model: "0.324", base: "0.504", against: "“no change”" },
  { n: "4", name: "Early warning, Switzerland", sub: "weekly top 30", test: "walk-forward",
    metric: "New report within six weeks", better: "higher", model: "14%", base: "4%", against: "all substances" },
];
/** The two rows of the one illness model. */
const PAIR = 2;

const T = { x: 60, y: 152, w: 1400, h: 566, pad: 24, top: 14, head: 38, row: 100 };
/** Columns inside the card: the number, the model, its test, the figures. */
const COL = { a: 52, b: 450, c: 762, end: T.w - 2 * T.pad };
/** Inside the figures column: the model's figure, "against", the baseline's figure, what the baseline is. */
const FIG = { against: 152, base: 240, label: 346 };

const Table: React.FC<{ t0: number; c: Record<string, number> }> = ({ t0, c }) => {
  const frame = useCurrentFrame();
  const rowTop = (i: number) => T.head + i * T.row;
  const named = (i: number) => t0 + 8 + i * 4, tested = (i: number) => c.tested + i * 3, scored = (i: number) => c.unseen + i * 4, based = (i: number) => c.baseline + i * 4;
  const bracket = c.baseline + 26;
  const head = { position: "absolute", top: 0, margin: 0, fontSize: 22, whiteSpace: "nowrap" } as const;
  const rule = (i: number, left: number, right: number) => (
    <div key={`${i}-${left}`} style={{ position: "absolute", left, width: right - left, top: rowTop(i), height: 1.5, background: C.line2, opacity: 0.8 * ramp(frame, named(i), 10) }} />
  );
  return (
    <div className="glass" style={{ position: "absolute", left: T.x, top: T.y, width: T.w, height: T.h, borderRadius: 26, opacity: ramp(frame, t0 + 2, 12) }}>
      <div style={{ position: "absolute", left: T.pad, top: T.top, width: COL.end, height: T.h - T.top }}>
        <p className="cap" style={{ ...head, left: 0, color: C.ice }}>Four small forecasting models</p>
        <p className="cap" style={{ ...head, left: COL.b, opacity: ramp(frame, c.tested, 10) }}>Test on unseen data</p>
        <p className="cap" style={{ ...head, left: COL.c, opacity: ramp(frame, c.unseen, 10) }}>Model</p>
        <p className="cap" style={{ ...head, left: COL.c + FIG.base, opacity: ramp(frame, c.baseline, 10) }}>Simplest baseline</p>

        {MODELS.map((_, i) => (i === PAIR + 1 ? [rule(i, COL.a, COL.b - 18), rule(i, COL.c, COL.end)] : rule(i, 0, COL.end)))}

        {/* The numbers 1 to 4: the illness model's number spans its two rows. */}
        {MODELS.map((m, i) => {
          if (i === PAIR + 1) return null;
          const tall = i === PAIR;
          const lit = ramp(frame, scored(i), 10);
          return (
            <div key={i} className="figure" style={{ position: "absolute", left: 0, top: rowTop(i) + (T.row - 40) / 2, width: 40, height: tall ? T.row + 40 : 40, borderRadius: 40, display: "grid", placeItems: "center",
              fontSize: 30, lineHeight: 1, color: lit > 0.5 ? C.paperInk : C.ink2, background: `rgba(244, 247, 255, ${lit.toFixed(3)})`, boxShadow: `inset 0 0 0 2px ${C.line2}`, opacity: ramp(frame, named(i), 10) }}>{m.n}</div>
          );
        })}

        {MODELS.map((m, i) => (
          <div key={m.name}>
            <Rise at={named(i)} dur={14} y={14} style={{ position: "absolute", left: COL.a, top: rowTop(i), width: COL.b - COL.a - 14, height: T.row, display: "flex", flexDirection: "column", justifyContent: "center" }}>
              <p style={{ margin: 0, fontSize: 28, fontWeight: 600, lineHeight: 1.16, whiteSpace: "nowrap" }}>{m.name}</p>
              <p style={{ margin: "3px 0 0", fontSize: 22, lineHeight: 1.2, color: C.ink2 }}>{m.sub}</p>
            </Rise>

            {i !== PAIR && i !== PAIR + 1 && (
              <div style={{ position: "absolute", left: COL.b, top: rowTop(i), width: COL.c - COL.b - 18, height: T.row, display: "flex", alignItems: "center", opacity: ramp(frame, tested(i), 10) }}>
                <p style={{ margin: 0, fontSize: 22, lineHeight: 1.22, color: C.ink2 }}>{m.test}</p>
              </div>
            )}

            <div style={{ position: "absolute", left: COL.c, top: rowTop(i), width: COL.end - COL.c, height: T.row }}>
              {/* What is measured, and which way is good. */}
              <div style={{ position: "absolute", left: 0, top: 7, display: "flex", alignItems: "center", gap: 9, whiteSpace: "nowrap", opacity: ramp(frame, scored(i), 10) }}>
                <span style={{ fontSize: 22, fontWeight: 600 }}>{m.metric}</span>
                <Arrow size={22} dir={m.better === "higher" ? "up" : "down"} color={C.ice} width={3} />
                <span style={{ fontSize: 22, color: C.ice }}>{m.better} is better</span>
              </div>
              <div style={{ position: "absolute", left: 0, top: 33, height: 62, display: "flex", alignItems: "baseline" }}>
                <span className="figure" style={{ width: FIG.against, fontSize: 64, lineHeight: "62px", color: C.paper, opacity: ramp(frame, scored(i), 8),
                  transform: `scale(${(0.8 + 0.2 * pop(frame, scored(i))).toFixed(4)})`, transformOrigin: "0 70%" }}>{m.model}</span>
                <span style={{ width: FIG.base - FIG.against, fontSize: 22, color: C.ink3, opacity: ramp(frame, based(i), 10) }}>against</span>
                <span className="figure" style={{ fontSize: 40, lineHeight: "62px", color: C.ink3, opacity: ramp(frame, based(i), 10) }}>{m.base}</span>
              </div>
              <div style={{ position: "absolute", left: FIG.label, top: 33, width: COL.end - COL.c - FIG.label, height: 62, display: "flex", alignItems: "center", opacity: ramp(frame, based(i) + 3, 10) }}>
                <p style={{ margin: 0, fontSize: 22, lineHeight: 1.18, color: C.ink3 }}>{m.against}</p>
              </div>
            </div>
          </div>
        ))}

        {/* The illness model's two rows share one test: the bracket says it is one model. */}
        <div style={{ position: "absolute", left: COL.b - 12, top: rowTop(PAIR), width: COL.c - COL.b - 6, height: 2 * T.row }}>
          <svg width={22} height={2 * T.row} viewBox={`0 0 22 ${2 * T.row}`} fill="none" stroke={C.paper} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
            style={{ position: "absolute", left: 0, top: 0, opacity: ramp(frame, bracket, 10) }}>
            <path d={`M2 26H11V${2 * T.row - 26}H2M11 ${T.row}H20`} />
          </svg>
          <div style={{ position: "absolute", left: 30, top: 0, bottom: 0, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "flex-start", gap: 10 }}>
            <p style={{ margin: 0, fontSize: 22, lineHeight: 1.22, color: C.ink2, opacity: ramp(frame, tested(PAIR), 10) }}>{MODELS[PAIR].test}</p>
            <p style={{ margin: 0, padding: "6px 14px 7px", borderRadius: 12, fontSize: 22, fontWeight: 600, lineHeight: 1.2, color: C.paperInk, background: C.paper,
              opacity: ramp(frame, bracket, 8), transform: `scale(${(0.86 + 0.14 * pop(frame, bracket)).toFixed(4)})`, transformOrigin: "0 50%" }}>same model,<br />two countries</p>
          </div>
        </div>
      </div>
    </div>
  );
};

// ---------- the nightly scoreboard ----------
const NEW = 43, HIT = 16;

const Scoreboard: React.FC<{ c: Record<string, number> }> = ({ c }) => {
  const frame = useCurrentFrame();
  return (
    <Rise at={c.live} className="glass" style={{ position: "absolute", left: CARD.x, top: T.y, width: CARD.w, height: T.h, padding: "20px 24px 18px", borderRadius: 26, display: "flex", flexDirection: "column" }}>
      <p className="cap" style={{ margin: 0, fontSize: 22, color: C.ice }}>Nightly scoreboard</p>
      <p style={{ margin: "4px 0 0", fontSize: 28, fontWeight: 600, lineHeight: 1.2 }}>The first live week</p>

      <div style={{ marginTop: 18, display: "flex", alignItems: "baseline", gap: 14, opacity: ramp(frame, c.sixteen, 8) }}>
        <span className="figure" style={{ fontSize: 132, color: C.paper }}><Count at={c.sixteen} to={HIT} dur={22} /></span>
        <span className="figure" style={{ fontSize: 62, color: C.ink2 }}>of {NEW}</span>
      </div>
      {/* One mark per new shortage; the ones already on the High list tick on. */}
      <div style={{ marginTop: 12, display: "flex", flexWrap: "wrap", gap: 5, opacity: ramp(frame, c.sixteen, 10) }}>
        {Array.from({ length: NEW }, (_, i) => {
          const on = i < HIT ? ramp(frame, c.sixteen + 2 + i * 1.3, 5) : 0;
          return <span key={i} style={{ width: 11, height: 18, borderRadius: 4, background: on > 0 ? C.watch : C.raise2, opacity: on > 0 ? 0.4 + 0.6 * on : 1, boxShadow: on > 0 ? undefined : `inset 0 0 0 1.5px ${C.line2}` }} />;
        })}
      </div>
      <p style={{ margin: "14px 0 0", fontSize: 27, fontWeight: 600, lineHeight: 1.2, opacity: ramp(frame, c.sixteen + 4, 10) }}>
        new shortages <span style={{ opacity: ramp(frame, c.high, 10) }}>were already on <span style={{ color: C.watch }}>the High list</span></span>
      </p>

      <Rise at={c.tenth} y={14} style={{ marginTop: 18, paddingTop: 14, borderTop: `1.5px solid ${C.line2}` }}>
        <p style={{ margin: 0, fontSize: 25, lineHeight: 1.2, color: C.ink2 }}>The High list holds</p>
        <p className="figure" style={{ margin: "6px 0 0", fontSize: 62, color: C.watch }}>1 pack in 10</p>
      </Rise>

      <Source style={{ marginTop: "auto", opacity: ramp(frame, c.live + 6, 12) }}>Fimea file of 8 Dec 2026,<br />forecast as of 2 Dec</Source>
    </Rise>
  );
};

export const Models: React.FC = () => {
  const part = partT("models");
  const seg = part.segments[0];
  const c = cuesOf(seg);
  // Adrien covers the frame first: the map is in place as he shrinks into the corner.
  const t0 = seg ? seg.from + (seg.full ? FULL - 8 : 0) : 0;
  return (
    <Shell part={part}>
      <MapStrip t0={t0} />
      <Table t0={t0} c={c} />
      <FlyingTags t0={t0} />
      <Scoreboard c={c} />
      <Rise at={c.never} spring y={20} style={{ position: "absolute", left: T.x, top: 742, width: T.w, height: 118, borderRadius: 26, display: "grid", placeItems: "center",
        background: C.paper, color: C.paperInk, boxShadow: "0 16px 36px rgba(0,0,0,0.3), 0 0 0 6px rgba(169,200,255,0.28)" }}>
        <span className="display" style={{ fontSize: 66, whiteSpace: "nowrap", letterSpacing: "0.012em" }}>Language models never make a forecast.</span>
      </Rise>
    </Shell>
  );
};
