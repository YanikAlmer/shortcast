// The intro's map (plan: "Part 0"): Paris from above as a grid, and a real A* search on it. The team is called
// A★ in Paris, so the search runs from a ring on the right bank to the tip of the Eiffel Tower on the left bank.
// The Seine blocks it, three bridges are the only way across, and a few dark blocks stand in the way.
//
// The search is run once, when this file loads: eight directions, the straight-line distance as the estimate,
// no cutting of corners, ties broken the same way every time. The scene then replays the order in which the
// cells were opened and closed, so what is on screen is what the algorithm did.
import { C, clamp01 } from "../theme";

export const GOLD = "#ffd35c";
export const COLS = 46, ROWS = 16, CELL = 34;
export const MAP = { w: COLS * CELL, h: ROWS * CELL };

// The Seine: high in the middle, low at both ends. x and y are in cells.
const RIVER = { top: 4.3, depth: 12.5, power: 5 };
const riverY = (x: number) => RIVER.top + RIVER.depth * Math.abs((x - COLS / 2) / (COLS / 2)) ** RIVER.power;
/** The bridges: the columns each one leaves open. */
const BRIDGES: [number, number][] = [[9, 10], [17, 18], [41, 42]];
/** Dark blocks on both banks: [column, row, width, height]. */
const BLOCKS: [number, number, number, number][] = [
  [32, 0, 3, 2], [22, 1, 2, 3], [37, 3, 2, 2], [12, 0, 3, 2], [27, 7, 3, 3], [13, 7, 3, 3], [20, 9, 4, 3], [33, 9, 3, 3], [15, 13, 3, 2], [26, 13, 2, 2], [38, 12, 2, 2],
];
export const START: [number, number] = [42, 1];
/** The goal is the tip of the tower. */
export const GOAL: [number, number] = [8, 8];
/** Kept free of the search: the tower under its tip, and the readout in the corner. */
const TOWER: [number, number, number, number] = [6, 9, 5, 7];
export const READOUT: [number, number, number, number] = [0, 0, 10, 4];

const at = (c: number, r: number) => r * COLS + c;
const RIVER_CELL = 1, BLOCK_CELL = 2, KEPT_CELL = 3;

function buildWalls() {
  const wall = new Uint8Array(COLS * ROWS);
  for (let i = 0; i <= COLS * 40; i++) {
    const x = i / 40, y = riverY(x);
    for (let r = Math.floor(y - 1); r <= Math.floor(y + 1); r++) {
      for (let c = Math.floor(x - 1); c <= Math.floor(x + 1); c++) {
        if (c < 0 || r < 0 || c >= COLS || r >= ROWS) continue;
        if (Math.hypot(c + 0.5 - x, r + 0.5 - y) < 0.62) wall[at(c, r)] = RIVER_CELL;
      }
    }
  }
  for (const [a, b] of BRIDGES) for (let c = a; c <= b; c++) for (let r = 0; r < ROWS; r++) if (wall[at(c, r)] === RIVER_CELL) wall[at(c, r)] = 0;
  for (const [c0, r0, w, h] of BLOCKS) for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) if (!wall[at(c, r)]) wall[at(c, r)] = BLOCK_CELL;
  for (const [c0, r0, w, h] of [TOWER, READOUT]) for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) wall[at(c, r)] = KEPT_CELL;
  return wall;
}

/** A* from START to GOAL. For every cell: the step at which it joined the frontier, and the step at which it was visited. */
function search() {
  const wall = buildWalls();
  const n = COLS * ROWS, EPS = 1e-9;
  const g = new Float64Array(n).fill(Infinity);
  const from = new Int32Array(n).fill(-1), opened = new Int32Array(n).fill(-1), closed = new Int32Array(n).fill(-1), order = new Int32Array(n);
  const h = (i: number) => Math.hypot((i % COLS) - GOAL[0], Math.floor(i / COLS) - GOAL[1]);
  const start = at(...START), goal = at(...GOAL);
  const open = [start];
  let step = 0, seen = 1;
  g[start] = 0;
  opened[start] = 0;
  while (open.length) {
    // The lowest f; among equals the one further along; among those the one found last.
    let best = 0;
    for (let i = 1; i < open.length; i++) {
      const a = open[i], b = open[best], fa = g[a] + h(a), fb = g[b] + h(b);
      if (fa < fb - EPS || (Math.abs(fa - fb) <= EPS && (g[a] > g[b] + EPS || (Math.abs(g[a] - g[b]) <= EPS && order[a] > order[b])))) best = i;
    }
    const cur = open.splice(best, 1)[0];
    closed[cur] = step++;
    if (cur === goal) break;
    const c = cur % COLS, r = Math.floor(cur / COLS);
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const nc = c + dc, nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= COLS || nr >= ROWS) continue;
        const next = at(nc, nr);
        if (wall[next] || closed[next] >= 0) continue;
        if (dr && dc && (wall[at(c + dc, r)] || wall[at(c, r + dr)])) continue;
        const cost = g[cur] + (dr && dc ? Math.SQRT2 : 1);
        if (cost < g[next] - EPS) {
          g[next] = cost;
          from[next] = cur;
          if (opened[next] < 0) {
            opened[next] = step;
            order[next] = seen++;
            open.push(next);
          }
        }
      }
    }
  }
  const path: number[] = [];
  for (let i = goal; i >= 0; i = from[i]) path.unshift(i);
  // The cells the search touched, each with its two steps; a cell it never visited keeps `closed` = -1.
  const cells: { c: number; r: number; opened: number; closed: number }[] = [];
  for (let i = 0; i < n; i++) if (opened[i] >= 0) cells.push({ c: i % COLS, r: Math.floor(i / COLS), opened: opened[i], closed: closed[i] });
  return { steps: step, cells, path: path.map((i) => [((i % COLS) + 0.5) * CELL, (Math.floor(i / COLS) + 0.5) * CELL] as const) };
}

const A = search();

// The gold path as a line through the cell centres, with its length, so a point can travel along it.
const LEGS = A.path.slice(1).map((p, i) => Math.hypot(p[0] - A.path[i][0], p[1] - A.path[i][1]));
const PATH_LEN = LEGS.reduce((a, b) => a + b, 0);
const PATH_D = A.path.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join("");
function pointOnPath(k: number): readonly [number, number] {
  let left = clamp01(k) * PATH_LEN;
  for (let i = 0; i < LEGS.length; i++) {
    if (left <= LEGS[i]) {
      const u = LEGS[i] ? left / LEGS[i] : 0;
      return [A.path[i][0] + (A.path[i + 1][0] - A.path[i][0]) * u, A.path[i][1] + (A.path[i + 1][1] - A.path[i][1]) * u];
    }
    left -= LEGS[i];
  }
  return A.path[A.path.length - 1];
}

// The river as it is drawn: the same curve, left open at the bridges.
const RIVER_PARTS: string[] = (() => {
  const spans: [number, number][] = [];
  let x0 = 0;
  for (const [a, b] of BRIDGES) {
    spans.push([x0, a - 0.12]);
    x0 = b + 1.12;
  }
  spans.push([x0, COLS]);
  return spans.map(([a, b]) => {
    let d = "";
    for (let i = 0; i <= 60; i++) {
      const x = a + ((b - a) * i) / 60, y = riverY(x);
      if (y > ROWS + 1) continue;
      d += `${d ? "L" : "M"}${(x * CELL).toFixed(1)} ${(y * CELL).toFixed(1)}`;
    }
    return d;
  });
})();
// Each bridge: two rails across the gap, along the river's course.
const BRIDGE_RAILS = BRIDGES.map(([a, b]) => {
  const x1 = a - 0.3, x2 = b + 1.3, y1 = riverY(x1), y2 = riverY(x2);
  const len = Math.hypot(x2 - x1, y2 - y1), nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
  return [-0.42, 0.42].map((o) => `M${((x1 + nx * o) * CELL).toFixed(1)} ${((y1 + ny * o) * CELL).toFixed(1)}L${((x2 + nx * o) * CELL).toFixed(1)} ${((y2 + ny * o) * CELL).toFixed(1)}`).join("");
});

/** A classic five-pointed star, its middle at the origin, one point up. */
export const starPath = (r: number) => {
  let d = "";
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2, rr = i % 2 ? r * 0.4 : r;
    d += `${i ? "L" : "M"}${(Math.cos(a) * rr).toFixed(2)} ${(Math.sin(a) * rr).toFixed(2)}`;
  }
  return `${d}Z`;
};
export const Star: React.FC<{ size: number; color?: string; style?: React.CSSProperties }> = ({ size, color = GOLD, style }) => (
  <svg width={size} height={size} viewBox="-10 -10 20 20" style={{ flexShrink: 0, ...style }}>
    <path d={starPath(9.6)} fill={color} strokeLinejoin="round" />
  </svg>
);

// The Eiffel Tower as a line drawing in a box 100 wide and 140 high: the tip at (50, 0), the feet on y = 140.
const TOWER_BOX = { w: TOWER[2] * CELL, h: (TOWER[3] + 0.5) * CELL };
const TOWER_D = (() => {
  const half = (y: number) => 2.6 + 39 * ((y - 12) / 128) ** 2.2;
  const leg = (side: number) => {
    let d = "";
    for (let y = 12; y <= 140; y += 8) d += `${d ? "L" : "M"}${(50 + side * half(y)).toFixed(1)} ${y}`;
    return d;
  };
  const deck = (y: number, extra: number) => `M${(50 - half(y) - extra).toFixed(1)} ${y}H${(50 + half(y) + extra).toFixed(1)}`;
  const inner = (side: number) => `M${50 + side * 12} 104L${50 + side * 4.4} 66`;
  const brace = (y0: number, y1: number) => `M${(50 - half(y0)).toFixed(1)} ${y0}L${(50 + half(y1)).toFixed(1)} ${y1}M${(50 + half(y0)).toFixed(1)} ${y0}L${(50 - half(y1)).toFixed(1)} ${y1}`;
  return [
    "M50 0V12", leg(-1), leg(1),
    deck(104, 3), deck(108, 2), deck(66, 2.5), deck(69, 1.6), deck(24, 2),
    "M22 140Q50 96 78 140", inner(-1), inner(1),
    brace(62, 44), brace(44, 30), "M38 104L50 86L62 104",
  ].join("");
})();

/**
 * The map. `search` is how far the search has got (0 to 1), `path` how much of the gold path is drawn, `star` where
 * the star is along it (below 0: not yet there), `lit` how brightly the tower is lit after the star has landed.
 * `t` is seconds, for the pulse of the start ring.
 */
export const ParisMap: React.FC<{ search: number; path: number; star: number; lit: number; t: number }> = ({ search, path, star, lit, t }) => {
  const step = clamp01(search) * A.steps;
  let openCount = 0, closedCount = 0;
  const found = search >= 1;
  const cells = A.cells.map((cell) => {
    if (cell.opened > step) return null;
    const visited = cell.closed >= 0 && cell.closed < step;
    if (visited) closedCount++; else openCount++;
    // A cell fades in over the step it was reached in, so the wave has a soft edge.
    const k = clamp01(step - (visited ? cell.closed : cell.opened));
    const x = cell.c * CELL + 3, y = cell.r * CELL + 3, s = CELL - 6;
    return visited
      ? <rect key={`${cell.c} ${cell.r}`} x={x} y={y} width={s} height={s} rx={6} fill={C.ice} fillOpacity={0.16 + 0.22 * k} stroke={C.ice} strokeOpacity={0.3} strokeWidth={1} />
      : <rect key={`${cell.c} ${cell.r}`} x={x + 1} y={y + 1} width={s - 2} height={s - 2} rx={6} fill="none" stroke={C.ink} strokeOpacity={0.5 + 0.4 * k} strokeWidth={2} />;
  });
  const [sx, sy] = [(START[0] + 0.5) * CELL, (START[1] + 0.5) * CELL];
  const [gx, gy] = [(GOAL[0] + 0.5) * CELL, (GOAL[1] + 0.5) * CELL];
  const [px, py] = pointOnPath(star);
  const pulse = 0.5 + 0.5 * Math.sin(t * 5);
  const towerInk = lit > 0 ? GOLD : C.ink2;
  return (
    <div style={{ position: "relative", width: MAP.w, height: MAP.h, borderRadius: 14, overflow: "hidden", background: "rgba(4, 8, 30, 0.45)" }}>
      <svg width={MAP.w} height={MAP.h} viewBox={`0 0 ${MAP.w} ${MAP.h}`} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <pattern id="paris-grid" width={CELL} height={CELL} patternUnits="userSpaceOnUse">
            <path d={`M${CELL} 0H0V${CELL}`} fill="none" stroke={C.ice} strokeOpacity="0.1" strokeWidth="1" />
          </pattern>
          <filter id="paris-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        <rect width={MAP.w} height={MAP.h} fill="url(#paris-grid)" />
        {/* The blocks the search has to go around. */}
        {BLOCKS.map(([c, r, w, h]) => (
          <rect key={`${c} ${r}`} x={c * CELL + 3} y={r * CELL + 3} width={w * CELL - 6} height={h * CELL - 6} rx={8} fill="rgba(2, 4, 18, 0.86)" stroke={C.ice} strokeOpacity={0.22} strokeWidth={1.5} />
        ))}
        {cells}
        {/* The Seine, and the three bridges across it. */}
        {RIVER_PARTS.map((d) => <path key={d} d={d} fill="none" stroke="#2f6cf0" strokeWidth={CELL * 1.08} strokeLinecap="butt" strokeLinejoin="round" />)}
        {RIVER_PARTS.map((d) => <path key={d} d={d} fill="none" stroke="#8fc0ff" strokeOpacity={0.75} strokeWidth={3} strokeDasharray="26 22" strokeLinecap="round" />)}
        {BRIDGE_RAILS.map((d) => <path key={d} d={d} fill="none" stroke={C.ink} strokeOpacity={0.85} strokeWidth={3} strokeLinecap="round" />)}
        {/* The shortest path, in gold. */}
        {path > 0 && (
          <path d={PATH_D} fill="none" stroke={GOLD} strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" filter="url(#paris-glow)"
            strokeDasharray={`${(clamp01(path) * PATH_LEN).toFixed(1)} ${(PATH_LEN + 20).toFixed(1)}`} />
        )}
        {/* The start: a ring on the right bank. */}
        <circle cx={sx} cy={sy} r={13 + 5 * pulse} fill="none" stroke={C.ink} strokeOpacity={0.35 * (1 - pulse)} strokeWidth={3} />
        <circle cx={sx} cy={sy} r={11} fill="rgba(4, 8, 30, 0.9)" stroke={C.ink} strokeWidth={4.5} />
        {/* The goal: the tower, dim until the star lands on its tip. */}
        <g transform={`translate(${gx - TOWER_BOX.w / 2} ${gy}) scale(${TOWER_BOX.w / 100} ${TOWER_BOX.h / 140})`}
          opacity={0.6 + 0.4 * lit} filter={lit > 0.02 ? "url(#paris-glow)" : undefined}>
          <path d={TOWER_D} fill="none" stroke={towerInk} strokeWidth={2 + 0.5 * lit} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </g>
        {lit > 0 && lit < 1 && <circle cx={gx} cy={gy} r={18 + 90 * lit} fill="none" stroke={GOLD} strokeOpacity={1 - lit} strokeWidth={5} />}
        {star >= 0 && (
          <g transform={`translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${(star * 432).toFixed(1)}) scale(${(2 + 0.5 * lit * (1 - lit) * 4).toFixed(3)})`} filter="url(#paris-glow)">
            <path d={starPath(10)} fill={GOLD} stroke="#fff4c7" strokeWidth={1} strokeLinejoin="round" />
          </g>
        )}
      </svg>
      {/* The readout, in the corner the search is kept out of. */}
      <div style={{ position: "absolute", left: 8, top: 8, width: READOUT[2] * CELL - 16, height: READOUT[3] * CELL - 16, borderRadius: 12, padding: "9px 16px",
        background: "rgba(4, 8, 30, 0.9)", boxShadow: `inset 0 0 0 1.5px ${C.line2}`, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
        <p className="cap" style={{ margin: 0, fontSize: 22, color: C.ink }}>A* search</p>
        <p className="src" style={{ margin: 0, fontSize: 22, color: C.ink2, whiteSpace: "nowrap" }}>f(n) = g(n) + h(n)</p>
        {found
          ? <p className="cap" style={{ margin: 0, fontSize: 22, color: GOLD }}>Path found</p>
          : <p className="src" style={{ margin: 0, fontSize: 22, color: C.ink, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>open {openCount}, closed {closedCount}</p>}
      </div>
    </div>
  );
};
