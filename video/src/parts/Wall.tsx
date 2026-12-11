// 3b. The feature wall (Benni), by day (plan, "Part 3b"): twenty-six tiles drop in under the four stages and
// "Around it", twenty-one dim, and the five that stay lit slide up and become the demo's progress rail. By the last
// frames this is exactly <Rail active={-1} />, in the place where the demo opens with it, so the cut does not show.
// The tile labels are short forms of the plan's table; the five lit ones carry the plan's wording.
import { Easing, interpolate, interpolateColors, useCurrentFrame } from "remotion";
import { RAIL } from "../script";
import { C, mix, pop, ramp } from "../theme";
import { cuesOf, partT, segT } from "../timing";
import { Arrow, Count } from "../ui/bits";
import { Shell } from "../ui/Presenter";
import { Rail, railSlot } from "../ui/Rail";

/** `rail`: the step of the demo's rail this tile becomes (the five lit ones, in the order the demo shows them). */
type Tile = { label: string; rail?: number };
type Group = { name: string; color: string; cols: number; tiles: Tile[] };

const GROUPS: Group[] = [
  { name: "Sense", color: C.ice, cols: 1, tiles: [
    { label: "Official lists, read nightly" },
    { label: "Live read of the product page" },
    { label: "News signals with sources" },
    { label: "Return-date history" },
  ] },
  { name: "Predict", color: C.watch, cols: 1, tiles: [
    { label: "Shortage radar" },
    { label: "Return-date slip forecast", rail: 1 },
    { label: "Illness-wave forecast" },
    { label: "Sell-out date on your own shelf", rail: 2 },
    { label: "Swiss early-warning list" },
  ] },
  { name: "Guard", color: C.low, cols: 1, tiles: [
    { label: "Finnish alternatives ladder" },
    { label: "Swiss plan with quoted sources, to approve", rail: 3 },
    { label: "Draft note to the prescriber" },
    { label: "Rules question box" },
  ] },
  { name: "Act", color: C.violet, cols: 2, tiles: [
    { label: "Today page" },
    { label: "Shelf of up to 500 medicines" },
    { label: "Capped order draft" },
    { label: "Plain-language explanation" },
    { label: "Lumi, the shelf assistant", rail: 0 },
    { label: "Patient messages", rail: 4 },
    { label: "Patient phone calls" },
    { label: "Opt-in, STOP, automatic deletion" },
  ] },
  { name: "Around it", color: C.ink2, cols: 1, tiles: [
    { label: "Forecast overview charts" },
    { label: "Track record page" },
    { label: "Four interface languages" },
    { label: "Credits, billing and refunds" },
    { label: "Signals API for other software" },
  ] },
];

// Six tile columns across the frame, five rows at most. The grid ends above the speaker card (y = 718).
const GRID = { x: 60, w: 1800, cols: 6, gap: 16, headY: 104, y: 146, h: 104, rowGap: 10 };
const TILE_W = (GRID.w - GRID.gap * (GRID.cols - 1)) / GRID.cols;
const ROWS_ACT = 4; // Act's eight tiles stand in two columns of four

type Placed = Tile & { x: number; y: number; n: number; color: string };
const colX = (col: number) => GRID.x + col * (TILE_W + GRID.gap);
const PLACED: Placed[] = [];
const HEADS: { name: string; color: string; x: number; w: number; n: number }[] = [];
{
  let col = 0;
  for (const g of GROUPS) {
    HEADS.push({ name: g.name, color: g.color, x: colX(col), w: g.cols * TILE_W + (g.cols - 1) * GRID.gap, n: PLACED.length });
    g.tiles.forEach((t, i) => {
      const c = g.cols === 1 ? 0 : Math.floor(i / ROWS_ACT), r = g.cols === 1 ? i : i % ROWS_ACT;
      PLACED.push({ ...t, x: colX(col + c), y: GRID.y + r * (GRID.h + GRID.rowGap), n: PLACED.length, color: g.color });
    });
    col += g.cols;
  }
}
const TOTAL = PLACED.length, LIT = PLACED.filter((t) => t.rail !== undefined).length;

const DARK = "rgba(10, 16, 54, 0.82)";
const DROP = 1.7; // frames between two tiles as they drop in: all 26 within a second and a half

export const Wall: React.FC = () => {
  const part = partT("wall"), c = cuesOf(segT(part, "10")), end = part.frames;
  const frame = useCurrentFrame();
  // The slide to the rail needs 40 frames before the cut, whatever the clip's timing.
  const fly = Math.min(c.five, end - 40), dim = Math.min(c.all, fly - 8), drop = Math.min(c.features, dim - 30);
  const swap = fly + 34; // from here the five tiles are the rail itself
  const isRail = frame >= swap;
  const dimK = ramp(frame, dim, 12);
  // The slide eases in and out, so the eye can follow the five tiles up.
  const flyK = interpolate(frame, [fly, fly + 28], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic) });
  const gone = 1 - ramp(frame, fly, 14); // the wall leaves as the five take off
  return (
    <Shell part={part} fadeOut={false}>
      {/* The group names over their columns. */}
      {HEADS.map((h) => (
        <div key={h.name} style={{ position: "absolute", left: h.x, top: GRID.headY, width: h.w, display: "flex", alignItems: "center", gap: 12,
          opacity: ramp(frame, drop + h.n * DROP - 2, 8) * gone * (1 - 0.45 * dimK) }}>
          <span style={{ width: 16, height: 16, borderRadius: 16, background: h.color, flexShrink: 0 }} />
          <span className="cap on-sky" style={{ fontSize: 26, color: C.ink, whiteSpace: "nowrap" }}>{h.name}</span>
          <span style={{ flex: 1, height: 2, background: "rgba(244, 247, 255, 0.5)" }} />
        </div>
      ))}

      {/* The twenty-one that dim. */}
      {PLACED.filter((t) => t.rail === undefined).map((t) => {
        const at = drop + t.n * DROP, k = pop(frame, at);
        return (
          <div key={t.n} style={{ position: "absolute", left: t.x, top: t.y, width: TILE_W, height: GRID.h, borderRadius: 18, padding: "0 16px", display: "flex", alignItems: "center",
            background: DARK, boxShadow: "inset 0 0 0 1.5px rgba(255, 255, 255, 0.36), inset 0 2px 0 rgba(255, 255, 255, 0.16)",
            opacity: ramp(frame, at, 5) * (1 - 0.72 * dimK) * gone, transform: `translateY(${((1 - k) * -46).toFixed(2)}px)` }}>
            <span style={{ fontSize: 25, fontWeight: 600, lineHeight: 1.16 }}>{t.label}</span>
          </div>
        );
      })}

      {/* The counter, bottom left. */}
      <div className="glass" style={{ position: "absolute", left: 60, top: 772, height: 128, padding: "0 38px", borderRadius: 30, display: "flex", alignItems: "baseline", gap: 18,
        opacity: ramp(frame, drop, 8) * (1 - ramp(frame, fly + 6, 14)) }}>
        <span className="figure" style={{ fontSize: 108, lineHeight: "128px" }}><Count at={drop} to={TOTAL} dur={TOTAL * DROP} /></span>
        <span className="display" style={{ fontSize: 60 }}>features,</span>
        <span style={{ display: "flex", alignItems: "baseline", gap: 18, opacity: 0.3 + 0.7 * dimK }}>
          <span className="figure" style={{ fontSize: 108, lineHeight: "128px", color: mixInk(dimK) }}>{LIT}</span>
          <span className="display" style={{ fontSize: 60 }}>in this demo</span>
        </span>
      </div>

      {/* The five that stay lit, and fly up into the rail's slots. */}
      {!isRail && PLACED.filter((t) => t.rail !== undefined).map((t) => {
        const at = drop + t.n * DROP, k = pop(frame, at), r = railSlot(t.rail!);
        const grow = 0.05 * pop(frame, dim) * (1 - flyK); // lit: a little larger, over its dimmed neighbours
        const x = mix(t.x, r.x, flyK), y = mix(t.y, r.y, flyK), w = mix(TILE_W, r.w, flyK), h = mix(GRID.h, r.h, flyK);
        const dark = interpolate(frame, [fly + 9, fly + 21], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }); // paper on the wall, the rail's dark glass on arrival
        const bg = interpolateColors(dimK * (1 - dark), [0, 1], [DARK, C.paper]);
        const tileText = 1 - interpolate(frame, [fly + 5, fly + 13], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }), railText = ramp(frame, fly + 11, 10);
        return (
          <div key={t.n} style={{ position: "absolute", left: x, top: y, width: w, height: h, borderRadius: mix(18, r.h, flyK), overflow: "hidden", background: bg,
            boxShadow: dark > 0.5 ? `inset 0 0 0 2px ${C.line}` : dimK > 0 ? `0 0 0 ${(5 * dimK * (1 - dark)).toFixed(2)}px rgba(169, 200, 255, 0.34)` : "inset 0 0 0 1.5px rgba(255, 255, 255, 0.36), inset 0 2px 0 rgba(255, 255, 255, 0.16)",
            opacity: ramp(frame, at, 5), transform: `translateY(${((1 - k) * -46).toFixed(2)}px) scale(${(1 + grow).toFixed(4)})` }}>
            <div style={{ position: "absolute", inset: 0, padding: "0 16px", display: "flex", alignItems: "center", opacity: tileText }}>
              <span style={{ fontSize: 25, fontWeight: dimK > 0.5 ? 700 : 600, lineHeight: 1.16, color: interpolateColors(dimK, [0, 1], [C.ink, C.paperInk]) }}>{t.label}</span>
            </div>
            {/* The rail's own label, as ui/Rail.tsx draws an unlit step. */}
            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: 14, color: C.ink3, opacity: railText }}>
              <span className="figure" style={{ fontSize: 40, lineHeight: 1, opacity: 0.8 }}>{t.rail! + 1}</span>
              <span style={{ fontSize: 30, fontWeight: 600, whiteSpace: "nowrap" }}>{RAIL[t.rail!]}</span>
            </div>
          </div>
        );
      })}
      {!isRail && RAIL.slice(0, -1).map((name, i) => {
        const r = railSlot(i), next = railSlot(i + 1);
        return (
          <div key={name} style={{ position: "absolute", left: r.x + r.w + (next.x - r.x - r.w - 30) / 2, top: r.y + (r.h - 30) / 2, opacity: ramp(frame, fly + 22, 10) }}>
            <Arrow size={30} color={C.ink3} />
          </div>
        );
      })}
      {isRail && <Rail active={-1} />}
    </Shell>
  );
};

/** The "5" of the counter turns from ink to the lit tiles' ice as the others dim. */
function mixInk(k: number) {
  return interpolateColors(k, [0, 1], [C.ink, C.ice]);
}
