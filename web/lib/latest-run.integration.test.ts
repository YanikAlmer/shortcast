// Which model run the app reads. Needs TEST_DATABASE_URL pointing at a local stack; without it these tests are skipped.
// Never point it at the team's project. Every insert happens inside a transaction that is rolled back, so other
// tests sharing the stack never see these runs.

import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const url = process.env.TEST_DATABASE_URL;
let data: typeof import("./data");
let sql: typeof import("./sql").sql;
class Rollback extends Error {}

// Runs `body` in a transaction and rolls it back afterwards, passing its assertions through.
async function rolledBack(body: (tx: typeof sql) => Promise<void>) {
  await sql.begin(async (tx) => {
    await body(tx as unknown as typeof sql);
    throw new Rollback();
  }).catch((e) => { if (!(e instanceof Rollback)) throw e; });
}

const metrics = (caught: number, events: number) => ({ model_by_pathogen: { covid: { caught, surge_events: events } } });

describe.skipIf(!url)("newest run that has rows", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    data = await import("./data");
    ({ sql } = await import("./sql"));
  });

  it("skips a newer surge run with no illness rows, and reads the backtest of the run it shows", async () => {
    await rolledBack(async (tx) => {
      const [full] = await tx<{ id: string }[]>`
        insert into model_run (kind, as_of, metrics) values ('surge', '2026-12-08', ${tx.json(metrics(9, 19))}) returning id`;
      await tx`insert into illness_forecast (run_id, region, pathogen, validated, last_complete_week, forecast_start, forecast_end,
                 cases_last_2w, cases_prev_2w, predicted_ratio, ratio_used, surge_alert, summary, source_url, quote, fetched_at)
               values (${full.id}, 'FI', 'covid', true, '2026-11-23', '2026-11-30', '2026-12-13', 187, 95, 1.36, 1.36, true,
                 'test', 'https://sampo.thl.fi/', 'test', now())`;
      const [empty] = await tx<{ id: string }[]>`
        insert into model_run (kind, as_of, metrics) values ('surge', '2026-12-09', ${tx.json(metrics(9, 18))}) returning id`;
      expect(BigInt(empty.id)).toBeGreaterThan(BigInt(full.id));

      const [{ id }] = await tx<{ id: string }[]>`select ${data.latestRun("surge")} id`;
      expect(id).toBe(full.id);
      const rows = await data.illnessRows(null, tx);
      expect(rows.map((r) => [r.pathogen, r.ratio_used])).toEqual([["covid", 1.36]]);
      expect(rows[0].backtest).toEqual({ caught: 9, surge_events: 19 });
    });
  });

  it("skips a newer onset run with no forecast rows", async () => {
    await rolledBack(async (tx) => {
      const [full] = await tx<{ id: string }[]>`insert into model_run (kind, as_of) values ('onset', '2026-12-03') returning id`;
      await tx`insert into forecast (run_id, vnr, kind, probability, horizon_days, drivers)
               values (${full.id}, '000000', 'onset', 0.05, 42, '[]'::jsonb)`;
      await tx`insert into model_run (kind, as_of) values ('onset', '2026-12-09')`;

      const [{ id }] = await tx<{ id: string }[]>`select ${data.latestRun("onset")} id`;
      expect(id).toBe(full.id);
    });
  });
});
