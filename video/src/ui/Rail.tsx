// The demo's progress rail: Ask → Forecast → Plan → Approve → Patient. It sits along the top of the frame through
// the demo, the current step lit. The feature wall ends by sliding its five lit tiles into these slots, so the
// geometry is shared here.
import { useCurrentFrame } from "remotion";
import { RAIL } from "../script";
import { C, ramp } from "../theme";
import { Arrow } from "./bits";

/** The rail's place: along the top, left of the top right corner (which the demo keeps for the country tag). */
export const RAIL_BOX = { x: 60, y: 24, w: 1400, h: 64 };
const GAP = 44;
/** The rectangle of step `i` (0 to 4) in the frame. */
export const railSlot = (i: number) => {
  const w = (RAIL_BOX.w - GAP * (RAIL.length - 1)) / RAIL.length;
  return { x: RAIL_BOX.x + i * (w + GAP), y: RAIL_BOX.y, w, h: RAIL_BOX.h };
};

/**
 * `active`: the lit step, or -1 for none. Steps before it read as done. `progress` (0 to 1) fills a thin bar
 * along the lit step. `at` is the frame from which the rail is there (it fades in over 8 frames; pass a negative
 * number to have it there from the first frame).
 */
export const Rail: React.FC<{ active: number; progress?: number; at?: number }> = ({ active, progress = 0, at = -100 }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ position: "absolute", inset: 0, opacity: ramp(frame, at, 8), pointerEvents: "none" }}>
      {RAIL.map((name, i) => {
        const r = railSlot(i);
        const on = i === active, done = active > i;
        return (
          <div key={name}>
            <div style={{ position: "absolute", left: r.x, top: r.y, width: r.w, height: r.h, borderRadius: r.h, overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", gap: 14,
              background: on ? C.paper : "rgba(10, 16, 54, 0.82)", color: on ? C.paperInk : done ? C.ink : C.ink3,
              boxShadow: on ? "0 0 0 5px rgba(169,200,255,0.28)" : `inset 0 0 0 2px ${done ? C.line2 : C.line}` }}>
              <span className="figure" style={{ fontSize: 40, lineHeight: 1, opacity: on ? 1 : 0.8 }}>{i + 1}</span>
              <span style={{ fontSize: 30, fontWeight: 600, whiteSpace: "nowrap" }}>{name}</span>
              {on && <span style={{ position: "absolute", left: 0, bottom: 0, height: 5, width: `${(Math.min(1, Math.max(0, progress)) * 100).toFixed(2)}%`, background: "#1f4fd6" }} />}
            </div>
            {i < RAIL.length - 1 && (
              <div style={{ position: "absolute", left: r.x + r.w + (GAP - 30) / 2, top: r.y + (r.h - 30) / 2 }}>
                <Arrow size={30} color={done ? C.ink : C.ink3} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
