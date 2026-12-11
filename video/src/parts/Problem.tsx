// 1. The problem, as a quiz (Yanik), at night. The viewer plays the pharmacist: one shortage notice, two buttons,
// three seconds. Then the answer (the date moved by ten months), how often that happens, and what it costs.
// Numbers: 431 announced dates checked, 106 moved later, median slip 7.1 months (Fimea shortage notices, the copy of
// 8 May 2026 against the page today); the three bars are ABDA's survey of German pharmacy owners of 2025, the
// 17 hours ABDA's survey of September 2026. The two surveys are captioned apart.
import { useCurrentFrame } from "remotion";
import { C, glide, mix, ramp } from "../theme";
import { cuesOf, partT, segT, spanOf } from "../timing";
import { Bar, Count, Rise, Source } from "../ui/bits";
import { FULL, Shell } from "../ui/Presenter";
import { CountdownRing, QUIZ, QuizCard } from "../ui/ProblemQuiz";

const TOP = 92;
const LEFT = 100;
/** The column right of the quiz card. It ends above the speaker card. */
const SIDE = { x: 1130, w: 730 };

/** One line of the count: a big figure, and what it counts. */
const Tally: React.FC<{ at: number; figure: React.ReactNode; children: React.ReactNode; rule?: boolean }> = ({ at, figure, children, rule = true }) => (
  <Rise at={at} style={{ flex: 1, display: "flex", alignItems: "center", gap: 28, borderTop: rule ? `2px solid ${C.line2}` : undefined }}>
    <span className="figure" style={{ fontSize: 132, minWidth: 236, whiteSpace: "nowrap" }}>{figure}</span>
    <div style={{ minWidth: 0 }}>{children}</div>
  </Rise>
);

/** A clock that fills as the hours run up: once around is twelve hours, so seventeen goes round once and on to five. */
const HoursClock: React.FC<{ at: number; hours: number; size?: number }> = ({ at, hours, size = 290 }) => {
  const frame = useCurrentFrame();
  const h = hours * ramp(frame, at, 26);
  const m = size / 2, r = m - 16;
  const wedge = (from: number, to: number) => {
    const a = (from / 12) * 2 * Math.PI - Math.PI / 2, b = (to / 12) * 2 * Math.PI - Math.PI / 2;
    return `M${m} ${m}L${(m + r * Math.cos(a)).toFixed(2)} ${(m + r * Math.sin(a)).toFixed(2)}A${r} ${r} 0 ${to - from > 6 ? 1 : 0} 1 ${(m + r * Math.cos(b)).toFixed(2)} ${(m + r * Math.sin(b)).toFixed(2)}Z`;
  };
  const hand = (h / 12) * 2 * Math.PI - Math.PI / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flexShrink: 0 }}>
      <circle cx={m} cy={m} r={r} fill="rgba(4, 8, 30, 0.6)" />
      {/* The first twelve hours, then the hours of the second time round. */}
      {h >= 12 ? <circle cx={m} cy={m} r={r} fill={C.ice} fillOpacity={0.34} /> : h > 0.01 && <path d={wedge(0, h)} fill={C.ice} fillOpacity={0.34} />}
      {h > 12.01 && <path d={wedge(0, h - 12)} fill={C.watch} fillOpacity={0.78} />}
      <circle cx={m} cy={m} r={r} fill="none" stroke={C.ink} strokeWidth={5} />
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i / 12) * 2 * Math.PI, long = i % 3 === 0;
        return <line key={i} x1={m + (r - (long ? 24 : 14)) * Math.sin(a)} y1={m - (r - (long ? 24 : 14)) * Math.cos(a)} x2={m + (r - 5) * Math.sin(a)} y2={m - (r - 5) * Math.cos(a)}
          stroke={C.ink} strokeOpacity={long ? 0.95 : 0.6} strokeWidth={long ? 5 : 3} strokeLinecap="round" />;
      })}
      <line x1={m} y1={m} x2={m + (r - 34) * Math.cos(hand)} y2={m + (r - 34) * Math.sin(hand)} stroke={C.ink} strokeWidth={7} strokeLinecap="round" />
      <circle cx={m} cy={m} r={10} fill={C.ink} />
    </svg>
  );
};

const TASKS = [
  { cue: "meanwhile", label: "Calling doctors", share: 72 },
  { cue: "wholesaler", label: "Checking wholesalers", share: 69 },
  { cue: "patient", label: "Talking to patients", share: 67 },
] as const;

export const Problem: React.FC = () => {
  const frame = useCurrentFrame();
  const part = partT("problem");
  const quiz = segT(part, "02"), reveal = segT(part, "03"), hours = segT(part, "04");
  const q = cuesOf(quiz), r = cuesOf(reveal), h = cuesOf(hours);
  const s2 = spanOf(quiz), s3 = spanOf(reveal), s4 = spanOf(hours);

  // Row 02: Yanik fills the frame first; the notice slides in as he shrinks into the corner.
  const cardIn = Math.max(q.notice, s2.from + FULL - 8);
  const slide = glide(frame, cardIn);
  const flipDur = Math.round(Math.min(36, Math.max(20, r.n431 - r.checked - 4)));
  const quizEnd = Math.min(s4.from, part.frames);
  const quizOut = 1 - ramp(frame, quizEnd - 9, 8);
  // The last line leads to the solution. It is not spoken, so it is shown only when the row leaves time to read it.
  // The clock starts a moment before the word, so it stands at seventeen as the word is said.
  const clockAt = h.seventeen - 8;
  const lineAt = h.seventeen + 36;
  const showLine = s4.to - lineAt >= 45;

  return (
    <Shell part={part} hide={[[q.go, s2.to]]} fadeOut={false}>
      {/* Rows 02 and 03: the notice, the countdown, then what became of the date. */}
      {frame >= cardIn - 2 && frame < quizEnd && (
        <div style={{ position: "absolute", inset: 0, opacity: quizOut }}>
          <div style={{ position: "absolute", left: mix(-QUIZ.w - 80, LEFT, slide), top: TOP }}>
            <QuizCard dateAt={Math.max(q.date, cardIn + 10)} buttonsAt={q.trust} flipAt={r.checked} flipDur={flipDur} offAt={s3.from} />
          </div>

          {frame < s3.from + 10 && (
            <div style={{ position: "absolute", left: SIDE.x + (SIDE.w - 400) / 2, top: TOP + (QUIZ.h - 400) / 2, opacity: 1 - ramp(frame, s3.from, 8) }}>
              <CountdownRing at={q.three} go={q.go} to={s2.to} size={400} />
            </div>
          )}

          {/* Row 03: how often an announced date moves, and by how much. */}
          {frame >= r.n431 - 8 && (
            <>
              <Rise at={r.n431 - 6} spring style={{ position: "absolute", left: SIDE.x, top: TOP, width: SIDE.w, height: QUIZ.h }}>
                <div className="glass" style={{ height: "100%", padding: "12px 40px", display: "flex", flexDirection: "column" }}>
                  <Tally at={r.n431 - 4} rule={false} figure={<Count at={r.n431} to={431} dur={26} />}>
                    <p style={{ margin: 0, fontSize: 36, fontWeight: 600, lineHeight: 1.18 }}>announced dates checked</p>
                  </Tally>
                  <Tally at={r.oneInFour - 2} figure={<span style={{ color: C.critical }}><Count at={r.oneInFour} to={106} dur={22} /></span>}>
                    <p style={{ margin: 0, fontSize: 36, fontWeight: 600, lineHeight: 1.18 }}>moved later</p>
                    <p className="chip" style={{ margin: "10px 0 0", fontSize: 28 }}>one in four</p>
                  </Tally>
                  <Tally at={r.median - 2} figure={<><Count at={r.median} to={7.1} decimals={1} dur={20} /><span style={{ fontSize: 50, marginLeft: 12 }}>months</span></>}>
                    <p style={{ margin: 0, fontSize: 36, fontWeight: 600, lineHeight: 1.18 }}>median slip</p>
                  </Tally>
                </div>
              </Rise>
              <Rise at={r.n431 + 4} y={12} style={{ position: "absolute", left: LEFT, top: TOP + QUIZ.h + 20 }}>
                <div className="glass" style={{ padding: "11px 24px", borderRadius: 16 }}>
                  <Source style={{ whiteSpace: "nowrap" }}>Fimea shortage notices: the copy of 8 May 2026 against the page today. 106 of 431 end dates moved later.</Source>
                </div>
              </Rise>
            </>
          )}
        </div>
      )}

      {/* Row 04: where a pharmacy's week goes meanwhile. */}
      {frame >= s4.from - 2 && (
        <div style={{ position: "absolute", inset: 0, opacity: ramp(frame, s4.from, 10) }}>
          <Rise at={h.meanwhile - 3} spring style={{ position: "absolute", left: LEFT, top: TOP, width: 930, height: QUIZ.h }}>
            <div className="glass" style={{ height: "100%", padding: "38px 44px 30px", display: "flex", flexDirection: "column" }}>
              <p className="cap" style={{ margin: 0, fontSize: 24 }}>Germany: share of owners naming the task</p>
              <h2 className="display" style={{ margin: "12px 0 0", fontSize: 76 }}>Where the time goes</h2>
              <div style={{ marginTop: 40, display: "flex", flexDirection: "column", gap: 36 }}>
                {TASKS.map((t, i) => {
                  const at = t.cue === "meanwhile" ? h.meanwhile + 8 : h[t.cue];
                  const on = ramp(frame, at, 12);
                  return (
                    <Rise key={t.label} at={h.meanwhile + i * 3} style={{ display: "flex", alignItems: "center", gap: 26 }}>
                      <span style={{ width: 350, fontSize: 34, fontWeight: 600, whiteSpace: "nowrap", opacity: 0.55 + 0.45 * on }}>{t.label}</span>
                      <div style={{ flex: 1 }}><Bar at={at} share={t.share / 100} height={30} /></div>
                      <span className="figure" style={{ width: 150, fontSize: 88, textAlign: "right", opacity: on }}><Count at={at} to={t.share} />%</span>
                    </Rise>
                  );
                })}
              </div>
              <Source style={{ marginTop: "auto", fontSize: 20 }}>ABDA survey of German pharmacy owners, 2025</Source>
            </div>
          </Rise>

          <Rise at={h.german - 4} spring style={{ position: "absolute", left: 1060, top: TOP, width: 800, height: QUIZ.h }}>
            <div className="glass" style={{ height: "100%", padding: "38px 44px 30px", display: "flex", flexDirection: "column" }}>
              <p className="cap" style={{ margin: 0, fontSize: 24 }}>German pharmacy owners say</p>
              <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 44, paddingBottom: 10 }}>
                <HoursClock at={clockAt} hours={17} size={320} />
                <div style={{ opacity: ramp(frame, clockAt, 8) }}>
                  <p className="figure" style={{ margin: 0, fontSize: 250, display: "flex", alignItems: "baseline", gap: 14 }}>
                    <Count at={clockAt} to={17} dur={26} /><span style={{ fontSize: 120 }}>h</span>
                  </p>
                  <p style={{ margin: "14px 0 0", fontSize: 38, fontWeight: 600, whiteSpace: "nowrap" }}>a week on shortages</p>
                </div>
              </div>
              <Source style={{ marginTop: "auto", fontSize: 20 }}>ABDA survey, September 2026</Source>
            </div>
          </Rise>

          {showLine && (
            <Rise at={lineAt} className="display on-sky" style={{ position: "absolute", left: LEFT + 6, top: TOP + QUIZ.h + 44, width: 1300, fontSize: 64 }}>
              So we built the forecast that's missing from the notice.
            </Rise>
          )}
        </div>
      )}
    </Shell>
  );
};
