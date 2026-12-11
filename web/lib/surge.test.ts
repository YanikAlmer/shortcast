import { describe, expect, it } from "vitest";
import { r5SurgeCap } from "./rules";
import { categoryFor, countyFor, sellOut, uplift, waveFigure, waveRatios } from "./surge";

// Illness ratios as published for 3 Dec 2026 (THL weeks 47-48): flu 182 -> 412 cases, COVID 95 -> 185;
// RSV below the 50-case floor and rhinovirus unvalidated, so both are held at 1.
const RATIOS = { flu: 2.06, covid: 1.36, rsv: 1, rhino: 1, mycoplasma: 1 };
const today = "2026-12-03";

describe("categoryFor", () => {
  it("maps ATC codes", () => {
    expect(categoryFor("J05AH02", "capsule")).toBe("flu_antiviral");
    expect(categoryFor("N02BE01", "tablet")).toBe("fever_pain");
    expect(categoryFor("N02BE01", "oral suspension")).toBe("kids_fever");
    expect(categoryFor("M01AE01", "Peräpuikko")).toBe("kids_fever");
    expect(categoryFor("R05CB01", null)).toBe("cough_cold");
    expect(categoryFor("J01FA10", null)).toBe("macrolide");
    expect(categoryFor("C10AA05", "tablet")).toBe("other");
    expect(categoryFor(null, null)).toBe("other");
  });
  it("reads Fimea's Finnish form names (as stored in pack_index)", () => {
    expect(categoryFor("N02BE01", "tabletti")).toBe("fever_pain");
    expect(categoryFor("N02BE01", "oraalisuspensio")).toBe("kids_fever");
    expect(categoryFor("N02BE01", "peräpuikko")).toBe("kids_fever");
    expect(categoryFor("N02BE01", "jauhe oraaliliuosta varten")).toBe("kids_fever");
    expect(categoryFor("M01AE01", "siirappi")).toBe("kids_fever");
    expect(categoryFor("M01AE01", "kapseli, pehmeä")).toBe("fever_pain");
    expect(categoryFor("J05AH02", "jauhe oraalisuspensiota varten")).toBe("flu_antiviral");
  });
});

describe("uplift", () => {
  it("weights pathogens by the category mix", () => {
    expect(uplift("fever_pain", RATIOS).uplift).toBe(1.32); // 1 + 0.5 * (0.5*2.06 + 0.3*1.36 + 0.2*1 - 1)
    expect(uplift("flu_antiviral", RATIOS).uplift).toBe(2.06);
  });
  it("leaves non-illness products alone", () => expect(uplift("other", RATIOS)).toEqual({ uplift: 1, drivers: [] }));
  it("never drops below half of normal", () => expect(uplift("flu_antiviral", { flu: 0.1 }).uplift).toBe(0.5));
});

describe("sellOut", () => {
  const base = { atc: "J05AH02", form: "capsule", shortageActive: false, ratios: RATIOS, today };

  it("needs the pharmacist's stock and usage", () => {
    expect(sellOut({ ...base, onHand: null, monthlyUnits: 30 })).toBeNull();
    expect(sellOut({ ...base, onHand: 20, monthlyUnits: null })).toBeNull();
  });

  it("brings the sell-out date forward in a flu surge", () => {
    const s = sellOut({ ...base, onHand: 20, monthlyUnits: 30 })!;
    expect(s.uplift).toBe(2.06);
    expect(s.coverDays).toBe(9.7);
    expect(s.selloutDate).toBe("2026-12-12");
    expect(s.selloutDateNormal).toBe("2026-12-23");
    expect(s.orderBy).toBe("2026-12-07");
    expect(s.status).toBe("order this week");
    expect(s.suggestedQty).toBe(14); // 14 days at x2.06 + 5 normal days, minus 20 on hand
    expect(s.cap.pass).toBe(true);
  });

  it("returns to the normal rate after the two-week window", () => {
    const s = sellOut({ ...base, onHand: 60, monthlyUnits: 30 })!;
    expect(s.coverDays).toBe(45.2); // 28.84 units in 14 days, then 31.16 at 1/day
    expect(s.status).toBe("ok");
    expect(s.suggestedQty).toBe(0);
  });

  it("says order now when stock won't last the lead time", () => {
    const s = sellOut({ ...base, onHand: 5, monthlyUnits: 30 })!;
    expect(s.status).toBe("order now");
    expect(s.orderBy).toBe(today);
  });

  it("drafts no order when the supplier is short", () => {
    const s = sellOut({ ...base, onHand: 5, monthlyUnits: 30, shortageActive: true })!;
    expect(s.status).toBe("short at supplier");
    expect(s.suggestedQty).toBe(0);
  });

  it("does not move non-illness products", () => {
    const s = sellOut({ ...base, atc: "C10AA05", onHand: 30, monthlyUnits: 30 })!;
    expect(s.uplift).toBe(1);
    expect(s.selloutDate).toBe(s.selloutDateNormal);
  });
});

// Surge run 19 as stored (8 Dec 2026): window 30 Nov to 13 Dec, RSV predicted ×1.4 but used ×1.0 (26 cases).
const RUN19 = [
  { pathogen: "flu", predicted_ratio: 2.08, ratio_used: 2.08, forecast_end: new Date("2026-12-13T00:00:00Z") },
  { pathogen: "covid", predicted_ratio: 1.36, ratio_used: 1.36, forecast_end: new Date("2026-12-13T00:00:00Z") },
  { pathogen: "rsv", predicted_ratio: 1.4, ratio_used: 1, forecast_end: new Date("2026-12-13T00:00:00Z") },
] as const;

describe("waveRatios", () => {
  const rows = RUN19.map((r) => ({ ...r }));

  it("applies the run up to and on the last day of its window", () => {
    expect(waveRatios(rows, "2026-12-09")).toEqual({ ratios: { flu: 2.08, covid: 1.36, rsv: 1 }, stale: false });
    expect(waveRatios(rows, "2026-12-13").stale).toBe(false);
  });

  it("does not apply a run whose window ended yesterday", () => {
    expect(waveRatios(rows, "2026-12-14")).toEqual({ ratios: {}, stale: true });
  });

  it("so sell-out falls back to the usual rate once the window has ended", () => {
    const base = { atc: "J05AH02", form: "capsule", shortageActive: false, onHand: 20, monthlyUnits: 30 };
    const live = sellOut({ ...base, ratios: waveRatios(rows, "2026-12-13").ratios, today: "2026-12-13" })!;
    const old = sellOut({ ...base, ratios: waveRatios(rows, "2026-12-14").ratios, today: "2026-12-14" })!;
    expect(live.uplift).toBe(2.08);
    expect(old.uplift).toBe(1);
    expect(old.drivers).toEqual([]);
    expect(old.selloutDate).toBe(old.selloutDateNormal);
  });

  it("reads dates given as strings too, and an empty run is not stale", () => {
    expect(waveRatios([{ pathogen: "flu", ratio_used: 2, forecast_end: "2026-12-13" }], "2026-12-14").stale).toBe(true);
    expect(waveRatios([], "2026-12-14")).toEqual({ ratios: {}, stale: false });
  });
});

describe("waveFigure", () => {
  it("prints the ratio that moves stock, and the prediction only when it was not used", () => {
    expect(waveFigure(RUN19[2])).toEqual({ used: "1.00", predicted: "1.40" });
    expect(waveFigure(RUN19[0])).toEqual({ used: "2.08", predicted: null });
  });
});

describe("r5SurgeCap", () => {
  it("allows a surge order above normal use but not above forecast need", () => {
    const r = r5SurgeCap(100, 30, 2, 0);
    expect(r.allowed).toBe(44); // 14 days at 2/day + 16 days at 1/day
    expect(r.rule.pass).toBe(false);
  });
  it("counts stock on hand", () => expect(r5SurgeCap(40, 30, 2, 10).allowed).toBe(34));
  it("falls back to the plain cap without usage", () => expect(r5SurgeCap(40, null, 2).allowed).toBe(40));
});

describe("countyFor", () => {
  it("maps cities to THL counties", () => {
    expect(countyFor(" Espoo ")).toBe("West Uusimaa");
    expect(countyFor("Helsinki")).toBe("City of Helsinki");
    expect(countyFor("Nowhere")).toBeNull();
    expect(countyFor(null)).toBeNull();
  });
});
