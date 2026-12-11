import { useId } from "react";

// Lumi ("snow" in Finnish): the reindeer who answers questions about the shelf (components/assistant.tsx).
// A friend of Pilvi (mascot.tsx), drawn the same way: soft gradients, a light along the top, dark eyes with a glint,
// and the blue of the logo in Lumi's scarf. Drawn here, no image files. The nose is dark, as a real reindeer's is.
//
// How Lumi moves (`move`): idle sways the head, flicks an ear now and then, blinks and swings the scarf's tail;
// hop adds a small jump every few seconds (the launcher, asking to be clicked); think looks about quickly while an
// answer is on its way; none stands still (the small face beside each answer). Every moving part is `.alive`, so the
// pause switch (components/motion.tsx) and reduced motion stop it. The keyframes ride along in a <style> with an href,
// which React may hoist and share; a second copy now and then is harmless.

export type LumiMove = "idle" | "hop" | "think" | "none";

const KEYFRAMES = `
@keyframes lumi-sway { from { transform: rotate(-4deg) } to { transform: rotate(4deg) } }
@keyframes lumi-ear-l { 0%, 84%, 100% { transform: rotate(0) } 88% { transform: rotate(-20deg) } 92% { transform: rotate(6deg) } 95% { transform: rotate(-4deg) } }
@keyframes lumi-ear-r { 0%, 60%, 76%, 100% { transform: rotate(0) } 64% { transform: rotate(20deg) } 68% { transform: rotate(-6deg) } 71% { transform: rotate(4deg) } }
@keyframes lumi-tail { from { transform: rotate(-6deg) } to { transform: rotate(10deg) } }
@keyframes lumi-hop { 0%, 78%, 100% { transform: translateY(0) } 83% { transform: translateY(-7px) } 88% { transform: translateY(0) } 92% { transform: translateY(-2.5px) } 95% { transform: translateY(0) } }
@keyframes lumi-look { 0%, 100% { transform: translate(0, 0) } 25% { transform: translate(-1.6px, -1px) } 55% { transform: translate(1.8px, -1.2px) } 80% { transform: translate(0.4px, 0.6px) } }
@keyframes lumi-blink { 0%, 92%, 100% { transform: scaleY(1) } 95% { transform: scaleY(0.1) } }
@media (prefers-reduced-motion: reduce) { .lumi .alive { animation: none !important } }
`;

const run = (on: boolean, animation: string, origin: string) =>
  on ? { className: "alive", style: { animation, transformOrigin: origin } } : {};

export function Lumi({ size = 72, move = "idle", title }: { size?: number; move?: LumiMove; title?: string }) {
  const id = useId();
  const on = move !== "none", think = move === "think";
  const antler = "M0 0 C-2 -8 -6 -14 -10 -22 M-4 -9 C-9 -10 -13 -9 -16 -6 M-7 -15 C-5 -19 -2 -21 1 -23";
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}
      className="lumi shrink-0 overflow-visible">
      {on && <style href="lumi-keyframes" precedence="default">{KEYFRAMES}</style>}
      <defs>
        <linearGradient id={`${id}h`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#b9805a" /><stop offset="1" stopColor="#87542f" />
        </linearGradient>
        <linearGradient id={`${id}m`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f6e6cf" /><stop offset="1" stopColor="#e2c49e" />
        </linearGradient>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#9cc4ff" /><stop offset="1" stopColor="#3f6fe0" />
        </linearGradient>
      </defs>
      <g {...run(move === "hop", "lumi-hop 6.5s ease-in-out infinite", "48px 90px")}>
        {/* scarf, the logo's blue; its tail swings */}
        <path d="M30 76 Q48 84 66 76 L67 83 Q48 91 29 83 Z" fill={`url(#${id}s)`} />
        <path {...run(on, `lumi-tail ${think ? "0.9s" : "2.6s"} ease-in-out infinite alternate`, "61px 81px")}
          d="M58 82 L62 95 L68 93 L64 80 Z" fill="#3f6fe0" />
        <g {...run(on, `lumi-sway ${think ? "1.1s" : "4.6s"} ease-in-out infinite alternate`, "48px 78px")}>
          {/* antlers, cream, one branch each way */}
          <g fill="none" stroke="#efdcbc" strokeWidth="4.2" strokeLinecap="round">
            <path d={antler} transform="translate(38 34)" />
            <path d={antler} transform="translate(58 34) scale(-1 1)" />
          </g>
          {/* ears, each flicking on its own beat */}
          <g {...run(on, "lumi-ear-l 5.2s ease-in-out infinite", "33px 45px")}>
            <ellipse cx="25" cy="43" rx="10" ry="4.8" transform="rotate(-24 25 43)" fill="#87542f" />
            <ellipse cx="26" cy="43" rx="6" ry="2.4" transform="rotate(-24 26 43)" fill="#e8b998" />
          </g>
          <g {...run(on, "lumi-ear-r 7.4s ease-in-out infinite", "63px 45px")}>
            <ellipse cx="71" cy="43" rx="10" ry="4.8" transform="rotate(24 71 43)" fill="#87542f" />
            <ellipse cx="70" cy="43" rx="6" ry="2.4" transform="rotate(24 70 43)" fill="#e8b998" />
          </g>
          {/* head and muzzle */}
          <ellipse cx="48" cy="52" rx="21" ry="20" fill={`url(#${id}h)`} />
          <ellipse cx="48" cy="40" rx="13" ry="6" fill="rgba(255,255,255,.16)" />
          <ellipse cx="48" cy="67" rx="15" ry="11.5" fill={`url(#${id}m)`} />
          <path d="M43 33 q5 -5 10 0 q-5 3 -10 0 Z" fill="#e2c49e" />
          {/* cheeks */}
          <circle cx="33" cy="60" r="3.6" fill="rgba(255,128,120,.32)" />
          <circle cx="63" cy="60" r="3.6" fill="rgba(255,128,120,.32)" />
          {/* eyes: they blink, and look about while Lumi thinks */}
          <g {...run(think, "lumi-look 1.6s ease-in-out infinite", "48px 51px")}>
            <g {...run(on, "lumi-blink 5.8s infinite", "48px 51px")}>
              <ellipse cx="40" cy="51" rx="3" ry="4" fill="#0a1230" />
              <ellipse cx="56" cy="51" rx="3" ry="4" fill="#0a1230" />
              <circle cx="41" cy="49.4" r="1" fill="#fff" />
              <circle cx="57" cy="49.4" r="1" fill="#fff" />
            </g>
          </g>
          {/* nose and smile */}
          <ellipse cx="48" cy="63" rx="6.4" ry="4.4" fill="#2b1b16" />
          <ellipse cx="46.2" cy="61.6" rx="2" ry="1.1" fill="rgba(255,255,255,.45)" />
          <path d="M43.5 69.5 q4.5 3.4 9 0" fill="none" stroke="#5a3826" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}
