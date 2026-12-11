// One lock per pharmacy for everything that spends or takes back credits (ARC-98), against a real Postgres.
//
// The app's own paths (chargePlan, clawBack, reportStockoutWithBonus in credits.ts) and the database function
// debit_credit (Heads-up, the stock line) must wait for each other, or the last credit can be spent twice.
// Needs TEST_DATABASE_URL: a direct connection to the local throwaway stack, never the team's project.
// Without it these tests are skipped.

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const url = process.env.TEST_DATABASE_URL;
const KETIPINOR_DEPOT_300 = "384498"; // a real pack in Fimea's register

let seq = 0;
const unique = () => `${Date.now()}${process.pid}${seq++}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!url)("credits: one lock per pharmacy (ARC-98)", () => {
  let other: ReturnType<typeof postgres>; // a second client, so the two sides never share a connection
  let credits: typeof import("./credits");
  const owners: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url; // lib/sql.ts connects on import
    credits = await import("./credits");
    other = postgres(url!, { max: 3, prepare: false, onnotice: () => {} });
  });

  afterAll(async () => {
    // Deleting the owner removes the pharmacy and, through it, every row these tests wrote.
    if (owners.length) await other`delete from auth.users where id = any(${owners})`;
    await other.end();
    await (await import("./sql")).sql.end();
  });

  async function seedPharmacy(balance: number): Promise<string> {
    const id = unique();
    const [user] = await other<{ id: string }[]>`
      insert into auth.users (id, email) values (gen_random_uuid(), ${`credits-${id}@example.com`}) returning id`;
    owners.push(user.id);
    const [pharmacy] = await other<{ id: string }[]>`
      insert into pharmacy (owner, name) values (${user.id}, 'Apteekki Lukko') returning id`;
    if (balance) await grant(pharmacy.id, balance);
    return pharmacy.id;
  }

  const grant = (pharmacyId: string, delta: number) =>
    other`insert into credit_ledger (pharmacy_id, delta, reason, idem_key) values (${pharmacyId}, ${delta}, 'manual', ${`test:${unique()}`})`;

  async function balance(pharmacyId: string): Promise<number> {
    const [row] = await other<{ balance: number }[]>`
      select coalesce(sum(delta), 0)::int balance from credit_ledger where pharmacy_id = ${pharmacyId}`;
    return row.balance;
  }

  const charge = (pharmacyId: string) =>
    credits.chargePlan({ pharmacyId, idemKey: `test-plan:${unique()}`, vnr: KETIPINOR_DEPOT_300, ladder: [], note: "", answered: true });

  /**
   * Runs debit_credit in a transaction that stays open on its own connection, starts `work` meanwhile, and
   * reports whether `work` was still waiting after 400 ms. Then ends the transaction and returns what `work` gave.
   */
  async function whileDebitIsOpen<T>(pharmacyId: string, end: "commit" | "rollback", work: () => Promise<T>) {
    const conn = await other.reserve();
    let pending: Promise<T> | undefined;
    try {
      await conn`begin`;
      const [{ debit_credit: debit }] = await conn<{ debit_credit: string }[]>`
        select debit_credit(${pharmacyId}::uuid, 'heads_up', ${`test-debit:${unique()}`})`;
      pending = work();
      const waited = await Promise.race([pending.then(() => false), sleep(400).then(() => true)]);
      await conn.unsafe(end);
      return { debit, waited, result: await pending };
    } catch (e) {
      await conn`rollback`.catch(() => {});
      await pending?.catch(() => {});
      throw e;
    } finally {
      conn.release();
    }
  }

  it("a plan charge waits for a comms debit in progress and cannot spend the same last credit", async () => {
    const pharmacyId = await seedPharmacy(1);
    const r = await whileDebitIsOpen(pharmacyId, "commit", () => charge(pharmacyId));
    expect(r.debit).toBe("ok");
    expect(r.waited).toBe(true);
    expect(r.result).toEqual({ outcome: "insufficient", balance: 0 });
    expect(await balance(pharmacyId)).toBe(0);
  });

  it("a clawback waits for a comms debit in progress", async () => {
    const pharmacyId = await seedPharmacy(0);
    const grantKey = `creem:paid:test_${unique()}`;
    await other`insert into credit_ledger (pharmacy_id, delta, reason, idem_key) values (${pharmacyId}, 100, 'subscription_grant', ${grantKey})`;
    const r = await whileDebitIsOpen(pharmacyId, "rollback", () =>
      credits.clawBack({ idemKey: `creem:refund:test_${unique()}`, grantKeys: [grantKey], share: 1, reason: "creem_refund" }));
    expect(r.waited).toBe(true);
    expect(r.result).toMatchObject({ taken: 100, replayed: false });
    expect(await balance(pharmacyId)).toBe(0);
  });

  it("a stock-out report waits for a comms debit in progress", async () => {
    const pharmacyId = await seedPharmacy(1);
    const r = await whileDebitIsOpen(pharmacyId, "rollback", () =>
      credits.reportStockoutWithBonus(pharmacyId, KETIPINOR_DEPOT_300, null, 1));
    expect(r.waited).toBe(true);
    expect(r.result).toEqual({ bonus: false }); // not on this pharmacy's watchlist
  });

  it("with one credit left, a plan charge and a comms debit started together: exactly one succeeds, 40 rounds", async () => {
    const pharmacyId = await seedPharmacy(0);
    const wrong: string[] = [];
    for (let round = 1; round <= 40; round++) {
      await grant(pharmacyId, 1 - (await balance(pharmacyId))); // back to exactly one credit
      const [plan, [{ debit_credit: debit }]] = await Promise.all([
        charge(pharmacyId),
        other<{ debit_credit: string }[]>`select debit_credit(${pharmacyId}::uuid, 'stock_inquiry', ${`test-debit:${unique()}`})`,
      ]);
      const spent = (plan.outcome === "charged" ? 1 : 0) + (debit === "ok" ? 1 : 0);
      const left = await balance(pharmacyId);
      if (spent !== 1 || left !== 0) wrong.push(`round ${round}: plan ${plan.outcome}, debit ${debit}, balance ${left}`);
    }
    expect(wrong).toEqual([]);
  }, 120_000);
});
