import { describe, expect, it } from "vitest";
import { snapshotAgeDays, STALE_AFTER_DAYS, staleDays } from "./freshness";

// ARC-136: nothing renews the Swiss stock-up list or the plans, so the pages say when their BWL snapshot is old.
describe("freshness of a BWL snapshot", () => {
  const now = new Date("2026-12-16T09:00:00Z");

  it("counts whole UTC days from the snapshot day", () => {
    expect(snapshotAgeDays("2026-12-16", now)).toBe(0);
    expect(snapshotAgeDays("2026-12-07", now)).toBe(9);
    expect(snapshotAgeDays("2026-12-07T23:59:00+01:00", now)).toBe(9);
    // late in the evening in Zurich it is still the same UTC day
    expect(snapshotAgeDays("2026-12-15", new Date("2026-12-15T22:30:00Z"))).toBe(0);
  });

  it("says nothing up to three days, then gives the age", () => {
    expect(STALE_AFTER_DAYS).toBe(3);
    expect(staleDays("2026-12-13", now)).toBeNull();
    expect(staleDays("2026-12-12", now)).toBe(4);
    // the demo of 16 Dec on the plans of 7 Dec
    expect(staleDays("2026-12-07", now)).toBe(9);
  });

  it("gives no notice for a date it cannot read", () => {
    for (const bad of [null, undefined, "", "7 Dec 2026", "not a date"]) expect(staleDays(bad, now)).toBeNull();
  });
});
