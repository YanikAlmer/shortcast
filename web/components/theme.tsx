"use client";

import { useEffect, useSyncExternalStore } from "react";
import { IconMoon, IconSun } from "@tabler/icons-react";

// The app has a light and a dark theme (tokens under .app in globals.css). It follows the system unless the
// pharmacist picks one in the account menu; the pick lives on <html data-theme> and in localStorage.
const KEY = "shortcast-theme";
const EVENT = "shortcast-theme";
type Theme = "light" | "dark";

/** Runs before the app paints, so a stored choice never flashes the other theme first. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("${KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

function current(): Theme {
  const picked = document.documentElement.dataset.theme;
  if (picked === "light" || picked === "dark") return picked;
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
function subscribe(fn: () => void) {
  const system = matchMedia("(prefers-color-scheme: light)");
  addEventListener(EVENT, fn);
  system.addEventListener("change", fn);
  return () => {
    removeEventListener(EVENT, fn);
    system.removeEventListener("change", fn);
  };
}
function pick(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch { /* private mode: the choice holds for this page */ }
  dispatchEvent(new Event(EVENT));
}

export function ThemeToggle({ labels, className = "" }: { labels: { light: string; dark: string }; className?: string }) {
  const theme = useSyncExternalStore(subscribe, current, () => "dark" as Theme);
  // Arriving from a public page without a full load, the inline script has not run: bring the choice back here.
  useEffect(() => {
    try {
      const stored = localStorage.getItem(KEY);
      if ((stored === "light" || stored === "dark") && document.documentElement.dataset.theme !== stored) pick(stored);
    } catch { /* nothing stored */ }
  }, []);
  const next: Theme = theme === "dark" ? "light" : "dark";
  return (
    <button type="button" onClick={() => pick(next)} className={className}>
      {next === "light" ? <IconSun size={17} aria-hidden="true" /> : <IconMoon size={17} aria-hidden="true" />}
      {labels[next]}
    </button>
  );
}
