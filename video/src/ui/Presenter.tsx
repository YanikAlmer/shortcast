// The frame every part shares (plan: "The speaker card"). Everyone appears through one small glass card in the
// bottom right corner: the speaker's clip, the full name and the part. On a row marked `full` the speaker fills the
// frame for the first two seconds, then shrinks into the corner. The card can be hidden for a while (the countdown,
// the credits); the voice plays on.
//
// Until a clip is filmed, the card shows a placeholder (who, and which file to film) and the scratch voice speaks.
//
// The layout every scene keeps to, in the 1920 × 1080 frame:
//   CARD   the speaker card, bottom right. Nothing else goes there.
//   SUBS   the subtitles, bottom centre (drawn by ui/Subtitles.tsx over everything).
//   AREA   where graphics go: the frame above the subtitle band. Its bottom right corner is the card's.
import type { ReactNode } from "react";
import { Audio, OffthreadVideo, Sequence, staticFile, useCurrentFrame } from "remotion";
import { C, FPS, H, W, clamp01, glide, mix, ramp } from "../theme";
import { type PartT, type SegT } from "../timing";
import { PARTS, fullName, type Person } from "../script";
import { LogoMark } from "./Pilvi";

/** The speaker card: about a fifth of the frame wide, the same spot in every scene. */
export const CARD = { x: 1484, y: 742, w: 396, h: 298 };
/** The subtitle band: text is centred on x = 960, at most 840 wide, between these two heights. */
export const SUBS = { x: 540, w: 840, top: 944, bottom: 1052 };
/** Where graphics go. Keep clear of the card: right of `cardLeft`, nothing below `cardTop`. */
export const AREA = { x: 60, y: 40, w: 1800, h: 880, cardLeft: 1460, cardTop: 718 };
/** How long a speaker fills the frame on a row marked `full`. */
export const FULL = 60;

type Window = [from: number, to: number];
const shown = (frame: number, hide: Window[]) => hide.reduce((o, [a, b]) => Math.min(o, 1 - Math.min(ramp(frame, a, 8), 1 - ramp(frame, b, 10))), 1);

/** The sound of a row: the clip's, or the scratch voice. It stops where the speaking ends. */
export const SegAudio: React.FC<{ seg: SegT }> = ({ seg }) => {
  if (seg.source === "scratch") {
    return <Sequence from={seg.from + seg.audioFrom} layout="none"><Audio src={staticFile(seg.src)} volume={seg.volume} /></Sequence>;
  }
  const { trim, startAt } = clipStart(seg);
  return (
    <Sequence from={seg.from + startAt} durationInFrames={Math.max(1, seg.speech - startAt)} layout="none">
      <Audio src={staticFile(seg.src)} trimBefore={trim} volume={seg.volume} />
    </Sequence>
  );
};
// Speech starts `audioFrom` frames into the segment; the picture starts earlier, on the clip's quiet lead-in.
function clipStart(seg: SegT) {
  const speech = Math.round(seg.trimStart * FPS);
  const trim = Math.max(0, speech - seg.audioFrom);
  return { trim, startAt: seg.audioFrom - (speech - trim) };
}
/** The picture of a filmed row, without sound, filling its parent. */
export const SegVideo: React.FC<{ seg: SegT }> = ({ seg }) => {
  const { trim, startAt } = clipStart(seg);
  return (
    <Sequence from={seg.from + startAt} durationInFrames={Math.max(1, seg.frames - startAt)} layout="none">
      <OffthreadVideo src={staticFile(seg.src)} trimBefore={trim} muted style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
    </Sequence>
  );
};

/** Who is speaking: the full name, and under it the part, in the instrument caps. Nobody introduces themselves, so this does. */
export const NameLabel: React.FC<{ who: Person; title: string; k?: number }> = ({ who, title, k = 0 }) => (
  <div style={{ whiteSpace: "nowrap" }}>
    <p style={{ margin: 0, fontSize: mix(24, 46, k), fontWeight: 700, lineHeight: 1.15, color: C.ink }}>{fullName(who)}</p>
    <p className="cap" style={{ margin: "1px 0 0", fontSize: mix(16, 26, k), lineHeight: 1.2, color: C.ink2 }}>{title}</p>
  </div>
);

const Placeholder: React.FC<{ seg: SegT; big: number }> = ({ seg, big }) => {
  const avatar = mix(92, 300, big);
  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: mix(8, 30, big),
      background: "radial-gradient(120% 90% at 30% 0%, rgba(63,111,224,0.32), rgba(10,16,54,0) 60%), linear-gradient(180deg, #0c1442, #070b24)" }}>
      <div className="display" style={{ width: avatar, height: avatar, borderRadius: avatar, display: "grid", placeItems: "center", fontSize: avatar * 0.56,
        background: C.raise2, boxShadow: `inset 0 0 0 2px ${C.line2}` }}>{seg.who[0]}</div>
      <p className="cap" style={{ margin: 0, fontSize: mix(14, 30, big), color: C.watch, textAlign: "center", lineHeight: 1.35 }}>
        To film<br /><span style={{ color: C.ink, textTransform: "none", letterSpacing: "0.02em" }}>clips/{seg.id}.mp4</span>
      </p>
    </div>
  );
};

/** The corner card of a part, row by row. `hide` are windows (frames of the part) in which it fades away. */
export const SpeakerCard: React.FC<{ part: PartT; hide?: Window[]; title?: string }> = ({ part, hide = [], title }) => {
  const frame = useCurrentFrame();
  const seg = part.segments.find((s) => frame >= s.from && frame < s.from + s.frames);
  if (!seg) return null;
  const label = title ?? PARTS.find((p) => p.id === part.id)!.title;
  // 0: the card in its corner. 1: the speaker fills the frame.
  const big = seg.full ? 1 - glide(frame, seg.from + FULL) : 0;
  const o = shown(frame, hide);
  if (o < 0.005) return null;
  const x = mix(CARD.x, 0, big), y = mix(CARD.y, 0, big), w = mix(CARD.w, W, big), h = mix(CARD.h, H, big);
  const pad = mix(8, 0, big), strip = mix(62, 0, big), radius = mix(26, 0, big);
  const corner = clamp01(1 - big * 3), wide = clamp01(big * 3 - 2);
  return (
    <div className="sc glass" style={{ position: "absolute", left: x, top: y, width: w, height: h, padding: pad, borderRadius: radius, opacity: o }}>
      <div style={{ position: "relative", width: "100%", height: h - 2 * pad - strip, borderRadius: Math.max(0, radius - 8), overflow: "hidden", background: "#070b24" }}>
        {seg.source === "scratch" ? <Placeholder seg={seg} big={big} /> : <SegVideo seg={seg} />}
        {wide > 0 && (
          <div style={{ position: "absolute", left: 80, bottom: 150, padding: "16px 30px", borderRadius: 18, opacity: wide,
            background: "rgba(6, 10, 34, 0.82)", boxShadow: "inset 0 0 0 1.5px rgba(255,255,255,0.34)" }}>
            <NameLabel who={seg.who} title={label} k={1} />
          </div>
        )}
      </div>
      {corner > 0 && (
        <div style={{ position: "absolute", left: pad + 12, right: pad + 8, bottom: pad, height: strip, display: "flex", alignItems: "center", opacity: corner }}>
          <NameLabel who={seg.who} title={label} />
        </div>
      )}
    </div>
  );
};

/** The brand, small, for a top corner. */
export const Brand: React.FC<{ size?: number }> = ({ size = 40 }) => (
  <div style={{ display: "flex", alignItems: "center", gap: size * 0.3 }}>
    <LogoMark size={size * 1.1} />
    <span className="display on-sky" style={{ fontSize: size, letterSpacing: "0.02em" }}>Shortcast</span>
  </div>
);

/**
 * One part: its graphics (the children), the speaker card over them, and the sound of every row.
 * `hide` hides the card in the given windows (frames of the part). `card={false}` leaves the card out altogether
 * (the intro shows all four as photos instead). `fadeIn` / `fadeOut` fade the graphics at the part's ends; switch
 * one off where a scene carries across the cut.
 */
export const Shell: React.FC<{
  part: PartT; hide?: Window[]; card?: boolean; title?: string; fadeIn?: boolean; fadeOut?: boolean; children?: ReactNode;
}> = ({ part, hide, card = true, title, fadeIn = true, fadeOut = true, children }) => {
  const frame = useCurrentFrame();
  const o = Math.min(fadeIn ? ramp(frame, 0, 10) : 1, fadeOut ? 1 - ramp(frame, part.frames - 9, 8) : 1);
  return (
    <>
      <div className="sc" style={{ position: "absolute", inset: 0, opacity: o }}>{children}</div>
      {card && <SpeakerCard part={part} hide={hide} title={title} />}
      {part.segments.map((s) => <SegAudio key={s.id} seg={s} />)}
    </>
  );
};
