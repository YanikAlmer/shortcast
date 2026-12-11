// 0. The intro (Yanik speaks; all four are on screen as taped photos). The team is called A★ in Paris, so the
// intro runs a real A* search on a map of Paris (ui/IntroParis.tsx): it spreads from the start ring, piles up at
// the Seine, finds a bridge and crosses. The shortest path lights up in gold, a star runs along it and lands on
// the tip of the Eiffel Tower on the word "Shortcast".
import { Easing, Img, interpolate, staticFile, useCurrentFrame } from "remotion";
import { COURSE, TEAM, TEAM_NAME, type Person } from "../script";
import { C, FPS, clamp01, pop, ramp } from "../theme";
import { TIMING, cuesOf, partT } from "../timing";
import { Rise } from "../ui/bits";
import { MAP, ParisMap, Star } from "../ui/IntroParis";
import { LogoMark } from "../ui/Pilvi";
import { Shell } from "../ui/Presenter";

const PAD = 22;
const CARD = { x: (1920 - MAP.w - 2 * PAD) / 2, y: 60, w: MAP.w + 2 * PAD, h: MAP.h + 2 * PAD };
const BAND = { y: CARD.y + CARD.h + 24, h: 236 };
const PHOTO = { w: 216, gap: 22 };
const TILT = [-2.4, 1.6, -1.2, 2.6];

/** One person as a photo taped to the frame: the picture when there is one, the initial until then, and the full name. */
const Photo: React.FC<{ who: Person; full: string; at: number; tilt: number }> = ({ who, full, at, tilt }) => {
  const frame = useCurrentFrame();
  const k = pop(frame, at), o = ramp(frame, at, 6);
  const src = TIMING.photos[who];
  return (
    <div style={{ position: "relative", width: PHOTO.w, height: BAND.h - 8, padding: "12px 12px 0", borderRadius: 6, background: C.paper, opacity: o,
      boxShadow: "0 10px 24px rgba(0, 0, 0, 0.4), 0 2px 5px rgba(0, 0, 0, 0.3)",
      transform: `translateY(${((1 - k) * -70).toFixed(1)}px) rotate(${(tilt * (2 - k)).toFixed(2)}deg)` }}>
      {/* The strip of tape. */}
      <div style={{ position: "absolute", left: "50%", top: -13, width: 92, height: 28, marginLeft: -46, transform: `rotate(${(-tilt * 1.6).toFixed(1)}deg)`,
        background: "rgba(243, 208, 106, 0.78)", boxShadow: "0 1px 2px rgba(0, 0, 0, 0.25)" }} />
      <div style={{ position: "relative", width: "100%", height: 168, borderRadius: 3, overflow: "hidden", display: "grid", placeItems: "center",
        background: "radial-gradient(120% 90% at 30% 0%, rgba(63,111,224,0.5), rgba(10,16,54,0) 60%), linear-gradient(180deg, #16226a, #0a1036)" }}>
        {src
          ? <Img src={staticFile(src)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
          : <span className="display" style={{ fontSize: 118, color: C.ink, opacity: 0.92 }}>{who[0]}</span>}
      </div>
      <p style={{ margin: "9px 0 0", fontSize: 22, fontWeight: 700, lineHeight: 1.2, textAlign: "center", whiteSpace: "nowrap", color: C.paperInk }}>{full}</p>
    </div>
  );
};

export const Intro: React.FC = () => {
  const frame = useCurrentFrame();
  const part = partT("intro"), c = cuesOf(part.segments[0]);
  // The star lands on the word "Shortcast"; the search and the path are timed back from there.
  const land = Math.min(c.shortcast, part.frames - 30);
  const found = Math.max(24, land - 46);
  const search = clamp01((frame - 1) / (found - 1));
  const path = ramp(frame, found, 16);
  const fly = interpolate(frame, [found + 8, land], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.quad) });
  const lit = ramp(frame, land, 16);
  // Handover: the map slides out to the left, and what is under it goes with the cut.
  const leave = interpolate(frame, [part.frames - 15, part.frames - 1], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.in(Easing.cubic) });
  const [before, after] = TEAM_NAME.split("★");
  const photosW = TEAM.length * PHOTO.w + (TEAM.length - 1) * PHOTO.gap;
  return (
    <Shell part={part} card={false} fadeIn={false} fadeOut={false}>
      <p className="cap on-sky" style={{ position: "absolute", left: 0, right: 0, top: 17, margin: 0, textAlign: "center", fontSize: 22, opacity: 1 - leave }}>{COURSE}</p>

      <div className="glass" style={{ position: "absolute", left: CARD.x, top: CARD.y, width: CARD.w, height: CARD.h, padding: PAD, transform: `translateX(${(-leave * 1900).toFixed(1)}px)` }}>
        <ParisMap search={search} path={path} star={frame >= found + 8 ? fly : -1} lit={lit} t={frame / FPS} />
      </div>

      <div style={{ position: "absolute", left: CARD.x, top: BAND.y, width: CARD.w, height: BAND.h, opacity: 1 - leave }}>
        {/* The team, what it presents, and the project. */}
        <div style={{ position: "absolute", left: 6, top: 0, width: CARD.w - photosW - 40 }}>
          <Rise at={c.team} spring>
            <h1 className="display on-sky" style={{ margin: 0, fontSize: 112, whiteSpace: "nowrap", display: "flex", alignItems: "flex-start" }}>
              {before}<Star size={70} style={{ margin: "2px 6px 0 2px", filter: "drop-shadow(0 0 10px rgba(255, 211, 92, 0.55))" }} />{after}
            </h1>
          </Rise>
          <Rise at={c.presents} y={14} className="on-sky" style={{ marginTop: 6, fontSize: 32, fontWeight: 600, whiteSpace: "nowrap" }}>presents its agentic AI project</Rise>
          <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 18, opacity: ramp(frame, land, 6), transformOrigin: "0 50%", transform: `scale(${pop(frame, land).toFixed(3)})` }}>
            <LogoMark size={74} />
            <span className="display on-sky" style={{ fontSize: 80, letterSpacing: "0.02em" }}>Shortcast</span>
          </div>
        </div>
        {/* All four, as taped photos. */}
        <div style={{ position: "absolute", right: 4, top: 6, display: "flex", gap: PHOTO.gap }}>
          {TEAM.map((m, i) => <Photo key={m.name} who={m.name} full={m.full} at={c.team + 4 + i * 4} tilt={TILT[i % TILT.length]} />)}
        </div>
      </div>
    </Shell>
  );
};
