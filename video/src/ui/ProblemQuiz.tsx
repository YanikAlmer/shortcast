// The quiz of the opening (plan: "Part 1") and its return in the ending (plan: "Part 6"): one shortage notice, as a
// pharmacist reads it, with two buttons under it. The same card is drawn in both parts, so the callback is the card
// the viewer already knows.
//   QuizCard       the notice: stamped "May 2026", Ketipinor depot 50 mg, "Expected back: 29 June", Trust it / Don't.
//                  In the problem the date flips forward month by month to 19 April 2027. In the ending a stamp
//                  lands on it and "Don't" presses itself.
//   CountdownRing  the three seconds the viewer gets.
// Every time is a frame of the part; a time left out never comes.
import { useCurrentFrame } from "remotion";
import { C, clamp01, mix, pop, ramp } from "../theme";

export const QUIZ = { w: 980, h: 614 };
const NEVER = 1e9;
const DATE_SIZE = 120;

// The date as the notice gave it in May, and every month it then passes on the way to the date announced now.
const MONTHS = ["June", "July", "August", "September", "October", "November", "December", "January", "February", "March", "April"];
const LAST = MONTHS.length - 1;
/** Where step `k` of the flip begins (0 to 1): quick at first, then slower, like a counter that settles. */
const stepStart = (k: number) => 1 - Math.sqrt(1 - k / LAST);

const FlipDate: React.FC<{ litAt: number; flipAt: number; flipDur: number }> = ({ litAt, flipAt, flipDur }) => {
  const frame = useCurrentFrame();
  const p = clamp01((frame - flipAt) / flipDur);
  const step = p >= 1 ? LAST : Math.min(LAST - 1, Math.floor((1 - (1 - p) ** 2) * LAST + 1e-6));
  const landed = step === LAST;
  // Each new month drops into place.
  const since = frame - (flipAt + stepStart(step) * flipDur);
  const drop = step === 0 ? 1 : landed ? pop(frame, flipAt + flipDur) : clamp01((since + 1) / 3);
  const lit = ramp(frame, litAt, 10);
  const color = landed ? C.critical : lit > 0 ? C.watch : C.ink;
  return (
    <p className="figure" style={{ margin: 0, fontSize: DATE_SIZE, whiteSpace: "nowrap", display: "flex", alignItems: "baseline", gap: 22, color,
      textShadow: lit > 0 && !landed ? `0 0 ${(26 * lit).toFixed(1)}px rgba(243, 208, 106, 0.45)` : undefined }}>
      <span>{landed ? "19" : "29"}</span>
      <span style={{ display: "inline-block", transform: `translateY(${((1 - drop) * -20).toFixed(1)}px)`, opacity: 0.35 + 0.65 * clamp01(drop) }}>{MONTHS[step]}</span>
      <span style={{ fontSize: DATE_SIZE * 0.56, opacity: ramp(frame, flipAt, 6) * (landed ? 1 : 0.8), color: landed ? C.critical : C.ink2 }}>{step >= 7 ? 2027 : 2026}</span>
    </p>
  );
};

const Button: React.FC<{ at: number; label: string; dimAt: number; pressAt?: number }> = ({ at, label, dimAt, pressAt = NEVER }) => {
  const frame = useCurrentFrame();
  const pressed = ramp(frame, pressAt, 5);
  // Down for a moment, then up again, and it stays lit.
  const dip = frame < pressAt ? 0 : Math.sin(Math.PI * clamp01((frame - pressAt) / 9));
  const flash = frame < pressAt ? 0 : 1 - ramp(frame, pressAt + 3, 22);
  return (
    <div style={{ flex: 1, height: 96, borderRadius: 22, display: "grid", placeItems: "center", fontSize: 42, fontWeight: 700, whiteSpace: "nowrap",
      opacity: ramp(frame, at, 6) * mix(1, 0.4, ramp(frame, dimAt, 10)),
      transform: `scale(${(pop(frame, at) * (1 - 0.07 * dip)).toFixed(4)}) translateY(${(5 * dip).toFixed(1)}px)`,
      background: pressed > 0 ? `rgba(244, 247, 255, ${(0.14 + 0.86 * pressed).toFixed(3)})` : C.raise2, color: pressed > 0.5 ? C.paperInk : C.ink,
      boxShadow: pressed > 0 ? `0 0 0 ${(6 + 20 * (1 - flash)).toFixed(1)}px rgba(244, 247, 255, ${(0.34 * flash).toFixed(3)})` : `inset 0 0 0 2px ${C.line2}` }}>
      {label}
    </div>
  );
};

export const QuizCard: React.FC<{
  /** The return date lights up. */
  dateAt: number;
  /** The two buttons appear. */
  buttonsAt: number;
  /** The date starts flipping forward, and lands on 19 April 2027 `flipDur` frames later. */
  flipAt?: number;
  flipDur?: number;
  /** Time is up: the buttons go dim. */
  offAt?: number;
  /** The stamp "Now announced: 19 April 2027" lands on the card. */
  stampAt?: number;
  /** "Don't" presses itself; "Trust it" goes dim. */
  pressAt?: number;
}> = ({ dateAt, buttonsAt, flipAt = NEVER, flipDur = 32, offAt = NEVER, stampAt = NEVER, pressAt = NEVER }) => {
  const frame = useCurrentFrame();
  const lit = ramp(frame, dateAt, 10), landed = ramp(frame, flipAt + flipDur, 10);
  const edge = landed > 0 ? `rgba(255, 143, 130, ${(0.75 * landed).toFixed(3)})` : `rgba(243, 208, 106, ${(0.7 * lit).toFixed(3)})`;
  const stamp = pop(frame, stampAt);
  return (
    <div className="glass" style={{ width: QUIZ.w, height: QUIZ.h, padding: "38px 44px 0" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", height: 46 }}>
        <p className="cap" style={{ margin: "6px 0 0", fontSize: 24 }}>Shortage notice</p>
        {/* The rubber stamp of the month the notice was published. */}
        <p className="cap" style={{ margin: 0, fontSize: 26, fontWeight: 500, color: C.ice, padding: "4px 16px", borderRadius: 8, border: `3px solid ${C.ice}`, transform: "rotate(4deg)", opacity: 0.92 }}>May 2026</p>
      </div>
      <h2 className="display" style={{ margin: "10px 0 0", fontSize: 78, whiteSpace: "nowrap" }}>Ketipinor depot 50 mg</h2>
      <p className="chip" style={{ margin: "16px 0 0", fontSize: 26 }}>
        <span style={{ width: 14, height: 14, borderRadius: 14, background: C.critical }} />Out of stock
      </p>
      <div className="inset" style={{ position: "relative", marginTop: 22, padding: "16px 30px 20px", boxShadow: `inset 0 0 0 ${lit > 0 ? 3 : 1}px ${lit > 0 ? edge : C.line}` }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <p className="cap" style={{ margin: 0, fontSize: 24 }}>Expected back</p>
          <p className="cap" style={{ margin: 0, fontSize: 22, opacity: landed, textTransform: "none", letterSpacing: "0.02em" }}>
            in May it said <span style={{ textDecoration: "line-through", textDecorationThickness: 2 }}>29 June</span>
          </p>
        </div>
        <div style={{ marginTop: 10 }}><FlipDate litAt={dateAt} flipAt={flipAt} flipDur={flipDur} /></div>
      </div>
      <div style={{ marginTop: 26, display: "flex", gap: 26 }}>
        <Button at={buttonsAt} label="Trust it" dimAt={Math.min(offAt, pressAt)} />
        <Button at={buttonsAt + 4} label="Don't" dimAt={offAt} pressAt={pressAt} />
      </div>
      {/* The stamp of the ending: what the page says now. */}
      {frame >= stampAt && (
        <div style={{ position: "absolute", right: 58, top: 262, padding: "12px 26px 14px", borderRadius: 14, border: `5px solid ${C.critical}`, color: C.critical,
          background: "rgba(10, 16, 54, 0.92)", boxShadow: "0 10px 30px rgba(0, 0, 0, 0.45)", opacity: ramp(frame, stampAt, 4),
          transform: `rotate(-6deg) scale(${(2.3 - 1.3 * stamp).toFixed(3)})` }}>
          <p className="cap" style={{ margin: 0, fontSize: 26, color: C.critical }}>Now announced</p>
          <p className="display" style={{ margin: "6px 0 0", fontSize: 76, whiteSpace: "nowrap", textTransform: "none" }}>19 April 2027</p>
        </div>
      )}
    </div>
  );
};

/** The countdown: a ring that appears full at `at`, runs out between `go` and `to`, and counts 3, 2, 1. */
export const CountdownRing: React.FC<{ at: number; go: number; to: number; size?: number }> = ({ at, go, to, size = 380 }) => {
  const frame = useCurrentFrame();
  const left = 1 - clamp01((frame - go) / Math.max(1, to - go));
  const digit = Math.max(1, Math.ceil(left * 3 - 1e-6));
  // Each number lands with a small bump.
  const third = Math.max(1, to - go) / 3;
  const bump = frame < go ? 0 : 1 - clamp01(((frame - go) % third) / 7);
  const r = size / 2 - 18, round = 2 * Math.PI * r;
  const color = digit === 1 ? C.critical : C.watch;
  return (
    <div style={{ position: "relative", width: size, height: size, opacity: ramp(frame, at, 6), transform: `scale(${pop(frame, at).toFixed(3)})` }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ position: "absolute", inset: 0 }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="rgba(10, 16, 54, 0.8)" stroke={C.raise2} strokeWidth={24} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={24} strokeLinecap="round"
          strokeDasharray={`${(round * left).toFixed(1)} ${round.toFixed(1)}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} opacity={left > 0.004 ? 1 : 0} />
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
        <span className="figure" style={{ fontSize: size * 0.56, color, transform: `scale(${(1 + 0.16 * bump).toFixed(3)})` }}>{digit}</span>
      </div>
    </div>
  );
};
