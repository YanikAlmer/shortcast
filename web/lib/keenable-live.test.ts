import { describe, expect, it } from "vitest";
import { matchesPack, parseBlock, readLine, verifyLines } from "./keenable-live";

// Live Pharmaca Fennica page text as Keenable returns it (3 Dec 2026).
const PAGE = `# KETIPINOR depottabletti 50 mg, 200 mg, 300 mg, 400 mg
### *not_interested*Saatavuushäiriö
Ei saatavilla
KETIPINOR depottabletti
- 50 mg 100 fol 08.12.2025 - 19.04.2027
- 200 mg 100 fol 25.07.2025 - 19.04.2027
- 300 mg 120 kpl 01.01.2025 -
Saatavilla
Saman valmisteen muut pakkaukset
- 25 mg 10 fol, 100 kpl
- 50 mg 100 fol 01.02.2026 - 01.03.2026`;

describe("readLine", () => {
  it("reads strength, size and Finnish dates", () => {
    expect(readLine("- 50 mg 100 fol 08.12.2025 - 19.04.2027")).toEqual({
      strength: "50 mg", size: "100 fol", start: "2025-12-08", end: "2027-04-19", quote: "50 mg 100 fol 08.12.2025 - 19.04.2027",
    });
  });
  it("keeps an open-ended shortage with no end date", () => {
    expect(readLine("300 mg 120 kpl 01.01.2025 -")?.end).toBeNull();
  });
});

describe("verifyLines (R1)", () => {
  it("keeps lines that are on the page and drops invented ones", () => {
    const { kept, rejected } = verifyLines(
      [{ line: "50 mg 100 fol 08.12.2025 - 19.04.2027" }, { line: "50 mg 100 fol 08.12.2025 - 30.06.2026" }, {}],
      PAGE,
    );
    expect(kept.map((k) => k.end)).toEqual(["2027-04-19"]);
    expect(rejected).toHaveLength(2);
  });
  it("rejects a line from outside the not-available block, and a truncated line", () => {
    const { kept } = verifyLines([{ line: "50 mg 100 fol 01.02.2026 - 01.03.2026" }, { line: "50 mg 100 fol 08.12.2025" }], PAGE);
    expect(kept).toHaveLength(0);
  });
  it("tolerates a bullet and spacing differences", () => {
    expect(verifyLines([{ line: "-  200 mg  100 fol 25.07.2025 - 19.04.2027" }], PAGE).kept).toHaveLength(1);
  });
});

describe("parseBlock", () => {
  it("reads only the not-available block", () => {
    expect(parseBlock(PAGE).map((l) => l.strength)).toEqual(["50 mg", "200 mg", "300 mg"]);
  });
});

describe("matchesPack", () => {
  const line = { strength: "50 mg", size: "100 fol" };
  it("needs strength and pack size", () => {
    expect(matchesPack(line, { strength: "50 mg", size_text: "100 fol" })).toBe(true);
    expect(matchesPack(line, { strength: "50 mg", size_text: "30 fol" })).toBe(false);
    expect(matchesPack(line, { strength: "200 mg", size_text: "100 fol" })).toBe(false);
    expect(matchesPack(line, { strength: "50 mg", size_text: null })).toBe(false);
  });
  it("compares numbers, not text", () => {
    expect(matchesPack({ strength: "0,5 mg", size: "28 kpl" }, { strength: "0.50 mg", size_text: "28 tabl" })).toBe(true);
  });
});
