// What a signed-in account can do through the Supabase Data API with the publishable key and its own
// session (ARC-18), against a real database. The app itself uses that client for Auth only, so every case
// here is a request written by hand: reading another pharmacy's rows, writing past the app's checks,
// reading the forecasts and signals the app shapes by plan or sells.
//
// Needs the local throwaway Supabase stack with migration 0027_data_api_grants.sql applied:
// TEST_SUPABASE_URL, TEST_SUPABASE_SECRET_KEY, TEST_SUPABASE_PUBLISHABLE_KEY and TEST_DATABASE_URL.
// Without them these tests are skipped. Never point them at the team's project: they make accounts.

import { randomInt, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/supabase/admin";

const env = vi.hoisted(() => {
  const e = {
    url: process.env.TEST_SUPABASE_URL, key: process.env.TEST_SUPABASE_SECRET_KEY,
    publishable: process.env.TEST_SUPABASE_PUBLISHABLE_KEY, db: process.env.TEST_DATABASE_URL,
  };
  // lib/sql reads DATABASE_URL when it is first imported: only ever the test database here.
  if (e.db) process.env.DATABASE_URL = e.db;
  else delete process.env.DATABASE_URL;
  return e;
});

// The server actions ask lib/session who is signed in; the tests answer for it.
const session = vi.hoisted(() => ({
  user: null as { id: string } | null,
  pharmacy: null as { id: string; name: string; city: string | null; creem_customer_id: string | null } | null,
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
  currentUser: async () => session.user,
  requirePharmacy: async () => ({ user: session.user, pharmacy: session.pharmacy }),
  plan: async () => ({ paid: false, subscription: null, credits: 0, watchLimit: 10 }),
  availableTrialDays: async () => undefined,
}));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({}) }));
vi.mock("@/lib/creem", () => ({ createCheckout: vi.fn(), customerPortal: vi.fn(), updateSubscriptionUnits: vi.fn() }));
vi.mock("@/lib/explain-claude", () => ({ explainWithClaude: vi.fn() }));

const KETIPINOR_DEPOT_300 = "384498"; // real packs in Fimea's register
const BURANA_200 = "098681";

// Postgres' "permission denied": the role has no grant for this, whatever the row.
const DENIED = "42501";

// What the app serves shaped by the plan or sells per request, and what only the server uses.
const CLOSED = ["forecast", "illness_forecast", "model_run", "signal", "signal_product", "regulator_rule",
  "end_date_observation", "source_page", "webhook_event", "marketplace_grant", "marketplace_order", "billing_auto_refill"];
// May be missing here: the open-checkout table needs 0026, the other five exist on the team database only.
const CLOSED_IF_PRESENT = ["subscription_checkout", "keenable_monitor", "keenable_monitor_result", "manufacturer_search",
  "product_manufacturer", "site_event"];

const unique = () => randomUUID().replace(/-/g, "");
// Phone lines are unique in the database and the stack is shared: a random line, not one cut from the clock and the process id.
const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join("");

type Account = { userId: string; client: SupabaseClient };
type Seeded = Account & { pharmacyId: string; optinId: number; phone: string; ledgerId: number; conversationId: string };

describe.skipIf(!env.url || !env.key || !env.publishable || !env.db)("the Data API with the publishable key (ARC-18)", () => {
  // Made in beforeAll: the describe body also runs when the suite is skipped, and the client needs a URL.
  let db: Db;
  let sql: typeof import("@/lib/sql").sql;
  let actions: typeof import("@/app/actions");
  const users: string[] = [];
  let a: Seeded, b: Seeded;
  let newcomer: Account; // signed in, no pharmacy yet

  /** A throwaway account, signed in with the publishable key as a browser would be. */
  async function account(): Promise<Account> {
    const id = unique();
    const email = `arc18-${id}@example.com`, password = `pw-${id}`;
    const user = await db.auth.admin.createUser({ email, password, email_confirm: true });
    if (user.error) throw user.error;
    users.push(user.data.user.id);
    const client = createClient(env.url!, env.publishable!, { auth: { persistSession: false, autoRefreshToken: false } });
    const signIn = await client.auth.signInWithPassword({ email, password });
    if (signIn.error) throw signIn.error;
    return { userId: user.data.user.id, client };
  }

  /** A pharmacy with one row in every table a pharmacy owns, written with the secret key as the server does. */
  async function seeded(): Promise<Seeded> {
    const acc = await account();
    const id = unique();
    const must = <T>(r: { data: T; error: unknown }): NonNullable<T> => {
      if (r.error || r.data == null) throw r.error ?? new Error("no row");
      return r.data;
    };
    const pharmacy = must(await db.from("pharmacy").insert({
      owner: acc.userId, name: `ARC-18 test ${id}`, creem_customer_id: `cust_arc18_${id}`,
      voice_line: `+3589${digits(10)}`, whatsapp_line: `+1415${digits(10)}`,
    }).select("id").single());
    const phone = `+35840${digits(7)}`;
    const optin = must(await db.from("patient_optin")
      .insert({ pharmacy_id: pharmacy.id, vnr: KETIPINOR_DEPOT_300, phone, channel_pref: "whatsapp" }).select("id").single());
    const ledger = must(await db.from("credit_ledger")
      .insert({ pharmacy_id: pharmacy.id, delta: 5, reason: "manual", idem_key: `arc18:${id}` }).select("id").single());
    const conversation = must(await db.from("conversation")
      .insert({ pharmacy_id: pharmacy.id, channel: "whatsapp", direction: "inbound", callback_phone: phone, turns: [{ role: "user", text: "hello" }] })
      .select("id").single());
    for (const r of [
      await db.from("watchlist_item").insert({ pharmacy_id: pharmacy.id, vnr: KETIPINOR_DEPOT_300, on_hand: 1 }),
      await db.from("stockout_report").insert({ pharmacy_id: pharmacy.id, vnr: KETIPINOR_DEPOT_300, note: "seeded" }),
      await db.from("heads_up").insert({
        pharmacy_id: pharmacy.id, vnr: KETIPINOR_DEPOT_300, optin_id: optin.id, channel: "whatsapp", script: "set_aside", idem_key: `arc18:hu:${id}`,
      }),
    ]) if (r.error) throw r.error;
    return { ...acc, pharmacyId: pharmacy.id, optinId: optin.id, phone, ledgerId: ledger.id, conversationId: conversation.id };
  }

  /** The pharmacy's rows as the server sees them, to show that a refused request changed nothing. */
  async function rowsOf(p: Seeded) {
    const [optins, watch, reports, ledger] = await Promise.all([
      db.from("patient_optin").select("id, phone").eq("pharmacy_id", p.pharmacyId).order("id"),
      db.from("watchlist_item").select("vnr, on_hand").eq("pharmacy_id", p.pharmacyId).order("vnr"),
      db.from("stockout_report").select("note").eq("pharmacy_id", p.pharmacyId).order("id"),
      db.from("credit_ledger").select("id, delta, reason").eq("pharmacy_id", p.pharmacyId).order("id"),
    ]);
    return { optins: optins.data, watch: watch.data, reports: reports.data, ledger: ledger.data };
  }
  const asSeeded = (p: Seeded) => ({
    optins: [{ id: p.optinId, phone: p.phone }],
    watch: [{ vnr: KETIPINOR_DEPOT_300, on_hand: 1 }],
    reports: [{ note: "seeded" }],
    ledger: [{ id: p.ledgerId, delta: 5, reason: "manual" }],
  });

  beforeAll(async () => {
    db = createClient(env.url!, env.key!, { auth: { persistSession: false } });
    ({ sql } = await import("@/lib/sql"));
    // Without the migration every case below fails for the same reason; say it once, plainly.
    const [{ applied }] = await sql<{ applied: boolean }[]>`select to_regproc('public.credit_ledger_append_only') is not null as applied`;
    if (!applied) throw new Error("supabase/migrations/0027_data_api_grants.sql is not applied to the test database");
    actions = await import("@/app/actions");
    a = await seeded();
    b = await seeded();
    newcomer = await account();
  }, 120_000);

  afterAll(async () => {
    // Deleting the owner removes the pharmacy and, through it, every row these tests wrote.
    for (const id of users) await db.auth.admin.deleteUser(id);
    await sql?.end();
  }, 120_000);

  describe("reading", () => {
    it("shows an account its own rows and none of another pharmacy's", async () => {
      for (const [table, column] of [
        ["pharmacy", "id"], ["patient_optin", "pharmacy_id"], ["heads_up", "pharmacy_id"], ["conversation", "pharmacy_id"],
        ["credit_ledger", "pharmacy_id"], ["credit_balance", "pharmacy_id"], ["watchlist_item", "pharmacy_id"],
        ["stockout_report", "pharmacy_id"],
      ] as const) {
        const all = await a.client.from(table).select(column);
        expect(all.error, table).toBeNull();
        expect(all.data, table).toEqual([{ [column]: a.pharmacyId }]);
        const theirs = await a.client.from(table).select(column).eq(column, b.pharmacyId);
        expect(theirs.error, table).toBeNull();
        expect(theirs.data, table).toEqual([]);
      }
      // Asking for the other pharmacy's rows by their own ids finds nothing either.
      expect((await a.client.from("patient_optin").select("phone").eq("id", b.optinId)).data).toEqual([]);
      expect((await a.client.from("conversation").select("callback_phone, turns").eq("id", b.conversationId)).data).toEqual([]);
      expect((await a.client.from("credit_ledger").select("delta").eq("id", b.ledgerId)).data).toEqual([]);
      expect((await a.client.from("pharmacy").select("creem_customer_id, voice_line, whatsapp_line").eq("owner", b.userId)).data).toEqual([]);
    });

    it("refuses the forecasts, the signals and the other data the app shapes by plan or sells", async () => {
      for (const table of CLOSED) {
        const res = await a.client.from(table).select("*").limit(1);
        expect(res.error?.code, table).toBe(DENIED);
        expect(res.data, table).toBeNull();
      }
      // Refused where the table exists, unknown where it does not. Never a row.
      for (const table of CLOSED_IF_PRESENT) {
        const res = await a.client.from(table).select("*").limit(1);
        expect(res.error, table).not.toBeNull();
        expect(res.data, table).toBeNull();
      }
    });

    it("still shows Fimea's open register and shortage list", async () => {
      const pack = await a.client.from("pack_index").select("vnr").eq("vnr", KETIPINOR_DEPOT_300);
      expect(pack.error).toBeNull();
      expect(pack.data).toEqual([{ vnr: KETIPINOR_DEPOT_300 }]);
      for (const table of ["product", "pack", "substance", "shortage_snapshot", "shortage_current", "shortage_change", "register_version"]) {
        const res = await a.client.from(table).select("*").limit(1);
        expect(res.error, table).toBeNull();
      }
    });

    it("gives a signed-out visitor nothing", async () => {
      const visitor = createClient(env.url!, env.publishable!, { auth: { persistSession: false, autoRefreshToken: false } });
      for (const table of ["pharmacy", "patient_optin", "credit_ledger", "watchlist_item", "forecast", "signal", "pack_index", "product"]) {
        const res = await visitor.from(table).select("*").limit(1);
        expect(res.error?.code, table).toBe(DENIED);
        expect(res.data, table).toBeNull();
      }
    });
  });

  describe("writing", () => {
    it("cannot create a pharmacy row: not a plain one, not one with a CREEM customer id or a phone line", async () => {
      const id = unique();
      const row = { owner: newcomer.userId, name: `ARC-18 direct ${id}` };
      for (const extra of [
        {},
        { creem_customer_id: `cust_unclaimed_${id}` },
        { whatsapp_line: `+1415${digits(10)}` },
        { voice_line: `+3589${digits(10)}` },
      ]) {
        const res = await newcomer.client.from("pharmacy").insert({ ...row, ...extra });
        expect(res.error?.code, JSON.stringify(extra)).toBe(DENIED);
      }
      expect((await db.from("pharmacy").select("id").eq("owner", newcomer.userId)).data).toEqual([]);
      // Nor can an account that has a pharmacy bind an id or a line to it afterwards.
      const bind = await a.client.from("pharmacy").update({ creem_customer_id: `cust_unclaimed_${id}`, whatsapp_line: `+1415${digits(10)}` }).eq("id", a.pharmacyId);
      expect(bind.error?.code).toBe(DENIED);
      expect((await db.from("pharmacy").select("creem_customer_id").eq("id", a.pharmacyId).single()).data?.creem_customer_id).toMatch(/^cust_arc18_/);
    });

    it("cannot add, change or remove an opt-in, a watch row or a stock-out report, its own included", async () => {
      const own = a.pharmacyId;
      const attempts = [
        // Past consent and the number check (addPatient in app/app/pack/[vnr]/patients-actions.ts).
        a.client.from("patient_optin").insert({ pharmacy_id: own, vnr: KETIPINOR_DEPOT_300, phone: `+35840${digits(7)}` }),
        a.client.from("patient_optin").insert({ pharmacy_id: own, vnr: KETIPINOR_DEPOT_300, phone: "not a number" }),
        // A changed number would keep the opt-in's identity and contact history.
        a.client.from("patient_optin").update({ phone: "+358401111111" }).eq("id", a.optinId),
        // Past the clean-up in lib/comms/optin-remove.ts.
        a.client.from("patient_optin").delete().eq("id", a.optinId),
        // Past the watch limit and the register check (addToWatchlist).
        a.client.from("watchlist_item").insert({ pharmacy_id: own, vnr: BURANA_200 }),
        a.client.from("watchlist_item").insert({ pharmacy_id: own, vnr: "000000" }),
        a.client.from("watchlist_item").update({ on_hand: 999 }).eq("pharmacy_id", own),
        a.client.from("watchlist_item").delete().eq("pharmacy_id", own),
        a.client.from("stockout_report").insert({ pharmacy_id: own, vnr: KETIPINOR_DEPOT_300, note: "direct" }),
        a.client.from("stockout_report").update({ note: "changed" }).eq("pharmacy_id", own),
        a.client.from("stockout_report").delete().eq("pharmacy_id", own),
        // And never another pharmacy's.
        a.client.from("patient_optin").insert({ pharmacy_id: b.pharmacyId, vnr: KETIPINOR_DEPOT_300, phone: `+35840${digits(7)}` }),
        a.client.from("patient_optin").delete().eq("id", b.optinId),
        a.client.from("watchlist_item").delete().eq("pharmacy_id", b.pharmacyId),
      ];
      for (const [i, res] of (await Promise.all(attempts)).entries()) expect(res.error?.code, `attempt ${i}`).toBe(DENIED);
      expect(await rowsOf(a)).toEqual(asSeeded(a));
      expect(await rowsOf(b)).toEqual(asSeeded(b));
    });

    it("cannot grant itself credits or change its ledger", async () => {
      const attempts = [
        a.client.from("credit_ledger").insert({ pharmacy_id: a.pharmacyId, delta: 1000, reason: "manual", idem_key: `arc18:self:${unique()}` }),
        a.client.from("credit_ledger").update({ delta: 1000 }).eq("id", a.ledgerId),
        a.client.from("credit_ledger").delete().eq("id", a.ledgerId),
      ];
      for (const [i, res] of (await Promise.all(attempts)).entries()) expect(res.error?.code, `attempt ${i}`).toBe(DENIED);
      expect((await rowsOf(a)).ledger).toEqual(asSeeded(a).ledger);
    });
  });

  // The other half: the server's own paths (lib/sql.ts and the secret key) are not touched by any of this.
  describe("the app on the server", () => {
    it("still creates the pharmacy, adds a watch row and records a stock-out with its bonus credit", async () => {
      const id = unique();
      session.user = { id: newcomer.userId };
      const form = (fields: Record<string, string>) => {
        const f = new FormData();
        for (const [k, v] of Object.entries(fields)) f.set(k, v);
        return f;
      };
      const made = await actions.createPharmacy(null, form({ name: `ARC-18 server ${id}`, city: "Espoo" })).then(() => null, (e: { redirectTo?: string }) => e);
      expect(made?.redirectTo).toBeTruthy();
      const { data: pharmacy } = await db.from("pharmacy")
        .select("id, name, city, creem_customer_id, voice_line, whatsapp_line").eq("owner", newcomer.userId).single();
      expect(pharmacy).toMatchObject({ name: `ARC-18 server ${id}`, city: "Espoo", creem_customer_id: null, voice_line: null, whatsapp_line: null });

      session.pharmacy = { id: pharmacy!.id, name: pharmacy!.name, city: pharmacy!.city, creem_customer_id: null };
      expect(await actions.addToWatchlist(null, form({ vnrs: KETIPINOR_DEPOT_300 }))).toMatchObject({ added: 1, unknown: 0, over: 0 });
      await actions.reportStockout(form({ vnr: KETIPINOR_DEPOT_300, note: "none at the wholesaler" }));
      const [reports, ledger, own] = await Promise.all([
        db.from("stockout_report").select("vnr, note").eq("pharmacy_id", pharmacy!.id),
        db.from("credit_ledger").select("delta, reason").eq("pharmacy_id", pharmacy!.id),
        // The account sees what the server wrote for it.
        newcomer.client.from("watchlist_item").select("vnr"),
      ]);
      expect(reports.data).toEqual([{ vnr: KETIPINOR_DEPOT_300, note: "none at the wholesaler" }]);
      expect(ledger.data).toEqual([{ delta: 1, reason: "sensor_bonus" }]);
      expect(own.data).toEqual([{ vnr: KETIPINOR_DEPOT_300 }]);
    });

    it("keeps the ledger append-only for the server too: a new row, never a changed or deleted one", async () => {
      const changed = await db.from("credit_ledger").update({ delta: 500 }).eq("id", a.ledgerId);
      expect(changed.error?.message).toMatch(/append-only/);
      const moved = await db.from("credit_ledger").update({ pharmacy_id: b.pharmacyId }).eq("id", a.ledgerId);
      expect(moved.error?.message).toMatch(/append-only/);
      const deleted = await db.from("credit_ledger").delete().eq("id", a.ledgerId);
      expect(deleted.error?.message).toMatch(/append-only/);
      // The direct connection the app uses (lib/sql.ts) is held to the same rule.
      await expect(sql`update credit_ledger set delta = 500 where id = ${a.ledgerId}`).rejects.toThrow(/append-only/);
      await expect(sql`delete from credit_ledger where id = ${a.ledgerId}`).rejects.toThrow(/append-only/);
      expect((await rowsOf(a)).ledger).toEqual(asSeeded(a).ledger);

      // A correction is a new row, as the clawback and the refund in lib/credits.ts write it.
      const { addCredits } = await import("@/lib/credits");
      expect(await addCredits(a.pharmacyId, -2, "manual", `arc18:fix:${unique()}`)).toBe(true);
      expect((await db.from("credit_balance").select("balance").eq("pharmacy_id", a.pharmacyId).single()).data?.balance).toBe(3);
      // The one thing left open: a row's time (the stock-line test ages a row with it). The balance stays.
      expect((await db.from("credit_ledger").update({ created_at: new Date(Date.now() - 3_600_000).toISOString() }).eq("id", a.ledgerId)).error).toBeNull();
      expect((await db.from("credit_balance").select("balance").eq("pharmacy_id", a.pharmacyId).single()).data?.balance).toBe(3);
    });

    it("still removes a pharmacy's ledger when the account is deleted", async () => {
      const gone = await seeded();
      const removed = await db.auth.admin.deleteUser(gone.userId);
      expect(removed.error).toBeNull();
      users.splice(users.indexOf(gone.userId), 1);
      expect((await db.from("pharmacy").select("id").eq("id", gone.pharmacyId)).data).toEqual([]);
      expect((await db.from("credit_ledger").select("id").eq("pharmacy_id", gone.pharmacyId)).data).toEqual([]);
      expect((await db.from("patient_optin").select("id").eq("pharmacy_id", gone.pharmacyId)).data).toEqual([]);
    });
  });
});
