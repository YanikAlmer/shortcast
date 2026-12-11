// The SQL twins of lib/estimate.ts say the same as the TypeScript, on the real rows of 9 Dec 2026 (ARC-117). Needs
// TEST_DATABASE_URL pointing at a local stack; without it these tests are skipped. Never point it at the team's
// project. Every insert happens inside a transaction that is rolled back.

import { beforeAll, describe, expect, it, vi } from "vitest";
import { inEpisode, slipState } from "./estimate";
import { READINGS, SLIPS } from "./estimate.fixtures";

vi.mock("server-only", () => ({}));

const url = process.env.TEST_DATABASE_URL;
let data: typeof import("./data");
let sql: typeof import("./sql").sql;
class Rollback extends Error {}

async function rolledBack(body: (tx: typeof sql) => Promise<void>) {
  await sql.begin(async (tx) => {
    await body(tx as unknown as typeof sql);
    throw new Rollback();
  }).catch((e) => { if (!(e instanceof Rollback)) throw e; });
}

const DAY = 86_400_000;

describe.skipIf(!url)("estimate SQL (ARC-117)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    data = await import("./data");
    ({ sql } = await import("./sql"));
  });

  it("slipCurrentSql agrees with slipState on every real row", async () => {
    await rolledBack(async (tx) => {
      for (const c of SLIPS) {
        // The SQL reads the run's age against the database's today, so the run is dated as old as it was in the fixture.
        // An onset run stands in for the slip run: only its date is read, and slip runs are guarded by migration 0007.
        const age = Math.round((Date.parse(c.today) - Date.parse(c.asOf)) / DAY);
        const [run] = await tx<{ id: string }[]>`insert into model_run (kind, as_of) values ('onset', current_date - ${age}::int) returning id`;
        const [{ ok }] = await tx<{ ok: boolean }[]>`
          select ${data.slipCurrentSql()} ok
          from (select ${run.id}::bigint run_id, ${c.abstained}::boolean abstained,
                       jsonb_build_object('official_end', ${c.officialEnd}::text) explanation) fs,
               (select ${c.shortageEnd}::date shortage_end) pi`;
        expect(ok, c.pack).toBe(c.state === "current");
        expect(ok).toBe(slipState(c, c.shortageEnd, c.today) === "current");
      }
    });
  });

  it("slipCurrentSql treats a row without a stored official date as moved", async () => {
    const [{ ok }] = await sql<{ ok: boolean }[]>`
      select ${data.slipCurrentSql()} ok
      from (select 0::bigint run_id, false abstained, null::jsonb explanation) fs, (select '2027-03-31'::date shortage_end) pi`;
    expect(ok).toBe(false);
  });

  it("inEpisodeSql agrees with inEpisode on every real reading", async () => {
    for (const x of READINGS) {
      const [{ ok }] = await sql<{ ok: boolean }[]>`
        select ${data.inEpisodeSql()} ok
        from (select ${x.observed_at}::timestamptz observed_at, ${x.start_date}::date start_date, ${x.end_date}::date end_date) e,
             (select ${x.shortageStart}::date shortage_start) pi`;
      expect(ok, `${x.pack} ${x.observed_at}`).toBe(x.current);
      expect(ok).toBe(inEpisode(x, x.shortageStart));
    }
  });
});
