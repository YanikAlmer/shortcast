// A stock answer names a month from our slip estimate only while the estimate still holds (ARC-140), by the same rule as
// the pack page and the patient texts (ARC-117 slipState, ARC-133 slipEnd). The rows are the real ones of 9 Dec 2026.

import { describe, expect, it } from "vitest";
import type { Db } from "@/lib/supabase/admin";
import { SLIPS } from "../estimate.fixtures";
import type { SlipRow } from "./briefing";
import { stockEnd } from "./tools";

const rowOf = (c: (typeof SLIPS)[number]): SlipRow => ({
  predicted_end: c.predictedEnd,
  abstained: c.abstained,
  explanation: { official_end: c.officialEnd },
  model_run: { as_of: c.asOf },
});

// Answers the newest-slip-row query of currentSlipEnd with the row stored for the vnr it was asked about.
function fakeDb(rows: Record<string, SlipRow | null>) {
  const asked: string[] = [];
  const db = {
    from: () => {
      let vnr = "";
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.order = () => chain;
      chain.limit = () => chain;
      chain.eq = (col: string, value: string) => {
        if (col === "vnr") vnr = value;
        return chain;
      };
      chain.maybeSingle = async () => (asked.push(vnr), { data: rows[vnr] ?? null, error: null });
      return chain;
    },
  } as unknown as Db;
  return { db, asked };
}

describe("stockEnd", () => {
  it.each(SLIPS.map((c) => [c.pack, c] as const))("%s", async (_, c) => {
    const { db } = fakeDb({ [c.vnr]: rowOf(c) });
    expect(await stockEnd(db, [{ vnr: c.vnr, official_end: c.shortageEnd }], c.today)).toBe(c.state === "current" ? c.predictedEnd : c.shortageEnd);
  });

  it("gives Fimea's March 2027 for Diacomit, not the December 2026 of a run made before the date moved", async () => {
    const diacomit = SLIPS.find((c) => c.vnr === "452133")!;
    const { db } = fakeDb({ [diacomit.vnr]: rowOf(diacomit) });
    expect(await stockEnd(db, [{ vnr: diacomit.vnr, official_end: diacomit.shortageEnd }], diacomit.today)).toBe("2027-03-31");
  });

  it("gives no date when there is neither a current estimate nor an official date", async () => {
    const old = SLIPS.find((c) => c.state === "old")!;
    const { db } = fakeDb({ [old.vnr]: rowOf(old) });
    expect(await stockEnd(db, [{ vnr: old.vnr, official_end: null }], old.today)).toBeNull();
  });

  it("takes the latest date over the packs of one product, each checked on its own row", async () => {
    const ketipinor = SLIPS.find((c) => c.pack === "Ketipinor 400 mg")!;
    const zumenon = SLIPS.find((c) => c.vnr === "524470")!;
    const { db, asked } = fakeDb({ [ketipinor.vnr]: rowOf(ketipinor), [zumenon.vnr]: rowOf(zumenon) });
    const packs = [{ vnr: zumenon.vnr, official_end: zumenon.shortageEnd }, { vnr: ketipinor.vnr, official_end: ketipinor.shortageEnd }];
    expect(await stockEnd(db, packs, ketipinor.today)).toBe("2028-01-31");
    expect(asked.sort()).toEqual([ketipinor.vnr, zumenon.vnr].sort());
    // A stale Ketipinor estimate leaves the latest official date: Ketipinor's own 24 May 2027.
    const stale = SLIPS.find((c) => c.state === "old")!;
    expect(await stockEnd(db, packs, stale.today)).toBe("2027-05-24");
  });
});

