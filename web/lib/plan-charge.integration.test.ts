// createPlan's "no usable answer, no charge" against a real database (ARC-104). The ladder inputs are the
// issue's cases, faked, because the register has no short special-permit pack today; the pack lookup, the
// debit, the refund and the stored plan are real.
//
// Needs the local throwaway Supabase stack: TEST_SUPABASE_URL, TEST_SUPABASE_SECRET_KEY and TEST_DATABASE_URL.
// Without them these tests are skipped. Never point them at the team's project.

import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/supabase/admin";
import type { Pack } from "./rules";

const env = vi.hoisted(() => {
  const e = { url: process.env.TEST_SUPABASE_URL, key: process.env.TEST_SUPABASE_SECRET_KEY, db: process.env.TEST_DATABASE_URL };
  // lib/sql reads DATABASE_URL when it is first imported: only ever the test database here.
  if (e.db) process.env.DATABASE_URL = e.db;
  else delete process.env.DATABASE_URL;
  return e;
});

const state = vi.hoisted(() => ({
  pharmacy: null as { id: string; name: string } | null,
  inputs: null as unknown,
  target: null as unknown,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error(`redirect ${to}`), { redirectTo: to });
  },
}));
vi.mock("@/lib/session", () => ({
  requirePharmacy: async () => ({ user: { id: "test" }, pharmacy: state.pharmacy }),
  currentUser: async () => null,
  plan: async () => ({ paid: false }),
  availableTrialDays: async () => undefined,
}));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({}) }));
vi.mock("@/lib/creem", () => ({ createCheckout: vi.fn(), customerPortal: vi.fn(), updateSubscriptionUnits: vi.fn() }));
vi.mock("@/lib/explain-claude", () => ({ explainWithClaude: vi.fn() }));
vi.mock("@/lib/data", () => ({ ladderInputs: async () => state.inputs, toPack: () => state.target }));

const VNR = "384498"; // a real pack, so createPlan's register lookup finds a row

const pack = (o: Partial<Pack>): Pack => ({
  vnr: VNR, productId: "P", name: "X", strength: "300 mg", form: "depottabletti", route: "Suun kautta", sizeText: "100",
  substitutionGroup: null, substanceIds: [42], narcotic: null, pkv: null, specialPermit: false, human: true,
  onMarket: true, shortage: null, mah: null, ...o,
});
const short = { start: "2026-10-01", end: "2027-03-01" };

describe.skipIf(!env.url || !env.key || !env.db)("createPlan: no usable answer, no charge (ARC-104)", () => {
  // Made in beforeAll: the describe body also runs when the suite is skipped, and the client needs a URL.
  let db: Db;
  const users: string[] = [];
  let sql: typeof import("./sql").sql;
  let createPlan: typeof import("@/app/actions").createPlan;

  beforeAll(async () => {
    db = createClient(env.url!, env.key!, { auth: { persistSession: false } });
    ({ sql } = await import("./sql"));
    ({ createPlan } = await import("@/app/actions"));
  });

  afterAll(async () => {
    // Deleting the owner cascades to the pharmacy, its ledger and its plans.
    for (const id of users) await db.auth.admin.deleteUser(id);
    await sql?.end();
  });

  async function newPharmacy(credits: number) {
    const id = `${Date.now()}${process.pid}${users.length}`;
    const user = await db.auth.admin.createUser({ email: `arc104-${id}@example.com`, password: `pw-${id}`, email_confirm: true });
    if (user.error) throw user.error;
    users.push(user.data.user!.id);
    const ph = await db.from("pharmacy").insert({ owner: user.data.user!.id, name: `ARC-104 test ${id}` }).select("id, name").single();
    if (ph.error) throw ph.error;
    const grant = await db.from("credit_ledger").insert({ pharmacy_id: ph.data.id, delta: credits, reason: "manual", idem_key: `arc104:${id}` });
    if (grant.error) throw grant.error;
    return ph.data as { id: string; name: string };
  }

  async function run(target: Pack, inputs: { sameSubstance: Pack[]; specialPermit: Pack[] }) {
    state.pharmacy = await newPharmacy(3);
    state.target = target;
    state.inputs = { ...inputs, rules: [], guidance: [] };
    const f = new FormData();
    f.set("vnr", VNR);
    const err = await createPlan(f).then(() => null, (e: { redirectTo?: string }) => e);
    expect(err?.redirectTo).toMatch(new RegExp(`^/app/pack/${VNR}\\?plan=`));
    const [{ balance }] = await sql<{ balance: number }[]>`
      select coalesce(sum(delta), 0)::int balance from credit_ledger where pharmacy_id = ${state.pharmacy.id}`;
    const [plan] = await sql<{ charged: boolean; ladder: { firstUsableStep: number | null } }[]>`
      select charged, ladder from action_plan where pharmacy_id = ${state.pharmacy.id}`;
    return { balance, charged: plan.charged, firstUsableStep: plan.ladder.firstUsableStep };
  }

  it("refunds when step 3's only special-permit pack is the short prescribed pack", async () => {
    const t = pack({ specialPermit: true, shortage: short });
    expect(await run(t, { sameSubstance: [t], specialPermit: [t] })).toEqual({ balance: 3, charged: false, firstUsableStep: null });
  });

  it("refunds when step 2's only candidate is a special-permit pack", async () => {
    const t = pack({ shortage: short });
    const sp = pack({ vnr: "990001", form: "tabletti", specialPermit: true });
    expect(await run(t, { sameSubstance: [t, sp], specialPermit: [] })).toEqual({ balance: 3, charged: false, firstUsableStep: null });
  });

  it("refunds when step 2's only candidate is an injection with no route on file", async () => {
    const t = pack({ shortage: short });
    const inj = pack({ vnr: "990002", form: "injektioneste, liuos", route: null });
    expect(await run(t, { sameSubstance: [t, inj], specialPermit: [] })).toEqual({ balance: 3, charged: false, firstUsableStep: null });
  });

  it("still charges one credit when an available special-permit pack passes every rule", async () => {
    const t = pack({ shortage: short });
    const sp = pack({ vnr: "990003", specialPermit: true });
    expect(await run(t, { sameSubstance: [t], specialPermit: [sp] })).toEqual({ balance: 2, charged: true, firstUsableStep: 3 });
  });

  // ARC-116: a step-2 pack the dosing rule holds back is listed, and is not an answer anyone pays for.
  it("refunds when step 2's only candidates have another release type or a strength the dose cannot be counted out from", async () => {
    const t = pack({ strength: "50 mg", shortage: short });
    const ir = pack({ vnr: "990004", strength: "50 mg", form: "tabletti, kalvopäällysteinen" });
    const six = pack({ vnr: "990005", strength: "300 mg" });
    expect(await run(t, { sameSubstance: [t, ir, six], specialPermit: [] })).toEqual({ balance: 3, charged: false, firstUsableStep: null });
  });

  it("still charges one credit when a step-2 pack keeps the release type and whole tablets make the strength", async () => {
    const t = pack({ shortage: short });
    const half = pack({ vnr: "990006", strength: "150 mg" });
    expect(await run(t, { sameSubstance: [t, half], specialPermit: [] })).toEqual({ balance: 2, charged: true, firstUsableStep: 2 });
  });
});
