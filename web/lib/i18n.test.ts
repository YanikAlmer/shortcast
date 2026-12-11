import { describe, expect, it } from "vitest";
import { DICTS, fill, LANG_NAMES, LANGS, LOCALE, parseLang, pickLang } from "./i18n";

const leaves = (o: object, path = ""): [string, string][] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [[path + k, v] as [string, string]] : leaves(v, `${path}${k}.`)));
const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

describe("i18n", () => {
  it("every language has every English key with the same placeholders", () => {
    const en = new Map(leaves(DICTS.en));
    for (const lang of LANGS.filter((l) => l !== "en")) {
      const other = new Map(leaves(DICTS[lang]));
      expect([...other.keys()].sort()).toEqual([...en.keys()].sort());
      for (const [k, v] of en) expect(`${lang} ${k}: ${holes(other.get(k)!)}`).toBe(`${lang} ${k}: ${holes(v)}`);
    }
  });

  it("picks the first supported browser language", () => {
    expect(parseLang("fi-FI,fi;q=0.9,en;q=0.8")).toBe("fi");
    // German is a supported language since ARC-64; before, these two returned "sv" and "en".
    expect(parseLang("de-DE,sv;q=0.8,fi;q=0.5")).toBe("de");
    expect(parseLang("de-DE")).toBe("de");
    expect(parseLang("de-CH,de;q=0.9,en;q=0.8")).toBe("de");
    expect(parseLang("it-IT,sv;q=0.8,fi;q=0.5")).toBe("sv");
    expect(parseLang("it-IT")).toBe("en");
    expect(parseLang(null)).toBe("en");
  });

  it("lets a chosen language win over the browser's, and ignores a value that is no language", () => {
    expect(pickLang("de", "fi-FI,fi;q=0.9")).toBe("de");
    expect(pickLang("en", "de-CH")).toBe("en");
    expect(pickLang(undefined, "sv-FI")).toBe("sv");
    expect(pickLang("", "sv-FI")).toBe("sv");
    expect(pickLang("xx", "fi")).toBe("fi");
    expect(pickLang("DE", "fi")).toBe("fi");
    expect(pickLang("toString", null)).toBe("en");
    expect(Object.keys(LANG_NAMES).sort()).toEqual([...LANGS].sort());
  });

  it("writes German for Switzerland: de-CH dates, ss instead of ß, no informal du", () => {
    expect(LOCALE.de).toBe("de-CH");
    for (const [k, v] of leaves(DICTS.de)) {
      expect(v, k).not.toMatch(/ß/);
      expect(v, k).not.toMatch(/\b(?:du|dich|dir|dein\w*)\b/i);
    }
  });

  it("has German, not a copy of the English, for every text of the Swiss pages (ARC-80)", () => {
    // /app/stockup, /app/stockup/<gtin> and /app/rules. A new English key needs its German too; these are the same
    // word in both languages (the rules assistant's example questions are German in every language).
    const same = new Set(["stockup.pathogen.covid", "stockup.pathogen.rsv", "rules.count", "rules.examples.0", "rules.examples.1", "resolver.atc", "resolver.form"]);
    for (const block of ["stockup", "rules", "resolver"] as const) {
      const en = new Map(leaves(DICTS.en[block]));
      for (const [k, v] of leaves(DICTS.de[block])) if (!same.has(`${block}.${k}`)) expect(v, `de ${block}.${k}`).not.toBe(en.get(k));
    }
  });

  it("keeps the Swiss names as they are in German", () => {
    const de = leaves(DICTS.de).map(([, v]) => v).join(" ");
    for (const name of ["BWL", "BAG", "Swissmedic", "CREEM"]) expect(de).toContain(name);
  });

  it("fills placeholders", () => {
    expect(fill("{n} of {m}", { n: 3, m: 10 })).toBe("3 of 10");
  });
});
