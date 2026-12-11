// The landing's closing scene (web/components/ice-footer.tsx and "The landing's footer" in globals.css): a block of
// pale ice lying in the snow, snow drifted on its top, a crack with trapped air, rime at the rim, a slow glint, and
// someone ice fishing on its bare end. The words on it are a dark ink, because the ice is light.
import type { CSSProperties, ReactNode } from "react";
import { IceFisher } from "./IceFisher";

export const ICE_INK = "#0a1636", ICE_INK_2 = "#14224a";
const NOISE = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='f'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1.4 -.35'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23f)'/%3E%3C/svg%3E\")";

const SnowCap = () => (
  <svg viewBox="0 0 760 50" preserveAspectRatio="none" style={{ position: "absolute", zIndex: 1, top: -34, left: -8, width: "62%", height: 84, filter: "drop-shadow(0 3px 3px rgba(40, 70, 140, 0.28))" }}>
    <defs>
      <linearGradient id="ice-snow-fill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ffffff" /><stop offset="0.55" stopColor="#f1f6ff" /><stop offset="1" stopColor="#d3e1fa" />
      </linearGradient>
    </defs>
    <path fill="url(#ice-snow-fill)" d="M0 36C0 22 10 14 26 12c18-2 26-8 48-8 24 0 30 8 54 7 26-1 34-9 64-8 30 1 36 9 64 9 28 0 36-6 64-5 30 1 36 7 64 7 26 0 36-5 62-4 30 1 38 7 66 7s44-3 72-1c32 2 56 4 96 5 32 1 60 1 80 3v2c-30 1-60 0-92 1-28 1-40 3-64 2-14 0-22 6-32 6s-14-6-32-6c-40 0-70 1-110 0-20 0-26 8-38 9s-14-7-32-8c-40-1-80 1-120 0-26 0-34 6-44 6s-12-5-26-6c-40-1-80 1-114 1-20 0-28 9-42 9-8 0-14-1-14-4Z" />
    <path d="M6 33C30 28 60 30 100 29" stroke="#ffffff" strokeOpacity=".9" strokeWidth="1.2" fill="none" vectorEffect="non-scaling-stroke" />
  </svg>
);

const Flaw = () => (
  <svg viewBox="0 0 260 220" fill="none" style={{ position: "absolute", top: "40%", right: 0, width: 300 }}>
    <path d="M260 84 232 92 214 86 190 106 168 103 144 124 126 122 150 132 172 112 194 116 216 96 236 102 260 96Z" fill="#ffffff" fillOpacity=".1" />
    <g strokeLinecap="round" strokeLinejoin="round">
      <path d="M260 84 232 92 214 86 190 106 168 103 144 124 126 122" stroke="rgba(40,80,160,.22)" strokeWidth="1.4" transform="translate(0 1.4)" />
      <path d="M260 84 232 92 214 86 190 106 168 103 144 124 126 122" stroke="#ffffff" strokeOpacity=".85" strokeWidth=".9" />
      <path d="m214 86-8-22-14-8M190 106l-4 20 8 14" stroke="#ffffff" strokeOpacity=".6" strokeWidth=".7" />
    </g>
    <g stroke="#ffffff" strokeOpacity=".7" strokeWidth=".8" fill="rgba(255,255,255,.14)">
      <circle cx="96" cy="160" r="4.2" /><circle cx="112" cy="146" r="2.6" /><circle cx="84" cy="138" r="1.8" />
      <circle cx="124" cy="170" r="1.6" /><circle cx="70" cy="178" r="2.4" /><circle cx="104" cy="186" r="1.3" />
    </g>
  </svg>
);

/** `t` is seconds since the video began (the fisher and the glint run on it). `sill` is the small print on the frost at the foot. */
export const IceBlock: React.FC<{ t: number; style?: CSSProperties; children?: ReactNode; sill?: ReactNode; fisher?: number }> = ({ t, style, children, sill, fisher = 300 }) => {
  // The glint: every 14 s a soft band of light crosses the block.
  const g = ((t + 12) % 14) / 14;
  const glintX = g < 0.34 ? -120 + (680 * g) / 0.34 : 560;
  const glintO = g < 0.04 ? g / 0.04 : g < 0.3 ? 1 : g < 0.34 ? (0.34 - g) / 0.04 : 0;
  return (
    <div style={{ position: "absolute", borderRadius: 32, color: ICE_INK_2,
      boxShadow: "0 30px 70px -34px rgba(150, 196, 255, 0.6), 0 4px 26px -12px rgba(214, 232, 255, 0.4)", ...style }}>
      <div style={{ position: "absolute", zIndex: -1, left: "6%", right: "6%", bottom: -34, height: 70, filter: "blur(10px)",
        background: "radial-gradient(ellipse at center, rgba(176, 210, 255, 0.5), rgba(176, 210, 255, 0) 70%)" }} />
      <SnowCap />
      <div style={{ position: "absolute", inset: 0, borderRadius: 32, overflow: "hidden", background: "rgba(220, 237, 255, 0.74)",
        backdropFilter: "blur(10px) saturate(1.15)", WebkitBackdropFilter: "blur(10px) saturate(1.15)",
        boxShadow: "inset 0 0 0 1.5px rgba(255,255,255,0.85)", display: "flex", flexDirection: "column" }}>
        <div style={{ position: "absolute", inset: 0, borderRadius: 32, overflow: "hidden",
          background: "linear-gradient(112deg, transparent 14%, rgba(255,255,255,0.18) 20%, transparent 27%, transparent 66%, rgba(255,255,255,0.1) 70%, transparent 75%), radial-gradient(ellipse 72% 90% at 45% 38%, transparent 58%, rgba(238,246,255,0.2) 100%)",
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.95), inset 0 3px 14px -8px rgba(255,255,255,0.9), inset 14px 0 26px -20px rgba(255,255,255,0.7), inset -18px 0 34px -24px rgba(60,110,210,0.5), inset 0 -22px 40px -26px rgba(60,110,210,0.55)" }}>
          <div style={{ position: "absolute", inset: 0, opacity: 0.2, mixBlendMode: "overlay", backgroundImage: NOISE }} />
          <div style={{ position: "absolute", top: "-20%", bottom: "-20%", left: 0, width: "22%", opacity: glintO, transform: `translateX(${glintX.toFixed(1)}%) skewX(-18deg)`,
            background: "linear-gradient(90deg, rgba(255,255,255,0), rgba(255,255,255,0.22) 50%, rgba(255,255,255,0))" }} />
        </div>
        <Flaw />
        <div style={{ position: "relative", flex: 1, minHeight: 0 }}>{children}</div>
        {sill && (
          <div style={{ position: "relative", padding: "18px 56px", color: ICE_INK_2,
            background: "linear-gradient(180deg, rgba(236,244,255,0.34), rgba(236,244,255,0.62))", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.75), 0 -1px 0 rgba(40,80,160,0.14)" }}>{sill}</div>
        )}
      </div>
      {/* The block's top edge is y = 60 of the figure's 150. */}
      <IceFisher t={t} style={{ position: "absolute", zIndex: 2, right: "7%", top: -(fisher * 1.25 * 60) / 150, width: fisher, height: fisher * 1.25 }} />
    </div>
  );
};
