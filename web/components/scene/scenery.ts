"use client";

import { useSyncExternalStore } from "react";
import { SCENERY_COOKIE, type Scenery } from "@/lib/scenery";

// The scenery the visitor picked on this page view, shared by the switch and the painting. The server renders the
// cookie's choice; a click changes it here at once (the painting cross-fades, no round trip) and in the cookie.
let now: Scenery | null = null;
const subs = new Set<() => void>();

export function setScenery(s: Scenery) {
  if (s === now) return;
  now = s;
  document.cookie = `${SCENERY_COOKIE}=${s}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  subs.forEach((f) => f());
}

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/**
 * The scenery on show: the server's `initial` until the visitor picks one. Without `initial` (a page that offers no
 * switch) it is always Finland, so a choice made on the landing does not follow the visitor around the site.
 */
export function useScenery(initial?: Scenery): Scenery {
  return useSyncExternalStore(subscribe, () => (initial ? now ?? initial : "fi"), () => initial ?? "fi");
}
