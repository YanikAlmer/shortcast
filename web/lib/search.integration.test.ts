// searchPacks against a real register. Needs TEST_DATABASE_URL pointing at a local stack with pack_index loaded;
// without it these tests are skipped. Never point it at the team's project.

import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const url = process.env.TEST_DATABASE_URL;
let searchPacks: typeof import("./data").searchPacks;

describe.skipIf(!url)("searchPacks on the register", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ searchPacks } = await import("./data"));
  });

  it("counts every match, not just the 30 rows it returns", async () => {
    const { rows, total } = await searchPacks("pa");
    expect(rows).toHaveLength(30);
    expect(total).toBeGreaterThan(30);
  });

  it("returns a total equal to the rows when there are few", async () => {
    const { rows, total } = await searchPacks("384498");
    expect(total).toBe(rows.length);
    expect(rows[0]?.vnr).toBe("384498");
  });

  // As wildcards, %% and __ match every pack on the market; as letters, none.
  it.each(["%%", "__", "a\\b", "\\"])("finds nothing for %s, which no name contains", async (term) => {
    expect(await searchPacks(term)).toEqual({ rows: [], total: 0 });
  });

  // As wildcards, 50% matches any substance with 50 in it and a_b matches "amb", "alb" and so on. The count must
  // equal a plain substring count, which uses no LIKE at all (sodium lactate is listed as "(50%)").
  it.each(["50%", "a_b"])("matches %s only where those exact letters appear", async (term) => {
    const { sql } = await import("./sql");
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from pack_index where human and on_market
        and (vnr = ${term} or starts_with(lower(name), ${term}) or strpos(lower(substance_names), ${term}) > 0
             or strpos(lower(atc_name), ${term}) > 0)`;
    expect((await searchPacks(term)).total).toBe(n);
  });

  it("finds the packs whose substance says 50%", async () => {
    expect((await searchPacks("50%")).total).toBeGreaterThan(0);
  });

  it("skips a term under two characters", async () => {
    expect(await searchPacks("a")).toEqual({ rows: [], total: 0 });
  });

  // The platform review of 9 Dec found 0 for each of these (ARC-122). Counts are from the 8 Dec 2026 register.
  it.each([
    ["parasetamoli", 81],
    ["ibuprofeeni", 69],
    ["insuliini", 38],
    ["metformiini", 66],
    ["amoksisilliini", 33],
    ["levotyroksiini", 24],
    ["Burana 400", 14],
    ["Seroquel Prolong 50", 1],
    ["58290", 1],
  ])("finds %s (%i packs)", async (term, n) => {
    expect((await searchPacks(term)).total).toBe(n);
  });

  it("finds the Finnish name in a combination product", async () => {
    const { sql } = await import("./sql");
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from pack_index where human and on_market and atc_name = 'kodeiini ja parasetamoli'`;
    const { rows } = await searchPacks("kodeiini ja parasetamoli");
    expect(n).toBeGreaterThan(0);
    expect(rows).toHaveLength(Math.min(n, 30));
  });

  it("keeps only the typed strength for a name with a number", async () => {
    const { rows } = await searchPacks("Burana 400");
    expect(rows.every((r) => r.name.toLowerCase().startsWith("burana") && /^\s*400 mg/.test(r.strength ?? ""))).toBe(true);
    expect((await searchPacks("Seroquel Prolong 50")).rows.map((r) => r.vnr)).toEqual(["027933"]);
  });

  it("finds a VNR typed without its leading zero, and puts it first", async () => {
    expect((await searchPacks("58290")).rows[0]?.vnr).toBe("058290");
    expect((await searchPacks("058290")).rows[0]?.vnr).toBe("058290");
  });

  it("still finds the English substance name as before", async () => {
    expect((await searchPacks("paracetamol")).total).toBe(83);
  });
});
