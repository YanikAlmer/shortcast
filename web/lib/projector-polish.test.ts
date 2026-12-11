// ARC-138: the texts a German (and Finnish, Swedish) page shows on the demo path. Each case is a slip the 9 Dec
// walkthrough saw: a plural for one, a raw key, an English sentence on a German page, an English Supabase error.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { authErrorKind, authErrorText, type AuthErrorKind } from "./auth-errors";
import { ledgerReason, planLine } from "./billing-state";
import { replyKind, replyText, COMMS_TEXT } from "./comms/ui-text";
import { durationAction, durationText } from "./duration";
import { fallbackKind } from "./explain";
import { DICTS, fill, LANGS, timeZoneFor } from "./i18n";
import { ladderText } from "./ladder-words";
import { buildLadder, MANUAL_57F_CHECKS } from "./rules";

describe("fill picks the word for one", () => {
  it("uses the one form for exactly 1 and the other form for every other count", () => {
    const s = "{n} {n:location|locations}";
    expect(fill(s, { n: 1 })).toBe("1 location");
    expect(fill(s, { n: 2 })).toBe("2 locations");
    expect(fill(s, { n: 0 })).toBe("0 locations");
    expect(fill(s, { n: "1" })).toBe("1 location");
    expect(fill("{n:a|b} and {m}", { n: 1, m: 3 })).toBe("a and 3");
  });
  it("still fills plain placeholders", () => {
    expect(fill("{n} of {m}", { n: 3, m: 10 })).toBe("3 of 10");
  });
  it("says 1 location, 1 patient and 1 credit in all four languages", () => {
    const one = { en: ["1 location", "1 patient ", "1 credit"], fi: ["1 toimipiste", "", "1 krediitti"], sv: ["1 verksamhetsställe", "", "1 kredit"], de: ["1 Standort", "1 Patientin oder Patienten", "1 Credit"] };
    for (const lang of LANGS) {
      const d = DICTS[lang];
      const [loc, patient, credit] = one[lang];
      expect(planLine({ paid: true, units: 1, subscription: { status: "active", current_period_end: null } } as never, d.w.plan, "Free", "en-GB")).toContain(loc);
      if (patient) expect(fill(d.resolver.patients.send, { n: 1 })).toContain(patient);
      expect(fill(d.nav.credits, { n: 1 })).toBe(credit);
      expect(fill(d.nav.credits, { n: 2 })).not.toBe(fill(d.nav.credits, { n: 1 }).replace("1", "2"));
    }
    expect(fill(DICTS.en.resolver.patients.send, { n: 2 })).toBe("Send to 2 patients (demo)");
  });
  it("leaves no {n:…} token unfilled in any language", () => {
    const leaves = (o: object): string[] => Object.values(o).flatMap((v) => (typeof v === "string" ? [v] : leaves(v)));
    for (const lang of LANGS) for (const s of leaves(DICTS[lang])) {
      for (const n of [0, 1, 2]) expect(fill(s, { n, m: n, a: n, b: n }), s).not.toMatch(/\{\w+:/);
    }
  });
});

describe("Supabase's auth errors become our own words (ARC-138)", () => {
  it.each<[{ code?: string; message?: string; status?: number }, AuthErrorKind]>([
    [{ code: "invalid_credentials", message: "Invalid login credentials", status: 400 }, "wrongPassword"],
    [{ message: "Invalid login credentials" }, "wrongPassword"],
    [{ code: "email_not_confirmed", message: "Email not confirmed" }, "notConfirmed"],
    [{ message: "Email not confirmed" }, "notConfirmed"],
    [{ code: "user_already_exists", message: "User already registered" }, "registered"],
    [{ code: "email_exists" }, "registered"],
    [{ message: "User already registered" }, "registered"],
    [{ code: "weak_password", message: "Password should be at least 8 characters." }, "weakPassword"],
    [{ code: "over_email_send_rate_limit", message: "email rate limit exceeded" }, "tooMany"],
    [{ status: 429, message: "Request rate limit reached" }, "tooMany"],
    [{ code: "email_address_invalid", message: "Email address \"x@y\" is invalid" }, "badEmail"],
    [{ code: "validation_failed", message: "Unable to validate email address: invalid format" }, "badEmail"],
    [{ code: "unexpected_failure", message: "Database error saving new user" }, "other"],
    [{}, "other"],
  ])("%o is %s", (error, kind) => {
    expect(authErrorKind(error)).toBe(kind);
  });
  it("has a sentence for every kind in every language, and none is Supabase's", () => {
    for (const lang of LANGS) {
      const t = DICTS[lang].site.auth.err;
      const text = authErrorText(t, { message: "Invalid login credentials" });
      expect(text).toBe(t.wrongPassword);
      expect(text).not.toMatch(/Invalid login credentials/);
      for (const v of Object.values(t)) expect(v.length).toBeGreaterThan(10);
    }
    expect(authErrorText(DICTS.de.site.auth.err, { message: "Invalid login credentials" })).toBe("E-Mail-Adresse oder Passwort ist falsch.");
    expect(DICTS.de.site.auth.checkInbox).not.toMatch(/Check your inbox/);
    expect(DICTS.de.site.auth.nameMissing).not.toMatch(/pharmacy/);
  });
});

describe("raw keys are words (ARC-138)", () => {
  it("names each credit ledger reason in the page's language", () => {
    expect(ledgerReason(DICTS.de.w.plan.ledgerReasons, "heads_up")).toBe("Kontakt mit einer Patientin oder einem Patienten");
    expect(ledgerReason(DICTS.en.w.plan.ledgerReasons, "action_plan")).toBe("Check of what you may hand over");
    expect(ledgerReason(DICTS.fi.w.plan.ledgerReasons, "subscription_grant")).toBe("Tilauksen kuukausikrediitit");
    expect(ledgerReason(DICTS.en.w.plan.ledgerReasons, "some_new_reason")).toBe("some new reason");
    // Every reason the database allows (migration 0015's check constraint) has words.
    const reasons = ["subscription_grant", "renewal_grant", "credit_pack", "action_plan", "refund_no_answer", "sensor_bonus", "manual", "heads_up", "stock_inquiry", "creem_refund", "creem_dispute"];
    for (const lang of LANGS) expect(Object.keys(DICTS[lang].w.plan.ledgerReasons).sort()).toEqual([...reasons].sort());
  });
  it("shows a patient's reply in the page's language, from the English meaning stored", () => {
    expect(replyKind("set_aside", "Reserved, pickup this week")).toBe("reserved");
    expect(replyKind("solution_ready", "Coming in this week for a pickup and a talk with the pharmacist")).toBe("visit");
    expect(replyKind("see_doctor", "Wants a reminder in a week")).toBe("remind");
    expect(replyKind("set_aside", "Wants a call back from the pharmacist")).toBe("callback");
    expect(replyText(COMMS_TEXT.de, "set_aside", "Reserved, pickup this week")).toBe("Reserviert, Abholung diese Woche");
    expect(replyText(COMMS_TEXT.de, "set_aside", "something else")).toBe("something else");
    expect(replyText(COMMS_TEXT.de, "set_aside", null)).toBeNull();
    expect(COMMS_TEXT.de.scripts.set_aside).not.toContain("set_aside");
  });
});

describe("the explanation's fallback names no check it did not run and no variable (ARC-138)", () => {
  it("tells apart no model, a failed check and no answer", () => {
    expect(fallbackKind("no ANTHROPIC_API_KEY")).toBe("noModel");
    expect(fallbackKind("check failed twice: sentence 2 has a digit")).toBe("check");
    expect(fallbackKind("rate limited")).toBe("noAnswer");
    expect(fallbackKind(null)).toBe("noAnswer");
  });
  it("words them without the reason, the variable or 'number check' alone", () => {
    for (const lang of LANGS) {
      const m = DICTS[lang].w.med;
      for (const s of [m.explainFailed, m.explainNoModel, m.explainNoAnswer]) {
        expect(s).not.toMatch(/ANTHROPIC|\{reason\}/);
      }
    }
    expect(DICTS.en.w.med.explainFailed).toContain("number and claim check");
  });
});

describe("the pack page's rule texts in the page's language (ARC-138)", () => {
  const de = DICTS.de.w.med;
  it("writes the duration rule in German, with the same dates", () => {
    const a = durationAction({ today: "2026-12-03", officialEnd: "2026-12-20", predictedEnd: null, probability: null });
    const t = durationText(de.dur, a, "de-CH");
    expect(t.title).toBe("Die Lücke überbrücken");
    expect(t.steps[0]).toContain("20. Dez. 2026");
    expect(t.contact).toContain("20. Dez. 2026");
    expect(t.hedge).toBeNull();
    const en = durationText(DICTS.en.w.med.dur, a, "en-GB");
    expect(en.title).toBe(a.title);
    expect(en.steps).toEqual(a.steps);
    expect(en.contact).toBe(a.contact);
  });
  it("words the hedge for the longer bucket", () => {
    const a = durationAction({ today: "2026-12-03", officialEnd: "2026-12-20", predictedEnd: null, probability: 0.4, endIfSlips: "2027-02-20" });
    expect(a.hedgeTo?.bucket).toBe("medium");
    expect(durationText(DICTS.en.w.med.dur, a, "en-GB").hedge).toBe("40% chance it slips to about 20 Feb 2027, which would make it a shortage of one to three months. Prepare for that too.");
    expect(durationText(de.dur, a, "de-CH").hedge).toMatch(/^40 % Wahrscheinlichkeit/);
  });
  it("translates every step title, decider, label and manual check the ladder writes", () => {
    const pack = (vnr: string, extra = {}) => ({ vnr, productId: vnr, name: "X", strength: "10 mg", form: "tabletti", route: "oral", sizeText: "30", substitutionGroup: "G1",
      substanceIds: [1], narcotic: null, pkv: null, specialPermit: false, human: true, onMarket: true, shortage: null, mah: null, ...extra });
    const l = buildLadder({ target: pack("000001", { shortage: { start: "2026-11-01", end: "2027-01-01" } }), sameSubstance: [pack("000002"), pack("000003", { substitutionGroup: null, strength: "5 mg" })],
      specialPermit: [], rules: [], guidance: [], today: "2026-12-03" } as never);
    const english: string[] = [];
    for (const s of l.steps) {
      english.push(s.title, s.whoDecides, ...(s.note ? [s.note] : []));
      for (const c of s.candidates) english.push(...c.rules.map((r) => r.label), ...c.manualChecks);
    }
    english.push(...MANUAL_57F_CHECKS, "Marketing ended 2026-11-30", "Short until 2027-01-01", "Leaves the market 2027-03-01");
    for (const e of english) {
      if (/^\d+ × /.test(e)) continue; // "2 × 5 mg" is the same in every language
      expect(ladderText(de.ladder, e), e).not.toBe(e);
      expect(ladderText(DICTS.en.w.med.ladder, e), e).toBe(e);
    }
    expect(ladderText(de.ladder, "Short until 2027-01-01")).toBe("Knapp bis 2027-01-01");
    expect(ladderText(de.ladder, "A label nobody translated")).toBe("A label nobody translated");
  });
  it("says Niedrig, not Tief, for a low risk", () => {
    expect(DICTS.de.level.Low).toBe("Niedrig");
    expect(DICTS.de.stockup.level.low).toBe("Niedrig");
  });
  it("keeps the developer's command out of the plan-less Swiss pack", () => {
    for (const lang of LANGS) {
      const r = DICTS[lang].resolver;
      for (const s of [r.noPlan, r.notPublished]) expect(s).not.toMatch(/python|\{cmd\}|resolver\.publish/);
    }
  });
  it("shows Swiss pages in Zürich time and Finnish ones in Helsinki time", () => {
    expect(timeZoneFor("de")).toBe("Europe/Zurich");
    expect(timeZoneFor("fi")).toBe("Europe/Helsinki");
    expect(timeZoneFor("en")).toBe("Europe/Helsinki");
  });
});
