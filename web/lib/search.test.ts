import { describe, expect, it } from "vitest";
import { DICTS, fill, LANGS } from "./i18n";
import { likeEscape, lookupStatus, parseTerm } from "./search";

const line = (lang: (typeof LANGS)[number], q: string, total: number) => {
  const s = lookupStatus(DICTS[lang].site, q, total);
  return fill(s.text, s.vars);
};

describe("likeEscape", () => {
  it.each([
    ["%%", "\\%\\%"],
    ["__", "\\_\\_"],
    ["50%", "50\\%"],
    ["a_b", "a\\_b"],
    ["a\\b", "a\\\\b"],
    ["\\", "\\\\"],
    ["paracetamol", "paracetamol"],
  ])("makes %s literal", (term, want) => expect(likeEscape(term)).toBe(want));
});

describe("parseTerm", () => {
  it("skips a term under two characters", () => {
    expect(parseTerm(" a ")).toBeNull();
  });

  it.each([
    ["58290", "058290"],
    ["8290", "008290"],
    ["058290", "058290"],
    ["123", "123"],
    ["1234567", "1234567"],
  ])("looks up %s as VNR %s", (q, vnr) => expect(parseTerm(q)?.vnr).toBe(vnr));

  it.each([
    ["Burana 400", "Burana", "400"],
    ["Seroquel Prolong 50", "Seroquel Prolong", "50"],
    ["burana 400mg", "burana", "400"],
    ["ibuprofeeni 400 mg", "ibuprofeeni", "400"],
  ])("splits %s into %s and strength %s", (q, base, n) => {
    const s = parseTerm(q)?.strength;
    expect(s?.base).toBe(base);
    expect(s?.re).toBe(`^\\s*${n}([^0-9.]|$)`);
  });

  it("reads a decimal comma as the register's point", () => {
    expect(parseTerm("Xanor 0,5")?.strength?.re).toBe("^\\s*0\\.5([^0-9.]|$)");
  });

  it.each(["400 mg", "200 mg", "100 mg / 25 mg"])("matches strength %s for Burana 400 only when it is 400", (s) => {
    expect(new RegExp(parseTerm("Burana 400")!.strength!.re).test(s)).toBe(s === "400 mg");
  });

  it.each(["50 mg", " 50 mg", "50", "50 mg/ml"])("matches %s for 50", (s) => {
    expect(new RegExp(parseTerm("Seroquel Prolong 50")!.strength!.re).test(s)).toBe(true);
  });

  it.each(["500 mg", "5 mg", "50.5 mg", "150 mg"])("does not match %s for 50", (s) => {
    expect(new RegExp(parseTerm("Seroquel Prolong 50")!.strength!.re).test(s)).toBe(false);
  });

  it.each(["parasetamoli", "58290", "50%", "a 4", "B12"])("leaves %s without a strength", (q) => {
    expect(parseTerm(q)?.strength).toBeNull();
  });
});

describe("lookupStatus", () => {
  it("says one pack in the singular, in every language", () => {
    expect(line("en", "384498", 1)).toBe("1 pack matches “384498”");
    expect(line("fi", "384498", 1)).toBe("1 pakkaus haulla ”384498”");
    expect(line("sv", "384498", 1)).toBe("1 förpackning för ”384498”");
    expect(line("de", "384498", 1)).toBe("1 Packung passt zu «384498»");
  });

  it("says the true total in the plural", () => {
    expect(line("en", "paracetamol", 83)).toBe("83 packs match “paracetamol”");
    expect(line("de", "paracetamol", 83)).toBe("83 Packungen passen zu «paracetamol»");
  });

  it("asks for two characters instead of saying nothing matches", () => {
    for (const lang of LANGS) expect(line(lang, "a", 0)).toBe(DICTS[lang].site.lookupTooShort);
    expect(line("en", "a", 0)).toBe("Type at least two characters to search.");
  });

  it("says nothing matches when a real search found nothing", () => {
    expect(line("en", "zzzz", 0)).toBe("Nothing on the market matches “zzzz”.");
  });

  it("gives /app/find a singular too", () => {
    for (const lang of LANGS) {
      const f = DICTS[lang].w.find;
      expect(fill(f.countOne, { q: "x" })).toMatch(/^1 /);
      expect(f.countOne).not.toBe(f.count);
    }
  });
});
