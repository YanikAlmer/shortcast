import { afterEach, describe, expect, it } from "vitest";
import { config } from "./config";
import { CONTACT_CHECKS, contactStop, hasPaidCredits, stoppedBy } from "./contact-rule";

const FI = ["+358"];
const REAL = "+358401234567";
const DEMO = "+447700900123";

describe("who may be contacted (ARC-96)", () => {
  it("does not let bonus credits alone reach a real number", () => {
    // The issue's case: a fresh account with 5 stock-out bonuses.
    const bonusOnly = Array.from({ length: 5 }, () => ({ delta: 1, reason: "sensor_bonus" }));
    expect(hasPaidCredits(bonusOnly)).toBe(false);
    expect(contactStop(REAL, { paid: hasPaidCredits(bonusOnly), dialCodes: FI })).toBe("paid");
  });

  it("keeps the demo working on a fresh account: fictional numbers are never stopped", () => {
    expect(contactStop(DEMO, { paid: false, dialCodes: FI })).toBeNull();
    expect(contactStop("+12125550142", { paid: false, dialCodes: FI })).toBeNull();
  });

  it("counts a plan grant, a renewal, a credit pack or a grant by hand as paid", () => {
    for (const reason of ["subscription_grant", "renewal_grant", "credit_pack", "manual"]) {
      expect(hasPaidCredits([{ delta: 100, reason }, { delta: -1, reason: "heads_up" }])).toBe(true);
    }
    expect(contactStop(REAL, { paid: true, dialCodes: FI })).toBeNull();
  });

  it("does not count a payment CREEM took back, nor refunds of our own", () => {
    expect(hasPaidCredits([{ delta: 100, reason: "credit_pack" }, { delta: -100, reason: "creem_refund" }, { delta: 3, reason: "sensor_bonus" }])).toBe(false);
    expect(hasPaidCredits([{ delta: 100, reason: "credit_pack" }, { delta: -40, reason: "creem_dispute" }])).toBe(true);
    expect(hasPaidCredits([{ delta: 1, reason: "refund_no_answer" }])).toBe(false);
    // Spending the paid credits does not undo having paid.
    expect(hasPaidCredits([{ delta: 100, reason: "subscription_grant" }, ...Array.from({ length: 100 }, () => ({ delta: -1, reason: "heads_up" }))])).toBe(true);
  });

  it("stops a real number outside the pharmacy's country, paid or not", () => {
    expect(contactStop("+46701234567", { paid: true, dialCodes: FI })).toBe("country");
    expect(contactStop("+46701234567", { paid: false, dialCodes: FI })).toBe("country");
    expect(contactStop("whatsapp:+358 40 123 4567", { paid: true, dialCodes: FI })).toBeNull();
    expect(contactStop("+41791234567", { paid: true, dialCodes: ["+358", "+41"] })).toBeNull();
    // No dial code known for the country: no country rule, the paid rule still holds.
    expect(contactStop("+46701234567", { paid: true, dialCodes: [] })).toBeNull();
    expect(contactStop("+46701234567", { paid: false, dialCodes: [] })).toBe("paid");
  });

  it("reports a stopped contact as a failed check the caller can find", () => {
    expect(stoppedBy([CONTACT_CHECKS.paid], "paid")).toBe(true);
    expect(stoppedBy([CONTACT_CHECKS.paid], "country")).toBe(false);
    expect(stoppedBy([{ rule: "Credits", ok: false }], "paid")).toBe(false);
  });
});

describe("the dial codes of the deployment", () => {
  const saved = { country: process.env.COMMS_COUNTRY, codes: process.env.COMMS_DIAL_CODES };
  afterEach(() => {
    for (const [name, value] of [["COMMS_COUNTRY", saved.country], ["COMMS_DIAL_CODES", saved.codes]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("come from COMMS_COUNTRY, Finland by default, unless COMMS_DIAL_CODES names them", () => {
    delete process.env.COMMS_COUNTRY;
    delete process.env.COMMS_DIAL_CODES;
    expect(config.dialCodes).toEqual(["+358"]);
    process.env.COMMS_COUNTRY = "Switzerland";
    expect(config.dialCodes).toEqual(["+41"]);
    process.env.COMMS_COUNTRY = "Atlantis";
    expect(config.dialCodes).toEqual([]);
    process.env.COMMS_DIAL_CODES = "+358, 41, +49";
    expect(config.dialCodes).toEqual(["+358", "+49"]);
  });
});
