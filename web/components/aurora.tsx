import { useId } from "react";

// Northern lights behind Lumi's conversation (components/assistant.tsx): three curtains in the night's aurora colours
// (--aurora-1..3, set by .ins-night), each brightest along its wavy lower edge and fading upwards, streaked with rays,
// over a few faint stars. They hang in the top part of the panel, so the answers below read on plain night glass.
// The curtains drift and pulse slowly; every moving part is `.alive`, so the pause switch and reduced motion stop them.

const KEYFRAMES = `
@keyframes aurora-drift { from { transform: translateX(-7%) } to { transform: translateX(7%) } }
@keyframes aurora-sway { from { transform: skewX(-7deg) scaleY(.92) } to { transform: skewX(6deg) scaleY(1.08) } }
@keyframes aurora-pulse { from { opacity: .5 } to { opacity: 1 } }
@keyframes aurora-twinkle { 0%, 100% { opacity: .2 } 50% { opacity: .85 } }
@media (prefers-reduced-motion: reduce) { .aurora .alive { animation: none !important } }
`;

const CURTAINS = [
  { d: "M-60 250 C40 190 120 280 220 215 S360 160 460 220 L460 20 L-60 60 Z", from: "var(--aurora-1)", to: "var(--aurora-2)", drift: "23s", sway: "11s", pulse: "6.5s", op: 1 },
  { d: "M-60 170 C60 130 150 200 250 150 S390 100 460 140 L460 -20 L-60 -10 Z", from: "var(--aurora-2)", to: "var(--aurora-3)", drift: "29s", sway: "14s", pulse: "8.5s", op: 0.6 },
  { d: "M-60 120 C80 90 170 140 280 100 S400 70 460 90 L460 -40 L-60 -40 Z", from: "var(--aurora-3)", to: "var(--aurora-3)", drift: "35s", sway: "17s", pulse: "10s", op: 0.42 },
];

const STARS = [[34, 28, 0.9], [92, 64, 0.6], [150, 20, 0.7], [212, 52, 1], [268, 18, 0.6], [318, 70, 0.8], [368, 34, 0.7], [58, 108, 0.5], [244, 96, 0.5], [386, 112, 0.6], [128, 124, 0.45], [300, 140, 0.5]];

const anim = (animation: string, origin = "200px 260px") => ({ className: "alive", style: { animation, transformOrigin: origin } });

export function Aurora({ className = "" }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 400 600" preserveAspectRatio="xMidYMin slice" aria-hidden="true" className={`aurora pointer-events-none ${className}`}>
      <style href="aurora-keyframes" precedence="default">{KEYFRAMES}</style>
      <defs>
        {CURTAINS.map((c, i) => (
          <linearGradient key={i} id={`${id}g${i}`} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" stopColor={c.from} stopOpacity="0" />
            <stop offset=".05" stopColor={c.from} stopOpacity="1" />
            <stop offset=".45" stopColor={c.to} stopOpacity=".6" />
            <stop offset="1" stopColor={c.to} stopOpacity="0" />
          </linearGradient>
        ))}
        {/* rays: thin upright streaks, as a mask over the glowing curtains */}
        <pattern id={`${id}r`} width="23" height="600" patternUnits="userSpaceOnUse">
          <rect width="23" height="600" fill="#fff" fillOpacity=".66" />
          <rect x="2" width="3" height="600" fill="#fff" />
          <rect x="9" width="1.5" height="600" fill="#fff" fillOpacity=".9" />
          <rect x="14" width="4" height="600" fill="#fff" />
          <rect x="20.5" width="1" height="600" fill="#fff" fillOpacity=".85" />
        </pattern>
        {/* softened sideways, so the rays read as light and not as stripes */}
        <filter id={`${id}rs`} x="-5%" y="0" width="110%" height="100%"><feGaussianBlur stdDeviation="1.4 0" /></filter>
        <mask id={`${id}m`} maskUnits="userSpaceOnUse" x="-100" y="-100" width="600" height="800">
          <rect x="-100" y="-100" width="600" height="800" fill={`url(#${id}r)`} filter={`url(#${id}rs)`} />
        </mask>
        <filter id={`${id}h`} x="-30%" y="-50%" width="160%" height="200%"><feGaussianBlur stdDeviation="20" /></filter>
        <filter id={`${id}b`} x="-20%" y="-30%" width="140%" height="160%"><feGaussianBlur stdDeviation="7" /></filter>
        {/* the night under the lights: a little deeper at the top, open below */}
        <linearGradient id={`${id}n`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#060b2a" stopOpacity=".55" />
          <stop offset=".5" stopColor="#060b2a" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="400" height="600" fill={`url(#${id}n)`} />
      {STARS.map(([x, y, r], i) => (
        <circle key={i} cx={x} cy={y} r={r} fill="#fff" {...(i % 3 === 0 ? anim(`aurora-twinkle ${3 + (i % 4)}s ease-in-out ${i * 0.4}s infinite`, `${x}px ${y}px`) : { opacity: 0.5 })} />
      ))}
      {/* the halo: the same curtains, blurred wide and without rays */}
      <g opacity=".45" transform="translate(0 -36)" style={{ mixBlendMode: "screen" }}>
        {CURTAINS.map((c, i) => (
          <g key={i} {...anim(`aurora-drift ${c.drift} ease-in-out infinite alternate`)}>
            <path d={c.d} fill={`url(#${id}g${i})`} opacity={c.op} filter={`url(#${id}h)`} />
          </g>
        ))}
      </g>
      <g mask={`url(#${id}m)`} style={{ mixBlendMode: "screen" }}>
        <g transform="translate(0 -36)">
        {CURTAINS.map((c, i) => (
          <g key={i} {...anim(`aurora-drift ${c.drift} ease-in-out infinite alternate`)}>
            <g {...anim(`aurora-sway ${c.sway} ease-in-out infinite alternate`)}>
              <g {...anim(`aurora-pulse ${c.pulse} ease-in-out infinite alternate`)}>
                <path d={c.d} fill={`url(#${id}g${i})`} opacity={c.op} filter={`url(#${id}b)`} />
              </g>
            </g>
          </g>
        ))}
        </g>
      </g>
    </svg>
  );
}
