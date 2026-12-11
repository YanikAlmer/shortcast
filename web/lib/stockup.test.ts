import { describe, expect, it } from "vitest";
import { checkQuantity, demand, SHELF_DAYS, sortItems, suggest, SUPPLIER_DAYS, toItem, type ItemRow } from "./stockup";

const base = { risk: "watch" as const, kind: "supplier" as const, reportedShort: false, uplift: null, onHand: 4, monthlyUnits: 6 };

function row(over: Partial<ItemRow>): ItemRow {
  return {
    gtin: "7680534880014", name: "Zithromax 500 mg, Filmtabletten", pack_size: "3 TABL", holder: "Pfizer AG", atc: "J01FA10",
    risk: "watch", kind: "supplier", reasons: [], supplier_risk: "watch", supplier_rank: 14, supplier_note: null,
    reported_short: false, shelf_risk: null, shelf_status: null, shelf_note: null, uplift: null, on_hand: 4,
    monthly_units: 6, sellout_date: null, order_by: null, alternative_available: true, alternative: null, ...over,
  };
}

describe("suggest", () => {
  it("gives a supplier-short pack no quantity, whatever its usage", () => {
    const s = suggest({ ...base, risk: "high", reportedShort: true, monthlyUnits: 100, onHand: 0 });
    expect(s.kind).toBe("blocked");
    expect(s.units).toBeNull();
  });

  it("suggests nothing for a low-risk pack", () => {
    expect(suggest({ ...base, risk: "low", kind: null })).toMatchObject({ kind: "none", units: 0 });
  });

  it("leaves the quantity to the pharmacist when usage is unknown, and says so through R5", () => {
    const s = suggest({ ...base, monthlyUnits: null });
    expect(s.kind).toBe("pharmacist");
    if (s.kind !== "pharmacist") throw new Error();
    expect(s.rule).toMatchObject({ id: "R5", pass: true, detail: "no usage given: pharmacist sets quantity" });
  });

  it("stocks a supplier risk up to the 30-day window, minus stock on hand", () => {
    const s = suggest({ ...base, onHand: 4, monthlyUnits: 6 }); // 30 days at 0.2 a day = 6, minus 4
    expect(s).toMatchObject({ kind: "draft", units: 2, requested: 2, days: SUPPLIER_DAYS });
    if (s.kind !== "draft") throw new Error();
    expect(s.rule).toMatchObject({ id: "R5", pass: true });
  });

  it("bridges a shelf run-out to the next delivery after the wave", () => {
    // 1 a day, ×1.3 for two weeks: 14 × 1.3 + 5 = 23.2 over 19 days, minus 6 on hand -> 18
    const s = suggest({ ...base, kind: "shelf", risk: "high", uplift: 1.3, onHand: 6, monthlyUnits: 30 });
    expect(s).toMatchObject({ kind: "draft", units: 18, days: SHELF_DAYS });
    expect(SHELF_DAYS).toBe(19);
  });

  it("suggests nothing when the stock already covers the window", () => {
    expect(suggest({ ...base, onHand: 50, monthlyUnits: 6 })).toMatchObject({ kind: "draft", units: 0 });
  });

  it("never suggests more than R5's 30-day forecast need minus stock on hand", () => {
    for (const monthly of [1, 3, 7.5, 30, 120])
      for (const onHand of [0, 2, 10, 200])
        for (const uplift of [null, 1, 1.21, 1.76, 2.5])
          for (const kind of ["supplier", "shelf", "both"] as const) {
            const s = suggest({ ...base, kind, risk: "high", monthlyUnits: monthly, onHand, uplift });
            if (s.kind !== "draft") throw new Error("expected a draft");
            const need = Math.ceil(demand(monthly, Math.max(1, uplift ?? 1), 30));
            expect(s.units).toBeLessThanOrEqual(Math.max(0, need - onHand));
            expect(s.units).toBeGreaterThanOrEqual(0);
            expect(s.rule.pass).toBe(true);
          }
  });
});

describe("checkQuantity", () => {
  it("caps a quantity the pharmacist types in", () => {
    const r = checkQuantity(100, { uplift: 1.3, onHand: 6, monthlyUnits: 30 });
    expect(r.allowed).toBe(29); // 30-day need ceil(14 × 1.3 + 16) = 35, minus 6 on hand
    expect(r.rule).toMatchObject({ id: "R5", pass: false });
    expect(r.rule.detail).toContain("capped from 100 to 29");
  });
  it("passes a quantity within the cap", () => {
    expect(checkQuantity(5, { uplift: null, onHand: 0, monthlyUnits: 30 }).rule.pass).toBe(true);
  });
  it("cannot cap without usage", () => {
    expect(checkQuantity(40, { uplift: null, onHand: 0, monthlyUnits: null })).toMatchObject({ allowed: 40, rule: { pass: true } });
  });
});

describe("toItem and sortItems", () => {
  it("maps a database row and attaches the suggestion", () => {
    const it0 = toItem(row({ uplift: "1.3" as unknown as number, monthly_units: "30" as unknown as number, kind: "shelf", on_hand: 6, risk: "high" }));
    expect(it0.uplift).toBe(1.3);
    expect(it0.monthlyUnits).toBe(30);
    expect(it0.suggestion).toMatchObject({ kind: "draft", units: 18 });
  });

  it("puts the most urgent first", () => {
    const items = [
      toItem(row({ gtin: "a", name: "B low", risk: "low", kind: null })),
      toItem(row({ gtin: "b", name: "C high later", risk: "high", order_by: "2026-12-12" })),
      toItem(row({ gtin: "c", name: "A watch", risk: "watch" })),
      toItem(row({ gtin: "d", name: "D high now", risk: "high", order_by: "2026-12-06" })),
      toItem(row({ gtin: "e", name: "A high, no date", risk: "high" })),
    ];
    expect(sortItems(items).map((i) => i.gtin)).toEqual(["d", "b", "e", "c", "a"]);
  });
});
