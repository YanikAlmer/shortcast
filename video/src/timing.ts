// The lengths, cue frames and subtitles that `npm run scan` worked out (src/timing.generated.json), typed.
import raw from "./timing.generated.json";
import { PARTS, type Part, type PartId, type Person, type Segment } from "./script";

export type SegT = {
  id: string; who: Person; source: "clip" | "scratch"; src: string; exact: boolean;
  /** Frames from the start of the part. `speech` is where the speaking ends inside the segment; `frames` adds any hold. */
  from: number; frames: number; speech: number;
  /** Where speech starts inside the segment, and where it starts in the file (seconds). */
  audioFrom: number; trimStart: number; seconds: number; volume: number;
  /** The speaker fills the frame for the first FULL frames of this segment. */
  full: boolean;
  /** Cue name → frame from the start of the segment. */
  cues: Record<string, number>;
  /** Subtitles: [from, to, text], frames from the start of the segment. */
  subs: [number, number, string][];
  /** Demo rows only: the screen recording, or null until it is made. */
  screen?: { src: string; seconds: number } | null;
};
export type PartT = { id: PartId; from: number; frames: number; segments: SegT[] };
/** A recording of the landing page: the file, its length, and the moments the recorder marked in it (seconds into the file). */
export type LandingClip = { src: string; seconds: number; marks: Record<string, number> };
export type Timing = {
  fps: number; totalFrames: number; seconds: number; music: boolean; musicVolume: { volume: number; ducked: number };
  /** public/team/<name>.jpg when it is there. */
  photos: Record<Person, string | null>;
  /** The landing page's recordings, or null until each is made. */
  landing?: { scroll: LandingClip | null; price: LandingClip | null; footer: LandingClip | null };
  parts: PartT[];
};

export const TIMING = raw as unknown as Timing;
export const LANDING = TIMING.landing ?? { scroll: null, price: null, footer: null };
export const partT = (id: PartId) => TIMING.parts.find((p) => p.id === id)!;
export const partOf = (id: PartId): Part => PARTS.find((p) => p.id === id)!;
export const segOf = (id: string): Segment => PARTS.flatMap((p) => p.segments).find((s) => s.id === id)!;
/** A segment of a part by the start of its id ("03" or "03-yanik-reveal"). Undefined when the row is left out (skip). */
export const segT = (part: PartT, id: string): SegT | undefined => part.segments.find((s) => s.id.startsWith(id));

const NEVER = 1e9;
/** A segment's cues as frames from the start of its part. Unknown names, and every cue of a row that is left out, read as "never". */
export function cuesOf(seg: SegT | undefined): Record<string, number> {
  return new Proxy({}, { get: (_, name: string) => (seg && name in seg.cues ? seg.from + seg.cues[name] : NEVER) }) as Record<string, number>;
}
/** Where a row starts and ends in its part; "never" when it is left out. */
export const spanOf = (seg: SegT | undefined) => (seg ? { from: seg.from, to: seg.from + seg.frames, speechEnd: seg.from + seg.speech } : { from: NEVER, to: NEVER, speechEnd: NEVER });
