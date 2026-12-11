"use client";

import { useSyncExternalStore } from "react";
import { IconPlayerPause, IconPlayerPlay } from "@tabler/icons-react";

// The painting and the forecaster move for as long as the page is open, so the reader gets a switch to hold them still.
// The choice lives on <html data-still> (CSS and the painting both read it) and in localStorage.
const KEY = "shortcast-still";
const EVENT = "shortcast-motion";

export const isStill = () => typeof document !== "undefined" && document.documentElement.dataset.still !== undefined;

/** Called once by the painting when it mounts: bring back the choice made on an earlier visit. */
export function restoreMotionChoice() {
  try {
    if (localStorage.getItem(KEY) === "1") document.documentElement.dataset.still = "";
  } catch { /* private mode: the switch still works for this page */ }
}

export function onMotionChange(fn: () => void) {
  addEventListener(EVENT, fn);
  return () => removeEventListener(EVENT, fn);
}

function toggle() {
  const root = document.documentElement;
  const still = !isStill();
  if (still) root.dataset.still = "";
  else delete root.dataset.still;
  try {
    localStorage.setItem(KEY, still ? "1" : "0");
  } catch { /* see above */ }
  dispatchEvent(new Event(EVENT));
}

export function MotionToggle({ labels, className = "", withText = false }: { labels: { pause: string; play: string }; className?: string; withText?: boolean }) {
  const still = useSyncExternalStore(onMotionChange, isStill, () => false);
  const label = still ? labels.play : labels.pause;
  return (
    <button type="button" onClick={toggle} aria-label={withText ? undefined : label} title={withText ? undefined : label} className={className}>
      {still ? <IconPlayerPlay size={18} aria-hidden="true" /> : <IconPlayerPause size={18} aria-hidden="true" />}
      {withText && label}
    </button>
  );
}
