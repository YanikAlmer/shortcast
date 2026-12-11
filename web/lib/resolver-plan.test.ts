import type { Sql } from "postgres";
import { describe, expect, it } from "vitest";
import FIXTURES from "./resolver-fixtures/plans.json";
import CALIBRATED from "./resolver-fixtures/plans-calibrated.json";
import ARC128 from "./resolver-fixtures/plans-arc128.json";
import { KINDS, loadPlan, readPlan, saveDecision, type PlanPage } from "./resolver-plan";

// The fixtures are real outputs of `python -m resolver <gtin> --workflow --json --as-of 2026-12-06` (eval packs),
// cut down to what ch_resolver_plan stores. The database is a fake: no test reaches Postgres.

type Fixture = { status: string; mode: string; error: string | null; plan: unknown; interventions: unknown };
const F = FIXTURES as Record<string, Fixture>;
const DEMO = { id: "00000000-0000-0000-0000-0000000000c1", name: "Apotheke Demo Zürich", demo: true };
const ME = { userId: "00000000-0000-0000-0000-0000000000b1", pharmacyId: "00000000-0000-0000-0000-0000000000a1" };
const OTHER = { userId: "00000000-0000-0000-0000-0000000000b2", pharmacyId: "00000000-0000-0000-0000-0000000000a2" };

type PlanRow = { run_id: string; gtin: string; mode: string; status: string; plan: unknown; interventions: unknown; error: string | null };
type State = {
  tables: { plan: boolean; decision: boolean }; pharmacy: typeof DEMO | null; plans: PlanRow[];
  // decided_on: what the database's subquery gives for a row resolver/publish.py carried over (the earlier plan's day)
  decisions: Map<string, { decision: string; note: string | null; decided_by: string; decided_by_pharmacy: string; decided_at: string; decided_on?: string }>;
  writes: number;
};

function fakeDb(s: State): Sql {
  let clock = 0;
  const run = (q: string, v: unknown[]): unknown[] => {
    if (q.includes("to_regclass('public.ch_resolver_plan')"))
      return [{ plan: s.tables.plan ? "ch_resolver_plan" : null, decision: s.tables.decision ? "ch_resolver_decision" : null }];
    if (q.includes("to_regclass('public.ch_resolver_decision')")) return [{ t: s.tables.decision ? "ch_resolver_decision" : null }];
    if (q.includes("from ch_pharmacy")) return s.pharmacy ? [s.pharmacy] : [];
    // The decision query has the plan join in a subquery, so it is told apart first.
    if (!q.includes("from ch_resolver_decision d") && q.includes("from ch_resolver_plan p join ch_resolver_run")) {
      const [, gtin] = v as string[];
      return s.plans.filter((p) => p.gtin === gtin)
        .sort((a, b) => Number(b.run_id) - Number(a.run_id) || Number(b.mode === "workflow") - Number(a.mode === "workflow"))
        .slice(0, 1).map((p) => ({ ...p, as_of: "2026-12-06", created_at: "2026-12-07 08:00:00+00" }));
    }
    if (q.includes("from ch_pack")) return v[0] === "7680000000017" ? [{ name: "Some Pack 10 mg, Tabletten", pack_size: "20 TABL" }] : [];
    if (q.includes("from ch_resolver_decision d")) {
      const [runId, , gtin] = v as string[];
      const d = s.decisions.get(`${runId}|${gtin}`);
      if (!d) return [];
      return [{ ...d, decided_on: d.decided_on ?? null, pharmacy_name: d.decided_by_pharmacy === ME.pharmacyId ? "Apotheke Muster" : "Other Apotheke" }];
    }
    if (q.includes("select 1 ok from ch_resolver_plan")) {
      const [runId, , gtin] = v as string[];
      return s.plans.filter((p) => p.run_id === runId && p.gtin === gtin && p.status === "ok").map(() => ({ ok: 1 }));
    }
    if (q.includes("select 1 newer from ch_resolver_plan")) {
      const [runId, , gtin] = v as string[];
      return s.plans.filter((p) => Number(p.run_id) > Number(runId) && p.gtin === gtin).slice(0, 1).map(() => ({ newer: 1 }));
    }
    if (q.includes("insert into ch_resolver_decision")) {
      const [runId, , gtin, decision, note, by, byPharmacy] = v as string[];
      s.writes++;
      s.decisions.set(`${runId}|${gtin}`, { decision, note, decided_by: by, decided_by_pharmacy: byPharmacy, decided_at: `2026-12-07 09:0${clock++}:00+00` });
      return [];
    }
    throw new Error(`unexpected query: ${q}`);
  };
  return ((strings: TemplateStringsArray, ...values: unknown[]) => Promise.resolve(run(strings.join("?"), values))) as unknown as Sql;
}

function state(over: Partial<State> = {}): State {
  return { tables: { plan: true, decision: true }, pharmacy: DEMO, plans: [], decisions: new Map(), writes: 0, ...over };
}
const row = (name: string, run_id = "3", over: Partial<PlanRow> = {}): PlanRow => {
  const f = F[name];
  return { run_id, gtin: (f.plan as { gtin: string }).gtin, mode: f.mode, status: f.status, plan: f.plan, interventions: f.interventions, error: f.error, ...over };
};
const gtinOf = (name: string) => (F[name].plan as { gtin: string }).gtin;
const ok = (p: PlanPage) => {
  if (p.state !== "ok") throw new Error(`expected a plan, got ${p.state}`);
  return p;
};

describe("loadPlan", () => {
  it("says no plan is published while the resolver tables do not exist", async () => {
    expect(await loadPlan(fakeDb(state({ tables: { plan: false, decision: false } })), ME, gtinOf("azithromycin"))).toEqual({ state: "not_published" });
  });

  it("says when there is no Swiss pharmacy at all", async () => {
    expect(await loadPlan(fakeDb(state({ pharmacy: null })), ME, gtinOf("azithromycin"))).toEqual({ state: "no_pharmacy" });
  });

  it("says when this pack has no plan yet, with the pack's name from the register", async () => {
    expect(await loadPlan(fakeDb(state()), ME, "7680000000017")).toEqual({
      state: "no_plan", pharmacy: DEMO, pack: { name: "Some Pack 10 mg, Tabletten", packSize: "20 TABL" },
    });
  });

  it("shows a failed plan as failed, with its error", async () => {
    const s = state({ plans: [row("azithromycin", "3", { status: "failed", plan: null, error: "find_interchangeable: register file missing" })] });
    expect(await loadPlan(fakeDb(s), ME, gtinOf("azithromycin"))).toMatchObject({
      state: "failed", run: { id: "3", asOf: "2026-12-06", mode: "workflow" }, error: "find_interchangeable: register file missing",
    });
  });

  it("takes the newest run, and the workflow's plan before the agent's within a run", async () => {
    const s = state({ plans: [row("azithromycin", "2"), row("azithromycin", "4", { mode: "agent", plan: F.prednison.plan }), row("azithromycin", "4")] });
    const p = ok(await loadPlan(fakeDb(s), ME, gtinOf("azithromycin")));
    expect(p.run).toMatchObject({ id: "4", mode: "workflow" });
    expect(p.plan.pack.name).toBe("Azithromycin Spirig HC 500 mg, Filmtabletten");
  });

  it("reads a plan with BWL's remark step and same-strength packs", async () => {
    const p = ok(await loadPlan(fakeDb(state({ plans: [row("azithromycin")] })), ME, gtinOf("azithromycin")));
    const { plan } = p;
    expect(plan.bwl).toMatchObject({ status: "open", remark: expect.stringContaining("Ware mit kurzem Verfall"), sourceUrl: expect.stringMatching(/^https:\/\/health\.ld\.admin\.ch\//) });
    expect(plan.steps.map((s) => s.kind)).toEqual(["bwl_supply", "same_substance_pack", "other_strength_or_form"]);
    expect(plan.steps[0].quotes[0]).toMatchObject({ quote: "Ware mit kurzem Verfall erhältlich", where: "BWL's remark on the report" });
    expect(plan.steps[1].packs[0]).toEqual({ gtin: "7680677610035", name: "Azithromycin-Mepha 500 mg, Filmtabletten", packSize: "3 TABL", holder: "Mepha Pharma AG" });
    expect(plan.steps[1].flags).toEqual(["authorised_not_verified_available"]);
    expect(plan.steps[1].basis.map((b) => b.publisher)).toEqual(["BAG", "Fedlex (Bundeskanzlei)"]);
    expect(plan.patientScript).toBe("set_aside");
    expect(plan.patientScriptPrecondition).toMatch(/set aside/);
    expect(plan.forecast).toMatchObject({ text: "", in30: 0.88, in90: 0.56 });     // a plan stored before ARC-86
    expect(plan.manualChecks[0].page).toMatch(/^https:\/\/www\.swissmedic\.ch\//);
    expect(p.decision).toBeNull();
    expect(p.interventions).toEqual([]);
  });

  it("reads the calibrated reading of BWL's date (ARC-86) and no model probability", () => {
    const plan = readPlan(CALIBRATED.azithromycin.plan)!;
    expect(plan.forecast).toMatchObject({ in30: null, in90: null, countedFrom: "2026-12-06" });
    expect(plan.forecast!.text).toMatch(/^BWL's date is more than 30 days away: in the reports so far, about 45 of 55 such packs were still short after 30 days\./);
    expect(plan.forecast!.accuracy).toContain("did not beat this table");
    expect(readPlan(CALIBRATED.docetaxel.plan)!.forecast).toBeNull();          // closed report: no forecast
  });

  it("reads a partial quantity step with its list entry, and the quote-only steps with their manual check", async () => {
    const { plan } = ok(await loadPlan(fakeDb(state({ plans: [row("tavanic")] })), ME, gtinOf("tavanic")));
    expect(plan.steps.map((s) => s.kind)).toEqual(["other_strength_or_form", "partial_quantity", "import", "magistral"]);
    const partial = plan.steps[1];
    expect(partial.listEntry).toBe("J01MA12 Levofloxacin");
    expect(partial.listSource).toMatchObject({ label: "Wirkstoffliste Teilmengenabgabe, gültig ab 1. Dezember 2026", url: expect.stringMatching(/^https:\/\/www\.bwl\.admin\.ch\//) });
    expect(plan.steps[2].flags).toEqual(["not_checked_for_this_pack"]);
    expect(plan.steps[2].manualCheck?.page).toMatch(/^https:\/\/www\.swissmedic\.ch\//);
    expect(plan.prescriberNote.purpose).toBe("ask_agreement");
    expect(plan.patientScript).toBe("solution_ready");
  });

  it("reads a plan with nothing but the prescriber, and one back in stock with no step", async () => {
    const rim = ok(await loadPlan(fakeDb(state({ plans: [row("rimstar")] })), ME, gtinOf("rimstar"))).plan;
    expect(rim.steps.map((s) => s.kind)).toEqual(["import", "magistral"]);
    expect(rim.prescriberNote.purpose).toBe("ask_new_prescription");
    expect(rim.patientScript).toBe("see_doctor");
    const back = ok(await loadPlan(fakeDb(state({ plans: [row("docetaxel")] })), ME, gtinOf("docetaxel"))).plan;
    expect(back.bwl.status).toBe("closed_back");
    expect(back.steps).toEqual([]);
    expect(back.forecast).toBeNull();
    expect(back.patientScript).toBe("back_in_stock");
  });

  it("covers every ladder kind across the fixtures", () => {
    const all = [...Object.values(F), ...Object.values(ARC128 as Record<string, Fixture>)];
    const kinds = new Set(all.flatMap((f) => readPlan(f.plan)!.steps.map((s) => s.kind)));
    expect([...kinds].sort()).toEqual([...KINDS].sort());
  });
});

describe("readPlan after ARC-128", () => {
  const A = ARC128 as Record<string, Fixture>;

  it("reads the step to compare by hand, its total, the new purpose and closed_unclear", () => {
    const d3 = readPlan(A.vitamin_d3_injection.plan)!;
    expect(d3.bwl.status).toBe("closed_unclear");
    expect(d3.steps.map((s) => s.kind)).toEqual(["other_strength_or_form", "not_comparable"]);
    expect(d3.prescriberNote.purpose).toBe("compare_first");
    expect(d3.patientScript).not.toBe("back_in_stock");
    const other = d3.steps[0];
    expect(other.shown).toBe(other.packs.length);
    expect(other.total!).toBeGreaterThan(other.packs.length);           // "4 of N shown"
  });

  it("reads where the strength comes from, the category and the declaration", () => {
    const moxi = readPlan(A.moxifloxacin.plan)!;
    expect(moxi.pack).toMatchObject({ strength: "400 mg", strengthSource: "register", dispensingCategory: "A" });
    expect(moxi.pack.declared).toContain("moxifloxacinum");
    expect(moxi.steps.map((s) => s.kind)).not.toContain("import");
  });

  it("reads a narcotic and a withdrawal that left BWL's list", () => {
    const morphin = readPlan(A.morphin_bichsel.plan)!;
    expect(morphin.narcotic).toMatchObject({ category: "A+", confirmed: false });
    expect(morphin.narcotic!.note).toMatch(/narcotic/);
    for (const s of morphin.steps) expect(s.flags).toContain("narcotic");
    expect(morphin.bwl.status).toBe("closed_withdrawn");
    expect(morphin.bwl.lastListed).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("reads plans stored before ARC-128 with the new fields empty", () => {
    const old = readPlan(F.azithromycin.plan)!;
    expect(old.narcotic).toBeNull();
    expect(old.pack.strengthSource).toBe("");
    expect(old.bwl.lastListed).toBe("");
    for (const s of old.steps) expect([s.total, s.shown]).toEqual([null, null]);
  });
});

describe("readPlan", () => {
  it("ignores unknown keys, keeps an unknown step kind last, and drops unknown flags and scripts", () => {
    const raw = structuredClone(F.azithromycin.plan) as Record<string, unknown> & { steps: Record<string, unknown>[] };
    raw.a_key_added_later = { anything: true };
    raw.steps = [{ kind: "new_kind", note: "From a newer resolver.", flags: ["a_new_flag"], extra: 1 }, ...raw.steps];
    raw.steps[1].flags = ["form_differs", "something_else"];
    raw.patient_script = "call_everyone";
    const p = readPlan(raw)!;
    expect(p.steps.map((s) => s.kind)).toEqual(["bwl_supply", "same_substance_pack", "other_strength_or_form", null]);
    expect(p.steps[3]).toMatchObject({ rawKind: "new_kind", note: "From a newer resolver.", flags: [] });
    expect(p.steps[0].flags).toEqual(["form_differs"]);
    expect(p.patientScript).toBeNull();
  });

  it("drops links that are not http(s), keeping the text", () => {
    const raw = structuredClone(F.tavanic.plan) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    raw.bwl.source_url = "javascript:alert(1)";
    raw.steps[0].basis[0].url = "data:text/html,<script>alert(1)</script>";
    raw.manual_checks[0].page = "file:///etc/passwd";
    raw.steps[2].manual_check.page = "ftp://example.org/x";
    const p = readPlan(raw)!;
    expect(p.bwl.sourceUrl).toBeNull();
    expect(p.steps[0].basis[0]).toMatchObject({ url: null, quote: expect.any(String) });
    expect(p.manualChecks[0]).toMatchObject({ page: null, why: expect.stringContaining("swissmedic.ch") });
    expect(p.steps[2].manualCheck).toMatchObject({ page: null, lookFor: expect.stringContaining("54366") });
  });

  it("is null for a plan with no pack, and survives junk", () => {
    expect(readPlan(null)).toBeNull();
    expect(readPlan({ steps: [] })).toBeNull();
    const p = readPlan({ pack: { gtin: "7680000000017" }, steps: "junk", bwl: 3, manual_checks: [null, "x"] })!;
    expect(p.steps).toEqual([]);
    expect(p.manualChecks).toEqual([]);
    expect(p.bwl.status).toBe("");
  });
});

describe("saveDecision", () => {
  const input = (over: Record<string, unknown> = {}) => ({ gtin: gtinOf("azithromycin"), runId: "3", decision: "approved", note: "  Mepha ordered.  ", ...over });

  it("refuses a visitor who is not signed in, without writing", async () => {
    const s = state({ plans: [row("azithromycin")] });
    expect(await saveDecision(fakeDb(s), null, input())).toEqual({ ok: false, error: "signed_out" });
    expect(s.writes).toBe(0);
  });

  it("writes the decision with the user and their pharmacy, and the page then shows it", async () => {
    const s = state({ plans: [row("azithromycin")] });
    const db = fakeDb(s);
    expect(await saveDecision(db, ME, input())).toEqual({ ok: true });
    expect(s.decisions.get(`3|${gtinOf("azithromycin")}`)).toMatchObject({ decision: "approved", note: "Mepha ordered.", decided_by: ME.userId, decided_by_pharmacy: ME.pharmacyId });
    const p = ok(await loadPlan(db, ME, gtinOf("azithromycin")));
    expect(p.decision).toEqual({ decision: "approved", note: "Mepha ordered.", decidedAt: "2026-12-07 09:00:00+00", byMe: true, byPharmacy: "Apotheke Muster", carriedFrom: null });
  });

  it("changes a decision: the newest one stands, and another user sees who made it", async () => {
    const s = state({ plans: [row("azithromycin")] });
    const db = fakeDb(s);
    await saveDecision(db, ME, input());
    await saveDecision(db, ME, input({ decision: "rejected", note: "" }));
    expect(s.decisions.size).toBe(1);
    expect(ok(await loadPlan(db, OTHER, gtinOf("azithromycin"))).decision).toEqual({
      decision: "rejected", note: "", decidedAt: "2026-12-07 09:01:00+00", byMe: false, byPharmacy: "Apotheke Muster", carriedFrom: null,
    });
  });

  // ARC-136: the page was open on run 2, run 3 was published, then the pharmacist approved. The row used to be written
  // for run 2 and the page then showed run 3 with neither a decision nor the buttons.
  it("refuses a decision on a plan a newer run has replaced, without writing", async () => {
    const s = state({ plans: [row("azithromycin", "2"), row("azithromycin", "3")] });
    const db = fakeDb(s);
    expect(await saveDecision(db, ME, input({ runId: "2" }))).toEqual({ ok: false, error: "plan_changed" });
    expect(s.writes).toBe(0);
    expect(await saveDecision(db, ME, input({ runId: "3" }))).toEqual({ ok: true });
  });

  // ARC-136: resolver/publish.py copies a decision to an unchanged newer plan; the page then says which plan it was made on.
  it("shows a carried-over decision with the day of the plan it was made on", async () => {
    const s = state({ plans: [row("azithromycin", "2"), row("azithromycin", "3")] });
    s.decisions.set(`3|${gtinOf("azithromycin")}`, {
      decision: "approved", note: "Mepha ordered.", decided_by: ME.userId, decided_by_pharmacy: ME.pharmacyId,
      decided_at: "2026-12-07 09:00:00+00", decided_on: "2026-12-06",
    });
    const p = ok(await loadPlan(fakeDb(s), ME, gtinOf("azithromycin")));
    expect(p.run.id).toBe("3");
    expect(p.decision).toMatchObject({ decision: "approved", byMe: true, note: "Mepha ordered.", carriedFrom: "2026-12-06" });
  });

  // ARC-136: the demo pharmacy's row is shared by every account.
  it("shows a second account who decided but not their note, and tells the first one when it was replaced", async () => {
    const s = state({ plans: [row("azithromycin")] });
    const db = fakeDb(s);
    await saveDecision(db, ME, input({ note: "Called Dr. Muster, patient prefers Mepha." }));
    const seen = ok(await loadPlan(db, OTHER, gtinOf("azithromycin"))).decision;
    expect(seen).toMatchObject({ decision: "approved", byMe: false, byPharmacy: "Apotheke Muster", note: "" });
    await saveDecision(db, OTHER, input({ decision: "rejected", note: "Not for us." }));
    expect(s.decisions.size).toBe(1);
    expect(ok(await loadPlan(db, ME, gtinOf("azithromycin"))).decision).toMatchObject({ decision: "rejected", byMe: false, byPharmacy: "Other Apotheke", note: "" });
    expect(ok(await loadPlan(db, OTHER, gtinOf("azithromycin"))).decision).toMatchObject({ byMe: true, note: "Not for us." });
  });

  it("refuses bad input, a too-long note, a missing table and a plan that is not there or failed", async () => {
    const s = state({ plans: [row("azithromycin"), row("rimstar", "3", { status: "failed", plan: null })] });
    const db = fakeDb(s);
    for (const bad of [{ decision: "maybe" }, { gtin: "123" }, { runId: "1; drop table x" }, { runId: "" }, { decision: undefined }])
      expect(await saveDecision(db, ME, input(bad))).toEqual({ ok: false, error: "invalid" });
    expect(await saveDecision(db, ME, input({ note: "x".repeat(1001) }))).toEqual({ ok: false, error: "note_too_long" });
    expect(await saveDecision(db, ME, input({ runId: "9" }))).toEqual({ ok: false, error: "no_plan" });
    expect(await saveDecision(db, ME, input({ gtin: gtinOf("rimstar") }))).toEqual({ ok: false, error: "no_plan" });
    expect(await saveDecision(fakeDb(state({ plans: s.plans, tables: { plan: true, decision: false } })), ME, input())).toEqual({ ok: false, error: "not_ready" });
    expect(s.writes).toBe(0);
  });
});
