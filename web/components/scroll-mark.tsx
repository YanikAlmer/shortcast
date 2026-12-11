"use client";

import { useEffect, useRef } from "react";

/** An invisible strip at the top of the page: while it is out of view, <html data-scrolled> is set and the glass nav draws itself together. */
export function ScrollMark() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) delete root.dataset.scrolled;
      else root.dataset.scrolled = "";
    });
    io.observe(el);
    return () => {
      io.disconnect();
      delete root.dataset.scrolled;
    };
  }, []);
  return <div ref={ref} aria-hidden="true" className="pointer-events-none absolute top-0 left-0 h-20 w-px" />;
}
