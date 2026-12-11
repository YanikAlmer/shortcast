// Web reports on a pack, against a real Postgres with the Finnish register (ARC-125). Needs TEST_DATABASE_URL
// pointing at a local stack; without it these tests are skipped. Never point it at the team's project. Every insert
// happens inside a transaction that is rolled back, so other tests sharing the stack never see these rows.

import { beforeAll, describe, expect, it, vi } from "vitest";
import { otherRoute } from "./signal-match";
import { PAIRS } from "./signal-match.fixtures";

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

// Packs of the 8 Dec 2026 register: Avelox tablets, the two moxifloxacin infusions and the eye drops.
const TABLETS = "492411", KABI = "425994", KRKA_INF = "163141", DROPS = "055164";
const S187 = PAIRS.find((p) => p.signal === 187)!;

// Signal 187 as it is stored, tied to the same ten products, plus a Spanish tablet notice (real product text) and
// one more that is older than the window. Dates are relative to today so the test does not age.
async function seed(tx: typeof sql) {
  const run = `arc125-${Date.now()}-${process.pid}`;
  const signal = async (n: string, kind: string, country: string, product: string, quote: string, daysAgo: number) => {
    const [{ id }] = await tx<{ id: string }[]>`
      insert into signal (dedupe_key, kind, country, substance_text, company, product_text, cause_quote, published_at, source_url, source_domain, via)
      values (${`${run}-${n}`}, ${kind}, ${country}, 'moxifloxacin', ${n === "s187" ? S187.company : null}, ${product}, ${quote},
              now() - make_interval(days => ${daysAgo}::int), ${`https://example.com/${run}/${n}`}, 'example.com', 'search') returning id`;
    // The pipeline's own rule: every product with exactly this substance, "substance+company" where the first word of the company is in the holder.
    await tx`
      insert into signal_product (signal_id, product_id, match_on, score)
      select ${id}, pi.product_id, case when ${n === "s187"}::boolean and pi.mah ilike '%Fresenius%' then 'substance+company' else 'substance' end, 0.6
      from pack_index pi where pi.substance_names ilike 'moxifloxacin%' and cardinality(pi.substance_ids) = 1 group by pi.product_id, pi.mah
      on conflict do nothing`;
    return id;
  };
  const s187 = await signal("s187", "discontinuation", "US", S187.product_text!,
    "its 1 record is all marked to be discontinued, the latest updated October 29, 2025.", 63);
  const tablets = await signal("tbl", "foreign_shortage", "ES", "MOXIFLOXACINO NORMON 400MG TBL FLM 5", "Problemas de suministro", 30);
  const old = await signal("old", "foreign_shortage", "ES", "MOXIFLOXACINO NORMON 400MG TBL FLM 7", "Problemas de suministro", 150);
  const [user] = await tx<{ id: string }[]>`insert into auth.users (id, email) values (gen_random_uuid(), ${`${run}@example.com`}) returning id`;
  const [pharmacy] = await tx<{ id: string }[]>`insert into pharmacy (owner, name) values (${user.id}, 'Apteekki Reitti') returning id`;
  for (const vnr of [TABLETS, KABI, DROPS]) await tx`insert into watchlist_item (pharmacy_id, vnr) values (${pharmacy.id}, ${vnr})`;
  return { s187, tablets, old, pharmacy: pharmacy.id };
}

describe.skipIf(!url)("web reports on a pack (ARC-125)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    data = await import("./data");
    ({ sql } = await import("./sql"));
  });

  it("says the same as the TypeScript rule for every real row", async () => {
    for (const p of PAIRS) {
      const [{ other }] = await sql<{ other: boolean }[]>`
        select ${data.otherRouteSql()} other
        from (select ${p.product_text}::text product_text) s, (select ${p.route}::text route, ${p.form}::text form) pi`;
      expect(other, `signal ${p.signal} on ${p.pack}`).toBe(p.otherRoute);
      expect(other).toBe(otherRoute(p.product_text, p));
    }
  });

  it("ties signal 187 to ten moxifloxacin products, as the pipeline did", async () => {
    await rolledBack(async (tx) => {
      const { s187 } = await seed(tx);
      const [{ n }] = await tx<{ n: number }[]>`select count(*)::int n from signal_product where signal_id = ${s187}`;
      expect(n).toBe(10);
    });
  });

  it("lists the injection's notice last on the tablets, marked as another route, with its product text", async () => {
    await rolledBack(async (tx) => {
      const { s187, tablets, old } = await seed(tx);
      const rows = await data.packSignals(TABLETS, tx);
      expect(rows.map((r) => [r.id, r.other_route])).toEqual([[tablets, false], [s187, true]]);
      expect(rows[1]).toMatchObject({ product_text: S187.product_text, match_on: "substance", substance_text: "moxifloxacin" });
      expect(rows.map((r) => r.id)).not.toContain(old); // 150 days old: outside the shelf's 120 days
    });
  });

  it("keeps it on the infusions and the eye drops, and marks the tablet notice there", async () => {
    await rolledBack(async (tx) => {
      const { s187, tablets } = await seed(tx);
      const kabi = await data.packSignals(KABI, tx);
      expect(kabi.map((r) => [r.id, r.other_route, r.match_on])).toEqual([[s187, false, "substance+company"], [tablets, true, "substance"]]);
      expect((await data.packSignals(KRKA_INF, tx)).map((r) => [r.id, r.other_route])).toEqual([[s187, false], [tablets, true]]);
      // Eye drops are neither route: both stay, newest first.
      expect((await data.packSignals(DROPS, tx)).map((r) => [r.id, r.other_route])).toEqual([[tablets, false], [s187, false]]);
    });
  });

  it("does not list the pharmacy's tablets under the injection's notice on the dashboard", async () => {
    await rolledBack(async (tx) => {
      const { s187, tablets, pharmacy } = await seed(tx);
      const news = await data.shelfNews(pharmacy, 5, tx);
      const of = (id: string) => news.find((n) => n.id === id)!;
      expect(of(s187).affected.map((a) => [a.vnr, a.match_on]).sort()).toEqual([[DROPS, "substance"], [KABI, "substance+company"]]);
      expect(of(s187)).toMatchObject({ product_text: S187.product_text, substance_text: "moxifloxacin" });
      expect(of(tablets).affected.map((a) => a.vnr).sort()).toEqual([DROPS, TABLETS]);
      expect(of(tablets).affected.find((a) => a.vnr === TABLETS)).toMatchObject({ pack: "Avelox", name: "Avelox 400 mg" });
    });
  });

  it("drops a report from the dashboard when the only pack on the shelf is of another route", async () => {
    await rolledBack(async (tx) => {
      const { s187, tablets, pharmacy } = await seed(tx);
      await tx`delete from watchlist_item where pharmacy_id = ${pharmacy} and vnr <> ${TABLETS}`;
      expect((await data.shelfNews(pharmacy, 5, tx)).map((n) => n.id)).toEqual([tablets]);
      expect(s187).not.toBe(tablets);
    });
  });

  it("counts the same reports on the shelf as the pack page shows", async () => {
    await rolledBack(async (tx) => {
      const { pharmacy } = await seed(tx);
      const shelf = await data.shelf(pharmacy, tx);
      expect(Object.fromEntries(shelf.map((r) => [r.vnr, r.signals]))).toEqual({ [TABLETS]: 1, [KABI]: 1, [DROPS]: 2 });
    });
  });
});
