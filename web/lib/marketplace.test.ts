// The marketplace lookup's signal shape: every expected_end comes with how much of it the source stated (ARC-70).

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sql", () => ({ sql: {} }));

const { toMarketplaceSignal } = await import("./marketplace");

const row = (expected_end: Date | null, expected_end_precision: string | null) => ({
  kind: "foreign_shortage", country: "FR", published_at: new Date("2026-12-01T08:00:00Z"), expected_end,
  expected_end_precision, source_url: "https://ansm.sante.fr/x", official: true,
});

describe("toMarketplaceSignal", () => {
  it("keeps a month precision, so 31 March 2027 reads as 'some time in March'", () => {
    const s = toMarketplaceSignal(row(new Date("2027-03-31"), "month"));
    expect(s.expected_end).toEqual(new Date("2027-03-31"));
    expect(s.expected_end_precision).toBe("month");
  });

  it("returns every field of the response, and only those", () => {
    expect(Object.keys(toMarketplaceSignal(row(new Date("2027-06-30"), "quarter"))).sort()).toEqual(
      ["country", "expected_end", "expected_end_precision", "kind", "official", "published_at", "source_url"]);
  });

  it.each(["day", "month", "quarter"])("passes %s through", (p) => {
    expect(toMarketplaceSignal(row(new Date("2027-01-15"), p)).expected_end_precision).toBe(p);
  });

  it("returns null for a signal from before ARC-67, which has no stored precision", () => {
    expect(toMarketplaceSignal(row(new Date("2027-03-31"), null)).expected_end_precision).toBeNull();
  });

  it("returns null without an end date and for an unknown value", () => {
    expect(toMarketplaceSignal(row(null, "month")).expected_end_precision).toBeNull();
    expect(toMarketplaceSignal(row(new Date("2027-03-31"), "year")).expected_end_precision).toBeNull();
  });

  it("serializes expected_end and its precision next to each other", () => {
    const json = JSON.parse(JSON.stringify(toMarketplaceSignal(row(new Date("2027-03-31"), "month"))));
    expect(json).toMatchObject({ expected_end: "2027-03-31T00:00:00.000Z", expected_end_precision: "month" });
  });
});
