// The CREEM webhook route against a real Postgres: refunds and disputes in any order with their grant (ARC-105),
// and what each event sequence leaves in the ledger, the subscription row and plan() (ARC-118).
//
// Signed events are posted to the route's own POST handler, so the signature check, the event-id dedupe, the
// ledger and webhook_event are the real ones. Nothing calls CREEM. Event shapes follow the events CREEM test mode
// sent us (subscription.paid, checkout.completed, refund.created).
// Needs TEST_DATABASE_URL: a direct connection to the local throwaway stack, never the team's project.
// Without it these tests are skipped.

import { createHmac } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const url = process.env.TEST_DATABASE_URL;
const SECRET = "whsec_test_arc105";
const run = `t105_${Date.now()}${process.pid}`;
const PHARMACY_PRODUCT = `prod_pharmacy_${run}`;
const CREDITS_PRODUCT = `prod_credits_${run}`;
const MARKETPLACE_PRODUCT = `prod_marketplace_${run}`;

let seq = 0;
const next = () => `${run}_${seq++}`;

type Event = { id: string; eventType: string; created_at: number; object: Record<string, unknown> };

describe.skipIf(!url)("CREEM webhook: a reversal and its grant in any order (ARC-105)", () => {
  let db: ReturnType<typeof postgres>;
  let POST: (req: Request) => Promise<Response>;
  let plan: typeof import("./session").plan;
  const owners: string[] = [];
  const grants: string[] = []; // marketplace grants this run made

  beforeAll(async () => {
    process.env.DATABASE_URL = url; // lib/sql.ts connects on import
    process.env.CREEM_WEBHOOK_SECRET = SECRET;
    process.env.CREEM_PRODUCT_PHARMACY = PHARMACY_PRODUCT;
    process.env.CREEM_PRODUCT_CREDITS = CREDITS_PRODUCT;
    process.env.CREEM_PRODUCT_MARKETPLACE = MARKETPLACE_PRODUCT;
    process.env.MARKETPLACE_KEY_SECRET = `key_secret_${run}`;
    ({ POST } = await import("@/app/api/creem/webhook/route"));
    ({ plan } = await import("./session"));
    db = postgres(url!, { max: 2, prepare: false, onnotice: () => {} });
  });

  afterAll(async () => {
    // Only rows this run made: its events by their id, everything else through the pharmacy's owner.
    await db`delete from webhook_event where provider = 'creem' and event_id like ${`evt_${run}_%`}`;
    if (grants.length) {
      await db`delete from marketplace_order where grant_id = any(${grants})`;
      await db`delete from marketplace_grant where id = any(${grants})`;
    }
    if (owners.length) await db`delete from auth.users where id = any(${owners})`;
    await db.end();
    await (await import("./sql")).sql.end();
  });

  async function seedPharmacy(): Promise<string> {
    const [user] = await db<{ id: string }[]>`
      insert into auth.users (id, email) values (gen_random_uuid(), ${`creem-${next()}@example.com`}) returning id`;
    owners.push(user.id);
    const [pharmacy] = await db<{ id: string }[]>`insert into pharmacy (owner, name) values (${user.id}, 'Apteekki Kuitti') returning id`;
    return pharmacy.id;
  }

  async function deliver(event: Event) {
    const raw = JSON.stringify(event);
    const res = await POST(new Request("http://localhost/api/creem/webhook", {
      method: "POST", body: raw, headers: { "creem-signature": createHmac("sha256", SECRET).update(raw).digest("hex") },
    }));
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
  }

  const envelope = (eventType: string, object: Record<string, unknown>, createdAt = Date.now()): Event =>
    ({ id: `evt_${next()}`, eventType, created_at: createdAt, object });
  /** The same event sent again by hand: CREEM gives a resend a new event id. */
  const resent = (event: Event): Event => ({ ...event, id: `evt_${next()}` });

  /** One plan payment (100 credits) with the refund and the dispute of exactly that payment. */
  function planPayment(pharmacyId: string) {
    const n = next();
    const sub = `sub_${n}`, tx = `tran_${n}`, order = `ord_${n}`, customer = `cust_${n}`;
    const transaction = { id: tx, object: "transaction", amount: 4900, amount_paid: 5831, order, subscription: sub, customer };
    return {
      paid: envelope("subscription.paid", {
        id: sub, object: "subscription", product: { id: PHARMACY_PRODUCT }, customer: { id: customer }, status: "active",
        last_transaction_id: tx, last_transaction: transaction, items: [{ product_id: PHARMACY_PRODUCT, units: 1 }],
        current_period_end_date: "2027-01-09T00:00:00.000Z", metadata: { pharmacy_id: pharmacyId },
      }),
      refund: (refundAmount = 5831) => envelope("refund.created", {
        id: `ref_${next()}`, object: "refund", status: "succeeded", refund_amount: refundAmount, transaction, order: { id: order }, customer: { id: customer },
      }),
      dispute: () => envelope("dispute.created", { id: `disp_${next()}`, object: "dispute", amount: 5831, transaction }),
    };
  }

  /** One credit pack (50 credits) with its refund; `names` picks which ids the refund carries besides the transaction. */
  function packPayment(pharmacyId: string) {
    const n = next();
    const checkout = `ch_${n}`, order = `ord_${n}`, customer = `cust_${n}`;
    return {
      completed: envelope("checkout.completed", {
        id: checkout, object: "checkout", product: { id: CREDITS_PRODUCT }, customer: { id: customer }, status: "completed", units: 1,
        order: { id: order }, metadata: { pharmacy_id: pharmacyId },
      }),
      refund: (names: "checkout and order" | "order only") => envelope("refund.created", {
        id: `ref_${next()}`, object: "refund", status: "succeeded", refund_amount: 2356,
        transaction: { id: `tran_${n}`, object: "transaction", amount: 1900, amount_paid: 2356, order, customer },
        ...(names === "checkout and order" ? { checkout: { id: checkout } } : {}), order: { id: order }, customer: { id: customer },
      }),
    };
  }

  async function balance(pharmacyId: string): Promise<number> {
    const [row] = await db<{ balance: number }[]>`select coalesce(sum(delta), 0)::int balance from credit_ledger where pharmacy_id = ${pharmacyId}`;
    return row.balance;
  }
  async function clawbacks(pharmacyId: string) {
    return db<{ delta: number; reason: string }[]>`
      select delta, reason from credit_ledger where pharmacy_id = ${pharmacyId} and reason in ('creem_refund', 'creem_dispute') order by id`;
  }
  async function stored(event: Event) {
    const [row] = await db<{ processed: boolean; error: string | null }[]>`
      select processed_at is not null processed, error from webhook_event where provider = 'creem' and event_id = ${event.id}`;
    return row;
  }

  it("grant, then refund, each delivered twice: the credits go back once", async () => {
    const pharmacyId = await seedPharmacy();
    const pay = planPayment(pharmacyId), refund = pay.refund();
    for (const event of [pay.paid, pay.paid, refund, refund]) expect((await deliver(event)).status).toBe(200);
    expect(await balance(pharmacyId)).toBe(0);
    expect(await clawbacks(pharmacyId)).toEqual([{ delta: -100, reason: "creem_refund" }]);
  });

  it("refund, then grant: the refund waits and is applied when the grant arrives, once", async () => {
    const pharmacyId = await seedPharmacy();
    const pay = planPayment(pharmacyId), refund = pay.refund();

    const early = await deliver(refund);
    expect(early).toEqual({ status: 200, body: { ok: true, action: "clawback", waiting: true } });
    expect(await stored(refund)).toMatchObject({ processed: false, error: expect.stringContaining("waiting for its grant") });
    expect(await balance(pharmacyId)).toBe(0);

    expect((await deliver(pay.paid)).status).toBe(200);
    expect(await balance(pharmacyId)).toBe(0); // +100 granted, -100 taken back
    expect(await clawbacks(pharmacyId)).toEqual([{ delta: -100, reason: "creem_refund" }]);
    expect(await stored(refund)).toEqual({ processed: true, error: null });

    // Each delivered again, as a retry (same id) and as a hand resend (new id): nothing more happens.
    for (const event of [refund, pay.paid, resent(refund), resent(pay.paid)]) expect((await deliver(event)).status).toBe(200);
    expect(await balance(pharmacyId)).toBe(0);
    expect(await clawbacks(pharmacyId)).toEqual([{ delta: -100, reason: "creem_refund" }]);
  });

  it("refund twice, then grant twice", async () => {
    const pharmacyId = await seedPharmacy();
    const pay = planPayment(pharmacyId), refund = pay.refund();
    for (const event of [refund, refund, pay.paid, pay.paid]) expect((await deliver(event)).status).toBe(200);
    expect(await balance(pharmacyId)).toBe(0);
    expect(await clawbacks(pharmacyId)).toEqual([{ delta: -100, reason: "creem_refund" }]);
  });

  it("a dispute before its grant takes the whole grant back when it arrives", async () => {
    const pharmacyId = await seedPharmacy();
    const pay = planPayment(pharmacyId), dispute = pay.dispute();
    expect((await deliver(dispute)).body).toMatchObject({ waiting: true });
    await deliver(pay.paid);
    await deliver(dispute);
    expect(await balance(pharmacyId)).toBe(0);
    expect(await clawbacks(pharmacyId)).toEqual([{ delta: -100, reason: "creem_dispute" }]);
  });

  it("a partial refund before its grant takes back its share", async () => {
    const pharmacyId = await seedPharmacy();
    const pay = planPayment(pharmacyId);
    await deliver(pay.refund(2916)); // just over half of 5831
    await deliver(pay.paid);
    expect(await clawbacks(pharmacyId)).toEqual([{ delta: -51, reason: "creem_refund" }]);
    expect(await balance(pharmacyId)).toBe(49);
  });

  it("a credit pack refund that names only the order finds the pack, before and after the grant", async () => {
    for (const order of ["grant first", "refund first"] as const) {
      const pharmacyId = await seedPharmacy();
      const pack = packPayment(pharmacyId), refund = pack.refund("order only");
      for (const event of order === "grant first" ? [pack.completed, refund, refund] : [refund, pack.completed, pack.completed]) {
        expect((await deliver(event)).status).toBe(200);
      }
      expect(await clawbacks(pharmacyId), order).toEqual([{ delta: -50, reason: "creem_refund" }]);
      expect(await balance(pharmacyId), order).toBe(0);
      expect(await stored(refund), order).toEqual({ processed: true, error: null });
    }
  });

  it("a waiting refund is applied only to its own payment's grant", async () => {
    const pharmacyId = await seedPharmacy();
    const first = planPayment(pharmacyId), second = planPayment(pharmacyId);
    const refundOfSecond = second.refund();
    await deliver(refundOfSecond);
    await deliver(first.paid);
    expect(await balance(pharmacyId)).toBe(100); // the first payment was not refunded
    expect(await stored(refundOfSecond)).toMatchObject({ processed: false });
    await deliver(second.paid);
    expect(await balance(pharmacyId)).toBe(100); // 200 granted, the second 100 taken back
    expect(await clawbacks(pharmacyId)).toEqual([{ delta: -100, reason: "creem_refund" }]);
  });

  it("refund and grant delivered at the same moment, 20 rounds: the credits always go back once", async () => {
    const wrong: string[] = [];
    for (let round = 1; round <= 20; round++) {
      const pharmacyId = await seedPharmacy();
      const pack = packPayment(pharmacyId), refund = pack.refund("checkout and order");
      const answers = await Promise.all([deliver(refund), deliver(pack.completed)]);
      const left = await balance(pharmacyId), back = await clawbacks(pharmacyId), kept = await stored(refund);
      if (answers.some((a) => a.status !== 200) || left !== 0 || back.length !== 1 || !kept.processed) {
        wrong.push(`round ${round}: http ${answers.map((a) => a.status).join("/")}, balance ${left}, ${back.length} clawback rows, refund processed ${kept.processed}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  // ───────── ARC-118: what the subscription row and the plan end as, sequence by sequence ─────────

  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  const tx = () => `tran_${next()}`;

  /** One CREEM subscription of a pharmacy: its payments, their reversals and its status events. */
  function subscriptionOf(pharmacyId: string, opts: { customer?: string } = {}) {
    const n = next();
    const sub = `sub_${n}`, customer = opts.customer ?? `cust_${n}`;
    const base = { id: sub, object: "subscription", product: { id: PHARMACY_PRODUCT }, customer: { id: customer } };
    const transaction = (id: string) => ({ id, object: "transaction", amount: 4900, amount_paid: 5831, subscription: sub, customer });
    return {
      sub,
      /** `metadata: false` is the renewal CREEM sent on 3 Dec: no metadata.pharmacy_id. */
      paid: (id: string, o: { units?: number; metadata?: boolean; transaction?: boolean } = {}) => envelope("subscription.paid", {
        ...base, status: "active", items: [{ product_id: PHARMACY_PRODUCT, units: o.units ?? 1 }], current_period_end_date: inDays(30),
        ...(o.transaction === false ? {} : { last_transaction_id: id, last_transaction: transaction(id) }),
        ...(o.metadata === false ? {} : { metadata: { pharmacy_id: pharmacyId } }),
      }),
      refund: (id: string, refundAmount = 5831) => envelope("refund.created", {
        id: `ref_${next()}`, object: "refund", status: "succeeded", refund_amount: refundAmount, transaction: transaction(id), customer: { id: customer },
      }),
      dispute: (id: string) => envelope("dispute.created", { id: `disp_${next()}`, object: "dispute", amount: 5831, transaction: transaction(id) }),
      /** A status event as CREEM sends it for this subscription: no metadata, and only the fields given. */
      status: (type: string, fields: Record<string, unknown> = {}) => envelope(`subscription.${type}`, { ...base, ...fields }),
    };
  }

  /** The rows a sequence leaves: the pharmacy's ledger in order, the subscription's status, and what plan() says. */
  async function rowsOf(pharmacyId: string, sub: string) {
    const ledger = await db<{ delta: number; reason: string }[]>`select delta, reason from credit_ledger where pharmacy_id = ${pharmacyId} order by id`;
    const [row] = await db<{ status: string; units: number }[]>`select status, units from subscription where id = ${sub}`;
    return {
      ledger: ledger.map((l) => `${l.delta > 0 ? "+" : ""}${l.delta} ${l.reason}`),
      status: row?.status ?? null, units: row?.units ?? null, paid: (await plan(pharmacyId)).paid,
    };
  }
  const ok = async (...events: Event[]) => {
    for (const event of events) expect((await deliver(event)).status, event.eventType).toBe(200);
  };

  describe("a refund or dispute and the plan (ARC-118)", () => {
    it("refund, then renewal: the full refund ends the plan, the next payment turns it on again", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId), first = tx();
      await ok(s.paid(first));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant"], status: "active", units: 1, paid: true });
      await ok(s.refund(first));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant", "-100 creem_refund"], status: "refunded", units: 1, paid: false });
      await ok(s.paid(tx()));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({
        ledger: ["+100 subscription_grant", "-100 creem_refund", "+100 subscription_grant"], status: "active", units: 1, paid: true });
      expect((await plan(pharmacyId)).units).toBe(1); // ARC-119: locations from the newest grant of this subscription
    });

    it("a partial refund keeps the plan; a second one that completes the payment ends it", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId), first = tx();
      await ok(s.paid(first), s.refund(first, 2916)); // just over half of 5831
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant", "-51 creem_refund"], status: "active", units: 1, paid: true });
      await ok(s.refund(first, 2915));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({
        ledger: ["+100 subscription_grant", "-51 creem_refund", "-49 creem_refund"], status: "refunded", units: 1, paid: false });
    });

    it("the refunded payment's own event, sent again by hand, does not turn the plan back on", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId), first = tx(), paid = s.paid(first);
      await ok(paid, s.refund(first), resent(paid));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant", "-100 creem_refund"], status: "refunded", units: 1, paid: false });
    });

    it("a refund of last month's payment after the renewal keeps the month that was paid again", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId), first = tx();
      await ok(s.paid(first), s.paid(tx()), s.refund(first));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({
        ledger: ["+100 subscription_grant", "+100 subscription_grant", "-100 creem_refund"], status: "active", units: 1, paid: true });
    });

    it("refund before its payment: the plan ends when the waiting refund is applied", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId), first = tx(), refund = s.refund(first);
      expect((await deliver(refund)).body).toMatchObject({ waiting: true });
      await ok(s.paid(first));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant", "-100 creem_refund"], status: "refunded", units: 1, paid: false });
      expect(await stored(refund)).toMatchObject({ processed: true, error: null });
    });

    it("dispute, then the subscription's own cancel event; and the other way round", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId), first = tx();
      await ok(s.paid(first), s.dispute(first));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant", "-100 creem_dispute"], status: "disputed", units: 1, paid: false });
      await ok(s.status("canceled", { status: "canceled" }));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant", "-100 creem_dispute"], status: "canceled", units: 1, paid: false });

      const other = await seedPharmacy();
      const o = subscriptionOf(other), payment = tx();
      await ok(o.paid(payment), o.status("canceled", { status: "canceled" }), o.dispute(payment));
      expect(await rowsOf(other, o.sub)).toEqual({ ledger: ["+100 subscription_grant", "-100 creem_dispute"], status: "canceled", units: 1, paid: false });
    });

    it("after a full refund an event that still says active does not turn the plan on; only a payment does", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId), first = tx();
      await ok(s.paid(first), s.refund(first));
      // CREEM keeps the subscription running after a refund: a location change still arrives as active.
      await ok(s.status("update", { status: "active", items: [{ product_id: PHARMACY_PRODUCT, units: 2 }] }));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant", "-100 creem_refund"], status: "refunded", units: 2, paid: false });
      await ok(s.paid(tx(), { units: 2 }));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({
        ledger: ["+100 subscription_grant", "-100 creem_refund", "+200 subscription_grant"], status: "active", units: 2, paid: true });
    });
  });

  describe("a status event without object.status (ARC-118)", () => {
    it("a statusless update after a cancel leaves the subscription canceled", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId);
      await ok(s.paid(tx()), s.status("canceled"));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant"], status: "canceled", units: 1, paid: false });
      await ok(s.status("update", { items: [{ product_id: PHARMACY_PRODUCT, units: 3 }] }));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant"], status: "canceled", units: 3, paid: false });
    });

    it("every status event stores the status its type names", async () => {
      const got: Record<string, string | null> = {};
      const types = ["active", "trialing", "canceled", "scheduled_cancel", "past_due", "unpaid", "paused", "expired"];
      for (const type of types) {
        const pharmacyId = await seedPharmacy();
        const s = subscriptionOf(pharmacyId);
        await ok(s.paid(tx()), s.status(type));
        got[type] = (await rowsOf(pharmacyId, s.sub)).status;
      }
      expect(got).toEqual(Object.fromEntries(types.map((t) => [t, t])));
    });

    it("a statusless update for a subscription we have no row for writes none", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId);
      await ok(s.status("update", { metadata: { pharmacy_id: pharmacyId }, current_period_end_date: inDays(30) }));
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: [], status: null, units: null, paid: false });
    });
  });

  describe("the pharmacy of a subscription event (ARC-118)", () => {
    it("a renewal without metadata credits the subscription's pharmacy, not the one its customer id is linked to", async () => {
      const a = await seedPharmacy(), b = await seedPharmacy();
      const customer = `cust_${next()}`;
      await db`update pharmacy set creem_customer_id = ${customer} where id = ${a}`; // A paid first with this billing e-mail
      const s = subscriptionOf(b, { customer });
      await ok(s.paid(tx()), s.paid(tx(), { metadata: false }));
      expect(await rowsOf(b, s.sub)).toEqual({ ledger: ["+100 subscription_grant", "+100 subscription_grant"], status: "active", units: 1, paid: true });
      expect((await rowsOf(a, s.sub)).ledger).toEqual([]);
      const feed = await db`select 1 from event_log where pharmacy_id = ${a}`;
      expect(feed).toHaveLength(0);
    });

    it("a cancel without metadata reaches a subscription whose customer id was never linked", async () => {
      const pharmacyId = await seedPharmacy();
      await db`update pharmacy set creem_customer_id = ${`cust_${next()}`} where id = ${pharmacyId}`; // linked by an earlier purchase
      const s = subscriptionOf(pharmacyId); // bought with another e-mail: a second CREEM customer
      await ok(s.paid(tx()));
      expect((await deliver(s.status("canceled", { status: "canceled" }))).status).toBe(200); // was 500 until CREEM gave up
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant"], status: "canceled", units: 1, paid: false });
    });
  });

  describe("one event, delivered more than once (ARC-118)", () => {
    const feedOf = (pharmacyId: string, event: Event) =>
      db`select message from event_log where pharmacy_id = ${pharmacyId} and message like ${`%${event.id})%`}`;

    it("two deliveries at the same moment, 10 rounds: one does the work, the other is sent away, the retry is a duplicate", async () => {
      const wrong: string[] = [], seen = new Set<string>();
      for (let round = 1; round <= 10; round++) {
        const pharmacyId = await seedPharmacy();
        const s = subscriptionOf(pharmacyId), paid = s.paid(tx());
        const codes = (await Promise.all([deliver(paid), deliver(paid)])).map((a) => a.status).sort().join("/");
        seen.add(codes);
        const retry = await deliver(paid);
        const rows = await rowsOf(pharmacyId, s.sub), lines = await feedOf(pharmacyId, paid);
        // 200/200 is the second arriving after the first had finished: a duplicate, which does nothing either.
        if (!["200/503", "200/200"].includes(codes) || retry.body?.duplicate !== true || rows.ledger.length !== 1 || !rows.paid || lines.length !== 1) {
          wrong.push(`round ${round}: http ${codes}, retry ${JSON.stringify(retry.body)}, ledger ${rows.ledger.join(", ")}, ${lines.length} lines in the feed`);
        }
      }
      expect(wrong).toEqual([]);
      expect([...seen]).toContain("200/503"); // the two did meet, so the claim was what kept the second out
    }, 120_000);

    it("the refund of a plan payment delivered twice at the same moment, 10 rounds: one clawback, one line, the plan off", async () => {
      const wrong: string[] = [];
      for (let round = 1; round <= 10; round++) {
        const pharmacyId = await seedPharmacy();
        const s = subscriptionOf(pharmacyId), first = tx(), refund = s.refund(first);
        await ok(s.paid(first));
        const codes = (await Promise.all([deliver(refund), deliver(refund)])).map((a) => a.status).sort().join("/");
        const rows = await rowsOf(pharmacyId, s.sub), lines = await feedOf(pharmacyId, refund);
        if (!["200/503", "200/200"].includes(codes) || rows.ledger.join() !== "+100 subscription_grant,-100 creem_refund"
          || rows.status !== "refunded" || rows.paid || lines.length !== 1) {
          wrong.push(`round ${round}: http ${codes}, ledger ${rows.ledger.join(", ")}, status ${rows.status}, ${lines.length} lines in the feed`);
        }
      }
      expect(wrong).toEqual([]);
    }, 120_000);

    it("a delivery that died keeps its claim for 2 minutes, then the next delivery takes the event over", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId), paid = s.paid(tx());
      const claim = (at: Date) => `processing since ${at.toISOString()}`;
      // What a delivery leaves behind when its process is killed right after it claimed the event.
      await db`insert into webhook_event (provider, event_id, event_type, payload, error)
               values ('creem', ${paid.id}, ${paid.eventType}, ${db.json(paid as never)}, ${claim(new Date())})`;
      expect((await deliver(paid)).status).toBe(503);
      expect((await rowsOf(pharmacyId, s.sub)).ledger).toEqual([]);
      await db`update webhook_event set error = ${claim(new Date(Date.now() - 3 * 60_000))} where provider = 'creem' and event_id = ${paid.id}`;
      expect((await deliver(paid)).status).toBe(200);
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant"], status: "active", units: 1, paid: true });
      expect(await stored(paid)).toMatchObject({ processed: true, error: null });
    });
  });

  describe("what webhook_event keeps (ARC-118)", () => {
    it("a waiting refund is found behind more than 100 newer waiting refunds of other payments", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId), first = tx(), refund = s.refund(first);
      expect((await deliver(refund)).body).toMatchObject({ waiting: true });
      // Refunds of the other project in the shared test store: they never find a grant of ours and wait for good.
      // All of it is dated 2020, so on the shared test database these rows are never among another run's newest.
      const prefix = `evt_${next()}_other_`;
      await db`update webhook_event set received_at = '2020-01-01' where provider = 'creem' and event_id = ${refund.id}`;
      await db`
        insert into webhook_event (provider, event_id, event_type, received_at, error, payload)
        select 'creem', ${prefix}::text || n, 'refund.created', '2020-01-02', 'waiting for its grant: no grant of ours for this payment yet',
          jsonb_build_object('id', ${prefix}::text || n, 'eventType', 'refund.created', 'object', jsonb_build_object(
            'id', 'ref_' || ${prefix}::text || n, 'status', 'succeeded', 'transaction', jsonb_build_object('id', 'tran_' || ${prefix}::text || n)))
        from generate_series(1, 101) n`;
      try {
        await ok(s.paid(first));
      } finally {
        await db`delete from webhook_event where provider = 'creem' and event_id like ${`${prefix}%`}`;
      }
      expect(await rowsOf(pharmacyId, s.sub)).toEqual({ ledger: ["+100 subscription_grant", "-100 creem_refund"], status: "refunded", units: 1, paid: false });
      expect(await stored(refund)).toMatchObject({ processed: true, error: null });
    });

    it("an ignored event is processed and, with migration 0028, keeps its reason", async () => {
      const pharmacyId = await seedPharmacy();
      const s = subscriptionOf(pharmacyId), noTransaction = s.paid("", { transaction: false }), paid = s.paid(tx());
      expect(await deliver(noTransaction)).toEqual({ status: 200, body: { ok: true, action: "ignore" } });
      await ok(paid);
      expect(await stored(noTransaction)).toMatchObject({ processed: true, error: null });
      const [column] = await db`
        select 1 from information_schema.columns where table_schema = 'public' and table_name = 'webhook_event' and column_name = 'outcome'`;
      if (!column) return; // the team database before 0028: the events are handled, no outcome is stored
      const outcomes = await db<{ event_id: string; outcome: string | null }[]>`
        select event_id, outcome from webhook_event where provider = 'creem' and event_id in ${db([noTransaction.id, paid.id])}`;
      const of = (event: Event) => outcomes.find((o) => o.event_id === event.id)?.outcome;
      expect(of(noTransaction)).toContain("without a transaction id");
      expect(of(paid)).toContain("+100 credits");
    });

    it("a marketplace grant request is recorded, and its retry gets the same key again", async () => {
      const grantId = `grant_${next()}`;
      grants.push(grantId);
      const request = envelope("marketplace.grant.requested", {
        action: "provision", grantId, operationId: `op_${next()}`, productId: MARKETPLACE_PRODUCT, test: true, order: { id: `ord_${next()}` },
      });
      const first = await deliver(request);
      expect(first).toMatchObject({ status: 200, body: { status: "ready", account_ref: grantId, env: { SHORTCAST_API_KEY: expect.stringMatching(/^sc_[a-f0-9]{64}$/) } } });
      expect(await stored(request)).toMatchObject({ processed: true, error: null });
      expect(await deliver(request)).toEqual(first); // never "duplicate": CREEM reads the key from this answer
      const [kept] = await db<{ payload: string }[]>`select payload::text payload from webhook_event where provider = 'creem' and event_id = ${request.id}`;
      expect(kept.payload).not.toContain((first.body!.env as { SHORTCAST_API_KEY: string }).SHORTCAST_API_KEY);
    });
  });
});
