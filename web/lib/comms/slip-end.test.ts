// A patient text names a month from our slip estimate only while the estimate still holds (ARC-117 slipState,
// applied to the patient reads by ARC-133). The rows are the real ones of 9 Dec 2026 (estimate.fixtures.ts).

import { describe, expect, it } from "vitest";
import type { Db } from "@/lib/supabase/admin";
import { SLIPS } from "../estimate.fixtures";
import { currentSlipEnd, slipEnd, type SlipRow } from "./briefing";

const rowOf = (c: (typeof SLIPS)[number]): SlipRow => ({
  predicted_end: c.predictedEnd,
  abstained: c.abstained,
  explanation: { official_end: c.officialEnd },
  model_run: { as_of: c.asOf },
});

describe("slipEnd", () => {
  it.each(SLIPS.map((c) => [c.pack, c] as const))("%s", (_, c) => {
    expect(slipEnd(rowOf(c), c.shortageEnd, c.today)).toBe(c.state === "current" ? c.predictedEnd : null);
  });

  it("gives no month for Diacomit, whose official date moved after the run (it said December 2026, Fimea says March 2027)", () => {
    const diacomit = SLIPS.find((c) => c.vnr === "452133")!;
    expect(slipEnd(rowOf(diacomit), diacomit.shortageEnd, diacomit.today)).toBeNull();
  });

  it("gives no month without a row, a run date or a stored official date", () => {
    const ketipinor = SLIPS.find((c) => c.state === "current")!;
    expect(slipEnd(null, ketipinor.shortageEnd, ketipinor.today)).toBeNull();
    expect(slipEnd({ ...rowOf(ketipinor), model_run: null }, ketipinor.shortageEnd, ketipinor.today)).toBeNull();
    expect(slipEnd({ ...rowOf(ketipinor), explanation: null }, ketipinor.shortageEnd, ketipinor.today)).toBeNull();
  });
});

describe("currentSlipEnd", () => {
  // Records the query and answers with one row, like supabase-js does for maybeSingle().
  function fakeDb(row: SlipRow | null) {
    const calls: [string, ...unknown[]][] = [];
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "order", "limit"]) {
      chain[m] = (...args: unknown[]) => {
        calls.push([m, ...args]);
        return chain;
      };
    }
    chain.maybeSingle = async () => ({ data: row, error: null });
    const db = { from: (table: string) => (calls.push(["from", table]), chain) } as unknown as Db;
    return { db, calls };
  }

  it("reads the newest slip row, abstained or not, so an older run does not stand in for a newer abstention", async () => {
    const abstained = SLIPS.find((c) => c.state === "abstained")!;
    const { db, calls } = fakeDb(rowOf(abstained));
    expect(await currentSlipEnd(db, abstained.vnr, abstained.shortageEnd, abstained.today)).toBeNull();
    expect(calls).toContainEqual(["eq", "kind", "slip"]);
    expect(calls).toContainEqual(["order", "run_id", { ascending: false }]);
    expect(calls.some(([m, col]) => m === "eq" && col === "abstained")).toBe(false);
  });

  it("returns the estimate of a current row", async () => {
    const ketipinor = SLIPS.find((c) => c.state === "current" && c.vnr === "586049")!;
    const { db } = fakeDb(rowOf(ketipinor));
    expect(await currentSlipEnd(db, ketipinor.vnr, ketipinor.shortageEnd, ketipinor.today)).toBe("2028-01-31");
  });
});
