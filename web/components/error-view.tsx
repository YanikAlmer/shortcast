"use client";
import { useSyncExternalStore } from "react";
import { ERROR_TEXT } from "@/lib/error-text";
import { LANG_COOKIE, pickLang, type Lang } from "@/lib/i18n";

// What a page shows when it fails to load: a fixed sentence, a retry and the way back to the shelf.
// The thrown error is never shown; Next keeps it in the server log under its digest.

/** The language the app shell was rendered in (its root carries `lang`), else the one chosen with the language switch,
 *  else the browser's own list. */
export function pageLang(): Lang {
  const shell = document.querySelector(".app[lang]")?.getAttribute("lang");
  const chosen = (document.cookie ?? "").split("; ").find((c) => c.startsWith(`${LANG_COOKIE}=`))?.slice(LANG_COOKIE.length + 1);
  return pickLang(shell || chosen, navigator.languages.join(","));
}

const noUpdates = () => () => {};

/** English on the server and while hydrating, then the reader's language: the boundary cannot read the request. */
export function useErrorLang(): Lang {
  return useSyncExternalStore(noUpdates, pageLang, () => "en");
}

export function ErrorView({ lang, retry }: { lang: Lang; retry: () => void }) {
  const t = ERROR_TEXT[lang];
  return (
    <div role="alert" className="panel mx-auto w-full max-w-[520px] p-6 sm:p-7">
      <h1 className="text-xl font-semibold">{t.title}</h1>
      <p className="mt-2 text-ink-2">{t.lead}</p>
      <div className="mt-5 flex flex-wrap gap-2.5">
        <button type="button" className="btn" onClick={() => retry()}>{t.retry}</button>
        {/* A full load, not a client-side move: the router state around a failed render is not to be trusted. */}
        <a href="/app/shelf" className="btn btn-ghost">{t.shelf}</a>
      </div>
    </div>
  );
}
