import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import AppError from "@/app/app/error";
import GlobalError from "@/app/global-error";
import { ErrorView, pageLang } from "@/components/error-view";
import { ERROR_TEXT } from "./error-text";
import { DICTS, LANGS } from "./i18n";

// The error pages as the server renders them (ARC-126). No page or component test exists in this repo, so these
// render the components to HTML with react-dom/server; the browser side (the retry click) is not covered.

const thrown = new Error("Keenable /v1/fetch 502: <html>upstream</html> or connect ETIMEDOUT db.example.supabase.co:5432");
const retry = () => {};

describe("error pages", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("/app error: fixed text, a retry button and the shelf link, never the error's own text", () => {
    const html = renderToStaticMarkup(createElement(AppError, { error: thrown, retry }));
    expect(html).toContain(ERROR_TEXT.en.title);
    expect(html).toMatch(new RegExp(`<button type="button" class="btn">${ERROR_TEXT.en.retry}</button>`));
    expect(html).toContain(`<a href="/app/shelf" class="btn btn-ghost">${ERROR_TEXT.en.shelf}</a>`);
    for (const leak of ["Keenable", "ETIMEDOUT", "supabase", "upstream", "502"]) expect(html).not.toContain(leak);
  });

  it("global error: its own document, same content, no error text", () => {
    const html = renderToStaticMarkup(createElement(GlobalError, { error: thrown, retry }));
    expect(html).toMatch(/^<html lang="en"[^>]*>.*<body[^>]*>.*<\/body><\/html>$/);
    expect(html).toContain(ERROR_TEXT.en.retry);
    expect(html).toContain('href="/app/shelf"');
    expect(html).not.toContain("ETIMEDOUT");
  });

  it("speaks each of the four languages", () => {
    for (const lang of LANGS) {
      const html = renderToStaticMarkup(createElement(ErrorView, { lang, retry }));
      for (const text of Object.values(DICTS[lang].error)) expect(html).toContain(text);
    }
    expect(new Set(LANGS.map((l) => ERROR_TEXT[l].retry)).size).toBe(4);
  });

  it("takes the language of the app shell, else the one chosen with the language switch, else the browser's", () => {
    const shell = (lang: string | null, cookie = "") => ({ cookie, querySelector: () => (lang ? { getAttribute: () => lang } : null) });
    vi.stubGlobal("navigator", { languages: ["sv-FI", "en"] });
    vi.stubGlobal("document", shell("de"));
    expect(pageLang()).toBe("de");
    vi.stubGlobal("document", shell("de", "shortcast_lang=fi"));
    expect(pageLang()).toBe("de");
    vi.stubGlobal("document", shell(null, "theme=dark; shortcast_lang=fi"));
    expect(pageLang()).toBe("fi");
    vi.stubGlobal("document", shell(null, "shortcast_lang=xx"));
    expect(pageLang()).toBe("sv");
    vi.stubGlobal("document", shell(null));
    expect(pageLang()).toBe("sv");
    vi.stubGlobal("navigator", { languages: ["it-IT"] });
    expect(pageLang()).toBe("en");
  });
});
