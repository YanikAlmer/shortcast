// The marketplace lookup against a real Postgres: expected_end_precision is read from signal.raw (ARC-70).
//
// Seeds its own grant, order and signals, calls the route's GET handler with a bearer key and deletes them again.
// Needs TEST_DATABASE_URL: a direct connection to the local throwaway stack, never the team's project.
// Without it these tests are skipped.

import { createHash } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const url = process.env.TEST_DATABASE_URL;
const run = `t70_${Date.now()}${process.pid}`;
const key = "sc_" + createHash("sha256").update(run).digest("hex");
const source = (n: string) => `https://example.org/${run}/${n}`;
// A second paid grant and a review grant for the ARC-118 cases, so the first test's count of 4 stays its own.
const run2 = `${run}_b`, review = `${run}_review`;
const key2 = "sc_" + createHash("sha256").update(run2).digest("hex");
const reviewKey = "sc_" + createHash("sha256").update(review).digest("hex");
const hashOf = (k: string) => createHash("sha256").update(k).digest("hex");

describe.skipIf(!url)("marketplace lookup: return date precision (ARC-70)", () => {
  let db: ReturnType<typeof postgres>;
  let GET: (req: Request) => Promise<Response>;
  let vnr = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = url; // lib/sql.ts connects on import
    ({ GET } = await import("@/app/api/marketplace/shortage/route"));
    db = postgres(url!, { max: 2, prepare: false, onnotice: () => {} });
    const [pack] = await db<{ vnr: string; product_id: string }[]>`
      select vnr, product_id from pack where vnr ~ '^[0-9]{6}$' and product_id is not null order by vnr limit 1`;
    vnr = pack.vnr;
    await db`insert into marketplace_grant (id, test, key_hash) values (${run}, false, ${createHash("sha256").update(key).digest("hex")})`;
    await db`insert into marketplace_order (grant_id, order_id, remaining) values (${run}, ${run}, 5)`;
    await db`insert into marketplace_grant (id, test, key_hash) values (${run2}, false, ${hashOf(key2)}), (${review}, true, ${hashOf(reviewKey)})`;
    await db`insert into marketplace_order (grant_id, order_id, remaining) values (${run2}, ${run2}, 20)`;
    // Published in the future so they sort first among any other signals on this product.
    const seed = [
      { n: "month", end: "2027-03-31", raw: { expected_end_precision: "month" }, at: "2099-01-03" },
      { n: "day", end: "2027-02-14", raw: { expected_end_precision: "day" }, at: "2099-01-02" },
      { n: "old", end: "2027-04-30", raw: { expected_end: "2027-04-30" }, at: "2099-01-01" },
    ];
    for (const s of seed) {
      const [sig] = await db<{ id: string }[]>`
        insert into signal (dedupe_key, kind, country, cause_quote, expected_end, published_at, source_url, source_domain, via, raw)
        values (${`${run}_${s.n}`}, 'foreign_shortage', 'FR', 'Rupture de stock.', ${s.end}, ${s.at}, ${source(s.n)},
                'example.org', 'search', ${db.json(s.raw)})
        returning id`;
      await db`insert into signal_product (signal_id, product_id, match_on, score) values (${sig.id}, ${pack.product_id}, 'substance', 1)`;
    }
  });

  afterAll(async () => {
    await db`delete from signal where dedupe_key like ${`${run}_%`}`;
    await db`delete from marketplace_order where grant_id = any(${[run, run2, review]})`;
    await db`delete from marketplace_grant where id = any(${[run, run2, review]})`;
    await db.end();
    await (await import("./sql")).sql.end();
  });

  const ask = (bearer: string, query = "") =>
    GET(new Request(`http://localhost/api/marketplace/shortage${query}`, { headers: { authorization: `Bearer ${bearer}` } }));

  it("returns expected_end_precision next to every expected_end", async () => {
    const res = await GET(new Request(`http://localhost/api/marketplace/shortage?vnr=${vnr}`, { headers: { authorization: `Bearer ${key}` } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    const mine = (body.signals as { source_url: string }[]).filter((s) => s.source_url.includes(run));
    expect(mine.map((s) => Object.fromEntries(Object.entries(s).filter(([k]) => k.startsWith("expected_end"))))).toEqual([
      { expected_end: "2027-03-31T00:00:00.000Z", expected_end_precision: "month" },
      { expected_end: "2027-02-14T00:00:00.000Z", expected_end_precision: "day" },
      { expected_end: "2027-04-30T00:00:00.000Z", expected_end_precision: null },
    ]);
    expect(body.requests_remaining).toBe(4);
  });

  it("in_shortage is today's shortage list, also where the register's own flag says otherwise (ARC-118)", async () => {
    type Pick = { vnr: string; flag: boolean; listed: boolean };
    const pick = (flag: boolean, listed: boolean) => db<Pick[]>`
      select p.vnr, p.in_shortage flag, coalesce(sc.active, false) listed
      from pack p left join shortage_current sc on sc.vnr = p.vnr
      where p.vnr ~ '^[0-9]{6}$' and p.in_shortage = ${flag} and coalesce(sc.active, false) = ${listed} order by p.vnr limit 1`;
    // One pack of each kind the local register has: flag without a listing, a listing without the flag, both.
    const packs = [...await pick(true, false), ...await pick(false, true), ...await pick(true, true)];
    expect(packs.length).toBeGreaterThan(0);
    const got: Record<string, boolean> = {};
    for (const p of packs) got[p.vnr] = (await (await ask(key2, `?vnr=${p.vnr}`)).json()).in_shortage;
    expect(got).toEqual(Object.fromEntries(packs.map((p) => [p.vnr, p.listed])));
  });

  it("what costs nothing does not wait for the grant's row lock; a paid lookup does (ARC-118)", async () => {
    const [{ missing }] = await db<{ missing: string }[]>`
      select lpad(n::text, 6, '0') missing from generate_series(999999, 990000, -1) n
      where not exists (select 1 from pack where vnr = lpad(n::text, 6, '0')) limit 1`;
    const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<"waiting">((r) => setTimeout(() => r("waiting"), ms))]);
    let paid!: Promise<Response>;
    // Another request of the same key holds the grant's row, as a paid lookup does while it runs.
    const locked = await db.begin(async (tx) => {
      await tx`select 1 from marketplace_grant where id = any(${[run2, review]}) for update`;
      const free = await within(Promise.all([ask(key2), ask(key2, `?vnr=${missing}`), ask(reviewKey, `?vnr=${vnr}`)]), 5_000);
      paid = ask(key2, `?vnr=${vnr}`);
      return { free, paid: await within(paid, 500) };
    });
    expect(locked.free === "waiting" ? locked.free : locked.free.map((r) => r.status)).toEqual([200, 404, 403]);
    expect(locked.paid).toBe("waiting");
    expect((await paid).status).toBe(200); // answered once the lock is gone
  });
});
