// One animation frame for the whole page. The painting and the glass in front of it both draw from here, in that
// order, so the glass always bends the frame the painting has just painted. Nothing is scheduled while nobody listens.

type Tick = (ms: number) => void;
const ticks: { fn: Tick; order: number }[] = [];
let raf = 0;

function run(ms: number) {
  raf = 0;
  for (const t of [...ticks]) t.fn(ms);
  if (ticks.length && !raf) raf = requestAnimationFrame(run);
}

/** Calls `fn` on every frame until the returned function is called. Lower `order` draws first. */
export function onFrame(fn: Tick, order = 0) {
  ticks.push({ fn, order });
  ticks.sort((a, b) => a.order - b.order);
  if (!raf) raf = requestAnimationFrame(run);
  return () => {
    const i = ticks.findIndex((t) => t.fn === fn);
    if (i >= 0) ticks.splice(i, 1);
    if (!ticks.length) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };
}
