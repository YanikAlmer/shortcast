"use client";

import { setScenery, useScenery } from "@/components/scene/scenery";
import { SCENERIES, type Scenery } from "@/lib/scenery";

// The landing's scenery switch: two small flags in the nav capsule. The pressed one is marked by aria-pressed and a
// ring, not by colour alone. Each flag is a 44 px tall, 30 px wide target (the nav
// capsule is tight once scrolled); the round flag inside is drawn, not an emoji, so it looks
// the same on every system.
function Flag({ c }: { c: Scenery }) {
  return c === "fi" ? (
    <svg viewBox="0 0 18 11" aria-hidden="true" className="h-full w-full" preserveAspectRatio="xMidYMid slice">
      <rect width="18" height="11" fill="#fff" />
      <rect x="5" width="3" height="11" fill="#003580" />
      <rect y="4" width="18" height="3" fill="#003580" />
    </svg>
  ) : (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="h-full w-full">
      <rect width="32" height="32" fill="#da291c" />
      <path d="M13 6h6v7h7v6h-7v7h-6v-7H6v-6h7z" fill="#fff" />
    </svg>
  );
}

export function ScenerySwitch({ initial, names, className = "" }: { initial: Scenery; names: Record<Scenery, string>; className?: string }) {
  const now = useScenery(initial);
  return (
    <div className={`items-center ${className}`}>
      {SCENERIES.map((c) => (
        <button key={c} type="button" aria-pressed={c === now} aria-label={names[c]} title={names[c]} onClick={() => setScenery(c)}
          className="group flex h-11 w-[30px] cursor-pointer items-center justify-center rounded-full">
          <span className={`block size-5 overflow-hidden rounded-full transition-[box-shadow,opacity] duration-200 ${c === now
            ? "opacity-100 shadow-[0_0_0_2px_var(--ink,#fff)]" : "opacity-60 shadow-[0_0_0_1px_rgba(255,255,255,.35)] group-hover:opacity-90"}`}>
            <Flag c={c} />
          </span>
        </button>
      ))}
    </div>
  );
}
