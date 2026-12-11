// 5c. OpenTSLM (Yanik), at dusk. Plan: docs/course/video-plan.md, "5c". A research track, not in the product: the
// corner label says so for the whole part. Left, the rig: an illness curve enters the model and an answer comes out;
// the two ablations are played on it (the statistics text is swapped and the answer stays; the curve is shuffled and
// the answer breaks). Right, the staircase: macro-F1 at each step, the metric written on every step. Then the
// conclusion and the closing card.
// The numbers are from experiments/tslm/run4.md, run6.md and ww_opentslm.md, as corrected in the build brief.
import type { ReactNode } from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { C, clamp01, glide, mix, pop, ramp } from "../theme";
import { cuesOf, partT, segT } from "../timing";
import { Arrow, Check, Cross, Rise } from "../ui/bits";
import { Shell } from "../ui/Presenter";

type Cues = Record<string, number>;

/** The wastewater row ("a harder question"): shown, not spoken. Second on the cut list: set to false to remove it. */
const WASTEWATER = true;

const rgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const rgba = (hex: string, a: number) => { const [r, g, b] = rgb(hex); return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`; };
const blend = (a: string, b: string, k: number) => { const x = rgb(a), y = rgb(b); return `rgb(${x.map((v, i) => Math.round(mix(v, y[i], k))).join(", ")})`; };
const MONO = '"IBM Plex Mono", ui-monospace, monospace';

// ---------- the rig: curve in, answer out ----------
/** Sixteen weeks of an illness wave on its way up. A drawing of the input, not data: no figure is read off it. */
const WEEKS = [8, 9, 11, 10, 13, 15, 14, 18, 22, 25, 31, 36, 44, 51, 63, 74];
/** Where each week stands once the weeks are shuffled in time. */
const SHUFFLED = [9, 2, 14, 5, 0, 12, 7, 15, 3, 10, 1, 13, 6, 11, 4, 8];
const WORDS = ["rising", "falling", "flat", "rising", "flat", "falling"];
const RIG = { x: 60, y: 114, w: 600, h: 592, pad: 24 };

const Rig: React.FC<{ c: Cues }> = ({ c }) => {
  const frame = useCurrentFrame();
  const IN = RIG.w - 2 * RIG.pad, step = (IN - 28) / WEEKS.length, bw = 22, maxH = 116;
  // The two ablations, one after the other: the statistics swap places, then the weeks are shuffled. Both are undone for the conclusion.
  const mended = c.curve + 14;
  const swap = clamp01(glide(frame, c.swapped) - glide(frame, Math.min(c.shuffled - 8, c.curve - 2)));
  const shuffle = clamp01(glide(frame, c.shuffled) - glide(frame, c.curve - 2));
  const reads = ramp(frame, c.curve + 8, 10);

  // What the model answers, and how sure the picture is of it.
  let word = "rising", tone: "plain" | "guess" | "ok" | "bad" = "plain", note = "";
  if (frame >= c.guessing && frame < c.tuned) { word = WORDS[Math.floor((frame - c.guessing) / 5) % WORDS.length]; tone = "guess"; note = "close to guessing"; }
  else if (frame >= c.apart && frame < mended) { const n = frame - c.apart; word = n < 14 ? WORDS[Math.floor(n / 3) % WORDS.length] : "falling"; tone = "bad"; note = "the answer breaks"; }
  else if (frame >= c.matched) { tone = "ok"; note = frame >= c.unchanged && frame < c.shuffled ? "same answer" : ""; }
  const toneColor = { plain: C.ink, guess: C.watch, ok: C.low, bad: C.critical }[tone];

  const enter = interpolate(frame, [c.reads, c.reads + 18], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const slots = [300, 452];
  const stat = (i: number, color: string) => {
    const k = i === 0 ? swap : 1 - swap;
    return <span style={{ position: "absolute", left: mix(slots[0], slots[1], k), top: 11 + (i === 0 ? -1 : 1) * Math.sin(Math.PI * swap) * 15, width: 62, height: 24, borderRadius: 6, background: color }} />;
  };
  const tag = frame >= c.tuned ? "fine-tuned" : "off the shelf";

  return (
    <div className="glass" style={{ position: "absolute", inset: 0 }}>
      <div style={{ position: "absolute", left: RIG.pad, top: RIG.pad, width: IN, height: RIG.h - 2 * RIG.pad }}>
        <p className="cap" style={{ margin: 0, fontSize: 22, display: "flex", justifyContent: "space-between", opacity: ramp(frame, c.tried, 10) }}>
          <span>16 weeks of illness cases</span>
          <span style={{ color: C.critical, opacity: shuffle }}>shuffled</span>
        </p>
        {/* the curve */}
        <div className="inset" style={{ position: "absolute", left: 0, top: 38, width: IN, height: 158, opacity: ramp(frame, c.tried, 10),
          boxShadow: `inset 0 0 0 ${1 + 2 * reads}px ${reads > 0 ? rgba(C.ice, 0.4 + 0.6 * reads) : C.line}, 0 0 ${(30 * reads).toFixed(1)}px ${rgba(C.ice, 0.5 * reads)}` }}>
          {WEEKS.map((v, i) => (
            <span key={i} style={{ position: "absolute", left: 14 + mix(i, SHUFFLED[i], shuffle) * step + (step - bw) / 2, bottom: 14, width: bw, borderRadius: "6px 6px 2px 2px",
              height: (v / 74) * maxH * ramp(frame, c.tried + 2 + i * 2, 12), background: blend(C.ice, C.critical, shuffle) }} />
          ))}
        </div>
        {/* the statistics that are also written in the prompt */}
        {frame >= c.reads + 30 && (
          <div style={{ position: "absolute", left: 0, top: 208, width: IN, height: 46, borderRadius: 12, fontFamily: MONO, fontSize: 22, lineHeight: "46px", opacity: ramp(frame, c.reads + 30, 12),
            background: rgba(C.watch, 0.05 + 0.1 * swap), boxShadow: `inset 0 0 0 ${1.5 + swap}px ${swap > 0 ? rgba(C.watch, 0.4 + 0.6 * swap) : C.line2}` }}>
            <span style={{ position: "absolute", left: 14, color: C.ink2 }}>in the prompt:</span>
            <span style={{ position: "absolute", left: 216 }}>mean</span>
            <span style={{ position: "absolute", left: 384 }}>std</span>
            {stat(0, C.ice)}{stat(1, C.rose)}
          </div>
        )}
        <div style={{ position: "absolute", left: IN / 2 - 15, top: 258, opacity: ramp(frame, c.tried + 12, 10) }}><Arrow dir="down" size={30} color={C.ink2} /></div>
        {/* the curve goes in */}
        {enter > 0 && enter < 1 && (
          <div style={{ position: "absolute", left: IN / 2 - 34, top: mix(180, 300, enter), width: 68, height: 34, borderRadius: 9, display: "flex", alignItems: "flex-end", justifyContent: "center", gap: 4, padding: 5,
            background: rgba(C.ice, 0.2), boxShadow: `inset 0 0 0 2px ${C.ice}, 0 0 20px ${rgba(C.ice, 0.6)}`, opacity: Math.sin(Math.PI * enter) }}>
            {[8, 12, 16, 22].map((h) => <span key={h} style={{ width: 8, height: h, borderRadius: 2, background: C.ice }} />)}
          </div>
        )}
        {/* the model */}
        {frame >= c.tried + 14 && (
          <div style={{ position: "absolute", left: IN / 2 - 190, top: 294, width: 380, height: 88, borderRadius: 22, display: "flex", alignItems: "center", justifyContent: "center", gap: 16,
            background: `linear-gradient(${rgba(C.violet, 0.2)}, ${rgba(C.violet, 0.2)}), #0c1340`,
            boxShadow: `inset 0 0 0 3px ${C.violet}, 0 0 ${(28 * Math.sin(Math.PI * enter)).toFixed(1)}px ${rgba(C.violet, 0.7)}`,
            opacity: ramp(frame, c.tried + 14, 8), transform: `scale(${(0.9 + 0.1 * pop(frame, c.tried + 14)).toFixed(4)})` }}>
            <svg width={50} height={36} viewBox="0 0 150 110" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M8 92c22 0 26-70 50-70s24 54 44 54 20-30 40-30" stroke={C.violet} strokeWidth="13" /></svg>
            <span className="display" style={{ fontSize: 46, textTransform: "none", letterSpacing: "0.01em" }}>OpenTSLM</span>
            {frame >= c.box && (
              <span className="cap" style={{ position: "absolute", left: 226, top: -20, fontSize: 22, letterSpacing: "0.05em", padding: "3px 12px", borderRadius: 9, whiteSpace: "nowrap", color: C.paperInk, background: C.paper,
                opacity: ramp(frame, c.box, 8), transform: `scale(${(0.85 + 0.15 * pop(frame, frame >= c.tuned ? c.tuned : c.box)).toFixed(4)})` }}>{tag}</span>
            )}
          </div>
        )}
        <div style={{ position: "absolute", left: IN / 2 - 15, top: 386, opacity: ramp(frame, c.reads + 14, 10) }}><Arrow dir="down" size={30} color={C.ink2} /></div>
        {/* the answer */}
        {frame >= c.reads + 22 && (
          <div style={{ position: "absolute", left: 0, top: 422, width: IN, opacity: ramp(frame, c.reads + 22, 10) }}>
            <p className="cap" style={{ margin: 0, fontSize: 22, textAlign: "center" }}>Rising, flat or falling?</p>
            <div style={{ marginTop: 10, height: 78, borderRadius: 18, display: "flex", alignItems: "center", justifyContent: "center", gap: 16,
              background: rgba(toneColor, tone === "plain" ? 0.08 : 0.14), boxShadow: `inset 0 0 0 ${tone === "plain" ? 1.5 : 3}px ${tone === "plain" ? C.line2 : toneColor}` }}>
              {tone === "ok" && <Check size={40} />}
              {tone === "bad" && <Cross size={40} />}
              <span className="display" style={{ fontSize: 54, color: toneColor }}>{word}{tone === "guess" ? "?" : ""}</span>
              {note && <span style={{ fontSize: 24, fontWeight: 600, color: C.ink, whiteSpace: "nowrap", marginLeft: 6 }}>{note}</span>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// ---------- the staircase ----------
const Range: React.FC<{ lo: string; hi: string; size?: number; color?: string }> = ({ lo, hi, size = 36, color }) => (
  <span className="figure" style={{ fontSize: size, whiteSpace: "nowrap", color }}>{lo}<span style={{ fontSize: size * 0.62, margin: "0 7px", opacity: 0.8 }}>to</span>{hi}</span>
);
const CHART = { x: 680, y: 114, w: 1180, h: 592, pad: 22 };

const Staircase: React.FC<{ c: Cues }> = ({ c }) => {
  const frame = useCurrentFrame();
  // The shuffle is on the cut list: without its line there are three steps.
  const hasShuffle = c.shuffled < 1e8;
  const n = hasShuffle ? 4 : 3;
  const IW = CHART.w - 2 * CHART.pad, PX = 58, PW = IW - PX, PT = 107, PH = 180, FLOOR = PT + PH, colW = PW / n;
  const y = (v: number) => PT + (1 - v) * PH;
  const left = (j: number) => PX + colW * j + 14, bw = colW - 28;
  const show = (at: number, dur = 10) => ramp(frame, at, dur);

  /** A step of the stair: a block up to `top`, rising from the floor on frame `at`. */
  const block = (j: number, top: number, at: number, color: string, dashed = false) => frame < at ? null : (
    <div style={{ position: "absolute", left: left(j), width: bw, top: y(top), height: FLOOR - y(top), borderRadius: "12px 12px 0 0", background: rgba(color, 0.1),
      borderTop: `3px ${dashed ? "dashed" : "solid"} ${color}`, borderLeft: `1.5px solid ${rgba(color, 0.35)}`, borderRight: `1.5px solid ${rgba(color, 0.35)}`,
      opacity: show(at), transformOrigin: "50% 100%", transform: `scaleY(${ramp(frame, at, 16).toFixed(4)})` }} />
  );
  /** The measured range, solid, in the top of its block. */
  const band = (x: number, w: number, lo: number, hi: number, at: number, color: string) => frame < at ? null : (
    <div style={{ position: "absolute", left: x, width: w, top: y(hi), height: y(lo) - y(hi), borderRadius: 8, background: color, opacity: show(at, 8), transformOrigin: "50% 100%", transform: `scaleY(${pop(frame, at).toFixed(4)})` }} />
  );
  const label = (j: number, bottom: number, at: number, children: ReactNode) => frame < at ? null : (
    <div style={{ position: "absolute", left: left(j) - 30, width: bw + 60, bottom: 548 - bottom, display: "flex", flexDirection: "column", alignItems: "center", opacity: show(at), transform: `translateY(${((1 - show(at, 14)) * 10).toFixed(2)}px)` }}>{children}</div>
  );
  const fall = glide(frame, c.apart);

  const steps = [
    { cap: "Step 1", name: "Off the shelf", at: c.box },
    { cap: "Step 2", name: "Fine-tuned", at: c.tuned },
    { cap: "Ablation", name: "Statistics swapped", at: c.looking + 8 },
    { cap: "Ablation", name: "Weeks shuffled", at: c.looking + 16 },
  ].slice(0, n);

  // Under the stair: what was done at the step being spoken about, and what came out.
  const phases: { from: number; did: string; outAt: number; out: ReactNode }[] = [
    { from: c.box, did: "The released 1B model on our curves: “rising, flat or falling?”", outAt: c.guessing, out: <>Macro-F1 <b>0.29 to 0.56</b></> },
    { from: c.tuned, did: "Trained on Swiss seasons to 2021/22, validated on 2022/23 (4,500 cases, about 5 minutes on one GPU), tested on later Swiss seasons and on Finland.", outAt: c.matched,
      out: <>Macro-F1 <b>0.77 to 0.96</b>. Logistic regression and gradient boosting on the same inputs: <b>0.80 to 0.96</b>. Every interval of the difference includes zero.</> },
    { from: c.looking, did: "So what is it looking at?", outAt: c.looking + 14, out: hasShuffle ? "Two ablations." : "An ablation." },
    { from: c.swapped, did: "Swapped the mean and the standard deviation written in its prompt.", outAt: c.unchanged, out: <><b>1 of 410</b> answers changed.</> },
    { from: c.shuffled, did: "Shuffled the 16 weeks in time.", outAt: c.apart, out: <>Macro-F1 falls to <b>0.20 to 0.34</b>.</> },
  ];
  const now = phases.filter((p) => frame >= p.from).pop();
  const active = !now ? -1 : now.from === c.box ? 0 : now.from === c.tuned ? 1 : now.from === c.swapped ? 2 : now.from === c.shuffled ? 3 : -1;
  const wwAt = hasShuffle ? c.apart + 22 : c.unchanged + 40;

  return (
    <div className="glass" style={{ position: "absolute", left: CHART.x, top: CHART.y, width: CHART.w, height: CHART.h, opacity: show(c.box - 6, 12), transform: `translateY(${((1 - show(c.box - 6, 16)) * 18).toFixed(2)}px)` }}>
      <div style={{ position: "absolute", left: CHART.pad, top: CHART.pad, width: IW, height: 548 }}>
        <p className="cap" style={{ margin: 0, fontSize: 22 }}>Macro-F1, step by step</p>
        {/* the scale */}
        {[0, 0.5, 1].map((v) => (
          <div key={v}>
            <span style={{ position: "absolute", left: 0, width: PX - 12, top: y(v) - 15, textAlign: "right", fontFamily: MONO, fontSize: 22, lineHeight: "30px", color: C.ink2 }}>{v === 0 ? "0" : v === 1 ? "1.0" : "0.5"}</span>
            <span style={{ position: "absolute", left: PX, width: PW, top: y(v) - 1, height: 2, background: v === 0 ? C.line2 : C.line }} />
          </div>
        ))}

        {/* 1. off the shelf */}
        {block(0, 0.56, c.box + 4, C.ink3)}
        {band(left(0) + 26, bw - 52, 0.29, 0.56, c.guessing, C.ink3)}
        {label(0, y(0.56) - 8, c.guessing, <Range lo="0.29" hi="0.56" />)}

        {/* 2. fine-tuned, beside the small baselines */}
        {block(1, 0.96, c.tuned + 4, C.violet)}
        {band(left(1) + 26, (bw - 64) / 2, 0.77, 0.96, c.tuned + 16, C.violet)}
        {band(left(1) + 38 + (bw - 64) / 2, (bw - 64) / 2, 0.8, 0.96, c.matched, C.ice)}
        {label(1, y(0.96) - 40, c.tuned + 16, <span style={{ display: "flex", alignItems: "baseline", gap: 9, whiteSpace: "nowrap" }}>
          <i style={{ width: 14, height: 14, borderRadius: 4, background: C.violet, alignSelf: "center" }} /><span style={{ fontSize: 22 }}>OpenTSLM</span><Range lo="0.77" hi="0.96" size={32} />
        </span>)}
        {label(1, y(0.96) - 6, c.matched, <span style={{ display: "flex", alignItems: "baseline", gap: 9, whiteSpace: "nowrap" }}>
          <i style={{ width: 14, height: 14, borderRadius: 4, background: C.ice, alignSelf: "center" }} /><span style={{ fontSize: 22 }}>baselines</span><Range lo="0.80" hi="0.96" size={32} />
        </span>)}

        {/* 3. the statistics swapped: it stays where it was */}
        {block(2, 0.96, c.swapped + 4, C.violet, true)}
        {label(2, y(0.96) - 6, c.unchanged, <>
          <span className="figure" style={{ fontSize: 36, whiteSpace: "nowrap" }}>1<span style={{ fontSize: 22, margin: "0 7px", opacity: 0.8 }}>of</span>410</span>
          <span style={{ fontSize: 22, whiteSpace: "nowrap" }}>answers changed</span>
        </>)}

        {/* 4. the weeks shuffled: it falls */}
        {hasShuffle && block(3, mix(0.96, 0.34, fall), c.shuffled + 4, fall > 0.5 ? C.critical : C.violet, fall < 0.5)}
        {hasShuffle && band(left(3) + 26, bw - 52, 0.2, 0.34, c.apart + 12, C.critical)}
        {hasShuffle && label(3, y(0.34) - 6, c.apart + 12, <span style={{ padding: "5px 10px 1px", borderRadius: 8, background: "rgba(13, 19, 62, 0.92)" }}><Range lo="0.20" hi="0.34" color={C.critical} /></span>)}

        {/* the steps by name */}
        {steps.map((s, j) => (
          <div key={s.name} style={{ position: "absolute", left: left(j) - 14, width: colW, top: FLOOR + 8, textAlign: "center", opacity: show(s.at) * (active === -1 || active === j ? 1 : 0.6) }}>
            <p className="cap" style={{ margin: 0, fontSize: 22, color: C.ink3 }}>{s.cap}</p>
            <p style={{ margin: 0, fontSize: 25, fontWeight: 700, lineHeight: 1.15, whiteSpace: "nowrap" }}>{s.name}</p>
          </div>
        ))}

        {/* what was done, and what came out */}
        {now && (
          <div className="inset" style={{ position: "absolute", left: 0, top: 356, width: IW, height: 130, padding: "0 20px", display: "flex", alignItems: "center", gap: 20, opacity: show(now.from, 8) }}>
            <p style={{ margin: 0, width: 520, flexShrink: 0, fontSize: 22, lineHeight: 1.25, color: C.ink2 }}>{now.did}</p>
            <Arrow size={30} color={C.ink3} />
            <p style={{ margin: 0, flex: 1, fontSize: 22, lineHeight: 1.25, opacity: show(now.outAt, 10) }}>{now.out}</p>
          </div>
        )}

        {/* a harder question: shown, not spoken */}
        {WASTEWATER && frame >= wwAt && (
          <p style={{ position: "absolute", left: 0, top: 492, width: IW, margin: 0, fontSize: 22, lineHeight: "28px", color: C.ink2, opacity: show(wwAt, 12) }}>
            <b style={{ color: C.ink, fontWeight: 600 }}>A harder question:</b> case direction two weeks ahead, from cases plus 128 daily wastewater points.<br />
            Accuracy: fine-tune <b style={{ color: C.ink }}>55%</b>, logistic regression <b style={{ color: C.ink }}>54%</b>, majority class <b style={{ color: C.ink }}>33%</b>.
          </p>
        )}
      </div>
    </div>
  );
};

// ---------- the part ----------
export const Tslm: React.FC = () => {
  const frame = useCurrentFrame();
  const part = partT("tslm"), c = cuesOf(segT(part, "18"));
  // The rig opens in the middle of the frame and steps aside when the staircase starts.
  const aside = glide(frame, c.box - 12);
  const closing = c.data + 6;
  const lines: { at: number; w: number; text: ReactNode }[] = [
    { at: c.curve, w: 250, text: "It reads the curve." },
    { at: c.labels, w: 360, text: "Our labels come from a simple rule on that curve." },
    { at: c.small, w: 330, text: "A small model learns that just as well." },
    { at: c.out, w: 398, text: <>It stays out<span style={{ opacity: ramp(frame, c.data, 8) }}>, until there is daily pharmacy data.</span></> },
  ];
  return (
    <Shell part={part} fadeOut={false}>
      {/* The closing card comes on the last words, so the scene holds to the end of the part and leaves in a few frames. */}
      <div style={{ position: "absolute", inset: 0, opacity: 1 - ramp(frame, part.frames - 5, 4) }}>
      <div style={{ position: "absolute", left: 60, top: 34, height: 66, display: "flex", alignItems: "baseline", gap: 22, whiteSpace: "nowrap" }}>
        <h1 className="display on-sky" style={{ margin: 0, fontSize: 62, textTransform: "none", opacity: ramp(frame, c.tried - 4, 10) }}>OpenTSLM</h1>
        <span className="on-sky" style={{ fontSize: 28, opacity: ramp(frame, c.reads - 14, 12) }}>a language model that reads time series directly</span>
      </div>
      {/* Up for the whole part. */}
      <p className="cap" style={{ position: "absolute", right: 60, top: 40, margin: 0, fontSize: 22, padding: "8px 18px", borderRadius: 12, whiteSpace: "nowrap", color: C.watch,
        border: `2.5px dashed ${C.watch}`, background: "rgba(9, 14, 50, 0.82)" }}>Research track. Not in the product.</p>

      <div style={{ position: "absolute", left: RIG.x, top: RIG.y, width: RIG.w, height: RIG.h, transformOrigin: "50% 0",
        transform: `translateX(${((1 - aside) * 600).toFixed(2)}px) scale(${mix(1.2, 1, aside).toFixed(4)})` }}>
        <Rig c={c} />
      </div>
      {frame >= c.box - 6 && <Staircase c={c} />}

      {/* The conclusion, line by line, and the closing card. */}
      <div style={{ position: "absolute", left: 60, top: 722, width: 1380, height: 112, display: "flex", gap: 14 }}>
        {lines.map((l) => (
          <Rise key={l.at} at={l.at - 2} spring className="glass" style={{ width: l.w, flexShrink: 0, height: "100%", borderRadius: 18, padding: "0 20px", display: "flex", alignItems: "center", fontSize: 27, fontWeight: 600, lineHeight: 1.22 }}>
            <span>{l.text}</span>
          </Rise>
        ))}
      </div>
      {frame >= closing && (
        <div className="display" style={{ position: "absolute", left: 60, top: 850, height: 64, padding: "0 26px", borderRadius: 16, display: "flex", alignItems: "center", fontSize: 44, whiteSpace: "nowrap",
          color: C.paperInk, background: C.paper, boxShadow: "0 14px 34px rgba(0,0,0,0.35)", opacity: ramp(frame, closing, 6), transformOrigin: "0 50%", transform: `scale(${(0.9 + 0.1 * pop(frame, closing)).toFixed(4)})` }}>
          Smallest intervention that works. Eval set first.
        </div>
      )}
      </div>
    </Shell>
  );
};
