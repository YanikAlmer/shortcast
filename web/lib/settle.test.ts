import { describe, expect, it } from "vitest";
import { settlePlan } from "./settle";

const base = { hasPlan: false, hasDebit: false, hasRefund: false, balance: 10, answered: true };

describe("plan charging (ARC-16)", () => {
  it("charges one credit for an answered plan", () => expect(settlePlan(base)).toEqual({ kind: "settle", debit: true, refund: false }));
  it("charges and refunds a plan with no answer", () =>
    expect(settlePlan({ ...base, answered: false })).toEqual({ kind: "settle", debit: true, refund: true }));
  it("refuses without credits", () => expect(settlePlan({ ...base, balance: 0 })).toEqual({ kind: "insufficient" }));
  it("refuses an unanswered plan without credits too (charge, then refund)", () =>
    expect(settlePlan({ ...base, balance: 0, answered: false })).toEqual({ kind: "insufficient" }));

  it("replays an existing plan for the same pack and day, charging nothing", () =>
    expect(settlePlan({ ...base, hasPlan: true, hasDebit: true })).toEqual({ kind: "replay" }));
  it("answered then unanswered on the same day: replay, the first charge stays", () =>
    expect(settlePlan({ ...base, hasPlan: true, hasDebit: true, answered: false })).toEqual({ kind: "replay" }));
  it("unanswered then answered on the same day: replay of the refunded plan, never a free answer", () =>
    expect(settlePlan({ ...base, hasPlan: true, hasDebit: true, hasRefund: true, answered: true })).toEqual({ kind: "replay" }));

  it("a debit left without a plan (crash before the fix) is settled without a second debit", () =>
    expect(settlePlan({ ...base, hasDebit: true, balance: 0, answered: false })).toEqual({ kind: "settle", debit: false, refund: true }));
  it("never refunds twice", () =>
    expect(settlePlan({ ...base, hasDebit: true, hasRefund: true, answered: false })).toEqual({ kind: "settle", debit: false, refund: false }));
});
