import { describe, expect, it } from "vitest";
import { outlookOf } from "./outlook";

const today = new Date("2026-12-03T00:00:00Z");

describe("outlookOf", () => {
  it("starts at today's count and follows announced dates and slip chances", () => {
    const rows = [
      { end: "2026-12-12", p: 0.5, eis: "2027-01-20" }, // ends in week 2, may slip to week 7
      { end: "2027-06-01", p: 0.2, eis: "2027-12-01" }, // short all 12 weeks
      { end: null, p: null, eis: null },               // no date: stays short
      { end: "2026-11-01", p: null, eis: null },        // past its date, still short
    ];
    const o = outlookOf(rows, today);
    expect(o).toHaveLength(13);
    expect(o[0]).toMatchObject({ week: 0, date: "2026-12-03", fimea: 4, expected: 4 });
    // Week 2: Fimea counts the first as back and the overdue one as gone; we keep half a chance and the overdue one.
    expect(o[2].fimea).toBe(2);
    expect(o[2].expected).toBeCloseTo(3.5);
    expect(o[2].hi).toBeGreaterThan(3.5);
    expect(o[2].lo).toBeGreaterThanOrEqual(o[2].fimea);
    // Week 8: past the date it would come back even if it slips.
    expect(o[8].expected).toBe(3);
  });
});
