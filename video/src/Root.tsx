import { Composition } from "remotion";
import { Main } from "./Main";
import { FPS, H, W } from "./theme";
import { TIMING } from "./timing";

export const Root: React.FC = () => (
  <Composition id="Shortcast" component={Main} durationInFrames={TIMING.totalFrames} fps={FPS} width={W} height={H} />
);
