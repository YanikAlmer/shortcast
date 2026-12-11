import { describe, expect, it } from "vitest";
import { readPlan, type ResolverPlan } from "@/lib/resolver-plan";
import { briefingResult, chBriefing, medicineNames, type ChBriefing } from "./ch-briefing";
import { checkOpener, checkReply, passed, REPLY_LIMIT } from "./guard";
import { identityQuestion, opener, SCRIPTS } from "./scripts";

// A plan as resolver/rules.py apply() writes it, cut down to what the briefing reads. `forecast`: the status
// predict_ch.calibrated gives an open or announced report ("withdrawn" for a withdrawal remark).
function plan(over: { script?: string; status?: string; kinds?: string[]; forecast?: string; since?: string; note?: string } = {}): ResolverPlan {
  const kinds = over.kinds ?? ["bwl_supply"];
  const status = over.status ?? "open";
  const raw = {
    gtin: "7680676540036",
    pack: { gtin: "7680676540036", name: "Ospen 1000, Filmtabletten", pack_size: "12 TABL", holder: "Sandoz", substance: "phenoxymethylpenicillinum kalicum", atc: "J01CE02", strength: "1000", form: "Filmtabletten" },
    bwl: { status, snapshot: "2026-12-06", since: over.since ?? (status === "announced" ? "2027-05-01" : "2026-10-01") },
    ...(over.forecast ? { forecast: { forecast: { basis: "calibrated_bwl_date", status: over.forecast, horizons: [], text: "BWL's remark says the product is withdrawn from the market; no return is announced." }, accuracy: "", note: "" } } : {}),
    steps: kinds.map((kind) => ({
      kind,
      packs: kind === "same_substance_pack" || kind === "other_strength_or_form" || kind === "not_comparable" ? [{ gtin: "7680555550011", name: "Penicillin Spirig HC 1 Mio, Filmtabletten", holder: "Spirig" }] : [],
      note: "For the pharmacist only.",
    })),
    prescriber_note: { purpose: over.note ? "ask_new_prescription" : "none", text: over.note ?? "" },
    patient_script: over.script ?? "set_aside",
    patient_script_precondition: "Send only after the pack has arrived.",
  };
  return readPlan(raw)!;
}

const ok = (p: ResolverPlan): ChBriefing => {
  const b = chBriefing(p);
  if (typeof b === "string") throw new Error(`expected a briefing, got ${b}`);
  return b;
};

const CASES: [string, ResolverPlan, ChBriefing["basis"]][] = [
  ["BWL says the market is supplied", plan({ kinds: ["bwl_supply", "other_strength_or_form"] }), "bwl_supply"],
  ["another pack, same strength and form", plan({ kinds: ["same_substance_pack", "partial_quantity"] }), "same_substance_pack"],
  ["only another strength or form", plan({ script: "solution_ready", kinds: ["other_strength_or_form"] }), "other_strength_or_form"],
  ["nothing open", plan({ script: "see_doctor", kinds: [] }), "new_prescription"],
  ["only internal steps", plan({ script: "see_doctor", kinds: ["partial_quantity", "import", "magistral"] }), "new_prescription"],
  ["back in stock", plan({ script: "back_in_stock", status: "closed_back", kinds: [] }), "back_in_stock"],
  ["the product leaves the market", plan({ script: "see_doctor", status: "closed_withdrawn", kinds: [] }), "new_prescription"],
  ["a note for the prescriber", plan({ script: "see_doctor", kinds: [], note: "Bitte neues Rezept." }), "new_prescription"],
  ["announced, BWL says the market is supplied", plan({ status: "announced", kinds: ["bwl_supply"] }), "bwl_supply"],
  ["announced, see the doctor", plan({ script: "see_doctor", status: "announced", kinds: [], note: "Bitte neues Rezept." }), "new_prescription"],
  ["announced withdrawal, another pack", plan({ status: "announced", forecast: "withdrawn", kinds: ["bwl_supply", "same_substance_pack"] }), "same_substance_pack"],
  ["announced withdrawal, see the doctor", plan({ script: "see_doctor", status: "announced", forecast: "withdrawn", kinds: [] }), "new_prescription"],
  ["open withdrawal, another strength or form", plan({ script: "solution_ready", forecast: "withdrawn", kinds: ["other_strength_or_form"] }), "other_strength_or_form"],
  ["closed withdrawal, another pack", plan({ status: "closed_withdrawn", kinds: ["same_substance_pack"] }), "same_substance_pack"],
  ["closed without a word on availability (ARC-128)", plan({ status: "closed_unclear", kinds: ["same_substance_pack"] }), "same_substance_pack"],
  ["closed without a word on availability, see the doctor", plan({ script: "see_doctor", status: "closed_unclear", kinds: ["import"] }), "new_prescription"],
  ["only packs the pharmacist compares by hand (ARC-139)", plan({ script: "solution_ready", kinds: ["not_comparable"] }), "pharmacist_compares"],
  ["packs to compare, and the pharmacy's own work", plan({ script: "solution_ready", kinds: ["not_comparable", "partial_quantity", "import"] }), "pharmacist_compares"],
  ["announced withdrawal, packs to compare", plan({ script: "solution_ready", status: "announced", forecast: "withdrawn", kinds: ["not_comparable"] }), "pharmacist_compares"],
];

/** The opener a patient of this plan gets, as ch-patient.ts sendable() builds it. */
const swissOpener = (b: ChBriefing, pharmacy = "Bahnhof Apotheke") => opener(b.script, "whatsapp", pharmacy, "de", b.openerBody);

describe("what a patient may hear, by approved plan", () => {
  it.each(CASES)("%s", (_name, p, basis) => {
    const b = ok(p);
    expect(b.basis).toBe(basis);
    expect(b.script).toBe(p.patientScript);
    const text = b.lines.join(" ");
    // No number but the start day of an announced report: no dose, no return date, no pack count.
    expect(text.replace(" ab 1. Mai 2027", "")).not.toMatch(/\d/);
    if (p.bwl.status !== "announced") expect(text).not.toContain("Mai 2027");
    // Never "from another maker": the same-pack step may hold the same holder's other pack size.
    expect(text).not.toContain("Herstellerin");
    // The other pack of the plan is never named, and neither is the pack itself: the tool result names it.
    expect(text).not.toMatch(/Penicillin|Spirig|Ospen/i);
    // The pharmacy's own work is not spelled out.
    expect(text).not.toMatch(/Import|Magistral|Teilmenge|Teilabgabe|Ausland/i);
    // Swiss spelling.
    expect(text).not.toContain("ß");
    // Every briefing ends with whom to ask.
    expect(b.lines.at(-1)).toContain("Apothekerin oder Ihr Apotheker");
  });

  it.each(CASES)("passes R13 when the agent repeats it word for word: %s", (_name, p) => {
    const b = ok(p);
    const { facts } = briefingResult(b);
    const check = (reply: string) =>
      checkReply(reply, { knownNames: [], allowedNames: facts.names ?? [], allowedStrengths: facts.strengths ?? [], stock: facts.stock ?? [], planGiven: facts.plan, maxLength: REPLY_LIMIT.de });
    for (const line of b.lines) expect(check(line).filter((c) => !c.ok)).toEqual([]);
    expect(check(`Es geht um ${b.medicine}. ${b.lines.join(" ")}`).filter((c) => !c.ok)).toEqual([]);
  });

  it.each(CASES)("the opener passes R12 and says what the status says: %s", (_name, p) => {
    const b = ok(p);
    const text = swissOpener(b);
    const checks = checkOpener({ opener: text, optedInAt: "2026-12-09T09:00:00Z", medicineNames: medicineNames(b), sentToday: 0, dailyCap: 50 });
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(text.split(/(?<=[.!?])\s/)[0]).toBe("Guten Tag, hier ist der KI-Assistent Ihrer Apotheke, Bahnhof Apotheke.");
    expect(text).toContain(b.openerBody);
    expect(text).not.toContain("Dauermedikament");
    expect(text).not.toContain("ß");
    if (b.phase === "withdrawn") expect(text).toMatch(/vom Markt genommen/);
    if (b.phase === "withdrawn" || b.phase === "announced") expect(text).not.toContain("betroffen");
    if (b.phase === "announced") expect(text).toContain("ab 1. Mai 2027 ein Lieferengpass angekündigt");
    if (b.script === "see_doctor") expect(text.includes("Notiz")).toBe(p.prescriberNote.text !== "");
  });

  it("lets the agent say the pack is in stock only when the plan says it is back (ARC-97)", () => {
    const failed = (p: ResolverPlan, reply: string) => {
      const { facts } = briefingResult(ok(p));
      return checkReply(reply, { knownNames: [], allowedNames: facts.names ?? [], allowedStrengths: facts.strengths ?? [], stock: facts.stock ?? [], planGiven: facts.plan, maxLength: REPLY_LIMIT.de })
        .filter((c) => !c.ok).map((c) => c.rule);
    };
    const short = plan({ kinds: ["bwl_supply"] });
    const back = plan({ script: "back_in_stock", status: "closed_back", kinds: [] });
    expect(failed(short, "Wir haben es an Lager.")).toContain("R13 stock claims come from a lookup");
    expect(failed(short, "Es ist leider nicht an Lager.")).toContain("R13 stock claims come from a lookup");
    expect(failed(short, "Sobald es wieder an Lager ist, meldet sich die Apotheke.")).toEqual([]);
    expect(failed(back, "Es ist wieder an Lager.")).toEqual([]);
    expect(failed(back, "Es ist leider nicht an Lager.")).toContain("R13 stock claims come from a lookup");
  });

  it("says the pharmacy is looking after it when only internal steps are open, and nothing more", () => {
    const withSteps = ok(plan({ script: "see_doctor", kinds: ["import"] }));
    const without = ok(plan({ script: "see_doctor", kinds: [] }));
    expect(withSteps.lines).toContain("Die Apotheke klärt zusätzlich weitere Möglichkeiten ab. Fragen dazu beantwortet Ihre Apothekerin oder Ihr Apotheker.");
    expect(without.lines.join(" ")).not.toContain("weitere Möglichkeiten");
    // A step kind the app does not know is treated as internal too.
    expect(ok(plan({ script: "see_doctor", kinds: ["something_new"] })).lines.join(" ")).toContain("weitere Möglichkeiten");
  });

  it("lets the agent talk about another pack only when the pharmacy arranged one", () => {
    expect(ok(plan({ kinds: ["bwl_supply"] })).plan).toBe(false);
    expect(ok(plan({ kinds: ["same_substance_pack"] })).plan).toBe(true);
    expect(ok(plan({ script: "solution_ready", kinds: ["other_strength_or_form"] })).plan).toBe(true);
    expect(ok(plan({ script: "see_doctor", kinds: [] })).plan).toBe(false);
    // Packs the pharmacist has not compared yet are not arranged (ARC-139).
    expect(ok(plan({ script: "solution_ready", kinds: ["not_comparable"] })).plan).toBe(false);
    expect(ok(plan({ script: "solution_ready", kinds: ["other_strength_or_form", "not_comparable"] }))).toMatchObject({ basis: "other_strength_or_form", plan: true });
  });

  it("hands a plan whose only pack step is not comparable to the pharmacist, and offers no pack (ARC-139)", () => {
    const b = ok(plan({ script: "solution_ready", kinds: ["not_comparable"] }));
    expect(b.lines).toEqual([
      "Dieses Medikament ist laut der Meldestelle des Bundes (BWL) von einem Lieferengpass betroffen.",
      "Wann es wieder geliefert wird, kann die Apotheke nicht verlässlich sagen.",
      "Die Apothekerin oder der Apotheker prüft noch, was für Sie in Frage kommt, und bespricht das persönlich mit Ihnen.",
      "Kommen Sie dafür diese Woche vorbei, oder lassen Sie sich zurückrufen.",
      "Für alles Weitere ist Ihre Apothekerin oder Ihr Apotheker da, auf Wunsch mit einem Rückruf.",
    ]);
    expect(b.openerBody).toBe("Ihr Medikament ist von einem Lieferengpass betroffen. Unsere Apothekerin oder unser Apotheker prüft, was für Sie in Frage kommt, und möchte das mit Ihnen besprechen.");
    // Nothing is ready yet, and no other pack is spoken of.
    expect([...b.lines, b.openerBody].join(" ")).not.toMatch(/Lösung|zurückgelegt|andere Packung|Packung mit demselben/);
    // The agent may not offer one either: R13 holds back a switch the briefing did not arrange.
    const { facts } = briefingResult(b);
    expect(facts.plan).toBe(false);
    const failed = checkReply("Sie können stattdessen auf eine andere Packung von Ospen wechseln.", {
      knownNames: [], allowedNames: facts.names ?? [], allowedStrengths: facts.strengths ?? [], stock: facts.stock ?? [], planGiven: facts.plan, maxLength: REPLY_LIMIT.de,
    }).filter((c) => !c.ok).map((c) => c.rule);
    expect(failed).toEqual(["R13 no advice"]);
  });
});

describe("the sentences follow BWL's status (ARC-135)", () => {
  const WITHDRAWN = "Laut der Meldestelle des Bundes (BWL) wird dieses Medikament vom Markt genommen und kommt nicht wieder in den Handel.";
  const NO_DATE = "Wann es wieder geliefert wird, kann die Apotheke nicht verlässlich sagen.";
  const ASK = "Für alles Weitere ist Ihre Apothekerin oder Ihr Apotheker da, auf Wunsch mit einem Rückruf.";
  const NOTE = "Die Apotheke hat für Ihre Ärztin oder Ihren Arzt eine Notiz mit den offiziellen Angaben vorbereitet. Sie können sie in der Apotheke abholen.";

  it.each([
    ["announced", plan({ script: "see_doctor", status: "announced", forecast: "withdrawn", kinds: [] })],
    ["open", plan({ script: "see_doctor", forecast: "withdrawn", kinds: [] })],
    ["closed", plan({ script: "see_doctor", status: "closed_withdrawn", kinds: [] })],
  ])("a withdrawal (%s report) is told once, as final, with no return line", (status, p) => {
    const b = ok(p);
    expect(b.phase).toBe("withdrawn");
    const withDate = status === "announced" ? WITHDRAWN.replace("Medikament vom", "Medikament ab 1. Mai 2027 vom") : WITHDRAWN;
    expect(b.lines).toEqual([withDate, "Die Apotheke hat keine gleiche Packung, die sie Ihnen abgeben kann. Darum braucht es ein neues Rezept von Ihrer Ärztin oder Ihrem Arzt.", ASK]);
    const text = `${b.lines.join(" ")} ${b.openerBody}`;
    expect(text).not.toMatch(/geliefert wird|weiterhin beziehen|Lieferengpass|betroffen/);
    expect(String(briefingResult(b).result.say)).toContain("does not come back");
  });

  it("never tells a withdrawal that the pharmacy can still get the pack", () => {
    for (const p of [
      plan({ forecast: "withdrawn", kinds: ["bwl_supply"] }),
      plan({ status: "announced", forecast: "withdrawn", kinds: ["bwl_supply"] }),
      plan({ status: "closed_withdrawn", kinds: ["bwl_supply"] }),
    ]) expect(chBriefing(p)).toBe("inconsistent");
    const both = ok(plan({ status: "closed_withdrawn", kinds: ["bwl_supply", "same_substance_pack"] }));
    expect(both.basis).toBe("same_substance_pack");
    expect(both.lines.join(" ")).not.toContain("weiterhin beziehen");
    expect(both.openerBody).toBe("Ihr Medikament wird vom Markt genommen. Wir haben für Sie eine Packung mit demselben Wirkstoff zurückgelegt.");
    // Without the withdrawal remark the same plan is the ordinary "still supplied" case.
    expect(ok(plan({ kinds: ["bwl_supply"] })).lines[2]).toContain("weiterhin beziehen");
  });

  it.each([
    ["back_in_stock", "back_in_stock"],
    ["set_aside", "inconsistent"],
    ["solution_ready", "inconsistent"],
    ["see_doctor", "inconsistent"],
  ])("a report BWL closed as back: %s gives %s", (script, expected) => {
    const b = chBriefing(plan({ script, status: "closed_back", kinds: script === "solution_ready" ? ["other_strength_or_form"] : script === "set_aside" ? ["same_substance_pack"] : [] }));
    if (expected === "back_in_stock") {
      expect(typeof b !== "string" && b.lines).toEqual(["Es ist wieder an Lager, und Ihre Packung liegt in der Apotheke für Sie bereit.", ASK]);
      expect(typeof b !== "string" && b.openerBody).toBe("Gute Nachricht: Ihr Medikament ist wieder an Lager, und Ihre Packung liegt für Sie bereit.");
    } else expect(b).toBe(expected);
  });

  it("an announced report has its own line and opener, with BWL's start day", () => {
    const b = ok(plan({ status: "announced", kinds: ["bwl_supply"] }));
    expect(b.phase).toBe("announced");
    expect(b.lines.slice(0, 2)).toEqual([
      "Die Meldestelle des Bundes (BWL) hat für dieses Medikament ab 1. Mai 2027 einen Lieferengpass angekündigt.",
      "Wie lange der Engpass dauern wird, kann die Apotheke nicht verlässlich sagen.",
    ]);
    expect(b.openerBody).toBe("Für Ihr Medikament ist ab 1. Mai 2027 ein Lieferengpass angekündigt. Deshalb haben wir Ihre nächste Packung für Sie zurückgelegt.");
    // Without a readable start day the sentence stands without one.
    const undated = ok(plan({ status: "announced", since: "", kinds: ["bwl_supply"] }));
    expect(undated.lines[0]).toBe("Die Meldestelle des Bundes (BWL) hat für dieses Medikament einen Lieferengpass angekündigt.");
    expect(undated.openerBody).not.toMatch(/\bab\b/);
  });

  it("a closed report that does not say the pack is back reads like an open one without a date (ARC-128)", () => {
    const unclear = ok(plan({ status: "closed_unclear", kinds: ["same_substance_pack"] }));
    const open = ok(plan({ status: "open", kinds: ["same_substance_pack"] }));
    expect(unclear.phase).toBe("open");
    expect(unclear.lines).toEqual(open.lines);
    expect(unclear.lines).toContain(NO_DATE);
    expect(unclear.openerBody).toBe(open.openerBody);
    expect(chBriefing(plan({ script: "back_in_stock", status: "closed_unclear", kinds: [] }))).toBe("inconsistent");
  });

  it("promises a note for the doctor only when the plan carries one", () => {
    expect(ok(plan({ script: "see_doctor", kinds: [] })).lines).not.toContain(NOTE);
    expect(ok(plan({ script: "see_doctor", kinds: [], note: "   " })).lines).not.toContain(NOTE);
    expect(ok(plan({ script: "see_doctor", kinds: [], note: "Bitte neues Rezept." })).lines).toContain(NOTE);
  });
});

describe("plans that tell no one anything", () => {
  it("a pack BWL does not list", () => {
    expect(chBriefing(plan({ status: "not_listed" }))).toBe("not_listed");
    expect(chBriefing(plan({ status: "" }))).toBe("not_listed");
  });
  it("a plan without a script the app knows", () => {
    expect(chBriefing(plan({ script: "call_everyone" }))).toBe("no_script");
  });
  it("a script that does not follow from the steps", () => {
    expect(chBriefing(plan({ script: "set_aside", kinds: ["import"] }))).toBe("inconsistent");
    expect(chBriefing(plan({ script: "solution_ready", kinds: ["bwl_supply"] }))).toBe("inconsistent");
    expect(chBriefing(plan({ script: "back_in_stock", status: "open", kinds: [] }))).toBe("inconsistent");
  });
});

describe("the names and the opener (R12)", () => {
  it("knows the pack's own name and substance, in parts", () => {
    expect(medicineNames({ medicine: "Co-Amoxi-Mepha 625, Lactab", substance: "amoxicillinum anhydricum, acidum clavulanicum" }))
      .toEqual(["co-amoxi-mepha", "amoxi", "mepha", "amoxicillinum", "anhydricum", "acidum", "clavulanicum"]);
  });

  it.each(SCRIPTS.map((s) => [s]))("the German opener of %s passes R12 for a Swiss pack", (script) => {
    const b = ok(plan());
    const text = opener(script, "whatsapp", "Apotheke am Bahnhof", "de");
    const checks = checkOpener({ opener: text, optedInAt: "2026-12-09T09:00:00Z", medicineNames: medicineNames(b), sentToday: 0, dailyCap: 50 });
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(passed(checks)).toBe(true);
    expect(text.split(/(?<=[.!?])\s/)[0]).toContain("KI-Assistent");
  });

  it("gives the agent the name only inside the tool result, with the approved sentences", () => {
    const b = ok(plan({ kinds: ["same_substance_pack"] }));
    const { result, facts } = briefingResult(b);
    expect(result.medicine).toBe("Ospen 1000, Filmtabletten");
    expect(String(result.say)).toContain(b.lines.join(" "));
    expect(String(result.say)).toContain("no return date and no other product to name");
    expect(facts.names).toContain("ospen");
    expect(facts.names).not.toContain("penicillin");
    expect(identityQuestion("de")).toContain("Sind Sie die Person");
  });
});
