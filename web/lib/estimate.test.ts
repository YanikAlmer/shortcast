import { describe, expect, it } from "vitest";
import { durationAction } from "./duration";
import { inEpisode, slipState } from "./estimate";
import { READINGS, SLIPS, TODAY } from "./estimate.fixtures";

const state = (c: (typeof SLIPS)[number]) => slipState({ abstained: c.abstained, officialEnd: c.officialEnd, asOf: c.asOf }, c.shortageEnd, c.today);
const of = (pack: string) => SLIPS.find((c) => c.pack === pack)!;

// The action the pack page picks: our date only when the row still holds, else Fimea's.
const actionFor = (c: (typeof SLIPS)[number]) => {
  const ok = state(c) === "current";
  return durationAction({ today: c.today, officialEnd: c.shortageEnd, predictedEnd: ok ? c.predictedEnd : null, probability: ok ? c.probability : null });
};

describe("slipState (ARC-117)", () => {
  it.each(SLIPS)("$pack: $state", (c) => {
    expect(state(c)).toBe(c.state);
  });

  it("Diacomit: the 3 Dec estimate is dropped and the action follows Fimea's 31 Mar 2027", () => {
    const a = actionFor(of("Diacomit 500 mg"));
    expect(a.backBy).toBe("2027-03-31");
    expect(a.bucket).toBe("long");
    expect(a.daysLeft).toBe(112);
    expect(a.steps.join(" ")).not.toContain("no prescriber contact needed");
  });

  it("Enalapril: Fimea moved the date forward to 10 Dec, so it is no longer a long shortage", () => {
    const a = actionFor(of("Enalapril Krka 5 mg"));
    expect(a.backBy).toBe("2026-12-10");
    expect(a.bucket).toBe("short");
    expect(a.daysLeft).toBe(1);
  });

  it("Zumenon: the past estimate of 8 Dec is not shown; Fimea's 8 Mar 2027 is used", () => {
    const a = actionFor(of("Zumenon 2 mg"));
    expect(a.backBy).toBe("2027-03-08");
    expect(a.bucket).toBe("medium");
  });

  it("keeps a row whose official date has not moved, and acts on our date", () => {
    const a = actionFor(of("Ketipinor 400 mg"));
    expect(a.backBy).toBe("2028-01-31");
    expect(a.bucket).toBe("long");
  });

  it("Accofil: a row that still holds but whose date has passed is overdue", () => {
    expect(actionFor(of("Accofil")).bucket).toBe("overdue");
  });

  it("treats a missing stored or official date as moved", () => {
    expect(slipState({ abstained: false, officialEnd: null, asOf: "2026-12-03" }, "2027-03-31", TODAY)).toBe("moved");
    expect(slipState({ abstained: false, officialEnd: "2027-03-31", asOf: "2026-12-03" }, null, TODAY)).toBe("moved");
  });

  it("reads dates as the database gives them (UTC midnight)", () => {
    expect(slipState({ abstained: false, officialEnd: "2027-05-24", asOf: new Date("2026-12-03T00:00:00Z") }, new Date("2027-05-24T00:00:00Z"), TODAY)).toBe("current");
  });
});

describe("inEpisode (ARC-117)", () => {
  it.each(READINGS.map((x, i) => ({ ...x, i })))("$pack reading $i seen $observed_at ($start_date to $end_date): $current", (x) => {
    expect(inEpisode(x, x.shortageStart)).toBe(x.current);
  });

  it("Febuxostat: the date moved by 91 days across 3 readings, not by 329 across 5", () => {
    const ends = READINGS.filter((x) => x.pack === "560982" && inEpisode(x, x.shortageStart)).map((x) => x.end_date!);
    const moved = (Date.parse(ends.at(-1)!) - Date.parse(ends[0])) / 86_400_000;
    expect([ends.length, moved]).toEqual([3, 91]);
  });

  it("keeps every reading when the pack has no known start", () => {
    expect(READINGS.every((x) => inEpisode(x, null))).toBe(true);
  });
});
