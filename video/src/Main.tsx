// The whole video: the painting behind everything, one sequence per part, the subtitles over them, and the
// optional music.
import { useEffect, useState } from "react";
import { AbsoluteFill, Audio, Sequence, continueRender, delayRender, interpolate, staticFile, useCurrentFrame } from "remotion";
import "./style.css";
import { Painting } from "./scene/Painting";
import { mixStage, STAGES, type Stage } from "./scene/sky-shader";
import { PARTS, type PartId } from "./script";
import { C, FPS } from "./theme";
import { TIMING } from "./timing";
import { Business } from "./parts/Business";
import { Components } from "./parts/Components";
import { Demo } from "./parts/Demo";
import { Ending } from "./parts/Ending";
import { Intro } from "./parts/Intro";
import { Models } from "./parts/Models";
import { Problem } from "./parts/Problem";
import { Solution } from "./parts/Solution";
import { Tslm } from "./parts/Tslm";
import { Wall } from "./parts/Wall";
import { Subtitles } from "./ui/Subtitles";

const VIEW: Record<PartId, React.FC> = {
  intro: Intro, problem: Problem, solution: Solution, business: Business, wall: Wall, demo: Demo,
  models: Models, components: Components, tslm: Tslm, ending: Ending,
};

/** The polar day: each part has its hour, and the sky glides from one to the next across the cut. */
const BLEND = 50;
function stageAt(frame: number): Stage {
  const stageOf = (i: number) => STAGES[PARTS.find((p) => p.id === TIMING.parts[i].id)!.stage];
  for (let i = 0; i < TIMING.parts.length - 1; i++) {
    const cut = TIMING.parts[i].from + TIMING.parts[i].frames;
    if (frame < cut - BLEND) return stageOf(i);
    if (frame < cut + BLEND) {
      const k = (frame - (cut - BLEND)) / (2 * BLEND);
      return mixStage(stageOf(i), stageOf(i + 1), k * k * (3 - 2 * k));
    }
  }
  return stageOf(TIMING.parts.length - 1);
}

/** The frame waits for the three typefaces, so no frame is drawn in a fallback face. */
function useFonts() {
  const [handle] = useState(() => delayRender("fonts"));
  useEffect(() => {
    const faces = ['800 40px "Big Shoulders"', '700 40px "Big Shoulders"', '400 20px "IBM Plex Sans"', '500 20px "IBM Plex Sans"', '600 20px "IBM Plex Sans"', '700 20px "IBM Plex Sans"', '400 20px "IBM Plex Mono"', '500 20px "IBM Plex Mono"'];
    Promise.all(faces.map((f) => document.fonts.load(f, "Zürich ä"))).then(() => document.fonts.ready).finally(() => continueRender(handle));
  }, [handle]);
}

/** public/music.mp3, if it is there: quiet under speech, a little louder at the very end. */
const Music: React.FC = () => {
  const { volume, ducked } = TIMING.musicVolume;
  const end = TIMING.totalFrames;
  return (
    <Audio src={staticFile("music.mp3")} loop volume={(f) => interpolate(f, [0, 15, end - 150, end - 120, end - 45, end - 1], [0, ducked, ducked, volume, volume, 0],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp" })} />
  );
};

export const Main: React.FC = () => {
  const frame = useCurrentFrame();
  useFonts();
  return (
    <AbsoluteFill style={{ background: C.night }}>
      <Painting stage={stageAt(frame)} time={frame / FPS} />
      {TIMING.parts.map((p) => {
        const View = VIEW[p.id];
        return <Sequence key={p.id} name={p.id} from={p.from} durationInFrames={p.frames}><View /></Sequence>;
      })}
      <Subtitles />
      {TIMING.music && <Music />}
    </AbsoluteFill>
  );
};
