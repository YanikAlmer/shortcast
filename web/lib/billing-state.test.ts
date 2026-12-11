import { describe, expect, it } from "vitest";
import { planOf } from "./access";
import { CHECKOUT_HOLD_MS, checkoutWaiting, claimSubscriptionCheckout, offerKey, openCheckoutAnswer, planLine } from "./billing-state";
import { DICTS } from "./i18n";

const now = new Date("2026-12-09T12:00:00Z");
const ago = (s: number) => new Date(now.getTime() - s * 1000);
const since = (s: number) => String(ago(s).getTime());
const free = { paid: false, subscription: null };
const active = { paid: true, subscription: { status: "active" } };
const trialing = { paid: true, subscription: { status: "trialing" } };
const row = (reason: string, secondsAgo: number, delta = 1) => ({ delta, reason, created_at: ago(secondsAgo) });

describe("waiting for CREEM's webhook after checkout (ARC-119)", () => {
  it("keeps waiting when a one-minute-old bonus row is the only recent grant", () => {
    // Checkout opened 30 s ago; the sensor bonus came 60 s ago. The old rule (any positive row of 3 minutes) stopped here.
    const ledger = [row("sensor_bonus", 60)];
    expect(checkoutWaiting({ checkout: "complete", offer: "subscription", since: since(30) }, free, ledger, now)).toBe(true);
    expect(checkoutWaiting({ checkout: "complete", offer: "credits", since: since(30) }, free, ledger, now)).toBe(true);
  });

  it("does not stop on a bonus that came after the checkout either: only the grant bought counts", () => {
    const ledger = [row("sensor_bonus", 5)];
    expect(checkoutWaiting({ checkout: "complete", offer: "credits", since: since(30) }, free, ledger, now)).toBe(true);
  });

  it("stops once the credit pack's grant newer than the checkout is in", () => {
    const ledger = [row("credit_pack", 5, 50), row("sensor_bonus", 60)];
    expect(checkoutWaiting({ checkout: "complete", offer: "credits", since: since(30) }, free, ledger, now)).toBe(false);
  });

  it("a plan stops when it is paid and its grant arrived, not on the plan row alone", () => {
    expect(checkoutWaiting({ checkout: "complete", offer: "subscription", since: since(30) }, active, [], now)).toBe(true);
    expect(checkoutWaiting({ checkout: "complete", offer: "subscription", since: since(30) }, active, [row("subscription_grant", 3, 100)], now)).toBe(false);
  });

  it("a trial stops as soon as the plan is on, with no ledger row at all", () => {
    expect(checkoutWaiting({ checkout: "complete", offer: "trial", since: since(30) }, trialing, [], now)).toBe(false);
    expect(checkoutWaiting({ checkout: "complete", offer: "trial", since: since(30) }, free, [], now)).toBe(true);
  });

  it("an older return address without offer and time still stops on a trialing plan", () => {
    expect(checkoutWaiting({ checkout: "complete" }, trialing, [], now)).toBe(false);
    expect(checkoutWaiting({ checkout: "complete" }, free, [], now)).toBe(true);
    expect(checkoutWaiting({ checkout: "complete" }, free, [row("credit_pack", 10, 50)], now)).toBe(false);
  });

  it("never waits without ?checkout=complete", () => {
    expect(checkoutWaiting({}, free, [], now)).toBe(false);
  });
});

describe("plan line, the same on Account and Plan and credits (ARC-119)", () => {
  const w = DICTS.en.w.plan;
  const p = (status: string, end: string | null, units = 2) => ({ paid: true, units, subscription: { status, current_period_end: end } });

  it("says the plan stops for a scheduled cancellation, never that it renews", () => {
    expect(planLine(p("scheduled_cancel", "2027-01-03T00:00:00Z"), w, "Free", "en-GB")).toBe("Pharmacy plan: stops when this period ends, 2 locations, until 3 Jan 2027.");
  });

  it("leaves the date out when there is none, instead of printing an empty one", () => {
    expect(planLine(p("active", null), w, "Free", "en-GB")).toBe("Pharmacy plan: active, 2 locations.");
  });

  it("free when there is no paid plan", () => {
    expect(planLine({ paid: false, units: 0, subscription: null }, w, "Free", "en-GB")).toBe("Free");
  });
});

describe("one open subscription checkout per pharmacy (ARC-119)", () => {
  const offer = offerKey({ units: 1, trial: false });
  const open = { opened_at: ago(60), offer, checkout_url: "https://checkout.creem.io/ch_1" };

  it("sends a second click with the same offer back to the same CREEM page", () => {
    expect(openCheckoutAnswer(open, offer)).toEqual({ kind: "reuse", url: open.checkout_url });
  });

  it("holds a different offer until the hold is over", () => {
    const other = offerKey({ units: 3, trial: false });
    expect(openCheckoutAnswer(open, other)).toEqual({ kind: "busy", until: new Date(ago(60).getTime() + CHECKOUT_HOLD_MS) });
    expect(openCheckoutAnswer({ ...open, checkout_url: null }, offer).kind).toBe("busy"); // the first click is still opening it
  });

  it("tells offers apart by locations, trial, discount and referral", () => {
    const keys = [offerKey({ units: 1, trial: false }), offerKey({ units: 2, trial: false }), offerKey({ units: 1, trial: true }),
      offerKey({ units: 1, trial: false, discount: "X" }), offerKey({ units: 1, trial: false, referral: "r" })];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("is off, not broken, when migration 0026 is not applied", async () => {
    const missing = Object.assign(new Error('relation "subscription_checkout" does not exist'), { code: "42P01" });
    const sql = (() => Promise.reject(missing)) as never;
    expect(await claimSubscriptionCheckout(sql, "p1", offer)).toEqual({ kind: "unguarded" });
    const other = (() => Promise.reject(Object.assign(new Error("boom"), { code: "57P01" }))) as never;
    await expect(claimSubscriptionCheckout(other, "p1", offer)).rejects.toThrow("boom");
  });
});

describe("plan() from its subscription rows (ARC-119)", () => {
  const end = new Date("2027-01-03T00:00:00Z");
  const sub = (id: string, units: number, paid_credits: number | null, status = "active") => ({ id, status, units, current_period_end: end, paid_credits });

  it("counts two paid rows, so the page can warn, and shows the newest", () => {
    const p = planOf([sub("sub_B", 1, 100), sub("sub_A", 1, 100)], 200, now);
    expect(p.paid).toBe(true);
    expect(p.paidCount).toBe(2);
    expect(p.subscription?.id).toBe("sub_B");
    expect(p.watchLimit).toBe(500);
  });

  it("an ended row does not count as a second paid plan", () => {
    const ended = { ...sub("sub_A", 1, 100), current_period_end: new Date("2026-11-01T00:00:00Z") };
    expect(planOf([sub("sub_B", 1, 100), ended], 0, now).paidCount).toBe(1);
  });

  it("the watch limit follows the locations paid for, not the number sent to CREEM for the next bill", () => {
    // Paid for 1, raised to 50 without proration: still 500 until the next payment grants 5,000 credits.
    expect(planOf([sub("sub_A", 50, 100)], 100, now)).toMatchObject({ units: 1, watchLimit: 500 });
    // Paid for 5, lowered to 1: the 5 paid locations stay until the period ends.
    expect(planOf([sub("sub_A", 1, 500)], 500, now)).toMatchObject({ units: 5, watchLimit: 2500 });
  });

  it("before any payment (a trial) the number chosen at checkout counts", () => {
    expect(planOf([sub("sub_T", 3, null, "trialing")], 0, now)).toMatchObject({ units: 3, watchLimit: 1500 });
  });

  it("free without a paid row", () => {
    expect(planOf([], 7, now)).toMatchObject({ paid: false, paidCount: 0, units: 0, watchLimit: 10, credits: 7 });
  });
});
