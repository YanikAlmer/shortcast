// The landing page's own recordings (public/clips/landing-*.mp4, made from the running page; see README), played
// in pieces: each piece starts at a moment of the file and runs at its own speed, so the page's scroll can follow
// the cues of whoever speaks over it while it still looks like one even take.
import type { CSSProperties } from "react";
import { OffthreadVideo, Sequence, staticFile } from "remotion";
import { FPS } from "../theme";
import type { LandingClip } from "../timing";

/** From frame `at` of the part, for `frames`: the file from `clipFrom` seconds on, at `rate`. */
export type Piece = { at: number; frames: number; clipFrom: number; rate: number };

/** A piece that must not run past the end of the file: slower if it has to, never faster than `rate`. */
export const fitted = (clip: LandingClip, p: Piece): Piece => {
  const left = clip.seconds - p.clipFrom - 0.1;
  const need = (p.frames / FPS) * p.rate;
  return need <= left ? p : { ...p, rate: Math.max(0.05, left / (p.frames / FPS)) };
};

export const Pieces: React.FC<{ clip: LandingClip; pieces: Piece[]; style?: CSSProperties }> = ({ clip, pieces, style }) => (
  <>
    {pieces.filter((p) => p.frames > 0).map((p) => {
      const q = fitted(clip, p);
      return (
        <Sequence key={q.at} from={q.at} durationInFrames={q.frames} layout="none">
          <OffthreadVideo src={staticFile(clip.src)} muted playbackRate={q.rate} trimBefore={Math.max(0, Math.round(q.clipFrom * FPS))}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", ...style }} />
        </Sequence>
      );
    })}
  </>
);
