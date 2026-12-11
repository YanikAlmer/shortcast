// Burned-in subtitles, bottom centre, for the whole video: the line being said, cut into two-line pieces by
// `npm run scan` and timed on the words (the scratch voice's own word times, or Whisper's after `npm run sync`).
import { useCurrentFrame } from "remotion";
import { C, ramp } from "../theme";
import { TIMING } from "../timing";
import { SUBS } from "./Presenter";

export const Subtitles: React.FC = () => {
  const frame = useCurrentFrame();
  const part = TIMING.parts.find((p) => frame >= p.from && frame < p.from + p.frames);
  if (!part) return null;
  const inPart = frame - part.from;
  const seg = part.segments.find((s) => inPart >= s.from && inPart < s.from + s.frames);
  if (!seg) return null;
  const local = inPart - seg.from;
  const sub = seg.subs.find(([from, to]) => local >= from && local < to);
  if (!sub) return null;
  return (
    <div className="sc" style={{ position: "absolute", left: SUBS.x, width: SUBS.w, top: SUBS.top, height: SUBS.bottom - SUBS.top, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      {/* The plate hugs each line of the text, so a short line does not carry a wide bar. */}
      <p style={{ margin: 0, fontSize: 34, lineHeight: 1.5, fontWeight: 500, textAlign: "center", textWrap: "balance", color: C.ink, opacity: ramp(local, sub[0], 3) }}>
        <span style={{ padding: "5px 18px 7px", borderRadius: 10, background: "rgba(4, 7, 24, 0.86)", boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" }}>{sub[2]}</span>
      </p>
    </div>
  );
};
