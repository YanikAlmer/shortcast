// 4. The demo (Benni), as the snow front comes in. One thread: Ask → Forecast → Plan → Approve → Patient.
// The rail that the feature wall ended on stays along the top, the current step lit. Under it a glass frame holds
// the row's screen recording (or, until it is made, what to record), scaled so the speaker card's corner and the
// subtitle band stay free. The top right corner names the country, and changes once, on "extended to Switzerland".
// The right column, above the speaker card, is the "what just ran" panel: per row the model, how it is called and
// the rule in code, each appearing on a cue of the voice. The plan puts that tag bottom left; the subtitles took
// that band, so it moved here.
//
// A row can be left out (timing.overrides.json `skip`, the plan's cut list names 11-benni-ask): everything below
// reads the rows that are there, so the demo then starts with the next one.
import { OffthreadVideo, Sequence, staticFile, useCurrentFrame } from "remotion";
import { RAIL, type DemoStep } from "../script";
import { C, FPS, pop, ramp } from "../theme";
import { cuesOf, partT, segOf, type PartT, type SegT } from "../timing";
import { Arrow } from "../ui/bits";
import { CARD, FULL, Shell } from "../ui/Presenter";
import { Rail } from "../ui/Rail";

/** The glass frame of the recording. Inside its rim it is 1380 × 776: 16:9. */
const SCREEN = { x: 60, y: 108, w: 1400, h: 796, pad: 10 };
/** The country tag: the top right corner, beside the rail. */
const TAG = { x: CARD.x, y: 24, w: CARD.w, h: 64 };
/** The right column above the speaker card. */
const SIDE = { x: CARD.x, y: 108, w: CARD.w, h: 610 };

type Row = {
  seg: SegT; d: DemoStep; from: number; to: number;
  /** A cue of this row as a frame of the part. If the scan did not find it, `share` of the way through the speech. */
  cue: (name: string, share: number) => number;
};

function rowsOf(part: PartT): Row[] {
  return part.segments.flatMap((seg) => {
    const d = segOf(seg.id).demo;
    if (!d) return [];
    const c = cuesOf(seg);
    return [{ seg, d, from: seg.from, to: seg.from + seg.frames, cue: (name: string, share: number) => (c[name] < 1e8 ? c[name] : seg.from + Math.round(seg.speech * share)) }];
  });
}

// ---------- the rail ----------
/** The lit step of a row. A row with two steps moves to the second on its `railCue`. */
const moveAt = (r: Row) => (r.d.rail.length > 1 && r.d.railCue ? r.cue(r.d.railCue, 0.8) : null);
const stepOf = (r: Row, frame: number) => { const t = moveAt(r); return t !== null && frame >= t ? r.d.rail[1] : r.d.rail[0]; };
/** How far through its time on screen the lit step is: two rows on one step share one bar. */
function progressOf(rows: Row[], step: number, frame: number) {
  let a = Infinity, b = -Infinity;
  for (const r of rows) {
    const t = moveAt(r);
    const pieces: [number, number, number][] = t === null ? [[r.d.rail[0], r.from, r.to]] : [[r.d.rail[0], r.from, t], [r.d.rail[1], t, r.to]];
    for (const [s, from, to] of pieces) if (s === step) { a = Math.min(a, from); b = Math.max(b, to); }
  }
  return b > a ? (frame - a) / (b - a) : 0;
}

// ---------- the screen ----------
const Recording: React.FC<{ r: Row }> = ({ r }) => {
  const rate = Math.min(2.5, Math.max(0.5, r.seg.screen!.seconds / (r.seg.frames / FPS)));
  return (
    <Sequence from={r.from} durationInFrames={r.seg.frames} layout="none">
      <OffthreadVideo src={staticFile(r.seg.screen!.src)} muted playbackRate={rate}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", background: "#070b24" }} />
    </Sequence>
  );
};

/** Until the recording exists: which file to make, how long, and what it shows. */
const ToRecord: React.FC<{ r: Row }> = ({ r }) => (
  <div style={{ position: "absolute", inset: 0, padding: "40px 56px", display: "flex", flexDirection: "column",
    background: "radial-gradient(120% 90% at 30% 0%, rgba(63,111,224,0.3), rgba(10,16,54,0) 60%), linear-gradient(180deg, #0c1442, #070b24)" }}>
    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
      <p className="cap" style={{ margin: 0, fontSize: 26, color: C.watch }}>Screen recording to make</p>
      <p className="cap" style={{ margin: 0, fontSize: 26, color: C.ink, textTransform: "none", letterSpacing: "0.02em" }}>clips/{r.d.file}.mp4, about {Math.round(r.seg.frames / FPS)} s</p>
    </div>
    <div style={{ marginTop: 56, display: "flex", alignItems: "center", gap: 30 }}>
      {r.d.rail.map((s, i) => (
        <div key={s} style={{ display: "flex", alignItems: "center", gap: 30 }}>
          {i > 0 && <Arrow size={64} color={C.ink3} width={2.4} />}
          <span className="figure" style={{ width: 108, height: 108, borderRadius: 108, flexShrink: 0, display: "grid", placeItems: "center", fontSize: 78, lineHeight: 1, color: C.paperInk, background: C.paper }}>{s + 1}</span>
          <span className="display" style={{ fontSize: 104 }}>{RAIL[s]}</span>
        </div>
      ))}
    </div>
    <p className="cap" style={{ margin: "22px 0 0", fontSize: 26, color: C.ink2 }}>{r.d.country}</p>
    <p className="cap" style={{ margin: "50px 0 10px", fontSize: 24, color: C.ice }}>Show</p>
    <p style={{ margin: 0, fontSize: 36, lineHeight: 1.32, maxWidth: 1250 }}>{r.d.show}</p>
  </div>
);

// ---------- the country tag ----------
const Pin: React.FC = () => (
  <svg width={32} height={32} viewBox="0 0 24 24" fill="none" stroke={C.ice} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
    <path d="M12 21.500c4.500-4.800 7-8.300 7-11.500a7 7 0 1 0-14 0c0 3.200 2.500 6.700 7 11.500z" /><circle cx="12" cy="10" r="2.600" />
  </svg>
);

const CountryTag: React.FC<{ rows: Row[]; from: number }> = ({ rows, from }) => {
  const frame = useCurrentFrame();
  // The first row whose country differs from the one before it: the change is on its "swiss" cue.
  const i = rows.findIndex((r, n) => n > 0 && r.d.country !== rows[n - 1].d.country);
  const at = i < 0 ? 1e9 : rows[i].cue("swiss", 0.02);
  const before = rows[Math.max(0, i - 1)].d.country, after = i < 0 ? before : rows[i].d.country;
  const k = ramp(frame, at, 14);
  // The tag swells and glows while the word changes, so the change is seen from the corner of the eye.
  const glow = frame >= at ? 1 - ramp(frame, at + 14, 50) : 0;
  const swell = frame >= at ? pop(frame, at) * (1 - ramp(frame, at + 22, 26)) : 0;
  // Both words share one grid cell, so the tag is as wide as the longer one and nothing is measured.
  const word = { gridArea: "1 / 1", justifySelf: "center", lineHeight: "44px", fontSize: 40, whiteSpace: "nowrap" } as const;
  return (
    <div className="glass" style={{ position: "absolute", left: TAG.x, top: TAG.y, width: TAG.w, height: TAG.h, borderRadius: TAG.h, display: "flex", alignItems: "center", justifyContent: "center", gap: 14,
      opacity: ramp(frame, from, 12), transform: `scale(${(1 + 0.04 * swell).toFixed(4)})`,
      boxShadow: glow > 0.01 ? `inset 0 0 0 ${(1.5 + 2 * glow).toFixed(2)}px rgba(255,255,255,${(0.42 + 0.5 * glow).toFixed(3)}), 0 0 0 ${(6 * glow).toFixed(2)}px rgba(169,200,255,${(0.42 * glow).toFixed(3)}), 0 0 ${(40 * glow).toFixed(1)}px rgba(169,200,255,${(0.6 * glow).toFixed(3)})` : undefined }}>
      <Pin />
      <div style={{ display: "grid", height: 44, overflow: "hidden" }}>
        <span className="display" style={{ ...word, opacity: 1 - k, transform: `translateY(${(-k * 40).toFixed(2)}px)` }}>{before}</span>
        {i >= 0 && <span className="display" style={{ ...word, opacity: k, transform: `translateY(${((1 - k) * 40).toFixed(2)}px)` }}>{after}</span>}
      </div>
    </div>
  );
};

// ---------- "what just ran" ----------
type Entry = { label: string; hue: string; lines: { text: string; at: number }[] };

/** The row's tag as three entries. The labels say what each entry is in this row; the texts are script.ts's `ran`. */
function entriesOf(r: Row): Entry[] {
  const { model, how, rule } = r.d.ran;
  // A rule of two sentences is two lines, each on its own cue.
  const parts = rule.split(/(?<=\.)\s+/).map((s) => s.replace(/\.$/, ""));
  const rules = parts.length > 1 ? parts.map((s) => `${s}.`) : parts;
  const entry = (label: string, hue: string, texts: string[], ats: number[]): Entry => ({
    label, hue, lines: texts.map((text, i) => ({ text, at: i < ats.length ? ats[i] : ats[ats.length - 1] + 24 * (i - ats.length + 1) })),
  });
  const three = (labels: [string, string, string], a: number[], b: number[], c: number[]) =>
    [entry(labels[0], C.violet, [model], a), entry(labels[1], C.ice, [how], b), entry(labels[2], C.low, rules, c)];
  switch (r.d.file) {
    case "demo-1-ask":
      return three(["Model", "How it is called", "Rule in code"], [r.cue("lumi", 0.44) + 4], [r.cue("question", 0.63)], [r.cue("tool", 0.8)]);
    case "demo-2-slip":
      return three(["Live read", "Forecast model", "Rule in code"], [r.cue("live", 0.3)], [r.cue("slip", 0.74)], [r.cue("slip", 0.74) + 34]);
    case "demo-3-stockup":
      return three(["Data", "Forecast model", "Rule in code"], [r.cue("flu", 0.33)], [r.cue("flu", 0.33) + 40], [r.cue("order", 0.86)]);
    case "demo-4-plan":
      return three(["Model", "How it runs", "Rule in code"], [r.cue("plan", 0.2)], [r.cue("plan", 0.2) + 30], [r.cue("backed", 0.4), r.cue("approve", 0.83)]);
    case "demo-5-patient":
      return three(["Model", "How it is called", "Rule in code"], [r.cue("patients", 0.02) + 12], [r.cue("patients", 0.02) + 42], [r.cue("noAnswer", 0.58), r.cue("handsOver", 0.8)]);
    default:
      return three(["Model", "How it is called", "Rule in code"], [r.from + Math.round(r.seg.speech * 0.2)], [r.from + Math.round(r.seg.speech * 0.45)], [r.from + Math.round(r.seg.speech * 0.7)]);
  }
}

const EntryBox: React.FC<{ e: Entry }> = ({ e }) => {
  const frame = useCurrentFrame();
  const at = e.lines[0].at;
  const on = ramp(frame, at, 10);
  // Each entry is lit for a moment as it lands.
  const flash = frame >= at ? 1 - ramp(frame, at + 8, 40) : 0;
  return (
    <div style={{ position: "relative", flex: "1 1 auto", padding: "12px 14px 14px 22px", borderRadius: 16, overflow: "hidden",
      background: `rgba(190, 212, 255, ${(0.06 + 0.16 * flash).toFixed(3)})`, boxShadow: `inset 0 0 0 1px ${C.line}` }}>
      <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 6, background: e.hue, opacity: 0.3 + 0.7 * on }} />
      <p className="cap" style={{ margin: 0, fontSize: 22, color: e.hue, opacity: 0.55 + 0.45 * on }}>{e.label}</p>
      {e.lines.map((l, n) => (
        <p key={l.text} style={{ margin: `${n ? 10 : 6}px 0 0`, fontSize: 26, fontWeight: 600, lineHeight: 1.22, opacity: ramp(frame, l.at, 10),
          transform: `translateY(${((1 - ramp(frame, l.at, 16)) * 12).toFixed(2)}px)` }}>{l.text}</p>
      ))}
    </div>
  );
};

const RanPanel: React.FC<{ rows: Row[]; from: number }> = ({ rows, from }) => {
  const frame = useCurrentFrame();
  if (frame < from - 1) return null;
  const cur = rows.find((r) => frame >= r.from && frame < r.to) ?? rows[rows.length - 1];
  // The entries change with the row: out just before it ends, the next row's labels in as it starts.
  const o = Math.min(cur === rows[0] ? 1 : ramp(frame, cur.from, 8), cur === rows[rows.length - 1] ? 1 : 1 - ramp(frame, cur.to - 8, 7));
  const step = stepOf(cur, frame);
  return (
    <div className="glass" style={{ position: "absolute", left: SIDE.x, top: SIDE.y, width: SIDE.w, height: SIDE.h, padding: 18, borderRadius: 26, display: "flex", flexDirection: "column",
      opacity: ramp(frame, from, 10), transform: `translateY(${((1 - ramp(frame, from, 18)) * 18).toFixed(2)}px)` }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: 42, padding: "0 4px" }}>
        <span className="cap" style={{ fontSize: 22, color: C.ink }}>What just ran</span>
        <span style={{ display: "flex", alignItems: "center", gap: 8, height: 38, padding: "0 14px", borderRadius: 38, background: C.paper, color: C.paperInk }}>
          <span className="figure" style={{ fontSize: 28, lineHeight: 1 }}>{step + 1}</span>
          <span style={{ fontSize: 22, fontWeight: 600, whiteSpace: "nowrap" }}>{RAIL[step]}</span>
        </span>
      </div>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 12, marginTop: 14, opacity: o }}>
        {entriesOf(cur).map((e) => <EntryBox key={cur.d.file + e.label} e={e} />)}
      </div>
    </div>
  );
};

/** Row 11 only: where the project began, in the panel's place until Lumi is asked. */
const Origin: React.FC<{ from: number; open: number; to: number }> = ({ from, open, to }) => {
  const frame = useCurrentFrame();
  if (frame >= to) return null;
  return (
    <div className="glass" style={{ position: "absolute", left: SIDE.x, top: SIDE.y, width: SIDE.w, padding: "22px 24px 26px", borderRadius: 26,
      opacity: Math.min(ramp(frame, from, 12), 1 - ramp(frame, to - 9, 8)) }}>
      <p className="cap" style={{ margin: 0, fontSize: 22, color: C.ice }}>Where it began</p>
      <p style={{ margin: "8px 0 0", fontSize: 32, fontWeight: 600, lineHeight: 1.18 }}>A hackathon in Finland</p>
      <div style={{ marginTop: 18, paddingTop: 16, borderTop: `1.5px solid ${C.line2}`, opacity: ramp(frame, open, 12), transform: `translateY(${((1 - ramp(frame, open, 16)) * 12).toFixed(2)}px)` }}>
        <p className="cap" style={{ margin: 0, fontSize: 22, color: C.low }}>Open data, every day</p>
        <p style={{ margin: "8px 0 0", fontSize: 26, lineHeight: 1.26 }}>Finland publishes its shortage list as open data.</p>
      </div>
    </div>
  );
};

export const Demo: React.FC = () => {
  const frame = useCurrentFrame();
  const part = partT("demo");
  const rows = rowsOf(part);
  if (!rows.length) return <Shell part={part} fadeIn={false} />;
  const first = rows[0];
  const cur = rows.find((r) => frame >= r.from && frame < r.to) ?? rows[rows.length - 1];
  // On a row marked `full` the speaker covers the frame first: the graphics are in place as he shrinks away.
  const start = first.seg.full ? first.from + FULL - 8 : 0;
  // The first row of the full demo opens with the origin line; the panel comes in when Lumi is asked.
  const asked = first.d.file === "demo-1-ask" ? first.cue("lumi", 0.44) : null;
  const step = stepOf(cur, frame);

  return (
    <Shell part={part} fadeIn={false}>
      {/* The rail the feature wall ended on: there from the first frame. */}
      <Rail active={step} progress={progressOf(rows, step, frame)} />
      <CountryTag rows={rows} from={start} />

      <div className="glass" style={{ position: "absolute", left: SCREEN.x, top: SCREEN.y, width: SCREEN.w, height: SCREEN.h, padding: SCREEN.pad, borderRadius: 26, opacity: ramp(frame, start, 12) }}>
        <div style={{ position: "relative", width: "100%", height: "100%", borderRadius: 17, overflow: "hidden", background: "#070b24" }}>
          {rows.map((r) => {
            if (frame < r.from - 1 || frame >= r.to) return null;
            return (
              <div key={r.seg.id} style={{ position: "absolute", inset: 0, opacity: r === first ? 1 : ramp(frame, r.from, 8) }}>
                {r.seg.screen ? <Recording r={r} /> : <ToRecord r={r} />}
              </div>
            );
          })}
        </div>
      </div>

      {asked !== null && <Origin from={start} open={Math.max(start + 6, first.cue("open", 0.16))} to={asked} />}
      <RanPanel rows={rows} from={asked ?? start} />
    </Shell>
  );
};
