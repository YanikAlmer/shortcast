import Link from "next/link";
import type { ReactNode } from "react";
import { GlassCard } from "@/components/liquid-glass/glass-card";
import type { GlassOptics } from "@/components/liquid-glass/glass-layer";
import { IceFisher } from "@/components/ice-fisher";
import { LogoMark } from "@/components/ui";

// The landing ends on a block of ice lying in the snow at the foot of the painting (documented props of the
// liquid-glass kit): pale blue-white glass, clear enough in its core that the village bends through it, frosted
// harder at the rim where it bends further than the other cards and splits a little colour, with a bright line
// inside the edge like light caught on a cut face. The tint is light, so the glass reports a light tone and the
// words on it are a dark ink. The rest of the ice (snow on top, frost at the foot, a crack with trapped air, a
// slow glint, someone ice fishing in components/ice-fisher.tsx) is CSS and SVG in globals.css under "The landing's footer".
export const ICE_GLASS: GlassOptics = {
  tintColor: "#dceeff",
  borderColor: "#ffffff",
  borderAlpha: 0.85,
  borderWidth: 1.3,
  outlineColor: "#6f93d6",
  outlineAlpha: 0.35,
  outlineWidth: 0.6,
  frostEdge: 2.4,
  saturation: 0.95,
  refraction: 1.5,
  bendDepth: 0.8,
  bendCurve: 9,
  dispersion: 0.35,
};
/** How much of the ice tint covers the backdrop (0–1) and how hard it frosts (px). */
export const ICE_TINT = 0.62;
export const ICE_BLUR = 5;

/** A drift of snow along the left of the block's top, thinning out towards the middle. */
function SnowCap() {
  return (
    <svg aria-hidden="true" className="ice-snow" viewBox="0 0 760 50" preserveAspectRatio="none">
      <defs>
        <linearGradient id="ice-snow-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.55" stopColor="#f1f6ff" />
          <stop offset="1" stopColor="#d3e1fa" />
        </linearGradient>
      </defs>
      {/* The block's top edge is y = 20: the drift stands above it, and its lip hangs a little over the face. */}
      <path
        fill="url(#ice-snow-fill)"
        d="M0 36C0 22 10 14 26 12c18-2 26-8 48-8 24 0 30 8 54 7 26-1 34-9 64-8 30 1 36 9 64 9 28 0 36-6 64-5 30 1 36 7 64 7 26 0 36-5 62-4 30 1 38 7 66 7s44-3 72-1c32 2 56 4 96 5 32 1 60 1 80 3v2c-30 1-60 0-92 1-28 1-40 3-64 2-14 0-22 6-32 6s-14-6-32-6c-40 0-70 1-110 0-20 0-26 8-38 9s-14-7-32-8c-40-1-80 1-120 0-26 0-34 6-44 6s-12-5-26-6c-40-1-80 1-114 1-20 0-28 9-42 9-8 0-14-1-14-4Z"
      />
      <path d="M6 33C30 28 60 30 100 29" stroke="#ffffff" strokeOpacity=".9" strokeWidth="1.2" fill="none" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** A hairline crack running in from the right edge, and a few bubbles of air frozen in the block. */
function Flaw() {
  return (
    <svg aria-hidden="true" className="ice-flaw" viewBox="0 0 260 220" fill="none">
      {/* The fracture plane: a sheet of light between the crack and its shadow. */}
      <path d="M260 84 232 92 214 86 190 106 168 103 144 124 126 122 150 132 172 112 194 116 216 96 236 102 260 96Z" fill="#ffffff" fillOpacity=".1" />
      <g strokeLinecap="round" strokeLinejoin="round">
        <path d="M260 84 232 92 214 86 190 106 168 103 144 124 126 122" stroke="rgba(40,80,160,.22)" strokeWidth="1.4" transform="translate(0 1.4)" />
        <path d="M260 84 232 92 214 86 190 106 168 103 144 124 126 122" stroke="#ffffff" strokeOpacity=".85" strokeWidth=".9" />
        <path d="m214 86-8-22-14-8M190 106l-4 20 8 14" stroke="#ffffff" strokeOpacity=".6" strokeWidth=".7" />
      </g>
      <g stroke="#ffffff" strokeOpacity=".7" strokeWidth=".8" fill="rgba(255,255,255,.14)">
        <circle cx="96" cy="160" r="4.2" />
        <circle cx="112" cy="146" r="2.6" />
        <circle cx="84" cy="138" r="1.8" />
        <circle cx="124" cy="170" r="1.6" />
        <circle cx="70" cy="178" r="2.4" />
        <circle cx="104" cy="186" r="1.3" />
      </g>
      <g fill="#ffffff" fillOpacity=".9">
        <circle cx="94.6" cy="158.4" r="1.1" />
        <circle cx="111.2" cy="145.1" r=".7" />
        <circle cx="69.2" cy="177" r=".6" />
      </g>
    </svg>
  );
}

/** The closing scene: `close` is the last word and action, `children` the small print, which sits on the frost at the foot. */
export function IceFooter({ close, children, className = "" }: { close: ReactNode; children: ReactNode; className?: string }) {
  return (
    <footer className={`ice-footer ${className}`}>
      <SnowCap />
      <GlassCard className="ice-slab rounded-[28px]" blur={ICE_BLUR} tint={ICE_TINT} optics={ICE_GLASS}>
        {/* Over the glass, under the words: the block's thickness, rime at the rim and a slow glint. */}
        <span aria-hidden="true" className="ice-rime" />
        <Flaw />
        <div className="relative px-6 pt-12 pb-10 sm:px-10 sm:pt-16 lg:px-14 lg:pt-20 lg:pb-14">
          <Link href="/" className="inline-flex min-h-11 items-center gap-3 text-ink">
            <LogoMark size={40} />
            <span translate="no" className="display text-[32px] tracking-[0.02em] sm:text-[38px]">Shortcast</span>
          </Link>
          {close}
        </div>
        <div className="ice-sill relative flex flex-col gap-1 px-6 py-5 text-[13px] leading-relaxed text-ink-2 sm:px-10 lg:flex-row lg:items-end lg:justify-between lg:gap-8 lg:px-14">
          {children}
        </div>
      </GlassCard>
      <IceFisher />
    </footer>
  );
}
