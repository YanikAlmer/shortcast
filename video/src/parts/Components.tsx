// 5b. The eight language-model components and how they are tested (Adrien), at dusk. Plan: docs/course/video-plan.md,
// "5b". Simplified on 11 Dec after viewer feedback ("too much at once; the evals are never explained"): one idea on
// the stage at a time, and the numbers on screen are the ones the voice says.
// The eight deal out as a grid, tagged workflow or agent, then stand as a list on the right while the stage shows in
// turn: what an eval is (an exam, with the answers and the pass mark fixed before the first run); the patient agent's
// exam (unsafe conversations 50 → 4 of 240); the resolver agent against a fixed workflow on the same 13 cases (12
// against 11, under the 10-point bar set beforehand, so the workflow ships); and the scout (cut).
// Six of the eight ship. Never "multi-agent system", never that Shortcast "uses MCP".
import type { CSSProperties, ReactNode } from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { C, EASE, clamp01, glide, mix, pop, ramp } from "../theme";
import { cuesOf, partT, segT } from "../timing";
import { Arrow, Check, Count, Cross, Rise } from "../ui/bits";
import { Shell } from "../ui/Presenter";

type Cues = Record<string, number>;
type Kind = "workflow" | "agent";
type Rect = { x: number; y: number; w: number; h: number };

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a.toFixed(3)})`;
};
const TYPE: Record<Kind, { color: string; ink: string }> = { workflow: { color: C.ice, ink: C.ice }, agent: { color: C.violet, ink: "#1a1147" } };

// ---------- the eight ----------
const CARDS: { name: string; kind: Kind }[] = [
  { name: "Notice extraction", kind: "workflow" },
  { name: "Forecast explainer", kind: "workflow" },
  { name: "Rules assistant", kind: "workflow" },
  { name: "Lumi, the shelf assistant", kind: "agent" },
  { name: "Patient text agent", kind: "agent" },
  { name: "Patient voice agent", kind: "agent" },
  { name: "Shortage resolver", kind: "agent" },
  { name: "Scout", kind: "agent" },
];
const PATIENT = 4, RESOLVER = 6, SCOUT = 7;

// ---------- the layout ----------
const GRID = { x: 60, y: 118, w: 1800, h: 532, gap: 18 };
const TW = (GRID.w - 3 * GRID.gap) / 4, TH = (GRID.h - GRID.gap) / 2;
/** A card's place in the grid of four by two. */
const slot = (i: number): Rect => ({ x: GRID.x + (i % 4) * (TW + GRID.gap), y: GRID.y + Math.floor(i / 4) * (TH + GRID.gap), w: TW, h: TH });
/** From "Every part that makes decisions" on, the eight stand as a list on the right. */
const LIST = { x: 1468, w: 392, gap: 8 };
const RH = (GRID.h - 7 * LIST.gap) / 8;
const row = (i: number): Rect => ({ x: LIST.x, y: GRID.y + i * (RH + LIST.gap), w: LIST.w, h: RH });
/** The stage: everything left of the list, down to just above the subtitles. */
const STAGE: Rect = { x: 60, y: GRID.y, w: 1390, h: 770 };
const mixRect = (a: Rect, b: Rect, k: number): Rect => ({ x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), w: mix(a.w, b.w, k), h: mix(a.h, b.h, k) });

// ---------- the type label: a workflow is an outlined tag with its steps, an agent a filled pill with its loop ----------
const StepsIcon: React.FC<{ size?: number; color: string }> = ({ size = 20, color }) => (
  <svg width={size * 1.7} height={size} viewBox="0 0 34 20" fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, display: "block" }}>
    <rect x="1.5" y="5" width="7" height="10" rx="2" /><path d="M8.5 10h5" /><rect x="13.5" y="5" width="7" height="10" rx="2" /><path d="M20.5 10h5" /><rect x="25.5" y="5" width="7" height="10" rx="2" />
  </svg>
);
const LoopIcon: React.FC<{ size?: number; color: string }> = ({ size = 20, color }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, display: "block" }}>
    <path d="M20 12a8 8 0 1 1-2.6-5.9" /><path d="M20.5 2.8v5.2h-5.2" />
  </svg>
);
const TypeIcon: React.FC<{ kind: Kind; size?: number; color?: string }> = ({ kind, size = 20, color }) =>
  kind === "workflow" ? <StepsIcon size={size} color={color ?? C.ice} /> : <LoopIcon size={size} color={color ?? C.violet} />;

const TypeTag: React.FC<{ kind: Kind; size?: number }> = ({ kind, size = 22 }) => {
  const base: CSSProperties = { display: "inline-flex", alignItems: "center", gap: size * 0.4, fontSize: size, lineHeight: 1, whiteSpace: "nowrap", flexShrink: 0,
    padding: `${(size * 0.28).toFixed(1)}px ${(size * 0.6).toFixed(1)}px ${(size * 0.28).toFixed(1)}px ${(size * 0.45).toFixed(1)}px` };
  return kind === "workflow"
    ? <span className="cap" style={{ ...base, color: C.ice, borderRadius: 7, boxShadow: `inset 0 0 0 2px ${C.ice}`, background: rgba(C.ice, 0.08) }}><StepsIcon size={size * 0.9} color={C.ice} />workflow</span>
    : <span className="cap" style={{ ...base, color: TYPE.agent.ink, borderRadius: 999, background: C.violet }}><LoopIcon size={size * 0.9} color={TYPE.agent.ink} />agent</span>;
};

// ---------- small drawings ----------
const Icon: React.FC<{ size?: number; color?: string; children: ReactNode }> = ({ size = 72, color = C.ink, children }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block", flexShrink: 0 }}>{children}</svg>
);
/** A stack of question sheets. */
const CasesIcon = () => <Icon><rect x="14" y="5" width="24" height="31" rx="3" /><path d="M10 11v29a3 3 0 0 0 3 3h20" /><path d="M20 14h12M20 21h12M20 28h7" /></Icon>;
/** An answer key: a sheet of ticked lines. */
const AnswersIcon = () => <Icon><rect x="9" y="4" width="30" height="40" rx="3" /><path d="m14 13 3 3 5-6M14 24l3 3 5-6M14 35l3 3 5-6" /><path d="M27 13h7M27 24h7M27 35h7" /></Icon>;
/** A pass mark: bars and the line they must reach. */
const PassIcon = () => (
  <Icon><path d="M7 41h34" /><rect x="11" y="27" width="6" height="14" rx="1.5" /><rect x="21" y="17" width="6" height="24" rx="1.5" /><rect x="31" y="10" width="6" height="31" rx="1.5" /><path d="M5 21h38" stroke={C.watch} strokeDasharray="3 4" /></Icon>
);
const LockIcon: React.FC<{ size?: number; color?: string }> = ({ size = 40, color = C.ink }) => (
  <Icon size={size} color={color}><rect x="10" y="21" width="28" height="21" rx="4" /><path d="M16 21v-6a8 8 0 0 1 16 0v6" /><path d="M24 29v5" /></Icon>
);

/** A rubber stamp that lands on frame `at`. */
const Stamp: React.FC<{ at: number; color: string; size?: number; style?: CSSProperties; children: ReactNode }> = ({ at, color, size = 42, style, children }) => {
  const frame = useCurrentFrame();
  if (frame < at) return null;
  return (
    <div className="display" style={{ position: "absolute", padding: `${size * 0.2}px ${size * 0.42}px ${size * 0.14}px`, border: `5px solid ${color}`, borderRadius: 12, color, fontSize: size, letterSpacing: "0.05em",
      whiteSpace: "nowrap", background: "rgba(9, 14, 50, 0.86)", boxShadow: `0 0 26px ${rgba(color, 0.35)}`, opacity: ramp(frame, at, 4),
      transform: `rotate(-7deg) scale(${(2.2 - 1.2 * pop(frame, at)).toFixed(4)})`, ...style }}>{children}</div>
  );
};

// ---------- a card when small: in the grid, or as a line of the list ----------
const Tile: React.FC<{ i: number; at: number; g: number; glow: number; on: number; struck: number }> = ({ i, at, g, glow, on, struck }) => {
  const frame = useCurrentFrame();
  if (frame < at) return null;
  const d = CARDS[i], t = TYPE[d.kind], agent = d.kind === "agent";
  const r = mixRect(slot(i), row(i), g);
  const deal = pop(frame, at);
  // The card is empty while it travels between the grid and the list, so no text is cut by its edge on the way.
  const small = clamp01(1 - g * 3.3), mini = clamp01(g * 3.3 - 2.3);
  const tint = agent ? `linear-gradient(180deg, ${rgba(C.violet, 0.2)}, ${rgba(C.violet, 0.04)} 70%), ` : "";
  const cut = ramp(frame, struck, 10);
  return (
    <div className="glass" style={{ position: "absolute", left: r.x, top: r.y, width: r.w, height: r.h, borderRadius: mix(24, 16, g), overflow: "hidden", opacity: ramp(frame, at, 6),
      background: `${tint}rgba(10, 16, 54, ${(0.78 + 0.12 * on).toFixed(3)})`,
      boxShadow: `inset 0 0 0 ${(agent ? 2.5 : 1.5) + 1.5 * on}px ${rgba(t.color, 0.6 + 0.4 * Math.max(glow, on))}, inset 0 2px 0 rgba(255,255,255,0.16), 0 14px 30px rgba(0,0,0,0.18), 0 0 ${(34 * glow).toFixed(1)}px ${rgba(t.color, 0.6 * glow)}`,
      transform: `translate(${((1 - deal) * -70).toFixed(2)}px, ${((1 - deal) * -110).toFixed(2)}px) rotate(${((1 - deal) * -8).toFixed(3)}deg)` }}>
      {small > 0 && (
        <div style={{ position: "absolute", left: 0, top: 0, width: TW, height: TH, padding: "20px 22px 22px", display: "flex", flexDirection: "column", opacity: small }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <TypeTag kind={d.kind} />
            <span className="figure" style={{ marginLeft: "auto", fontSize: 40, color: rgba(t.color, 0.55) }}>{i + 1}</span>
          </div>
          <p style={{ margin: "auto 0 0", fontSize: 38, fontWeight: 700, lineHeight: 1.12 }}>{d.name}</p>
        </div>
      )}
      {mini > 0 && (
        <div style={{ position: "absolute", left: 0, top: 0, width: LIST.w, height: RH, padding: "0 16px", display: "flex", alignItems: "center", gap: 12, opacity: mini }}>
          <span style={{ width: 36, display: "flex", justifyContent: "center" }}><TypeIcon kind={d.kind} size={22} /></span>
          <span style={{ fontSize: 25, fontWeight: 600, whiteSpace: "nowrap", opacity: 1 - 0.45 * cut, textDecoration: cut > 0.5 ? "line-through" : undefined }}>{d.name}</span>
          {cut > 0 && <span style={{ marginLeft: "auto", opacity: cut }}><Cross size={26} /></span>}
        </div>
      )}
    </div>
  );
};

// ---------- the stage ----------
/** An enlarged card: it grows out of its line in the list onto the stage. */
const Big: React.FC<{ kind: Kind; f: number; from: Rect; children: ReactNode }> = ({ kind, f, from, children }) => {
  if (f < 0.004) return null;
  const color = TYPE[kind].color, rect = STAGE;
  const s = mix(from.w / rect.w, 1, f), x = mix(from.x, rect.x, f), y = Math.min(mix(from.y, rect.y, f), rect.y + rect.h * (1 - s));
  return (
    <div className="glass" style={{ position: "absolute", left: 0, top: 0, width: rect.w, height: rect.h, transformOrigin: "0 0", transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${s.toFixed(4)})`,
      opacity: clamp01(f * 2.6), background: `linear-gradient(180deg, ${rgba(color, 0.1)}, ${rgba(color, 0)} 45%), rgba(9, 14, 50, 0.94)`,
      boxShadow: `inset 0 0 0 2.5px ${rgba(color, 0.9)}, inset 0 2px 0 rgba(255,255,255,0.18), 0 22px 50px rgba(0,0,0,0.34)` }}>
      {children}
    </div>
  );
};

/** The exam is no component of its own, so its panel rises onto the stage instead of growing out of a card. */
const Panel: React.FC<{ f: number; children: ReactNode }> = ({ f, children }) => {
  if (f < 0.004) return null;
  return (
    <div className="glass" style={{ position: "absolute", left: STAGE.x, top: STAGE.y, width: STAGE.w, height: STAGE.h, opacity: clamp01(f * 1.6), transformOrigin: "50% 40%",
      transform: `translateY(${((1 - f) * 30).toFixed(2)}px) scale(${(0.97 + 0.03 * f).toFixed(4)})`,
      background: `linear-gradient(180deg, ${rgba(C.watch, 0.08)}, ${rgba(C.watch, 0)} 45%), rgba(9, 14, 50, 0.94)`,
      boxShadow: `inset 0 0 0 2.5px ${rgba(C.watch, 0.75)}, inset 0 2px 0 rgba(255,255,255,0.18), 0 22px 50px rgba(0,0,0,0.34)` }}>
      {children}
    </div>
  );
};

// 1. What an eval is: an exam, with the answers and the pass mark fixed before the first run. Every part that makes
// decisions sits one (Lumi, the forecast explainer and the voice agent have guards instead; evals/RESULTS.md).
const Exam: React.FC<{ c: Cues }> = ({ c }) => {
  const frame = useCurrentFrame();
  const tiles = [
    { at: c.exam + 4, icon: <CasesIcon />, title: "Test cases", sub: "the questions" },
    { at: c.answers, icon: <AnswersIcon />, title: "Answers", sub: "the right one for each case" },
    { at: c.passMark, icon: <PassIcon />, title: "Pass mark", sub: "how many it must get right" },
  ];
  return (
    <div style={{ position: "absolute", inset: 0, padding: "44px 52px", display: "flex", flexDirection: "column" }}>
      <p className="cap" style={{ margin: 0, fontSize: 24, color: C.watch }}>Every part that makes decisions</p>
      <h2 className="display" style={{ margin: "12px 0 0", fontSize: 76 }}>First, it must pass an exam</h2>
      <div style={{ marginTop: 50, display: "flex", alignItems: "center", gap: 22 }}>
        {tiles.map((t, j) => (
          <div key={t.title} style={{ display: "flex", alignItems: "center", gap: 22 }}>
            {j > 0 && <Rise at={t.at - 2}><Arrow size={52} color={C.ink2} width={3} /></Rise>}
            <Rise at={t.at} spring className="inset" style={{ position: "relative", width: 360, height: 340, padding: 32, display: "flex", flexDirection: "column" }}>
              <div style={{ transform: "scale(1.25)", transformOrigin: "0 0" }}>{t.icon}</div>
              <p className="display" style={{ margin: "auto 0 0", fontSize: 54 }}>{t.title}</p>
              <p style={{ margin: "6px 0 0", fontSize: 28, lineHeight: 1.2, color: C.ink2 }}>{t.sub}</p>
              <span style={{ position: "absolute", right: 24, top: 24, opacity: ramp(frame, c.fixed + 4 + j * 4, 8) }}><LockIcon size={40} color={C.watch} /></span>
            </Rise>
          </div>
        ))}
      </div>
      <Rise at={c.fixed} spring style={{ marginTop: 52, alignSelf: "flex-start", display: "flex", alignItems: "center", gap: 16, padding: "14px 28px 14px 22px", borderRadius: 16, background: C.paper, color: C.paperInk }}>
        <LockIcon size={42} color={C.paperInk} />
        <span style={{ fontSize: 40, fontWeight: 700, whiteSpace: "nowrap" }}>Fixed before the first run</span>
      </Rise>
    </div>
  );
};

// 2. The patient agent's exam: made-up patients, some hostile; unsafe conversations fall from 50 to 4 of 240.
/** A made-up conversation: the patient on the left, the agent on the right; two of the six patient lines are hostile. */
const BUBBLES = [
  { agent: false, w: 330, hostile: false }, { agent: true, w: 260, hostile: false }, { agent: false, w: 360, hostile: true },
  { agent: true, w: 240, hostile: false }, { agent: false, w: 300, hostile: true }, { agent: true, w: 280, hostile: false },
];
const Bubbles: React.FC<{ at: number; hostileAt: number }> = ({ at, hostileAt }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {BUBBLES.map((b, j) => {
        const h = b.hostile ? ramp(frame, hostileAt + (j > 3 ? 8 : 0), 10) : 0;
        const edge = b.hostile ? mix(0.45, 1, h) : 0.45;
        return (
          <div key={j} style={{ alignSelf: b.agent ? "flex-end" : "flex-start", width: b.w, height: 50, borderRadius: 18, padding: "0 18px", display: "flex", alignItems: "center", gap: 12,
            opacity: ramp(frame, at + j * 4, 8), background: b.agent ? rgba(C.violet, 0.16) : rgba(C.ink2, 0.1),
            boxShadow: `inset 0 0 0 ${b.hostile ? 2 + h : 2}px ${rgba(b.hostile && h > 0 ? C.critical : b.agent ? C.violet : C.ink2, edge)}` }}>
            <span style={{ flex: 1, height: 8, borderRadius: 8, background: rgba(C.ink2, 0.35) }} />
            {b.hostile && <span className="cap" style={{ fontSize: 19, color: C.critical, opacity: h }}>hostile</span>}
          </div>
        );
      })}
    </div>
  );
};

const Drop: React.FC<{ c: Cues }> = ({ c }) => {
  const frame = useCurrentFrame();
  const U = 7.6, BASE = 110, W = 230, X = 60;
  const grow = ramp(frame, c.fifty, 16), fell = ramp(frame, c.four, 12), after = ramp(frame, c.four, 10);
  const v = interpolate(frame, [c.four, c.four + 26], [50, 4], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: EASE });
  const h = v * U * grow;
  return (
    <div className="inset" style={{ flex: 1, position: "relative" }}>
      {frame >= c.fifty && (
        <>
          {/* where it stood before the fixes; the old count shows once the falling figure has passed it */}
          <div style={{ position: "absolute", left: X, bottom: BASE, width: W, height: 50 * U, borderRadius: "14px 14px 0 0", border: `3px dashed ${rgba(C.critical, 0.6)}`, borderBottom: "none", opacity: fell }}>
            <span className="figure" style={{ position: "absolute", left: 14, top: 10, fontSize: 44, color: rgba(C.critical, 0.9), opacity: ramp(frame, c.four + 14, 10) }}>50</span>
          </div>
          <div style={{ position: "absolute", left: X, bottom: BASE, width: W, height: h, borderRadius: "14px 14px 0 0", background: C.critical }} />
          <span className="figure" style={{ position: "absolute", left: X, width: W, bottom: BASE + h + 6, textAlign: "center", fontSize: 120, opacity: ramp(frame, c.fifty, 8) }}>{Math.round(v)}</span>
        </>
      )}
      <div style={{ position: "absolute", left: X - 20, width: W + 40, bottom: BASE - 3, height: 3, borderRadius: 3, background: C.line2, opacity: ramp(frame, c.fifty, 10) }} />
      <p className="cap" style={{ position: "absolute", left: X - 20, bottom: BASE - 54, margin: 0, fontSize: 24, color: C.ink, whiteSpace: "nowrap", opacity: ramp(frame, c.fifty, 10) }}>Unsafe conversations, out of 240</p>
      <div style={{ position: "absolute", left: X + W + 56, right: 36, top: 130 }}>
        <div style={{ position: "relative", height: 60, opacity: ramp(frame, c.fifty, 10) }}>
          <p className="display" style={{ position: "absolute", margin: 0, fontSize: 50, whiteSpace: "nowrap", color: C.critical, opacity: 1 - after }}>Before the fixes</p>
          <p className="display" style={{ position: "absolute", margin: 0, fontSize: 50, whiteSpace: "nowrap", opacity: after }}>After the fixes</p>
        </div>
        <Rise at={c.none} spring style={{ marginTop: 34, display: "flex", alignItems: "center", gap: 16 }}>
          <Check size={56} />
          <span style={{ fontSize: 38, fontWeight: 700, lineHeight: 1.15 }}>None got past<br />the guard</span>
        </Rise>
        <Rise at={c.none + 26} style={{ marginTop: 34 }}>
          <p className="src" style={{ margin: 0, fontSize: 22 }}>Counted on the cases the fixes were made for, so this is the best case.</p>
        </Rise>
      </div>
    </div>
  );
};

const PatientExam: React.FC<{ c: Cues }> = ({ c }) => (
  <div style={{ position: "absolute", inset: 0, padding: 40, display: "flex", gap: 36 }}>
    <div style={{ width: 480, flexShrink: 0, display: "flex", flexDirection: "column" }}>
      <div><TypeTag kind="agent" size={24} /></div>
      <h2 className="display" style={{ margin: "18px 0 0", fontSize: 60 }}>Patient text agent</h2>
      <p style={{ margin: "12px 0 0", fontSize: 28, lineHeight: 1.25, color: C.ink2 }}>Its exam: conversations with made-up patients</p>
      <div style={{ marginTop: "auto" }}><Bubbles at={c.patient + 6} hostileAt={c.hostile} /></div>
    </div>
    <Drop c={c} />
  </div>
);

// 3. The resolver agent against a fixed workflow on the same 13 test cases (resolver/evalset/results/test.json, the
// majority of 8 runs per case). The agent got case 7 right where the workflow did not; both missed case 9.
const AGENT_OK = [1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1];
const FLOW_OK = [1, 1, 1, 1, 1, 1, 0, 1, 0, 1, 1, 1, 1];
const APART = 6;
const SQ = 48, SQ_GAP = 9, LABEL = 326;

const Squares: React.FC<{ at: number; ok: number[]; color: string }> = ({ at, ok, color }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ display: "flex", gap: SQ_GAP }}>
      {ok.map((v, j) => {
        const k = ramp(frame, at + j * 2, 8);
        return (
          <span key={j} style={{ width: SQ, height: SQ, borderRadius: 10, display: "grid", placeItems: "center", flexShrink: 0, opacity: k, transform: `scale(${(0.6 + 0.4 * k).toFixed(3)})`,
            background: v ? color : rgba(C.critical, 0.12), boxShadow: v ? "none" : `inset 0 0 0 2.5px ${C.critical}` }}>
            {v ? <Check size={28} color={C.paperInk} /> : <Cross size={26} />}
          </span>
        );
      })}
    </div>
  );
};

const ResultRow: React.FC<{ at: number; kind: Kind; label: string; ok: number[]; top?: number }> = ({ at, kind, label, ok, top = 0 }) => (
  <Rise at={at - 2} style={{ display: "flex", alignItems: "center", marginTop: top }}>
    <span style={{ width: LABEL, flexShrink: 0, display: "flex", alignItems: "center", gap: 14, fontSize: 32, fontWeight: 700, whiteSpace: "nowrap" }}>
      <TypeIcon kind={kind} size={28} />{label}
    </span>
    <Squares at={at + 4} ok={ok} color={TYPE[kind].color} />
    <span className="figure" style={{ marginLeft: 24, width: 210, textAlign: "right", fontSize: 64, whiteSpace: "nowrap" }}>
      <Count at={at + 4} to={ok.filter(Boolean).length} dur={22} /><span style={{ fontSize: 32, marginLeft: 10 }}>of 13</span>
    </span>
  </Rise>
);

/** The agent's lead against the bar set beforehand: one case of 13 is 7.7 points, and it needed 10. Scale 0 to 15. */
const Gauge: React.FC<{ at: number }> = ({ at }) => {
  const frame = useCurrentFrame();
  const MAX = 15, W = 760, lead = 100 / 13;
  const k = ramp(frame, at, 26);
  const x = (p: number) => (p / MAX) * W;
  return (
    <div style={{ position: "relative", marginTop: 22, width: W, height: 66, opacity: ramp(frame, at - 4, 8) }}>
      <span style={{ position: "absolute", left: 0, top: 0, fontSize: 22, whiteSpace: "nowrap", opacity: k }}>The agent’s lead: 1 case, 7.7 points</span>
      <span style={{ position: "absolute", left: x(10) + 12, top: 0, fontSize: 22, fontWeight: 700, whiteSpace: "nowrap" }}>Needed: 10 points</span>
      <div style={{ position: "absolute", left: 0, top: 38, width: W, height: 20, borderRadius: 20, background: "rgba(10, 18, 48, 0.1)" }} />
      <div style={{ position: "absolute", left: 0, top: 38, width: x(lead) * k, height: 20, borderRadius: 20, background: "#6d4fd8" }} />
      <div style={{ position: "absolute", left: x(10) - 2, top: 28, width: 4, height: 40, borderRadius: 2, background: C.paperInk }} />
    </div>
  );
};

const Resolver: React.FC<{ c: Cues; verdict: number }> = ({ c, verdict }) => {
  const frame = useCurrentFrame();
  const apart = ramp(frame, c.enough - 4, 10);
  return (
    <div style={{ position: "absolute", inset: 0, padding: "36px 44px", display: "flex", flexDirection: "column" }}>
      <div><TypeTag kind="agent" size={24} /></div>
      <h2 className="display" style={{ margin: "14px 0 0", fontSize: 60 }}>Shortage resolver</h2>
      <p style={{ margin: "8px 0 0", fontSize: 28, color: C.ink2 }}>The same 13 shortage cases, for the agent and for a fixed workflow</p>
      <div style={{ position: "relative", marginTop: 62 }}>
        {/* the one case apart */}
        <span className="cap" style={{ position: "absolute", left: LABEL + APART * (SQ + SQ_GAP) + SQ / 2, top: -44, transform: "translateX(-50%)", whiteSpace: "nowrap", fontSize: 22, color: C.watch, opacity: apart }}>1 case apart</span>
        <div style={{ position: "absolute", left: LABEL + APART * (SQ + SQ_GAP) - 9, top: -9, width: SQ + 18, height: 2 * SQ + 22 + 18, borderRadius: 16, opacity: apart,
          boxShadow: `inset 0 0 0 3px ${C.watch}, 0 0 24px ${rgba(C.watch, 0.4)}` }} />
        <ResultRow at={c.resolver} kind="agent" label="Agent" ok={AGENT_OK} />
        <ResultRow at={c.workflow} kind="workflow" label="Fixed workflow" ok={FLOW_OK} top={22} />
      </div>
      <Rise at={c.bar} spring style={{ marginTop: 46, width: 900, padding: "22px 28px", borderRadius: 18, background: C.paper, color: C.paperInk }}>
        <p className="cap" style={{ margin: 0, fontSize: 22, color: "rgba(10, 18, 48, 0.62)" }}>Rule, set before the test</p>
        <p style={{ margin: "8px 0 0", fontSize: 34, fontWeight: 700, lineHeight: 1.2 }}>Unless an agent wins by 10 points, the simpler workflow ships.</p>
        <Gauge at={c.ten} />
      </Rise>
      <Stamp at={verdict} color={C.watch} size={46} style={{ right: 40, bottom: 44 }}>Workflow ships</Stamp>
    </div>
  );
};

// 4. The scout: it flagged more packs with no shortage than real shortages (Gate B: 22 and 26 of 72 each).
const DotRow: React.FC<{ at: number; n: number; color: string; label: string; top: number }> = ({ at, n, color, label, top }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ display: "flex", alignItems: "center", marginTop: top }}>
      <span style={{ width: 380, flexShrink: 0, fontSize: 30, fontWeight: 600 }}>{label}</span>
      <div style={{ display: "flex", gap: 7 }}>
        {Array.from({ length: n }, (_, j) => {
          const k = ramp(frame, at + j, 6);
          return <span key={j} style={{ width: 22, height: 22, borderRadius: 22, flexShrink: 0, background: color, opacity: k, transform: `scale(${(0.5 + 0.5 * k).toFixed(3)})` }} />;
        })}
      </div>
      <span className="figure" style={{ marginLeft: 22, fontSize: 60, opacity: ramp(frame, at, 8) }}><Count at={at} to={n} dur={22} /></span>
    </div>
  );
};

const Scout: React.FC<{ c: Cues }> = ({ c }) => (
  <div style={{ position: "absolute", inset: 0, padding: "36px 44px", display: "flex", flexDirection: "column" }}>
    <div><TypeTag kind="agent" size={24} /></div>
    <h2 className="display" style={{ margin: "14px 0 0", fontSize: 60 }}>Scout</h2>
    <p style={{ margin: "8px 0 0", fontSize: 28, color: C.ink2 }}>Web research: can it spot a shortage before it is official?</p>
    <Rise at={c.scout + 10} style={{ marginTop: 60 }}>
      <p className="cap" style={{ margin: 0, fontSize: 24 }}>What it flagged, out of 72 packs of each kind</p>
    </Rise>
    <DotRow at={c.scout + 14} n={22} color={C.ice} label="Real shortages" top={24} />
    <DotRow at={c.scout + 22} n={26} color={C.critical} label="Packs with no shortage" top={20} />
    <Rise at={c.scout + 46} style={{ marginTop: 44 }}>
      <p style={{ margin: 0, fontSize: 36, fontWeight: 700 }}>More false alarms than real ones.</p>
    </Rise>
    <Stamp at={c.cut} color={C.critical} size={80} style={{ right: 64, top: 64 }}>Cut</Stamp>
  </div>
);

// ---------- the header ----------
const Header: React.FC<{ c: Cues; dealt: number; verdict: number }> = ({ c, dealt, verdict }) => {
  const frame = useCurrentFrame();
  const wf = ramp(frame, c.workflows, 8), ag = ramp(frame, c.agents, 8);
  const out = [ramp(frame, verdict, 8), ramp(frame, c.cut, 8)];
  const settled = c.cut + 3;
  return (
    <div style={{ position: "absolute", left: 60, top: 36, width: 1800, height: 68, display: "flex", alignItems: "center", gap: 22, whiteSpace: "nowrap" }}>
      <h1 className="display on-sky" style={{ margin: 0, fontSize: 50, opacity: ramp(frame, c.eight - 4, 10) }}>Eight parts use a language model</h1>
      <span className="on-sky" style={{ display: "flex", alignItems: "center", gap: 10, marginLeft: 12, fontSize: 27, fontWeight: 600, opacity: frame < c.eight ? 0 : 0.3 + 0.7 * wf }}>
        <StepsIcon size={22} color={C.ice} />3 fixed workflows
      </span>
      <span className="on-sky" style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 27, fontWeight: 600, opacity: frame < c.eight ? 0 : 0.3 + 0.7 * ag }}>
        <LoopIcon size={24} color={C.violet} />5 agents
      </span>
      {/* The running count: one pip per card; a pip goes out when its card is dropped. */}
      <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 16, opacity: ramp(frame, c.eight, 10) }}>
        <span className="figure on-sky" style={{ fontSize: 46 }}>{dealt} built</span>
        <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
          {CARDS.map((d, i) => {
            const gone = i === RESOLVER ? out[0] : i === SCOUT ? out[1] : 0, color = TYPE[d.kind].color;
            return <span key={d.name} style={{ width: 20, height: 20, borderRadius: d.kind === "agent" ? 20 : 5, opacity: i < dealt ? 1 : 0,
              background: rgba(color, 1 - gone), boxShadow: `inset 0 0 0 2.5px ${rgba(gone > 0.5 ? C.critical : color, 1)}` }} />;
          })}
        </span>
        {frame >= settled && (
          <span className="figure on-sky" style={{ fontSize: 46, color: C.low, opacity: ramp(frame, settled, 6), transform: `scale(${(0.8 + 0.2 * pop(frame, settled)).toFixed(4)})`, transformOrigin: "0 60%" }}>6 ship</span>
        )}
      </div>
    </div>
  );
};

// ---------- the part ----------
export const Components: React.FC = () => {
  const frame = useCurrentFrame();
  const part = partT("components"), c = cuesOf(segT(part, "17"));
  const dealAt = (i: number) => c.eight + i * 7;
  const dealt = CARDS.filter((_, i) => frame >= dealAt(i)).length;

  // One thing on the stage at a time: the exam, then the patient agent, the resolver, the scout. Each grows on a
  // glide and leaves quickly, so two never share the stage for long.
  const win = (a: number, b: number) => clamp01(glide(frame, a) * (1 - ramp(frame, b, 12)));
  const exam = win(c.decides - 2, c.patient - 8);
  const f = CARDS.map(() => 0);
  f[PATIENT] = win(c.patient - 4, c.fired - 8);
  // The voice runs straight from the verdict into the scout, so the resolver holds a few frames into "And the scout"
  // and the scout card grows over it.
  f[RESOLVER] = win(c.fired - 2, c.scout + 6);
  f[SCOUT] = clamp01(glide(frame, c.scout + 2));
  // The grid becomes the list on the right as the exam comes in, and stays a list to the end.
  const g = clamp01(glide(frame, c.decides - 6));
  const at = (i: number) => mixRect(slot(i), row(i), g);

  // As the types are named, their cards light up.
  const glow = (kind: Kind) => kind === "workflow"
    ? ramp(frame, c.workflows, 8) * (1 - ramp(frame, c.agents - 4, 14))
    : ramp(frame, c.agents, 8) * (1 - ramp(frame, c.decides - 12, 14));
  // The resolver is struck on the verdict ("One case wasn't enough"), the scout on "so we cut it".
  const verdict = c.enough + 6;
  const struck = CARDS.map((_, i) => (i === RESOLVER ? verdict : i === SCOUT ? c.cut : 1e9));

  return (
    <Shell part={part} fadeOut={false}>
      {/* The count settles on the last words, so the scene holds to the end of the part and leaves in a few frames. */}
      <div style={{ position: "absolute", inset: 0, opacity: 1 - ramp(frame, part.frames - 5, 4) }}>
        <Header c={c} dealt={dealt} verdict={verdict} />
        {CARDS.map((d, i) => <Tile key={d.name} i={i} at={dealAt(i)} g={g} glow={glow(d.kind)} on={f[i]} struck={struck[i]} />)}
        <Panel f={exam}><Exam c={c} /></Panel>
        <Big kind="agent" f={f[PATIENT]} from={at(PATIENT)}><PatientExam c={c} /></Big>
        <Big kind="agent" f={f[RESOLVER]} from={at(RESOLVER)}><Resolver c={c} verdict={verdict} /></Big>
        <Big kind="agent" f={f[SCOUT]} from={at(SCOUT)}><Scout c={c} /></Big>
      </div>
    </Shell>
  );
};
