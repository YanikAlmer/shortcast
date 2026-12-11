// The billing pages against a real Postgres (ARC-119): plan() with two paid subscription rows and with a location
// change that is not paid yet, and the one-open-checkout guard under two clicks at the same moment.
// Nothing calls CREEM. Needs TEST_DATABASE_URL (the local throwaway stack) with migration 0026 applied; without it
// these tests are skipped.

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const url = process.env.TEST_DATABASE_URL;
const run = `t119_${Date.now()}${process.pid}`;
let seq = 0;
const next = () => `${run}_${seq++}`;

describe.skipIf(!url)("billing pages on the database (ARC-119)", () => {
  let db: ReturnType<typeof postgres>;
  let plan: typeof import("./session").plan;
  let guard: typeof import("./billing-state");
  const owners: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url; // lib/sql.ts connects on import
    ({ plan } = await import("./session"));
    guard = await import("./billing-state");
    db = postgres(url!, { max: 4, prepare: false, onnotice: () => {} });
  });

  afterAll(async () => {
    if (owners.length) await db`delete from auth.users where id = any(${owners})`; // cascades to pharmacy and its rows
    await db.end();
    await (await import("./sql")).sql.end();
  });

  async function seedPharmacy(): Promise<string> {
    const [user] = await db<{ id: string }[]>`
      insert into auth.users (id, email) values (gen_random_uuid(), ${`billing-${next()}@example.com`}) returning id`;
    owners.push(user.id);
    const [pharmacy] = await db<{ id: string }[]>`insert into pharmacy (owner, name) values (${user.id}, 'Apteekki Kassa') returning id`;
    return pharmacy.id;
  }

  async function paidSubscription(pharmacyId: string, units: number, paidUnits: number, updatedAt: string) {
    const id = `sub_${next()}`;
    await db`insert into subscription (id, pharmacy_id, product_id, status, units, current_period_end, updated_at)
             values (${id}, ${pharmacyId}, 'prod_pharmacy', 'active', ${units}, now() + interval '20 days', ${updatedAt})`;
    await db`insert into credit_ledger (pharmacy_id, delta, reason, idem_key, ref)
             values (${pharmacyId}, ${100 * paidUnits}, 'subscription_grant', ${`creem:paid:tx_${next()}`}, ${id})`;
    return id;
  }

  it("plan() with two paid rows: paid, counted twice for the warning, the newest shown", async () => {
    const pharmacyId = await seedPharmacy();
    await paidSubscription(pharmacyId, 1, 1, "2026-12-09T10:00:00Z");
    const newest = await paidSubscription(pharmacyId, 1, 1, "2026-12-09T10:01:00Z");
    const p = await plan(pharmacyId);
    expect(p).toMatchObject({ paid: true, paidCount: 2, units: 1, watchLimit: 500, credits: 200 });
    expect(p.subscription?.id).toBe(newest);
  });

  it("plan() keeps the paid locations after units were raised in CREEM without a payment", async () => {
    const pharmacyId = await seedPharmacy();
    // subscription.paid for 1 location, then subscription.update wrote units = 50 (proration-none, nothing paid).
    await paidSubscription(pharmacyId, 50, 1, "2026-12-09T10:00:00Z");
    const p = await plan(pharmacyId);
    expect(p).toMatchObject({ units: 1, watchLimit: 500 });
    expect(p.subscription?.units).toBe(50); // the number for the next bill, shown apart
  });

  it("two subscription checkouts at the same moment: one opens, the other is held", async () => {
    const pharmacyId = await seedPharmacy();
    const one = guard.offerKey({ units: 1, trial: false }), three = guard.offerKey({ units: 3, trial: false });
    const claims = await Promise.all([
      guard.claimSubscriptionCheckout(db, pharmacyId, one),
      guard.claimSubscriptionCheckout(db, pharmacyId, three),
    ]);
    expect(claims.map((c) => c.kind).sort()).toEqual(["busy", "new"]);
    const won = claims.find((c) => c.kind === "new") as { kind: "new"; token: string };
    const wonOffer = claims[0].kind === "new" ? one : three;
    await guard.recordSubscriptionCheckout(db, pharmacyId, won.token, "https://checkout.example/ch_1");

    // The same offer again (the pharmacist closed CREEM's tab and clicked once more): back to the same page.
    expect(await guard.claimSubscriptionCheckout(db, pharmacyId, wonOffer)).toEqual({ kind: "reuse", url: "https://checkout.example/ch_1" });
    // Another offer inside the hold: held, with the time it opens again.
    const held = await guard.claimSubscriptionCheckout(db, pharmacyId, guard.offerKey({ units: 7, trial: false }));
    expect(held.kind).toBe("busy");

    // After the hold the slot is free again: an abandoned checkout does not lock the pharmacy out for good.
    await db`update subscription_checkout set opened_at = now() - interval '16 minutes' where pharmacy_id = ${pharmacyId}`;
    expect((await guard.claimSubscriptionCheckout(db, pharmacyId, guard.offerKey({ units: 7, trial: false }))).kind).toBe("new");
  });

  it("a checkout CREEM refused frees the slot at once, and an old claim cannot free a newer one", async () => {
    const pharmacyId = await seedPharmacy();
    const offer = guard.offerKey({ units: 1, trial: false });
    const first = await guard.claimSubscriptionCheckout(db, pharmacyId, offer) as { kind: "new"; token: string };
    await guard.releaseSubscriptionCheckout(db, pharmacyId, first.token);
    const second = await guard.claimSubscriptionCheckout(db, pharmacyId, offer) as { kind: "new"; token: string };
    expect(second.kind).toBe("new");
    await guard.releaseSubscriptionCheckout(db, pharmacyId, first.token);
    const [left] = await db`select claim from subscription_checkout where pharmacy_id = ${pharmacyId}`;
    expect(left.claim).toBe(second.token);
  });
});
