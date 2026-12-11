// 2. The solution (Yannik), at dawn: the real landing page, recorded (plan, "Part 2", 11 Dec). The page is scrolled
// once from the hero to the Swiss section while the voice names the whole product; in the hero, just as the speaker
// has shrunk into the corner, the big glass forecaster is grabbed and thrown. The recording plays in three pieces
// so the page keeps to the voice: the hero until a moment after "Every night it reads", one even scroll until
// "Models predict", then the page holds under the motto, which fills the screen a line per beat.
// The four stages light up in turn in the column over the speaker card. The plan puts them bottom left; the
// subtitles took that band, as in the demo, so they stand where the demo's "what just ran" panel does.
import { useCurrentFrame } from "remotion";
import { MOTTO } from "../script";
import { C, FPS, pop, ramp } from "../theme";
import { LANDING, cuesOf, partT, segT, type LandingClip, type SegT } from "../timing";
import { Arrow } from "../ui/bits";
import { Pieces, type Piece } from "../ui/Landing";
import { CARD, FULL, Shell } from "../ui/Presenter";

type Cues = Record<string, number>;

/** The glass frame of the recording, as in the demo. Inside its rim it is 1380 × 776: 16:9. */
const SCREEN = { x: 60, y: 108, w: 1400, h: 796, pad: 10 };
/** The column over the speaker card. */
const SIDE = { x: CARD.x, y: 108, w: CARD.w, h: 610 };

const STAGES = [
  { name: "Sense", color: C.ice, cue: "sense" },
  { name: "Predict", color: C.watch, cue: "predict" },
  { name: "Guard", color: C.low, cue: "guard" },
  { name: "Act", color: C.violet, cue: "plan" },
] as const;

/** The recording in three pieces (see the top of this file). Marks are seconds into the file, set by the recorder. */
function piecesOf(clip: LandingClip, seg: SegT, c: Cues, end: number): Piece[] {
  const m = clip.marks, s0 = seg.from;
  const cue = (k: string, share: number) => (c[k] < 1e8 ? c[k] : s0 + Math.round(seg.speech * share));
  const A = cue("sense", 0.18) + Math.round(1.2 * FPS); // the scroll starts a moment after "Every night it reads"
  const B = Math.max(A + FPS, cue("models", 0.83) - 4); // and stops as "Models predict" begins
  const G = s0 + FULL + 2; // the grab, once the speaker has shrunk into the corner
  let r1 = Math.min(1.35, Math.max(0.85, (m.scroll - m.grab) / Math.max(0.5, (A - G) / FPS)));
  let c0 = m.scroll - r1 * ((A - s0) / FPS);
  if (c0 < 0) { c0 = 0; r1 = m.scroll / ((A - s0) / FPS); }
  const r2 = Math.min(1.8, Math.max(0.6, (m.stop - m.scroll) / ((B - A) / FPS)));
  return [
    { at: s0, frames: A - s0, clipFrom: c0, rate: r1 },
    { at: A, frames: B - A, clipFrom: m.scroll, rate: r2 },
    { at: B, frames: end - B, clipFrom: m.scroll + r2 * ((B - A) / FPS), rate: 1 },
  ];
}

/** Until the recording is made: which file, and what it shows. */
const ToRecord: React.FC = () => (
  <div style={{ position: "absolute", inset: 0, padding: "40px 56px", background: "linear-gradient(180deg, #0c1442, #070b24)" }}>
    <p className="cap" style={{ margin: 0, fontSize: 26, color: C.watch }}>Screen recording to make</p>
    <p style={{ margin: "24px 0 0", fontSize: 40, lineHeight: 1.3, maxWidth: 1200 }}>
      clips/landing-scroll.mp4: the landing page from the hero to the Swiss section, one even scroll, one throw of the big glass pill in the hero.
    </p>
  </div>
);

const Stages: React.FC<{ c: Cues; from: number; until: number }> = ({ c, from, until }) => {
  const frame = useCurrentFrame();
  const at = STAGES.map((s) => c[s.cue]);
  const now = at.reduce((k, t, i) => (frame >= t ? i : k), -1);
  return (
    <div style={{ position: "absolute", left: SIDE.x, top: SIDE.y, width: SIDE.w, height: SIDE.h, display: "flex", flexDirection: "column", justifyContent: "space-between",
      opacity: Math.min(ramp(frame, from, 12), 1 - ramp(frame, until - 8, 8)) }}>
      {STAGES.map((s, i) => {
        const lit = ramp(frame, at[i], 8), k = pop(frame, at[i]);
        const current = i === now ? 1 - ramp(frame, at[i + 1] ?? 1e9, 10) : 0;
        return (
          <div key={s.name} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
            {i > 0 && <div style={{ opacity: 0.35 + 0.65 * lit, marginBottom: 2 }}><Arrow dir="down" size={30} color={C.ink2} width={3} /></div>}
            <div className="glass" style={{ width: SIDE.w, height: 104, borderRadius: 104, display: "flex", alignItems: "center", gap: 22, padding: "0 34px",
              opacity: 0.38 + 0.62 * lit, transform: `scale(${(0.94 + 0.06 * k).toFixed(4)})`,
              boxShadow: current > 0.01 ? `inset 0 0 0 ${(2.5 * current).toFixed(2)}px ${s.color}, 0 0 ${(36 * current).toFixed(1)}px rgba(169, 200, 255, ${(0.35 * current).toFixed(3)})` : undefined }}>
              <span style={{ width: 24, height: 24, borderRadius: 24, flexShrink: 0, background: s.color, boxShadow: "0 0 0 5px rgba(255,255,255,0.14)", opacity: 0.4 + 0.6 * lit }} />
              <span className="display" style={{ fontSize: 60, letterSpacing: "0.03em", transform: "translateY(2px)" }}>{s.name}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
};

const MOTTO_COLOR = [C.watch, C.low, C.violet]; // the stage each line belongs to: Predict, Guard, Act

const Motto: React.FC<{ at: number[] }> = ({ at }) => {
  const frame = useCurrentFrame();
  return (
    <div className="glass" style={{ position: "absolute", left: 60, top: 96, width: 1800, height: 606, borderRadius: 44, padding: "0 70px", display: "flex", flexDirection: "column", justifyContent: "center", gap: 14,
      opacity: ramp(frame, at[0] - 6, 8) }}>
      {MOTTO.map((line, i) => {
        const [subject, ...rest] = line.split(" ");
        const k = pop(frame, at[i]);
        return (
          <p key={line} className="display" style={{ margin: 0, fontSize: 172, whiteSpace: "nowrap", transformOrigin: "0 60%",
            opacity: ramp(frame, at[i], 8), transform: `translateY(${((1 - k) * 34).toFixed(2)}px) scale(${(0.94 + 0.06 * k).toFixed(4)})` }}>
            <span style={{ color: MOTTO_COLOR[i] }}>{subject}</span> {rest.join(" ")}
          </p>
        );
      })}
    </div>
  );
};

export const Solution: React.FC = () => {
  const frame = useCurrentFrame();
  const part = partT("solution"), seg = segT(part, "05")!, c = cuesOf(seg);
  // The speaker fills the frame for the first FULL frames: the page is already there as the speaker shrinks into the corner.
  const from = seg.from + FULL - 8;
  const clip = LANDING.scroll;
  return (
    <Shell part={part}>
      <div className="glass" style={{ position: "absolute", left: SCREEN.x, top: SCREEN.y, width: SCREEN.w, height: SCREEN.h, padding: SCREEN.pad, borderRadius: 26, opacity: ramp(frame, from, 12) }}>
        <div style={{ position: "relative", width: "100%", height: "100%", borderRadius: 17, overflow: "hidden", background: "#070b24" }}>
          {clip ? <Pieces clip={clip} pieces={piecesOf(clip, seg, c, part.frames)} /> : <ToRecord />}
        </div>
      </div>
      <Stages c={c} from={from} until={c.models} />
      {frame >= c.models - 8 && <Motto at={[c.models, c.rules, c.approve]} />}
    </Shell>
  );
};
