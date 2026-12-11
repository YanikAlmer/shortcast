// 6. The ending, back at night. The quiz card of the opening returns with its answer (row 19, Yanik). Then film
// credits roll over the polar night for the things we built and cut (rows 20 to 23, one voice each; the cut list
// may leave any of them out, so the roll is made of the rows that exist). The last row is the landing page's own
// footer, recorded (plan, 11 Dec): its block of ice with someone ice fishing on it and its logo, and the motto in three
// beats. Until the recording is made, the drawn block of ice stands in.
import { useCurrentFrame } from "remotion";
import { MOTTO, TEAM } from "../script";
import { C, FPS, clamp01, glide, mix, pop, ramp } from "../theme";
import { LANDING, cuesOf, partT, segT, spanOf, type LandingClip, type SegT } from "../timing";
import { Count, Rise } from "../ui/bits";
import { ICE_INK, ICE_INK_2, IceBlock } from "../ui/Ice";
import { Pieces } from "../ui/Landing";
import { LogoMark } from "../ui/Pilvi";
import { Shell } from "../ui/Presenter";
import { QUIZ, QuizCard } from "../ui/ProblemQuiz";

const TOP = 92, LEFT = 100;
const SIDE = { x: 1130, w: 730 };

/** The credits: the row that speaks each one, its name, and its two lines with the cue each appears on. */
const CREDITS: { row: string; name: string; lines: [cue: string, text: string][] }[] = [
  { row: "20", name: "The Scout agent", lines: [["found", "Found 22 shortages."], ["also", "Also 26 that did not exist."]] },
  { row: "21", name: "Chronos-2", lines: [["params", "120 million parameters."], ["lost", "Lost to a ridge regression written in plain Python."]] },
  { row: "22", name: "The Resolver agent", lines: [["won", "Won by one case."], ["fired", "Fired anyway."]] },
  { row: "23", name: "OpenTSLM", lines: [["draw", "A draw."], ["rematch", "Rematch booked."]] },
];
/** The roll: how far apart two credits are, and the height at which the one being read stands. */
const ROLL = { gap: 350, read: 560, top: 262, bottom: 916 };

const Credits: React.FC<{ rows: { seg: SegT; name: string; lines: [string, string][] }[] }> = ({ rows }) => {
  const frame = useCurrentFrame();
  const from = rows[0].seg.from, last = rows[rows.length - 1].seg, to = last.from + last.frames;
  const o = Math.min(ramp(frame, from, 12), 1 - ramp(frame, to - 2, 12));
  // The roll never stops: each credit starts half a gap under the reading height when its row begins and is half a gap
  // over it when the row ends.
  const now = rows.findIndex((r) => frame < r.seg.from + r.seg.frames);
  const k = now < 0 ? rows.length - 1 : now;
  const seg = rows[k].seg;
  const scroll = (k - 0.5 + (frame - seg.from) / seg.frames) * ROLL.gap;
  return (
    <div style={{ position: "absolute", inset: 0, opacity: o }}>
      {/* A soft shade, so the words hold against the snow. */}
      <div style={{ position: "absolute", left: 260, right: 260, top: 0, bottom: 0, background: "radial-gradient(ellipse 50% 52% at 50% 55%, rgba(3, 6, 20, 0.82), rgba(3, 6, 20, 0.66) 55%, rgba(3, 6, 20, 0))" }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 58, textAlign: "center" }}>
        <p className="cap on-sky" style={{ margin: 0, fontSize: 26, letterSpacing: "0.3em", color: C.ice }}>In memory of</p>
        <h2 className="display on-sky" style={{ margin: "14px 0 0", fontSize: 62, lineHeight: 1 }}>the things we built<br />that lost to something simpler</h2>
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: ROLL.top, height: ROLL.bottom - ROLL.top, overflow: "hidden",
        WebkitMaskImage: "linear-gradient(180deg, transparent 0, #000 16%, #000 84%, transparent 100%)", maskImage: "linear-gradient(180deg, transparent 0, #000 16%, #000 84%, transparent 100%)" }}>
        {rows.map((r, i) => {
          const y = ROLL.read - ROLL.top + i * ROLL.gap - scroll;
          if (y < -260 || y > ROLL.bottom - ROLL.top + 200) return null;
          const c = cuesOf(r.seg);
          // The credit being read is bright; the one before and the one after stand back.
          const bright = Math.min(ramp(frame, r.seg.from - 4, 12), 1 - ramp(frame, r.seg.from + r.seg.frames - 4, 12));
          return (
            <div key={r.seg.id} style={{ position: "absolute", left: 0, right: 0, top: y - 110, textAlign: "center", opacity: 0.4 + 0.6 * bright }}>
              <p className="display on-sky" style={{ margin: 0, fontSize: 96, whiteSpace: "nowrap" }}>{r.name}</p>
              {r.lines.map(([cue, text]) => (
                <p key={cue} className="on-sky" style={{ margin: "12px 0 0", fontSize: 40, fontWeight: 500, lineHeight: 1.2, whiteSpace: "nowrap", opacity: ramp(frame, c[cue], 8) }}>{text}</p>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
};

const BLOCK = { left: 80, top: 336, width: 1330, height: 584 };

// ---------- row 24, recorded: the landing's footer ----------
// The frame is pushed in a little about a point low on the left, so the page's menu bar and the line above it fall
// outside while the fisher, the page's logo and its headline stay in.
const FOOT = { zoom: 1.12, ox: 700, oy: 1080 };
/** The fisher's loop (web/components/ice-fisher.tsx): 16 s, at 6.6 s when the footer comes into view; the fish is out of the water at 12.3 s. */
const FISHER = { loop: 16, still: 6.6, out: 12.3 };
/** On the bare ice right of the page's headline, top in line with the page's logo, clear of the speaker card. */
const MOTTO_AT = { left: 1000, top: 361, size: 88 };

/** Where in the file the shot starts, so its last frame has the fish out of the water: the latest catch the shot fits before. */
function footerFrom(clip: LandingClip, shot: number) {
  let k = FISHER.out - FISHER.still + (clip.marks.visible ?? 0);
  while (k + FISHER.loop <= clip.seconds - 0.2) k += FISHER.loop;
  return Math.max(0, k - shot);
}

const Footer: React.FC<{ clip: LandingClip; from: number; end: number; children?: React.ReactNode }> = ({ clip, from, end, children }) => {
  const frame = useCurrentFrame();
  const clipFrom = footerFrom(clip, (end - from) / FPS);
  return (
    <div style={{ position: "absolute", inset: 0, opacity: ramp(frame, from, 14) }}>
      <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
        <div style={{ position: "absolute", inset: 0, transformOrigin: `${FOOT.ox}px ${FOOT.oy}px`, transform: `scale(${FOOT.zoom})` }}>
          <Pieces clip={clip} pieces={[{ at: from, frames: end - from, clipFrom, rate: 1 }]} />
        </div>
      </div>
      {children}
    </div>
  );
};

export const Ending: React.FC = () => {
  const frame = useCurrentFrame();
  const part = partT("ending");
  const back = segT(part, "19"), lastRow = segT(part, "24");
  const b = cuesOf(back), l = cuesOf(lastRow);
  const s19 = spanOf(back), s24 = spanOf(lastRow);
  const credits = CREDITS.flatMap((cr) => {
    const seg = segT(part, cr.row);
    return seg ? [{ seg, name: cr.name, lines: cr.lines }] : [];
  });
  const creditsFrom = credits.length ? credits[0].seg.from : 1e9;
  const creditsTo = credits.length ? credits[credits.length - 1].seg.from + credits[credits.length - 1].seg.frames : 1e9;

  // Row 19: the card comes back; the stamp lands once it is there; "Don't" presses itself after the last word.
  const quizOut = 1 - ramp(frame, s19.to - 9, 8);
  const stampAt = b.back + 34, pressAt = Math.min(b.examples + 34, s19.to - 24);

  // Row 24: the footer fades in (or the drawn block of ice rises), and the motto comes in three beats under the spoken line.
  const rise = glide(frame, s24.from);
  const beat = Math.min(30, Math.max(12, (s24.speechEnd - l.weather) / 3));
  // The drawn fisher's loop is 16 s long; it is set so the last frame has the fish out of the water.
  const t = 12.3 - (s24.to - frame) / FPS;

  return (
    <Shell part={part} fadeOut={false} hide={[[creditsFrom, creditsTo], [s24.speechEnd, part.frames + 60]]}>
      {frame < s19.to && (
        <div style={{ position: "absolute", inset: 0, opacity: quizOut }}>
          <div style={{ position: "absolute", left: mix(-QUIZ.w - 80, LEFT, glide(frame, s19.from)), top: TOP }}>
            <QuizCard dateAt={-100} buttonsAt={-100} stampAt={stampAt} pressAt={pressAt} />
          </div>
          {/* Three seconds against 431 examples. */}
          <div style={{ position: "absolute", left: SIDE.x, top: TOP, width: SIDE.w, height: QUIZ.h, display: "flex", flexDirection: "column", gap: 26 }}>
            <Rise at={b.three - 2} spring style={{ flex: 1 }}>
              <div className="glass" style={{ height: "100%", padding: "30px 40px" }}>
                <p className="cap" style={{ margin: 0, fontSize: 24 }}>You had</p>
                <p className="figure" style={{ margin: "22px 0 0", fontSize: 150, display: "flex", alignItems: "baseline", gap: 18, color: C.watch }}>
                  3<span style={{ fontSize: 70, color: C.ink }}>seconds</span>
                </p>
              </div>
            </Rise>
            <Rise at={b.examples - 2} spring style={{ flex: 1 }}>
              <div className="glass" style={{ height: "100%", padding: "30px 40px" }}>
                <p className="cap" style={{ margin: 0, fontSize: 24 }}>Shortcast had</p>
                <p className="figure" style={{ margin: "22px 0 0", fontSize: 150, display: "flex", alignItems: "baseline", gap: 18, color: C.low }}>
                  <Count at={b.examples} to={431} dur={28} /><span style={{ fontSize: 70, color: C.ink }}>examples</span>
                </p>
              </div>
            </Rise>
          </div>
        </div>
      )}

      {credits.length > 0 && frame >= creditsFrom - 2 && frame < creditsTo + 12 && <Credits rows={credits} />}

      {frame >= s24.from - 2 && LANDING.footer && (
        <Footer clip={LANDING.footer} from={s24.from - 2} end={part.frames}>
          {/* Who made it, small, on the sky where the page's menu bar was. */}
          <div style={{ position: "absolute", left: 84, top: 40, opacity: ramp(frame, s24.from + 12, 12) }}>
            <p className="on-sky" style={{ margin: 0, fontSize: 28, fontWeight: 600, whiteSpace: "nowrap" }}>{TEAM.map((m) => m.full).join(" · ")}</p>
            <p className="cap on-sky" style={{ margin: "6px 0 0", fontSize: 20, color: C.ink }}>ETH Zürich, December 2026</p>
          </div>
          <p className="display" style={{ position: "absolute", left: MOTTO_AT.left, top: MOTTO_AT.top, margin: 0, fontSize: MOTTO_AT.size, lineHeight: 1, color: ICE_INK }}>
            {MOTTO.map((m, i) => {
              const at = l.weather + i * beat;
              return <span key={m} style={{ display: "block", whiteSpace: "nowrap", opacity: clamp01(ramp(frame, at, 8)), transform: `translateY(${((1 - pop(frame, at)) * 16).toFixed(1)}px)` }}>{m}</span>;
            })}
          </p>
        </Footer>
      )}
      {frame >= s24.from - 2 && !LANDING.footer && (
        <IceBlock t={t} style={{ ...BLOCK, transform: `translateY(${((1 - rise) * 780).toFixed(1)}px)` }}
          sill={(
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 30, fontSize: 24, fontWeight: 500, color: ICE_INK_2, whiteSpace: "nowrap" }}>
              <span>{TEAM.map((m) => m.full).join(", ")}</span>
              <span>ETH Zürich, December 2026</span>
            </div>
          )}>
          <div style={{ padding: "44px 56px 0" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 18, opacity: ramp(frame, s24.from + 4, 10) }}>
              <LogoMark size={76} />
              <span className="display" style={{ fontSize: 72, letterSpacing: "0.02em", color: ICE_INK }}>Shortcast</span>
            </div>
            <p className="display" style={{ margin: "30px 0 0", fontSize: 108, color: ICE_INK }}>
              {MOTTO.map((m, i) => {
                const at = l.weather + i * beat;
                return <span key={m} style={{ display: "block", whiteSpace: "nowrap", opacity: clamp01(ramp(frame, at, 8)), transform: `translateY(${((1 - pop(frame, at)) * 16).toFixed(1)}px)` }}>{m}</span>;
              })}
            </p>
          </div>
        </IceBlock>
      )}
    </Shell>
  );
};
