// ARC-124 against a real database: what the pack page offers for a saved plan of today and of yesterday, and what
// createPlan then charges; the prescriber note without an end date; and a veterinary pack, which is never charged.
// The ladder inputs are faked as in plan-charge.integration.test.ts; the pack lookup, the debit and the stored plan are real.
//
// Needs the local throwaway Supabase stack: TEST_SUPABASE_URL, TEST_SUPABASE_SECRET_KEY and TEST_DATABASE_URL.
// Without them these tests are skipped. Never point them at the team's project.

import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/supabase/admin";
import type { Pack } from "./rules";
import { planKey, planOffer } from "./saved-plan";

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

const VNR = "384498"; // Ketipinor, a real human pack
const VET = "030981"; // Synulox vet., the review's case: short, on the market, not human

const pack = (o: Partial<Pack>): Pack => ({
  vnr: VNR, productId: "P", name: "X", strength: "300 mg", form: "depottabletti", route: "Suun kautta", sizeText: "100",
  substitutionGroup: null, substanceIds: [42], narcotic: null, pkv: null, specialPermit: false, human: true,
  onMarket: true, shortage: null, mah: null, ...o,
});
// A target with an available special-permit pack: an answered plan, so a run is charged.
const answered = (shortage: Pack["shortage"]) => {
  const t = pack({ shortage });
  return { target: t, inputs: { sameSubstance: [t], specialPermit: [pack({ vnr: "990003", specialPermit: true })], rules: [], guidance: [] } };
};

describe.skipIf(!env.url || !env.key || !env.db)("saved plan and veterinary guard (ARC-124)", () => {
  let db: Db;
  const users: string[] = [];
  let sql: typeof import("./sql").sql;
  let createPlan: typeof import("@/app/actions").createPlan;
  const today = () => new Date().toISOString().slice(0, 10);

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
    const user = await db.auth.admin.createUser({ email: `arc124-${id}@example.com`, password: `pw-${id}`, email_confirm: true });
    if (user.error) throw user.error;
    users.push(user.data.user!.id);
    const ph = await db.from("pharmacy").insert({ owner: user.data.user!.id, name: `ARC-124 test ${id}` }).select("id, name").single();
    if (ph.error) throw ph.error;
    if (credits) {
      const grant = await db.from("credit_ledger").insert({ pharmacy_id: ph.data.id, delta: credits, reason: "manual", idem_key: `arc124:${id}` });
      if (grant.error) throw grant.error;
    }
    return (state.pharmacy = ph.data as { id: string; name: string });
  }

  const balance = async (id: string) => (await sql<{ n: number }[]>`
    select coalesce(sum(delta), 0)::int n from credit_ledger where pharmacy_id = ${id}`)[0].n;
  const plans = (id: string) => sql<{ idem_key: string; prescriber_note: string; charged: boolean }[]>`
    select idem_key, prescriber_note, charged from action_plan where pharmacy_id = ${id} order by created_at`;
  // The pack page's own read: the newest plan for the pack and whether the pack is human, then the button it shows.
  async function pageOffer(id: string, vnr: string, credits: number) {
    const [{ human }] = await sql<{ human: boolean }[]>`select human from pack_index where vnr = ${vnr}`;
    const [saved] = await sql<{ idem_key: string }[]>`
      select idem_key from action_plan where pharmacy_id = ${id} and vnr = ${vnr} order by created_at desc limit 1`;
    return planOffer({ human, savedKey: saved?.idem_key ?? null, pharmacyId: id, vnr, today: today(), credits });
  }
  const run = (vnr: string) => {
    const f = new FormData();
    f.set("vnr", vnr);
    return createPlan(f).then(() => null, (e: { redirectTo?: string }) => e?.redirectTo ?? String(e));
  };

  it("a plan of yesterday: the page names the cost, and the click takes 1 credit", async () => {
    const ph = await newPharmacy(3);
    Object.assign(state, answered({ start: "2026-10-01", end: "2027-03-01" }));
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await sql`insert into action_plan (pharmacy_id, vnr, idem_key, ladder, prescriber_note, charged, created_at)
              values (${ph.id}, ${VNR}, ${planKey(ph.id, VNR, yesterday)}, '{"steps":[],"firstUsableStep":null}', '', true, now() - interval '1 day')`;
    expect(await pageOffer(ph.id, VNR, 3)).toBe("paid");
    expect(await pageOffer(ph.id, VNR, 0)).toBe("credits");

    expect(await run(VNR)).toMatch(new RegExp(`^/app/pack/${VNR}\\?plan=`));
    expect(await balance(ph.id)).toBe(2);
    expect((await plans(ph.id)).map((p) => p.idem_key)).toEqual([planKey(ph.id, VNR, yesterday), planKey(ph.id, VNR, today())]);
  });

  it("a plan of today: the page says free, and the click replays it without a charge", async () => {
    const ph = await newPharmacy(3);
    Object.assign(state, answered({ start: "2026-10-01", end: "2027-03-01" }));
    expect(await pageOffer(ph.id, VNR, 3)).toBe("paid"); // nothing saved yet: the first run costs
    await run(VNR);
    expect(await balance(ph.id)).toBe(2);
    expect(await pageOffer(ph.id, VNR, 2)).toBe("free");
    expect(await run(VNR)).toMatch(new RegExp(`^/app/pack/${VNR}\\?plan=`));
    expect(await balance(ph.id)).toBe(2);
    expect(await plans(ph.id)).toHaveLength(1);
  });

  it("the prescriber note says no return date is announced instead of 'to null'", async () => {
    const ph = await newPharmacy(3);
    Object.assign(state, answered({ start: "2026-10-01", end: null }));
    await run(VNR);
    const [p] = await plans(ph.id);
    expect(p.prescriber_note).toContain("Fimea lists this pack as unavailable from 2026-10-01, with no return date announced.");
    expect(p.prescriber_note).not.toContain("null");
  });

  it("a veterinary pack: the page shows not covered, and createPlan takes no credit and stores no plan", async () => {
    const ph = await newPharmacy(3);
    Object.assign(state, answered({ start: "2026-10-01", end: "2027-01-16" }));
    expect(await pageOffer(ph.id, VET, 3)).toBe("vet");
    expect(await pageOffer(ph.id, VET, 0)).toBe("vet");
    expect(await run(VET)).toBe(`/app/pack/${VET}`);
    expect(await balance(ph.id)).toBe(3);
    expect(await plans(ph.id)).toHaveLength(0);
  });

  it("a veterinary pack with no credits left is not sent to the credits page either", async () => {
    const ph = await newPharmacy(0);
    expect(await run(VET)).toBe(`/app/pack/${VET}`);
    expect(await balance(ph.id)).toBe(0);
  });
});
