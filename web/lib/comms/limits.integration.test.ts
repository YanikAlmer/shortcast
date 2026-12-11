// ARC-96 against a real database: the browser-call route and its limits, which conversation
// a call may bind, the stock-line cap, and who a Heads-up may reach. The ElevenLabs client is
// replaced, so no token is minted and nothing is called. Needs the same local stack as
// comms.integration.test.ts (TEST_SUPABASE_URL, TEST_SUPABASE_SECRET_KEY); skipped without it.

import { randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/supabase/admin";
import type { Pharmacy } from "@/lib/supabase/pharmacy";
import { WEB_CALL_LIMITS } from "./config";
import { CONTACT_CHECKS } from "./contact-rule";
import { sendHeadsUp } from "./heads-up";
import type { Providers } from "./providers";
import { CONVERSATION_COLUMNS, runTool, type Conversation } from "./tools";
import { findVoiceConversation } from "./voice";

const minted = vi.hoisted(() => ({ tokens: 0 }));
vi.mock("./providers", async (original) => ({
  ...(await original<typeof import("./providers")>()),
  elevenLabs: () => ({
    conversationalAi: {
      conversations: {
        getWebrtcToken: async () => {
          minted.tokens++;
          return { token: "test-token" };
        },
      },
    },
  }),
}));

const url = process.env.TEST_SUPABASE_URL;
const key = process.env.TEST_SUPABASE_SECRET_KEY;

const KETIPINOR_DEPOT_300 = "384498"; // in shortage
const BURANA_200 = "098681";

const unique = () => randomUUID().replace(/-/g, "");
// Phone lines are unique in the database and the stack is shared: a random line, not one cut from the clock and the process id.
const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join("");
// A caller address no other test or run has used: the caller limit counts across pharmacies.
const address = () => `198.18.${randomInt(256)}.${randomInt(256)}-${unique()}`;

describe.skipIf(!url || !key)("ARC-96 against the database", () => {
  let db: Db;
  let POST: (request: Request) => Promise<Response>;

  beforeAll(async () => {
    process.env.COMMS_SECRET = "test-secret";
    process.env.ELEVENLABS_FRONTDESK_AGENT_ID = "agent_test";
    delete process.env.COMMS_COUNTRY;
    delete process.env.COMMS_DIAL_CODES;
    delete process.env.STOCK_LINE_HOURLY_CAP;
    delete process.env.STOCK_LINE_DAILY_CAP;
    // The route makes its own client (adminDb): point it at the test stack, never at the team's project.
    process.env.SUPABASE_URL = url;
    process.env.SUPABASE_SECRET_KEY = key;
    db = createClient(url!, key!, { auth: { persistSession: false } });
    ({ POST } = await import("@/app/api/voice/web-call/route"));
  });

  // The suite removes what it made: the stack is shared and kept between runs.
  const made = { users: [] as string[], pharmacies: [] as string[] };
  afterAll(async () => {
    if (!db) return;
    if (made.pharmacies.length) await db.from("pharmacy").delete().in("id", made.pharmacies);
    for (const u of made.users) await db.auth.admin.deleteUser(u);
  });

  async function seedPharmacy(ledger: { delta: number; reason: string }[]): Promise<Pharmacy> {
    const id = unique();
    const user = await db.auth.admin.createUser({ email: `owner-${id}@example.com`, password: `pw-${id}`, email_confirm: true });
    if (user.error) throw user.error;
    made.users.push(user.data.user.id);
    const { data, error } = await db
      .from("pharmacy")
      .insert({ owner: user.data.user.id, name: "Apteekki Otaniemi", whatsapp_line: `+1415${digits(10)}`, opening_hours: "Mon–Fri 8–20" })
      .select("id, name, voice_line, whatsapp_line, opening_hours")
      .single();
    if (error) throw error;
    made.pharmacies.push(data.id);
    const watch = await db.from("watchlist_item").insert([
      { pharmacy_id: data.id, vnr: KETIPINOR_DEPOT_300, on_hand: 0 },
      { pharmacy_id: data.id, vnr: BURANA_200, on_hand: 12 },
    ]);
    if (watch.error) throw watch.error;
    for (const [i, row] of ledger.entries()) {
      const grant = await db.from("credit_ledger").insert({ pharmacy_id: data.id, ...row, idem_key: `seed:${id}:${i}` });
      if (grant.error) throw grant.error;
    }
    return data as Pharmacy;
  }

  async function balance(pharmacy: Pharmacy): Promise<number> {
    const { data, error } = await db.from("credit_ledger").select("delta").eq("pharmacy_id", pharmacy.id);
    if (error) throw error;
    return (data ?? []).reduce((sum, r) => sum + (r.delta as number), 0);
  }

  async function conversations(pharmacy: Pharmacy) {
    const { data, error } = await db.from("conversation").select("*").eq("pharmacy_id", pharmacy.id).order("started_at");
    if (error) throw error;
    return data ?? [];
  }

  const call = (pharmacyId: string, from: string, headers: Record<string, string> = {}) =>
    POST(
      new Request("http://localhost/api/voice/web-call", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": from, ...headers },
        body: JSON.stringify({ pharmacy_id: pharmacyId, phone: "+358 40 123 4567" }),
      }),
    );

  describe("POST /api/voice/web-call", () => {
    it("starts a call, and stores the caller only as a keyed hash", async () => {
      const pharmacy = await seedPharmacy([]);
      const from = address();
      const before = minted.tokens;
      const res = await call(pharmacy.id, from);
      expect(res.status).toBe(200);
      const session = (await res.json()) as { token: string; dynamicVariables: Record<string, string> };
      expect(session.token).toBe("test-token");
      expect(minted.tokens).toBe(before + 1);
      const [row] = await conversations(pharmacy);
      expect(session.dynamicVariables).toMatchObject({ call_ref: row.id, caller_phone: "+358401234567", pharmacy_name: "Apteekki Otaniemi" });
      expect(row).toMatchObject({ channel: "voice", direction: "inbound", status: "open", provider_ref: null });
      expect(row.peer_hash).toMatch(/^web:[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain(from);
    });

    it("answers 400 and 404 as before, without a row or a token", async () => {
      const before = minted.tokens;
      expect((await call("not-an-id", address())).status).toBe(400);
      expect((await call("00000000-0000-4000-8000-000000000000", address())).status).toBe(404);
      expect(minted.tokens).toBe(before);
    });

    it("stops one caller after 8 calls in a row with 429, in the browser's language, and lets another caller through", async () => {
      const pharmacy = await seedPharmacy([]);
      const from = address();
      const max = WEB_CALL_LIMITS.caller[0].max;
      for (let i = 0; i < max; i++) expect((await call(pharmacy.id, from)).status).toBe(200);
      const before = minted.tokens;

      const refused = await call(pharmacy.id, from, { "accept-language": "de-CH,de;q=0.9,en;q=0.8" });
      expect(refused.status).toBe(429);
      const wait = Number(refused.headers.get("retry-after"));
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(600);
      const body = (await refused.json()) as { error: string; retry_after: number; token?: string };
      expect(body.error).toMatch(/^In kurzer Zeit wurden zu viele Anrufe gestartet\. Bitte versuchen Sie es in etwa \d+ Min\. erneut\.$/);
      expect(body.retry_after).toBe(wait);
      expect(body.token).toBeUndefined();
      expect(((await (await call(pharmacy.id, from, { "accept-language": "fi" })).json()) as { error: string }).error).toContain("Puheluja on aloitettu liian monta");
      expect(((await (await call(pharmacy.id, from, { "accept-language": "sv" })).json()) as { error: string }).error).toContain("För många samtal");
      expect(((await (await call(pharmacy.id, from)).json()) as { error: string }).error).toContain("Too many calls");

      // Refused requests cost nothing: no token, no row.
      expect(minted.tokens).toBe(before);
      expect(await conversations(pharmacy)).toHaveLength(max);

      // The same caller is stopped at another pharmacy too; a different caller is not.
      const other = await seedPharmacy([]);
      expect((await call(other.id, from)).status).toBe(429);
      expect((await call(pharmacy.id, address())).status).toBe(200);
    });

    it("stops a pharmacy's line after 20 calls from 20 different callers", async () => {
      const pharmacy = await seedPharmacy([]);
      const max = WEB_CALL_LIMITS.pharmacy[0].max;
      for (let i = 0; i < max; i++) expect((await call(pharmacy.id, address())).status).toBe(200);
      expect((await call(pharmacy.id, address())).status).toBe(429);
      expect(await conversations(pharmacy)).toHaveLength(max);
    });

    it("lets no more than the limit through when a script sends 30 requests at once", async () => {
      const pharmacy = await seedPharmacy([]);
      const from = address();
      const before = minted.tokens;
      const statuses = (await Promise.all(Array.from({ length: 30 }, () => call(pharmacy.id, from)))).map((r) => r.status);
      const ok = statuses.filter((s) => s === 200).length;
      expect(statuses.filter((s) => s !== 200 && s !== 429)).toEqual([]);
      expect(ok).toBeLessThanOrEqual(WEB_CALL_LIMITS.caller[0].max);
      // Every row that stayed belongs to a call that got its token: refused requests left none behind.
      expect(await conversations(pharmacy)).toHaveLength(ok);
      expect(minted.tokens).toBe(before + ok);
      // And the loop stays stopped afterwards.
      if (ok === WEB_CALL_LIMITS.caller[0].max) expect((await call(pharmacy.id, from)).status).toBe(429);
    });
  });

  describe("findVoiceConversation", () => {
    async function row(pharmacy: Pharmacy, fields: Record<string, unknown>) {
      const { data, error } = await db.from("conversation").insert({ pharmacy_id: pharmacy.id, channel: "voice", ...fields }).select("id").single();
      if (error) throw error;
      return data.id as string;
    }
    async function headsUp(pharmacy: Pharmacy) {
      const { data, error } = await db
        .from("heads_up")
        .insert({ pharmacy_id: pharmacy.id, vnr: KETIPINOR_DEPOT_300, channel: "voice", script: "set_aside", status: "placed", idem_key: `test:${unique()}` })
        .select("id")
        .single();
      if (error) throw error;
      return data.id as number;
    }
    const refOf = async (id: string) => (await db.from("conversation").select("provider_ref").eq("id", id).single()).data?.provider_ref;

    it("binds the row a browser call opened, to the first ElevenLabs id that brings its call_ref", async () => {
      const pharmacy = await seedPharmacy([]);
      const session = (await (await call(pharmacy.id, address())).json()) as { dynamicVariables: { call_ref: string } };
      const elevenId = `conv_${unique()}`;
      const conv = await findVoiceConversation(db, elevenId, session.dynamicVariables.call_ref, { openOnly: true });
      expect(conv).toMatchObject({ id: session.dynamicVariables.call_ref, pharmacy_id: pharmacy.id, direction: "inbound", provider_ref: elevenId });
      // Bound once: a second call that sends the same call_ref gets nothing.
      expect(await findVoiceConversation(db, `conv_${unique()}`, session.dynamicVariables.call_ref)).toBeNull();
      expect(await refOf(session.dynamicVariables.call_ref)).toBe(elevenId);
    });

    it("does not bind a Heads-up whose call is still being placed (outbound, no id yet)", async () => {
      const pharmacy = await seedPharmacy([]);
      const id = await row(pharmacy, { direction: "outbound", heads_up_id: await headsUp(pharmacy) });
      expect(await findVoiceConversation(db, `conv_${unique()}`, id, { openOnly: true })).toBeNull();
      expect(await findVoiceConversation(db, `conv_${unique()}`, id)).toBeNull();
      expect(await refOf(id)).toBeNull();
    });

    it("does not bind an inbound row under a Twilio sid, a closed browser call, or a WhatsApp conversation", async () => {
      const pharmacy = await seedPharmacy([]);
      const twilio = await row(pharmacy, { direction: "inbound", provider_ref: `CA${unique()}` });
      const closed = await row(pharmacy, { direction: "inbound", status: "closed" });
      const text = await row(pharmacy, { channel: "whatsapp", direction: "inbound" });
      for (const id of [twilio, closed, text]) expect(await findVoiceConversation(db, `conv_${unique()}`, id)).toBeNull();
      expect(await refOf(twilio)).toMatch(/^CA/);
      expect(await refOf(closed)).toBeNull();
      expect(await refOf(text)).toBeNull();
    });

    it("still binds a Heads-up call Twilio dialled, and its heads_up row with it", async () => {
      const pharmacy = await seedPharmacy([]);
      const headsUpId = await headsUp(pharmacy);
      const id = await row(pharmacy, { direction: "outbound", heads_up_id: headsUpId, provider_ref: `CA${unique()}` });
      const elevenId = `conv_${unique()}`;
      expect(await findVoiceConversation(db, elevenId, id, { openOnly: true })).toMatchObject({ id, provider_ref: elevenId });
      expect((await db.from("heads_up").select("provider_ref").eq("id", headsUpId).single()).data?.provider_ref).toBe(elevenId);
    });

    it("gives one conversation to one call when two claim it at the same moment", async () => {
      const pharmacy = await seedPharmacy([]);
      const id = await row(pharmacy, { direction: "inbound" });
      const refs = [`conv_${unique()}`, `conv_${unique()}`];
      const found = await Promise.all(refs.map((ref) => findVoiceConversation(db, ref, id, { openOnly: true })));
      const won = found.filter((c): c is Conversation => c !== null);
      expect(won).toHaveLength(1);
      expect(await refOf(id)).toBe(won[0].provider_ref);
    });

    it("answers both requests of one call that arrive together", async () => {
      const pharmacy = await seedPharmacy([]);
      const id = await row(pharmacy, { direction: "inbound" });
      const ref = `conv_${unique()}`;
      const found = await Promise.all([findVoiceConversation(db, ref, id, { openOnly: true }), findVoiceConversation(db, ref, id, { openOnly: true })]);
      expect(found.map((c) => c?.id)).toEqual([id, id]);
    });
  });

  describe("the stock-line cap", () => {
    async function inbound(pharmacy: Pharmacy): Promise<Conversation> {
      const { data, error } = await db
        .from("conversation")
        .insert({ pharmacy_id: pharmacy.id, channel: "voice", direction: "inbound", provider_ref: `conv_${unique()}` })
        .select(CONVERSATION_COLUMNS)
        .single();
      if (error) throw error;
      return data as unknown as Conversation;
    }

    it("answers 12 stock conversations in an hour, then hands over to the pharmacist without a debit or a lookup", async () => {
      const pharmacy = await seedPharmacy([{ delta: 100, reason: "subscription_grant" }]);
      const first = await inbound(pharmacy);
      for (let i = 0; i < 12; i++) {
        const out = await runTool(db, i === 0 ? first : await inbound(pharmacy), "check_stock", { query: "Burana 200 mg" });
        expect(out.result).toMatchObject({ in_stock: true });
      }
      expect(await balance(pharmacy)).toBe(88);

      const out = await runTool(db, await inbound(pharmacy), "check_stock", { query: "Burana 200 mg" });
      expect(out.result).toEqual({ found: false, cannot_answer: true, say: "Say you can't check stock right now. Offer to have the pharmacist call them back." });
      // No facts: rule R13 then stops any stock claim the agent might still make.
      expect(out.facts).toBeUndefined();
      expect(await balance(pharmacy)).toBe(88);
      const { data: log } = await db.from("event_log").select("message").eq("pharmacy_id", pharmacy.id).like("message", "Stock line paused%");
      expect(log).toHaveLength(1);

      // A conversation that has paid keeps its lookup, and is not charged again.
      expect((await runTool(db, first, "check_stock", { query: "Burana 200 mg" })).result).toMatchObject({ in_stock: true });
      expect(await balance(pharmacy)).toBe(88);

      // An hour later the line is open again.
      const old = new Date(Date.now() - 61 * 60_000).toISOString();
      const aged = await db.from("credit_ledger").update({ created_at: old }).eq("pharmacy_id", pharmacy.id).eq("reason", "stock_inquiry");
      if (aged.error) throw aged.error;
      expect((await runTool(db, await inbound(pharmacy), "check_stock", { query: "Burana 200 mg" })).result).toMatchObject({ in_stock: true });
      expect(await balance(pharmacy)).toBe(87);
    });
  });

  describe("who a Heads-up may reach", () => {
    function fakeProviders() {
      const calls: string[] = [];
      const providers: Providers = {
        async placeCall(input) {
          calls.push(input.to);
          return `conv_${unique()}`;
        },
        async sendWhatsApp() {
          return `SM${unique()}`;
        },
        async forgetCall() {},
        async callTranscript() {
          return null;
        },
      };
      return { providers, calls };
    }
    async function optIn(pharmacy: Pharmacy, phone: string) {
      const { error } = await db.from("patient_optin").insert({ pharmacy_id: pharmacy.id, vnr: KETIPINOR_DEPOT_300, phone, channel_pref: "voice" });
      if (error) throw error;
    }
    const real = () => `+35840${digits(7)}`;
    // see_doctor: the shelf is empty here, and "set aside" goes out only with a pack on it (ARC-132).
    const send = (pharmacy: Pharmacy, providers: Providers) => sendHeadsUp(db, providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "see_doctor" });
    const headsUps = async (pharmacy: Pharmacy) => (await db.from("heads_up").select("status").eq("pharmacy_id", pharmacy.id)).data ?? [];

    it("reaches only the demo number on bonus credits, and the real number once credits are bought", async () => {
      // The issue's case: a free account with 5 stock-out bonuses and a number of its choice.
      const pharmacy = await seedPharmacy(Array.from({ length: 5 }, () => ({ delta: 1, reason: "sensor_bonus" })));
      const victim = real();
      const demo = "+447700900123";
      await optIn(pharmacy, victim);
      await optIn(pharmacy, demo);
      const fake = fakeProviders();

      const first = await send(pharmacy, fake.providers);
      expect(first.results.map((r) => [r.status, r.checks.filter((c) => !c.ok).map((c) => c.rule)])).toEqual([
        ["blocked", [CONTACT_CHECKS.paid.rule]],
        ["placed", []],
      ]);
      expect(fake.calls).toEqual([demo]);
      expect(await balance(pharmacy)).toBe(4);
      // The stopped contact wrote no row, so its slot for today is still free.
      expect(await headsUps(pharmacy)).toEqual([{ status: "placed" }]);

      const pack = await db.from("credit_ledger").insert({ pharmacy_id: pharmacy.id, delta: 100, reason: "credit_pack", idem_key: `pack:${unique()}` });
      if (pack.error) throw pack.error;
      const second = await send(pharmacy, fake.providers);
      expect(second.results.map((r) => r.status)).toEqual(["placed", "duplicate"]);
      expect(fake.calls).toEqual([demo, victim]);
      expect(await balance(pharmacy)).toBe(103);
    });

    it("does not contact a number outside the pharmacy's country, even for a paying pharmacy", async () => {
      const pharmacy = await seedPharmacy([{ delta: 100, reason: "subscription_grant" }]);
      const abroad = `+4670${digits(7)}`;
      const home = real();
      await optIn(pharmacy, abroad);
      await optIn(pharmacy, home);
      const fake = fakeProviders();
      const { results } = await send(pharmacy, fake.providers);
      expect(results.map((r) => [r.status, r.checks.filter((c) => !c.ok).map((c) => c.rule)])).toEqual([
        ["blocked", [CONTACT_CHECKS.country.rule]],
        ["placed", []],
      ]);
      expect(fake.calls).toEqual([home]);
      expect(await balance(pharmacy)).toBe(99);
    });
  });
});
