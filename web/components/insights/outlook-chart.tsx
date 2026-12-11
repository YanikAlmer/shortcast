"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { OutlookPoint } from "@/lib/outlook";

// Today's shortages, week by week (lib/outlook.ts): Fimea's line (every announced date holds) and ours (the slip
// forecast), with its 95% range. Hand-written SVG drawn at the box's real width, so type stays at its size on a phone.
// `aurora`: the range is a glowing ribbon with curtains of light rising from Fimea's line to it (design A).
// `plain`: the same marks, flat, for the frost (design C). Hover or touch shows one week; a table carries the same numbers.

export type OutlookWords = { fimea: string; ours: string; band: string; now: string; wk: string; caption: string };

const H = { aurora: 300, plain: 230 };

export function OutlookChart({ points, words, locale, look = "aurora", height }: {
  points: OutlookPoint[]; words: OutlookWords; locale: string; look?: "aurora" | "plain"; height?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(720);
  const [hover, setHover] = useState<number | null>(null);
  const uid = useId().replace(/:/g, "");
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const h = height ?? H[look];
  const narrow = w < 520;
  const m = { l: narrow ? 34 : 44, r: narrow ? 40 : 52, t: 14, b: 28 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const max = Math.max(...points.map((p) => p.hi), 1);
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const x = (i: number) => m.l + (i / (points.length - 1)) * iw;
  const y = (v: number) => m.t + ih - (v / top) * ih;
  const line = (f: (p: OutlookPoint) => number) => points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(f(p)).toFixed(1)}`).join("");
  const area = (hi: (p: OutlookPoint) => number, lo: (p: OutlookPoint) => number) =>
    `${line(hi)}${[...points].reverse().map((p, j) => `L${x(points.length - 1 - j).toFixed(1)},${y(lo(p)).toFixed(1)}`).join("")}Z`;
  const fmt = (n: number) => Math.round(n).toLocaleString(locale);
  const date = (s: string) => new Date(s).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
  const every = narrow ? 4 : 2;
  const last = points[points.length - 1];
  const aurora = look === "aurora";
  const c1 = "var(--aurora-1)", c2 = "var(--aurora-2)", c3 = "var(--aurora-3)";
  const rays = aurora ? Array.from({ length: Math.floor(iw / 7) }, (_, i) => i) : [];

  const pick = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const i = Math.round(((clientX - r.left - m.l) / iw) * (points.length - 1));
    setHover(Math.min(points.length - 1, Math.max(0, i)));
  };
  const hp = hover != null ? points[hover] : null;

  return (
    <figure className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-ink-2">
        <span className="inline-flex items-center gap-2"><svg width="22" height="8" aria-hidden="true"><line x1="1" x2="21" y1="4" y2="4" stroke={c1} strokeWidth="2.5" strokeLinecap="round" /></svg>{words.ours}</span>
        <span className="inline-flex items-center gap-2"><svg width="22" height="10" aria-hidden="true"><rect x="1" y="1" width="20" height="8" rx="3" fill={c2} opacity=".35" /></svg>{words.band}</span>
        <span className="inline-flex items-center gap-2"><svg width="22" height="8" aria-hidden="true"><line x1="1" x2="21" y1="4" y2="4" stroke="var(--ink-2)" strokeWidth="1.6" strokeDasharray="4 3" /></svg>{words.fimea}</span>
      </div>
      <div ref={box} className="relative touch-pan-y select-none" style={{ height: h }}
        onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setHover(null)}>
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={words.caption} className="block max-w-full overflow-visible">
          <defs>
            <linearGradient id={`band${uid}`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor={c1} /><stop offset=".55" stopColor={c2} /><stop offset="1" stopColor={c3} />
            </linearGradient>
            <linearGradient id={`ray${uid}`} x1="0" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor={c1} stopOpacity=".05" /><stop offset=".5" stopColor={c1} stopOpacity=".55" /><stop offset=".78" stopColor={c3} stopOpacity=".55" /><stop offset="1" stopColor={c3} stopOpacity="0" />
            </linearGradient>
                        {aurora && <filter id={`glow${uid}`} x="-10%" y="-60%" width="120%" height="220%"><feGaussianBlur stdDeviation="7" /></filter>}
            {aurora && <filter id={`soft${uid}`} x="-5%" y="-20%" width="110%" height="140%"><feGaussianBlur stdDeviation="1.4" /></filter>}
          </defs>

          {ticks.map((v) => (
            <g key={v}>
              <line x1={m.l} x2={w - m.r} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeWidth="1" />
              <text x={m.l - 8} y={y(v) + 4} textAnchor="end" className="tnum" fontSize="11" fill="var(--ink-3)">{fmt(v)}</text>
            </g>
          ))}
          {points.map((p, i) => i % every === 0 && (
            <text key={p.week} x={x(i)} y={h - 8} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fontSize="11" fill="var(--ink-3)" className="tnum">
              {i === 0 ? words.now : date(p.date)}
            </text>
          ))}

          {/* What we expect beyond Fimea's dates: curtains of light rise from Fimea's line through our range and fade
              above it. Thin rects, not lines: a gradient needs a box with width. */}
          {aurora ? (
            <g className="ins-drift" filter={`url(#soft${uid})`}>
              {rays.map((i) => {
                const px = m.l + i * 7 + 3, f = (px - m.l) / iw * (points.length - 1), k = Math.min(points.length - 2, Math.floor(f)), u = f - k;
                const at = (g: (p: OutlookPoint) => number) => g(points[k]) * (1 - u) + g(points[k + 1]) * u;
                const lift = 26 + 22 * Math.abs(Math.sin(i * 0.9));
                const r1 = (v: number) => Math.round(v * 10) / 10;
                const y0 = r1(y(at((p) => p.hi)) - lift), y1 = r1(y(at((p) => p.fimea)));
                return <rect key={i} x={px} y={y0} width={i % 3 === 0 ? 2.4 : 1.3} height={r1(Math.max(0, y1 - y0))} fill={`url(#ray${uid})`}
                  opacity={Math.round((0.45 + 0.55 * Math.abs(Math.sin(i * 1.7))) * 100) / 100} />;
              })}
            </g>
          ) : (
            <path d={area((p) => p.expected, (p) => p.fimea)} fill="var(--aurora-2)" opacity=".08" />
          )}
          {aurora && <path d={area((p) => p.hi, (p) => p.lo)} fill={`url(#band${uid})`} filter={`url(#glow${uid})`} className="ins-breathe" opacity=".9" />}
          <path d={area((p) => p.hi, (p) => p.lo)} fill={aurora ? `url(#band${uid})` : "var(--aurora-2)"} opacity={aurora ? 0.55 : 0.22} className="ins-fade" />
          <path d={line((p) => p.fimea)} fill="none" stroke="var(--ink-2)" strokeWidth="1.6" strokeDasharray="5 4" className="ins-fade" />
          {aurora && <path d={line((p) => p.expected)} fill="none" stroke={c1} strokeWidth="6" opacity=".35" filter={`url(#glow${uid})`} />}
          <path d={line((p) => p.expected)} fill="none" stroke={aurora ? c1 : "var(--aurora-2)"} strokeWidth="2.4" strokeLinecap="round" pathLength={1200} style={{ ["--len" as string]: 1200 }} className="ins-draw" />

          <text x={w - m.r + 6} y={y(last.expected) + 4} fontSize="12" fontWeight="700" fill="var(--ink)" className="tnum">{fmt(last.expected)}</text>
          <text x={w - m.r + 6} y={Math.max(y(last.fimea) + 4, y(last.expected) + 18)} fontSize="12" fill="var(--ink-2)" className="tnum">{fmt(last.fimea)}</text>

          {hp && hover != null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={m.t + ih} stroke="var(--ink-2)" strokeWidth="1" />
              <circle cx={x(hover)} cy={y(hp.expected)} r="5" fill={aurora ? c1 : "var(--aurora-2)"} stroke="var(--surface)" strokeWidth="2" />
              <circle cx={x(hover)} cy={y(hp.fimea)} r="4" fill="var(--ink-2)" stroke="var(--surface)" strokeWidth="2" />
            </g>
          )}
        </svg>
        {hp && hover != null && (
          <div className="pointer-events-none absolute top-1 z-10 min-w-[170px] rounded-[12px] bg-surface p-3 text-[13px] shadow-[0_12px_32px_-12px_rgba(3,6,20,.5),inset_0_0_0_1px_var(--line-2)]"
            style={x(hover) > w / 2 ? { right: w - x(hover) + 12 } : { left: x(hover) + 12 }}>
            <p className="font-semibold">{hover === 0 ? words.now : `${words.wk.replace("{n}", String(hover))} · ${date(hp.date)}`}</p>
            <p className="tnum mt-1 flex justify-between gap-4"><span className="text-ink-2">{words.ours}</span><b>{fmt(hp.expected)}</b></p>
            <p className="tnum flex justify-between gap-4"><span className="text-ink-2">{words.band}</span><span>{fmt(hp.lo)}–{fmt(hp.hi)}</span></p>
            <p className="tnum flex justify-between gap-4"><span className="text-ink-2">{words.fimea}</span><span>{fmt(hp.fimea)}</span></p>
          </div>
        )}
      </div>
      <figcaption className="mt-2 text-[12.5px] text-ink-3">{words.caption}</figcaption>
      <table className="sr-only">
        <thead><tr><th>Week</th><th>{words.ours}</th><th>{words.band}</th><th>{words.fimea}</th></tr></thead>
        <tbody>{points.map((p) => <tr key={p.week}><td>{date(p.date)}</td><td>{fmt(p.expected)}</td><td>{fmt(p.lo)}–{fmt(p.hi)}</td><td>{fmt(p.fimea)}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}

function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
