import { describe, expect, it } from "vitest";
import { bucketOf, durationAction } from "./duration";

const today = "2026-12-03";

describe("bucketOf", () => {
  it("uses the same limits as predict/ and ladder/", () => {
    expect(bucketOf(0)).toBe("short");
    expect(bucketOf(30)).toBe("short");
    expect(bucketOf(31)).toBe("medium");
    expect(bucketOf(90)).toBe("medium");
    expect(bucketOf(91)).toBe("long");
  });
});

describe("durationAction", () => {
  it("goes by the realistic end, not Fimea's date (Ketipinor: Feb 2027 announced, Oct 2027 expected)", () => {
    const a = durationAction({ today, officialEnd: "2027-02-15", predictedEnd: "2027-10-25", probability: 0.61 });
    expect(a.bucket).toBe("long");
    expect(a.backBy).toBe("2027-10-25");
    expect(a.title).toBe("Plan for the long run");
    expect(a.steps.join(" ")).toContain("prescriber note");
    expect(a.contact).toContain("25 Oct 2027");
    expect(a.hedge).toBeNull();
  });

  it("falls back to the official end without a forecast date", () => {
    const a = durationAction({ today, officialEnd: "2026-12-20", predictedEnd: null, probability: null });
    expect(a.bucket).toBe("short");
    expect(a.daysLeft).toBe(17);
  });

  it("never counts negative days", () => {
    const a = durationAction({ today, officialEnd: "2026-11-01", predictedEnd: null, probability: null });
    expect(a.daysLeft).toBe(0);
    expect(a.daysPast).toBe(32);
  });

  // ARC-117: Apixaban Sandoz 2.5 mg (409871) was due back 8 Dec 2026 and is still listed on 9 Dec.
  it("gives a date in the past its own state, not the short bucket", () => {
    const a = durationAction({ today: "2026-12-09", officialEnd: "2026-12-08", predictedEnd: null, probability: null });
    expect(a.bucket).toBe("overdue");
    expect(a.daysPast).toBe(1);
    expect(a.title).toBe("Past the announced date and still listed");
    expect(a.steps.join(" ")).not.toContain("no prescriber contact needed");
    expect(a.steps.join(" ")).toContain("prescriber note");
    expect(a.contact).not.toContain("before 8 Dec 2026");
  });

  it("does not call today overdue, and does not hedge an overdue shortage", () => {
    expect(durationAction({ today: "2026-12-08", officialEnd: "2026-12-08", predictedEnd: null, probability: null }).bucket).toBe("short");
    const a = durationAction({ today: "2026-12-09", officialEnd: "2026-12-08", predictedEnd: "2026-12-08", probability: 0.42, endIfSlips: "2027-06-13" });
    expect(a.bucket).toBe("overdue");
    expect(a.hedge).toBeNull();
  });

  it("warns when an uncertain slip would move it into a longer bucket", () => {
    const a = durationAction({ today, officialEnd: "2026-12-31", predictedEnd: "2026-12-31", probability: 0.42, endIfSlips: "2027-06-30" });
    expect(a.bucket).toBe("short");
    expect(a.hedge).toContain("long shortage");
  });

  it("does not hedge below 35% or once the slip is already called", () => {
    expect(durationAction({ today, officialEnd: "2026-12-31", predictedEnd: "2026-12-31", probability: 0.2, endIfSlips: "2027-06-30" }).hedge).toBeNull();
    expect(durationAction({ today, officialEnd: "2026-12-31", predictedEnd: "2027-06-30", probability: 0.6, endIfSlips: "2027-06-30" }).hedge).toBeNull();
  });
});
