import { describe, expect, it } from "vitest";
import { deDate, deR5, deSuggestion, deText, localizePlan, localizePlanPage, localizeStockup } from "./ch-de";
import TEXTS from "./ch-fixtures/stockup-texts.json";
import FIXTURES from "./resolver-fixtures/plans.json";
import CALIBRATED from "./resolver-fixtures/plans-calibrated.json";
import ARC128 from "./resolver-fixtures/plans-arc128.json";
import { readInterventions, readPlan, type PlanPage, type ResolverPlan } from "./resolver-plan";
import { r5Cap, r5SurgeCap } from "./rules";
import { suggest, type Stockup, type StockupItem } from "./stockup";

// stockup-texts.json is written by early_warning/tests/test_stockup_texts.py from stockup.py's own functions, so a
// change of wording in Python fails that test, and once the fixture is rewritten, this one, until the German follows.

const ENGLISH = /\b(?:the|is|are|of|and|with|this|from|not|no|pack|packs|shortage|days|weeks|reports|BWL's|BAG's|your|you)\b/;
const german = (en: string, month: "short" | "long" = "short") => {
  const g = deText(en, month);
  expect(g, en).not.toBeNull();
  expect(g!.replace(/«[^»]*»/g, ""), en).not.toMatch(ENGLISH);
  return g!;
};

describe("German for the stock-up list's stored texts", () => {
  it("renders every reason, note and label stockup.py writes", () => {
    for (const r of TEXTS.reasons) german(r.text);
    for (const s of [...TEXTS.supplier_notes, ...TEXTS.shelf_notes]) german(s);
    const types = new Set(TEXTS.reasons.map((r) => r.type));
    expect([...types].sort()).toEqual(["bwl_announced", "bwl_duration", "bwl_sibling", "illness_wave"]);
  });

  it("has every category, wave, medicine list, pathogen, unit and source label", () => {
    const data = {
      pharmacy: { id: "p", name: "Demo", canton: null, demo: true },
      run: {
        id: 1, asOf: "2026-12-07", createdAt: "2026-12-07",
        params: {
          illness: { data_version: "v", pathogens: Object.fromEntries(TEXTS.units.map((u, i) => [`p${i}`, { unit: u }])) },
          illness_map: TEXTS.illness_map,
        },
      },
      items: TEXTS.reasons.map((r, i) => ({ gtin: `${i}`, reasons: [r], supplierNote: null, shelfNote: null, onHand: 0, suggestion: { kind: "none", units: 0, text: "" } })),
    } as unknown as Stockup;
    const out = localizeStockup(data);
    for (const m of out.run.params.illness_map) {
      expect(TEXTS.illness_map.map((e) => e.wave)).not.toContain(m.wave);
      if (m.medicines !== "Oseltamivir") expect(TEXTS.illness_map.map((e) => e.medicines)).not.toContain(m.medicines); // the same word in German
    }
    for (const v of Object.values(out.run.params.illness.pathogens)) expect(TEXTS.units).not.toContain(v.unit);
    for (const it of out.items) expect(TEXTS.labels).not.toContain(it.reasons[0].source_label);
    for (const label of Object.values(TEXTS.categories)) german(`${label}: no wave expected to move demand. Stock lasts about 4 days.`);
    for (const p of Object.values(TEXTS.pathogens)) german(`${p} in Switzerland: 1 → 2 ${TEXTS.units[0]} in the last two weeks (to 2026-W48). Forecast for the next two weeks: ×1.2. ${TEXTS.categories.fever_pain} sells faster in this wave (draft map, to be confirmed by a pharmacist).`);
  });

  it("renders COVID reasons with and without the weak-alarm sentence (rows stored before ARC-93 have none)", () => {
    const covid = TEXTS.reasons.filter((r) => r.text.startsWith("COVID-19"));
    expect(covid.length).toBeGreaterThan(0);
    for (const r of covid) {
      expect(r.text).toContain("caught 4 of 15 surges");
      expect(german(r.text)).toContain("erkannte diese Prognose 4 von 15 Anstiegen");
      const old = r.text.replace(/ COVID is less reliable as an alarm:.*$/, "");
      expect(german(old)).not.toContain("Alarm");
    }
  });

  it("keeps pack names as BWL and the register write them", () => {
    const g = german("A pack of the same substance is being withdrawn from the market (BWL remark): Tavanic i.v. 500, solution pour perfusion.");
    expect(g).toContain(": Tavanic i.v. 500, solution pour perfusion.");
  });

  it("writes de-CH dates", () => {
    expect(deDate("2 Sep 2026")).toBe(new Date("2026-09-02T00:00:00Z").toLocaleDateString("de-CH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }));
    expect(deDate("2026-09-02")).toBe(deDate("2 Sep 2026"));
    expect(deDate("2026-09-02", "long")).toMatch(/^2\. September 2026$/);
    expect(deDate("soon")).toBeNull();
  });

  it("leaves a text it does not know in English, whole", () => {
    expect(deText("The model thinks the wholesaler has stock.")).toBeNull();
    expect(deText("BWL gives no expected end. The model thinks so.")).toBeNull();
    const item = { reasons: [{ type: "bwl_sibling", text: "Something new.", source_url: "", source_label: "New label" }], supplierNote: "Written by hand.", shelfNote: null, onHand: 0, suggestion: suggest({ risk: "low", kind: null, reportedShort: false, uplift: null, onHand: null, monthlyUnits: null }) } as unknown as StockupItem;
    const out = localizeStockup({ run: { params: { illness: { pathogens: {} }, illness_map: [] } }, items: [item] } as unknown as Stockup).items[0];
    expect(out.reasons[0].text).toBe("Something new.");
    expect(out.reasons[0].source_label).toBe("New label");
    expect(out.supplierNote).toBe("Written by hand.");
  });

  it("renders every suggestion and R5 detail the web app writes", () => {
    const cases = [
      suggest({ risk: "high", kind: "supplier", reportedShort: true, uplift: null, onHand: null, monthlyUnits: 30 }),
      suggest({ risk: "low", kind: null, reportedShort: false, uplift: null, onHand: null, monthlyUnits: 30 }),
      suggest({ risk: "high", kind: "shelf", reportedShort: false, uplift: 1.4, onHand: 2, monthlyUnits: null }),
      suggest({ risk: "high", kind: "shelf", reportedShort: false, uplift: 1.4, onHand: 2, monthlyUnits: 30 }),
      suggest({ risk: "watch", kind: "supplier", reportedShort: false, uplift: 1, onHand: 500, monthlyUnits: 30 }),
    ];
    expect(new Set(cases.map((s) => s.kind)).size).toBe(4);
    for (const s of cases) {
      const g = deSuggestion(s, { onHand: 2 });
      expect(g.text).not.toBe(s.text);
      expect(g.text).not.toMatch(ENGLISH);
      expect(g.units).toBe(s.units);
    }
    const details = [
      r5Cap(5, null).rule.detail, r5Cap(5, 30).rule.detail, r5Cap(50, 30).rule.detail,
      r5SurgeCap(5, 30, 1.5, 2).rule.detail, r5SurgeCap(500, 30, 1.5, 2).rule.detail,
      r5SurgeCap(5, 30, 1, 2).rule.detail, r5SurgeCap(500, 30, 1, 2).rule.detail,
    ];
    expect(new Set(details).size).toBe(details.length);
    for (const d of details) {
      expect(deR5(d), d).not.toBe(d);
      expect(deR5(d), d).not.toMatch(/\b(?:need|capped|within|on hand|given)\b/);
    }
  });
});

describe("German for the resolver's plans", () => {
  // plans.json: plans as stored before ARC-86 (the duration model); plans-calibrated.json: the same packs from the
  // fixed workflow on the 6 Dec 2026 snapshot after ARC-86 (BWL's date read with its track record).
  // plans-arc128.json: the fixed workflow on the 7 Dec 2026 snapshot after ARC-128 (not_comparable, closed_unclear, A+).
  const plans = [...Object.values(FIXTURES), ...Object.values(CALIBRATED), ...Object.values(ARC128)].map((f) => readPlan(f.plan)!);

  it("renders every fixed note of the published fixtures, and keeps the quotes", () => {
    for (const plan of plans) {
      const g = localizePlan(plan);
      const texts = (p: ResolverPlan) => [
        p.ladderNote, p.bwl.expectedEndNote, p.forecast?.text ?? "", p.forecast?.note ?? "", p.forecast?.accuracy ?? "", p.prescriberNote.text, p.patientScriptPrecondition,
        p.narcotic?.note ?? "",
        ...p.steps.flatMap((s) => [s.note, s.manualCheck?.lookFor ?? ""]), ...p.manualChecks.flatMap((m) => [m.lookFor, m.why]),
      ];
      for (const [en, de] of texts(plan).map((t, i) => [t, texts(g)[i]])) if (en) expect(de, en).toBe(german(en, "long"));
      expect(g.bwl.remark).toBe(plan.bwl.remark);
      expect(g.steps.flatMap((s) => [...s.quotes, ...s.basis].map((q) => q.quote))).toEqual(plan.steps.flatMap((s) => [...s.quotes, ...s.basis].map((q) => q.quote)));
      for (const q of g.steps.flatMap((s) => s.quotes)) expect(q.where).not.toBe("BWL's remark on the report");
    }
  });

  it("renders every intervention the rules write", () => {
    const whats = [
      "sentence with a dosing instruction removed", "sentence recommending a therapy removed", "sentence naming another active substance removed",
      "step dropped: BWL reports the pack back in stock", "step names another active substance: taken off the ladder, the prescriber decides",
      "quote dropped: not word for word in a passage this run was given", "step dropped: no get_shortage result with a BWL remark",
      "step dropped: BWL's remark is not quoted", "step dropped: no find_interchangeable result for this pack",
      "pack with another active substance: taken off the ladder, the prescriber decides", "pack dropped: not in the find_interchangeable result of this run",
      "pack dropped: it is on BWL's list itself", "step dropped: no pack left that a tool result backs",
      "pack moved to other_strength_or_form: the register does not show the same strength (500 mg / none)",
      "step dropped: no check_partial_quantity result that says the substance is on the list", "step dropped: no checked quote from an official passage",
      "script set to see_doctor (the plan said set_aside)", "no note needed (the plan said ask_agreement)",
      "purpose set to ask_new_prescription (the plan said none); fixed text used",
      // ARC-128
      "pack moved to not_comparable: the register does not show the same strength (none / 400 mg)",
      "pack moved to not_comparable: the register does not show its strength (400 mg / none)",
      "pack dropped: BWL reported it as withdrawn from the market",
      "step dropped: BAG's order puts it after a Swiss alternative, and this plan has same_substance_pack, not_comparable",
      "purpose set to compare_first (the plan said ask_agreement); fixed text used",
    ];
    const page = { state: "ok", plan: plans[0], interventions: readInterventions(whats.map((what) => ({ rule: "R10", where: "steps[0]", what }))) } as unknown as PlanPage;
    const out = localizePlanPage(page) as Extract<PlanPage, { state: "ok" }>;
    out.interventions.forEach((x, i) => {
      expect(x.what, whats[i]).not.toBe(whats[i]);
      expect(x.rule).toBe("R10");
      expect(x.where).toBe("steps[0]");
    });
  });

  it("BWL's date read with its track record, in German", () => {
    expect(german("BWL's date is more than 30 days away: in the reports so far, about 45 of 55 such packs were still short after 30 days.", "long"))
      .toBe("Das Datum des BWL liegt mehr als 30 Tage entfernt: In den bisherigen Meldungen waren rund 45 von 55 solchen Packungen nach 30 Tagen noch knapp.");
    expect(german("BWL's date is within 90 days or already past: in the reports so far, between 15% and 46% of such packs were still short after 90 days, depending on which closures count as back in supply (about 9 of 56 with the labels used)."))
      .toBe("Das Datum des BWL liegt innerhalb von 90 Tagen oder ist schon vorbei: In den bisherigen Meldungen waren zwischen 15% und 46% solcher Packungen nach 90 Tagen noch knapp, je nachdem, welche Abschlüsse als wieder lieferbar gelten (rund 9 von 56 mit der verwendeten Zuordnung).");
    const acc = (CALIBRATED.azithromycin.plan.forecast as { accuracy: string }).accuracy;
    expect(german(acc, "long")).toContain("30 Tage, 43 Meldungen: Fehlerwert 0.119 für diese Tabelle, 0.163 für das Datum des BWL, wie es dasteht, und 0.159 für ein kleines Modell");
    expect(german(acc, "long")).toContain("war nicht besser als diese Tabelle");
  });

  it("other forecast notes and the missing backtest", () => {
    for (const s of [
      "No forecast: the table describes open BWL reports, and this pack has none.",
      "A fact from BWL's report, not a forecast.",
      "Too few new reports to test this table yet.",
      "BWL's date is more than 30 days away: too few past reports to give a share.",
      "Tested on BWL's reports to 2026-12-06: the reports that were new in that time, each at the first week it was seen (cross-validation with chemical subgroups kept apart). 30 days, 43 reports: error score 0.150 for this table, 0.163 for BWL's date read as written and 0.120 for a small model (Brier score, lower is better). A small model (logistic regression) was also tested; it scored lower at 30 days, on too few reports to replace this table. Six months of data; every interval is wide.",
      "No forecast: the model estimates how long an open BWL report lasts, and this pack has none.",
      "No forecast for this report (the model had no row for it on the snapshot day).",
      "The backtest file is missing, so no accuracy can be stated.",
      "BWL's end date is 2099-12-31, the placeholder it writes when no date is known.",
    ]) german(s);
  });
});
