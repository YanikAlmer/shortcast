import { describe, expect, it } from "vitest";
import { matchKind, otherRoute, packRoute, textRoute } from "./signal-match";
import { PAIRS } from "./signal-match.fixtures";

const tag = (p: (typeof PAIRS)[number]) => `signal ${p.signal} "${p.product_text}" on ${p.pack} (${p.form}, ${p.route})`;

describe("route rule on real rows (ARC-125)", () => {
  it.each(PAIRS.map((p) => [tag(p), p] as const))("%s", (_, p) => {
    expect(otherRoute(p.product_text, p)).toBe(p.otherRoute);
  });

  it("takes signal 187 off the six tablet products and leaves it on the infusions and the eye drops", () => {
    const s187 = PAIRS.filter((p) => p.signal === 187);
    expect(s187).toHaveLength(10);
    expect(s187.filter((p) => otherRoute(p.product_text, p)).map((p) => p.form)).toEqual(Array(6).fill("tabletti, kalvopäällysteinen"));
    expect(s187.filter((p) => !otherRoute(p.product_text, p)).map((p) => p.pack).sort())
      .toEqual(["Avelox", "Moxifloxacin Fresenius Kabi", "Moxifloxacin Krka", "Vigamox"]);
  });

  it("reads the route from the product text, and none when the text is unclear", () => {
    expect(textRoute("Adriblastina 50 Ready To Use 50 mg inj. sol. i.v. vial 25 ml")).toBe("parenteral");
    expect(textRoute("Oxaliplatin Kabi 5 mg/ml concentrate for solution for infusion")).toBe("parenteral");
    expect(textRoute("Velbe 10 mg, poudre pour solution injectable")).toBe("parenteral");
    expect(textRoute("Risperidon-ratiopharm 50 mg Pulver und Lösungsmittel zur Herstellung einer Depot-Injektionssuspension")).toBe("parenteral");
    expect(textRoute("CARBOPLATIN Sandoz Inf Lös 600 mg/60ml Durchstf")).toBe("parenteral");
    expect(textRoute("Rifadin IV")).toBe("parenteral");
    expect(textRoute("Diclofenac Sandoz 50 mg - Filmtabletten (50 tablets)")).toBe("oral");
    expect(textRoute("SERTRALINE MEDREG 100MG TBL FLM 30")).toBe("oral");
    expect(textRoute("Esomeprazole Viatris 20 mg hard gastro-resist. caps. 56")).toBe("oral");
    expect(textRoute("Adempas 0,5 mg, comprimé pelliculé")).toBe("oral");
    expect(textRoute("Omeprazol Pensa 40 mg cápsulas duras gastrorresistentes")).toBe("oral");
    expect(textRoute("VFEND 40 mg/ml Pulver zur Herstellung einer Suspension zum Einnehmen - OP6g(f.100ml)")).toBe("oral");
    for (const unclear of [null, "", "Azactam", "Eligard 7.5 mg", "163 quetiapine presentations", "Pulmicort Flexhaler", "Rectogesic 4 mg/g rectal ointment",
      "NOVIAL", "Furosemide Injection, USP; Furosemide Oral Solution", "Diclofenac im Blister", "Capsaicin 8 % patch"]) {
      expect(textRoute(unclear), String(unclear)).toBeNull();
    }
  });

  it("reads the pack's route from the register, and from the form when the register gives no route", () => {
    expect(packRoute({ route: "Suun kautta", form: "tabletti" })).toBe("oral");
    expect(packRoute({ route: null, form: "depottabletti" })).toBe("oral");
    expect(packRoute({ route: null, form: "oraaliliuos" })).toBe("oral");
    expect(packRoute({ route: "Laskimoon", form: "infuusioneste, liuos" })).toBe("parenteral");
    expect(packRoute({ route: null, form: "injektio-/infuusiokuiva-aine liuosta varten" })).toBe("parenteral");
    for (const neither of [{ route: "Silmän pinnalle", form: "silmätipat, liuos" }, { route: "Kielen alle", form: "resoribletti" },
      { route: "Inhalaatioon", form: "inhalaatiojauhe" }, { route: null, form: "emulsiovoide" }, { route: null, form: null }]) {
      expect(packRoute(neither), neither.form ?? "no form").toBeNull();
    }
  });
});

describe("match label on real rows (ARC-125)", () => {
  it.each(PAIRS.map((p) => [tag(p), p] as const))("%s", (_, p) => {
    expect(matchKind(p, p.pack)).toBe(p.label);
  });

  it("does not take a generic's first word, the substance itself, as proof that the report names the pack", () => {
    const s = { match_on: "substance", product_text: "Moxifloxacin Injection", company: null, substance_text: "moxifloxacin" };
    expect(matchKind(s, "Moxifloxacin Krka")).toBe("other");
    expect(matchKind({ ...s, product_text: "Moxifloxacin Krka 400 mg film-coated tablets" }, "Moxifloxacin Krka")).toBe("substance");
  });

  it("matches the pack name as a whole word, whatever the name contains", () => {
    const s = { match_on: "substance", product_text: "Lasix 40 mg tabl. 50", company: null, substance_text: "furosemide" };
    expect(matchKind(s, "Lasi")).toBe("other");
    expect(matchKind(s, "Lasix")).toBe("substance");
    expect(matchKind({ ...s, product_text: "A+B (C) 5 mg" }, "A+B (C)")).toBe("substance");
  });
});
